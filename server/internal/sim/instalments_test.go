package sim

import (
	"math/rand/v2"
	"testing"
)

func allSold() (list []CarrierModel) {
	for _, k := range []LineKind{Train, Plane, Boat, Ship} {
		list = append(list, k.Models...)
	}
	return list
}

// Half now and all payments are the price and three percent of it, to the cent.
func TestHalfNowAndHalfLater(t *testing.T) {
	for _, m := range allSold() {
		h := m.Half()
		if h.Now != m.Price/2 || h.Now+h.Later != m.Price || h.Fee != m.Price*3/100 || h.Payment%Euro != 0 {
			t.Errorf("%s: %+v", m.ID, h)
		}
		d, sum := h.Debt(), h.Now
		for range HalfPayments {
			if d.Left == 0 {
				t.Fatalf("%s is paid too early", m.ID)
			}
			if off := d.PayOff(); off > d.Next(d.Left) || off < h.Later*Money(d.Left)/HalfPayments || off > h.Later*Money(d.Left)/HalfPayments+Euro {
				t.Errorf("%s: with %d left, all at once costs %d of %d", m.ID, d.Left, off, d.Next(d.Left))
			}
			one := d.Due(1 << 50)
			if one <= 0 || one > h.Payment {
				t.Errorf("%s: a payment of %d", m.ID, one)
			}
			sum += one
		}
		if d.Left != 0 || d.Missed != 0 || sum != m.Price*103/100 || d.PayOff() != 0 {
			t.Errorf("%s: %d in all, want %d, and %+v is left", m.ID, sum, m.Price*103/100, d)
		}
	}
	if h := Train.Usual().Half(); h.Now != 60_000*Euro || h.Payment != 1_988*Euro || h.Fee != 3_600*Euro {
		t.Errorf("the train = %+v", h)
	}
}

// With some money now and none then, nobody ever pays more in all, and a missed payment costs nothing.
func TestMissedPaymentsWait(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 3_000 {
		m := allSold()[rng.IntN(9)]
		h := m.Half()
		d, sum := h.Debt(), Money(0)
		for n := 0; d.Left > 0; n++ {
			if n > 2_000 {
				t.Fatal("it never ends")
			}
			cash, before := Money(0), d
			if rng.IntN(3) > 0 {
				cash = Money(rng.Int64N(int64(h.Payment) * 4))
			}
			if rng.IntN(60) == 0 { // everything at once
				off := d.PayOff()
				if off > d.Next(d.Left) || off < d.Open() {
					t.Fatalf("%+v costs %d at once", d, off)
				}
				sum += off
				if sum > h.Later+h.Fee || sum < h.Later {
					t.Fatalf("%s: %d in all for %d", m.ID, sum, h.Later)
				}
				break
			}
			paid := d.Due(cash)
			sum += paid
			if paid > cash || paid < 0 || d.Missed < 0 || d.Missed > d.Left || before.Left-d.Left > before.Missed+1 || d.Missed > 0 && cash-paid >= d.Next(1) || d.Waits() != (d.Missed >= 2) {
				t.Fatalf("with %d: %+v becomes %+v for %d", cash, before, d, paid)
			}
			if d.Left == 0 && sum != h.Later+h.Fee {
				t.Fatalf("%s: %d in all, want %d", m.ID, sum, h.Later+h.Fee)
			}
		}
	}
}

func TestAdviceOfTheDealer(t *testing.T) {
	for _, m := range allSold() {
		if _, isShip := Ship.Model(m.ID); isShip {
			continue // nobody has measured them with a whole company yet, so the dealer says nothing
		}
		if _, ok := m.Advice(10); ok {
			t.Errorf("%s: somebody with ten trucks gets advice", m.ID)
		}
		a, ok := m.Advice(3)
		if !ok || a.Better == "lease" && m.Terms == nil || a.BetterWeeks == 0 || a.Weeks != 0 && a.Weeks <= a.BetterWeeks {
			t.Errorf("%s: %+v", m.ID, a)
		}
	}
	if a, ok := Plane.Usual().Advice(6); !ok || a.Weeks != 14 || a.BetterWeeks != 6 {
		t.Errorf("a plane with six trucks: %+v", a)
	}
	if _, ok := Train.Usual().Advice(6); ok {
		t.Error("a train with six trucks is fine")
	}
}
