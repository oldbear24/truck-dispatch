package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Times in views are real time in Unix milliseconds. Driving progress is in
// game milliseconds and matches the third value of each route point.

type WorldView struct {
	Now    int64      `json:"now"`
	Epoch  int64      `json:"epoch"`
	Speed  float64    `json:"speed"`
	Cities []CityView `json:"cities"`

	SpecialPlaces []SpecialPlace  `json:"specialPlaces"` // only for vans with a special load. They are not in the lists of the cities.
	GreatRoads    []GreatRoadView `json:"greatRoads"`
	Ferries       []FerryView     `json:"ferries"`
}

type CityView struct {
	City
	Places []Place `json:"places"` // first the one where empty trips to the city end
	IsOpen bool    `json:"isOpen"` // false while the route planner has an older map without this city
}

// Busy is what keeps a vehicle in its city. It can get an order, and leaves after that.
type Busy struct {
	With  string `json:"with"` // "trailer"
	Until int64  `json:"until"`
}

// TruckView is a vehicle of any type.
type TruckView struct {
	ID          int64     `json:"id"`
	Number      int       `json:"number"` // within the company
	Type        string    `json:"type"`   // "truck" or "van", which says what it can carry
	Name        string    `json:"name"`
	CompanyID   int64     `json:"companyId"`
	CompanyName string    `json:"companyName"`
	CityID      *string   `json:"cityId"`
	PlaceID     *string   `json:"placeId"` // both are null while it is on a trip
	Trip        *TripView `json:"trip"`
	At          *AtStop   `json:"at"`   // where it stands on the road. Null in a city and on a trip.
	Next        *NextView `json:"next"` // the next load. Null when there is none, and for other companies.
	AfterNext   *NextView `json:"afterNext"`

	// Steps are all next steps in their order, so also empty drives and a third load. A truck
	// that stands in a city with some waits for the first one, and can get no other order. Null for
	// other companies.
	Steps []*NextView `json:"steps"`

	// Draft says how much is in the draft of this vehicle, so that the page asks only for those that
	// have something. Null for other companies.
	Draft *DraftBrief `json:"draft"`

	Model  string         `json:"model"`
	Look   catalogue.Look `json:"look"`
	Driver *DriverName    `json:"driver"` // null when nobody drives it, and for other companies
	Own    *OwnView       `json:"own"`    // null for other companies

	Trailer *sim.TrailerKind `json:"trailer"` // behind it. Null without one, and for a van.
	Fuel    *TankView        `json:"fuel"`    // null for other companies

	Service     *ServiceView `json:"service"`     // null for other companies, and without a workshop
	ShinesUntil *int64       `json:"shinesUntil"` // it was washed in the own yard. Everybody sees it. Null for most.

	Plate        *Plate `json:"plate"`
	TrailerPlate *Plate `json:"trailerPlate"` // of the trailer behind it, null without one
	Shape        Shape  `json:"shape"`        // how it looks from outside

	Badge *Badge   `json:"badge"` // the highest one for its distance, null without one
	Flags []string `json:"flags"` // countries in its window, empty unless the player wants that

	HasDog  bool `json:"hasDog"`  // Colleague rides along, and everybody can see him in the window
	IsShown bool `json:"isShown"` // in the museum of its company, so it does not stand in the yard and does not drive
}

// DriverName is the driver of a vehicle, as far as its card shows it.
type DriverName struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	ReadyAt int64  `json:"readyAt"` // when the driver is there. Often in the past.
}

// OwnView is how a company has a vehicle.
type OwnView struct {
	IsInherited bool       `json:"isInherited"`
	Value       *sim.Money `json:"value"` // what selling pays now, also for one on the road. Null if it can never be sold.
	Lease       *LeaseNow  `json:"lease"` // null if it is not leased

	IsPlanned       bool    `json:"isPlanned"`       // by the dispatcher, if there is one
	PlanPausedUntil *int64  `json:"planPausedUntil"` // the dispatcher does not touch it until then
	PlanNote        *string `json:"planNote"`        // "noLoad" if none fits the rules, otherwise null
	Desk            int     `json:"desk"`            // of the dispatcher who plans it, 1 or 2
	ShowsFlags      bool    `json:"showsFlags"`      // see TruckView.Flags, which is empty before the first trip
	Busy            *Busy   `json:"busy"`            // it stands and has something to do, null for most
	LooksLaterUntil *int64  `json:"looksLaterUntil"` // until then, the company sees the loads of its goals only some time after it leaves. Null for most.

	Care *CareNow `json:"care"` // how the company looks after its parts
}

// LeaseNow is a lease that is running.
type LeaseNow struct {
	Payment   sim.Money `json:"payment"`
	EveryDays int       `json:"everyDays"`
	NextAt    int64     `json:"nextAt"`
	Deposit   sim.Money `json:"deposit"`
	Missed    int       `json:"missed"` // payments in a row. After two, the vehicle goes back as soon as it stands still.
}

// TripView is a list of legs that follow each other without a pause, and a list
// of stages. Every stage names its leg, also while the truck stands still. So
// the position is always the same calculation: take the share of the stage that
// has passed, go that far from driveFrom to driveTo, and look for this driving
// time on the road of the leg. A trip with more stops only has more legs.
type TripView struct {
	ID         int64         `json:"id"`
	From       string        `json:"from"` // city
	To         string        `json:"to"`
	Legs       []LegView     `json:"legs"`
	Detours    []DetourView  `json:"detours"` // other roads, for a stop or around a trouble
	Meters     int64         `json:"meters"`  // of all legs, with the detours
	DepartedAt int64         `json:"departedAt"`
	ArrivesAt  int64         `json:"arrivesAt"`
	Segments   []SegmentView `json:"segments"`
	Cargo      *string       `json:"cargo"` // null when empty
	Tonnes     *float64      `json:"tonnes"`
	Reward     *sim.Money    `json:"reward"` // null when empty, and for other companies
	DueAt      *int64        `json:"dueAt"`  // the same
	Income     *sim.Money    `json:"income"` // the same, after the penalty for a late delivery

	ByDispatcher bool `json:"byDispatcher"` // false for other companies
	Behind
	Fuel *FuelView `json:"fuel"` // null for other companies, and for a trip from before there were tanks

	FromStop    *StopRef `json:"fromStop"`    // where it began, for one from a stop on the road
	StopsAt     *StopsAt `json:"stopsAt"`     // null for most, and for other companies
	OpensMarket *bool    `json:"opensMarket"` // the company sees the loads of its goal already. Null for other companies.
	MarketAt    *int64   `json:"marketAt"`    // when it will, for one that opens it later. Null for most, and for other companies.

	Ferries []FerryTrip `json:"ferries,omitempty"`
}

type SegmentView struct {
	Kind      string `json:"kind"`
	Leg       int    `json:"leg"` // index in the legs of the trip
	StartsAt  int64  `json:"startsAt"`
	EndsAt    int64  `json:"endsAt"`
	DriveFrom int64  `json:"driveFrom"`
	DriveTo   int64  `json:"driveTo"`

	Detour *int     `json:"detour"` // index in the detours. The driving time is on that road, and not on that of the leg.
	Stop   *StopRef `json:"stop"`   // where it stands or drives to, or comes from
	Cause  *string  `json:"cause"`  // why it stands on the road
}

type Quote struct {
	From      string        `json:"from"`
	To        string        `json:"to"`
	Legs      []LegView     `json:"legs"`
	Detours   []DetourView  `json:"detours"`
	Meters    int64         `json:"meters"` // of all legs, with the detours
	DepartsAt int64         `json:"departsAt"`
	ArrivesAt int64         `json:"arrivesAt"`
	Segments  []SegmentView `json:"segments"`
	Income    sim.Money     `json:"income"`  // after the penalty
	Penalty   sim.Money     `json:"penalty"` // for a late delivery
	Costs     sim.TripCosts `json:"costs"`
	Profit    sim.Money     `json:"profit"`
	Fuel      *FuelQuote    `json:"fuel"`
	Service   *ServiceQuote `json:"service"` // null if none is due where the trip begins

	FromStop *StopRef    `json:"fromStop"` // where it begins, for one from a stop on the road
	Wear     *WearQuote  `json:"wear"`     // null if there is nothing to say
	MarketAt *int64      `json:"marketAt"` // when the company sees the loads of its goal, null for at once
	Ferries  []FerryTrip `json:"ferries,omitempty"`
	Price    sim.Money   `json:"price"` // of giving a load up, with the next loads that go back. 0 for everything else.
	Behind
}

func (g *Game) World(ctx context.Context) (WorldView, error) {
	w := WorldView{Now: g.now().UnixMilli(), Epoch: g.clock.Epoch.UnixMilli(), Speed: g.clock.Speed, SpecialPlaces: append([]SpecialPlace{}, g.sights()...), GreatRoads: greatRoads(), Ferries: g.Ferries()}
	rows, err := g.db.Query(ctx, `SELECT id, name, country, lon, lat FROM city`)
	if err != nil {
		return w, err
	}
	w.Cities, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (c CityView, err error) {
		err = row.Scan(&c.ID, &c.Name, &c.Country, &c.Lon, &c.Lat)
		c.Places, c.IsOpen = []Place{}, g.isOpen(c.ID)
		if t := g.atlas[c.ID]; t != nil && len(t.places) > 0 && !g.isBehind(c.ID) {
			c.Places = slices.DeleteFunc(slices.Clone(t.places), func(p Place) bool { return p.Kind == sim.Sight || p.Kind == sim.Airport })
		}
		return c, err
	})
	// Not in the database, whose order depends on its locale: České Budějovice
	// could come after Stralsund.
	order := collate.New(language.English)
	slices.SortFunc(w.Cities, func(a, b CityView) int { return order.CompareString(a.Name, b.Name) })
	return w, err
}

// tripLegs is a subquery for the roads of trip t.
const tripLegs = `(SELECT json_agg(` + legJSON + `l.loaded, 'untilMs', l.until_ms) ORDER BY l.seq)
	FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id)`

// tripSegments is a subquery for the stages of trip t.
const tripSegments = `(SELECT json_agg(json_build_object(
		'kind', s.kind, 'leg', s.leg,
		'startsAt', (extract(epoch FROM s.starts_at) * 1000)::bigint,
		'endsAt', (extract(epoch FROM s.ends_at) * 1000)::bigint,
		'driveFrom', s.drive_from_ms, 'driveTo', s.drive_to_ms, 'detour', s.detour, 'stopId', s.stop_id, 'cause', s.cause) ORDER BY s.seq)
	FROM trip_segment s WHERE s.trip_id = t.id)`

// tripDetours is a subquery for the other roads of trip t.
const tripDetours = `(SELECT json_agg(json_build_object('routeId', r.public_id, 'meters', o.meters,
		'skips', CASE WHEN o.skips_from_ms IS NOT NULL THEN json_build_object('from', o.skips_from_ms, 'to', o.skips_to_ms) END) ORDER BY o.seq)
	FROM trip_detour o JOIN route_cache r ON r.id = o.route_id WHERE o.trip_id = t.id)`

// listed is never null, because the page wants a list.
func listed[T any](list []T) []T {
	if list == nil {
		return []T{}
	}
	return list
}

// DraftBrief changes with every change of a draft.
type DraftBrief struct {
	Steps   int `json:"steps"`
	Version int `json:"version"`
}

// Trucks returns all trucks, or only the given ones, as one company sees them:
// what a trip pays and when it is due stays between customer and owner, and
// only the owner knows a truck's next load.
func (g *Game) Trucks(ctx context.Context, viewer int64, ids ...int64) ([]TruckView, error) {
	heard, err := g.Radio(ctx, viewer)
	if err != nil {
		return nil, err
	}
	rows, err := g.db.Query(ctx, `
		SELECT k.id, k.number, k.type, k.name, k.company_id, o.name, k.city_id, k.place_id, t.id, t.from_city, t.to_city, t.departed_at, t.arrives_at,
			f.cargo, CASE WHEN k.company_id = $2 THEN f.tonnes ELSE `+seenTonnes+` END, CASE WHEN k.company_id = $2 AND t.gave_up IS NULL THEN f.reward END, CASE WHEN k.company_id = $2 AND t.gave_up IS NULL THEN f.due_at END,
			`+tripLegs+`, `+tripSegments+`, `+nextLoads+`, k.look, d.id, d.name, d.ready_at,
			`+tripDetours+`, coalesce(t.extra_meters, 0), coalesce(t.by_dispatcher AND k.company_id = $2, false), k.is_planned, k.hands_off_until, k.plan_note, `+behindTruck+`, t.left_trailer, CASE WHEN k.company_id = $2 THEN t.plan->'fetch' END, k.tank_ml, k.tank_value, CASE WHEN k.company_id = $2 THEN t.tank END, CASE WHEN k.company_id <> $2 THEN t.cover END,
			`+plateFor(PlateOfTruck, "k.id")+`, (SELECT `+plateFor(PlateOfTrailer, "r.id")+` FROM trailer r WHERE r.truck_id = k.id), k.busy_with, k.busy_until, k.badge_at, k.countries, k.shows_flags, k.shines_until, k.desk, CASE WHEN k.company_id = $2 THEN `+serviceOf+` END, k.company_id = $2 AND EXISTS (SELECT FROM yard y JOIN building b ON b.yard_id = y.id WHERE y.company_id = $2 AND b.kind = 'workshop' AND b.level > 0),
			EXISTS (SELECT FROM museum_stand s WHERE s.truck_id = k.id), t.state = 'paused', k.at_stop, k.looks_later_until, t.from_stop, coalesce(t.opens_market, true), t.market_at, CASE WHEN k.company_id = $2 THEN t.plan->'turn' END,
			CASE WHEN k.company_id = $2 AND t.state = 'paused' THEN json_build_object('from', f.from_city, 'to', f.to_city, 'fromPlace', f.from_place, 'toPlace', f.to_place) END,
			coalesce(t.ferry, 0), CASE WHEN k.company_id = $2 THEN t.plan->'ferries' END, coalesce(o.dog_truck = k.id, false),
			CASE WHEN k.company_id = $2 THEN (SELECT json_build_object('steps', coalesce(max(jsonb_array_length(x.steps)), 0), 'version', coalesce(max(x.version), 0)) FROM draft x WHERE x.truck_id = k.id) END,
			`+propertyColumns+`
		FROM truck k
		JOIN company o ON o.id = k.company_id
		LEFT JOIN trip t ON t.truck_id = k.id AND t.state IN ('active', 'paused')
		LEFT JOIN freight f ON f.id = coalesce(t.freight_id, t.gave_up)
		LEFT JOIN driver d ON d.id = k.driver_id AND k.company_id = $2
		LEFT JOIN lease l ON l.truck_id = k.id AND k.company_id = $2
		WHERE ($1::bigint[] IS NULL OR k.id = ANY ($1)) AND k.gone_at IS NULL
		ORDER BY k.id`, ids, viewer)
	if err != nil {
		return nil, err
	}
	waits := map[int64]pausedTrip{} // with next loads
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (TruckView, error) {
		var v TruckView
		var tripID *int64
		var from, to *string
		var departed, arrives, due *time.Time
		var cargo *string
		var tonnes *float64
		var reward *int64
		var legs []LegView
		var segments []storedStage
		var detours []storedDetour
		var extra int64
		var hidden *cover
		var nextData []byte
		var driverID *int64
		var driverName *string
		var ready *time.Time
		var byDispatcher bool
		var own OwnView
		var handsOff *time.Time
		var trailer *Towed
		var left *int64
		var fetch *fetching
		var tank sim.Tank
		var use *tankUse
		var shines, badge, busyUntil *time.Time
		var busyWith *string
		var countries []string
		var service *servicing
		var hasWorkshop bool
		var isPaused *bool
		var at, fromStop *standing
		var looksLater, marketAt *time.Time
		var opensMarket bool
		var turn *turning
		var load *OnBoard
		var ferry sim.Money
		var sea []seaFacts
		var p property
		if err := p.scanLast(row, &v.ID, &v.Number, &v.Type, &v.Name, &v.CompanyID, &v.CompanyName, &v.CityID, &v.PlaceID, &tripID, &from, &to, &departed, &arrives,
			&cargo, &tonnes, &reward, &due, &legs, &segments, &nextData, &v.Look, &driverID, &driverName, &ready,
			&detours, &extra, &byDispatcher, &own.IsPlanned, &handsOff, &own.PlanNote, &trailer, &left, &fetch, &tank.Ml, &tank.Value, &use, &hidden,
			&v.Plate, &v.TrailerPlate, &busyWith, &busyUntil, &badge, &countries, &own.ShowsFlags, &shines, &own.Desk, &service, &hasWorkshop,
			&v.IsShown, &isPaused, &at, &looksLater, &fromStop, &opensMarket, &marketAt, &turn, &load, &ferry, &sea, &v.HasDog, &v.Draft); err != nil {
			return v, err
		}
		v.Model, v.Look, v.Shape = p.model.ID, v.Look.Whole(), shapeOf(p.wear, p.model, p.meters)
		if trailer != nil {
			v.Trailer = &trailer.Kind
		}
		if v.Flags = flagsOf(own.ShowsFlags, countries); badge != nil {
			v.Badge = &Badge{sim.BadgeFor(p.meters), badge.UnixMilli()}
		}
		if shines != nil && shines.After(g.now()) {
			v.ShinesUntil = milli(shines)
		}
		if hasWorkshop {
			v.Service = &ServiceView{service.IsOn, service.kmLeft()}
		}
		if v.CompanyID == viewer {
			own.IsInherited, own.Value = p.isInherited, g.value(p)
			if handsOff != nil && handsOff.After(g.now()) {
				own.PlanPausedUntil = new(handsOff.UnixMilli())
			}
			if busyUntil != nil && busyUntil.After(g.now()) {
				own.Busy = &Busy{*busyWith, busyUntil.UnixMilli()}
			}
			if looksLater != nil && looksLater.After(g.now()) {
				own.LooksLaterUntil = milli(looksLater)
			}
			next := "" // where it leaves the next time
			if v.CityID != nil {
				next = *v.CityID
			} else if to != nil {
				next = *to
			}
			if own.Care = p.wear.now(p.model, *g.rates(), next); v.IsShown {
				own.Care.Due = []string{} // it needs nothing there
			}
			if isPaused != nil && *isPaused && use != nil {
				tank = use.After // until its trip is over, the vehicle itself still has the tank of the departure
			}
			v.Own, v.Fuel = &own, viewOfTank(tank, p.model.Type)
			if l := p.lease; l != nil {
				v.Own.Lease = &LeaseNow{l.payment, l.days, l.nextAt.UnixMilli(), l.deposit, l.missed}
			}
		}
		if driverID != nil {
			v.Driver = &DriverName{*driverID, *driverName, ready.UnixMilli()}
		}
		if at != nil {
			v.At = &AtStop{Stop: at.StopRef, City: at.City, Since: at.Since, RouteID: at.RouteID, DrivenMs: at.DrivenMs}
			if v.CompanyID == viewer {
				if load != nil {
					load.Cargo, load.Tonnes, load.Reward, load.DueAt = *cargo, *tonnes, sim.Money(*reward), due.UnixMilli()
					v.At.Load = load
				}
			}
		}
		if v.CompanyID == viewer {
			v.Steps = []*NextView{}
		}
		if tripID == nil {
			next, err := g.nextViews(nextData, heard, nil) // it waits in a city
			v.show(next)
			return v, err
		}
		if isPaused != nil && *isPaused {
			if nextData != nil {
				waits[v.ID] = pausedTrip{*tripID, paused, nextData}
			}
			return v, nil
		}
		v.Trip = &TripView{ID: *tripID, From: *from, To: *to, Legs: legs, Segments: viewsOf(segments), Detours: []DetourView{}, Meters: extra,
			DepartedAt: departed.UnixMilli(), ArrivesAt: arrives.UnixMilli(), Cargo: cargo, Tonnes: tonnes, ByDispatcher: byDispatcher, Fuel: use.view()}
		if fromStop != nil {
			v.Trip.FromStop = &fromStop.StopRef
		}
		v.Trip.StopsAt = turn.stopsAt(v.Trip, g.now().UnixMilli())
		for _, l := range legs {
			v.Trip.Meters += l.Meters
		}
		for _, d := range detours {
			v.Trip.Detours = append(v.Trip.Detours, d.DetourView)
		}
		if v.CompanyID != viewer {
			if x := (track{v.Trip.Segments, detours, hidden}); x.hasSecrets() {
				seen := x.seenAt(g.now().UnixMilli())
				v.Trip.Segments, v.Trip.Detours, v.Trip.Meters = seen.Segments, seen.Detours, v.Trip.Meters-(cover{Detours: v.Trip.Detours}).extra()+seen.extra()
				if n := len(seen.Segments); n > 0 {
					v.Trip.ArrivesAt = seen.Segments[n-1].EndsAt
				}
			}
			v.Trip.Ferries = g.ferriesOn(legs, v.Trip.Segments)
		} else {
			if trailer != nil {
				v.Trip.Trailer = &Hitched{*trailer, fetch == nil && slices.ContainsFunc(segments, func(s storedStage) bool { return s.Kind == string(sim.Swap) }), left}
			}
			v.Trip.Fetches, v.Trip.OpensMarket = fetch, &opensMarket
			v.Trip.Ferries = g.ownFerries(g.ferriesOn(legs, v.Trip.Segments), ferry, sea)
			if tonnes != nil && v.Type == sim.Truck.ID {
				v.Trip.weigh(*tonnes, legs[len(legs)-1].Meters)
				for _, s := range v.Trip.Segments {
					if s.Kind == string(sim.UnloadRest) {
						v.Trip.Check = nil // the police has seen it, and from then on it is legal
						if s.EndsAt <= g.now().UnixMilli() {
							v.Trip.TooHeavy = 0
						}
					}
				}
			}
		}
		if reward != nil {
			v.Trip.Reward, v.Trip.DueAt = new(sim.Money(*reward)), new(due.UnixMilli())
			v.Trip.Income = new(sim.Payment(sim.Money(*reward), lateness(g.clock, *arrives, *due)))
		}
		if v.CompanyID == viewer && !opensMarket && turn == nil {
			v.Trip.MarketAt = milli(marketAt)
		}
		if turn != nil && turn.Choice == giveUp {
			v.Trip.Income = new(-turn.Penalty)
		}
		if turn.isWait() && nextData != nil {
			waits[v.ID] = pausedTrip{*tripID, "active", nextData}
			return v, nil
		}
		next, err := g.nextViews(nextData, heard, nil)
		v.show(next)
		return v, err
	})
	if err != nil {
		return nil, err
	}
	for i := range list {
		if x, ok := waits[list[i].ID]; ok {
			if err := g.nextAfterPause(ctx, &list[i], x, heard); err != nil {
				return nil, err
			}
		}
	}
	return list, g.markHeard(ctx, list, heard)
}

// show puts the next steps into the view of a truck.
func (v *TruckView) show(steps []*NextView) {
	if steps == nil {
		return
	}
	v.Steps = steps
	loads := []**NextView{&v.Next, &v.AfterNext}
	for _, s := range steps {
		if s.FreightID != 0 && len(loads) > 0 {
			*loads[0], loads = s, loads[1:]
		}
	}
}

// markHeard notes at the trips of the player's own trucks that are too heavy if the
// company has heard of a check that is still in front of them.
func (g *Game) markHeard(ctx context.Context, list []TruckView, heard []Heard) error {
	trips := map[int64]*TripView{}
	var ids []int64
	var stops []string
	for _, h := range heard {
		stops = append(stops, h.stop)
	}
	for _, v := range list {
		if v.Trip != nil && v.Trip.Check != nil && len(stops) > 0 {
			trips[v.Trip.ID] = v.Trip
			ids = append(ids, v.Trip.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := g.db.Query(ctx, `SELECT l.trip_id, l.seq, s->>'id', (s->>'at')::bigint FROM trip_leg l JOIN route_cache r ON r.id = l.route_id, jsonb_array_elements(r.stops) s
		WHERE l.trip_id = ANY ($1) AND l.loaded AND s->>'id' = ANY ($2) AND NOT s ? 'in' ORDER BY l.trip_id, l.seq, (s->>'at')::bigint`, ids, stops)
	if err != nil {
		return err
	}
	now := g.now().UnixMilli()
	var id, at int64
	var leg int
	var stop string
	_, err = pgx.ForEachRow(rows, []any{&id, &leg, &stop, &at}, func() error {
		t := trips[id]
		isAhead := slices.ContainsFunc(t.Segments, func(s SegmentView) bool {
			return s.Leg == leg && s.Kind == string(sim.Drive) && s.Detour == nil && s.DriveFrom <= at && at < s.DriveTo &&
				s.StartsAt+(s.EndsAt-s.StartsAt)*(at-s.DriveFrom)/(s.DriveTo-s.DriveFrom) > now
		})
		if i := slices.IndexFunc(heard, func(h Heard) bool { return h.stop == stop }); isAhead && t.Check.Heard == nil {
			t.Check.Heard = &HeardNear{heard[i].Near, heard[i].HeardAt}
		}
		return nil
	})
	return err
}

// RoutePoints returns a route's line as stored: [[lon, lat, driving ms], ...].
// Players find the id, a UUID, with the trips and offers that they may see. It
// never leads to another line.
func (g *Game) RoutePoints(ctx context.Context, id string) (json.RawMessage, error) {
	var points []byte
	err := g.db.QueryRow(ctx, `SELECT points FROM route_cache WHERE public_id = $1`, id).Scan(&points)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("route: %w", ErrNotFound)
	}
	return points, err
}
