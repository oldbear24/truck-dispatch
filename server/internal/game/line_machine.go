package game

import (
	"cmp"
	"context"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// The machine of a train, a plane or a boat. Its parts wear as those of trucks, and a bad one costs
// energy, time or weight before it fails. A rule or the player replaces them at one of the two stops.

const (
	workCheck = "check"
	workWash  = "wash"

	byEmergency = "emergency" // the others are byPlayer and byRule
)

// condition is how a carrier is now.
type condition struct {
	machine sim.Machine
	states  []sim.PartState // in the order of the parts
	list    []float64       // the same as conditions
	effects sim.CarrierEffects
	checkIn int64 // metres, negative if it is late
	defect  *defect
}

// conditionOf reads that of a carrier. The caller has locked the lines, or only wants to look.
func conditionOf(ctx context.Context, q querier, k sim.LineKind, c carrier) (x condition, err error) {
	x.machine, x.defect = k.Machine, c.Defect
	rows, err := q.Query(ctx, `SELECT DISTINCT ON (what) what, becomes, is_cheap, worn_meters, worn_meter_tonnes FROM carrier_work WHERE carrier_id = $1 AND becomes IS NOT NULL ORDER BY what, id DESC`, c.ID)
	if err != nil {
		return x, err
	}
	last := map[string]sim.PartState{}
	var part string
	var from float64
	var isCheap bool
	var was sim.Strain
	if _, err := pgx.ForEachRow(rows, []any{&part, &from, &isCheap, &was.Meters, &was.MeterTonnes}, func() error {
		last[part] = sim.PartState{From: from, IsCheap: isCheap, Since: c.Worn.Minus(was)}
		return nil
	}); err != nil {
		return x, err
	}
	for _, p := range k.Machine.Parts {
		s, ok := last[p.ID]
		if !ok {
			s = sim.PartState{From: 100, Since: c.Worn}
		}
		x.states = append(x.states, s)
		x.list = append(x.list, k.Machine.Of(p, s))
	}
	x.checkIn = k.Machine.CheckEvery - (c.Meters - c.Checked)
	x.effects = k.Machine.Effects(x.list, x.checkIn < 0)
	return x, nil
}

// isWorn reports whether a part has bad effects already.
func (x condition) isWorn(part string) bool {
	i := slices.IndexFunc(x.machine.Parts, func(p sim.CarrierPart) bool { return p.ID == part })
	return i >= 0 && x.list[i] < sim.WornAt
}

// canFail reports whether a worn part is one of those that stop a trip.
func (x condition) canFail() bool {
	return slices.ContainsFunc(x.machine.Parts, func(p sim.CarrierPart) bool { return p.CanFail() && x.isWorn(p.ID) })
}

// standingRisk is the emergency of a carrier that stands still then, until somebody has helped.
func (g *Game) standingRisk(p *CarrierPlan) Risk { return g.riskOf(p, p.line.kind.Emergency, p.chance) }

func (g *Game) riskOf(p *CarrierPlan, e sim.LineEmergency, chance float64) Risk {
	r, l := Risk{Kind: e.Kind, Chance: int(math.Ceil(100*chance - 1e-9))}, p.line
	l.kind.Emergency = e
	for _, c := range l.choices(carrierTrip{from: p.from, to: p.to, isWorn: p.hasWorn}) {
		r.CostsAtMost = max(r.CostsAtMost, c.Price)
		stands := g.asksFor(e) + g.clock.Real(c.Takes)
		if l.kind.Sea != nil && c.Slow > 0 {
			stands += time.Duration(float64(p.drive) * (c.Slow - 1))
		}
		r.LateAtMost = max(r.LateAtMost, g.later(p, stands).Milliseconds())
	}
	return r
}

// percent is what people see of the condition of each part.
func (x condition) percent() map[string]int {
	m := map[string]int{}
	for i, p := range x.machine.Parts {
		m[p.ID] = int(math.Floor(x.list[i]))
	}
	return m
}

// worst are the parts below a condition, the worst first.
func (x condition) worst(below float64) (list []int) {
	for i, c := range x.list {
		if c < below {
			list = append(list, i)
		}
	}
	slices.SortStableFunc(list, func(a, b int) int { return cmp.Compare(x.list[a], x.list[b]) })
	return list
}

// due are those that wait for the player. With a rule, only what it could not do.
func (x condition) due(c carrier) []string {
	below := float64(sim.SoonAt)
	if c.Care == string(sim.CareRules) {
		below = sim.WornAt
	}
	list := []string{}
	for _, i := range x.worst(below) {
		list = append(list, x.machine.Parts[i].ID)
	}
	if x.checkIn < 0 {
		list = append(list, workCheck)
	}
	return list
}

func dirtOf(m sim.Machine, c carrier) int {
	return int(min(100*(c.Meters-c.Washed)/m.DirtyAfter, 100))
}

// crewFactors is what the crew of a trip does to its energy and to the wear.
type crewFactors struct{ Energy, Wear float64 }

// energyPrice is what 100 units cost at a stop today, for a departure at some moment. Kerosene and diesel
// go up and down with the fuel for trucks in the same city. Current depends on the country and on the
// hour.
func (g *Game) energyPrice(l line, stop string, departs time.Time) sim.Money {
	return g.energyAt(l, stop, sim.EnergyHours[g.clock.Game(departs).UTC().Hour()])
}

// energyAt is the same for an hour that costs so many percent. Only current cares about that.
func (g *Game) energyAt(l line, stop string, hour int) sim.Money {
	e, city := l.kind.Machine.Energy, g.atlas.cityOf(stop)
	if l.alternate != nil && stop == l.alternate.ID { // no world has it as a place
		city = l.alternate.City
	}
	if e.IsSame {
		return e.Price
	}
	if e.Tank == 0 {
		percent, ok := e.Places[g.countryOf(city)]
		if !ok {
			percent = 100
		}
		return (e.Price*sim.Money(percent)*sim.Money(hour) + 5_000) / 10_000
	}
	now := g.pricesOn(g.clock.Day(g.now())).in(city)
	return (e.Price*now + g.rates().FuelPerLitre/2) / g.rates().FuelPerLitre
}

// EnergyView is what everybody knows about the energy of a line.
type EnergyView struct {
	Unit   string            `json:"unit"`
	Prices []EnergyPriceView `json:"prices"`
	Hours  []int             `json:"hours"` // percent by the hour of the departure, null for what one keeps in a tank
}

type EnergyPriceView struct {
	Where  string    `json:"where"` // a stop
	Per100 sim.Money `json:"per100"`
}

func (g *Game) energyView(l line) EnergyView {
	e := l.kind.Machine.Energy
	v := EnergyView{Unit: e.Unit}
	stops := l.stops[:]
	if l.alternate != nil {
		stops = append(slices.Clone(stops), l.alternate.ID)
	}
	noon := g.clock.DayStart(g.clock.Day(g.now())).Add(g.clock.Real(12 * time.Hour))
	for _, stop := range stops {
		v.Prices = append(v.Prices, EnergyPriceView{stop, g.energyPrice(l, stop, noon)})
	}
	if e.Tank == 0 {
		v.Hours = sim.EnergyHours
	}
	return v
}

// EnergyPlan is the energy of a trip. All amounts are in the unit of the line.
type EnergyPlan struct {
	Unit   string    `json:"unit"`
	Needs  int       `json:"needs"`  // for the way
	Least  int       `json:"least"`  // that has to be in the tank at the departure
	Most   int       `json:"most"`   // the same, with these loads
	Amount int       `json:"amount"` // that will be in it
	Buys   int       `json:"buys"`
	Per100 sim.Money `json:"per100"`
	Price  sim.Money `json:"price"` // a part of the cost of the trip
	Left   int       `json:"left"`  // in the tank after a quiet trip

	Own       int       `json:"own"`       // of those that it buys, from the own store at the stop
	OwnPer100 sim.Money `json:"ownPer100"` // 0 without any
}

// EffectsView is what worn parts do to a trip, in percent.
type EffectsView struct {
	Energy     int     `json:"energy"` // more
	Slower     int     `json:"slower"`
	LessTonnes float64 `json:"lessTonnes"`
	Stop       int     `json:"stop"` // longer
}

func effectsView(k sim.LineKind, e sim.CarrierEffects) EffectsView {
	percent := func(x float64) int { return int(math.Ceil(100*x - 1e-9)) }
	return EffectsView{percent(e.Energy), percent(e.Slower), math.Round(k.Carries()*e.Weight*10) / 10, percent(e.Stop)}
}

// planEnergy works out what a trip needs and what has to be bought for it.
func (g *Game) planEnergy(p *CarrierPlan, c carrier, needs, least int, most int, wish *int, hinder func(error)) {
	e := p.line.kind.Machine.Energy
	x := &EnergyPlan{Unit: e.Unit, Needs: needs, Least: least, Most: most, Per100: g.energyPrice(p.line, p.from, p.departs)}
	p.Energy = x
	if e.Tank == 0 {
		x.Least, x.Most, x.Amount, x.Buys = needs, needs, needs, needs
	} else {
		x.Amount = max(least, c.tank())
		if wish != nil {
			x.Amount = max(*wish, c.tank()) // nobody pumps anything out again
		}
		x.Buys, x.Left = x.Amount-c.tank(), max(0, x.Amount-needs)
		switch {
		case x.Amount < least:
			hinder(Invalid(fmt.Sprintf("for this trip, it needs at least %d %s of fuel", least, e.Unit)))
		case x.Amount > e.Tank:
			hinder(Invalid(fmt.Sprintf("its tank only takes %d %s of fuel", e.Tank, e.Unit)))
		}
	}
	x.Price = e.Costs(x.Buys, x.Per100)
	x.fromStore(e, p.store)
	p.Cost += x.Price
}

func (c carrier) tank() int {
	if c.Tank == nil {
		return 0
	}
	return *c.Tank
}

// noteMachine is what a trip has done to the machine: its parts have worn, and some energy is gone.
func (g *Game) noteMachine(ctx context.Context, tx pgx.Tx, l line, t carrierTrip, crew crewFactors) error {
	m, x := l.kind.Machine, g.timeTable(l, t)
	meters, moved := x.moved()
	if t.hold != nil && l.kind.Air != nil { // it has circled
		until := x.until
		if t.isClear {
			until = *t.clears
		}
		moved += until.Sub(*t.near)
	}
	burnt := 0
	switch {
	case t.needs != nil:
		burnt = int(math.Round(float64(*t.needs) * float64(moved) / float64(t.drive-t.stands())))
		if l.kind.Sea != nil { // nobody pays for weather that came after the plan
			burnt = *t.needs
		}
	case l.kind.Air != nil:
		burnt = int(moved.Minutes() * g.clock.Speed * l.kind.Air.KgPerMinute)
	}
	sky, err := g.skyAt(ctx, tx, l, t.from, t.departs)
	if err != nil {
		return err
	}
	s := m.Strain(meters, t.tonnes, sim.HardDay(sky)*crew.Wear)
	_, err = tx.Exec(ctx, `UPDATE carrier SET meters = meters + $2, worn_meters = worn_meters + $3, worn_meter_tonnes = worn_meter_tonnes + $4, tank = CASE WHEN tank IS NOT NULL THEN greatest(tank - $5, 0) END WHERE id = $1`, t.carrierID, meters, s.Meters, s.MeterTonnes, burnt)
	return err
}

// patchPart is what somebody has done to a part after an emergency, so that it holds for a while.
func (g *Game) patchPart(ctx context.Context, tx pgx.Tx, l line, t carrierTrip) error {
	if t.part == nil || t.choice == nil || l.kind.Air == nil && *t.choice != l.safe(t).ID {
		return nil
	}
	c, err := readCarrier(ctx, tx, t.companyID, t.carrierID)
	if err != nil {
		return err
	}
	now, err := conditionOf(ctx, tx, l.kind, c)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(l.kind.Machine.Parts, func(p sim.CarrierPart) bool { return p.ID == *t.part })
	if i < 0 || now.list[i] >= sim.PatchedTo {
		return nil
	}
	return addCarrierWork(ctx, tx, c, carrierWork{at: t.arrives, what: *t.part, was: &now.list[i], becomes: new(float64(sim.PatchedTo)), isCheap: now.states[i].IsCheap, by: byEmergency})
}

type carrierWork struct {
	at           time.Time
	what         string
	was, becomes *float64
	isCheap      bool
	price        sim.Money
	stop         *string
	by           string
}

func addCarrierWork(ctx context.Context, tx pgx.Tx, c carrier, x carrierWork) error {
	_, err := tx.Exec(ctx, `INSERT INTO carrier_work (carrier_id, at, what, was, becomes, is_cheap, price, stop, done_by, worn_meters, worn_meter_tonnes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
		c.ID, x.at, x.what, x.was, x.becomes, x.isCheap, int64(x.price), x.stop, x.by, c.Worn.Meters, c.Worn.MeterTonnes)
	return err
}

// carrierJob is work on a carrier that somebody wants.
type carrierJob struct {
	parts       []int
	isCheap     []bool
	check, wash bool
	by          shop
}

func (j carrierJob) costs(m sim.Machine, d *defect) (price sim.Money, takes time.Duration) {
	for n, i := range j.parts {
		one, lasts := j.by.repair(d, m, m.Parts[i], j.isCheap[n])
		price, takes = price+one, takes+lasts
	}
	if j.check {
		price, takes = price+j.by.price(m.CheckPrice), takes+j.by.lasts(m.CheckTakes)
	}
	if j.wash {
		price, takes = price+m.WashPrice, takes+j.by.lasts(m.WashTakes)
	}
	return price, takes
}

// works carries some work out on a carrier that stands at a stop. It cannot leave before that is ready.
// The caller pays for it.
func (g *Game) works(ctx context.Context, tx pgx.Tx, l line, c carrier, now condition, j carrierJob, at time.Time, by string) error {
	m := l.kind.Machine
	for n, i := range j.parts {
		p := m.Parts[i]
		price, _ := j.by.repair(c.Defect, m, p, j.isCheap[n])
		if err := addCarrierWork(ctx, tx, c, carrierWork{at: at, what: p.ID, was: &now.list[i], becomes: new(100.0), isCheap: j.isCheap[n], price: price, stop: c.Stop, by: by}); err != nil {
			return err
		}
		if c.Defect.is(p.ID) {
			if _, err := tx.Exec(ctx, `UPDATE carrier SET defect = NULL WHERE id = $1`, c.ID); err != nil {
				return err
			}
		}
	}
	if j.check {
		if err := addCarrierWork(ctx, tx, c, carrierWork{at: at, what: workCheck, price: j.by.price(m.CheckPrice), stop: c.Stop, by: by}); err != nil {
			return err
		}
	}
	if j.wash {
		if err := addCarrierWork(ctx, tx, c, carrierWork{at: at, what: workWash, price: m.WashPrice, stop: c.Stop, by: by}); err != nil {
			return err
		}
	}
	_, takes := j.costs(m, c.Defect)
	_, err := tx.Exec(ctx, `UPDATE carrier SET busy_until = $2, in_works = $5, checked_meters = CASE WHEN $3 THEN meters ELSE checked_meters END, washed_meters = CASE WHEN $4 THEN meters ELSE washed_meters END WHERE id = $1`,
		c.ID, g.workBegins(c, at).Add(g.clock.Real(takes)).Truncate(time.Millisecond), j.check, j.wash, j.by.isOwn())
	return err
}

// careByRule does what the rule of a carrier wants, if it stands where somebody can do it. It never
// spends more than the player has allowed, and nothing that is not there.
func (g *Game) careByRule(ctx context.Context, tx pgx.Tx, l line, companyID, carrierID int64, at time.Time) error {
	c, err := readCarrier(ctx, tx, companyID, carrierID)
	if err != nil || c.Care != string(sim.CareRules) || c.Stop == nil || !slices.Contains(l.stops[:], *c.Stop) {
		return err
	}
	now, err := conditionOf(ctx, tx, l.kind, c)
	if err != nil {
		return err
	}
	cash, err := balance(ctx, tx, companyID)
	if err != nil {
		return err
	}
	m, most := l.kind.Machine, min(cash, c.CareUpTo)
	by, err := g.shopFor(ctx, tx, c)
	if err != nil {
		return err
	}
	j, sum := carrierJob{by: by}, sim.Money(0)
	if check := by.price(m.CheckPrice); now.checkIn <= 0 && check <= most {
		j.check, sum = true, check
	}
	for _, i := range now.worst(float64(c.CareBelow)) {
		if price, _ := by.repair(c.Defect, m, m.Parts[i], false); sum+price <= most {
			j.parts, j.isCheap, sum = append(j.parts, i), append(j.isCheap, false), sum+price
		}
	}
	if sum == 0 {
		return nil
	}
	if err := g.works(ctx, tx, l, c, now, j, at, byRule); err != nil {
		return err
	}
	return bookAll(ctx, tx, companyID, at, "repair", about{carrier: &c.ID}, nil, entry{"upkeep", -sum})
}

// CarrierCare is everything about the parts of a carrier.
type CarrierCare struct {
	Way     string             `json:"way"` // rules or self
	Below   int                `json:"below"`
	UpTo    sim.Money          `json:"upTo"`
	Parts   []CarrierPartView  `json:"parts"`
	Effects EffectsView        `json:"effects"`
	Chance  int                `json:"chance"` // of an emergency on the next trip, of 100
	Check   CheckView          `json:"check"`
	Wash    WashView           `json:"wash"`
	CanNow  bool               `json:"canNow"`
	Why     *string            `json:"why"` // not now
	Book    []CarrierBookEntry `json:"book"`
	Defect  *DefectNow         `json:"defect"` // null for most
	Works   *WorksHere         `json:"works"`  // the own ones that would do it, and all prices here are theirs. Null if somebody else does.
}

type CarrierPartView struct {
	Part     string    `json:"part"`
	Percent  int       `json:"percent"`
	KmLeft   int64     `json:"kmLeft"`
	Quality  string    `json:"quality"`
	Does     string    `json:"does"`
	Lasts    int64     `json:"lasts"` // ms of the work
	Original sim.Money `json:"original"`
	Cheap    sim.Money `json:"cheap"`
	Km       int64     `json:"km"` // that an original one lasts
	CheapKm  int64     `json:"cheapKm"`
}

type CheckView struct {
	Every  int64     `json:"every"`  // km
	KmLeft int64     `json:"kmLeft"` // negative if it is late
	Price  sim.Money `json:"price"`
	Lasts  int64     `json:"lasts"`
}

type WashView struct {
	Price sim.Money `json:"price"`
	Lasts int64     `json:"lasts"`
}

type CarrierBookEntry struct {
	At      int64     `json:"at"`
	What    string    `json:"what"`
	Was     *int      `json:"was"`
	Quality *string   `json:"quality"`
	Price   sim.Money `json:"price"`
	By      string    `json:"by"`
	Stop    *string   `json:"stop"`
}

const carrierBookShown = 50

// kmForWear is how many km a carrier goes on its line for each one that wears its parts. 1 for all but long flights.
func (l line) kmForWear() float64 {
	return float64(l.way.Meters) / l.kind.Machine.Wears(l.way.Meters)
}

// whyNoCare says why nobody can work on a carrier now, or nothing.
func whyNoCare(ctx context.Context, q querier, l line, c carrier) (string, error) {
	var hasTrip bool
	if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT FROM carrier_trip WHERE carrier_id = $1 AND state IN ('planned', 'underway'))`, c.ID).Scan(&hasTrip); err != nil {
		return "", err
	}
	switch {
	case c.Stop == nil:
		return "it is on its way, so wait until it has arrived", nil
	case hasTrip:
		return "it has a trip already, so take that back first", nil
	case !slices.Contains(l.stops[:], *c.Stop):
		return "nobody can work on it there, only at the two stops of its line", nil
	}
	return "", nil
}

// CareOfCarrier returns everything about the parts of a carrier.
func (g *Game) CareOfCarrier(ctx context.Context, companyID, carrierID int64) (v CarrierCare, err error) {
	if !g.HasLines() {
		return v, ErrNotFound
	}
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return err
		}
		now, err := conditionOf(ctx, tx, l.kind, c)
		if err != nil {
			return err
		}
		by, err := g.shopFor(ctx, tx, c)
		if err != nil {
			return err
		}
		lasts := func(d time.Duration) int64 { return g.clock.Real(d).Milliseconds() }
		m := l.kind.Machine
		v = CarrierCare{Way: c.Care, Below: c.CareBelow, UpTo: c.CareUpTo, Effects: effectsView(l.kind, now.effects), Chance: int(math.Ceil(100 * m.ChanceOf(now.effects))),
			Check: CheckView{m.CheckEvery / 1000, int64(math.Floor(float64(now.checkIn) / 1000)), by.price(m.CheckPrice), lasts(by.lasts(m.CheckTakes))}, Wash: WashView{m.WashPrice, lasts(by.lasts(m.WashTakes))}, Works: by.view()}
		if d := c.Defect; d != nil {
			v.Defect = &DefectNow{d.Part, d.Price, story.CarrierSellerByID(d.Seller).Mechanic}
		}
		for i, p := range m.Parts {
			s := now.states[i]
			original, takes := by.repair(c.Defect, m, p, false)
			cheap, _ := by.repair(c.Defect, m, p, true)
			km := func(worn int64) int64 { return int64(math.Floor(float64(worn) * l.kmForWear())) }
			v.Parts = append(v.Parts, CarrierPartView{p.ID, int(math.Floor(now.list[i])), km(m.KmLeft(p, s)), quality(s.IsCheap), p.Does, lasts(takes), original, cheap, km(p.LifeKm(false)), km(p.LifeKm(true))})
		}
		why, err := whyNoCare(ctx, tx, l, c)
		if err != nil {
			return err
		}
		if v.CanNow = why == ""; !v.CanNow {
			v.Why = &why
		}
		rows, err := tx.Query(ctx, `SELECT at, what, floor(was)::int, becomes IS NOT NULL, is_cheap, price, done_by, stop FROM carrier_work WHERE carrier_id = $1 ORDER BY id DESC LIMIT $2`, c.ID, carrierBookShown)
		if err != nil {
			return err
		}
		v.Book, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (x CarrierBookEntry, err error) {
			var at time.Time
			var isPart, isCheap bool
			err = row.Scan(&at, &x.What, &x.Was, &isPart, &isCheap, &x.Price, &x.By, &x.Stop)
			if x.At = at.UnixMilli(); isPart {
				x.Quality = new(quality(isCheap))
			}
			return x, err
		})
		v.Book = listed(v.Book)
		return err
	})
	return v, err
}

// SetCarrierCare changes who looks after a carrier. A rule begins at once if it stands at a stop.
func (g *Game) SetCarrierCare(ctx context.Context, companyID, carrierID int64, way string, below int, upTo sim.Money, key string) error {
	if way != string(sim.CareRules) && way != string(sim.CareSelf) {
		return Invalid("choose a rule, or to do it yourself")
	}
	if below < 10 || below > 90 || upTo < 0 || upTo > 1_000_000*sim.Euro {
		return Invalid("a rule replaces parts between 10% and 90%")
	}
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "care of carrier", "carrier": carrierID, "way": way, "below": below, "upTo": upTo}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier SET care = $2, care_below = $3, care_up_to = $4 WHERE id = $1`, c.ID, way, below, int64(upTo)); err != nil {
			return 0, err
		}
		if why, err := whyNoCare(ctx, tx, l, c); err != nil || why != "" {
			return 0, err
		}
		return 0, g.careByRule(ctx, tx, l, companyID, c.ID, g.now())
	})
	return err
}

// PartWish is a part that the player wants to replace.
type PartWish struct {
	Part    string `json:"part"`
	Quality string `json:"quality"`
}

func jobOf(m sim.Machine, items []PartWish, check, wash bool) (carrierJob, error) {
	j := carrierJob{check: check, wash: wash}
	for _, x := range items {
		i := slices.IndexFunc(m.Parts, func(p sim.CarrierPart) bool { return p.ID == x.Part })
		if i < 0 || slices.Contains(j.parts, i) || x.Quality != original && x.Quality != cheap {
			return j, Invalid("choose each part only once, and only from the list")
		}
		j.parts, j.isCheap = append(j.parts, i), append(j.isCheap, x.Quality == cheap)
	}
	return j, nil
}

// CarrierWorkQuote is what some work would cost, and when it would be ready.
type CarrierWorkQuote struct {
	Price  sim.Money         `json:"price"`
	EndsAt int64             `json:"endsAt"` // if it began now, or after the work that goes on already
	Lines  []CarrierWorkLine `json:"lines"`
}

type CarrierWorkLine struct {
	Part  string    `json:"part"` // or check, or wash
	Kind  *string   `json:"kind"` // original or cheap, null for the last two
	Price sim.Money `json:"price"`
}

// QuoteCarrierWork says what some work costs. It changes nothing and also answers while nobody can do it.
func (g *Game) QuoteCarrierWork(ctx context.Context, companyID, carrierID int64, items []PartWish, check, wash bool) (v CarrierWorkQuote, err error) {
	if !g.HasLines() {
		return v, ErrNotFound
	}
	c, err := readCarrier(ctx, g.db, companyID, carrierID)
	if err != nil {
		return v, err
	}
	l, err := g.lineFor(c.Line, c.Model)
	if err != nil {
		return v, err
	}
	m := l.kind.Machine
	j, err := jobOf(m, items, check, wash)
	if err != nil {
		return v, err
	}
	if j.by, err = g.shopFor(ctx, g.db, c); err != nil {
		return v, err
	}
	sum, takes := j.costs(m, c.Defect)
	v = CarrierWorkQuote{sum, g.workBegins(c, g.now()).Add(g.clock.Real(takes)).UnixMilli(), []CarrierWorkLine{}}
	for n, i := range j.parts {
		one, _ := j.by.repair(c.Defect, m, m.Parts[i], j.isCheap[n])
		v.Lines = append(v.Lines, CarrierWorkLine{m.Parts[i].ID, new(quality(j.isCheap[n])), one})
	}
	if check {
		v.Lines = append(v.Lines, CarrierWorkLine{workCheck, nil, j.by.price(m.CheckPrice)})
	}
	if wash {
		v.Lines = append(v.Lines, CarrierWorkLine{workWash, nil, m.WashPrice})
	}
	return v, nil
}

// workBegins is when somebody can begin with more work: at once, or when the other one is ready.
func (g *Game) workBegins(c carrier, at time.Time) time.Time {
	if c.Busy != nil && c.Busy.After(at) {
		return *c.Busy
	}
	return at
}

// WorkOnCarrier replaces parts, checks a carrier or washes it. That begins at once.
func (g *Game) WorkOnCarrier(ctx context.Context, companyID, carrierID int64, items []PartWish, check, wash bool, price sim.Money, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "work on carrier", "carrier": carrierID, "items": items, "check": check, "wash": wash, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		j, err := jobOf(l.kind.Machine, items, check, wash)
		if err != nil {
			return 0, err
		}
		if len(j.parts) == 0 && !check && !wash {
			return 0, Invalid("choose what to do first")
		}
		if why, err := whyNoCare(ctx, tx, l, c); err != nil {
			return 0, err
		} else if why != "" {
			return 0, Invalid(why)
		}
		if j.by, err = g.shopFor(ctx, tx, c); err != nil {
			return 0, err
		}
		sum, _ := j.costs(l.kind.Machine, c.Defect)
		if sum != price {
			return 0, ErrOtherPrice
		}
		now, err := conditionOf(ctx, tx, l.kind, c)
		if err != nil {
			return 0, err
		}
		if err := g.works(ctx, tx, l, c, now, j, g.now(), byPlayer); err != nil {
			return 0, err
		}
		return 0, g.spendOn(ctx, tx, companyID, "repair", about{carrier: &c.ID}, entry{"upkeep", -sum})
	})
	return err
}

// startMachines gives the carriers from an earlier version what their machine needs: parts as worn as
// their way, and fuel for one trip.
func (g *Game) startMachines(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT c.id, c.line, c.model, coalesce(sum(t.meters), 0)::bigint, coalesce(sum(t.meters * t.tonnes), 0)::bigint,
			(SELECT o.fuel_kg FROM carrier_trip o WHERE o.carrier_id = c.id AND o.state IN ('planned', 'underway'))
		FROM carrier c LEFT JOIN carrier_trip t ON t.carrier_id = c.id AND t.state = 'done' WHERE c.meters IS NULL GROUP BY c.id`)
	if err != nil {
		return err
	}
	type old struct {
		ID                  int64
		Line, Model         string
		Meters, MeterTonnes int64
		Fuel                *int
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[old])
	if err != nil {
		return err
	}
	for _, c := range list {
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			continue
		}
		if e := l.kind.Machine.Energy; c.Fuel == nil && e.Tank > 0 {
			c.Fuel = new(e.New)
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier SET meters = $2, worn_meters = $2, worn_meter_tonnes = $3, tank = $4 WHERE id = $1`, c.ID, c.Meters, c.MeterTonnes, c.Fuel); err != nil {
			return err
		}
	}
	return nil
}
