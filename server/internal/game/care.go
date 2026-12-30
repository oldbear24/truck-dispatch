package game

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// How a company looks after its vehicles, see the package sim. The usual way is to pay for
// the maintenance with every kilometre. Nothing of this file happens then, and a trip has no
// facts about it. Otherwise the parts wear, and each trip begins with what somebody wants to
// replace. That is paid with the trip, like the maintenance.
//
// What a trip has to do with it is decided when it begins, so its past never changes.

var (
	ErrPartGone = errors.New("this part does not need anything now, look at it again")
	errPart     = Invalid("choose parts from the list, each one once")
	errCare     = Invalid("choose one of the three ways")
	ErrWaits    = errors.New("a vehicle that waits on its way with a load cannot change this, so let it drive on first")
	ErrAllCare  = errors.New("this vehicle pays for everything with the kilometres, so change that first")
)

// usualRule is that of a company which has not said anything else.
var usualRule = careRule{Below: 35, OwnOnly: false, UpTo: 1_000 * sim.Euro}

const (
	ownShop  = "own"  // the workshop in the own yard
	cityShop = "city" // the one that every city has
)

// careRule says when a part is replaced without anybody asking.
type careRule struct {
	Below   int       `json:"below"` // condition
	OwnOnly bool      `json:"ownOnly"`
	UpTo    sim.Money `json:"upTo"` // at one departure
}

// partRow is the last work on a part, as the database gives it.
type partRow struct {
	Becomes float64    `json:"becomes"`
	Sum     sim.Strain `json:"sum"` // of the vehicle then
	IsCheap bool       `json:"isCheap"`
}

// wanted work for the next departure.
type plannedWork struct {
	Items []workItem `json:"items"`
	Shop  string     `json:"shop"`
	Price sim.Money  `json:"price"` // that the player has seen, and the most that he pays
}

type workItem struct {
	Part    string `json:"part"`
	IsCheap bool   `json:"isCheap"`
}

// wearing is what wears on a vehicle. Nil if everything is paid with the kilometres.
type wearing struct {
	Way     sim.Care           `json:"way"`
	Sum     sim.Strain         `json:"sum"`
	Parts   map[string]partRow `json:"parts"`
	Planned *plannedWork       `json:"planned"`
	Rule    *careRule          `json:"rule"`   // null for the usual one
	Homes   bases              `json:"homes"`  // all yards of the company
	Defect  *defect            `json:"defect"` // that a seller has left out, until the first repair
}

// wearOf is a subquery for that of truck k that stands still, and wearAfter for one on trip
// t, at its end. Both are null for the usual way.
var wearOf, wearAfter = wearQuery("k.worn_meters", "k.worn_meter_tonnes"), wearQuery("k.worn_meters + t.worn_meters", "k.worn_meter_tonnes + t.worn_meter_tonnes")

func wearQuery(meters, tonnes string) string {
	return `CASE WHEN k.care <> 'all' THEN json_build_object('way', k.care, 'sum', json_build_object('meters', ` + meters + `, 'meterTonnes', ` + tonnes + `), 'planned', k.repairs, 'defect', k.defect, 'homes', ` + basesOf + `,
		'parts', (SELECT json_object_agg(x.part, json_build_object('becomes', x.becomes, 'isCheap', x.is_cheap, 'sum', json_build_object('meters', x.worn_meters, 'meterTonnes', x.worn_meter_tonnes)))
			FROM (SELECT DISTINCT ON (part) * FROM part_work p WHERE p.truck_id = k.id ORDER BY part, id DESC) x),
		'rule', (SELECT json_build_object('below', r.below, 'ownOnly', r.own_only, 'upTo', r.up_to) FROM care_rule r WHERE r.company_id = k.company_id)) END`
}

// state is that of a part, which can have a longer history than this vehicle has parts.
func (w *wearing) state(part string) sim.PartState {
	x, ok := w.Parts[part]
	if !ok {
		return sim.PartState{From: sim.KeptAt}
	}
	return sim.PartState{From: x.Becomes, Since: w.Sum.Minus(x.Sum), IsCheap: x.IsCheap}
}

// since is how far the vehicle has driven since the player looks after it, in metres. Every
// part has begun with that, and one of them is nearly always still the same.
func (w *wearing) since(m sim.Model) (meters int64) {
	for _, p := range m.Parts() {
		meters = max(meters, w.state(p.ID).Since.Meters)
	}
	return meters
}

func (w *wearing) conditions(m sim.Model) []float64 {
	list := make([]float64, len(m.Parts()))
	for i, p := range m.Parts() {
		list[i] = p.Condition(m.Type, w.state(p.ID))
	}
	return list
}

// Why a rule does not replace a part at the next departure.
const (
	tooExpensive = "price"
	notThere     = "place" // the own workshop
)

// waits says why a rule does not replace a worn part when the vehicle leaves from a city, or
// nothing if it does.
func (w *wearing) waits(p sim.WearPart, m sim.Model, r sim.Rates, city string) string {
	rule, own := w.rule(), w.Homes.shopsFor(city)
	if rule.OwnOnly && own.here.PartsOff == 0 {
		return notThere
	}
	if price, _ := w.jobIn(p, m, r, own, false); price > rule.UpTo {
		return tooExpensive
	}
	return ""
}

func (w *wearing) rule() careRule {
	if w.Rule == nil {
		return usualRule
	}
	return *w.Rule
}

// after is what is left after a trip that began with some work.
func (w *wearing) after(p plan) *wearing {
	if w == nil || p.care == nil {
		return w
	}
	x := *w
	x.Parts = make(map[string]partRow, len(w.Parts))
	for id, r := range w.Parts {
		x.Parts[id] = r
	}
	for _, i := range p.care.Items {
		x.Parts[i.Part] = partRow{Becomes: 100, Sum: w.Sum, IsCheap: i.IsCheap}
		if w.hasDefect(i.Part) {
			x.Defect = nil
		}
	}
	if len(p.care.Items) > 0 && p.care.By == byPlayer {
		x.Planned = nil
	}
	x.Sum = w.Sum.Plus(p.strain())
	return &x
}

const (
	byPlayer = "you"
	byRule   = "rule"
	byChange = "change" // of the way
	byOthers = "before" // the condition in which it came from an ad
)

// careFacts are what a trip has to do with the parts. They are part of its facts.
type careFacts struct {
	Conditions []float64   `json:"conditions"` // on the road, after the work, in the order of Model.Parts
	Items      []pricedJob `json:"items"`      // that are replaced before it leaves
	Price      sim.Money   `json:"price"`      // of all of them
	TakesMs    int64       `json:"takesMs"`    // game time that the vehicle waits for them. The rest was done while it stood there.
	Shop       string      `json:"shop"`
	By         string      `json:"by"`
	IsLeftOut  bool        `json:"isLeftOut,omitempty"` // the load would be late with the work
}

// pricedJob is a part that is replaced, with its condition before.
type pricedJob struct {
	workItem
	Price sim.Money `json:"price"`
	Was   float64   `json:"was"`
}

// wear is what the parts do to a trip that has facts about them.
func (p plan) wear() sim.Wear { return sim.WearOf(p.crew.Model.Parts(), p.care.Conditions) }

// hasDefect reports whether a part has a hidden defect that nobody has repaired yet.
func (w *wearing) hasDefect(part string) bool {
	return w != nil && w.Defect != nil && w.Defect.Part == part
}

// jobIn says what a part costs in a workshop, and how long that takes. The first repair of a
// hidden defect is a big one.
func (w *wearing) jobIn(p sim.WearPart, m sim.Model, r sim.Rates, s shops, isCheap bool) (sim.Money, time.Duration) {
	price, takes := p.Price(m, r, isCheap), p.Takes
	if w.hasDefect(p.ID) {
		price, takes = w.Defect.Price-(p.Price(m, r, false)-price), takes*sim.BigRepairTakes
	}
	if s.here.PartsOff > 0 {
		return s.here.Own(price, takes)
	}
	return s.best.Away(price), takes
}

// shops are the workshops of a company that work now: in the city where a vehicle is, and the
// best one anywhere. Without one, they do nothing.
type shops struct{ here, best sim.BuildingLevel }

func (b bases) shopsFor(city string) shops {
	best, _ := b.ownWorkshop()
	return shops{b.in(city).level(sim.Workshop), best}
}

// withCare works out a trip that begins with the work which is due. If only that makes the
// load late, the vehicle leaves without it and gets it before another trip.
func (g *Game) withCare(p plan, w whereabouts) plan {
	if w.wear == nil {
		p.care = nil
		return g.withService(p, w)
	}
	p.care = &careFacts{Conditions: w.wear.conditions(w.crew.Model), Items: []pricedJob{}}
	items, by, most := g.dueWork(p, w)
	if len(items) == 0 || w.stop != nil || p.freight != nil && p.freight.isTraining {
		return g.withService(p, w)
	}
	own := w.wear.Homes.shopsFor(w.city)
	c := careFacts{Conditions: slices.Clone(p.care.Conditions), Items: []pricedJob{}, Shop: cityShop, By: by}
	if own.here.PartsOff > 0 {
		c.Shop = ownShop
	}
	var takes time.Duration
	parts := w.crew.Model.Parts()
	for _, x := range items {
		n := slices.IndexFunc(parts, func(q sim.WearPart) bool { return q.ID == x.Part })
		price, t := w.wear.jobIn(parts[n], w.crew.Model, *p.rates, own, x.IsCheap)
		if c.Price+price > most && by == byRule {
			continue // another part can still be within the limit
		}
		c.Items = append(c.Items, pricedJob{x, price, c.Conditions[n]})
		c.Price, takes, c.Conditions[n] = c.Price+price, takes+t, 100
	}
	if by == byPlayer {
		c.Price = min(c.Price, most) // he has seen that price
	}
	if len(c.Items) == 0 {
		return g.withService(p, w)
	}
	c.TakesMs = g.left(takes, w, p.departs).Milliseconds()
	with := p
	with.care = &c
	with = g.withService(with, w)
	if g.isLate(with) {
		if without := g.withService(p, w); !g.isLate(without) {
			without.care.IsLeftOut = true
			return without
		}
	}
	return with
}

// begins is when a workshop could begin to work on a vehicle: when it has arrived in this
// city, or when something else was done. If nobody knows that, it is now.
func (w whereabouts) begins(now time.Time) time.Time {
	begins := now
	if !w.arrived.IsZero() {
		begins = w.arrived
	}
	if w.busy != nil && w.busy.After(begins) {
		return *w.busy
	}
	return begins
}

// left is how much of some work a vehicle still waits for when it wants to leave, in game
// time. It has begun as soon as the vehicle was there, so whoever leaves it there for a
// while loses nothing.
func (g *Game) left(takes time.Duration, w whereabouts, departs time.Time) time.Duration {
	stood := max(g.clock.Game(departs).Sub(g.clock.Game(w.begins(departs))), 0)
	return max((takes - stood + time.Minute - 1).Truncate(time.Minute), 0)
}

// dueWork is what should be done at the next departure of a vehicle, the worst part first.
func (g *Game) dueWork(p plan, w whereabouts) (items []workItem, by string, most sim.Money) {
	own := w.bases.in(w.city).level(sim.Workshop).PartsOff > 0
	if x := w.wear.Planned; x != nil && len(x.Items) > 0 && (x.Shop != ownShop || own) {
		return x.Items, byPlayer, x.Price
	}
	if w.wear.Way != sim.CareRules {
		return nil, "", 0
	}
	r := w.wear.rule()
	if r.OwnOnly && !own {
		return nil, "", 0
	}
	order := make([]int, 0, len(p.care.Conditions))
	for i, c := range p.care.Conditions {
		if c < float64(r.Below) {
			order = append(order, i)
		}
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(p.care.Conditions[a], p.care.Conditions[b]) })
	for _, i := range order {
		items = append(items, workItem{Part: w.crew.Model.Parts()[i].ID})
	}
	return items, byRule, r.UpTo
}

// strain is what a trip does to the parts of its vehicle, 0 if nobody counts that.
func (p plan) strain() (s sim.Strain) {
	if p.care == nil {
		return s
	}
	for i, l := range p.legs {
		way, tonnes := l.Meters, 0.0
		if p.turn != nil && i == p.turn.Leg {
			way += p.cut()
		}
		if l.Loaded && p.freight != nil {
			tonnes = p.freight.tonnes
		}
		s = s.Plus(sim.StrainOf(p.crew.Driver, way, tonnes))
	}
	if more := p.extra - p.cut(); more > 0 { // other roads, without looking which leg it was
		s = s.Plus(sim.StrainOf(p.crew.Driver, more, 0))
	}
	return s
}

// noteWork writes the work at the beginning of a trip into the service book. The caller
// has locked the truck.
func noteWork(ctx context.Context, tx pgx.Tx, truckID, tripID int64, p plan) error {
	if p.care == nil || len(p.care.Items) == 0 {
		return nil
	}
	for _, x := range p.care.Items {
		if err := addWork(ctx, tx, truckID, x, workNote{at: p.departs, becomes: 100, city: p.from, shop: p.care.Shop, by: p.care.By, trip: &tripID, start: p.start}); err != nil {
			return err
		}
	}
	if p.care.By == byPlayer {
		_, err := tx.Exec(ctx, `UPDATE truck SET repairs = NULL WHERE id = $1`, truckID)
		return err
	}
	return nil
}

type workNote struct {
	at       time.Time
	becomes  float64
	city     string
	start    string
	shop, by string
	trip     *int64
}

// addWork writes one line of the service book. A hidden defect of that part is gone then,
// unless the line only says in which condition the vehicle came. The caller has locked it.
func addWork(ctx context.Context, tx pgx.Tx, truckID int64, x pricedJob, n workNote) error {
	var was *defect
	if n.by != byOthers {
		if err := tx.QueryRow(ctx, `SELECT CASE WHEN defect->>'part' = $2 THEN defect END FROM truck WHERE id = $1`, truckID, x.Part).Scan(&was); err != nil {
			return err
		}
		if was != nil {
			if _, err := tx.Exec(ctx, `UPDATE truck SET defect = NULL WHERE id = $1`, truckID); err != nil {
				return err
			}
		}
	}
	_, err := tx.Exec(ctx, `INSERT INTO part_work (truck_id, part, at, meters, was, becomes, is_cheap, price, city_id, shop, done_by, trip_id, worn_meters, worn_meter_tonnes, defect)
		SELECT k.id, $2, $3, k.meters, $4, $5, $6, $7, coalesce((SELECT city_id FROM place WHERE id = $8), nullif($9, '')), nullif($10, ''), $11, $12, k.worn_meters, k.worn_meter_tonnes, $13 FROM truck k WHERE k.id = $1`,
		truckID, x.Part, n.at, x.Was, n.becomes, x.IsCheap, int64(x.Price), n.start, n.city, n.shop, n.by, n.trip, was)
	return err
}

// owedCare is what a normal workshop wants to bring everything to the condition in which a
// vehicle is that somebody else looks after.
func owedCare(w *wearing, m sim.Model, r sim.Rates) (sum sim.Money) {
	if w == nil {
		return 0
	}
	for _, p := range m.Parts() {
		if w.hasDefect(p.ID) {
			sum += w.Defect.Price
			continue
		}
		sum += p.ToKept(m, r, p.Condition(m.Type, w.state(p.ID)))
	}
	return sum
}

// careCosts are for parts that a vehicle needs anyway, whatever it does next. So a
// dispatcher does not count them for a load.
func (p plan) careCosts() sim.Money {
	if p.care == nil {
		return 0
	}
	return p.care.Price
}
