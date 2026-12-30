package game

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What other companies see of a trip. Where the police stands is a secret, see checks.go,
// so they may not see that a truck was weighed, nor that it goes around a check. They must
// not even notice when that happens. So there are three rules:
//
//   - Until the truck stands still there, they see the trip as before, which is its cover.
//     Only then does it seem to stand at that place for some minutes longer.
//   - What they have seen as over stays as it was, also if the truck has never done it.
//   - They get a message whenever something changes in what they see, and never when
//     something changes only in secret.

const othersSee = "others_see" // something changes only in what others see of a trip

type othersSeePayload struct {
	TripID int64 `json:"tripId"`
	At     int64 `json:"at"`
}

// cover is a trip as others saw it when something else began that they may not know, or
// not from the beginning. It counts until some moment, and stays their past after that.
type cover struct {
	Until    int64         `json:"until"`
	Segments []SegmentView `json:"segments"`
	Detours  []DetourView  `json:"detours"`
}

// track is a trip as the server knows it, with everything that others may not.
type track struct {
	stages  []SegmentView
	detours []storedDetour
	cover   *cover // nil for most
}

// storedDetour is one as the database gives it.
type storedDetour struct {
	DetourView
	Skips *skipped `json:"skips"` // null if everybody may see it
}

// hasSecrets reports whether others see something else than the owner.
func (x track) hasSecrets() bool {
	return x.cover != nil || slices.ContainsFunc(x.stages, func(s SegmentView) bool { return s.Kind == string(sim.Check) }) ||
		slices.ContainsFunc(x.detours, func(d storedDetour) bool { return d.Skips != nil })
}

// seenAt is what others see at some moment.
func (x track) seenAt(now int64) cover {
	c := x.cover
	switch {
	case c == nil:
		return x.withoutSecrets(false)
	case c.Until > now:
		return *c
	}
	return x.afterCover()
}

// afterCover is what others see from the end of the cover on: until then what they saw,
// and after that what is true.
func (x track) afterCover() cover {
	c, hasFilled := x.cover, false
	seen := cover{Until: c.Until, Detours: []DetourView{}}
	for _, s := range c.Segments {
		if s.StartsAt >= c.Until {
			break
		}
		if s.EndsAt > c.Until {
			s, _ = s.split(c.Until)
		}
		hasFilled = hasFilled || s.Kind == string(sim.Refuel)
		seen.add(s, c.Detours, false)
	}
	// Nobody fills up twice on a trip. If they have seen it somewhere, but the truck has
	// not been there, or only later, the real stop is as secret as a check.
	real := x.withoutSecrets(false)
	if hasFilled && slices.ContainsFunc(real.Segments, func(s SegmentView) bool { return s.Kind == string(sim.Refuel) && s.StartsAt >= c.Until }) {
		real = x.withoutSecrets(true)
	}
	for _, s := range real.Segments {
		if s.EndsAt <= c.Until {
			continue
		}
		isCut := s.StartsAt < c.Until
		if isCut {
			_, s = s.split(c.Until)
		}
		seen.add(s, real.Detours, isCut)
	}
	return seen
}

// add puts one more stage at the end, which has its other road in another list. It
// belongs to the last one if the vehicle goes on with the same thing at the same point. If it
// stands there, that is only so for a stage that was cut in two.
func (c *cover) add(s SegmentView, detours []DetourView, isCut bool) {
	if s.Detour != nil && *s.Detour < len(detours) {
		d := detours[*s.Detour]
		i := slices.IndexFunc(c.Detours, func(x DetourView) bool { return x.RouteID == d.RouteID })
		if i < 0 {
			i, c.Detours = len(c.Detours), append(c.Detours, d)
		}
		s.Detour = &i
	}
	const rounding = 10 // of the game, because the stages count real milliseconds
	if n := len(c.Segments); n > 0 {
		last := &c.Segments[n-1]
		isSameRoad := (last.Detour == nil) == (s.Detour == nil) && (s.Detour == nil || *last.Detour == *s.Detour)
		isSameStop := (last.Stop == nil) == (s.Stop == nil) && (s.Stop == nil || last.Stop.ID == s.Stop.ID)
		goesOn := isCut || s.Kind == string(sim.Drive)
		if gap := s.DriveFrom - last.DriveTo; goesOn && last.Kind == s.Kind && last.Leg == s.Leg && isSameRoad && isSameStop && gap <= rounding && gap >= -rounding {
			last.EndsAt, last.DriveTo = s.EndsAt, s.DriveTo
			return
		}
	}
	c.Segments = append(c.Segments, s)
}

// extra is how many metres the other roads are longer that others see.
func (c cover) extra() (sum int64) {
	for _, d := range c.Detours {
		sum += d.Meters
	}
	return sum
}

// split cuts a stage in two at a moment in the middle of it.
func (s SegmentView) split(at int64) (before, after SegmentView) {
	way := s.DriveFrom + int64(math.Round(float64(s.DriveTo-s.DriveFrom)*float64(at-s.StartsAt)/float64(max(s.EndsAt-s.StartsAt, 1))))
	before, after = s, s
	before.EndsAt, before.DriveTo = at, way
	after.StartsAt, after.DriveFrom = at, way
	return before, after
}

// moments are when something changes in what others see.
func (x track) moments() (list []int64) {
	seen := x.seenAt(math.MaxInt64)
	if x.cover != nil {
		list = append(list, x.cover.Until) // and the stages until then are those of the cover
	}
	for _, s := range seen.Segments {
		list = append(list, s.StartsAt, s.EndsAt)
	}
	return list
}

// isMoment reports whether that is one of them. Both can be rounded.
func isMoment(list []int64, at int64) bool {
	return slices.ContainsFunc(list, func(m int64) bool { return m-at <= 1 && at-m <= 1 })
}

// nextSecretMoment is when something changes only in what others see, after some time.
func (x track) nextSecretMoment(after int64) (next int64, ok bool) {
	var real []int64
	for _, s := range x.stages {
		real = append(real, s.StartsAt, s.EndsAt)
	}
	for _, m := range x.moments() {
		if m > after && (!ok || m < next) && !isMoment(real, m) {
			next, ok = m, true
		}
	}
	return next, ok
}

// coverUntilItStands lets others go on seeing a trip as before until the vehicle stands
// still somewhere. If it stands now for another reason, that is the next time.
func (x track) coverUntilItStands(now time.Time) *cover {
	c := x.seenAt(now.UnixMilli())
	for _, s := range c.Segments {
		c.Until = s.EndsAt
		if s.StartsAt > now.UnixMilli() && s.Kind != string(sim.Drive) && s.Kind != string(sim.Refuel) {
			c.Until = s.StartsAt
			break
		}
	}
	return &c
}

// coverUntil keeps what others have seen until now, because something happens now that
// they may see. It is nil for a trip without secrets, whose past never changes anyway. If
// they see it fill up now, that goes on to the end, because it always takes the same time.
func (x track) coverUntil(now time.Time) *cover {
	if !x.hasSecrets() {
		return nil
	}
	c := x.seenAt(now.UnixMilli())
	c.Until = now.UnixMilli()
	for _, s := range c.Segments {
		if s.Kind == string(sim.Refuel) && s.StartsAt < c.Until && s.EndsAt > c.Until {
			c.Until = s.EndsAt
		}
	}
	return &c
}

// hide stores the cover of a trip that something secret has changed.
func (g *Game) hide(ctx context.Context, tx pgx.Tx, tripID int64, c *cover, now time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE trip SET cover = $2 WHERE id = $1`, tripID, c); err != nil {
		return err
	}
	return g.tellOthersLater(ctx, tx, tripID, now.UnixMilli())
}

// trackOf reads a trip on the road.
func trackOf(ctx context.Context, q querier, tripID int64) (x track, truckID, companyID int64, err error) {
	var stages []storedStage
	err = q.QueryRow(ctx, `SELECT t.truck_id, k.company_id, t.cover, `+tripSegments+`, `+tripDetours+` FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.id = $1 AND t.state = 'active'`, tripID).
		Scan(&truckID, &companyID, &x.cover, &stages, &x.detours)
	if errors.Is(err, pgx.ErrNoRows) {
		return x, 0, 0, errNotRunning
	}
	x.stages = viewsOf(stages)
	return x, truckID, companyID, err
}

// tellOthersLater makes an event for the next moment at which something changes only in
// what others see of a trip.
func (g *Game) tellOthersLater(ctx context.Context, tx pgx.Tx, tripID, after int64) error {
	x, _, _, err := trackOf(ctx, tx, tripID)
	if err != nil {
		return err
	}
	at, ok := x.nextSecretMoment(after)
	if !ok {
		return nil
	}
	payload, err := json.Marshal(othersSeePayload{tripID, at})
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1::timestamptz, $2::text, $3::jsonb
		WHERE NOT EXISTS (SELECT FROM game_event WHERE kind = $2 AND done_at IS NULL AND payload = $3)`, time.UnixMilli(at), othersSee, json.RawMessage(payload))
	return err
}

// tellOthers returns the truck of a trip if others see something new now. The plan can
// have changed since then.
func (g *Game) tellOthers(ctx context.Context, tx pgx.Tx, e othersSeePayload) (changed int64, err error) {
	x, truckID, _, err := trackOf(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	if isMoment(x.moments(), e.At) {
		changed = truckID
	}
	if err := g.tellOthersLater(ctx, tx, e.TripID, e.At); err != nil && !errors.Is(err, errNotRunning) {
		return changed, err // it can arrive just now
	}
	return changed, nil
}

// movesInSecret looks at a trip that has just come to its next stage. If others see
// nothing new at that moment, it returns the company.
func (g *Game) movesInSecret(ctx context.Context, tx pgx.Tx, p segmentEndPayload) (companyID int64, err error) {
	x, _, companyID, err := trackOf(ctx, tx, p.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil // it has arrived, and everybody sees that
	} else if err != nil || !x.hasSecrets() || p.Seq+1 >= len(x.stages) || isMoment(x.moments(), x.stages[p.Seq+1].StartsAt) {
		return 0, err
	}
	return companyID, nil
}

// withoutSecrets hides all that is secret about the stages of a trip, and the roads that
// it takes because of that. A stop for fuel can be a secret, too.
func (x track) withoutSecrets(hidesFuel bool) cover {
	c := cover{Detours: []DetourView{}}
	index := make([]int, len(x.detours))
	for i, d := range x.detours {
		if d.Skips == nil {
			index[i] = len(c.Detours)
			c.Detours = append(c.Detours, d.DetourView)
		}
	}
	list := make([]SegmentView, 0, len(x.stages)+1)
	for _, s := range x.stages {
		if hidesFuel && s.Kind == string(sim.Refuel) {
			s.Kind = string(sim.Check)
		}
		if s.Detour == nil || *s.Detour >= len(x.detours) {
			list = append(list, s)
			continue
		}
		d := x.detours[*s.Detour]
		if d.Skips == nil {
			s.Detour = &index[*s.Detour]
			list = append(list, s)
			continue
		}
		// It seems to be on the road of the leg, as fast as everybody. What the other road
		// takes longer is like a check at the end.
		length := d.Skips.ToMs - d.Skips.FromMs
		from, to, end := min(s.DriveFrom, length), min(s.DriveTo, length), s.EndsAt
		if s.DriveTo > s.DriveFrom {
			end = s.StartsAt + int64(math.Round(float64(s.EndsAt-s.StartsAt)*float64(to-from)/float64(s.DriveTo-s.DriveFrom)))
		}
		at := s
		at.Detour, at.DriveFrom, at.DriveTo, at.EndsAt = nil, d.Skips.FromMs+from, d.Skips.FromMs+to, end
		if at.EndsAt > at.StartsAt {
			list = append(list, at)
		}
		if end < s.EndsAt {
			at.Kind, at.StartsAt, at.EndsAt, at.DriveFrom = string(sim.Check), end, s.EndsAt, at.DriveTo
			list = append(list, at)
		}
	}
	c.Segments = asOthersSee(list)
	return c
}

// asOthersSee hides where the police stands from everybody but the owner of a truck.
// A truck that waits for another one seems to take a break at the rest area. If it was
// only weighed, it seems to drive on, and to stand a few minutes longer at its next
// stop. It changes the list.
func asOthersSee(stages []SegmentView) []SegmentView {
	is := func(i int, kind sim.SegmentKind) bool { return i < len(stages) && stages[i].Kind == string(kind) }
	list := make([]SegmentView, 0, len(stages))
	for i := 0; i < len(stages); i++ {
		s, last := stages[i], len(list)-1
		if !is(i, sim.Check) {
			if last >= 0 && is(i, sim.Drive) && list[last].Kind == s.Kind && list[last].Leg == s.Leg && list[last].Detour == nil && s.Detour == nil && list[last].DriveTo == s.DriveFrom {
				list[last].EndsAt, list[last].DriveTo = s.EndsAt, s.DriveTo // nothing was between them
			} else {
				list = append(list, s)
			}
			continue
		}
		isHelped := is(i+1, sim.UnloadRest)
		if isHelped {
			i++
		}
		switch {
		case isHelped && last >= 0 && list[last].Kind != string(sim.Drive) && list[last].Kind != string(sim.Refuel):
			list[last].EndsAt = stages[i].EndsAt // it stands there already
		case isHelped || last < 0: // nobody is weighed before the departure, but a mistake here would stop the map of all players
			list = append(list, SegmentView{Kind: string(sim.Break), Leg: s.Leg, StartsAt: s.StartsAt, EndsAt: stages[i].EndsAt, DriveFrom: s.DriveFrom, DriveTo: s.DriveTo, Stop: s.Stop})
		case i+1 < len(stages):
			if longer := s.EndsAt - s.StartsAt; !earlier(stages[i+1:], longer) {
				// An empty truck does not unload, so it seems to stand at the end for a while.
				end := stages[len(stages)-1]
				stages = append(stages, SegmentView{Kind: string(sim.Break), Leg: end.Leg, StartsAt: end.EndsAt, EndsAt: end.EndsAt + longer, DriveFrom: end.DriveTo, DriveTo: end.DriveTo})
			}
		default:
			list[last].EndsAt = s.EndsAt
		}
	}
	return list
}

// earlier lets all stages seem to be so much earlier until the vehicle stands still. It
// seems to stand there for longer. Filling up always takes the same time, so that cannot
// take longer, either. It returns false if the vehicle never stands still.
func earlier(stages []SegmentView, by int64) bool {
	for i := range stages {
		s := &stages[i]
		s.StartsAt -= by
		if s.Kind != string(sim.Drive) && s.Kind != string(sim.Refuel) {
			return true
		}
		s.EndsAt -= by
	}
	return false
}
