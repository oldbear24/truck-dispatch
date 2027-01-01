package game

import (
	"errors"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// putsCarrier lets somebody sell a train, a plane or a boat, and returns the ad with what nobody says.
// There is something hidden if the words sound like that.
func (w *world) putsCarrier(seller string) (CarrierAd, sim.Unseen) {
	w.t.Helper()
	rule := sim.CarrierSellers[slices.IndexFunc(sim.CarrierSellers, func(r sim.CarrierSeller) bool { return r.ID == seller })]
	rng := rand.New(rand.NewPCG(8, 9))
	for {
		var id int64
		w.give(func(tx pgx.Tx) (err error) {
			id, err = w.putCarrierAd(w.t.Context(), tx, rng, rule)
			return err
		})
		var secret sim.Unseen
		if w.scan(&secret, `SELECT secret FROM used_carrier WHERE id = $1`, id); (secret.Defect != nil) == (rule.Defect != "") {
			return w.readsCarrier(w.ours, id), secret
		}
		w.exec(`DELETE FROM used_carrier WHERE id = $1`, id)
	}
}

func (w *world) readsCarrier(company, id int64) CarrierAd {
	w.t.Helper()
	list, err := w.CarrierAds(w.t.Context(), company)
	w.ok(err)
	i := slices.IndexFunc(list, func(a CarrierAd) bool { return a.ID == id })
	if i < 0 {
		w.t.Fatalf("no ad %d in %+v", id, list)
	}
	return list[i]
}

// Nobody can read anything out of an ad that is not in its words and its picture.
func TestCarrierAdsKeepTheirSecret(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	ad, secret := w.putsCarrier("marek")
	_, otherSecret := w.putsCarrier("bedrich")
	seen, rival := asText(t, ad), asText(t, w.readsCarrier(w.rival, ad.ID))
	if seen != rival {
		t.Errorf("we read %s, and a rival %s", seen, rival)
	}
	for _, s := range story.CarrierSellers {
		if strings.Contains(seen, s.Mechanic) {
			t.Errorf("the ad says %q", s.Mechanic)
		}
	}
	if ad.Type != "plane" || ad.Line != "air" || ad.Check.Findings != nil || ad.Talk != nil || ad.Check.Price != 400*sim.Euro || ad.Plate != nil || ad.Sign == "" || ad.Seller.Name != "Marek" || *ad.NewPrice <= ad.Price || ad.City == "" || ad.Look.Extras == nil || ad.DealerPays >= ad.Price {
		t.Errorf("ad = %+v", ad)
	}
	w.exec(`UPDATE used_carrier SET secret = $2 WHERE id = $1`, ad.ID, otherSecret)
	if now := asText(t, w.readsCarrier(w.ours, ad.ID)); now != seen {
		t.Errorf("another secret changes the answer\nfrom %s\nto   %s", seen, now)
	}
	w.exec(`UPDATE used_carrier SET secret = $2 WHERE id = $1`, ad.ID, secret)

	before := w.cash()
	if _, err := w.CheckCarrierAd(ctx, w.ours, ad.ID, sim.CheckPrice, key(1)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for the price of a truck: %v", err)
	}
	var told [][2]int64
	w.OnNextChange = func(company, truck int64) { told = append(told, [2]int64{company, truck}) }
	for range 2 {
		v, err := w.CheckCarrierAd(ctx, w.ours, ad.ID, 400*sim.Euro, key(2))
		w.ok(err)
		f := v.Check.Findings
		if f == nil || f.Words != nil || len(f.Parts) != 7 || f.Parts["left"] != int(secret.Conditions["left"]) {
			t.Fatalf("findings = %+v of %+v", f, secret)
		}
		r := f.Repairs[slices.IndexFunc(f.Repairs, func(r FoundRepair) bool { return r.Part == "left" })]
		if r.Price != secret.Defect.Price || r.Defect == nil || *r.Defect != "Nobody has asked him about the left one." || r.Minutes != 24*60 {
			t.Errorf("repair = %+v, want %+v", r, secret.Defect)
		}
		if text := asText(t, v); strings.Contains(text, "owest") || strings.Contains(text, "names") {
			t.Errorf("the findings say too much: %s", text)
		}
	}
	if want := [2]int64{w.ours, 0}; len(told) == 0 || slices.ContainsFunc(told, func(x [2]int64) bool { return x != want }) {
		t.Errorf("after the check, the page hears %v, want %v, or it shows an old balance", told, want)
	}

	if w.cash() != before-400*sim.Euro || w.readsCarrier(w.rival, ad.ID).Check.Findings != nil {
		t.Errorf("the check has cost %d, or the rival reads it", before-w.cash())
	}
	if list, err := w.Ads(ctx, w.ours); err != nil || slices.ContainsFunc(list, func(a Ad) bool { return a.Seller.Name == "Marek" }) {
		t.Errorf("it is among the trucks: %v", err)
	}
	w.wantBooksInOrder()
}

// A talk, and a purchase with a hidden defect, that the first repair takes away.
func TestBuyAUsedPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.gift(w.rival, 1_000_000*sim.Euro)
	ad, secret := w.putsCarrier("marek")
	h := secret.Haggle
	v, err := w.OfferForCarrier(ctx, w.ours, ad.ID, nil, key(1))
	w.ok(err)
	if v.Talk == nil || v.Talk.Price != ad.Price || v.Talk.OffersLeft != 3 {
		t.Fatalf("talk = %+v", v.Talk)
	}
	offer := (h.Lowest - 100*sim.Euro) / sim.Euro * sim.Euro
	v, err = w.OfferForCarrier(ctx, w.ours, ad.ID, &offer, key(2))
	w.ok(err)
	if v.Talk.State != "open" || v.Talk.Price != h.Names[0] && v.Talk.Price != ad.Price {
		t.Errorf("after an offer that is too low: %+v", v.Talk)
	}
	v, err = w.OfferForCarrier(ctx, w.ours, ad.ID, &h.Lowest, key(3))
	w.ok(err)
	if v.Talk.State != "agreed" || v.Talk.Price != h.Lowest || w.readsCarrier(w.rival, ad.ID).Talk != nil {
		t.Fatalf("agreed = %+v", v.Talk)
	}
	if _, err := w.BuyUsedCarrier(ctx, w.ours, ad.ID, ad.Price, "", key(50)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for the old price: %v", err)
	}
	cash := w.cash()
	id, err := w.BuyUsedCarrier(ctx, w.ours, ad.ID, h.Lowest, "Stará", key(4))
	w.ok(err)
	if again, err := w.BuyUsedCarrier(ctx, w.ours, ad.ID, h.Lowest, "Stará", key(4)); err != nil || again != id || w.cash() != cash-h.Lowest {
		t.Errorf("bought twice: %d, %v, for %d", again, err, cash-w.cash())
	}
	if _, err := w.BuyUsedCarrier(ctx, w.rival, ad.ID, ad.Price, "", key(51)); !errors.Is(err, ErrAdGone) {
		t.Errorf("the rival buys it, too: %v", err)
	}
	c := w.air().Carriers[0]
	care := w.careOf(id)
	if *c.Name != "Stará" || c.Sign != ad.Sign || *c.Stop != ad.Stop || c.Look.Main != ad.Look.Main || c.Model != ad.Model || care.Way != "self" || len(care.Parts) != 7 || *c.Value >= h.Lowest || !c.GoOn {
		t.Errorf("the plane = %+v", c)
	}
	for part, is := range secret.Conditions {
		if c.Parts[part] != int(is) {
			t.Errorf("%s is at %d, want %.0f", part, c.Parts[part], is)
		}
	}
	if d := care.Defect; d == nil || d.Part != "left" || d.Price != secret.Defect.Price || care.part("left").Original != d.Price || care.part("left").Lasts != 3*care.part("right").Lasts {
		t.Fatalf("care = %+v", care.Defect)
	}
	if life, err := w.CarrierLife(ctx, w.ours, id); err != nil || life.Before == nil || life.Before.Meters != ad.Meters || life.Before.Years != ad.Years || life.Meters != 0 || life.BoughtFor != h.Lowest {
		t.Errorf("life = %+v, %v", life, err)
	}

	// The rule pays for it only if it may.
	worth := *c.Value
	w.ok(w.SetCarrierCare(ctx, w.ours, id, "rules", 20, secret.Defect.Price-1, key(5)))
	if w.careOf(id).Defect == nil {
		t.Error("the rule has paid more than it may")
	}
	cash = w.cash()
	if err := w.WorkOnCarrier(ctx, w.ours, id, []PartWish{{"left", "original"}}, false, false, secret.Defect.Price, key(6)); err != nil {
		t.Fatal(err)
	}
	after := w.careOf(id)
	if c = w.air().Carriers[0]; after.Defect != nil || c.Parts["left"] != 100 || w.cash() != cash-secret.Defect.Price || *c.Value <= worth || *c.Value >= worth+secret.Defect.Price+1 {
		t.Errorf("after the repair: %+v, worth %d and %d before", after.Defect, *c.Value, worth)
	}
	if p := after.part("left"); p.Original >= secret.Defect.Price || p.Lasts != after.part("right").Lasts {
		t.Errorf("the next one costs %+v", p)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// Many want the same one, and one of them gets it.
func TestOneBuysTheUsedBoat(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.gift(w.rival, 1_000_000*sim.Euro)
	ad, _ := w.putsCarrier("river-works")
	var all sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		all.Go(func() {
			_, errs[i] = w.BuyUsedCarrier(ctx, []int64{w.ours, w.rival}[i%2], ad.ID, ad.Price, "", key(100+i))
		})
	}
	all.Wait()
	got := 0
	for _, err := range errs {
		if err == nil {
			got++
		} else if !errors.Is(err, ErrAdGone) {
			t.Error(err)
		}
	}
	if n := w.count(`SELECT count(*) FROM carrier WHERE before_meters > 0`); got != 1 || n != 1 {
		t.Errorf("%d have bought it, and there are %d", got, n)
	}
	w.wantBooksInOrder()
}

// The newspaper has some of them, never two with the same sign, and only for lines that there are.
func TestCarrierAdsComeAndGo(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.chances = true
	seen, most := map[string]bool{}, 0
	for range 150 {
		w.waitUntil(w.clock.now().Add(w.Game.clock.Real(8 * time.Hour)).UnixMilli())
		list, err := w.CarrierAds(ctx, w.ours)
		w.ok(err)
		most = max(most, len(list))
		for _, a := range list {
			seen[a.Seller.Name] = true
		}
	}
	if len(seen) < 6 || most < 2 || most > manyCarrierAds {
		t.Errorf("%d sellers in fifty days, and at most %d at a time", len(seen), most)
	}
	if n := w.count(`SELECT count(*) - count(DISTINCT sign) FROM (SELECT sign FROM used_carrier UNION ALL SELECT sign FROM carrier) x`); n != 0 {
		t.Error("two have the same sign")
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_ads' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d events are planned", n)
	}
	w.again(LinesOn)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_ads' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d events are planned after a start", n)
	}
	// Nobody gets a sign that stands in the newspaper.
	list, err := w.CarrierAds(ctx, w.ours)
	w.ok(err)
	if i := slices.IndexFunc(list, func(a CarrierAd) bool { return a.Type == "train" }); i >= 0 {
		w.gift(w.ours, 1_000_000*sim.Euro)
		id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", list[i].Stop, sim.Train.Usual().Price, key(1))
		w.ok(err)
		if err := w.SetCarrierSign(ctx, w.ours, id, strings.TrimPrefix(list[i].Sign, "299 "), PlatePrice, key(2)); !errors.Is(err, ErrSignTaken) {
			t.Errorf("the sign of an ad: %v", err)
		}
	}
}
