package game

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestNameSignAndLookOfACarrier(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "vienna-airport", sim.Plane.Models[0].Price, key(1))
	w.ok(err)
	c := func() CarrierView { return w.air().Carriers[0] }
	if x := c(); x.Name != nil || !strings.HasPrefix(x.Sign, "OE-") || x.IsOwnSign || x.Home != "vienna-airport" || x.Look.Main != sim.Plane.Look.Usual.Main {
		t.Fatalf("a new plane = %+v", x)
	}
	usual := c().Sign
	look := sim.CarrierLook{Main: "#112233", Second: "#445566", Scheme: "wave", Extras: []string{"flag-tail", "nose-stripe"}}
	cash := w.cash()
	for range 2 {
		w.ok(w.SetCarrierLook(ctx, w.ours, id, new("  Vlaštovka "), look, 1_650*sim.Euro, key(2)))
	}
	if x := c(); x.Name == nil || *x.Name != "Vlaštovka" || x.Look.Scheme != "wave" || !slices.Equal(x.Look.Extras, []string{"nose-stripe", "flag-tail"}) || w.cash() != cash-1_650*sim.Euro {
		t.Errorf("painted = %+v for %d", x, cash-w.cash())
	}
	bad := func(change func(*sim.CarrierLook)) sim.CarrierLook { l := look; change(&l); return l }
	for _, tc := range []struct {
		name  string
		as    *string
		look  sim.CarrierLook
		price sim.Money
		want  string
	}{
		{"for another price", nil, look, 5, ErrOtherPrice.Error()},
		{"a colour that is none", nil, bad(func(l *sim.CarrierLook) { l.Main = "red" }), 0, "a colour is written"},
		{"a pattern that does not exist", nil, bad(func(l *sim.CarrierLook) { l.Scheme = "dots" }), 0, "a pattern from the list"},
		{"an extra of a boat", nil, bad(func(l *sim.CarrierLook) { l.Extras = []string{"flowers"} }), 0, "only from the list"},
		{"an extra twice", nil, bad(func(l *sim.CarrierLook) { l.Extras = []string{"flag-tail", "flag-tail"} }), 0, "only once"},
		{"a name that is too long", new(strings.Repeat("a", 25)), look, 0, "the name needs"},
	} {
		if err := w.SetCarrierLook(ctx, w.ours, id, tc.as, tc.look, tc.price, key(50)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	if err := w.SetCarrierLook(ctx, w.rival, id, nil, look, 0, key(51)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival paints our plane: %v", err)
	}
	w.ok(w.SetCarrierLook(ctx, w.ours, id, nil, bad(func(l *sim.CarrierLook) { l.Extras = []string{} }), 0, key(3)))
	if x := c(); x.Name != nil || len(x.Look.Extras) != 0 {
		t.Errorf("without a name and extras = %+v", x)
	}

	// The sign.
	cash = w.cash()
	for range 2 {
		w.ok(w.SetCarrierSign(ctx, w.ours, id, "nvt", PlatePrice, key(4)))
	}
	w.ok(w.SetCarrierSign(ctx, w.ours, id, "NVT", PlatePrice, key(5))) // it is there already
	if x := c(); x.Sign != "OE-NVT" || !x.IsOwnSign || w.cash() != cash-PlatePrice {
		t.Errorf("sign = %q for %d", x.Sign, cash-w.cash())
	}
	for text, want := range map[string]string{"AB": "3 letters", "A1B": "3 letters", "SEX": ErrBadSign.Error(), "SOS": ErrBadSign.Error()} {
		if err := w.SetCarrierSign(ctx, w.ours, id, text, PlatePrice, key(52)); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", text, err)
		}
	}
	other, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "vienna-airport", sim.Plane.Models[0].Price, key(6))
	w.ok(err)
	if err := w.SetCarrierSign(ctx, w.ours, other, "NVT", PlatePrice, key(7)); !errors.Is(err, ErrSignTaken) {
		t.Errorf("the same sign twice: %v", err)
	}
	w.ok(w.SetCarrierSign(ctx, w.ours, id, "", 0, key(8)))
	if x := c(); x.Sign != usual || x.IsOwnSign {
		t.Errorf("the usual sign = %q, want %q", x.Sign, usual)
	}
	w.gift(w.ours, 200_000*sim.Euro)
	boat := w.buysBoat(dresden)
	if err := w.SetCarrierSign(ctx, w.ours, boat, "123", PlatePrice, key(9)); err == nil || !strings.Contains(err.Error(), "boat") {
		t.Errorf("another number for a boat: %v", err)
	}
	if f, err := w.Finance(ctx, w.ours); err != nil || f.Transactions[2].Kind != "carrier" || !slices.ContainsFunc(f.Transactions, func(x Transaction) bool {
		return x.Kind == "plate" && *x.Line == "air" && *x.What == "OE-NVT"
	}) {
		t.Errorf("the bank says %+v, %v", f.Transactions, err)
	}
	w.wantBooksInOrder()
}

// A diary follows from the trips, also that of a carrier from before there were any.
func TestDiaryOfACarrier(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, o, departs := w.plannedTrain()
	life := func() CarrierLife { t.Helper(); v, err := w.CarrierLife(ctx, w.ours, id); w.ok(err); return v }
	if v := life(); v.Trips != 0 || v.First != nil || v.BestMonth != nil || len(v.Latest) != 0 || len(v.Diary) != 1 || v.Diary[0].Kind != "bought" || v.BoughtFor != sim.Train.Models[0].Price || v.Spent == 0 {
		t.Errorf("before the first trip = %+v", v)
	}
	if _, err := w.CarrierLife(ctx, w.rival, id); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival reads our diary: %v", err)
	}
	w.waitUntil(departs)
	for w.rail(w.ours).Carriers[0].Trip != nil {
		w.waitUntil(w.clock.now().Add(time.Minute).UnixMilli())
	}
	v := life()
	cost := w.count(`SELECT cost FROM carrier_trip`)
	x := v.First
	if v.Trips != 1 || v.Meters != w.rail(w.ours).Meters || v.Loads != 4 || v.Tonnes != 4*o.Tonnes || v.Earned != 0 || v.Expected != o.Pay || v.Spent != sim.Money(cost)+400*sim.Euro || x == nil || x.Cost != v.Spent || *x.Emergency != "locomotive" || *x.Choice != "wait" {
		t.Fatalf("after the first trip = %+v, %+v", v, x)
	}
	hours := time.Duration(v.MovedMs * int64(time.Millisecond)).Hours()
	waits := ms(x.DelayMs).Hours() * 4
	if want := float64(v.Meters) / 1000 / hours; want < 60 || want > 90 || waits < 3 || waits > 6 {
		t.Errorf("%.1f km/h, and it has waited for %.1f hours", want, waits)
	}
	kinds := func(v CarrierLife) (list []string) {
		for _, n := range v.Diary {
			list = append(list, n.Kind)
		}
		return list
	}
	if got := kinds(v); !slices.Equal(got, []string{"bought", "firstEmergency", "firstTrip", "longestDelay"}) {
		t.Errorf("the diary has %v", got)
	}
	w.ok(w.HireTrucks(ctx, w.ours, ids(w.rail(w.ours).Orders[0], "inFarStore"), 4*o.Hire.Last.Price, key(1)))
	w.waitUntil(*w.rail(w.ours).Orders[0].Items[0].ArrivesAt)
	before := life()
	if before.Earned != o.Pay || before.Expected != 0 || before.BestMonth == nil || before.BestMonth.Profit != o.Pay-before.Spent {
		t.Errorf("after the order = %+v, %+v", before, before.BestMonth)
	}

	// The same for one from an earlier version, and with many trips.
	sign := w.rail(w.ours).Carriers[0].Sign
	w.exec(`UPDATE carrier SET sign = NULL`)
	w.exec(`UPDATE carrier_trip SET meters = NULL, moved_ms = NULL, loads = NULL, freight = NULL`)
	w.again(LinesTest)
	if got := life(); asJSON(got) != asJSON(before) || w.rail(w.ours).Carriers[0].Sign != sign {
		t.Errorf("after an update = %s\nwant %s", asJSON(got), asJSON(before))
	}
	w.exec(`INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters, moved_ms, loads, freight)
		SELECT carrier_id, to_stop, from_stop, 'done', departs_at + n * interval '1 day', drive_ms, unload_ms, arrives_at + n * interval '1 day', 0, cost, meters, moved_ms, 0, 0 FROM carrier_trip, generate_series(1, 20) n`)
	v = life()
	if v.Trips != 21 || len(v.Latest) != 10 || v.Latest[0].ArrivedAt <= v.Latest[1].ArrivedAt || v.Heaviest.ID != x.ID || v.Meters != 21*before.Meters {
		t.Errorf("after 21 trips = %+v", v)
	}
	if got := kinds(v); !slices.Contains(got, "trips") || !slices.Contains(got, "km") || slices.Contains(got, "longestDelay") && got[0] != "bought" {
		t.Errorf("the diary has %v", got)
	}
}
