package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A draft is a plan for the day that a player only thinks about: loads, empty drives and
// rests of a truck after everything that it has to do already. It takes nothing, costs
// nothing and shows no other market, and nobody else learns of it. All its sums come from the
// same functions as those of quotes, next loads and trips, so what is booked goes as the
// draft has said, unless something on the road changes.

const (
	draftLength  = 10             // steps
	draftsAtOnce = 8              // to compare
	latestRest   = 48 * time.Hour // real time from now
)

var (
	ErrOtherDraft = errors.New("this draft was changed on another page, look at it again")
	ErrEmptyDraft = errors.New("there is nothing in this draft to book")
	errTwice      = Invalid("this load is in the draft already")
	errLater      = Invalid("a rest ends in the next two days")
	errRestAtStop = Invalid("this vehicle stands at a stop on the road, so it has to drive to a city before it can rest by plan")
)

// DraftStep is one thing that a truck would do.
type DraftStep struct {
	Kind StepKind `json:"kind"`

	FreightID int64           `json:"freightId,omitempty"` // of a load
	Fetch     int64           `json:"fetch,omitempty"`     // for a load, see Order
	To        string          `json:"to,omitempty"`        // of a drive: a city, or for a van a special place
	Trailer   sim.TrailerKind `json:"trailer,omitempty"`   // for a drive, see Order
	Fuel      *FuelChoice     `json:"fuel,omitempty"`
	Service   *bool           `json:"service,omitempty"`

	Until int64 `json:"until,omitempty"` // of a rest. The step after it begins then, or later.

	// Load is what the player has seen of it. The server fills it in, so that the page can still
	// name a load that is gone.
	Load *DraftLoad `json:"load,omitempty"`
}

type DraftLoad struct {
	From      string          `json:"from"`
	To        string          `json:"to"`
	FromPlace string          `json:"fromPlace"`
	ToPlace   string          `json:"toPlace"`
	Cargo     string          `json:"cargo"`
	Tonnes    float64         `json:"tonnes"`
	Reward    sim.Money       `json:"reward"`
	DueAt     int64           `json:"dueAt"`
	Trailer   sim.TrailerKind `json:"trailer"`
}

func (s DraftStep) check(now time.Time) error {
	if _, err := s.Fuel.checked(); err != nil {
		return err
	}
	switch s.Kind {
	case StepLoad:
		if s.FreightID <= 0 || s.To != "" || s.Trailer != "" || s.Until != 0 {
			return Invalid("a load in a draft has only the id of the load, a trailer to fetch, fuel and service")
		}
	case StepDrive:
		if s.To == "" || s.FreightID != 0 || s.Fetch != 0 || s.Until != 0 {
			return Invalid("a drive in a draft has only a goal, a kind of trailer, fuel and service")
		}
	case StepRest:
		if s.FreightID != 0 || s.Fetch != 0 || s.To != "" || s.Trailer != "" || s.Fuel != nil || s.Service != nil {
			return Invalid("a rest in a draft has only an end")
		}
		if s.Until <= 0 || time.UnixMilli(s.Until).After(now.Add(latestRest)) {
			return errLater
		}
	default:
		return Invalid("a step of a draft is a load, a drive or a rest")
	}
	return nil
}

// StepState says whether a step of a draft can be booked.
type StepState string

const (
	StepOK         StepState = "ok"
	StepGone       StepState = "gone"       // somebody has taken the load, or it is over, or the company does not see its city any more
	StepImpossible StepState = "impossible" // see why
	StepTooMany    StepState = "tooMany"    // it works, but there is no room for it yet
)

type DraftStepView struct {
	DraftStep
	State StepState `json:"state"`
	Why   *string   `json:"why"`  // a sentence for the player, null if the step is all right
	Plan  *Quote    `json:"plan"` // null for a rest, and for a load that is gone or impossible. The steps after such a one begin where the truck is without it.
	Time  *TimeView `json:"time"` // only for a load with a plan
}

// PlanSum is what several steps bring together.
type PlanSum struct {
	Income      sim.Money `json:"income"`
	Costs       sim.Money `json:"costs"`
	Profit      sim.Money `json:"profit"`
	Meters      int64     `json:"meters"`
	EmptyMeters int64     `json:"emptyMeters"`
	StartsAt    *int64    `json:"startsAt"` // null without any trip
	EndsAt      *int64    `json:"endsAt"`
	To          *string   `json:"to"`      // the city where the truck is then
	Late        int       `json:"late"`    // loads that arrive late
	SpareMs     *int64    `json:"spareMs"` // of the load with the least time to spare, null without a load
}

type DraftView struct {
	TruckID int64           `json:"truckId"`
	Version int             `json:"version"` // to be sent back with a change. 0 if nobody has begun a draft, and in a comparison.
	Steps   []DraftStepView `json:"steps"`
	Why     *string         `json:"why"`    // why nobody can plan anything for this truck now. Null for most.
	Booked  int             `json:"booked"` // steps that the truck has already. Those of the draft are counted after them, see Delay.
	Room    int             `json:"room"`   // loads that can still be booked
	Sum     PlanSum         `json:"sum"`    // of the draft
	All     PlanSum         `json:"all"`    // together with the next steps that are booked
}

// planErrors are what can be wrong with a step. The player learns it with the draft.
var planErrors = []error{ErrSameCity, ErrWrongType, ErrFreightElsewhere, ErrTrailerBusy, ErrTrailerLeaves, ErrSightForVans, ErrSightClosed, ErrNoTruck, ErrNotOpen, ErrNotOpenHere, ErrBorder, ErrBorderHere,
	ErrNotFound, routing.ErrNoRoute, errNoWish, errNoTank, errTwice, errLater}

func isAboutStep(err error) bool {
	if _, ok := errors.AsType[Invalid](err); ok {
		return true
	}
	if _, ok := errors.AsType[NoTrailer](err); ok {
		return true
	}
	return slices.ContainsFunc(planErrors, func(known error) bool { return errors.Is(err, known) })
}

// truckErrors are why nobody can plan anything for a truck.
var truckErrors = []error{ErrPaused, ErrInMuseum, ErrStopsSoon, ErrLeaves, ErrNoDriver}

// sketch is a draft that has been worked out.
type sketch struct {
	steps  []sketched
	booked []plan
	why    error     // see truckErrors
	free   time.Time // when the truck can begin with its first step, also with one that is booked
	onTrip bool      // until then
	room   int
}

type sketched struct {
	DraftStep
	state   StepState
	why     error
	order   Order
	outline plan  // its roads
	plan    *plan // worked out, nil without one
}

// sketch works out one step after the other from where the truck will be after everything
// that it has already. It books nothing and locks nothing for longer than a quote.
func (g *Game) sketch(ctx context.Context, companyID, truckID int64, steps []DraftStep) (s sketch, err error) {
	var w whereabouts
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		first, err := locate(ctx, tx, companyID, truckID)
		if err != nil {
			return err
		}
		if s.free, s.onTrip = first.since, first.onTrip && !first.waits; first.ready.After(s.free) {
			s.free = first.ready
		}
		w, s.booked, err = g.whenFree(ctx, tx, companyID, Order{TruckID: truckID, Next: true}, func(whereabouts) error { return nil })
		return err
	})
	if slices.ContainsFunc(truckErrors, func(known error) bool { return errors.Is(err, known) }) {
		s.why, err = err, nil
	}
	if err != nil {
		return s, err
	}
	s.room = max(g.nextLoads-w.loads, 0)
	if !w.onTrip && (len(steps) == 0 || steps[0].Kind != StepRest) {
		s.room++ // the truck leaves with the first one
	}
	var taken []int64 // trailers
	var rest time.Time
	seen := map[int64]bool{}
	loads := 0
	for _, step := range steps {
		x := sketched{DraftStep: step, state: StepOK}
		if s.why == nil {
			x.why = step.check(g.now())
		}
		switch {
		case s.why != nil:
			x.state = StepImpossible
		case x.why != nil:
			x.state = StepImpossible
		case step.Kind == StepRest:
			if until := time.UnixMilli(step.Until); until.After(rest) {
				rest = until
			}
		case step.FreightID != 0 && seen[step.FreightID]:
			x.state, x.why = StepImpossible, errTwice
		case w.stop != nil && rest.After(g.now()):
			x.state, x.why = StepImpossible, errRestAtStop
		default:
			seen[step.FreightID] = step.FreightID != 0
			x.order = Order{TruckID: truckID, Next: true, FreightID: step.FreightID, To: step.To, Trailer: step.Trailer, Fetch: step.Fetch, Fuel: step.Fuel, Service: step.Service, notBefore: rest}
			p, err := g.sketchStep(ctx, companyID, &x, w, taken)
			if errors.Is(err, ErrFreightGone) {
				x.state, x.why = StepGone, err
				break
			} else if err != nil && isAboutStep(err) {
				x.state, x.why = StepImpossible, err
				break
			} else if err != nil {
				return s, err
			}
			p.after = len(s.booked) + len(s.plans())
			x.plan, rest = &p, time.Time{}
			for _, t := range []*Towed{p.takes, p.fetched()} {
				if t != nil {
					taken = append(taken, t.ID)
				}
			}
			if step.Kind == StepLoad {
				if loads++; loads > s.room {
					x.state, x.why = StepTooMany, ErrNextBooked
				}
			}
			if w = w.then(p, g.clock); w.stop != nil {
				w.stop, w.bases = nil, w.homes // it has left the stop
			}
			w.onTrip = true
		}
		s.steps = append(s.steps, x)
	}
	return s, nil
}

func (g *Game) sketchStep(ctx context.Context, companyID int64, x *sketched, w whereabouts, taken []int64) (p plan, err error) {
	wish, err := x.order.Fuel.checked()
	if err != nil {
		return p, err
	}
	if x.outline, err = g.outline(ctx, companyID, x.order, w, wish); err != nil {
		return p, err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		p, err = g.arrange(ctx, tx, companyID, x.order, x.outline, w, taken)
		return err
	})
	return p, err
}

func (p plan) fetched() *Towed {
	if p.fetch == nil {
		return nil
	}
	return &p.fetch.Towed
}

// plans are the trips of a draft that are possible.
func (s sketch) plans() (list []plan) {
	for _, x := range s.steps {
		if x.plan != nil {
			list = append(list, *x.plan)
		}
	}
	return list
}

func (g *Game) sumOf(plans []plan, times []*TimeView) (sum PlanSum) {
	for i, p := range plans {
		sum.Income += p.income(g.clock)
		sum.Costs += p.costs.Total()
		sum.Meters += p.meters()
		for _, l := range p.legs {
			if !l.Loaded {
				sum.EmptyMeters += l.Meters
			}
		}
		if t := times[i]; t != nil {
			if t.SpareMs < 0 {
				sum.Late++
			}
			if sum.SpareMs == nil || t.SpareMs < *sum.SpareMs {
				sum.SpareMs = &t.SpareMs
			}
		}
	}
	sum.Profit = sum.Income - sum.Costs
	if n := len(plans); n > 0 {
		sum.StartsAt, sum.EndsAt, sum.To = new(plans[0].departs.UnixMilli()), new(plans[n-1].arrives(g.clock).UnixMilli()), &plans[n-1].to
	}
	return sum
}

func (g *Game) viewOf(s sketch, truckID int64, version int, heard []Heard) DraftView {
	plans := s.plans()
	all := append(slices.Clone(s.booked), plans...)
	times := g.times(s.free, s.onTrip, all)
	v := DraftView{TruckID: truckID, Version: version, Steps: []DraftStepView{}, Booked: len(s.booked), Room: s.room, Sum: g.sumOf(plans, times[len(s.booked):]), All: g.sumOf(all, times)}
	if s.why != nil {
		v.Why = new(s.why.Error())
	}
	next, place := len(s.booked), map[int]int{} // of a trip in the plan: its step in the draft
	for i, x := range s.steps {
		step := DraftStepView{DraftStep: x.DraftStep, State: x.state}
		if x.why != nil {
			step.Why = new(x.why.Error())
		}
		if x.plan != nil {
			step.Plan, step.Time = new(g.quoteOf(*x.plan, heard)), times[next]
			place[next] = len(s.booked) + i
			next++
		}
		v.Steps = append(v.Steps, step)
	}
	for _, step := range v.Steps { // the draft has steps without a trip, too
		if step.Time != nil && step.Time.Reason != nil && step.Time.Reason.Step != nil {
			if n, ok := place[*step.Time.Reason.Step]; ok {
				step.Time.Reason.Step = &n
			}
		}
	}
	return v
}

// readDraft returns what is stored for a truck of a company, and version 0 for nothing.
func readDraft(ctx context.Context, q querier, companyID, truckID int64) (steps []DraftStep, version int, err error) {
	err = q.QueryRow(ctx, `SELECT coalesce(d.steps, '[]'), coalesce(d.version, 0) FROM truck k LEFT JOIN draft d ON d.truck_id = k.id WHERE k.id = $1 AND k.company_id = $2 AND k.gone_at IS NULL`, truckID, companyID).Scan(&steps, &version)
	return steps, version, missing("truck", err)
}

// Draft returns the draft of a truck, as everything looks now.
func (g *Game) Draft(ctx context.Context, companyID, truckID int64) (DraftView, error) {
	steps, version, err := readDraft(ctx, g.db, companyID, truckID)
	if err != nil {
		return DraftView{}, err
	}
	return g.draftView(ctx, companyID, truckID, steps, version)
}

func (g *Game) draftView(ctx context.Context, companyID, truckID int64, steps []DraftStep, version int) (DraftView, error) {
	s, err := g.sketch(ctx, companyID, truckID, steps)
	if err != nil {
		return DraftView{}, err
	}
	heard, err := g.Radio(ctx, companyID)
	return g.viewOf(s, truckID, version, heard), err
}

// SaveDraft puts other steps into the draft of a truck, if nobody has changed it since the
// player has seen it. No steps empty it.
func (g *Game) SaveDraft(ctx context.Context, companyID, truckID int64, version int, steps []DraftStep) (DraftView, error) {
	if len(steps) > draftLength {
		return DraftView{}, Invalid(fmt.Sprintf("a draft has at most %d steps", draftLength))
	}
	old, _, err := readDraft(ctx, g.db, companyID, truckID)
	if err != nil {
		return DraftView{}, err
	}
	now := g.now()
	for i := range steps {
		if err := steps[i].check(now); err != nil {
			return DraftView{}, err
		}
		if err := g.remember(ctx, companyID, &steps[i], old); err != nil {
			return DraftView{}, err
		}
	}
	if steps == nil {
		steps = []DraftStep{}
	}
	err = g.db.QueryRow(ctx, `INSERT INTO draft AS d (truck_id, steps, version, changed_at) SELECT $1, $2, 1, $4 WHERE $3 = 0
		ON CONFLICT (truck_id) DO NOTHING RETURNING version`, truckID, steps, version, now).Scan(&version)
	if errors.Is(err, pgx.ErrNoRows) {
		err = g.db.QueryRow(ctx, `UPDATE draft SET steps = $2, version = version + 1, changed_at = $4 WHERE truck_id = $1 AND version = $3 RETURNING version`, truckID, steps, version, now).Scan(&version)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return DraftView{}, ErrOtherDraft
	} else if err != nil {
		return DraftView{}, err
	}
	g.OnNextChange(companyID, truckID) // the other pages of the player ask for it then
	return g.draftView(ctx, companyID, truckID, steps, version)
}

// remember notes what a load in a draft is. One that is gone keeps what was noted before.
func (g *Game) remember(ctx context.Context, companyID int64, s *DraftStep, old []DraftStep) error {
	s.Load = nil
	if s.Kind != StepLoad {
		return nil
	}
	var l DraftLoad
	var due time.Time
	var reward int64
	err := g.db.QueryRow(ctx, `SELECT from_city, to_city, from_place, to_place, cargo, tonnes, reward, due_at, trailer FROM freight WHERE `+inSight+` AND id = $2 AND company_id IS NULL AND expires_at > $3`, companyID, s.FreightID, g.now()).
		Scan(&l.From, &l.To, &l.FromPlace, &l.ToPlace, &l.Cargo, &l.Tonnes, &reward, &due, &l.Trailer)
	if errors.Is(err, pgx.ErrNoRows) {
		i := slices.IndexFunc(old, func(x DraftStep) bool { return x.FreightID == s.FreightID && x.Load != nil })
		if i < 0 {
			return ErrFreightGone
		}
		s.Load = old[i].Load
		return nil
	}
	l.Reward, l.DueAt = sim.Money(reward), due.UnixMilli()
	s.Load = &l
	return err
}

// DraftOf is a draft that a player wants to compare with others.
type DraftOf struct {
	TruckID int64       `json:"truckId"`
	Steps   []DraftStep `json:"steps"`
}

// CompareDrafts works out several drafts at once and stores none of them.
func (g *Game) CompareDrafts(ctx context.Context, companyID int64, drafts []DraftOf) ([]DraftView, error) {
	if len(drafts) > draftsAtOnce {
		return nil, Invalid(fmt.Sprintf("compare at most %d drafts at once", draftsAtOnce))
	}
	list := []DraftView{}
	for _, d := range drafts {
		if len(d.Steps) > draftLength {
			return nil, Invalid(fmt.Sprintf("a draft has at most %d steps", draftLength))
		}
		for i := range d.Steps {
			if err := g.remember(ctx, companyID, &d.Steps[i], nil); err != nil && !errors.Is(err, ErrFreightGone) {
				return nil, err
			}
		}
		v, err := g.draftView(ctx, companyID, d.TruckID, d.Steps, 0)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, nil
}

// DraftFails means that nothing of a draft was booked, because something has changed. It
// has the draft as it looks now.
type DraftFails struct {
	Draft DraftView
	text  string
}

func (e DraftFails) Error() string { return e.text }

// BookDraft books all steps of a draft, or none of them. The player says for each step which
// income he has seen, 0 for a drive or a rest. If a load would bring less now, because it has
// become late, nothing happens. Repeating a call with the same key changes nothing.
func (g *Game) BookDraft(ctx context.Context, companyID, truckID int64, version int, seen []sim.Money, key string) error {
	request := map[string]any{"do": "book draft", "vehicle": truckID, "version": version}
	if done, err := repeated(g.db.QueryRow(ctx, `SELECT company_id = $2 AND request = $3 FROM fleet_command WHERE key = $1`, key, companyID, request)); done || err != nil {
		return err
	}
	steps, now, err := readDraft(ctx, g.db, companyID, truckID)
	if err != nil {
		return err
	}
	if now != version {
		return ErrOtherDraft
	}
	if len(seen) != len(steps) {
		return Invalid("say for each step of the draft which income you have seen")
	}
	s, err := g.sketch(ctx, companyID, truckID, steps)
	if err != nil {
		return err
	}
	fails := func(why error) error {
		v, err := g.Draft(ctx, companyID, truckID)
		if err != nil {
			return err
		}
		return DraftFails{v, why.Error()}
	}
	if s.why != nil {
		return fails(s.why)
	}
	if len(s.plans()) == 0 && !slices.ContainsFunc(s.steps, func(x sketched) bool { return x.why != nil }) {
		return ErrEmptyDraft
	}
	var cities []string
	for i, x := range s.steps {
		if x.why != nil {
			return fails(errOfStep(len(s.booked)+i, x.why))
		}
		if x.plan != nil && x.plan.income(g.clock) < seen[i] {
			return fails(errLessNow(len(s.booked) + i))
		}
		if x.plan != nil && x.plan.freight != nil {
			cities = append(cities, x.plan.freight.from)
		} else if x.plan != nil && x.plan.vehicle.ID == sim.Van.ID {
			cities = append(cities, x.plan.to) // see canAffordEmpty
		}
	}
	_, err = g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		return 0, g.bookSteps(ctx, tx, companyID, truckID, version, s, seen, cities)
	})
	if why, ok := errors.AsType[stepFails](err); ok {
		return fails(why)
	} else if errors.Is(err, ErrNewPlan) || errors.Is(err, ErrBusy) || errors.Is(err, ErrHasPlan) {
		return fails(ErrNewPlan)
	} else if err != nil {
		return err
	}
	g.OnTruckChange(truckID)
	g.OnNextChange(companyID, truckID)
	g.wakeWorker()
	return nil
}

// errOfStep counts like the page, see Delay: the steps that are booked already come first.
func errOfStep(step int, why error) error {
	return fmt.Errorf("nothing was booked, because of step %d: %w", step+1, why)
}

func errLessNow(step int) error {
	return fmt.Errorf("nothing was booked, because step %d would be late now", step+1)
}

// stepFails is why the booking of a draft has stopped in the middle, for the player.
type stepFails struct{ error }

func (e stepFails) Unwrap() error { return e.error }

func (g *Game) bookSteps(ctx context.Context, tx pgx.Tx, companyID, truckID int64, version int, s sketch, seen []sim.Money, cities []string) error {
	w, err := locate(ctx, tx, companyID, truckID)
	if err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE draft SET steps = '[]', version = version + 1, changed_at = $3 WHERE truck_id = $1 AND version = $2`, truckID, version, g.now())
	if err != nil {
		return err
	} else if tag.RowsAffected() == 0 {
		return ErrOtherDraft
	}
	// The loads can be in several markets. So all that a step needs before its own market comes
	// first, see lockKind.
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return err
	}
	if err := lockTank(ctx, tx, &w); err != nil {
		return err
	}
	slices.Sort(cities)
	for _, city := range slices.Compact(cities) {
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
	}
	var rest time.Time
	for i, x := range s.steps {
		if x.Kind == StepRest {
			rest = time.UnixMilli(x.Until)
			continue
		}
		rest = time.Time{}
		if err := g.bookStep(ctx, tx, companyID, truckID, x, seen[i]); err != nil {
			if isAboutStep(err) || errors.Is(err, ErrFreightGone) || errors.Is(err, ErrNoMoney) || errors.Is(err, ErrNextBooked) || errors.Is(err, ErrManySteps) {
				err = stepFails{errOfStep(len(s.booked)+i, err)}
			} else if errors.Is(err, errLess) {
				err = stepFails{errLessNow(len(s.booked) + i)}
			}
			return err
		}
	}
	if rest.IsZero() {
		return nil
	}
	// At the end, a rest means that the truck stands still, so nobody else may send it away.
	_, err = tx.Exec(ctx, `UPDATE truck SET hands_off_until = greatest(hands_off_until, $2) WHERE id = $1 AND is_planned`, truckID, rest)
	return err
}

var errLess = errors.New("a load of a draft brings less than before")

func (g *Game) bookStep(ctx context.Context, tx pgx.Tx, companyID, truckID int64, x sketched, seen sim.Money) error {
	p, err := g.complete(ctx, tx, companyID, x.order, x.outline)
	if err != nil {
		return err
	}
	if p.income(g.clock) < seen {
		return errLess
	}
	if p.freight == nil {
		err = g.canAffordEmpty(ctx, tx, companyID, p)
	} else if err = g.take(ctx, tx, companyID, p); err == nil {
		err = g.canAffordLoss(ctx, tx, companyID, p)
	}
	if err != nil {
		return err
	}
	return g.promise(ctx, tx, companyID, truckID, p, nil)
}

// SetRest changes until when the driver rests before a step that is booked, or takes the rest
// away with nil. That is free. A truck that waits for this step may leave at once.
func (g *Game) SetRest(ctx context.Context, companyID, truckID int64, step string, until *int64, key string) error {
	var at *time.Time
	if until != nil {
		if at = new(time.UnixMilli(*until)); at.After(g.now().Add(latestRest)) {
			return errLater
		}
	}
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "rest", "vehicle": truckID, "step": step, "until": until}, func(tx pgx.Tx) (int64, error) {
		w, err := g.beforeNext(ctx, tx, companyID, truckID)
		if err != nil {
			return 0, err
		}
		steps, err := waiting(ctx, tx, truckID)
		if err != nil {
			return 0, err
		}
		i := slices.IndexFunc(steps, func(l booked) bool { return l.Step == step })
		if i < 0 || !g.follow(w, steps)[i].departs.After(g.now()) {
			return 0, ErrNoNext
		}
		leaves := i == 0 && w.waits
		if now := g.now(); leaves && (at == nil || at.Before(now)) {
			at = &now // and not when it was booked
		}
		if _, err := tx.Exec(ctx, `UPDATE booking SET not_before = $2 WHERE idempotency_key = $1::uuid`, step, at); err != nil {
			return 0, err
		}
		if !leaves {
			return 0, nil
		}
		if at.After(g.now()) {
			return 0, schedule(ctx, tx, *at, nextStep, nextStepPayload{truckID})
		}
		_, err = g.goOnAfterRest(ctx, tx, truckID)
		return 0, err
	})
	if err == nil {
		g.OnTruckChange(truckID)
		g.wakeWorker()
	}
	return err
}
