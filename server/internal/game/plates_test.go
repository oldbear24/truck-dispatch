package game

import (
	"errors"
	"math/rand/v2"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The usual form of each country. Real ones look like this, too.
var plateForms = map[string]*regexp.Regexp{
	"DE": regexp.MustCompile(`^[A-ZÖÜ]{1,3} [A-Z]{1,2} [1-9][0-9]{1,3}$`),
	"CZ": regexp.MustCompile(`^[1-9][ABCHJLMPTU][0-9] [0-9]{4}$`),
	"PL": regexp.MustCompile(`^[A-Z]{2} [0-9]{4}[0-9A-Z]$`),
	"SK": regexp.MustCompile(`^[A-Z]{2} [0-9]{3}[A-Z]{2}$`),
	"AT": regexp.MustCompile(`^[A-Z] [1-9][0-9]{2,3} [A-Z]{1,2}$`),
	"FI": regexp.MustCompile(`^[A-Z]{3}-[1-9][0-9]{2}$`),
}

func TestUsualPlates(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 1))
	seen := map[string]bool{}
	n, without := 0, 0
	for _, c := range StartCities {
		if c.Country == "FI" {
			without++ // its letters say nothing about the place
		}
		if (registration[c.ID] == "") != (c.Country == "FI") || plateForms[c.Country] == nil {
			t.Errorf("%s in %s has no beginning for its plates", c.ID, c.Country)
			continue
		}
		for range 2_000 {
			p := usualPlate(rng, c.Country, c.ID)
			n++
			seen[plain(p.Text)] = true
			if p.Country != c.Country || !plateForms[c.Country].MatchString(p.Text) || len([]rune(plain(p.Text))) > 8 || !strings.Contains(strings.Fields(p.Text)[0], registration[c.ID]) {
				t.Fatalf("%s: %+v", c.ID, p)
			}
			// "1A8 8123" has it, too, although there is a space between.
			if all := plain(p.Text); containsAny(all, []string{"14", "18", "88"}) || containsAny(likeLetters.Replace(all), refusedWords) {
				t.Fatalf("nobody should get %s", p.Text)
			}
			if _, rest, _ := strings.Cut(p.Text, " "); regexp.MustCompile(`\b(HJ|KZ|NS|SA|SS)\b`).MatchString(rest) || strings.HasPrefix(p.Text, "N S") || strings.HasPrefix(p.Text, "S S") {
				t.Fatalf("nobody should get %s", p.Text)
			}
		}
	}
	if len(registration)+without != len(StartCities) || len(seen) < n*9/10 {
		t.Errorf("%d beginnings for %d cities, or only %d different ones of %d", len(registration), len(StartCities), len(seen), n)
	}
}

func TestOwnTextsOfPlates(t *testing.T) {
	for text, want := range map[string]string{" bozena1 ": "BOZENA1", "ABC": "ABC", "12345678": "12345678", "KISS": "KISS", "BOSS": "BOSS", "HANS": "HANS", "USA": "USA"} {
		if got, err := ownPlate(text); got != want || err != nil {
			t.Errorf("%q becomes %q, %v, want %q", text, got, err, want)
		}
	}
	for _, text := range []string{"", "AB", "ABCDEFGHI", "BO ENA", "BO-ENA", "BOŽENA", "Ä11", "A\nBC", "🚚🚚🚚"} {
		if _, err := ownPlate(text); !errors.Is(err, errPlateText) {
			t.Errorf("%q: %v", text, err)
		}
	}
	for _, text := range []string{"SS1", "1SS", "HJ18", "H1TL3R", "NAZI", "N4ZI99", "XX88", "88888", "AH18", "SA99", "fuck", "FUCKYOU", "KURWA1", "KKK"} {
		if _, err := ownPlate(text); !errors.Is(err, ErrBadPlate) {
			t.Errorf("%q: %v", text, err)
		}
	}
}

// plates returns those of everything that a company has, as it sees them.
func (w *world) plates(company int64) (list []string) {
	w.t.Helper()
	add := func(p *Plate) {
		if p == nil {
			w.t.Fatal("something has no plate")
		}
		list = append(list, p.Country+" "+p.Text)
	}
	trucks, err := w.Trucks(w.t.Context(), company)
	must(w.t, err)
	for _, k := range trucks {
		if k.CompanyID == company {
			add(k.Plate)
		}
	}
	trailers, err := w.Trailers(w.t.Context(), company)
	must(w.t, err)
	for _, r := range trailers {
		add(r.Plate)
	}
	for _, s := range w.serviceTrucks(company) {
		add(s.Plate)
	}
	return list
}

// Everything has a plate from the first moment on, also what is from before there were any.
func TestEverythingHasAPlate(t *testing.T) {
	w := newWorld(t)
	w.earn(300_000 * sim.Euro)
	w.exec(`DELETE FROM plate`)
	w.start(w.db) // the update
	first := w.plates(w.ours)
	if len(first) != 2 { // Božena and her trailer
		t.Fatalf("plates = %v", first)
	}
	w.acquire("lease", "regional", 1)
	w.acquire("buy", "van", 2)
	if _, err := w.AcquireTrailer(t.Context(), w.ours, TrailerPurchase{sim.Tipper, "buy"}, key(3)); err != nil {
		t.Fatal(err)
	}
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	w.stands(1, sim.Workshop, 3)
	w.found("New Trans", "hamburg")
	all := w.plates(w.ours)
	if len(all) != 8 {
		t.Errorf("plates = %v", all)
	}
	for _, p := range all {
		if !strings.HasPrefix(p, "CZ ") || p[4] != 'A' {
			t.Errorf("a vehicle from Prague has %s", p)
		}
	}
	if list := w.plates(3); len(list) != 3 || !strings.HasPrefix(list[0], "DE HH ") {
		t.Errorf("a company from Hamburg has %v", list)
	}
	if n := w.count(`SELECT (SELECT count(*) FROM truck) + (SELECT count(*) FROM trailer) + (SELECT count(*) FROM service_truck) - (SELECT count(*) FROM plate)`); n != 0 {
		t.Errorf("%d are missing", n)
	}
	// They follow from the vehicle, so they would be the same again.
	w.exec(`DELETE FROM plate`)
	w.rng, w.own = nil, nil // whoever needs luck crashes
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.givePlates(t.Context(), tx, 0) }))
	if again := w.plates(w.ours); !slices.Equal(again, all) {
		t.Errorf("plates = %v, and before %v", again, all)
	}
}

func TestOwnPlate(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	w.stands(1, sim.Workshop, 1)
	helper := w.serviceTrucks(w.ours)[0].ID
	trailers, err := w.Trailers(t.Context(), w.ours)
	must(t, err)
	before, cash := w.plates(w.ours), w.cash()
	taken := plain(strings.SplitN(before[0], " ", 2)[1]) // that of our truck, without spaces
	set := func(k int, of PlateOf, id int64, text string, price sim.Money) error {
		return w.SetPlate(t.Context(), w.ours, of, id, text, price, key(k))
	}
	if err := set(4, PlateOfTrailer, trailers[0].ID, taken, PlatePrice); !errors.Is(err, ErrPlateTaken) {
		t.Errorf("one like a usual one: %v", err)
	}
	for range 2 {
		must(t, set(1, PlateOfTruck, 1, "bozena1", PlatePrice))
	}
	must(t, set(2, PlateOfTruck, 1, "BOZENA1", PlatePrice)) // it is there already
	if k := w.asRival(); k.Plate.Text != "BOZENA1" || k.Plate.Country != "CZ" || k.TrailerPlate == nil || w.cash() != cash-PlatePrice {
		t.Errorf("a rival sees %+v, and it has cost %d", k.Plate, cash-w.cash())
	}
	if l := w.lines("plate"); len(l) != 1 || l[0].Amount != -PlatePrice || *l[0].What != "BOZENA1" || *l[0].Vehicle != "Božena" || l[0].Parts["decoration"] != -int(PlatePrice) {
		t.Errorf("statement = %+v", l)
	}
	for name, tc := range map[string]struct{ err, want error }{
		"the same as another one":  {w.SetPlate(t.Context(), w.rival, PlateOfTruck, 2, "Bozena1", PlatePrice, key(3)), ErrPlateTaken},
		"another price":            {set(5, PlateOfTruck, 1, "BOZENA2", PlatePrice-1), ErrOtherPrice},
		"a price for nothing":      {set(6, PlateOfTruck, 1, "", PlatePrice), ErrOtherPrice},
		"a truck of somebody else": {set(7, PlateOfTruck, 2, "BOZENA2", PlatePrice), ErrNotFound},
		"a trailer that is none":   {set(8, PlateOfTrailer, 999, "BOZENA2", PlatePrice), ErrNotFound},
		"a bad word":               {set(9, PlateOfTruck, 1, "NAZI", PlatePrice), ErrBadPlate},
	} {
		if !errors.Is(tc.err, tc.want) {
			t.Errorf("%s: %v, want %v", name, tc.err, tc.want)
		}
	}
	must(t, set(10, PlateOfTrailer, trailers[0].ID, "HANGER1", PlatePrice))
	must(t, set(11, PlateOfServiceTruck, helper, "HELP112", PlatePrice))
	if k := w.asRival(); k.TrailerPlate.Text != "HANGER1" || w.serviceTrucks(w.ours)[0].Plate.Text != "HELP112" || w.cash() != cash-3*PlatePrice {
		t.Errorf("trailer = %+v, service truck = %+v, and all of it has cost %d", k.TrailerPlate, w.serviceTrucks(w.ours)[0].Plate, cash-w.cash())
	}
	// Back to the usual ones, which are the same as before.
	must(t, set(12, PlateOfTruck, 1, "", 0))
	must(t, set(13, PlateOfTrailer, trailers[0].ID, "", 0))
	must(t, set(14, PlateOfServiceTruck, helper, "", 0))
	if now := w.plates(w.ours); !slices.Equal(now, before) || w.cash() != cash-3*PlatePrice {
		t.Errorf("plates = %v, want %v", now, before)
	}
	must(t, w.SetPlate(t.Context(), w.rival, PlateOfTruck, 2, "BOZENA1", PlatePrice, key(15))) // free again
	w.earn(-w.cash() + PlatePrice - 1)
	if err := set(16, PlateOfTruck, 1, "MONEY1", PlatePrice); !errors.Is(err, ErrTooExpensive) || w.plates(w.ours)[0] != before[0] {
		t.Errorf("without money: %v, %v", err, w.plates(w.ours)[0])
	}
	w.wantBooksInOrder()
}

// Somebody has an own text that is the usual plate of a vehicle which comes later.
func TestUsualPlateIsTaken(t *testing.T) {
	w := newWorld(t)
	next := w.count(`SELECT last_value + is_called::int FROM truck_id_seq`)
	first := w.plateTries(PlateOfTruck, int64(next), "prague")()
	must(t, w.SetPlate(t.Context(), w.rival, PlateOfTruck, 2, plain(first.Text), PlatePrice, key(1)))
	w.earn(100_000 * sim.Euro)
	id := w.acquire("lease", "regional", 2)
	if p := w.as(w.ours, id).Plate; id != int64(next) || p.Text == first.Text || !plateForms["CZ"].MatchString(p.Text) {
		t.Errorf("truck %d has %+v, and the first try is %+v", id, p, first)
	}
}

func TestTwoWantTheSamePlate(t *testing.T) {
	w := newWorld(t)
	other, err := New(t.Context(), w.db, w.router, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	var wg sync.WaitGroup
	var mu sync.Mutex
	got := 0
	for i := range 6 {
		wg.Go(func() {
			err := []*Game{w.Game, other}[i%2].SetPlate(t.Context(), []int64{w.ours, w.rival}[i%2], PlateOfTruck, int64(1+i%2), "TOMAS1", PlatePrice, key(20+i))
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				got++
			} else if !errors.Is(err, ErrPlateTaken) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'plate'`); n != 1 || got != 3 { // the winner has asked three times
		t.Errorf("%d times paid, and it worked %d times", n, got)
	}
	w.wantBooksInOrder()
}

func TestAdminTakesAPlateBack(t *testing.T) {
	w := newWorld(t)
	before, cash := w.plates(w.ours), w.cash()
	must(t, w.SetPlate(t.Context(), w.ours, PlateOfTruck, 1, "RUDE1", PlatePrice, key(1)))
	var said PlateReset
	company, err := w.ResetPlate(t.Context(), "rude 1", func(_ pgx.Tx, r PlateReset) error { said = r; return nil })
	if must(t, err); company != w.ours || said.Of != PlateOfTruck || said.ID != 1 || said.Before != "RUDE1" || "CZ "+said.After != before[0] || w.plates(w.ours)[0] != before[0] || w.cash() != cash-PlatePrice {
		t.Errorf("it was %+v of company %d, and now %v", said, company, w.plates(w.ours))
	}
	nothing := func(pgx.Tx, PlateReset) error { t.Error("nothing should happen"); return nil }
	var inv Invalid
	if _, err := w.ResetPlate(t.Context(), said.After, nothing); !errors.As(err, &inv) {
		t.Errorf("a usual one: %v", err)
	}
	if _, err := w.ResetPlate(t.Context(), "NOBODY", nothing); !errors.Is(err, ErrNotFound) {
		t.Errorf("one that does not exist: %v", err)
	}
}
