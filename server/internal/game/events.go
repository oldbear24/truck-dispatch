package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

const segmentEnd = "segment_end"

type segmentEndPayload struct {
	TripID int64 `json:"tripId"`
	Seq    int   `json:"seq"`
}

const (
	maxSleep   = 30 * time.Second // upper bound, in case a wake-up is missed
	retryDelay = 10 * time.Second
)

func schedule(ctx context.Context, tx pgx.Tx, at time.Time, kind string, payload any) error {
	_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) VALUES ($1, $2, $3)`, at, kind, payload)
	return err
}

func (g *Game) wakeWorker() {
	select {
	case g.wake <- struct{}{}:
	default: // a wake-up is already pending
	}
}

// Run processes events until ctx ends. After downtime it works through
// everything that became due, in order. In the background it learns the roads
// that are missing, first those that the markets need.
func (g *Game) Run(ctx context.Context) {
	var background sync.WaitGroup
	defer background.Wait()
	beside := func(what string, work func(ctx context.Context)) {
		background.Go(func() { guard(ctx, what, beginsAgain, work) })
	}
	beside("ways", g.lookForWays)
	beside("next loads", g.watchNextLoads)
	beside("road map", g.keepRoadMap)
	if g.HasLines() {
		beside("roads of the lines", g.learnLineRoads)
	}
	for first := true; ctx.Err() == nil; first = false {
		n, err := g.ProcessDue(ctx)
		if n > 0 {
			slog.Info("processed events", "count", n)
			g.tellRoadMap()
		}
		if err != nil && ctx.Err() == nil {
			slog.Error("process events", "error", err)
		}
		if first {
			// Not earlier: a market that opens with only one known road would
			// send all its loads along it.
			beside("roads and stops", func(ctx context.Context) { g.LearnRoads(ctx); g.keepLookingForStops(ctx) })
		}
		timer := time.NewTimer(g.untilNext(ctx))
		select {
		case <-ctx.Done():
		case <-g.wake:
		case <-timer.C:
		}
		timer.Stop()
	}
}

func (g *Game) untilNext(ctx context.Context) time.Duration {
	var next *time.Time
	err := g.db.QueryRow(ctx, `SELECT min(greatest(run_at, retry_at)) FROM game_event WHERE done_at IS NULL`).Scan(&next)
	if err != nil {
		return time.Second
	}
	if next == nil {
		return maxSleep
	}
	// The extra millisecond makes up for truncating the clock.
	return min(max(next.Sub(g.now())+time.Millisecond, time.Millisecond), maxSleep)
}

// ProcessDue handles every event that is due and returns how many succeeded.
func (g *Game) ProcessDue(ctx context.Context) (int, error) {
	for n := 0; ; n++ {
		more, err := g.processOne(ctx)
		if err != nil || !more {
			return n, err
		}
	}
}

// processOne handles the oldest due event. The event and its effects commit
// together, so a crash leaves both undone and the event runs again. Markets go
// first: after downtime all offers have expired, and trucks that arrived in the
// meantime should not find empty cities.
func (g *Game) processOne(ctx context.Context) (bool, error) {
	var id, changed int64
	var owner int64     // of the changed truck, if nobody else may know about the change
	isPublic := false   // something on the roads that everybody sees
	inYards := false    // something that vehicles count with that leave from there
	isOnMap := false    // a yard looks different on the map
	hasNewLand := false // the same for land at a stop of a line
	hasOpened := false  // a border
	onLine := int64(0)  // the company for which something has changed on a line
	withCar := int64(0) // the same for its small car
	newOffers := false  // of a line, for everybody
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		var kind string
		var payload json.RawMessage
		err = tx.QueryRow(ctx, `SELECT id, kind, payload FROM game_event
			WHERE done_at IS NULL AND run_at <= $1 AND (retry_at IS NULL OR retry_at <= $1)
			ORDER BY kind = 'market_tick' DESC, run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, g.now()).Scan(&id, &kind, &payload)
		if err != nil {
			return err
		}
		// There are many of these, and nobody needs them afterwards. It goes first,
		// so that the same truck can get a new one. After a failure it is back.
		isBrief := kind == dispatcherLooks || kind == planTruck || kind == fuelTaken
		if isBrief {
			if _, err := tx.Exec(ctx, `DELETE FROM game_event WHERE id = $1`, id); err != nil {
				return err
			}
		}
		// A mistake in the rules must not stop the server, which would start again
		// and meet the same event.
		defer func() {
			if r := recover(); r != nil {
				slog.Error("event has crashed", "event", id, "kind", kind, "reason", r, "stack", string(debug.Stack()))
				err = fmt.Errorf("crashed: %v", r)
			}
		}()
		switch kind {
		case segmentEnd:
			var p segmentEndPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			if changed, err = g.endSegment(ctx, tx, p); err == nil && changed != 0 {
				owner, err = g.movesInSecret(ctx, tx, p)
			}
			if err == nil && changed != 0 && g.HasLines() {
				onLine, err = lineOwnerOf(ctx, tx, p.TripID)
			}
		case marketTick:
			var p marketTickPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			err = g.tickMarket(ctx, tx, p)
		case newDay:
			err = g.beginDay(ctx, tx)
		case borderDue:
			var p borderStepPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			hasOpened, err = g.stepAtBorder(ctx, tx, p)
			isPublic = hasOpened
		case welcome:
			var p welcomePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.welcomeLater(ctx, tx, p)
		case leaseDue:
			var p leaseDuePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			if p.TrailerID != 0 {
				changed, owner, err = g.payForTrailer(ctx, tx, p)
			} else {
				changed, owner, err = g.payLease(ctx, tx, p)
			}
		case dispatcherLooks:
			var p dispatcherPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			err = g.lookAtTrucks(ctx, tx, p)
		case planTruck:
			var p planTruckPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, owner, err = g.planTruck(ctx, tx, p.TruckID)
		case dispatcherWage:
			var p dispatcherPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.payDispatcher(ctx, tx, p)
		case homeWage:
			var p homeWagePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.layWage(ctx, tx, p)
		case yardReady:
			var p yardReadyPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.finishInYard(ctx, tx, p)
			inYards, isOnMap = true, true
		case yardFuel:
			var p yardFuelPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.fillStation(ctx, tx, p)
			inYards = true
		case fuelTaken:
			var p fuelTakenPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			err = tx.QueryRow(ctx, `SELECT company_id FROM yard WHERE id = $1`, p.YardID).Scan(&owner)
			inYards = true
		case marketOpens:
			var p marketOpensPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, owner, err = openMarketOf(ctx, tx, p)
		case waitsLong:
			var p waitsLongPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.remind(ctx, tx, p)
		case ownLoads:
			var p ownLoadsPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.bringOwnLoads(ctx, tx, p)
		case newCalls:
			var p newCallsPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.bringCalls(ctx, tx, p)
		case serviceDone:
			var p serviceDonePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.payForJob(ctx, tx, p)
		case yardBill:
			var p yardBillPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.billYards(ctx, tx, p)
			inYards = true
			if g.HasLines() {
				onLine = owner // its land is on the same bill
			}
		case nextTrouble:
			err, isPublic = g.beginNextTrouble(ctx, tx), true
		case nextClosure:
			isPublic, err = g.beginNextClosure(ctx, tx)
		case closureHits, closureAgain:
			var p closurePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			if kind == closureAgain {
				err = g.tellWhoGoesThere(ctx, tx, p.ClosureID)
			} else {
				changed, err = g.meetClosure(ctx, tx, p)
			}
		case othersSee:
			var p othersSeePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.tellOthers(ctx, tx, p)
		case radioWarns:
			var p warningPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.hearWarning(ctx, tx, p)
		case troubleHits:
			var p troublePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.hit(ctx, tx, p)
		case troubleOver:
			var p troublePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.goOn(ctx, tx, p)
		case breakDown:
			var p breakDownPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.breakVehicle(ctx, tx, p)
		case nextStep:
			var p nextStepPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = g.goOnAfterRest(ctx, tx, p.TruckID)
		case feeFalls:
			var p feeFallsPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			err = g.tellFees(ctx, p.CompanyID)
		case nextFinds:
			err = g.lookForFinds(ctx, tx)
		case hearOfFind:
			var p hearPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			owner, err = g.hearOfFind(ctx, tx, p.CompanyID)
		case barnReady:
			var p barnPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, owner, err = g.finishStep(ctx, tx, p)
		case nextAd:
			err = g.bringAds(ctx, tx)
		case nextCarrierAd:
			err = g.bringCarrierAds(ctx, tx)
		case nextCarrierFinds:
			err = g.lookForCarrierFinds(ctx, tx)
		case hearOfCarrierFind:
			var p hearPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.hearOfCarrierFind(ctx, tx, p.CompanyID)
		case carrierFindReady:
			var p barnPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.finishCarrierStep(ctx, tx, p)
		case nextCheck:
			err = g.beginNextCheck(ctx, tx)
		case checkAhead:
			var p troublePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			err = g.comeToCheck(ctx, tx, p)
		case weighTruck:
			var p weighPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, owner, err = g.weigh(ctx, tx, p)
		case lineOffers:
			var p lineOffersPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			newOffers, err = g.bringLineOffers(ctx, tx, p)
		case runwayNews:
			newOffers = true // everybody looks at the lines again
		case lineStep:
			var p lineStepPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.stepOnLine(ctx, tx, p)
		case lineShed:
			var p lineShedPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.bringShedOrders(ctx, tx, p)
		case lineEnergy:
			var p lineEnergyPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.fillStore(ctx, tx, p)
		case lineLandReady:
			var p lineLandPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.finishOnLand(ctx, tx, p)
			hasNewLand = onLine != 0
		case carArrives:
			var p carArrivesPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			withCar, err = g.endCarTrip(ctx, tx, p)
		case lineGoOn:
			var p lineGoOnPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.goOnLater(ctx, tx, p)
		case lineDebt:
			var p lineLeasePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.payCarrierDebt(ctx, tx, p)
		case lineLease:
			var p lineLeasePayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.payCarrierLease(ctx, tx, p)
		case lineCrew:
			var p lineCrewPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.crewNews(ctx, tx, p)
		case lineTruck:
			var p lineTruckPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			onLine, err = g.arriveHired(ctx, tx, p)
		default:
			err = fmt.Errorf("unknown event kind %q", kind)
		}
		if err != nil || isBrief {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE game_event SET done_at = $2 WHERE id = $1`, id, g.now())
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) && id == 0 {
		return false, nil
	}
	if err != nil {
		if id == 0 || ctx.Err() != nil {
			return false, err
		}
		// Set the event aside for a while so that it cannot block the others.
		slog.Error("event failed", "event", id, "error", err)
		_, err = g.db.Exec(ctx, `UPDATE game_event SET attempts = attempts + 1, last_error = $2, retry_at = $3 WHERE id = $1`,
			id, err.Error(), g.now().Add(retryDelay))
		return err == nil, err
	}
	// The event is done. Whatever goes wrong now must not stop the server, either.
	return true, caught(fmt.Sprintf("what follows event %d", id), func() error {
		if onLine != 0 || newOffers {
			g.tellLines(onLine)
		}
		if hasNewLand {
			g.landsChanged(ctx, onLine)
		}
		if withCar != 0 {
			g.tellCar(withCar)
		}
		if hasOpened {
			if err := g.afterOpening(ctx); err != nil {
				return err
			}
		}
		if isPublic {
			if err := g.loadTrouble(ctx); err != nil {
				return err
			}
			if _, err := g.loadClosures(ctx); err != nil {
				return err
			}
			g.OnTruckChange(0)
		}
		if owner != 0 {
			g.OnNextChange(owner, changed)
			if inYards {
				if isOnMap {
					if err := g.mapHasChanged(ctx); err != nil {
						return err
					}
				}
				g.tellYardLoads(ctx, owner)
			}
		} else if changed != 0 {
			g.OnTruckChange(changed)
		}
		return nil
	})
}

// endSegment moves a trip to its next stage, or completes it. It returns the
// truck that changed, or 0 when the event was already applied.
func (g *Game) endSegment(ctx context.Context, tx pgx.Tx, p segmentEndPayload) (int64, error) {
	var truckID, companyID int64
	var state string
	var current int
	if err := tx.QueryRow(ctx, `SELECT t.truck_id, k.company_id, t.state, t.current_seq
		FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.id = $1 FOR UPDATE OF t`, p.TripID).
		Scan(&truckID, &companyID, &state, &current); err != nil {
		return 0, fmt.Errorf("trip %d: %w", p.TripID, err)
	}
	if state != "active" || current != p.Seq {
		return 0, nil
	}
	var kind string
	var startsAt, endsAt time.Time
	// After a change of the plan, the stage can last longer. Then it has got
	// another event.
	if err := tx.QueryRow(ctx, `SELECT ends_at FROM trip_segment WHERE trip_id = $1 AND seq = $2`, p.TripID, p.Seq).Scan(&endsAt); err != nil || endsAt.After(g.now()) {
		return 0, err
	}
	if err := takeFetched(ctx, tx, companyID, truckID, p.TripID, p.Seq, endsAt); err != nil {
		return 0, err
	}
	err := tx.QueryRow(ctx, `SELECT kind, starts_at, ends_at FROM trip_segment WHERE trip_id = $1 AND seq = $2`, p.TripID, p.Seq+1).
		Scan(&kind, &startsAt, &endsAt)
	if err == nil {
		if kind == string(sim.Rest) {
			if err := send(ctx, tx, companyID, story.FirstRest, startsAt); err != nil {
				return 0, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE trip SET current_seq = $2 WHERE id = $1`, p.TripID, p.Seq+1); err != nil {
			return 0, err
		}
		return truckID, schedule(ctx, tx, endsAt, segmentEnd, segmentEndPayload{p.TripID, p.Seq + 1})
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	// Arrival counts from the planned time, not from when the server got to it.
	// This also locks the truck, so a booking under way is finished first.
	var arrived time.Time
	var meters, way int64
	var turn *turning
	if err := tx.QueryRow(ctx, `SELECT plan->'turn', arrives_at FROM trip WHERE id = $1`, p.TripID).Scan(&turn, &arrived); err != nil {
		return 0, err
	}
	free := arrived // since when the driver is
	if turn != nil && turn.FreeMs > 0 {
		var departed time.Time
		if err := tx.QueryRow(ctx, `SELECT departed_at FROM trip WHERE id = $1`, p.TripID).Scan(&departed); err != nil {
			return 0, err
		}
		if at := departed.Add(g.clock.Real(ms(turn.FreeMs))).Truncate(time.Millisecond); at.Before(free) {
			free = at
		}
	}
	if turn != nil && turn.Choice == later {
		return truckID, g.arriveAtStop(ctx, tx, companyID, truckID, p.TripID, *turn, arrived, arrived)
	}
	if err := tx.QueryRow(ctx, `UPDATE truck SET city_id = CASE WHEN NOT $2 THEN t.to_city END, place_id = CASE WHEN NOT $2 THEN t.to_place END,
			tank_ml = coalesce((t.tank->'after'->>'ml')::bigint, truck.tank_ml), tank_value = coalesce((t.tank->'after'->>'value')::bigint, truck.tank_value),
			meters = truck.meters + t.way, worn_meters = truck.worn_meters + t.worn_meters, worn_meter_tonnes = truck.worn_meter_tonnes + t.worn_meter_tonnes
		FROM (SELECT t.*, (SELECT coalesce(sum(r.meters), 0) FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id)::bigint + t.extra_meters AS way FROM trip t WHERE t.id = $1) t
		WHERE truck.id = t.truck_id RETURNING truck.meters, t.way`, p.TripID, turn.isOnRoad()).Scan(&meters, &way); err != nil {
		return 0, err
	}
	if turn.isOnRoad() {
		if err := g.arriveAtStop(ctx, tx, companyID, truckID, p.TripID, *turn, arrived, free); err != nil {
			return 0, err
		}
	}
	if err := noteTrip(ctx, tx, p.TripID, meters-way, meters); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE driver SET hours = t.hours_after, hours_at = $2, trips = trips + 1
		FROM trip t WHERE t.id = $1 AND driver.id = t.driver_id`, p.TripID, free); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE trip SET state = 'done', plan = NULL, cover = NULL WHERE id = $1`, p.TripID); err != nil {
		return 0, err
	}
	if err := g.settle(ctx, tx, p.TripID); err != nil {
		return 0, err
	}
	if err := g.bringLineLoad(ctx, tx, companyID, p.TripID, arrived); err != nil {
		return 0, err
	}
	if err := g.countHelp(ctx, tx, p.TripID); err != nil {
		return 0, err
	}
	dogJumpsOut, err := dogIsHome(ctx, tx, truckID)
	if err != nil {
		return 0, err
	}
	if !turn.isOnRoad() {
		if err := g.recordArrival(ctx, tx, p.TripID); err != nil {
			return 0, err
		}
	}
	if err := g.startNext(ctx, tx, companyID, truckID); err != nil {
		return 0, err
	}
	if err := sendBack(ctx, tx, truckID, arrived); err != nil {
		return 0, err
	}
	// Also if it has set out again. Then its next load has become a trip, and there
	// is room for another one.
	if err := g.askDispatcher(ctx, tx, companyID, truckID); err != nil {
		return 0, err
	}
	if dogJumpsOut {
		if err := dogStays(ctx, tx, truckID); err != nil {
			return 0, err
		}
	}
	if err := endTraining(ctx, tx, companyID); err != nil {
		return 0, err
	}
	// The last one, when nobody else can work for the company: two vans can come to the same
	// place at the same moment.
	return truckID, g.writePostcard(ctx, tx, p.TripID)
}

// settle books what a finished trip earned and cost.
func (g *Game) settle(ctx context.Context, tx pgx.Tx, tripID int64) error {
	var companyID, fuel, tolls, wages, upkeep, dispatcher, service, fines, ferry, penalty int64
	var reward *int64
	var isStopped bool
	var arrived time.Time
	var due *time.Time
	if err := tx.QueryRow(ctx, `SELECT k.company_id, t.arrives_at, t.fuel, t.tolls, t.wages, t.upkeep, t.dispatcher, t.service, t.fines, t.ferry, f.reward, f.due_at, t.penalty, t.stopped IS NOT NULL
		FROM trip t JOIN truck k ON k.id = t.truck_id LEFT JOIN freight f ON f.id = t.freight_id WHERE t.id = $1`, tripID).
		Scan(&companyID, &arrived, &fuel, &tolls, &wages, &upkeep, &dispatcher, &service, &fines, &ferry, &reward, &due, &penalty, &isStopped); err != nil {
		return err
	}
	var paid sim.Money
	isPart := reward != nil && *reward == 0 // of the way of a load for a train. The customer pays in the end.
	if reward != nil && !isPart {
		paid = sim.Payment(sim.Money(*reward), lateness(g.clock, arrived, *due))
		if err := book(ctx, tx, companyID, arrived, "freight", &tripID, entry{"freight", paid}); err != nil {
			return err
		}
	}
	if penalty > 0 {
		if err := book(ctx, tx, companyID, arrived, "penalty", &tripID, entry{"freight", sim.Money(-penalty)}); err != nil {
			return err
		}
	}
	if fuel+tolls+wages+upkeep == 0 {
		return nil // started before version 0.3.0, or stopped before it left
	}
	if !isStopped && !isPart && paid < sim.Money(fuel+tolls+wages+upkeep+dispatcher+service+fines+ferry) {
		if err := send(ctx, tx, companyID, story.FirstLoss, arrived); err != nil {
			return err
		}
	}
	costs := []entry{{"fuel", sim.Money(-fuel)}, {"tolls", sim.Money(-tolls)}, {"wages", sim.Money(-wages)}, {"upkeep", sim.Money(-upkeep)}}
	if dispatcher > 0 {
		costs = append(costs, entry{"dispatcher", sim.Money(-dispatcher)})
	}
	if service > 0 {
		costs = append(costs, entry{"service", sim.Money(-service)})
	}
	if fines > 0 {
		costs = append(costs, entry{"fines", sim.Money(-fines)})
	}
	if ferry > 0 {
		costs = append(costs, entry{"ferry", sim.Money(-ferry)})
	}
	return book(ctx, tx, companyID, arrived, "trip_costs", &tripID, costs...)
}
