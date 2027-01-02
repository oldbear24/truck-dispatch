package game

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) wagons(kind sim.WagonKind) WagonView {
	w.t.Helper()
	list := w.rail(w.ours).Wagons
	return list[slices.IndexFunc(list, func(v WagonView) bool { return v.Kind == kind })]
}

// Own wagons go along by themselves, save their rent, and stand at the other end then.
func TestOwnWagons(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	const prague = "prague-uhrineves"
	id, o, loads := w.loadedTrain()
	kind := *o.Wagon
	rule, _ := sim.WagonByKind(kind)
	at := w.rail(w.ours).Departures[0]
	before, err := w.QuoteCarrier(ctx, w.ours, id, leaves(loads, at))
	w.ok(err)
	if len(before.Wagons) != 1 || before.Wagons[0] != (WagonPlan{kind, 0, 4, 0}) || before.Places != nil || before.Balance != nil {
		t.Fatalf("wagons = %+v", before.Wagons)
	}

	for _, tc := range []struct {
		name, line string
		kind       sim.WagonKind
		stop       string
		count      int
		price      sim.Money
		want       string
	}{
		{"for a plane", "air", kind, prague, 1, rule.Price, "from the list"}, {"a kind that there is not", "rail", "tank", prague, 1, 1, "from the list"}, {"at another stop", "rail", kind, dresden, 1, rule.Price, "from the list"},
		{"none", "rail", kind, prague, 0, 0, "at least one"}, {"another price", "rail", kind, prague, 2, rule.Price, ErrOtherPrice.Error()}, {"too many", "rail", kind, prague, 121, 121 * rule.Price, "at least one"},
	} {
		if err := w.BuyWagons(ctx, w.ours, tc.line, tc.kind, tc.stop, tc.count, tc.price, key(50)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.BuyWagons(ctx, w.ours, "rail", kind, o.From, 3, 3*rule.Price, key(1)))
	}
	if v := w.wagons(kind); w.cash() != cash-3*rule.Price || v.Here[o.From] != 3 || v.Here[o.To] != 0 || v.Away != 0 || v.Most != 117 || v.PaysAfter != 200 || v.Useful != 20 || v.PaysMs/86_400_000 != 68 || v.Worth != rule.Value(rule.Price, 0) {
		t.Fatalf("wagons = %+v for %d", v, cash-w.cash())
	}

	// Three of four loads stand on own ones.
	p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(loads, at))
	w.ok(err)
	if p.Wagons[0] != (WagonPlan{kind, 3, 1, 3 * rule.Saves}) || p.Cost != before.Cost-3*rule.Saves || p.Way.option("goods").Cost != before.Way.option("goods").Cost-3*rule.Saves {
		t.Errorf("with own ones: %+v, %d instead of %d", p.Wagons, p.Cost, before.Cost)
	}
	plan := func(k int) {
		t.Helper()
		_, err := w.PlanCarrierTrip(ctx, w.ours, id, leaves(loads, at), p.Cost, key(k))
		w.ok(err)
	}
	plan(2)
	if x := w.rail(w.ours).Carriers[0].Trip; len(x.Wagons) != 1 || x.Wagons[0] != p.Wagons[0] {
		t.Errorf("the trip has %+v, and the quote had %+v", x.Wagons, p.Wagons)
	}
	if v := w.wagons(kind); v.Here[o.From] != 0 || v.Away != 3 || v.Worth != 0 {
		t.Errorf("with a plan: %+v", v)
	}
	if _, err := w.QuoteWagonSale(ctx, w.ours, "rail", kind, o.From, 1); err == nil || !strings.Contains(err.Error(), "only 0 of them stand free") {
		t.Errorf("sold from under the train: %v", err)
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(3)))
	if v := w.wagons(kind); v.Here[o.From] != 3 || v.Away != 0 {
		t.Errorf("without the plan: %+v", v)
	}
	plan(4)
	w.luck = luckIs(false, 0.5)
	w.waitUntil(p.DepartsAt)
	for i := 0; w.rail(w.ours).Carriers[0].Trip != nil; i++ {
		if i > 500 {
			t.Fatal("it never arrives")
		}
		w.waitUntil(w.clock.now().Add(5 * time.Minute).UnixMilli())
	}
	if v := w.wagons(kind); v.Here[o.To] != 3 || v.Here[o.From] != 0 || v.Away != 0 {
		t.Errorf("at the other end: %+v", v)
	}

	// The dealer takes them back, and nobody gains anything by it.
	price, err := w.QuoteWagonSale(ctx, w.ours, "rail", kind, o.To, 2)
	w.ok(err)
	cash = w.cash()
	if err := w.SellWagons(ctx, w.ours, "rail", kind, o.To, 2, price+1, key(51)); err == nil {
		t.Error("sold for another price")
	}
	if err := w.SellWagons(ctx, w.rival, "rail", kind, o.To, 2, price, key(52)); err == nil {
		t.Error("the rival sells our wagons")
	}
	for range 2 {
		w.ok(w.SellWagons(ctx, w.ours, "rail", kind, o.To, 2, price, key(5)))
	}
	if v := w.wagons(kind); price >= 2*rule.Price || price < rule.Price || w.cash() != cash+price || v.Here[o.To] != 1 {
		t.Errorf("sold for %d, and %+v is left", price, v)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// The server places the loads of a plane best, and a bad order of the player burns more fuel.
func TestBalanceOfAPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	w.ok(err)
	var offers []LineOrderView
	for _, o := range w.air().Offers {
		if o.From == "prague-airport" && len(offers) < 2 {
			offers = append(offers, o)
		}
	}
	w.exec(`UPDATE line_order SET loads = 2, tonnes = CASE WHEN id = $1 THEN 0.3 ELSE 1.2 END WHERE id = ANY ($2)`, offers[0].ID, []int64{offers[0].ID, offers[1].ID})
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	for i, o := range offers {
		w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(10+i)))
	}
	var light, heavy []int64
	for _, o := range w.air().Orders {
		if list := ids(o, "atCustomer"); o.ID == offers[0].ID {
			light = list
		} else {
			heavy = list
		}
	}
	quote := func(loads []int64, isArranged bool) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads, IsArranged: isArranged})
		w.ok(err)
		return p
	}
	bad := slices.Concat(heavy, light)
	best, worst := quote(bad, false), quote(bad, true)
	if best.Balance.MoreEnergy != 0 || !slices.Contains(heavy, best.Places[1]) || !slices.Contains(heavy, best.Places[2]) || best.Wagons != nil {
		t.Errorf("the best places = %v, %+v, the heavy ones are %v", best.Places, best.Balance, heavy)
	}
	if worst.Balance.Shift <= 5 || worst.Balance.MoreEnergy < 1 || worst.Balance.MoreEnergy > 8 || !slices.Equal(worst.Places, bad) || worst.Energy.Needs < best.Energy.Needs {
		t.Errorf("heavy ones in the front: %+v, %d kg instead of %d", worst.Balance, worst.Energy.Needs, best.Energy.Needs)
	}
	if same := quote(light, false); !slices.Equal(same.Places, light) || same.Balance.Shift != 0 {
		t.Errorf("loads of the same weight are moved: %v, %+v", same.Places, same.Balance)
	}
	w.wantBooksInOrder()
}
