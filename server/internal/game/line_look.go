package game

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math/rand/v2"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The name, the sign and the look of a train, a plane or a boat, and its diary. Only its own company sees
// them so far. As soon as others do, admins need the same reset as for trucks.

var (
	ErrSignTaken = errors.New("another one has this sign already, choose another text")
	ErrBadSign   = errors.New("this text is not allowed, choose another one")
)

// LookView is what one can change on the carriers of a line.
type LookView struct {
	Usual  sim.CarrierLook `json:"usual"`
	Paint  sim.Money       `json:"paint"`
	Sign   *SignView       `json:"sign"` // null if nobody can choose it
	Extras []sim.LookExtra `json:"extras"`
}

type SignView struct {
	Price   sim.Money `json:"price"`
	Letters int       `json:"letters"`
	Of      string    `json:"of"` // letters or digits
}

func lookView(k sim.LineKind) LookView {
	v := LookView{Usual: k.Look.Usual, Paint: k.Look.Paint, Extras: k.Look.Extras}
	if n := k.Look.Letters; n > 0 {
		v.Sign = &SignView{PlatePrice, n, "letters"}
	} else if n := k.Look.Digits; n > 0 {
		v.Sign = &SignView{PlatePrice, n, "digits"}
	}
	return v
}

// usualSigns are those of of a carrier, one after the other, until nobody has it yet.
func (g *Game) usualSigns(l line, id int64, home string) func() string {
	try := 0
	return func() string {
		for {
			h := hmac.New(sha256.New, g.fuelSecret)
			h.Write([]byte("carrier " + strconv.FormatInt(id, 10) + " " + strconv.Itoa(try)))
			sum := h.Sum(nil)
			try++
			sign := l.kind.Sign(rand.New(rand.NewPCG(binary.BigEndian.Uint64(sum), binary.BigEndian.Uint64(sum[8:]))), g.countryOf(g.atlas.cityOf(home)))
			if isGoodSign(sign) {
				return sign
			}
		}
	}
}

// isGoodSign refuses what is not on a number plate either.
func isGoodSign(sign string) bool {
	_, text, _ := strings.Cut(strings.ReplaceAll(sign, " ", "-"), "-")
	if text == "" { // it has neither a country nor a class
		text = sign
	}
	return !containsAny(text, refusedPairs) && !containsAny(text, refusedNumbers) && !containsAny(likeLetters.Replace(text), refusedWords) && !slices.Contains(refusedSigns, text)
}

// refusedSigns are three letters that nobody wants to read, or that are a call for help.
var refusedSigns = []string{"SOS", "PAN", "ASS", "FUK", "FUC", "FCK", "GAY", "NIG", "PIC", "KUR", "JEB", "WTF", "DIE", "TOD", "RIP"}

// giveSign gives a carrier its usual sign.
func (g *Game) giveSign(ctx context.Context, tx pgx.Tx, l line, id int64, home string) error {
	for next := g.usualSigns(l, id, home); ; {
		sign := next()
		isTaken, err := g.isSignTaken(ctx, tx, sign, id)
		if err != nil {
			return err
		}
		if !isTaken {
			_, err := tx.Exec(ctx, `UPDATE carrier SET sign = $2, is_own_sign = false WHERE id = $1`, id, sign)
			return err
		}
	}
}

// lockSigns is for everybody who gives a sign, so that two do not take the same one at a moment. It comes
// after that of the lines of a company, and nobody asks for another one of those while having it.
func lockSigns(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int32(signsLock), int32(0))
	return err
}

// completeCarriers gives the carriers from an earlier version what they do not have yet.
func (g *Game) completeCarriers(ctx context.Context, tx pgx.Tx) error {
	if err := lockSigns(ctx, tx); err != nil {
		return err
	}
	type unsigned struct {
		ID                int64
		Line, Model, Home string
	}
	rows, err := tx.Query(ctx, `SELECT id, line, model, home FROM carrier WHERE sign IS NULL ORDER BY id`)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[unsigned])
	if err != nil {
		return err
	}
	for _, c := range list {
		if l, err := g.lineFor(c.Line, c.Model); err == nil {
			if err := g.giveSign(ctx, tx, l, c.ID, c.Home); err != nil {
				return err
			}
		}
	}
	rows, err = tx.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.state = 'done' AND t.meters IS NULL`)
	if err != nil {
		return err
	}
	trips, err := pgx.CollectRows(rows, scanCarrierTrip)
	if err != nil {
		return err
	}
	for _, t := range trips {
		if l, err := g.lineOn(t); err == nil {
			if err := g.noteCarrierTrip(ctx, tx, l, t, `trip_id = $1`); err != nil {
				return err
			}
		}
	}
	return g.startMachines(ctx, tx)
}

// noteCarrierTrip stores how far a trip really was, and with what. The loads are those with a condition.
func (g *Game) noteCarrierTrip(ctx context.Context, tx pgx.Tx, l line, t carrierTrip, loads string) error {
	meters, moved := g.timeTable(l, t).moved()
	_, err := tx.Exec(ctx, `UPDATE carrier_trip SET meters = $2, moved_ms = $3, loads = x.n, freight = x.tonnes
		FROM (SELECT count(*) AS n, coalesce(sum(o.tonnes), 0) AS tonnes FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.`+loads+`) x WHERE id = $1`, t.id, meters, moved.Milliseconds())
	return err
}

// moved is how far and how long a carrier goes on a trip, without any stay.
func (x lineTime) moved() (meters int64, takes time.Duration) {
	for _, p := range x.parts {
		way := max(p.ToMeters-p.FromMeters, p.FromMeters-p.ToMeters)
		if p.Off != nil {
			way = int64(straight(p.Off.From, p.Off.To))
		}
		if way > 0 {
			meters, takes = meters+way, takes+ms(p.EndsAt-p.StartsAt)
		}
	}
	return meters, takes
}

var lookColour = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func cleanCarrierLook(r sim.LookRules, in sim.CarrierLook) (sim.CarrierLook, error) {
	if !lookColour.MatchString(in.Main) || !lookColour.MatchString(in.Second) {
		return in, Invalid("a colour is written like #5fa23f")
	}
	if !slices.Contains(sim.CarrierSchemes, in.Scheme) {
		return in, Invalid("choose a pattern from the list")
	}
	extras := []string{}
	for _, x := range r.Extras { // in this order, and each only once
		if slices.Contains(in.Extras, x.ID) {
			extras = append(extras, x.ID)
		}
	}
	if len(extras) != len(in.Extras) {
		return in, Invalid("choose each extra only once, and only from the list")
	}
	in.Extras = extras
	return in, nil
}

// carrierLook is the look of a carrier, also if nobody has ever changed it.
func carrierLook(r sim.LookRules, stored *sim.CarrierLook) sim.CarrierLook {
	if stored == nil {
		return r.Usual
	}
	stored.Extras = listed(stored.Extras)
	return *stored
}

// SetCarrierLook changes the name and the look of a carrier, wherever it is. Without a name, it is called
// by its number again.
func (g *Game) SetCarrierLook(ctx context.Context, companyID, carrierID int64, name *string, look sim.CarrierLook, price sim.Money, key string) error {
	if name != nil {
		clean, err := vehicleName(*name)
		if err != nil {
			return err
		}
		name = &clean
	}
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "look of carrier", "carrier": carrierID, "name": name, "look": look, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		after, err := cleanCarrierLook(l.kind.Look, look)
		if err != nil {
			return 0, err
		}
		sum := l.kind.Look.Price(carrierLook(l.kind.Look, c.Look), after)
		if sum != price {
			return 0, ErrOtherPrice
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier SET name = $2, look = $3 WHERE id = $1`, c.ID, name, after); err != nil || sum == 0 {
			return 0, err
		}
		return 0, g.spendOn(ctx, tx, companyID, "decoration", about{carrier: &c.ID}, entry{"decoration", -sum})
	})
	return err
}

// SetCarrierSign gives a carrier a sign with an own text. Without one, it gets a usual one again, for free.
func (g *Game) SetCarrierSign(ctx context.Context, companyID, carrierID int64, text string, price sim.Money, key string) error {
	text = strings.ToUpper(strings.TrimSpace(text))
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "sign of carrier", "carrier": carrierID, "text": text, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		if err := lockSigns(ctx, tx); err != nil {
			return 0, err
		}
		r := l.kind.Look
		if text == "" {
			if price != 0 {
				return 0, ErrOtherPrice
			}
			if !c.IsOwnSign {
				return 0, nil
			}
			return 0, g.giveSign(ctx, tx, l, c.ID, c.Home)
		}
		isRight := func(n int, from, to rune) bool {
			return len(text) == n && !strings.ContainsFunc(text, func(x rune) bool { return x < from || x > to })
		}
		switch {
		case r.Letters+r.Digits == 0:
			return 0, Invalid("nobody can choose the number of a boat, but it can have a name")
		case r.Letters > 0 && !isRight(r.Letters, 'A', 'Z'):
			return 0, Invalid(fmt.Sprintf("choose %d letters from A to Z", r.Letters))
		case r.Digits > 0 && !isRight(r.Digits, '0', '9'):
			return 0, Invalid(fmt.Sprintf("choose %d digits", r.Digits))
		}
		sign := l.kind.OwnSign(text, g.countryOf(g.atlas.cityOf(c.Home)))
		if c.Sign != nil && sign == *c.Sign {
			return 0, nil // it is there already, and nobody pays twice
		}
		if price != PlatePrice {
			return 0, ErrOtherPrice
		}
		if !isGoodSign(sign) {
			return 0, ErrBadSign
		}
		if isTaken, err := g.isSignTaken(ctx, tx, sign, c.ID); err != nil {
			return 0, err
		} else if isTaken {
			return 0, ErrSignTaken
		}
		_, err = tx.Exec(ctx, `UPDATE carrier SET sign = $2, is_own_sign = true WHERE id = $1`, c.ID, sign)
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "carrier_sign" {
			return 0, ErrSignTaken
		} else if err != nil {
			return 0, err
		}
		return 0, g.spendOn(ctx, tx, companyID, "plate", about{carrier: &c.ID, what: sign}, entry{"decoration", -price})
	})
	return err
}

// CarrierLife is the diary of a carrier. All of it comes from the trips that are stored anyway.
type CarrierLife struct {
	Since     int64       `json:"since"`
	BoughtFor sim.Money   `json:"boughtFor"`
	Before    *LifeBefore `json:"before"` // null for one that nobody else had
	Trips     int         `json:"trips"`
	Meters    int64       `json:"meters"`
	MovedMs   int64       `json:"movedMs"` // game time
	Loads     int         `json:"loads"`
	Tonnes    float64     `json:"tonnes"`
	Earned    sim.Money   `json:"earned"`   // its share of the orders that are paid
	Expected  sim.Money   `json:"expected"` // the same of those that are not
	Spent     sim.Money   `json:"spent"`    // on it, without its own price and without trucks

	First     *CarrierLifeTrip   `json:"first"`
	Heaviest  *CarrierLifeTrip   `json:"heaviest"`
	Latest    []CarrierLifeTrip  `json:"latest"` // the newest first
	BestMonth *Month             `json:"bestMonth"`
	Diary     []CarrierDiaryNote `json:"diary"` // the oldest first
}

type CarrierLifeTrip struct {
	ID        int64     `json:"id"`
	From      string    `json:"from"` // stops
	To        string    `json:"to"`
	EndsAt    string    `json:"endsAt"`
	DepartsAt int64     `json:"departsAt"`
	ArrivedAt int64     `json:"arrivedAt"`
	Meters    int64     `json:"meters"`
	Loads     int       `json:"loads"`
	Tonnes    float64   `json:"tonnes"`
	Earned    sim.Money `json:"earned"`
	Cost      sim.Money `json:"cost"`
	Emergency *string   `json:"emergency"` // also a fog or a shallow place, null for a quiet trip
	Choice    *string   `json:"choice"`
	DelayMs   int64     `json:"delayMs"` // longer than planned, real time

	asked    *time.Time
	moved    time.Duration
	expected sim.Money
}

// CarrierDiaryNote is something worth remembering. N is a number of trips or kilometres, or the ms of a
// delay.
type CarrierDiaryNote struct {
	Kind string  `json:"kind"` // bought, firstTrip, trips, km, firstEmergency or longestDelay
	At   int64   `json:"at"`
	N    int64   `json:"n"`
	What *string `json:"what"` // the kind of the emergency
}

const (
	carrierTripsShown = 10
	diaryKm           = 10_000
	diaryDelay        = 30 * time.Minute // of the game. Less is not worth a note.
)

var diaryTrips = []int{10, 50, 100, 500, 1_000, 5_000}

// CarrierLife returns the diary of a carrier.
func (g *Game) CarrierLife(ctx context.Context, companyID, carrierID int64) (v CarrierLife, err error) {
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
		if err := tx.QueryRow(ctx, `SELECT c.price, (SELECT coalesce(-sum(e.amount), 0)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = c.id AND m.kind <> 'carrier')
			FROM carrier c WHERE c.id = $1`, c.ID).Scan(&v.BoughtFor, &v.Spent); err != nil {
			return err
		}
		if c.BeforeMeters > 0 {
			v.Before = &LifeBefore{c.BeforeMeters, c.BeforeYears}
		}
		rows, err := tx.Query(ctx, `SELECT t.id, t.from_stop, t.to_stop, coalesce(t.ends_at, t.to_stop), t.departs_at, t.arrives_at, coalesce(t.meters, 0), coalesce(t.moved_ms, 0), coalesce(t.loads, 0), coalesce(t.freight, 0), x.earned, x.expected,
				t.cost + (SELECT coalesce(-sum(e.amount), 0)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = t.carrier_id AND m.kind = 'line_emergency' AND m.at BETWEEN t.departs_at AND t.arrives_at),
				CASE WHEN t.asked_at IS NOT NULL THEN coalesce(t.trouble, $2) ELSE t.hold_kind END, t.choice, coalesce(t.asked_at, t.near_at), extract(epoch FROM t.arrives_at - t.departs_at)::float8 * 1000 - t.drive_ms - t.unload_ms
			FROM carrier_trip t CROSS JOIN LATERAL (SELECT coalesce(round(sum(o.paid::numeric / o.loads)), 0)::bigint AS earned, coalesce(round(sum(o.pay::numeric / o.loads) FILTER (WHERE o.state = 'taken')), 0)::bigint AS expected
				FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.trip_id = t.id) x
			WHERE t.carrier_id = $1 AND t.state = 'done' ORDER BY t.arrives_at, t.id`, c.ID, l.kind.Emergency.Kind)
		if err != nil {
			return err
		}
		trips, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (x CarrierLifeTrip, err error) {
			var departs, arrives time.Time
			var moved int64
			var late float64
			err = row.Scan(&x.ID, &x.From, &x.To, &x.EndsAt, &departs, &arrives, &x.Meters, &moved, &x.Loads, &x.Tonnes, &x.Earned, &x.expected, &x.Cost, &x.Emergency, &x.Choice, &x.asked, &late)
			x.DepartsAt, x.ArrivedAt, x.moved, x.DelayMs = departs.UnixMilli(), arrives.UnixMilli(), ms(moved), max(0, int64(late+0.5))
			return x, err
		})
		if err != nil {
			return err
		}
		g.writeDiary(&v, c, trips)
		return nil
	})
	return v, err
}

func (g *Game) writeDiary(v *CarrierLife, c carrier, trips []CarrierLifeTrip) {
	v.Since, v.Trips, v.Latest = c.Bought.UnixMilli(), len(trips), []CarrierLifeTrip{}
	v.Diary = []CarrierDiaryNote{{Kind: "bought", At: v.Since}}
	note := func(kind string, at, n int64, what *string) {
		v.Diary = append(v.Diary, CarrierDiaryNote{kind, at, n, what})
	}
	months := map[int]*Month{}
	var longest *CarrierLifeTrip
	var moved time.Duration
	hadOne := false
	for i := range trips {
		x := &trips[i]
		if i == 0 {
			v.First = x
			note("firstTrip", x.ArrivedAt, 1, nil)
		}
		if slices.Contains(diaryTrips, i+1) {
			note("trips", x.ArrivedAt, int64(i+1), nil)
		}
		before := v.Meters
		v.Meters, v.Loads, v.Tonnes, moved = v.Meters+x.Meters, v.Loads+x.Loads, v.Tonnes+x.Tonnes, moved+x.moved
		v.Earned, v.Expected = v.Earned+x.Earned, v.Expected+x.expected
		for km := before/1000/diaryKm + 1; km <= v.Meters/1000/diaryKm; km++ {
			note("km", x.ArrivedAt, km*diaryKm, nil)
		}
		if x.Emergency != nil && !hadOne {
			hadOne = true
			note("firstEmergency", x.asked.UnixMilli(), 1, x.Emergency)
		}
		if v.Heaviest == nil || x.Tonnes > v.Heaviest.Tonnes {
			v.Heaviest = x
		}
		if longest == nil || x.DelayMs > longest.DelayMs {
			longest = x
		}
		day := g.clock.Day(time.UnixMilli(x.ArrivedAt)) / sim.DaysInSeason * sim.DaysInSeason
		if months[day] == nil {
			months[day] = &Month{Day: day}
		}
		months[day].Trips++
		months[day].Profit += x.Earned - x.Cost
	}
	if longest != nil && ms(longest.DelayMs) >= g.clock.Real(diaryDelay) {
		note("longestDelay", longest.ArrivedAt, longest.DelayMs, longest.Emergency)
	}
	slices.SortStableFunc(v.Diary, func(a, b CarrierDiaryNote) int { return int(max(-1, min(a.At-b.At, 1))) })
	for _, m := range months {
		if b := v.BestMonth; b == nil || m.Profit > b.Profit || m.Profit == b.Profit && m.Day < b.Day {
			v.BestMonth = m
		}
	}
	v.MovedMs = int64(float64(moved.Milliseconds()) * g.clock.Speed)
	for i := len(trips) - 1; i >= 0 && len(v.Latest) < carrierTripsShown; i-- {
		v.Latest = append(v.Latest, trips[i])
	}
}
