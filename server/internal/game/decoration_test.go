package game

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Every model of the rules is in the catalogue, and every part that fits one of
// them has a price.
func TestCatalogueAndPricesFitTogether(t *testing.T) {
	kinds := map[string]string{"tractor": "truck", "van": "van"}
	var models []string
	for _, m := range sim.Models {
		models = append(models, m.ID)
		if c := catalogue.ModelByID(m.ID); kinds[c.Kind] != m.Type.ID {
			t.Errorf("%s is a %s in the rules and a %s in the catalogue", m.ID, m.Type.ID, c.Kind)
		}
	}
	priced := 0
	for _, p := range catalogue.Parts() {
		isForUs := slices.ContainsFunc(p.Fits, func(m string) bool { return slices.Contains(models, m) })
		price, hasPrice := partPrices[p.ID]
		if isForUs != hasPrice || hasPrice && (price < 10*sim.Euro || price > 5_000*sim.Euro) {
			t.Errorf("%s costs %d", p.ID, price)
		}
		if hasPrice {
			priced++
		}
	}
	if priced != len(partPrices) {
		t.Errorf("%d prices for %d parts", len(partPrices), priced)
	}
}

func parts(pairs ...string) map[string]*string {
	m := map[string]*string{}
	for i := 0; i < len(pairs); i += 2 {
		if m[pairs[i]] = nil; pairs[i+1] != "" {
			m[pairs[i]] = &pairs[i+1]
		}
	}
	return m
}

func TestDecorate(t *testing.T) {
	w := newWorld(t)
	step := 0
	// change checks that the preview, the bill and the result agree.
	change := func(in NewLook, want sim.Money) *TruckView {
		t.Helper()
		step++
		before := w.cash()
		price, err := w.PriceLook(t.Context(), w.ours, 1, in)
		must(t, err)
		if w.cash() != before {
			t.Error("trying something costs money")
		}
		must(t, w.Decorate(t.Context(), w.ours, 1, in, key(step)))
		must(t, w.Decorate(t.Context(), w.ours, 1, in, key(step))) // a double click
		if price != want || before-w.cash() != want {
			t.Errorf("step %d: %d in the preview, and %d paid, want %d", step, price, before-w.cash(), want)
		}
		return w.view(1)
	}
	if k := w.view(1); k.Model != "bozena" || len(k.Look.Parts)+len(k.Look.Paint) != 0 || k.Look.Sign != "" {
		t.Errorf("look = %+v, want the standard one", k.Look)
	}
	k := change(NewLook{"Božena II", catalogue.Look{Parts: parts("mascot", "mascot-dog", "horns", "horns-twin", "exhaust", "exhaust-stack"), Sign: " Karel  & Co. "}}, 305*sim.Euro)
	if k.Name != "Božena II" || k.Look.Sign != "Karel & Co." || len(k.Look.Parts) != 2 || *k.Look.Parts["mascot"] != "mascot-dog" {
		t.Errorf("vehicle = %+v", k)
	}
	others, err := w.Trucks(t.Context(), w.rival, 1)
	if err != nil || others[0].Name != "Božena II" || others[0].Look.Sign != "Karel & Co." || *others[0].Look.Parts["horns"] != "horns-twin" {
		t.Errorf("others see %+v, %v", others, err)
	}
	// One new part and two colours. The dog stays, and the horns go for free.
	k = change(NewLook{"Božena II", catalogue.Look{Parts: parts("mascot", "mascot-dog", "visor", "visor-dark"), Paint: map[string]string{"main": "#112233", "rims": "#445566"}}}, 400*sim.Euro)
	if len(k.Look.Parts) != 2 || len(k.Look.Paint) != 2 || k.Look.Sign != "" {
		t.Errorf("look = %+v", k.Look)
	}
	// Only the colours again, and then everything as it was: that is paint, too.
	change(NewLook{"Božena II", catalogue.Look{Parts: k.Look.Parts, Paint: map[string]string{"main": "#112233"}}}, 250*sim.Euro)
	k = change(NewLook{"Božena", catalogue.Look{Paint: map[string]string{"main": "#112233"}}}, 0)
	if len(k.Look.Parts) != 0 {
		t.Errorf("look = %+v", k.Look)
	}
	change(NewLook{Name: "Božena"}, 250*sim.Euro)
	if lines := w.lines("decoration"); len(lines) != 4 || lines[3].Amount != -305*sim.Euro || *lines[3].Vehicle != "Božena" {
		t.Errorf("statement = %+v", lines)
	}

	// On the road it is possible, too, and without money only what is free.
	w.dispatch(keyA)
	w.earn(-w.cash())
	change(NewLook{Name: "Without a cent", Look: catalogue.Look{Sign: "Still here"}}, 0)
	dog := NewLook{"Dog", catalogue.Look{Parts: parts("mascot", "mascot-dog")}}
	if err := w.Decorate(t.Context(), w.ours, 1, dog, key(50)); !errors.Is(err, ErrTooExpensive) || w.view(1).Name != "Without a cent" {
		t.Errorf("a dog without money: %v, %+v", err, w.view(1))
	}
	if err := w.Decorate(t.Context(), w.rival, 1, dog, key(51)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the truck of another company: %v", err)
	}
	if _, err := w.PriceLook(t.Context(), w.rival, 1, dog); !errors.Is(err, ErrNotFound) {
		t.Errorf("the price for another company: %v", err)
	}
	if err := w.Decorate(t.Context(), w.ours, 1, NewLook{"Dog", catalogue.Look{Parts: parts("tank", "")}}, key(52)); err != error(Invalid("the vehicle needs something here: Tank")) {
		t.Errorf("without a tank: %v", err)
	}
	w.wantBooksInOrder()
}

// Two changes at the same moment that together cost too much.
func TestDecorationsAtTheSameTime(t *testing.T) {
	w := newWorld(t)
	w.earn(1_200*sim.Euro - w.cash())
	var wg sync.WaitGroup
	errs := make([]error, 6)
	for i := range errs {
		look := catalogue.Look{Parts: parts("horns", []string{"horns-train", "horns-twin"}[i%2], "bullbar", []string{"bullbar-low", "bullbar-full"}[i%2])}
		wg.Go(func() { errs[i] = w.Decorate(t.Context(), w.ours, 1, NewLook{"Rosa", look}, key(i)) })
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil && !errors.Is(err, ErrTooExpensive) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	if w.cash() < 0 || w.cash() == 1_200*sim.Euro {
		t.Errorf("balance %d", w.cash())
	}
	w.wantBooksInOrder()
}

func TestSignText(t *testing.T) {
	for _, tc := range []struct{ in, want string }{ // an empty wish is an error
		{"Božena", "Božena"}, {"  Old   Rosa ", "Old Rosa"}, {"Лена 2", "Лена 2"}, {"雷鳥", "雷鳥"}, {"Müller & Söhne", "Müller & Söhne"}, {"No. 7 (fast!)", "No. 7 (fast!)"},
		{"Jose\u0301", "Jose\u0301"}, {"No\u0300\u0301\u0302\u0303", ""}, {"", ""}, {"   ", ""}, {strings.Repeat("x", 24), strings.Repeat("x", 24)}, {strings.Repeat("x", 25), ""},
		{"a\nb", "a b"}, {"a\x00b", ""}, {"\u202eabc", ""}, {"\u200babc", ""}, {"<b>hi</b>", ""}, {"smile 😀", ""}, {"\u0301abc", "\u0301abc"},
	} {
		got, err := vehicleName(tc.in)
		if got != tc.want || (err == nil) != (tc.want != "") {
			t.Errorf("%q = %q, %v, want %q", tc.in, got, err, tc.want)
		}
	}
	if got, err := signText("", "sign", 0); got != "" || err != nil {
		t.Errorf("no sign = %q, %v", got, err)
	}
}

func TestAdminResetsALook(t *testing.T) {
	w := newWorld(t)
	look := catalogue.Look{Parts: parts("mascot", "mascot-dog"), Paint: map[string]string{"main": "#112233"}, Sign: "Bad words"}
	must(t, w.Decorate(t.Context(), w.ours, 1, NewLook{"Worse words", look}, key(1)))
	var said []VehicleLook
	reset := func(id int64, what ResetLook) error {
		_, err := w.ResetVehicle(t.Context(), id, what, func(_ pgx.Tx, v VehicleLook) error { said = append(said, v); return nil })
		return err
	}
	must(t, reset(1, ResetLook{Name: true, Sign: true}))
	k := w.view(1)
	if k.Name != "Božena" || k.Look.Sign != "" || len(k.Look.Parts) != 1 || len(k.Look.Paint) != 1 {
		t.Errorf("vehicle = %+v, want the paid things to stay", k)
	}
	must(t, reset(1, ResetLook{Name: true, Sign: true})) // nothing left to do, so nothing in the log
	must(t, reset(1, ResetLook{Look: true}))
	if k = w.view(1); len(k.Look.Parts)+len(k.Look.Paint) != 0 || k.Name != "Božena" {
		t.Errorf("vehicle = %+v", k)
	}
	if len(said) != 2 || said[0].Before.Name != "Worse words" || said[0].Before.Look.Sign != "Bad words" || said[0].Company.ID != w.ours || said[1].After.Look.Parts == nil {
		t.Errorf("log = %+v", said)
	}
	w.earn(50_000 * sim.Euro)
	id := w.acquire("buy", "regional", 2)
	must(t, reset(id, ResetLook{Name: true}))
	if k = w.view(id); k.Name != "Vltan Rovina" {
		t.Errorf("vehicle = %+v, want the name of the model", k)
	}
	if err := reset(1, ResetLook{}); err != error(Invalid("choose what to reset")) {
		t.Errorf("nothing chosen: %v", err)
	}
	if err := reset(999, ResetLook{Name: true}); !errors.Is(err, ErrNotFound) {
		t.Errorf("no vehicle: %v", err)
	}
}
