package game

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A trip is worked out as a whole when it begins. When something happens on the
// way, it is worked out again from the same facts, together with what has
// happened. Everything before that moment comes out as it was, so only the rest
// of the trip changes.

// happening is something on the way of a trip that makes the vehicle stand still,
// or take another road.
type happening struct {
	id      int64  // of the incident, 0 before the trip has begun
	kind    string // breakdown, trouble, check, tooHeavy or warned
	cause   string
	trouble int64
	leg     int
	at      time.Duration // driving time on the leg
	hold    time.Duration // game time
	price   sim.Money
	fine    sim.Money
	choice  string
	around  *wayAround // nil as long as nobody has found one

	from, until time.Time // when the trouble is there, zero for a breakdown
	happened    time.Time
}

const (
	breakdown = "breakdown"
	trouble   = "trouble"

	goAround = "around"
	waitHere = "wait"
)

// wayAround is another road for a part of a leg. The zero value says that there
// is none.
type wayAround struct {
	RoadID int64  `json:"road"`
	Route  string `json:"route"` // its public id
	AtMs   int64  `json:"at"`    // driving time on the leg where it begins
	BackMs int64  `json:"back"`
	TakeMs int64  `json:"take"`
	Meters int64  `json:"meters"` // longer than the part of the leg, never negative

	// AheadMs is how much driving time before that the player has decided for it, so
	// that the driver can look for another place to stop.
	AheadMs int64 `json:"ahead"`
}

// DetourView is a road that a trip takes besides those of its legs.
type DetourView struct {
	RouteID string `json:"routeId"`
	Meters  int64  `json:"meters"` // longer than the skipped part of the leg

	roadID int64
	skips  *skipped // only for a way around a check, which others may not see
}

// skipped is a part of a leg, as driving time.
type skipped struct {
	FromMs int64 `json:"from"`
	ToMs   int64 `json:"to"`
}

// facts are what a trip is worked out from. They are stored with the trip and
// have the secret of the driver.
type facts struct {
	Hours        sim.DriverHours `json:"hours"` // at the departure
	Rates        sim.Rates       `json:"rates"`
	Model        string          `json:"model"`
	Wage         int             `json:"wage"`
	Traits       []string        `json:"traits"`
	Legs         []leg           `json:"legs"`
	HandlingMs   int64           `json:"handlingMs"`
	Reward       *sim.Money      `json:"reward"` // null without freight
	Due          time.Time       `json:"due"`
	ByDispatcher bool            `json:"byDispatcher"`

	// Trips from before there were trailers have none of these.
	Trailer sim.TrailerKind `json:"trailer"` // empty without one
	SwapMs  int64           `json:"swapMs"`  // to change it at the start
	Tonnes  float64         `json:"tonnes"`

	Breakfast int   `json:"breakfast,omitempty"` // see sim.Driver
	PapersMs  int64 `json:"papersMs,omitempty"`  // how much sooner it is loaded

	ServiceMs int64     `json:"serviceMs,omitempty"` // in the own workshop, before that
	PerLoad   sim.Money `json:"perLoad,omitempty"`   // for the dispatcher, 0 for the usual amount

	Fetch *fetching  `json:"fetch,omitempty"` // another trailer on the way
	Turn  *turning   `json:"turn,omitempty"`  // the player ends the trip before its goal, or lets it wait
	Parks []parking  `json:"parks,omitempty"` // where it has waited because of that
	Sea   []seaFacts `json:"ferries,omitempty"`

	Care *careFacts `json:"care,omitempty"` // null if the maintenance is paid with every kilometre

	Fuel *fuelFacts `json:"fuel"` // null for trips from before there were tanks
	Shut []shut     `json:"shut"` // what the driver knows about closed stops on his road
}

func factsOf(p plan) facts {
	f := facts{Hours: p.hours, Rates: *p.rates, Model: p.crew.Model.ID, Wage: p.crew.Driver.Wage, Traits: p.crew.Driver.Traits, Legs: p.legs, ByDispatcher: p.byDispatcher,
		Trailer: p.crew.Trailer.Kind, SwapMs: p.swap.Milliseconds(), ServiceMs: p.service.Milliseconds(), PerLoad: p.perLoad, Breakfast: p.crew.Driver.Breakfast, Fetch: p.fetch, Care: p.care, Fuel: p.fuel, Shut: p.shut, Sea: p.sea}
	if p.freight != nil {
		f.HandlingMs, f.Reward, f.Due = p.freight.handling.Milliseconds(), &p.freight.reward, p.freight.dueAt
		f.Tonnes, f.PapersMs = p.freight.tonnes, p.papers.Milliseconds()
	}
	return f
}

func (f facts) plan(departs time.Time) plan {
	p := plan{hours: f.Hours, rates: &f.Rates, legs: f.Legs, departs: departs, byDispatcher: f.ByDispatcher, happenings: []happening{}, swap: ms(f.SwapMs), service: ms(f.ServiceMs), papers: ms(f.PapersMs), sea: f.Sea, perLoad: f.PerLoad, fetch: f.Fetch, turn: f.Turn, parks: f.Parks, care: f.Care, fuel: f.Fuel, shut: f.Shut,
		crew: sim.Crew{Model: sim.ModelByID(f.Model), Driver: sim.Driver{Wage: f.Wage, Traits: f.Traits, Breakfast: f.Breakfast}}}
	if p.shut == nil {
		p.shut = []shut{} // from before stops could close, or nobody has told the driver
	}
	p.vehicle = p.crew.Model.Type
	if f.Trailer != "" {
		p.crew.Trailer = sim.TrailerOf(f.Trailer)
	}
	if f.Reward != nil {
		p.freight = &freightOrder{reward: *f.Reward, dueAt: f.Due, handling: ms(f.HandlingMs), tonnes: f.Tonnes}
	}
	return p
}

// calculate fills in the stages, times and costs of a plan that knows where it
// begins, with which hours of the driver and what happens on the way.
func (g *Game) calculate(p plan) plan {
	if p.happenings == nil { // not begun yet, so it meets what everybody can see
		p.happenings = g.troubleOn(p.vehicle, p.legs)
	}
	if p.shut == nil {
		p.shut = g.shutOn(p.legs)
	}
	slices.SortStableFunc(p.happenings, func(a, b happening) int { return cmp.Or(cmp.Compare(a.leg, b.leg), cmp.Compare(a.at, b.at)) })
	planned := p.legs
	if p.turn != nil && p.turn.Then != nil {
		p.legs = append(slices.Clone(p.legs[:p.turn.Leg+1]), *p.turn.Then) // a load on board is always on the last leg
	}
	work := make([]sim.Leg, len(p.legs))
	first := make([]int, len(p.legs)) // happening of each leg
	for i, l := range p.legs {
		work[i] = l.work(p.freight)
		if l.Loaded {
			work[i].Load -= p.papers
		}
		first[i], _ = slices.BinarySearchFunc(p.happenings, i, func(h happening, leg int) int { return cmp.Compare(h.leg, leg) })
	}
	work[0].Service, work[0].Swap = p.service, p.swap
	if p.care != nil {
		work[0].Shop = ms(p.care.TakesMs)
	}
	if p.fetch != nil {
		work[p.fetch.After].SwapAt = sim.SwapTime
	}
	g.setSail(p, work)
	g.goToPump(p, work)
	g.close(p, work)
	departs := g.clock.Game(p.departs)
	p.costs.Service, p.costs.Fines = 0, 0
	for _, h := range p.happenings {
		l := &work[h.leg]
		hold := sim.Hold{Kind: sim.Repair, At: h.at, For: h.hold}
		switch h.kind {
		case check:
			hold.Kind = sim.Check
		case tooHeavy:
			hold.Kind = sim.UnloadRest
		case trouble:
			hold.Kind, hold.From, hold.Until = sim.Wait, max(g.clock.Game(h.from).Sub(departs), 0), g.clock.Game(h.until).Sub(departs)
			if hold.Until <= 0 {
				hold.For = 0 // it was over before the departure
			}
		case warned:
			hold.Kind = sim.Wait // for nothing, so it leaves no trace
		}
		if h.choice == goAround && h.around != nil && h.around.RoadID != 0 && l.Around == nil {
			l.Around = &sim.Bypass{At: ms(h.around.AtMs), Back: ms(h.around.BackMs), Take: ms(h.around.TakeMs), Ahead: ms(h.around.AheadMs)}
		}
		l.Holds = append(l.Holds, hold)
		p.costs.Service, p.costs.Fines = p.costs.Service+h.price, p.costs.Fines+h.fine
	}
	service, fines := p.costs.Service, p.costs.Fines
	p.legs = planned
	p = p.drive(work)

	// Which other roads it takes.
	p.detours, p.detourOf, p.extra = nil, make([]int, len(p.segments)), 0
	index := map[int64]int{}
	use := func(road int64, route string, meters int64) int {
		if i, ok := index[road]; ok {
			return i
		}
		index[road] = len(p.detours)
		p.detours, p.extra = append(p.detours, DetourView{RouteID: route, Meters: meters, roadID: road}), p.extra+meters
		return index[road]
	}
	for i, s := range p.segments {
		p.detourOf[i] = -1
		switch s.Way {
		case sim.ToStop:
			stop := p.legs[s.Leg].Stops[s.Stop-1]
			p.detourOf[i] = use(stop.In, stop.InRoute, stop.Meters)
		case sim.FromStop:
			stop := p.legs[s.Leg].Stops[s.Stop-1]
			p.detourOf[i] = use(stop.Out, stop.OutRoute, 0)
		case sim.Around:
			for _, h := range p.happenings {
				if h.leg == s.Leg && h.choice == goAround && h.around != nil && h.around.RoadID != 0 {
					p.detourOf[i] = use(h.around.RoadID, h.around.Route, h.around.Meters)
					if h.kind == warned {
						p.detours[p.detourOf[i]].skips = &skipped{h.around.AtMs, h.around.BackMs}
					}
					break
				}
			}
		}
	}
	p.extra += p.cut()
	p.firstOf = first
	p.costs = p.towing().CostOf(*p.rates, p.meters(), p.segments)
	if free := g.withoutTolls(p); free > 0 {
		p.costs.Tolls = p.towing().CostOf(*p.rates, max(p.meters()-free, 0), nil).Tolls
	}
	p.costs.Ferry = fares(p.segments, work)
	if p.care != nil {
		p.costs.Upkeep = p.care.Price // of the parts, and nothing for the kilometres
	}
	if p.fuel != nil {
		p.burns = p.towing().Burns(*p.rates, p.meters())
		var fill *sim.Fill
		p.filled, fill = g.filledAt(p)
		use := p.use()
		use.Fill = fill
		p.used = use.Result()
		p.tankAfter, p.costs.Fuel = p.used.After, p.used.Costs
	}
	p.costs.Service, p.costs.Fines = service, fines
	if p.byDispatcher {
		p.costs.Dispatcher = cmp.Or(p.perLoad, sim.DispatcherPerLoad)
	}
	return p
}

// cause says what makes the vehicle stand on the road in a segment, or nothing.
func (p plan) cause(s sim.Segment) *string {
	if s.Hold == 0 {
		return nil
	}
	return new(p.happenings[p.firstOf[s.Leg]+s.Hold-1].cause)
}

// stopOf returns the id of the stop where the vehicle is in a stage, or nothing. A
// check stands right at one.
func (p plan) stopOf(s sim.Segment) string {
	stops := p.legs[s.Leg].Stops
	if s.Stop > 0 {
		return stops[s.Stop-1].ID
	}
	if s.Kind == sim.Check || s.Kind == sim.UnloadRest {
		for _, stop := range stops {
			if stop.In == 0 && stop.At == s.DriveFrom.Milliseconds() {
				return stop.ID
			}
		}
	}
	return ""
}

// views are the stages of a plan as the page needs them, and as they are stored.
func (g *Game) views(p plan) []SegmentView {
	list := make([]SegmentView, len(p.segments))
	for i, s := range p.segments {
		v := SegmentView{
			Kind:      string(s.Kind),
			Leg:       s.Leg,
			StartsAt:  p.departs.Add(g.clock.Real(s.Start)).UnixMilli(),
			EndsAt:    p.departs.Add(g.clock.Real(s.End)).UnixMilli(),
			DriveFrom: s.DriveFrom.Milliseconds(),
			DriveTo:   s.DriveTo.Milliseconds(),
			Cause:     p.cause(s),
		}
		if p.detourOf[i] >= 0 {
			v.Detour = &p.detourOf[i]
		}
		if id := p.stopOf(s); id != "" {
			v.Stop = stopRef(id)
		}
		list[i] = v
	}
	return list
}

// StopRef is a place where a vehicle stands on its way.
type StopRef struct {
	ID   string  `json:"id"`
	Kind string  `json:"kind"`
	Name string  `json:"name"` // empty for most
	Near string  `json:"near"`
	Fuel bool    `json:"fuel"`
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`
}

// stopRef returns nil for a stop that a newer map does not have any more.
func stopRef(id string) *StopRef {
	s, ok := stopByID(id)
	if !ok {
		return nil
	}
	return &StopRef{s.ID, s.Kind, s.Name, s.Near, s.Fuel, s.Lon, s.Lat}
}

// storedStage is a stage as the database gives it.
type storedStage struct {
	SegmentView
	StopID *string `json:"stopId"`
}

func viewsOf(stored []storedStage) []SegmentView {
	list := make([]SegmentView, len(stored))
	for i, s := range stored {
		list[i] = s.SegmentView
		if s.StopID != nil {
			list[i].Stop = stopRef(*s.StopID)
		}
	}
	return list
}

// store writes the stages of a trip, in place of those that it has.
func (g *Game) store(ctx context.Context, tx pgx.Tx, tripID int64, p plan, views []SegmentView) error {
	batch := &pgx.Batch{}
	batch.Queue(`DELETE FROM trip_segment WHERE trip_id = $1`, tripID)
	batch.Queue(`DELETE FROM trip_detour WHERE trip_id = $1`, tripID)
	for i, d := range p.detours {
		var from, to *int64
		if d.skips != nil {
			from, to = &d.skips.FromMs, &d.skips.ToMs
		}
		batch.Queue(`INSERT INTO trip_detour (trip_id, seq, route_id, meters, skips_from_ms, skips_to_ms) VALUES ($1, $2, $3, $4, $5, $6)`, tripID, i, d.roadID, d.Meters, from, to)
	}
	for i, s := range views {
		var stop *string
		if id := p.stopOf(p.segments[i]); id != "" {
			stop = &id
		}
		batch.Queue(`INSERT INTO trip_segment (trip_id, seq, kind, leg, starts_at, ends_at, drive_from_ms, drive_to_ms, detour, stop_id, cause)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
			tripID, i, s.Kind, s.Leg, time.UnixMilli(s.StartsAt), time.UnixMilli(s.EndsAt), s.DriveFrom, s.DriveTo, s.Detour, stop, s.Cause)
	}
	return tx.SendBatch(ctx, batch).Close()
}

// running is a trip on the road that can still change.
type running struct {
	id, truckID, companyID int64
	driverID               *int64
	current                int // stage
	facts                  facts
	departed               time.Time
	plan                   plan          // as it is now
	stages                 []SegmentView // as they are stored
	track                  track         // the same, with what others see
	closed                 []shut        // on its road since it began, without what the driver knows
	helpers                []helper      // that could come to its breakdown now, only for a question about that
}

// now returns the stage that a trip is at. A plan that was worked out by another
// version can have other stages than those that are stored, so only the stored
// ones count.
func (r running) now() (SegmentView, bool) {
	if r.current >= len(r.stages) {
		return SegmentView{}, false
	}
	return r.stages[r.current], true
}

var (
	errNotRunning = errors.New("the trip is over, or from a version in which nothing happened on the road")
	errPast       = errors.New("the new plan of a trip changes what has happened already")
)

// lockTrip reads a trip on the road and locks it, and then the truck, like when a
// trip ends.
func (g *Game) lockTrip(ctx context.Context, tx pgx.Tx, tripID int64) (r running, err error) {
	return g.lockTripIn(ctx, tx, tripID, "active")
}

func (g *Game) lockTripIn(ctx context.Context, tx pgx.Tx, tripID int64, state string) (r running, err error) {
	var truckID int64
	err = tx.QueryRow(ctx, `SELECT truck_id FROM trip WHERE id = $1 FOR UPDATE`, tripID).Scan(&truckID)
	if err == nil {
		_, err = tx.Exec(ctx, `SELECT FROM truck WHERE id = $1 FOR NO KEY UPDATE`, truckID)
	}
	if err != nil {
		return r, err
	}
	return g.readTrip(ctx, tx, tripID, state)
}

// readTrip does so without a lock, for somebody who only looks.
func (g *Game) readTrip(ctx context.Context, tx pgx.Tx, tripID int64, state string) (r running, err error) {
	r.id = tripID
	var data []byte
	var stages []storedStage
	err = tx.QueryRow(ctx, `SELECT t.truck_id, k.company_id, t.driver_id, t.current_seq, t.plan, t.departed_at, `+tripSegments+`, `+tripDetours+`, t.cover FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE t.id = $1 AND t.state = $2 AND t.plan IS NOT NULL`, tripID, state).
		Scan(&r.truckID, &r.companyID, &r.driverID, &r.current, &data, &r.departed, &stages, &r.track.detours, &r.track.cover)
	if errors.Is(err, pgx.ErrNoRows) {
		return r, errNotRunning
	} else if err != nil {
		return r, err
	}
	if err := json.Unmarshal(data, &r.facts); err != nil {
		return r, err
	}
	r.stages = viewsOf(stages)
	r.track.stages = r.stages
	list, err := happeningsOf(ctx, tx, tripID)
	if err != nil {
		return r, err
	}
	r.plan = g.withHappenings(r.facts, r.departed, list)
	r.closed, err = closedOn(ctx, tx, r.facts, r.departed)
	return r, err
}

// withHappenings works out the trip with what has happened.
func (g *Game) withHappenings(f facts, departed time.Time, list []happening) plan {
	p := f.plan(departed)
	p.happenings = append(p.happenings, list...)
	return g.calculate(p)
}

func happeningsOf(ctx context.Context, q querier, tripID int64) ([]happening, error) {
	rows, err := q.Query(ctx, `SELECT i.id, i.kind, i.cause, coalesce(i.trouble_id, 0), i.leg, i.at_ms, i.hold_ms, i.price, i.fine, coalesce(i.choice, ''), i.around, i.happened_at, t.starts_at, t.ends_at
		FROM incident i LEFT JOIN trouble t ON t.id = i.trouble_id WHERE i.trip_id = $1 AND i.kind <> 'closed' ORDER BY i.id`, tripID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (h happening, err error) {
		var at, hold, price, fine int64
		var from, until *time.Time
		err = row.Scan(&h.id, &h.kind, &h.cause, &h.trouble, &h.leg, &at, &hold, &price, &fine, &h.choice, &h.around, &h.happened, &from, &until)
		h.at, h.hold, h.price, h.fine = ms(at), ms(hold), sim.Money(price), sim.Money(fine)
		if from != nil {
			h.from, h.until = *from, *until
		}
		return h, err
	})
}

// replan works out a locked trip again after its incidents have changed, and
// stores the result. What had happened by a moment must come out as it was. That
// is now, or earlier if the server is behind. If others see something else, that ends
// here, because now something happens that they may see. It stays their past.
func (g *Game) replan(ctx context.Context, tx pgx.Tx, r running, by time.Time) (plan, error) {
	list, err := happeningsOf(ctx, tx, r.id)
	if err != nil {
		return plan{}, err
	}
	f, p := g.again(r, list, by)
	seen := r.track.coverUntil(by)
	views, now := g.views(p), by.UnixMilli()
	// Nothing has begun yet if the driver is still on the way to the vehicle.
	if at, ok := r.now(); !ok || r.current >= len(views) || r.current > 0 && at.StartsAt > now {
		return plan{}, fmt.Errorf("trip %d is at stage %d of %d already, which begins at %d, now is %d, and the new plan has %d (%s): %w", r.id, r.current, len(r.stages), at.StartsAt, now, len(views), bothPlans(r.stages, views), errPast)
	}
	for i, s := range r.stages {
		if s.StartsAt >= now {
			break // what begins only now can still be something else
		}
		// A stage that is over stays as it was, and the one of now does not end before now.
		if i >= len(views) || views[i].StartsAt != s.StartsAt || views[i].Kind != s.Kind || views[i].Leg != s.Leg || views[i].DriveFrom != s.DriveFrom ||
			s.EndsAt <= now && views[i].EndsAt != s.EndsAt || views[i].EndsAt < min(s.EndsAt, now) {
			return plan{}, fmt.Errorf("trip %d, stage %d, and it is at %d, now is %d (%s): %w", r.id, i, r.current, now, bothPlans(r.stages, views), errPast)
		}
	}
	if err := g.store(ctx, tx, r.id, p, views); err != nil {
		return p, err
	}
	worn := p.strain()
	if _, err := tx.Exec(ctx, `UPDATE trip SET arrives_at = $2, hours_after = $3, fuel = $4, tolls = $5, wages = $6, upkeep = $7, service = $8, extra_meters = $9, fines = $10, tank = $11,
			plan = $12, cover = $13, worn_meters = $14, worn_meter_tonnes = $15, ferry = $16 WHERE id = $1`,
		r.id, p.arrives(g.clock), p.hoursAfter, int64(p.costs.Fuel), int64(p.costs.Tolls), int64(p.costs.Wages), int64(p.costs.Upkeep), int64(p.costs.Service), p.extra, int64(p.costs.Fines), p.tankUse(), f, seen, worn.Meters, worn.MeterTonnes, int64(p.costs.Ferry)); err != nil {
		return p, err
	}
	if err := g.moveQuestions(ctx, tx, r.id, p, by); err != nil {
		return p, err
	}
	if err := g.moveSecrets(ctx, tx, r.id, p); err != nil {
		return p, err
	}
	if err := g.writeAboutClosed(ctx, tx, r, p, by); err != nil {
		return p, err
	}
	if seen != nil {
		if err := g.tellOthersLater(ctx, tx, r.id, now); err != nil {
			return p, err
		}
	}
	// The stage that runs now can end at another time. The event for the old end
	// finds nothing to do.
	return p, schedule(ctx, tx, time.UnixMilli(views[r.current].EndsAt), segmentEnd, segmentEndPayload{r.id, r.current})
}

// bothPlans is only for the log, to find out why two plans of a trip do not fit together.
func bothPlans(old, now []SegmentView) string {
	var text strings.Builder
	for i, list := range [][]SegmentView{old, now} {
		fmt.Fprint(&text, []string{"old", "; new"}[i])
		for n, s := range list {
			fmt.Fprintf(&text, " %d:%s/%d %d-%d", n, s.Kind, s.Leg, s.StartsAt, s.EndsAt)
		}
	}
	return text.String()
}

// moveQuestions gives the open questions about trouble and checks a new end, because
// the vehicle can be there earlier or later now. Trouble that will not be there any
// more is no question. Whether a check is still there is a secret.
func (g *Game) moveQuestions(ctx context.Context, tx pgx.Tx, tripID int64, p plan, by time.Time) error {
	for i, h := range p.happenings {
		if h.kind != trouble && h.kind != warned || h.choice != "" {
			continue
		}
		until := by
		if h.kind == warned || g.meets(p, i) {
			point := h.at
			if h.around != nil && h.around.RoadID != 0 {
				point = ms(h.around.AtMs)
			}
			if at, exact, ok := g.when(p, h.leg, point); ok && exact == point {
				until = at
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE driver_message SET until = $2 WHERE incident_id = $1 AND answer IS NULL AND (until > $3 OR $2 > $3)`, h.id, until, by); err != nil {
			return err
		}
	}
	return nil
}

// moveSecrets keeps a breakdown and a check that nobody knows yet at their place on
// the road, so that they happen when the vehicle is there and not before or after.
// One that happens right now is left alone: whoever handles it waits for this trip,
// so waiting for it would never end, and it works out its place again anyway.
func (g *Game) moveSecrets(ctx context.Context, tx pgx.Tx, tripID int64, p plan) error {
	rows, err := tx.Query(ctx, `SELECT id, kind, payload FROM game_event WHERE done_at IS NULL AND kind = ANY ($1) AND (payload->>'tripId')::bigint = $2
		FOR UPDATE SKIP LOCKED`, []string{breakDown, weighTruck}, tripID)
	if err != nil {
		return err
	}
	type secret struct {
		id               int64
		kind             string
		breakDownPayload // the leg and the point are the same for both
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (s secret, err error) {
		err = row.Scan(&s.id, &s.kind, &s.breakDownPayload)
		return s, err
	})
	if err != nil {
		return err
	}
	for _, s := range list {
		at, _, ok := g.when(p, s.Leg, ms(s.AtMs))
		if s.kind == weighTruck {
			at, ok = g.leaves(p, s.Leg, ms(s.AtMs))
		}
		if ok {
			if _, err := tx.Exec(ctx, `UPDATE game_event SET run_at = $2 WHERE id = $1`, s.id, at); err != nil {
				return err
			}
		}
	}
	return nil
}

// when returns the moment at which a vehicle comes by a point of a leg. A part of
// the road that it skips does not count, so then it is the next point that it
// does come by, which is also returned. It returns false if there is none.
func (g *Game) when(p plan, legNo int, at time.Duration) (time.Time, time.Duration, bool) {
	for _, s := range p.segments {
		if s.Leg != legNo || s.Kind != sim.Drive || s.Way != sim.Main || s.DriveTo < at {
			continue
		}
		at = max(at, s.DriveFrom)
		return p.departs.Add(g.clock.Real(s.Start + at - s.DriveFrom)).Truncate(time.Millisecond), at, true
	}
	return time.Time{}, 0, false
}

// leaves returns the moment at which a vehicle drives on from a point of a leg, after
// everything that keeps it there. It returns false if the vehicle never comes by.
func (g *Game) leaves(p plan, legNo int, at time.Duration) (time.Time, bool) {
	for _, s := range p.segments {
		if s.Leg == legNo && s.Kind == sim.Drive && s.Way == sim.Main && s.DriveFrom <= at && s.DriveTo > at {
			return p.departs.Add(g.clock.Real(s.Start + at - s.DriveFrom)).Truncate(time.Millisecond), true
		}
	}
	// It does not drive on from there, because the player wants that. Then it is the moment
	// when everything else is done.
	if t := p.turn; t != nil && t.StopNo > 0 && t.Leg == legNo && ms(t.UntilMs) == at && p.legs[legNo].Stops[t.StopNo-1].In == 0 {
		for i := len(p.segments) - 1; i >= 0; i-- {
			if s := p.segments[i]; s.Leg == legNo && s.DriveTo == at {
				return p.departs.Add(g.clock.Real(s.End)).Truncate(time.Millisecond), true
			}
		}
	}
	return time.Time{}, false
}

// leftTo returns how much driving time a vehicle has now until a point of a leg, or
// 0 if nobody can say that at the moment. It is a little less than that, so that
// nothing of what happens now can change.
func (g *Game) leftTo(p plan, legNo int, at time.Duration) time.Duration {
	now := g.now()
	for _, s := range p.segments {
		start, end := p.departs.Add(g.clock.Real(s.Start)), p.departs.Add(g.clock.Real(s.End))
		if !end.After(now) {
			continue
		}
		switch {
		case s.Leg < legNo:
			return at
		case s.Leg > legNo || s.Way != sim.Main:
			return 0
		case s.Kind == sim.Drive:
			at -= s.DriveFrom + g.gameTime(max(now.Sub(start), 0))
		default:
			at -= s.DriveFrom
		}
		return max(at-2*time.Minute, 0)
	}
	return 0
}

// gameTime returns how much game time passes in some real time.
func (g *Game) gameTime(real time.Duration) time.Duration {
	return time.Duration(float64(real) * g.clock.Speed)
}
