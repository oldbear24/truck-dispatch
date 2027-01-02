package sim

import (
	"math"
	"time"
)

// Half now, half later: a third way to pay for a train, a plane or a boat, beside buying and leasing. The
// numbers follow from TestWhenToBuyATrain: whoever has to save for the whole price first falls behind a
// company with trucks only, because all of that money does nothing meanwhile.
//
// It belongs to the company from the first day, and nobody ever takes it away. Payments that are missed wait
// without a fee, and with too many of them it does not leave before one is paid.

const (
	HalfPayments = 32 // eight real weeks
	HalfDays     = 7  // game days from one to the next, as for a lease
	halfFee      = 6  // percent of the second half

	// LateWaits is how many missed payments keep a carrier at its stop.
	LateWaits = 2
)

// Half is how one pays for a model that way.
type Half struct {
	Now     Money
	Later   Money // without the fee
	Fee     Money
	Payment Money // the last one is smaller
}

// Half returns that of a model.
func (m CarrierModel) Half() Half {
	h := Half{Now: m.Price / 2}
	h.Later = m.Price - h.Now
	h.Fee = Money(share(int64(h.Later), halfFee, 100))
	h.Payment = Money(math.Ceil(float64(h.Later+h.Fee)/HalfPayments/float64(Euro))) * Euro
	return h
}

// Debt is what a company still has to pay for a carrier.
type Debt struct {
	Later, Fee, Payment Money // all of them, see Half
	Left                int   // payments, with those that were missed
	Missed              int
}

// Debt is that of the first day.
func (h Half) Debt() Debt {
	return Debt{Later: h.Later, Fee: h.Fee, Payment: h.Payment, Left: HalfPayments}
}

// rest is what so many payments before the end come to.
func (d Debt) rest(left int) Money {
	return d.Later + d.Fee - d.Payment*Money(HalfPayments-left)
}

// Next is what the next payments cost together, the missed ones first.
func (d Debt) Next(n int) Money {
	n = min(n, d.Left)
	if n == d.Left {
		return d.rest(d.Left)
	}
	return d.Payment * Money(n)
}

// Open is what the missed ones cost.
func (d Debt) Open() Money { return d.Next(d.Missed) }

// PayOff is what it costs to pay everything at once. The fee for the time that is left is not in it.
func (d Debt) PayOff() Money {
	if d.Left == 0 {
		return 0
	}
	later := Money(share(int64(d.Later), int64(d.Left-d.Missed), HalfPayments))
	later = (later + Euro - 1) / Euro * Euro
	return min(d.Open()+later, d.Next(d.Left))
}

// Due is one more payment, for somebody with some money. It pays as many as there is enough for, the
// missed ones first, and returns what that costs.
func (d *Debt) Due(cash Money) (paid Money) {
	due, n := min(d.Missed+1, d.Left), 0
	for n < due && d.Next(n+1) <= cash {
		n++
	}
	paid = d.Next(n)
	d.Left, d.Missed = d.Left-n, due-n
	return paid
}

// Waits reports whether the carrier stays at its stop until something is paid.
func (d Debt) Waits() bool { return d.Missed >= LateWaits }

// CarrierAdvice is a friendly word for somebody who wants to pay the whole price too early.
type CarrierAdvice struct {
	below       int
	Weeks       int    // until such a company is ahead of one that buys trucks instead, 0 for not in 16 weeks
	Better      string // lease, half or trucks: first get so many
	BetterWeeks int
}

// All of these were measured with whole average companies, see TestWhenToBuyATrain. The large models have the
// row of the usual one, and nobody has measured a small plane or a small boat with only three trucks.
var carrierAdvice = map[string][]CarrierAdvice{
	"rail_0":  {{6, 0, "trucks", 10}},
	"rail_1":  {{6, 0, "lease", 7}},
	"rail_2":  {{6, 0, "lease", 7}},
	"air_0":   {{6, 0, "trucks", 11}},
	"air_1":   {{6, 0, "lease", 10}, {10, 14, "lease", 6}},
	"air_2":   {{6, 0, "lease", 10}, {10, 14, "lease", 6}},
	"river_0": {{6, 0, "trucks", 15}},
	"river_1": {{6, 0, "lease", 9}, {10, 10, "lease", 6}},
	"river_2": {{6, 0, "lease", 9}, {10, 10, "lease", 6}},
}

// Advice is there for a company that has too few trucks to buy a model at once.
func (m CarrierModel) Advice(trucks int) (CarrierAdvice, bool) {
	for _, a := range carrierAdvice[m.ID] {
		if trucks < a.below {
			return a, true
		}
	}
	return CarrierAdvice{}, false
}

// HalfEvery is the time from one payment to the next, in game time.
const HalfEvery = HalfDays * 24 * time.Hour
