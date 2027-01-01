package game

import (
	"encoding/json"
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
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// puts lets somebody sell a vehicle, and returns the ad with what nobody says. There is
// something hidden if the words sound like that.
func (w *world) puts(seller string) (Ad, sim.Unseen) {
	w.t.Helper()
	return w.putsUntil(seller, func(u sim.Unseen, r sim.SellerRule) bool { return (u.Defect != nil) == (r.Defect != "") })
}

func (w *world) putsUntil(seller string, fits func(sim.Unseen, sim.SellerRule) bool) (Ad, sim.Unseen) {
	w.t.Helper()
	rule := sim.SellerRules[slices.IndexFunc(sim.SellerRules, func(r sim.SellerRule) bool { return r.ID == seller })]
	for {
		var id int64
		w.give(func(tx pgx.Tx) (err error) {
			id, err = w.putAd(w.t.Context(), tx, rule)
			return err
		})
		var secret sim.Unseen
		if w.scan(&secret, `SELECT secret FROM used_ad WHERE id = $1`, id); fits(secret, rule) {
			return w.reads(w.ours, id), secret
		}
		w.exec(`DELETE FROM used_ad WHERE id = $1`, id)
	}
}

func (w *world) reads(company, id int64) Ad {
	w.t.Helper()
	list, err := w.Ads(w.t.Context(), company)
	must(w.t, err)
	i := slices.IndexFunc(list, func(a Ad) bool { return a.ID == id })
	if i < 0 {
		w.t.Fatalf("no ad %d in %+v", id, list)
	}
	return list[i]
}

func asText(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	must(t, err)
	return string(b)
}

// Nobody can read anything out of an ad that is not in its words and its picture.
func TestAdsKeepTheirSecret(t *testing.T) {
	w := newWorld(t)
	w.earn(100_000 * sim.Euro)
	ad, secret := w.puts("ivo")
	other, otherSecret := w.puts("viktor")
	seen, rival := asText(t, ad), asText(t, w.reads(w.rival, ad.ID))
	if seen != rival {
		t.Errorf("we read %s, and a rival %s", seen, rival)
	}
	for _, s := range story.Sellers {
		if strings.Contains(seen, s.Mechanic) {
			t.Errorf("the ad says %q", s.Mechanic)
		}
	}
	if ad.Check.Findings != nil || ad.Talk != nil || ad.Check.Price != sim.CheckPrice || ad.Plate == nil || ad.Seller.Name != "Ivo" || ad.Price < 1_000*sim.Euro || other.ID == ad.ID {
		t.Errorf("ad = %+v", ad)
	}
	// With everything else that nobody says, the answer is the same to the letter.
	swap := func() {
		w.exec(`UPDATE used_ad SET secret = $2 WHERE id = $1`, ad.ID, otherSecret)
		if now := asText(t, w.reads(w.ours, ad.ID)); now != seen {
			t.Errorf("another secret changes the answer\nfrom %s\nto   %s", seen, now)
		}
		w.exec(`UPDATE used_ad SET secret = $2 WHERE id = $1`, ad.ID, secret)
	}
	swap()

	before := w.cash()
	if _, err := w.CheckAd(t.Context(), w.ours, ad.ID, 1, key(1)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("err = %v", err)
	}
	var told [][2]int64
	w.OnNextChange = func(company, truck int64) { told = append(told, [2]int64{company, truck}) }
	for range 2 {
		v, err := w.CheckAd(t.Context(), w.ours, ad.ID, sim.CheckPrice, key(2))
		must(t, err)
		f := v.Check.Findings
		if f == nil || f.Words != nil || len(f.Parts) != len(secret.Conditions) || f.Parts["engine"] != int(secret.Conditions["engine"]) {
			t.Fatalf("findings = %+v of %+v", f, secret)
		}
		i := slices.IndexFunc(f.Repairs, func(r FoundRepair) bool { return r.Part == "engine" })
		if r := f.Repairs[i]; r.Price != secret.Defect.Price || r.Defect == nil || *r.Defect != "There is hardly any oil in it." || r.Minutes != 720 {
			t.Errorf("repair = %+v, want %+v", r, secret.Defect)
		}
		for _, r := range f.Repairs {
			if r.Part != "engine" && (r.Defect != nil || f.Parts[r.Part] >= soonWorn) {
				t.Errorf("repair = %+v", r)
			}
		}
		if text := asText(t, v); strings.Contains(text, "owest") || strings.Contains(text, "ude") && !strings.Contains(asText(t, ad), "ude") {
			t.Errorf("the check tells too much: %s", text)
		}
	}
	if want := [2]int64{w.ours, 0}; len(told) == 0 || slices.ContainsFunc(told, func(x [2]int64) bool { return x != want }) {
		t.Errorf("after the check, the page hears %v, want %v, or it shows an old balance", told, want)
	}

	if _, err := w.CheckAd(t.Context(), w.ours, ad.ID, sim.CheckPrice, key(3)); err != nil { // with another key, and nobody pays twice
		t.Error(err)
	}
	if paid := before - w.cash(); paid != sim.CheckPrice {
		t.Errorf("the check has cost %d", paid)
	}
	if l := w.lines("inspection"); len(l) != 1 {
		t.Errorf("lines = %+v", l)
	}
	if now := asText(t, w.reads(w.rival, ad.ID)); now != rival {
		t.Errorf("a rival reads something else since then: %s", now)
	}
	// Without any defect, the mechanic says so.
	honest, _ := w.puts("radim")
	v, err := w.CheckAd(t.Context(), w.ours, honest.ID, sim.CheckPrice, key(4))
	must(t, err)
	if f := v.Check.Findings; f.Words == nil || *f.Words != "No big repair. It really is fine." || f.Repairs == nil || slices.ContainsFunc(f.Repairs, func(r FoundRepair) bool { return r.Defect != nil }) {
		t.Errorf("findings = %+v", f)
	}
	// Now and then, somebody has repaired it before, and the ad sounds as always.
	fine, _ := w.putsUntil("ivo", func(u sim.Unseen, _ sim.SellerRule) bool { return u.Defect == nil })
	if text := strings.ReplaceAll(fine.Text, " van.", " truck."); text != strings.ReplaceAll(ad.Text, " van.", " truck.") || fine.Headline != ad.Headline {
		t.Errorf("ad = %+v", fine)
	}
	v, err = w.CheckAd(t.Context(), w.ours, fine.ID, sim.CheckPrice, key(5))
	must(t, err)
	if f := v.Check.Findings; f.Words == nil || *f.Words != "Somebody has repaired this not long ago." || f.Parts["engine"] < 80 || slices.ContainsFunc(f.Repairs, func(r FoundRepair) bool { return r.Defect != nil }) {
		t.Errorf("findings = %+v", f)
	}
	w.wantBooksInOrder()
}

func TestATalkAboutThePrice(t *testing.T) {
	w := newWorld(t)
	w.earn(200_000 * sim.Euro)
	ad, secret := w.puts("egon")
	h := secret.Haggle
	h.Lowest, h.Names, h.Rude = ad.Price-3_000*sim.Euro/10, []sim.Money{ad.Price - 100*sim.Euro, ad.Price - 200*sim.Euro}, ad.Price*3/4/sim.Euro*sim.Euro
	secret.Haggle = h
	w.exec(`UPDATE used_ad SET secret = $2 WHERE id = $1`, ad.ID, secret)
	fair := (h.Lowest - 100*sim.Euro) / sim.Euro * sim.Euro

	say := func(company int64, offer *sim.Money, k int) Talk {
		t.Helper()
		v, err := w.Offer(t.Context(), company, ad.ID, offer, key(k))
		must(t, err)
		return *v.Talk
	}
	begun := say(w.ours, nil, 1)
	wantEqual(t, begun, Talk{Price: ad.Price, OffersLeft: 3, State: "open", Lines: []Line{{Words: "You will not find a second one like this. I am listening."}}})
	if again := say(w.ours, nil, 2); asText(t, again) != asText(t, begun) {
		t.Errorf("talk = %+v", again)
	}
	// The same key asks for the same thing, and does not use up an offer.
	for range 2 {
		x := say(w.ours, &fair, 3)
		if x.Price != h.Names[0] || x.OffersLeft != 2 || x.State != "open" || len(x.Lines) != 2 || *x.Lines[1].Answer != sim.Counters || *x.Lines[1].Offer != fair ||
			x.Lines[1].Words != "For this one? Look at it again, from the front. "+inEuros(h.Names[0])+"." {
			t.Fatalf("talk = %+v", x)
		}
	}
	for _, bad := range []sim.Money{0, -5 * sim.Euro, 5_000*sim.Euro + 1} {
		if _, err := w.Offer(t.Context(), w.ours, ad.ID, &bad, key(4)); err == nil {
			t.Errorf("an offer of %d is fine", bad)
		}
	}
	if x := say(w.ours, &fair, 5); x.Price != h.Names[1] || x.OffersLeft != 1 {
		t.Fatalf("talk = %+v", x)
	}
	if x := say(w.ours, &fair, 6); x.Price != h.Names[1] || x.OffersLeft != 0 || x.State != "open" || *x.Lines[3].Answer != sim.Stays {
		t.Fatalf("talk = %+v", x)
	}
	if _, err := w.Offer(t.Context(), w.ours, ad.ID, &fair, key(7)); !errors.Is(err, ErrTalkOver) {
		t.Errorf("err = %v", err)
	}
	// Nobody else hears any of that, and has the own talk.
	if x := w.reads(w.rival, ad.ID); x.Talk != nil || x.Price != ad.Price {
		t.Errorf("the rival reads %+v", x)
	}
	rude := h.Rude - sim.Euro
	if x := say(w.rival, &rude, 8); x.State != "over" || x.Price != ad.Price || x.Lines[1].Words != "I do not think that you two would be happy together. Goodbye." {
		t.Errorf("talk = %+v", x)
	}
	// The price is that of the own talk.
	if _, err := w.BuyUsed(t.Context(), w.ours, ad.ID, ad.Price, "Rosa", key(9)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("err = %v", err)
	}
	before := w.cash()
	id, err := w.BuyUsed(t.Context(), w.ours, ad.ID, h.Names[1], "Rosa", key(10))
	must(t, err)
	if again, err := w.BuyUsed(t.Context(), w.ours, ad.ID, h.Names[1], "Rosa", key(10)); err != nil || again != id {
		t.Errorf("again = %d, %v", again, err)
	}
	if paid := before - w.cash(); paid != h.Names[1] {
		t.Errorf("paid %d", paid)
	}
	if _, err := w.Offer(t.Context(), w.rival, ad.ID, nil, key(11)); !errors.Is(err, ErrAdGone) {
		t.Errorf("err = %v", err)
	}
	w.wantBooksInOrder()

	// An offer that is enough is a deal for exactly that amount.
	ad, secret = w.puts("hana")
	enough := secret.Haggle.Lowest + (ad.Price-secret.Haggle.Lowest)/2/sim.Euro*sim.Euro
	v, err := w.Offer(t.Context(), w.ours, ad.ID, &enough, key(12))
	must(t, err)
	if v.Talk.State != "agreed" || v.Talk.Price != min(enough, ad.Price) || v.Talk.Lines[1].Words != inEuros(enough)+". I have written that down. We have a deal." {
		t.Errorf("talk = %+v", v.Talk)
	}
	if _, err := w.Offer(t.Context(), w.ours, ad.ID, &enough, key(13)); !errors.Is(err, ErrTalkOver) {
		t.Errorf("err = %v", err)
	}
}

func wantEqual(t *testing.T, got, want any) {
	t.Helper()
	if a, b := asText(t, got), asText(t, want); a != b {
		t.Errorf("got  %s\nwant %s", a, b)
	}
}

// Two companies want the same vehicle at the same moment, on two servers.
func TestOnlyOneGetsAUsedVehicle(t *testing.T) {
	w := newWorld(t)
	for _, c := range []int64{w.ours, w.rival} {
		must(t, w.Correct(t.Context(), c, 200_000*sim.Euro, "for the test", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil }))
	}
	twin := &world{t: t, clock: w.clock, ours: w.ours, rival: w.rival, cities: w.cities}
	twin.start(w.db)
	for round := range 6 {
		ad, _ := w.puts(sim.SellerRules[round].ID)
		var wait sync.WaitGroup
		var errs [2]error
		var ids [2]int64
		for i, g := range []*Game{w.Game, twin.Game} {
			wait.Go(func() {
				ids[i], errs[i] = g.BuyUsed(t.Context(), []int64{w.ours, w.rival}[i], ad.ID, ad.Price, "Rosa", key(100+10*round+i))
			})
		}
		wait.Wait()
		if n := slices.IndexFunc(errs[:], func(err error) bool { return err == nil }); n < 0 || !errors.Is(errs[1-n], ErrAdGone) || ids[1-n] != 0 {
			t.Fatalf("%v, %v", ids, errs)
		}
	}
	if n := w.count(`SELECT count(*) FROM truck WHERE before_meters > 0`); n != 6 {
		t.Errorf("%d vehicles were sold", n)
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'vehicle'`); n != 6 {
		t.Errorf("%d were paid", n)
	}
	w.wantBooksInOrder()
}

// A used vehicle comes as it is: with its plate, its worn parts and its hidden defect, whose
// first repair is a big one, once.
func TestAUsedVehicleComesAsItIs(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ad, secret := w.puts("viktor")
	w.exec(`UPDATE used_ad SET city_id = 'berlin' WHERE id = $1`, ad.ID)
	if _, err := w.BuyUsed(t.Context(), w.ours, ad.ID, ad.Price, "Bear", key(1)); !errors.Is(err, ErrTooExpensive) {
		t.Fatalf("err = %v", err)
	}
	if n := w.count(`SELECT count(*) FROM truck WHERE before_meters > 0`) + w.count(`SELECT count(*) FROM used_ad WHERE truck_id IS NOT NULL`); n != 0 {
		t.Fatal("somebody has got it for nothing")
	}
	w.earn(200_000 * sim.Euro)
	id, err := w.BuyUsed(t.Context(), w.ours, ad.ID, ad.Price, "Bear", key(2))
	must(t, err)
	k := w.vehicle(id)
	if k.CityID == nil || *k.CityID != "berlin" || k.Driver != nil || k.Model != ad.Model || k.Name != "Bear" || *k.Plate != *ad.Plate || k.Own.Care.Way != sim.CareSelf || k.Trailer == nil || k.TrailerPlate == nil || !slices.Contains(k.Own.Care.Due, "gearbox") {
		t.Errorf("vehicle = %+v, %+v", k, k.Own)
	}
	if v := *k.Own.Value; ad.DealerPays >= ad.Price*96/100 || ad.DealerPays < ad.Price*7/10 || v > ad.DealerPays-secret.Defect.Price || v < ad.DealerPays/10 {
		t.Errorf("the dealer pays %d for one that has cost %d", v, ad.Price)
	}
	v, err := w.Care(t.Context(), w.ours, id)
	must(t, err)
	for _, p := range v.Parts {
		if p.Percent != int(secret.Conditions[p.Part]) {
			t.Errorf("%s is at %d%%, want %.0f", p.Part, p.Percent, secret.Conditions[p.Part])
		}
	}
	big := v.shop(cityShop).Jobs["gearbox"]
	wantEqual(t, v.Defect, DefectNow{"gearbox", secret.Defect.Price, "The clutch slips since the house."})
	if big.Original.Price != secret.Defect.Price || big.Cheap.Price >= big.Original.Price || big.Cheap.Price < big.Original.Price*8/10 || big.Minutes != 360 || v.ToAll < secret.Defect.Price {
		t.Errorf("job = %+v, and everything together costs %d", big, v.ToAll)
	}
	// A usual rule does not pay so much by itself.
	must(t, w.SetCare(t.Context(), w.ours, id, sim.CareRules, 0, key(3)))
	if now := w.vehicle(id).Own.Care; !slices.Equal(now.Due, []string{"gearbox"}) {
		t.Errorf("care = %+v", now)
	}

	// It is repaired at a departure. If an admin takes that trip back, it has never happened.
	must(t, w.SetDriver(t.Context(), w.ours, id, new(w.driver(w.ours, "berlin", 100))))
	order := RepairOrder{Shop: cityShop, Items: []ItemView{{"gearbox", original}}, Price: secret.Defect.Price}
	must(t, w.Repair(t.Context(), w.ours, id, order, key(4)))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "kiel"}, key(5)))
	if n := w.count(`SELECT count(*) FROM truck WHERE defect IS NOT NULL`); n != 0 {
		t.Error("the defect is still there")
	}
	var upkeep sim.Money
	w.scan(&upkeep, `SELECT upkeep FROM trip WHERE truck_id = $1`, id)
	if upkeep < secret.Defect.Price {
		t.Errorf("the trip pays %d for repairs", upkeep)
	}
	must(t, w.MoveTruck(t.Context(), id, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil }))
	if v, err := w.Care(t.Context(), w.ours, id); err != nil || v.Defect == nil || v.part("gearbox").Percent != int(secret.Conditions["gearbox"]) {
		t.Errorf("care = %+v, %v", v, err)
	}

	// At once, and only once.
	before := w.cash()
	order.IsNow = true
	must(t, w.Repair(t.Context(), w.ours, id, order, key(6)))
	if paid := before - w.cash(); paid != secret.Defect.Price {
		t.Errorf("the repair costs %d", paid)
	}
	v, err = w.Care(t.Context(), w.ours, id)
	must(t, err)
	if usual := v.shop(cityShop).Jobs["gearbox"]; v.Defect != nil || usual.Original.Price >= big.Original.Price/3 || v.part("gearbox").Percent != 100 {
		t.Errorf("care = %+v", v)
	}

	// The diary and the service book know that it had a life before.
	life, err := w.Life(t.Context(), w.ours, id)
	must(t, err)
	wantEqual(t, life.Before, LifeBefore{ad.Meters, ad.Years})
	if life.Meters != 0 || life.Badges == nil || len(life.Badges) != 0 {
		t.Errorf("life = %+v", life)
	}
	b, err := w.ServiceBook(t.Context(), w.ours, id)
	must(t, err)
	if !b.IsOld || len(b.Entries) != 1 || b.Entries[0].Price != secret.Defect.Price {
		t.Errorf("book = %+v", b)
	}
	// Selling it never pays back what it has cost.
	k = w.vehicle(id)
	if *k.Own.Value > ad.DealerPays*102/100 {
		t.Errorf("the dealer pays %d", *k.Own.Value)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

// Going back to the usual way repairs everything, also what nobody has told.
func TestTheUsualWayRepairsADefect(t *testing.T) {
	w := newWorld(t)
	w.earn(300_000 * sim.Euro)
	ad, secret := w.puts("egon")
	id, err := w.BuyUsed(t.Context(), w.ours, ad.ID, ad.Price, "Rosa", key(1))
	must(t, err)
	v, err := w.Care(t.Context(), w.ours, id)
	must(t, err)
	before := w.cash()
	must(t, w.SetCare(t.Context(), w.ours, id, sim.CareAll, v.ToAll, key(2)))
	if paid := before - w.cash(); paid != v.ToAll || paid < secret.Defect.Price {
		t.Errorf("paid %d, want %d", paid, v.ToAll)
	}
	w.exec(`UPDATE truck SET care_since = NULL WHERE id = $1`, id) // as after a departure
	must(t, w.SetCare(t.Context(), w.ours, id, sim.CareSelf, 0, key(3)))
	if v, err = w.Care(t.Context(), w.ours, id); err != nil || v.Defect != nil || v.part("engine").Percent != sim.KeptAt {
		t.Errorf("care = %+v, %v", v, err)
	}
}

// New ads come all the time, about five at once. Nobody is there twice within some days.
func TestAdsComeAndGo(t *testing.T) {
	w := newEarth(t)
	w.start(testdb.New(t))
	w.used, w.chances = rand.New(rand.NewPCG(11, 12)), true
	w.exec(`DELETE FROM game_event`)
	w.give(func(tx pgx.Tx) error { return w.startAds(t.Context(), tx) })
	sum, looks, countries, last := 0, 0, map[string]bool{}, map[string]Ad{}
	const steps = 24 * 40 // hours
	for i := range steps {
		if _, err := w.ProcessDue(t.Context()); err != nil {
			t.Fatal(err)
		}
		list, err := w.Ads(t.Context(), 1)
		must(t, err)
		var sellers []string
		for _, a := range list {
			if slices.Contains(sellers, a.Seller.Name) {
				t.Fatalf("%s sells two at once", a.Seller.Name)
			}
			sellers = append(sellers, a.Seller.Name)
			if before, ok := last[a.Seller.Name]; ok && before.ID != a.ID && a.Until-before.Until < (4*24*time.Hour).Milliseconds() {
				t.Fatalf("%s is back after %s", a.Seller.Name, time.Duration(a.Until-before.Until)*time.Millisecond)
			}
			last[a.Seller.Name] = a
			countries[a.Plate.Country] = true
			if len(a.Look.Parts) > 0 {
				looks++
			}
			if a.Until <= w.clock.now().UnixMilli() || a.NewPrice == nil || a.Price >= *a.NewPrice {
				t.Fatalf("ad = %+v", a)
			}
		}
		if len(list) < 2 || len(list) > manyAds {
			t.Fatalf("%d ads after %d hours", len(list), i)
		}
		sum += len(list)
		w.clock.advance(time.Hour)
	}
	if n := float64(sum) / steps; n < sim.AdsAtATime-1 || n > sim.AdsAtATime+1 {
		t.Errorf("%.1f ads on average", n)
	}
	if len(countries) < 4 || looks == 0 || len(last) != len(sim.SellerRules) {
		t.Errorf("ads from %v, and %d with own parts", countries, looks)
	}
	if n := w.count(`SELECT count(*) FROM used_ad`); n > 60 {
		t.Errorf("%d ads are still in the database", n)
	}
	if n := w.count(`SELECT count(*) FROM used_ad a WHERE NOT EXISTS (SELECT FROM plate p WHERE p.used_ad_id = a.id)`) + w.count(`SELECT count(*) FROM game_event WHERE kind = 'next_ad' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d ads without a plate, or more than one next ad", n)
	}
	// After a long pause, there are several at once again.
	w.clock.advance(60 * 24 * time.Hour)
	w.exec(`DELETE FROM game_event WHERE kind <> 'next_ad'`)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	if list, err := w.Ads(t.Context(), 1); err != nil || len(list) != fewAds {
		t.Errorf("%d ads, %v", len(list), err)
	}
}
