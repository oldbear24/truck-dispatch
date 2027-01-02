package game

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) offerOf(model string) CarrierOffer {
	w.t.Helper()
	d, err := w.CarrierDealer()
	w.ok(err)
	return d.Models[slices.IndexFunc(d.Models, func(o CarrierOffer) bool { return o.ID == model })]
}

func TestDealerOfTrainsPlanesAndBoats(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	d, err := w.CarrierDealer()
	w.ok(err)
	var list []string
	for _, o := range d.Models {
		list = append(list, o.ID)
		if o.ValueAfterYear >= o.Price*9/10 || o.ValueAfterYear < o.Price/2 || len(o.Stops) != 2 || o.EnergyPer100Km.Amount <= 0 || len(o.Extras) < 4 || (o.Tank == nil) != (o.Type == "train") || (o.LeastCm == nil) != (o.Type != "boat") {
			t.Errorf("offer = %+v", o)
		}
	}
	// The boats are there three times, for the Elbe, the Danube and the lower Elbe. The cities of the other new lines are not in this world.
	if got := strings.Join(list, " "); got != "rail_0 rail_1 rail_2 air_0 air_1 air_2"+strings.Repeat(" river_0 river_1 river_2", 3) || w.offerOf("rail_0").Lease != nil || w.offerOf("rail_1").Lease == nil {
		t.Errorf("the dealer has %s", got)
	}
	small := w.offerOf("air_0")
	for _, tc := range []struct {
		name  string
		in    CarrierPurchase
		price sim.Money
		want  string
	}{
		{"a model that does not exist", CarrierPurchase{Model: "air_9", How: "buy", Name: "", Stop: "prague-airport"}, 0, "from the list"},
		{"at a stop of another line", CarrierPurchase{Model: "air_0", How: "buy", Name: "", Stop: dresden}, small.Price, "from the list"},
		{"for nothing", CarrierPurchase{Model: "air_0", How: "steal", Name: "", Stop: "prague-airport"}, 0, "to buy or to lease"},
		{"a lease that there is not", CarrierPurchase{Model: "air_0", How: "lease", Name: "", Stop: "prague-airport"}, 0, "only be bought"},
		{"another price", CarrierPurchase{Model: "air_0", How: "buy", Name: "", Stop: "prague-airport"}, 5, ErrOtherPrice.Error()},
		{"a name that is too long", CarrierPurchase{Model: "air_0", How: "buy", Name: strings.Repeat("a", 25), Stop: "prague-airport"}, small.Price, "the name needs"},
	} {
		if _, err := w.AcquireCarrier(ctx, w.ours, tc.in, tc.price, key(50)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	cash := w.cash()
	buy := CarrierPurchase{Model: "air_0", How: "buy", Name: "Vrabec", Stop: "prague-airport"}
	id, err := w.AcquireCarrier(ctx, w.ours, buy, small.Price, key(1))
	w.ok(err)
	if again, err := w.AcquireCarrier(ctx, w.ours, buy, small.Price, key(1)); err != nil || again != id || w.cash() != cash-small.Price {
		t.Errorf("bought %d and %d for %d, %v", id, again, cash-w.cash(), err)
	}
	c := w.air().Carriers[0]
	if !c.GoOn {
		t.Error("hired trucks do not go on by themselves for a new one")
	}
	if c.Model != "air_0" || *c.Name != "Vrabec" || c.Tank.Amount != 420 || c.Tank.Size != 700 || c.Lease != nil || c.Value == nil || *c.Value != 76_500*sim.Euro {
		t.Fatalf("a small plane = %+v, %+v, worth %v", c, c.Tank, c.Value)
	}
	// It has its own limits.
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	w.ok(err)
	if p.Why != nil || p.Kmh != 260 || p.Weight.Most != 4.4 || p.Fuel.LeastKg > 420 || p.Cost != sim.Plane.With("air_0").Cost(0, 0)+p.Energy.Price {
		t.Errorf("plan = %+v, %+v, %v", p, p.Fuel, p.Why)
	}
	w.luck = luckIs(false, 0.5)
	w.takesOff(id, CarrierOrder{}, 2)
	if got := w.untilLanding(); *got.Stop != "vienna-airport" {
		t.Errorf("it lands at %+v", got)
	}

	// Selling it, in the condition in which it is.
	good := *w.air().Carriers[0].Value
	w.exec(`UPDATE carrier SET worn_meters = 12000000, worn_meter_tonnes = 12000000 WHERE id = $1`, id)
	worn := *w.air().Carriers[0].Value
	care := w.careOf(id)
	if worn >= good || care.part("propellers").Percent > 40 {
		t.Errorf("worn, it is worth %d, and %d before", worn, good)
	}
	cash = w.cash()
	if err := w.ReturnCarrier(ctx, w.ours, id, key(51)); !errors.Is(err, ErrCarrierNotLeased) {
		t.Errorf("given back: %v", err)
	}
	if err := w.SellCarrier(ctx, w.rival, id, key(52)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival sells our plane: %v", err)
	}
	for range 2 {
		w.ok(w.SellCarrier(ctx, w.ours, id, key(3)))
	}
	if w.cash() != cash+worn || len(w.air().Carriers) != 0 {
		t.Errorf("sold for %d, want %d, and there are %d", w.cash()-cash, worn, len(w.air().Carriers))
	}
	if _, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); !errors.Is(err, ErrNotFound) {
		t.Errorf("it still flies: %v", err)
	}
	if f, err := w.Finance(ctx, w.ours); err != nil || f.Transactions[0].Kind != "sale" || *f.Transactions[0].Line != "air" {
		t.Errorf("the bank says %+v, %v", f.Transactions[0], err)
	}
	w.wantBooksInOrder()
}

// A lease costs its payments. One that goes back pays for what its parts need, but never more than the
// deposit.
func TestLeaseOfATrain(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.again(LinesOn)
	w.luck = luckIs(false, 0.5)
	o := w.offerOf("rail_1")
	due := o.Lease.Deposit + o.Lease.Payment
	cash := w.cash()
	id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "rail_1", How: "lease", Name: "", Stop: "prague-uhrineves"}, due, key(1))
	w.ok(err)
	now := func() CarrierView { t.Helper(); return w.rail(w.ours).Carriers[0] }
	c := now()
	if w.cash() != cash-due || c.Value != nil || c.Lease == nil || c.Lease.Payment != o.Lease.Payment || c.Lease.Back != o.Lease.Deposit || c.Lease.NextAt != w.clock.now().Add(w.Game.clock.Real(7*24*time.Hour)).UnixMilli() {
		t.Fatalf("leased = %+v for %d", c.Lease, cash-w.cash())
	}
	if err := w.SellCarrier(ctx, w.ours, id, key(50)); !errors.Is(err, ErrCarrierLeased) {
		t.Errorf("sold: %v", err)
	}
	w.again(LinesOn) // a restart asks for no payment twice
	cash = w.cash()
	w.waitUntil(c.Lease.NextAt)
	if w.cash() != cash-o.Lease.Payment || now().Lease.Missed != 0 {
		t.Errorf("the second payment was %d", cash-w.cash())
	}
	w.exec(`UPDATE carrier SET worn_meters = 20000000, worn_meter_tonnes = 20000000::bigint * 450 WHERE id = $1`, id)
	back := now().Lease.Back
	if back >= o.Lease.Deposit || back < o.Lease.Deposit/2 {
		t.Errorf("of the deposit of %d, %d comes back", o.Lease.Deposit, back)
	}
	cash = w.cash()
	w.ok(w.ReturnCarrier(ctx, w.ours, id, key(2)))
	if w.cash() != cash+back || len(w.rail(w.ours).Carriers) != 0 {
		t.Errorf("it brings %d back, want %d", w.cash()-cash, back)
	}
	w.events()
	w.wantBooksInOrder()
}

// Without money, it goes back after two missed payments, but not while it is on its way, and the loads
// arrive first.
func TestALeaseThatNobodyPays(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	o := w.offerOf("river_1")
	id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "river_1", How: "lease", Name: "Labe", Stop: dresden}, o.Lease.Deposit+o.Lease.Payment, key(1))
	w.ok(err)
	w.byHand()
	order := w.bigOrder(dresden, 20, 24, 2)
	boat := func() CarrierView { t.Helper(); return w.river().Carriers[0] }
	first := boat().Lease.NextAt
	second := first + w.Game.clock.Real(7*24*time.Hour).Milliseconds()
	w.gift(w.ours, -w.cash()-sim.Overdraft+50*sim.Euro)
	w.waitUntil(first)
	if l := boat().Lease; l == nil || l.Missed != 1 || l.Back >= o.Lease.Deposit {
		t.Fatalf("after the first missed payment = %+v", l)
	}
	// On its way when the second one is due.
	w.waitUntil(second - w.Game.clock.Real(10*time.Hour).Milliseconds())
	w.gift(w.ours, 5_000*sim.Euro)
	w.leavesAs(id, CarrierOrder{Loads: ids(order, "inStore")}, 5)
	w.gift(w.ours, -w.cash()-sim.Overdraft+50*sim.Euro)
	w.waitUntil(second)
	if c := boat(); c.Trip == nil || c.Lease == nil || c.Lease.Missed != 2 {
		t.Fatalf("on its way = %+v, %+v", c.Trip, c.Lease)
	}
	for i := 0; len(w.river().Carriers) > 0; i++ {
		if i > 500 {
			t.Fatal("it never goes back")
		}
		w.waitUntil(w.clock.now().Add(5 * time.Minute).UnixMilli())
	}
	if n := len(ids(w.river().Orders[0], "inFarStore")); n != 20 {
		t.Errorf("%d loads are in the store", n)
	}
	if n := w.count(`SELECT count(*) FROM news WHERE text LIKE 'Labe went back to the dealer, because 2 payments%'`); n != 1 {
		t.Errorf("%d notices about it", n)
	}
	if n := w.count(`SELECT count(*) FROM carrier_lease`); n != 0 {
		t.Error("the lease goes on")
	}
	w.events()
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// At low water, a small boat carries nearly as much as a usual one.
func TestASmallBoatAtLowWater(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	o := w.offerOf("river_0")
	id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "river_0", How: "buy", Name: "", Stop: dresden}, o.Price, key(1))
	w.ok(err)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	w.ok(err)
	today := w.river().Water.Today
	if today.Cm != 200 || today.Most["river_0"] != 560 || today.Most["river_1"] != 720 || today.Most["river_2"] != 1_155 || p.Water.Start.MostTonnes != 560 || p.Water.NeedsCm != 50 || p.Energy.Needs > 700 {
		t.Errorf("water %+v, plan %+v with %d litres", today, p.Water, p.Energy.Needs)
	}
	m := w.river().Models
	if len(m) != 3 || m[0].Water.EmptyCm != 50 || m[1].Water.EmptyCm != 80 || m[2].MaxLoads != 110 {
		t.Errorf("models = %+v", m)
	}
}
