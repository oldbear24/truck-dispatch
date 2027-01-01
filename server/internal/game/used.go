package game

import (
	"context"
	"errors"
	"math/rand/v2"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Used trucks and vans, see the package sim. All companies read the same ads, and who is
// quicker gets the vehicle. What nobody says stays in the column "secret". No query for a
// player reads it, unless he has paid for the check, and then only the findings of it leave
// this file. The answers of a seller follow from what was decided before anybody came.

var (
	ErrAdGone   = errors.New("this one is gone: somebody was quicker, or the ad has ended")
	ErrTalkOver = errors.New("the talk about the price is over")
	errOffer    = Invalid("offer a whole amount in euros")
)

const (
	nextAd = "next_ad"

	plateOfAd PlateOf = "used_ad"

	// adsKept is how long an ad stays in the database that nobody has answered.
	adsKept = 7 * 24 * time.Hour
	// fewAds is when several come at once, as after a long pause of the server.
	fewAds  = sim.AdsAtATime - 1
	manyAds = sim.AdsAtATime + 3
)

// Ad is one as a company sees it.
type Ad struct {
	ID       int64          `json:"id"`
	Seller   SellerView     `json:"seller"`
	Headline string         `json:"headline"`
	Text     string         `json:"text"`
	Type     string         `json:"type"`
	Model    string         `json:"model"`
	Look     catalogue.Look `json:"look"`
	Plate    *Plate         `json:"plate"`
	Dirt     float64        `json:"dirt"` // what one sees from outside, from 0 to 1
	Body     int            `json:"body"` // and in percent
	Meters   int64          `json:"meters"`
	Years    int            `json:"years"` // of the game
	City     string         `json:"city"`
	Price    sim.Money      `json:"price"`    // that stands in the ad
	NewPrice *sim.Money     `json:"newPrice"` // of the same model at the dealer

	// DealerPays is what the dealer gives for it right after the purchase if nothing is wrong
	// with it. It follows only from the price, so it tells nothing about the vehicle.
	DealerPays sim.Money `json:"dealerPays"`

	Until int64   `json:"until"`
	Check AdCheck `json:"check"`
	Talk  *Talk   `json:"talk"` // null before it has begun
}

type SellerView struct {
	Name string `json:"name"`
	Age  *int   `json:"age"` // null for more than one person
	Face int    `json:"face"`
}

type AdCheck struct {
	Price    sim.Money `json:"price"`
	Findings *Findings `json:"findings"` // null for who has not paid
}

// Findings are what a mechanic writes down.
type Findings struct {
	Parts   map[string]int `json:"parts"`   // percent
	Words   *string        `json:"words"`   // null if there is a hidden defect
	Repairs []FoundRepair  `json:"repairs"` // to make the worn parts new, in the city of the ad
}

type FoundRepair struct {
	Part    string    `json:"part"`
	Price   sim.Money `json:"price"`
	Minutes int       `json:"minutes"`
	Defect  *string   `json:"defect"` // what the mechanic writes about it, null for a usual repair
}

// Talk is one about the price.
type Talk struct {
	Price      sim.Money `json:"price"` // that the seller wants now
	OffersLeft int       `json:"offersLeft"`
	State      string    `json:"state"` // "open", "agreed" or "over"
	Lines      []Line    `json:"lines"`
}

type Line struct {
	Offer  *sim.Money  `json:"offer"`  // null for the first words of the seller
	Answer *sim.Answer `json:"answer"` // the same
	Words  string      `json:"words"`
}

// madeOffer is one with its answer, as it is stored. The words follow from it.
type madeOffer struct {
	Offer  sim.Money  `json:"offer"`
	Answer sim.Answer `json:"answer"`
	Price  sim.Money  `json:"price"` // that the seller wants after it
}

const (
	talkOpen   = "open"
	talkAgreed = "agreed"
	talkOver   = "over"
)

// defect is a hidden one that belongs to a vehicle now.
type defect struct {
	sim.BigRepair
	Seller string `json:"seller"`
}

// inEuros writes a price as the page does it.
func inEuros(m sim.Money) string {
	digits := strconv.FormatInt(int64(m/sim.Euro), 10)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	return "€" + digits
}

// adColumns are what a company may read about ad a. Of the secret, it is only what the
// mechanic has found, for somebody who has paid. $1 is the company and $2 the time.
var adColumns = `a.id, a.seller, a.model, a.years, a.meters, a.city_id, a.price, a.look, a.dirt, a.body, a.ends_at, ` + plateFor(plateOfAd, "a.id") + `,
	CASE WHEN t.checked_at IS NOT NULL THEN a.secret - 'haggle' END, t.price, coalesce(t.state, 'open'), coalesce(t.offers, '[]'),
	(SELECT ` + basesOf + ` FROM (SELECT $1::bigint AS company_id) k)`

const fromAds = ` FROM used_ad a LEFT JOIN used_talk t ON t.ad_id = a.id AND t.company_id = $1 WHERE a.truck_id IS NULL AND a.ends_at > $2`

func (g *Game) scanAd(row pgx.Row) (v Ad, err error) {
	var seller, state string
	var until time.Time
	var found *sim.Unseen
	var price *sim.Money
	var offers []madeOffer
	var homes bases
	if err := row.Scan(&v.ID, &seller, &v.Model, &v.Years, &v.Meters, &v.City, &v.Price, &v.Look, &v.Dirt, &v.Body, &until, &v.Plate, &found, &price, &state, &offers, &homes); err != nil {
		return v, err
	}
	s, m := story.SellerByID(seller), sim.ModelByID(v.Model)
	v.Seller = SellerView{Name: s.Name, Face: s.Face}
	if s.Age > 0 {
		v.Seller.Age = &s.Age
	}
	v.Type, v.Look, v.Until, v.Headline, v.Text, v.Check.Price = m.Type.ID, v.Look.Whole(), until.UnixMilli(), s.Headline, s.Words(m.Type.ID), sim.CheckPrice
	if m.Price > 0 {
		v.NewPrice = &m.Price
	}
	if found != nil {
		v.Check.Findings = g.findings(*found, s, m, homes.shopsFor(v.City))
	}
	costs := v.Price
	if price != nil {
		costs, v.Talk = *price, talkOf(s, *price, state, offers)
	}
	v.DealerPays = m.ValueUsed(costs, 0, 0)
	return v, nil
}

// soonWorn is the condition from which on the mechanic writes down what a new part costs.
const soonWorn = 60

func (g *Game) findings(u sim.Unseen, s story.Seller, m sim.Model, own shops) *Findings {
	f := &Findings{Parts: map[string]int{}, Repairs: []FoundRepair{}}
	w := &wearing{Defect: madeFrom(u.Defect, s.ID)}
	if u.Defect == nil {
		f.Words = &s.Mechanic
		if slices.ContainsFunc(sim.SellerRules, func(r sim.SellerRule) bool { return r.ID == s.ID && r.Defect != "" }) {
			f.Words = new(story.RepairedBefore)
		}
	}
	for _, p := range m.Parts() {
		c := u.Conditions[p.ID]
		f.Parts[p.ID] = int(c)
		if c >= soonWorn && !w.hasDefect(p.ID) {
			continue
		}
		price, takes := w.jobIn(p, m, *g.rates(), own, false)
		r := FoundRepair{Part: p.ID, Price: price, Minutes: int(takes.Minutes())}
		if w.hasDefect(p.ID) {
			r.Defect = &s.Mechanic
		}
		f.Repairs = append(f.Repairs, r)
	}
	return f
}

func madeFrom(b *sim.BigRepair, seller string) *defect {
	if b == nil {
		return nil
	}
	return &defect{*b, seller}
}

func talkOf(s story.Seller, price sim.Money, state string, offers []madeOffer) *Talk {
	t := &Talk{Price: price, OffersLeft: sim.Offers - len(offers), State: state, Lines: []Line{{Words: s.Greets()}}}
	for i, o := range offers {
		t.Lines = append(t.Lines, Line{&o.Offer, &o.Answer, s.Says(string(o.Answer), inEuros(o.Price), inEuros(o.Offer), i)})
	}
	return t
}

// Ads returns all that a company can answer now, the newest first.
func (g *Game) Ads(ctx context.Context, companyID int64) ([]Ad, error) {
	rows, err := g.db.Query(ctx, `SELECT `+adColumns+fromAds+` ORDER BY a.id DESC`, companyID, g.now())
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Ad, error) { return g.scanAd(row) })
	return listed(list), err
}

// ad returns one of them, or ErrAdGone.
func (g *Game) ad(ctx context.Context, q querier, companyID, id int64) (Ad, error) {
	v, err := g.scanAd(q.QueryRow(ctx, `SELECT `+adColumns+fromAds+` AND a.id = $3`, companyID, g.now(), id))
	if errors.Is(err, pgx.ErrNoRows) {
		return v, ErrAdGone
	}
	return v, err
}

// lockAd keeps an ad as it is until the transaction ends. Many companies can read it at the
// same time, but only one can buy.
func (g *Game) lockAd(ctx context.Context, tx pgx.Tx, k adKind, id int64, lock string) error {
	var isOpen bool
	err := tx.QueryRow(ctx, `SELECT `+k.bought+` IS NULL AND ends_at > $2 FROM `+k.ads+` WHERE id = $1 `+lock, id, g.now()).Scan(&isOpen)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !isOpen {
		return ErrAdGone
	}
	return err
}

// CheckAd sends a mechanic, who tells only this company what he finds. Nobody pays twice.
func (g *Game) CheckAd(ctx context.Context, companyID, id int64, price sim.Money, key string) (Ad, error) {
	if err := g.check(ctx, truckAds, companyID, id, price, key, map[string]any{"do": "check", "ad": id, "price": price}); err != nil {
		return Ad{}, err
	}
	return g.ad(ctx, g.db, companyID, id)
}

func (g *Game) check(ctx context.Context, k adKind, companyID, id int64, price sim.Money, key string, request map[string]any) error {
	_, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		if err := g.lockAd(ctx, tx, k, id, "FOR SHARE"); err != nil {
			return 0, err
		}
		if price != k.check {
			return 0, ErrOtherPrice
		}
		tag, err := tx.Exec(ctx, `INSERT INTO `+k.talks+` (ad_id, company_id, checked_at) VALUES ($1, $2, $3)
			ON CONFLICT (ad_id, company_id) DO UPDATE SET checked_at = $3 WHERE `+k.talks+`.checked_at IS NULL`, id, companyID, g.now())
		if err != nil || tag.RowsAffected() == 0 {
			return 0, err
		}
		return 0, g.spend(ctx, tx, companyID, "inspection", nil, entry{k.account, -price})
	})
	if err == nil {
		g.OnNextChange(companyID, 0) // the balance
	}
	return err
}

// Offer says a price to the seller, who answers at once. Nil only begins the talk.
func (g *Game) Offer(ctx context.Context, companyID, id int64, offer *sim.Money, key string) (Ad, error) {
	if err := g.haggle(ctx, truckAds, companyID, id, offer, key, map[string]any{"do": "offer", "ad": id, "offer": offer}); err != nil {
		return Ad{}, err
	}
	return g.ad(ctx, g.db, companyID, id)
}

func (g *Game) haggle(ctx context.Context, k adKind, companyID, id int64, offer *sim.Money, key string, request map[string]any) error {
	if offer != nil && (*offer <= 0 || *offer%sim.Euro != 0 || *offer > 10_000_000*sim.Euro) {
		return errOffer
	}
	_, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		if err := g.lockAd(ctx, tx, k, id, "FOR SHARE"); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO `+k.talks+` (ad_id, company_id, price) SELECT id, $2, price FROM `+k.ads+` WHERE id = $1
			ON CONFLICT (ad_id, company_id) DO UPDATE SET price = excluded.price WHERE `+k.talks+`.price IS NULL`, id, companyID); err != nil || offer == nil {
			return 0, err
		}
		var h sim.Haggle
		var ad, now sim.Money
		var state string
		var offers []madeOffer
		if err := tx.QueryRow(ctx, `SELECT a.secret->'haggle', a.price, t.price, t.state, t.offers FROM `+k.ads+` a JOIN `+k.talks+` t ON t.ad_id = a.id WHERE a.id = $1 AND t.company_id = $2`, id, companyID).
			Scan(&h, &ad, &now, &state, &offers); err != nil {
			return 0, err
		}
		if state != talkOpen || len(offers) >= sim.Offers {
			return 0, ErrTalkOver
		}
		answer, price := h.Answer(ad, now, *offer, len(offers))
		switch answer {
		case sim.Takes:
			state = talkAgreed
		case sim.Ends:
			state = talkOver
		}
		_, err := tx.Exec(ctx, `UPDATE `+k.talks+` SET price = $3, state = $4, offers = $5 WHERE ad_id = $1 AND company_id = $2`, id, companyID, int64(price), state, append(offers, madeOffer{*offer, answer, price}))
		return 0, err
	})
	return err
}

// BuyUsed buys a vehicle from an ad for the price that the seller wants from this company
// now, and returns its id. It stands in the city of the ad, without a driver, as it is.
func (g *Game) BuyUsed(ctx context.Context, companyID, id int64, price sim.Money, name, key string) (int64, error) {
	name, err := vehicleName(name)
	if err != nil {
		return 0, err
	}
	truckID, err := g.once(ctx, companyID, key, map[string]any{"do": "buy used", "ad": id, "price": price, "name": name}, func(tx pgx.Tx) (int64, error) {
		if err := g.lockAd(ctx, tx, truckAds, id, "FOR UPDATE"); err != nil {
			return 0, err
		}
		var model, seller, city string
		var years int
		var meters int64
		var look catalogue.Look
		var secret sim.Unseen
		var wants sim.Money
		if err := tx.QueryRow(ctx, `SELECT a.model, a.seller, a.city_id, a.years, a.meters, a.look, a.secret, coalesce(t.price, a.price)
			FROM used_ad a LEFT JOIN used_talk t ON t.ad_id = a.id AND t.company_id = $2 WHERE a.id = $1`, id, companyID).
			Scan(&model, &seller, &city, &years, &meters, &look, &secret, &wants); err != nil {
			return 0, err
		}
		if price != wants {
			return 0, ErrOtherPrice
		}
		m, now := sim.ModelByID(model), g.now()
		truckID, err := g.receive(ctx, tx, companyID, m, name, city, &price)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE truck SET look = $2, before_meters = $3, before_years = $4, defect = $5, care = 'self' WHERE id = $1`,
			truckID, look, meters, years, madeFrom(secret.Defect, seller)); err != nil {
			return 0, err
		}
		for _, p := range m.Parts() {
			c := secret.Conditions[p.ID]
			if err := addWork(ctx, tx, truckID, pricedJob{workItem: workItem{Part: p.ID}, Was: c}, workNote{at: now, becomes: c, by: byOthers}); err != nil {
				return 0, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE used_ad SET truck_id = $2, ends_at = greatest($3, starts_at + interval '1 millisecond') WHERE id = $1`, id, truckID, now); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE plate SET truck_id = $2, used_ad_id = NULL WHERE used_ad_id = $1`, id, truckID); err != nil {
			return 0, err
		}
		if err := g.givePlates(ctx, tx, companyID); err != nil { // its trailer
			return 0, err
		}
		if err := g.spend(ctx, tx, companyID, "vehicle", &truckID, entry{"vehicles", -price}); err != nil {
			return 0, err
		}
		return truckID, g.offerWork(ctx, tx, m, city)
	})
	if err == nil {
		g.OnTruckChange(truckID)
		g.wakeWorker()
	}
	return truckID, err
}

// startAds lets the first ones come at once.
func (g *Game) startAds(ctx context.Context, tx pgx.Tx) error {
	return schedule(ctx, tx, g.now(), nextAd, struct{}{})
}

// bringAds puts an ad into the newspaper, and decides when the next one comes. An ad stays
// six game days on average.
func (g *Game) bringAds(ctx context.Context, tx pgx.Tx) error {
	now := g.now()
	pause := time.Duration((0.5 + g.used.Float64()) * float64(sim.AdsEvery))
	if err := schedule(ctx, tx, now.Add(g.clock.Real(pause)).Truncate(time.Millisecond), nextAd, struct{}{}); err != nil || !g.chances {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM used_ad WHERE truck_id IS NULL AND ends_at < $1`, now.Add(-adsKept)); err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM used_ad WHERE truck_id IS NULL AND ends_at > $1`, now).Scan(&open); err != nil {
		return err
	}
	if open >= manyAds {
		return nil
	}
	for range max(fewAds-open, 1) {
		if _, err := g.newAd(ctx, tx); err != nil {
			return err
		}
	}
	return nil
}

// newAd lets somebody sell a vehicle who was not in the newspaper for a while.
func (g *Game) newAd(ctx context.Context, tx pgx.Tx) (int64, error) {
	rows, err := tx.Query(ctx, `SELECT DISTINCT seller FROM used_ad WHERE ends_at > $1`, g.now().Add(-g.clock.Real(sim.SellerRests)))
	if err != nil {
		return 0, err
	}
	tired, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	free := slices.DeleteFunc(slices.Clone(sim.SellerRules), func(r sim.SellerRule) bool { return slices.Contains(tired, r.ID) })
	if len(free) == 0 {
		return 0, nil
	}
	return g.putAd(ctx, tx, free[g.used.IntN(len(free))])
}

// putAd writes one for a seller, in a city where vehicles can go.
func (g *Game) putAd(ctx context.Context, tx pgx.Tx, seller sim.SellerRule) (id int64, err error) {
	s, secret := sim.NewUsed(g.used, seller)
	var cities []string
	for city := range g.atlas {
		if g.isOpen(city) {
			cities = append(cities, city)
		}
	}
	if len(cities) == 0 {
		return 0, nil
	}
	slices.Sort(cities)
	city, now := cities[g.used.IntN(len(cities))], g.now()
	if err := tx.QueryRow(ctx, `INSERT INTO used_ad (seller, model, years, meters, city_id, price, look, dirt, body, secret, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
		s.Seller, s.Model.ID, s.Years, s.Meters, city, int64(s.Price), usedLook(g.used, s), s.Dirt, s.Body, secret, now, now.Add(g.clock.Real(s.Stays)).Truncate(time.Millisecond)).Scan(&id); err != nil {
		return 0, err
	}
	return id, g.givePlate(ctx, tx, plateOfAd, id, city)
}

// usedParts are what somebody can have put on a vehicle before.
var usedParts = []string{"lightbar-round", "lightbar-led", "lamps-long", "lamps-fog", "bullbar-low", "bullbar-full", "visor-dark", "mirrors-chrome", "wheels-alloy", "horns-twin", "roof-rack", "curtains-red", "curtains-blue", "beacons-twin"}

// usedLook is what one sees of a vehicle: its paint, and now and then some parts.
func usedLook(rng *rand.Rand, s sim.Seen) catalogue.Look {
	m, look := catalogue.ModelByID(s.Model.ID), catalogue.Look{}.Whole()
	if s.Paint != "" {
		look.Paint["main"] = s.Paint
	}
	for range rng.IntN(5) - 2 {
		id := usedParts[rng.IntN(len(usedParts))]
		for _, p := range catalogue.Parts() {
			if p.ID != id {
				continue
			}
			with := look
			with.Parts = map[string]*string{p.Slots[0]: &id}
			for slot, other := range look.Parts {
				if slot != p.Slots[0] {
					with.Parts[slot] = other
				}
			}
			if clean, err := m.Clean(with); err == nil { // it fits
				look = clean
			}
		}
	}
	if clean, err := m.Clean(look); err == nil {
		return clean
	}
	return catalogue.Look{}.Whole()
}
