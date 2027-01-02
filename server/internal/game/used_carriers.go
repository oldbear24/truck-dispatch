package game

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Used trains, planes and boats. They are in the newspaper beside the used trucks, and everything goes as
// for those, see used.go: the same talk, the same check, and the same care for what nobody says.

const (
	nextCarrierAd = "line_ads"

	fewCarrierAds  = sim.CarrierAdsAtATime - 1
	manyCarrierAds = sim.CarrierAdsAtATime + 2
)

// adKind is where the ads of one kind are, and what a check of them costs.
type adKind struct {
	ads, talks, bought string
	check              sim.Money
	account            string
}

var (
	truckAds   = adKind{"used_ad", "used_talk", "truck_id", sim.CheckPrice, "vehicles"}
	carrierAds = adKind{"used_carrier", "used_carrier_talk", "carrier_id", sim.CarrierCheckPrice, "lines"}
)

// CarrierAd is one as a company sees it.
type CarrierAd struct {
	ID       int64           `json:"id"`
	Seller   SellerView      `json:"seller"`
	Headline string          `json:"headline"`
	Text     string          `json:"text"`
	Type     string          `json:"type"` // train, plane or boat
	Line     string          `json:"line"`
	Model    string          `json:"model"`
	Look     sim.CarrierLook `json:"look"`
	Plate    *Plate          `json:"plate"` // always null, it has a sign
	Sign     string          `json:"sign"`
	Dirt     float64         `json:"dirt"` // what one sees from outside, from 0 to 1
	Body     int             `json:"body"` // and in percent
	Meters   int64           `json:"meters"`
	Years    int             `json:"years"` // of the game
	City     string          `json:"city"`
	Stop     string          `json:"stop"`
	Price    sim.Money       `json:"price"`    // that stands in the ad
	NewPrice *sim.Money      `json:"newPrice"` // of the same model at the dealer

	// DealerPays is what the dealer gives for it right after the purchase if nothing is wrong with it. It
	// follows only from the price, so it tells nothing about the carrier.
	DealerPays sim.Money `json:"dealerPays"`

	Until int64   `json:"until"`
	Check AdCheck `json:"check"`
	Talk  *Talk   `json:"talk"` // null before it has begun
}

// carrierAdColumns are what a company may read about ad a, see adColumns. $1 is the company and $2 the time.
const carrierAdColumns = `a.id, a.seller, a.line, a.model, a.years, a.meters, a.stop, a.sign, a.price, a.look, a.dirt, a.body, a.ends_at,
	CASE WHEN t.checked_at IS NOT NULL THEN a.secret - 'haggle' END, t.price, coalesce(t.state, 'open'), coalesce(t.offers, '[]')`

const fromCarrierAds = ` FROM used_carrier a LEFT JOIN used_carrier_talk t ON t.ad_id = a.id AND t.company_id = $1 WHERE a.carrier_id IS NULL AND a.ends_at > $2`

func (g *Game) scanCarrierAd(row pgx.Row) (v CarrierAd, err error) {
	var seller, state string
	var until time.Time
	var found *sim.Unseen
	var price *sim.Money
	var offers []madeOffer
	if err := row.Scan(&v.ID, &seller, &v.Line, &v.Model, &v.Years, &v.Meters, &v.Stop, &v.Sign, &v.Price, &v.Look, &v.Dirt, &v.Body, &until, &found, &price, &state, &offers); err != nil {
		return v, err
	}
	l, err := g.lineFor(v.Line, v.Model)
	if err != nil {
		return v, err
	}
	s, m := story.CarrierSellerByID(seller), l.kind.Usual()
	v.Seller = SellerView{Name: s.Name, Face: s.Face}
	if s.Age > 0 {
		v.Seller.Age = &s.Age
	}
	v.Type, v.City, v.Until, v.Headline, v.Text, v.Check.Price, v.NewPrice = l.kind.ID, g.atlas.cityOf(v.Stop), until.UnixMilli(), s.Headline, s.Text, carrierAds.check, &m.Price
	v.Look.Extras = listed(v.Look.Extras)
	if found != nil {
		v.Check.Findings = carrierFindings(*found, s, l.kind.Machine)
	}
	costs := v.Price
	if price != nil {
		costs, v.Talk = *price, talkOf(s, *price, state, offers)
	}
	v.DealerPays = m.ValueUsed(costs, 0, 0)
	return v, nil
}

func carrierFindings(u sim.Unseen, s story.Seller, m sim.Machine) *Findings {
	f := &Findings{Parts: map[string]int{}, Repairs: []FoundRepair{}}
	d := madeFrom(u.Defect, s.ID)
	if u.Defect == nil {
		f.Words = &s.Mechanic
		if slices.ContainsFunc(sim.CarrierSellers, func(r sim.CarrierSeller) bool { return r.ID == s.ID && r.Defect != "" }) {
			f.Words = new(story.RepairedBefore)
		}
	}
	for _, p := range m.Parts {
		c := u.Conditions[p.ID]
		f.Parts[p.ID] = int(c)
		if c >= soonWorn && !d.is(p.ID) {
			continue
		}
		price, takes := d.repair(m, p, false)
		r := FoundRepair{Part: p.ID, Price: price, Minutes: int(takes.Minutes())}
		if d.is(p.ID) {
			r.Defect = &s.Mechanic
		}
		f.Repairs = append(f.Repairs, r)
	}
	return f
}

// is reports whether a part has this hidden defect.
func (d *defect) is(part string) bool { return d != nil && d.Part == part }

// repair says what a new part of a carrier costs, and how long that takes. The first repair of a hidden
// defect is a big one.
func (d *defect) repair(m sim.Machine, p sim.CarrierPart, isCheap bool) (sim.Money, time.Duration) {
	price, takes := m.Price(p, isCheap), p.Takes
	if d.is(p.ID) {
		price, takes = d.Price-(m.Price(p, false)-price), takes*sim.BigRepairTakes
	}
	return price, takes
}

// CarrierAds returns all that a company can answer now, the newest first.
func (g *Game) CarrierAds(ctx context.Context, companyID int64) ([]CarrierAd, error) {
	if !g.HasLines() {
		return nil, ErrNotFound
	}
	rows, err := g.db.Query(ctx, `SELECT `+carrierAdColumns+fromCarrierAds+` AND a.line = ANY ($3) ORDER BY a.id DESC`, companyID, g.now(), g.lineIDs())
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (CarrierAd, error) { return g.scanCarrierAd(row) })
	return listed(list), err
}

func (g *Game) lineIDs() (ids []string) {
	for _, l := range g.openNow() {
		ids = append(ids, l.id)
	}
	return ids
}

// carrierAd returns one of them, or ErrAdGone.
func (g *Game) carrierAd(ctx context.Context, companyID, id int64) (CarrierAd, error) {
	v, err := g.scanCarrierAd(g.db.QueryRow(ctx, `SELECT `+carrierAdColumns+fromCarrierAds+` AND a.id = $3`, companyID, g.now(), id))
	if errors.Is(err, pgx.ErrNoRows) {
		return v, ErrAdGone
	}
	return v, err
}

// CheckCarrierAd sends a mechanic, who tells only this company what he finds.
func (g *Game) CheckCarrierAd(ctx context.Context, companyID, id int64, price sim.Money, key string) (CarrierAd, error) {
	if !g.HasLines() {
		return CarrierAd{}, ErrNotFound
	}
	if err := g.check(ctx, carrierAds, companyID, id, price, key, map[string]any{"do": "check carrier", "ad": id, "price": price}); err != nil {
		return CarrierAd{}, err
	}
	return g.carrierAd(ctx, companyID, id)
}

// OfferForCarrier says a price to the seller, who answers at once. Nil only begins the talk.
func (g *Game) OfferForCarrier(ctx context.Context, companyID, id int64, offer *sim.Money, key string) (CarrierAd, error) {
	if !g.HasLines() {
		return CarrierAd{}, ErrNotFound
	}
	if err := g.haggle(ctx, carrierAds, companyID, id, offer, key, map[string]any{"do": "offer for carrier", "ad": id, "offer": offer}); err != nil {
		return CarrierAd{}, err
	}
	return g.carrierAd(ctx, companyID, id)
}

// BuyUsedCarrier buys one from an ad for the price that the seller wants from this company now, and returns
// its id. It stands at the stop of the ad, as it is.
func (g *Game) BuyUsedCarrier(ctx context.Context, companyID, id int64, price sim.Money, name, key string) (int64, error) {
	var called *string
	if name != "" {
		clean, err := vehicleName(name)
		if err != nil {
			return 0, err
		}
		called = &clean
	}
	return g.onLines(ctx, companyID, key, map[string]any{"do": "buy used carrier", "ad": id, "price": price, "name": name}, func(tx pgx.Tx) (int64, error) {
		if err := g.lockAd(ctx, tx, carrierAds, id, "FOR UPDATE"); err != nil {
			return 0, err
		}
		var lineID, model, seller, stop, sign string
		var years int
		var meters int64
		var look sim.CarrierLook
		var secret sim.Unseen
		var wants sim.Money
		if err := tx.QueryRow(ctx, `SELECT a.line, a.model, a.seller, a.stop, a.sign, a.years, a.meters, a.look, a.secret, coalesce(t.price, a.price)
			FROM used_carrier a LEFT JOIN used_carrier_talk t ON t.ad_id = a.id AND t.company_id = $2 WHERE a.id = $1`, id, companyID).
			Scan(&lineID, &model, &seller, &stop, &sign, &years, &meters, &look, &secret, &wants); err != nil {
			return 0, err
		}
		if price != wants {
			return 0, ErrOtherPrice
		}
		l, err := g.line(lineID)
		if err != nil {
			return 0, err
		}
		m, ok := l.kind.Model(model)
		if !ok {
			return 0, fmt.Errorf("used carrier %d: no model %s", id, model)
		}
		carrierID, err := g.receiveCarrier(ctx, tx, companyID, l, m, stop, called, price, &sign)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier SET look = $2, before_meters = $3, before_years = $4, defect = $5, care = 'self' WHERE id = $1`, carrierID, look, meters, years, madeFrom(secret.Defect, seller)); err != nil {
			return 0, err
		}
		now := g.now()
		for _, p := range l.kind.Machine.Parts {
			c := secret.Conditions[p.ID]
			if err := addCarrierWork(ctx, tx, carrier{ID: carrierID}, carrierWork{at: now, what: p.ID, was: &c, becomes: &c, stop: &stop, by: byOthers}); err != nil {
				return 0, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE used_carrier SET carrier_id = $2, ends_at = greatest($3, starts_at + interval '1 millisecond') WHERE id = $1`, id, carrierID, now); err != nil {
			return 0, err
		}
		return carrierID, g.spendOn(ctx, tx, companyID, "carrier", about{carrier: &carrierID, what: m.Name}, entry{"lines", -price})
	})
}

// startCarrierAds lets the first ones come, if nobody has planned the next one.
func startCarrierAds(ctx context.Context, tx pgx.Tx, now time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1, $2, '{}' WHERE NOT EXISTS (SELECT FROM game_event WHERE done_at IS NULL AND kind = $2)`, now, nextCarrierAd)
	return err
}

// bringCarrierAds puts an ad into the newspaper, and decides when the next one comes. It has its own random
// numbers, so that the ads of trucks stay the same with lines and without.
func (g *Game) bringCarrierAds(ctx context.Context, tx pgx.Tx) error {
	if !g.HasLines() {
		return nil // it goes on with the lines, see openLines
	}
	now := g.now()
	rng := g.lineLuck("used carriers", now.UnixMilli())
	pause := time.Duration((0.5 + rng.Float64()) * float64(sim.CarrierAdsEvery))
	if err := schedule(ctx, tx, now.Add(g.clock.Real(pause)).Truncate(time.Millisecond), nextCarrierAd, struct{}{}); err != nil || !g.chances {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM used_carrier WHERE carrier_id IS NULL AND ends_at < $1`, now.Add(-adsKept)); err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM used_carrier WHERE carrier_id IS NULL AND ends_at > $1`, now).Scan(&open); err != nil {
		return err
	}
	if open >= manyCarrierAds {
		return nil
	}
	for range max(fewCarrierAds-open, 1) {
		if err := g.newCarrierAd(ctx, tx, rng); err != nil {
			return err
		}
	}
	return nil
}

// lineLuck are random numbers that only follow from some facts, so that two servers have the same ones and
// nothing else in the game gets other ones.
func (g *Game) lineLuck(what string, facts ...int64) *rand.Rand {
	h := hmac.New(sha256.New, g.fuelSecret)
	h.Write([]byte(what))
	for _, x := range facts {
		h.Write(binary.BigEndian.AppendUint64(nil, uint64(x)))
	}
	sum := h.Sum(nil)
	return rand.New(rand.NewPCG(binary.BigEndian.Uint64(sum), binary.BigEndian.Uint64(sum[8:])))
}

// newCarrierAd lets somebody sell one who was not in the newspaper for a while.
func (g *Game) newCarrierAd(ctx context.Context, tx pgx.Tx, rng *rand.Rand) error {
	rows, err := tx.Query(ctx, `SELECT DISTINCT seller FROM used_carrier WHERE ends_at > $1`, g.now().Add(-g.clock.Real(sim.SellerRests)))
	if err != nil {
		return err
	}
	tired, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	var kinds []string
	for _, l := range g.openNow() {
		kinds = append(kinds, l.kind.ID)
	}
	free := slices.DeleteFunc(sim.SellersFor(kinds), func(r sim.CarrierSeller) bool { return slices.Contains(tired, r.ID) })
	if len(free) == 0 {
		return nil
	}
	_, err = g.putCarrierAd(ctx, tx, rng, free[rng.IntN(len(free))])
	return err
}

// putCarrierAd writes one for a seller, at a stop of a line of that kind.
func (g *Game) putCarrierAd(ctx context.Context, tx pgx.Tx, rng *rand.Rand, seller sim.CarrierSeller) (id int64, err error) {
	var fits []line
	for _, l := range g.openNow() {
		if l.kind.ID == seller.Kind {
			fits = append(fits, l)
		}
	}
	if len(fits) == 0 {
		return 0, nil
	}
	l := fits[rng.IntN(len(fits))]
	s, secret := sim.NewUsedCarrier(rng, l.kind, seller)
	stop, look, now := l.stops[rng.IntN(len(l.stops))], sim.CarrierPaint(rng, l.kind.Look, s.Paint), g.now()
	if err := lockSigns(ctx, tx); err != nil {
		return 0, err
	}
	sign, err := g.freeSign(ctx, tx, l, stop, rng)
	if err != nil {
		return 0, err
	}
	err = tx.QueryRow(ctx, `INSERT INTO used_carrier (seller, line, model, years, meters, stop, sign, price, look, dirt, body, secret, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
		s.Seller, l.id, s.Model.ID, s.Years, s.Meters, stop, sign, int64(s.Price), look, s.Dirt, s.Body, secret, now, now.Add(g.clock.Real(s.Stays)).Truncate(time.Millisecond)).Scan(&id)
	return id, err
}

// freeSign is a usual one of the country of a stop that nobody has. The caller has locked the signs.
func (g *Game) freeSign(ctx context.Context, tx pgx.Tx, l line, stop string, rng *rand.Rand) (string, error) {
	for {
		sign := l.kind.Sign(rng, g.countryOf(g.atlas.cityOf(stop)))
		if !isGoodSign(sign) {
			continue
		}
		if isTaken, err := g.isSignTaken(ctx, tx, sign, 0); err != nil || !isTaken {
			return sign, err
		}
	}
}

// isSignTaken reports whether another carrier has a sign, or one in the newspaper or in a shed. The caller has locked
// the signs.
func (g *Game) isSignTaken(ctx context.Context, tx pgx.Tx, sign string, carrierID int64) (isTaken bool, err error) {
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM carrier WHERE sign = $1 AND id <> $2) OR EXISTS (SELECT FROM used_carrier WHERE sign = $1 AND carrier_id IS NULL AND ends_at > $3) OR EXISTS (SELECT FROM carrier_find WHERE sign = $1 AND carrier_id IS NULL)`, sign, carrierID, g.now()).Scan(&isTaken)
	return isTaken, err
}
