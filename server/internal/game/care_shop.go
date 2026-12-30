package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// What a player sees and decides about the parts of the vehicles.

const (
	original = "original"
	cheap    = "cheap"
)

func quality(isCheap bool) string {
	if isCheap {
		return cheap
	}
	return original
}

// CareNow is part of every own vehicle.
type CareNow struct {
	Way     sim.Care `json:"way"`
	Due     []string `json:"due"`     // parts that wait for the player, the worst first. Never null.
	Planned int      `json:"planned"` // parts on the list for the next departure
}

// PartView is a part of a vehicle.
type PartView struct {
	Part    string `json:"part"`
	Percent int    `json:"percent"`
	KmLeft  *int64 `json:"kmLeft"` // until it has bad effects, null if it is only a picture
	Quality string `json:"quality"`
}

// Shape is what everybody sees of a vehicle from outside, in steps.
type Shape struct {
	Body  int `json:"body"` // percent
	Tyres int `json:"tyres"`
}

// due lists the parts that wait for the player, the worst first. With a rule, these are only
// worn ones that it cannot replace when the vehicle leaves from that city.
func (w *wearing) due(m sim.Model, r sim.Rates, city string) []string {
	if w == nil {
		return []string{}
	}
	conditions, order := w.conditions(m), []int{}
	for i, p := range m.Parts() {
		isPlanned := w.Planned != nil && slices.ContainsFunc(w.Planned.Items, func(x workItem) bool { return x.Part == p.ID })
		if isWaiting := conditions[i] < sim.SoonAt; !isWaiting || isPlanned || w.Way == sim.CareRules && (conditions[i] >= sim.WornAt || w.waits(p, m, r, city) == "") {
			continue
		}
		order = append(order, i)
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(conditions[a], conditions[b]) })
	list := make([]string, len(order))
	for i, n := range order {
		list[i] = m.Parts()[n].ID
	}
	return list
}

func (w *wearing) now(m sim.Model, r sim.Rates, city string) *CareNow {
	c := &CareNow{Way: sim.CareAll, Due: w.due(m, r, city)}
	if w != nil {
		if c.Way = w.Way; w.Planned != nil {
			c.Planned = len(w.Planned.Items)
		}
	}
	return c
}

// picture is the condition of a part that somebody else looks after. It goes slowly from 100
// down to 60 and up again, and means nothing.
func picture(p sim.WearPart, meters int64) int {
	const half = 0.6 // of its life
	x := math.Mod(float64(meters)/(half*float64(p.Life)), 2)
	return 100 - int(math.Floor(40*min(x, 2-x)))
}

// partViews lists all parts. The usual way has only a picture of them.
func partViews(w *wearing, m sim.Model, meters int64) []PartView {
	list := make([]PartView, len(m.Parts()))
	for i, p := range m.Parts() {
		if w == nil {
			list[i] = PartView{p.ID, picture(p, meters), nil, original}
			continue
		}
		s := w.state(p.ID)
		list[i] = PartView{p.ID, int(math.Floor(p.Condition(m.Type, s))), new(p.KmLeft(m.Type, s)), quality(s.IsCheap)}
	}
	return list
}

func shapeOf(w *wearing, m sim.Model, meters int64) Shape {
	s := Shape{Tyres: 100}
	for _, p := range partViews(w, m, meters) {
		switch p.Part {
		case "body":
			s.Body = p.Percent
		case "tyres-1", "tyres-2", "tyres-3":
			s.Tyres = min(s.Tyres, p.Percent)
		}
	}
	const step = 10 // others need not know it exactly
	s.Body, s.Tyres = (s.Body+step-1)/step*step, (s.Tyres+step-1)/step*step
	return s
}

// CareView is everything about the parts of one vehicle.
type CareView struct {
	Way     sim.Care   `json:"way"`
	Parts   []PartView `json:"parts"`
	Shops   []ShopView `json:"shops"`
	Planned *WorkView  `json:"planned"` // for the next departure, or null
	CanNow  bool       `json:"canNow"`  // it stands in a city and can be there for a while
	Ways    WaysPer100 `json:"ways"`
	ToAll   sim.Money  `json:"toAll"` // what a normal workshop wants to give it back to the usual way
	Value   *ValueCare `json:"value"` // null for one that cannot be sold

	BreaksLess int `json:"breaksLess"` // percent of the usual breakdowns that good parts keep away, 0 with the usual way

	Defect *DefectNow `json:"defect"` // null for most

	// Undo is what comes back if the player looks after it again before the next departure.
	// Null if he has not just gone back to the usual way.
	Undo *sim.Money `json:"undo"`
}

// DefectNow is what the seller of a used vehicle has left out. The first repair of that part is
// a big one.
type DefectNow struct {
	Part  string    `json:"part"`
	Price sim.Money `json:"price"` // in a normal workshop
	Words string    `json:"words"` // of the mechanic
}

// ShopView is a workshop that can do the work.
type ShopView struct {
	ID         string             `json:"id"`         // "own" or "city"
	City       string             `json:"city"`       // where the vehicle is or will be, or where the own yard is
	PercentOff float64            `json:"percentOff"` // with an own workshop, also less in every other one
	Jobs       map[string]PartJob `json:"jobs"`       // by part
}

type PartJob struct {
	Minutes  int      `json:"minutes"` // of the game
	Original PartCost `json:"original"`
	Cheap    PartCost `json:"cheap"`
}

type PartCost struct {
	Price sim.Money `json:"price"`
	Km    int64     `json:"km"` // that it lasts, on average
}

// WaysPer100 is what the three ways cost for 100 km, in cents. The last two are estimates.
type WaysPer100 struct {
	All   sim.Money `json:"all"`
	Rules sim.Money `json:"rules"`
	Self  sim.Money `json:"self"`
}

// ValueCare says what the condition does to the price of a vehicle.
type ValueCare struct {
	Now  sim.Money `json:"now"`
	Kept sim.Money `json:"kept"` // with the usual way
}

// WorkView is work on some parts.
type WorkView struct {
	Shop    string     `json:"shop"`
	Items   []ItemView `json:"items"`
	Price   sim.Money  `json:"price"`
	Minutes int        `json:"minutes"`
}

type ItemView struct {
	Part    string `json:"part"`
	Quality string `json:"quality"`
}

func itemViews(items []workItem) []ItemView {
	list := make([]ItemView, len(items))
	for i, x := range items {
		list[i] = ItemView{x.Part, quality(x.IsCheap)}
	}
	return list
}

// ownWorkshop is the best one of a company that works now, with its city.
func (b bases) ownWorkshop() (l sim.BuildingLevel, city string) {
	for i := range b {
		if x := b[i].level(sim.Workshop); x.PartsOff > l.PartsOff {
			l, city = x, b[i].City
		}
	}
	return l, city
}

func (g *Game) shopView(id, city string, w *wearing, m sim.Model, l shops) ShopView {
	s := ShopView{ID: id, City: city, PercentOff: float64(l.here.PartsOff), Jobs: map[string]PartJob{}}
	if l.here.PartsOff == 0 {
		s.PercentOff = float64(l.best.PartsOff) / 2
	}
	for _, p := range m.Parts() {
		price, takes := w.jobIn(p, m, *g.rates(), l, false)
		less, _ := w.jobIn(p, m, *g.rates(), l, true)
		s.Jobs[p.ID] = PartJob{int(takes.Minutes()), PartCost{price, p.LifeKm(false)}, PartCost{less, p.LifeKm(true)}}
	}
	return s
}

// usualWear is that of a vehicle without any hidden defect.
var usualWear *wearing

// atHome is how often the parts of a vehicle are replaced in the own workshop, if there is one,
// for the estimate of the page. In the simulation, where nobody plans for that, it is hardly
// ever.
const atHome = 0.1

// per100Km is what the parts cost for each 100 km if they are replaced at some condition.
func (g *Game) per100Km(m sim.Model, own sim.BuildingLevel, at float64) sim.Money {
	sum := 0.0
	for _, p := range m.Parts() {
		here, _ := usualWear.jobIn(p, m, *g.rates(), shops{own, own}, false)
		away, _ := usualWear.jobIn(p, m, *g.rates(), shops{best: own}, false)
		price := atHome*float64(here) + (1-atHome)*float64(away)
		sum += price / float64(p.Life) * (100 - sim.WornAt) / (100 - at) * 100_000
	}
	return sim.Money(math.Round(sum))
}

// Care returns everything about the parts of a vehicle.
func (g *Game) Care(ctx context.Context, companyID, truckID int64) (v CareView, err error) {
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		w, err := locate(ctx, tx, companyID, truckID)
		if err != nil {
			return err
		}
		var p property
		if err := p.scan(tx.QueryRow(ctx, `SELECT `+propertyColumns+` FROM truck k LEFT JOIN lease l ON l.truck_id = k.id WHERE k.id = $1`, truckID)); err != nil {
			return err
		}
		m := w.crew.Model
		v = CareView{Way: sim.CareAll, Parts: partViews(w.wear, m, p.meters), ToAll: owedCare(w.wear, m, *g.rates()), CanNow: !w.onTrip && w.stop == nil}
		v.Shops = []ShopView{}
		own, home := w.homes.ownWorkshop()
		if own.PartsOff > 0 {
			v.Shops = append(v.Shops, g.shopView(ownShop, home, w.wear, m, shops{own, own}))
		}
		v.Shops = append(v.Shops, g.shopView(cityShop, w.city, w.wear, m, shops{best: own}))
		rule := usualRule
		if w.wear != nil {
			v.Way, rule = w.wear.Way, w.wear.rule()
			v.BreaksLess = int(math.Round(100 * sim.WearOf(m.Parts(), w.wear.conditions(m)).Spared))
			if d := w.wear.Defect; d != nil {
				v.Defect = &DefectNow{d.Part, d.Price, story.SellerByID(d.Seller).Mechanic}
			}
			if x := w.wear.Planned; x != nil && len(x.Items) > 0 {
				v.Planned = &WorkView{Shop: x.Shop, Items: itemViews(x.Items), Price: x.Price}
				for _, i := range x.Items {
					l := shops{best: own}
					if x.Shop == ownShop {
						l.here = own
					}
					_, takes := w.wear.jobIn(partOf(m, i.Part), m, *g.rates(), l, i.IsCheap)
					v.Planned.Minutes += int(takes.Minutes())
				}
			}
		} else if r, err := readRule(ctx, tx, companyID); err != nil {
			return err
		} else if since, paid, err := undoCare(ctx, tx, truckID); err != nil {
			return err
		} else {
			if rule = r; since != nil {
				v.Undo = &paid
			}
		}
		r := m.Type.Rates(*g.rates())
		v.Ways = WaysPer100{All: sim.Money(math.Round(100 * float64(r.UpkeepPerKm) * m.Upkeep)), Rules: g.per100Km(m, own, float64(rule.Below)), Self: g.per100Km(m, own, sim.WornAt+2)}
		if now := g.value(p); now != nil {
			usual := p
			usual.wear = nil
			v.Value = &ValueCare{*now, *g.value(usual)}
		}
		return nil
	})
	return v, err
}

func partOf(m sim.Model, id string) sim.WearPart {
	p, _ := m.Part(id)
	return p
}

func readRule(ctx context.Context, q querier, companyID int64) (careRule, error) {
	r := usualRule
	err := q.QueryRow(ctx, `SELECT below, own_only, up_to FROM care_rule WHERE company_id = $1`, companyID).Scan(&r.Below, &r.OwnOnly, &r.UpTo)
	if errors.Is(err, pgx.ErrNoRows) {
		return usualRule, nil
	}
	return r, err
}

// SetCare changes how a vehicle is looked after. The parts begin and end in the condition
// that somebody else leaves them in. The player has to know the price of that.
func (g *Game) SetCare(ctx context.Context, companyID, truckID int64, way sim.Care, price sim.Money, key string) error {
	return g.setCare(ctx, companyID, map[string]any{"do": "care", "vehicle": truckID, "way": way, "price": price}, way, price, key, func(tx pgx.Tx) ([]int64, error) { return []int64{truckID}, nil })
}

// SetAllCare does so for all vehicles of a company.
func (g *Game) SetAllCare(ctx context.Context, companyID int64, way sim.Care, price sim.Money, key string) error {
	return g.setCare(ctx, companyID, map[string]any{"do": "care for all", "way": way, "price": price}, way, price, key, func(tx pgx.Tx) ([]int64, error) {
		rows, err := tx.Query(ctx, `SELECT id FROM truck WHERE company_id = $1 AND gone_at IS NULL ORDER BY id`, companyID)
		if err != nil {
			return nil, err
		}
		return pgx.CollectRows(rows, pgx.RowTo[int64])
	})
}

func (g *Game) setCare(ctx context.Context, companyID int64, what map[string]any, way sim.Care, price sim.Money, key string, which func(pgx.Tx) ([]int64, error)) error {
	if way != sim.CareAll && way != sim.CareRules && way != sim.CareSelf {
		return errCare
	}
	var changed []int64
	_, err := g.once(ctx, companyID, key, what, func(tx pgx.Tx) (int64, error) {
		trucks, err := which(tx)
		if err != nil {
			return 0, err
		}
		var sum sim.Money
		costs, back := map[int64]sim.Money{}, map[int64]sim.Money{}
		for _, id := range trucks {
			paid, returned, isNew, err := g.changeCare(ctx, tx, companyID, id, way)
			if err != nil {
				return 0, err
			}
			if sum += paid; paid > 0 {
				costs[id] = paid
			}
			if returned > 0 {
				back[id] = returned
			}
			if isNew {
				changed = append(changed, id)
			}
		}
		if sum != price {
			return 0, ErrOtherPrice
		}
		for _, id := range trucks {
			if costs[id] > 0 {
				if err := g.spend(ctx, tx, companyID, "repair", &id, entry{"upkeep", -costs[id]}); err != nil {
					return 0, err
				}
			}
			if back[id] > 0 {
				if err := bookVehicle(ctx, tx, companyID, g.now(), "repair", &id, nil, entry{"upkeep", back[id]}); err != nil {
					return 0, err
				}
			}
		}
		return 0, nil
	})
	if err == nil {
		for _, id := range changed {
			g.OnTruckChange(id) // others see its shape
		}
	}
	return err
}

// changeCare does so for one vehicle. It returns the price, which nobody has paid yet, and
// what comes back.
//
// Whoever goes back to the usual way pays for everything that the parts have gone through,
// also on the trip that the vehicle is on. So nobody can do that while it is not certain how
// long that trip gets. And whoever takes the care over again before the next departure has
// changed nothing: he gets his money and the old parts back.
func (g *Game) changeCare(ctx context.Context, tx pgx.Tx, companyID, truckID int64, way sim.Care) (price, back sim.Money, isNew bool, err error) {
	w, err := locate(ctx, tx, companyID, truckID)
	if err != nil {
		return 0, 0, false, err
	}
	before := sim.CareAll
	if w.wear != nil {
		before = w.wear.Way
	}
	switch {
	case before == way:
		return 0, 0, false, nil
	case way == sim.CareAll && (w.paused || w.turn.isWait()):
		return 0, 0, false, ErrWaits
	case before == sim.CareAll:
		since, back, err := undoCare(ctx, tx, truckID)
		if err != nil {
			return 0, 0, false, err
		}
		if since != nil {
			if _, err := tx.Exec(ctx, `UPDATE truck SET care = $2, care_since = NULL, care_trip = NULL, defect = coalesce((SELECT defect FROM part_work WHERE truck_id = $1 AND at = $3 AND done_by = $4 AND defect IS NOT NULL LIMIT 1), defect) WHERE id = $1`, truckID, way, *since, byChange); err != nil {
				return 0, 0, false, err
			}
			_, err := tx.Exec(ctx, `DELETE FROM part_work WHERE truck_id = $1 AND at = $2 AND done_by = $3 AND price > 0`, truckID, *since, byChange)
			return 0, back, true, err
		}
	}
	note := workNote{at: g.now(), becomes: sim.KeptAt, by: byChange}
	switch {
	case before == sim.CareAll:
		for _, p := range w.crew.Model.Parts() {
			if err := addWork(ctx, tx, truckID, pricedJob{workItem: workItem{Part: p.ID}, Was: sim.KeptAt}, note); err != nil {
				return 0, 0, false, err
			}
		}
	case way == sim.CareAll:
		note.city, note.shop = w.city, cityShop
		for _, p := range w.crew.Model.Parts() {
			c := p.Condition(w.vehicle, w.wear.state(p.ID))
			one := p.ToKept(w.crew.Model, *g.rates(), c)
			if w.wear.hasDefect(p.ID) {
				one = w.wear.Defect.Price
			}
			if one > 0 {
				price += one
				if err := addWork(ctx, tx, truckID, pricedJob{workItem: workItem{Part: p.ID}, Price: one, Was: c}, note); err != nil {
					return 0, 0, false, err
				}
			}
		}
	}
	_, err = tx.Exec(ctx, `UPDATE truck SET care = $2, repairs = CASE WHEN $2 = 'all' THEN NULL ELSE repairs END, care_since = CASE WHEN $2 = 'all' THEN $3::timestamptz END,
		care_trip = CASE WHEN $2 = 'all' THEN (SELECT coalesce(max(id), 0) FROM trip WHERE truck_id = $1) END WHERE id = $1`, truckID, way, note.at)
	return price, 0, true, err
}

// undoCare returns when somebody has gone back to the usual way for a vehicle, and what that
// has cost, if it has not left since then. Otherwise the time is nil.
func undoCare(ctx context.Context, q querier, truckID int64) (since *time.Time, paid sim.Money, err error) {
	err = q.QueryRow(ctx, `SELECT k.care_since, (SELECT coalesce(sum(p.price), 0)::bigint FROM part_work p WHERE p.truck_id = k.id AND p.at = k.care_since AND p.done_by = $2 AND p.price > 0)
		FROM truck k WHERE k.id = $1 AND NOT EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.id > k.care_trip)`, truckID, byChange).Scan(&since, &paid)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, nil
	}
	return since, paid, err
}

// RepairOrder is work that a player wants.
type RepairOrder struct {
	Shop  string     `json:"shop"`
	Items []ItemView `json:"items"`
	Price sim.Money  `json:"price"` // that the player has seen
	IsNow bool       `json:"isNow"` // and not at the next departure
}

// Repair makes the list for the next departure, or does the work at once if the vehicle
// stands in a city. An empty list takes the old one back.
func (g *Game) Repair(ctx context.Context, companyID, truckID int64, o RepairOrder, key string) error {
	items := make([]workItem, len(o.Items))
	for i, x := range o.Items {
		if x.Quality != original && x.Quality != cheap || slices.ContainsFunc(items[:i], func(y workItem) bool { return y.Part == x.Part }) {
			return errPart
		}
		items[i] = workItem{x.Part, x.Quality == cheap}
	}
	if o.Shop != ownShop && o.Shop != cityShop {
		return Invalid("choose a workshop")
	}
	if len(items) == 0 && o.IsNow {
		return errPart
	}
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "repair", "vehicle": truckID, "order": o}, func(tx pgx.Tx) (int64, error) {
		w, err := locate(ctx, tx, companyID, truckID)
		if err != nil {
			return 0, err
		}
		if w.wear == nil {
			return 0, ErrAllCare
		}
		if len(items) == 0 {
			_, err := tx.Exec(ctx, `UPDATE truck SET repairs = NULL WHERE id = $1`, truckID)
			return 0, err
		}
		best, _ := w.homes.ownWorkshop()
		own := shops{best: best}
		if o.Shop == ownShop {
			if own.here = best; best.PartsOff == 0 {
				return 0, ErrNoBuilding
			}
		}
		if o.IsNow {
			switch {
			case w.paused:
				return 0, ErrPaused
			case w.onTrip, w.stop != nil:
				return 0, ErrBusy
			case o.Shop == ownShop:
				if own = w.homes.shopsFor(w.city); own.here.PartsOff == 0 {
					return 0, ErrNoBuilding // there, but not in this city
				}
			}
		}
		var sum sim.Money
		var takes time.Duration
		jobs := make([]pricedJob, len(items))
		for i, x := range items {
			p, ok := w.crew.Model.Part(x.Part)
			if !ok {
				return 0, errPart
			}
			c := p.Condition(w.vehicle, w.wear.state(x.Part))
			if c >= 100 {
				return 0, ErrPartGone
			}
			price, t := w.wear.jobIn(p, w.crew.Model, *g.rates(), own, x.IsCheap)
			jobs[i], sum, takes = pricedJob{x, price, c}, sum+price, takes+t
		}
		if sum != o.Price {
			return 0, ErrOtherPrice
		}
		if !o.IsNow {
			_, err := tx.Exec(ctx, `UPDATE truck SET repairs = $2 WHERE id = $1`, truckID, plannedWork{items, o.Shop, sum})
			return 0, err
		}
		if err := g.spend(ctx, tx, companyID, "repair", &truckID, entry{"upkeep", -sum}); err != nil {
			return 0, err
		}
		now := g.now()
		for _, x := range jobs {
			if err := addWork(ctx, tx, truckID, x, workNote{at: now, becomes: 100, city: w.city, shop: o.Shop, by: byPlayer}); err != nil {
				return 0, err
			}
		}
		if x := w.wear.Planned; x != nil { // what is done now is not needed later
			left := slices.DeleteFunc(slices.Clone(x.Items), func(y workItem) bool {
				return slices.ContainsFunc(items, func(z workItem) bool { return z.Part == y.Part })
			})
			var list *plannedWork
			if len(left) > 0 {
				list = &plannedWork{left, x.Shop, x.Price}
			}
			if _, err := tx.Exec(ctx, `UPDATE truck SET repairs = $2 WHERE id = $1`, truckID, list); err != nil {
				return 0, err
			}
		}
		// The time that it has stood here counts, but not for two things.
		_, err = tx.Exec(ctx, `UPDATE truck SET busy_with = 'workshop', busy_until = $2 WHERE id = $1`, truckID, w.begins(now).Add(g.clock.Real(takes)).Truncate(time.Millisecond))
		return 0, err
	})
	if err == nil && o.IsNow {
		g.OnTruckChange(truckID) // everybody sees new parts
	} else if err == nil {
		g.OnNextChange(companyID, truckID)
	}
	return err
}

// FleetCare is how a company looks after all of its vehicles.
type FleetCare struct {
	Rule     RuleView      `json:"rule"`
	Vehicles []VehicleCare `json:"vehicles"`
	ToAll    sim.Money     `json:"toAll"` // for all of them together
}

type RuleView struct {
	Below int       `json:"below"`
	Where string    `json:"where"` // "own" or "any"
	UpTo  sim.Money `json:"upTo"`
}

func (r careRule) view() RuleView {
	where := "any"
	if r.OwnOnly {
		where = ownShop
	}
	return RuleView{r.Below, where, r.UpTo}
}

type VehicleCare struct {
	ID  int64      `json:"id"`
	Way sim.Care   `json:"way"`
	Due []PartView `json:"due"` // that wait for the player, the worst first
	Why *string    `json:"why"` // the rule cannot replace the worst one: "price" or "place". Null without a rule, or if nothing waits.
}

// FleetCare returns that.
func (g *Game) FleetCare(ctx context.Context, companyID int64) (f FleetCare, err error) {
	f.Vehicles = []VehicleCare{}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		r, err := readRule(ctx, tx, companyID)
		if err != nil {
			return err
		}
		f.Rule = r.view()
		rows, err := tx.Query(ctx, `SELECT id FROM truck WHERE company_id = $1 AND gone_at IS NULL ORDER BY id`, companyID)
		if err != nil {
			return err
		}
		trucks, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
		for _, id := range trucks {
			w, err := locate(ctx, tx, companyID, id)
			if err != nil {
				return err
			}
			v := VehicleCare{ID: id, Way: sim.CareAll, Due: []PartView{}}
			f.ToAll += owedCare(w.wear, w.crew.Model, *g.rates())
			if w.wear != nil {
				if v.Way = w.wear.Way; w.isShown {
					f.Vehicles = append(f.Vehicles, v) // it needs nothing in the museum
					continue
				}
				all := partViews(w.wear, w.crew.Model, 0)
				for _, part := range w.wear.due(w.crew.Model, *g.rates(), w.city) {
					v.Due = append(v.Due, all[slices.IndexFunc(all, func(x PartView) bool { return x.Part == part })])
				}
				if v.Way == sim.CareRules && len(v.Due) > 0 {
					v.Why = new(w.wear.waits(partOf(w.crew.Model, v.Due[0].Part), w.crew.Model, *g.rates(), w.city))
				}
			}
			f.Vehicles = append(f.Vehicles, v)
		}
		return nil
	})
	return f, err
}

// mostBelow is the highest condition of a rule. A higher one would only cost more parts.
const mostBelow = 50

// SetCareRule changes the rule of a company. It counts from the next departure on.
func (g *Game) SetCareRule(ctx context.Context, companyID int64, v RuleView) error {
	if v.Below < sim.WornAt || v.Below > mostBelow || v.UpTo < 0 || v.UpTo > 100_000*sim.Euro || v.Where != ownShop && v.Where != "any" {
		return Invalid(fmt.Sprintf("the rule needs a condition from %d to %d%% and a price", sim.WornAt, mostBelow))
	}
	_, err := g.db.Exec(ctx, `INSERT INTO care_rule (company_id, below, own_only, up_to) VALUES ($1, $2, $3, $4)
		ON CONFLICT (company_id) DO UPDATE SET below = $2, own_only = $3, up_to = $4`, companyID, v.Below, v.Where == ownShop, int64(v.UpTo))
	if err == nil {
		g.OnNextChange(companyID, 0)
	}
	return err
}

// ServiceBook is everything that was done to a vehicle.
type ServiceBook struct {
	Entries    []BookEntry `json:"entries"` // the latest first
	Total      sim.Money   `json:"total"`
	Per100Km   *sim.Money  `json:"per100Km"`   // null before it has driven anything
	IsComplete bool        `json:"isComplete"` // no part was ever driven too far
	KmToBonus  int64       `json:"kmToBonus"`  // of own care, until a complete one makes the vehicle worth more. 0 if it does so now.
	IsOld      bool        `json:"isOld"`      // it had another life before, of which nobody knows
}

type BookEntry struct {
	ID     int64      `json:"id"`
	At     int64      `json:"at"`
	Meters int64      `json:"meters"`
	City   *string    `json:"city"`
	Shop   *string    `json:"shop"`
	Items  []ItemView `json:"items"`
	Price  sim.Money  `json:"price"`
	By     string     `json:"by"` // "you", "rule" or "change"
}

// ServiceBook returns that of a vehicle, also of one that the company has sold.
func (g *Game) ServiceBook(ctx context.Context, companyID, truckID int64) (b ServiceBook, err error) {
	var model string
	var worn int64
	var wear *wearing
	if err := g.db.QueryRow(ctx, `SELECT model, is_inherited OR before_meters > 0, worn_meters, NOT `+wasNeglected+`, `+wearOf+` FROM truck k WHERE id = $1 AND company_id = $2`, truckID, companyID).Scan(&model, &b.IsOld, &worn, &b.IsComplete, &wear); err != nil {
		return b, missing("vehicle", err)
	}
	if wear != nil && slices.Min(wear.conditions(sim.ModelByID(model))) < sim.WornAt {
		b.IsComplete = false // nobody has replaced it yet, but it is too late already
	}
	if wear != nil {
		b.KmToBonus = (max(sim.BookMoreAfter-wear.since(sim.ModelByID(model)), 0) + 999) / 1000
	}
	b.IsOld = b.IsOld || sim.ModelByID(model).IsUsed || sim.ModelByID(model).IsOld
	rows, err := g.db.Query(ctx, `SELECT min(id), at, min(meters), min(city_id), min(shop), done_by, sum(price)::bigint, json_agg(json_build_object('part', part, 'quality', CASE WHEN is_cheap THEN 'cheap' ELSE 'original' END) ORDER BY id)
		FROM part_work WHERE truck_id = $1 AND done_by <> 'before' GROUP BY at, done_by, trip_id ORDER BY at DESC, 1 DESC`, truckID)
	if err != nil {
		return b, err
	}
	b.Entries, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (e BookEntry, err error) {
		var at time.Time
		err = row.Scan(&e.ID, &at, &e.Meters, &e.City, &e.Shop, &e.By, &e.Price, &e.Items)
		e.At = at.UnixMilli()
		b.Total += e.Price
		return e, err
	})
	if b.Entries = listed(b.Entries); worn > 0 {
		b.Per100Km = new(sim.Money(math.Round(float64(b.Total) / float64(worn) * 100_000)))
	}
	return b, err
}

// wasNeglected is a condition for truck k: somebody has replaced a part only after it had
// bad effects.
var wasNeglected = fmt.Sprintf(`EXISTS (SELECT FROM part_work n WHERE n.truck_id = k.id AND n.was < %d)`, sim.WornAt)

// WearQuote is what the condition of the parts means for a trip, and what is done before.
type WearQuote struct {
	MoreFuel  float64   `json:"moreFuel"`  // percent
	Risk      string    `json:"risk"`      // of a breakdown: "usual", "higher" or "high"
	Because   []string  `json:"because"`   // parts
	Repairs   *WorkView `json:"repairs"`   // before it leaves, null for nothing
	IsLeftOut bool      `json:"isLeftOut"` // only the work would make the load late, so it comes at another departure

	BreaksLess int `json:"breaksLess"` // percent of the usual breakdowns that good parts keep away
}

// wearQuote returns nil if there is nothing to say.
func (p plan) wearQuote() *WearQuote {
	if p.care == nil {
		return nil
	}
	tonnes := 0.0
	if p.freight != nil {
		tonnes = p.freight.tonnes
	}
	x := p.wear()
	q := &WearQuote{MoreFuel: math.Round(1000*x.MoreFuel(tonnes)) / 10, Risk: "usual", Because: []string{}, IsLeftOut: p.care.IsLeftOut, BreaksLess: int(math.Round(100 * x.Spared))}
	switch {
	case x.Risk >= 2:
		q.Risk = "high"
	case x.Risk > 1:
		q.Risk = "higher"
	}
	for i, c := range p.care.Conditions {
		if c < sim.WornAt {
			q.Because = append(q.Because, p.crew.Model.Parts()[i].ID)
		}
	}
	if len(p.care.Items) > 0 {
		q.Repairs = &WorkView{Shop: p.care.Shop, Price: p.care.Price, Minutes: int(ms(p.care.TakesMs).Minutes())}
		for _, i := range p.care.Items {
			q.Repairs.Items = append(q.Repairs.Items, ItemView{i.Part, quality(i.IsCheap)})
		}
	}
	if len(q.Because) == 0 && q.Repairs == nil && !q.IsLeftOut {
		return nil
	}
	return q
}
