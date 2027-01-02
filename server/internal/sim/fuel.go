package sim

import (
	"cmp"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"math"
	"slices"
	"strconv"
	"time"
)

// Every vehicle has a tank, and fuel does not cost the same everywhere. A trip pays
// for the fuel that it burns, at the average price of what is in the tank. Filling up
// only changes that price, so no money is needed for it, and nobody can get stuck.
//
// The numbers follow from the simulation in fuel_test.go: somebody who never thinks
// of fuel pays as much as when it had the same price everywhere, and somebody who
// fills up where it is cheap earns a little more.

// Tank is the fuel in a vehicle, and what it has cost.
type Tank struct {
	Ml    int64 `json:"ml"`
	Value Money `json:"value"`
}

const litre = 1000 // ml

// FullTank is what a new vehicle comes with.
func (v VehicleType) FullTank(usual Money) Tank { return Tank{}.Fill(v.Tank, usual) }

// Price is the average one of a litre in the tank, or 0 if it is empty.
func (t Tank) Price() Money {
	if t.Ml == 0 {
		return 0
	}
	return Money(share(int64(t.Value), litre, t.Ml))
}

// Fill puts fuel into the tank.
func (t Tank) Fill(ml int64, perLitre Money) Tank {
	return t.add(Tank{ml, Money(share(int64(perLitre), ml, litre))})
}

func (t Tank) add(o Tank) Tank { return Tank{t.Ml + o.Ml, t.Value + o.Value} }

// Burn takes some of the fuel out of the tank, and returns what that has cost. Nothing
// gets lost by rounding: the rest is worth exactly so much less.
func (t Tank) Burn(ml int64) (left Tank, cost Money) {
	if ml <= 0 {
		return t, 0
	}
	cost = Money(share(int64(t.Value), ml, t.Ml))
	return Tank{t.Ml - ml, t.Value - cost}, cost
}

// share returns a * b / c, rounded. None of them is negative.
func share(a, b, c int64) int64 { return (2*a*b + c) / (2 * c) }

// emergency is what a litre costs that the driver has to buy somewhere on the way,
// in percent of the usual price. No station is more expensive, see
// TestRunningDryIsNeverCheaper. With 115, it was cheaper than some in Germany.
const emergency = 135

// Fuel is what a trip does with the tank.
type Fuel struct {
	Tank  Tank  // at the departure
	Size  int64 // ml
	Burns int64 // ml, on the whole trip
	Usual Money // price of a litre
	Fill  *Fill // nil for none
}

// Fill is what the driver buys on a trip.
type Fill struct {
	Before int64 // ml that the trip burns until there
	Ml     int64
	Price  Money // of a litre
	Value  Money // of all of it, if that is known more exactly than by the price. Otherwise 0.
}

// Used is what has become of the fuel at the end of a trip.
type Used struct {
	After Tank
	Costs Money // that the trip has to pay
	Extra Tank  // what the driver had to buy on the way, because the tank was not enough

	// Price is the average one of what the trip has burned. It follows from whole
	// litres, because the costs and the exact price of a short trip would tell how much
	// it has burned, to the millilitre. That is a secret of the driver.
	Price Money
}

// Result works that out. If the tank is not enough, the driver buys the rest somewhere
// on the way. So nobody ever gets stuck.
func (f Fuel) Result() Used {
	u := Used{After: f.Tank}
	litres, sum := int64(0), int64(0)
	burn := func(ml int64) {
		if missing := ml - u.After.Ml; missing > 0 {
			extra := Tank{missing, Money(share(int64(f.Usual)*emergency, missing, 100*litre))}
			u.After, u.Extra = u.After.add(extra), u.Extra.add(extra)
		}
		u.Price = u.After.Price()
		n := (ml + litre/2) / litre
		litres, sum = litres+n, sum+n*int64(u.Price)
		left, paid := u.After.Burn(ml)
		u.After, u.Costs = left, u.Costs+paid
	}
	before := int64(0)
	if f.Fill != nil {
		before = min(f.Fill.Before, f.Burns)
		burn(before)
		if f.Fill.Value > 0 {
			u.After = u.After.add(Tank{f.Fill.Ml, f.Fill.Value})
		} else {
			u.After = u.After.Fill(f.Fill.Ml, f.Fill.Price)
		}
	}
	burn(f.Burns - before)
	if litres > 0 {
		u.Price = Money(share(sum, 1, litres))
	}
	return u
}

// Reaches reports whether a vehicle gets to a place with what is in the tank now.
func (f Fuel) Reaches(before int64) bool { return before <= f.Tank.Ml }

// IsEnough reports whether nobody has to fill up on this trip.
func (f Fuel) IsEnough() bool { return f.Burns <= f.Tank.Ml }

// HasReserve reports whether there is something left for the unexpected, too. Then the
// plan does not fill up.
func (f Fuel) HasReserve(ml int64) bool { return f.Burns+ml <= f.Tank.Ml }

// Room is how much goes into the tank at a place, in ml. Less than a litre is nothing,
// because nobody stops for that.
func (f Fuel) Room(before int64) int64 { return atLeastALitre(f.Size - f.Tank.Ml + before) }

// Needed is how much a driver buys there who only wants what this trip needs, and to
// have the reserve in the end.
func (f Fuel) Needed(before, reserve int64) int64 {
	return atLeastALitre(min(f.Burns+reserve-f.Tank.Ml, f.Size-f.Tank.Ml+before))
}

func atLeastALitre(ml int64) int64 {
	if ml < litre {
		return 0
	}
	return ml
}

// Pump prices. All of these are in percent of the usual price.

// Pumps are the kinds of places that sell fuel. The first four are those of stops, and
// the last one is the station of a city, which every trip can use at its beginning.
var Pumps = map[string]int64{"services": 106, "rest_area": 106, "parking": 100, "fuel": 98, CityStation: 101}

const CityStation = "city"

// FuelCountries is what fuel costs in each country, in percent of the usual price. An
// admin can change it. The numbers follow from the simulation. With 104, 96, 92 and 98,
// the plan found so many cheap stations that nobody had to think: that brought only 1%
// more, and everybody paid less than before there were tanks.
// Nobody in Finland can fill up in a cheaper country. With 112, companies there grew more slowly than others.
// Poland was at 87 as long as only five of its cities were on the map. The other countries stayed
// as they were when eleven more came, so that no company pays more at home.
var FuelCountries = map[string]int64{"DE": 113, "CZ": 97, "PL": 92, "SK": 98, "AT": 108, "FI": 108}

// FuelInPolandBefore was that of Poland before the rest of it came. An old world keeps it until its
// border opens.
const FuelInPolandBefore = 87

const (
	luck = 300 // of a place, in hundredths of a percent. It never changes.

	// The price in a whole country goes up and down. A part of that takes some days, so
	// that one can see it, and a small part is new on every day. So nobody can know what
	// comes, not even somebody who has written down all prices from before.
	slowWave, dailyWave = 450, 150
	waveDays            = 8 // game days from one turn to the next at least
)

// FuelPrices says what fuel costs at each place on each day. It follows from a secret
// number of the world, so nobody has to store it, and two servers always agree.
// Whoever has that number knows the prices of tomorrow, so it never leaves the server.
type FuelPrices struct {
	Secret    []byte
	Usual     Money            // price of a litre
	Countries map[string]int64 // by their codes. Others have the usual price.
}

// Of returns the price of a litre at a place on a game day. The id is that of a stop
// or of a city, and never the same for two places of one kind.
func (p FuelPrices) Of(id, kind, country string, day int) Money {
	return p.At(kind, country, p.Luck(kind, id), p.Wave(country, day))
}

// At is the same for somebody who knows the luck of a place and the wave already.
func (p FuelPrices) At(kind, country string, luck, wave int64) Money {
	percent, ok := p.Countries[country]
	if !ok {
		percent = 100
	}
	const whole = 100 * 100 * 100_00 * 100_00
	return Money(share(int64(p.Usual)*percent*Pumps[kind], (100_00+luck)*(100_00+wave), whole))
}

// Luck is how much a place is above or below others of its kind, in hundredths of a
// percent. It stays the same as long as the world exists.
func (p FuelPrices) Luck(kind, id string) int64 {
	return int64(math.Round(luck * p.chance("luck", kind, id)))
}

// Wave is the same for a whole country on a day.
func (p FuelPrices) Wave(country string, day int) int64 {
	turn := day / waveDays
	if day%waveDays < 0 {
		turn-- // the day before the first one
	}
	way := float64(day-turn*waveDays) / waveDays
	way = way * way * (3 - 2*way) // slowly at both ends
	from, to := p.chance("wave", country, strconv.Itoa(turn)), p.chance("wave", country, strconv.Itoa(turn+1))
	return int64(math.Round(slowWave*(from+way*(to-from)) + dailyWave*p.chance("day", country, strconv.Itoa(day))))
}

// chance returns a number from -1 to 1 that always is the same for the same words.
func (p FuelPrices) chance(words ...string) float64 {
	h := hmac.New(sha256.New, p.Secret)
	for _, w := range words {
		h.Write([]byte(w))
		h.Write([]byte{0})
	}
	return float64(binary.BigEndian.Uint64(h.Sum(nil)))/(1<<63) - 1
}

// Station is a place on a trip where the vehicle can fill up.
type Station struct {
	Leg, Stop int           // the stop is counted from 1 in those of the leg, 0 for the city where the trip begins
	At        time.Duration // driving time on the leg
	Before    int64         // ml that the trip burns until there
	Price     Money
	Most      int64 // ml that are there, 0 for as much as anybody wants
}

// has returns how much of some fuel is there, in ml.
func (s Station) has(ml int64) int64 {
	if s.Most == 0 {
		return ml
	}
	return atLeastALitre(min(ml, s.Most))
}

// Room is how much a vehicle can fill up there.
func (s Station) Room(f Fuel) int64 { return s.has(f.Room(s.Before)) }

// Needed is how much a driver buys there who only wants what the trip needs.
func (s Station) Needed(f Fuel, reserve int64) int64 { return s.has(f.Needed(s.Before, reserve)) }

// Pump puts a stop for fuel into the legs of a trip, which it copies.
func (s Station) Pump(v VehicleType, legs []Leg) []Leg {
	legs = slices.Clone(legs)
	if s.Stop == 0 {
		legs[0].Refuel = v.Refuel
	} else {
		legs[s.Leg].Pumps = []Pump{{Stop: s.Stop, For: v.Refuel}}
	}
	return legs
}

// Choose decides where a driver fills up if the player says nothing: nowhere, as long
// as the tank is enough for the trip and a reserve. That is -1. Otherwise, it is the
// place where everything costs the least, but never one that makes the delivery late if
// another one does not. A litre more in the tank is worth the usual price.
//
// The function that it gets works out the trip with a stop there, and returns what it
// costs without the fuel. That takes time, so it asks only about the best places.
func (f Fuel) Choose(reserve int64, places []Station, try func(i int) (others Money, isLate bool)) int {
	if f.HasReserve(reserve) {
		return -1
	}
	type option struct {
		index int
		more  Money // than fuel would cost everywhere else
	}
	var list []option
	for i, s := range places {
		if ml := s.Room(f); ml > 0 && f.Reaches(s.Before) {
			missing := max(f.Burns-f.Tank.Ml-ml, 0)
			list = append(list, option{i, Money(math.Round(float64(ml)*float64(s.Price-f.Usual)/litre + float64(missing)*float64(f.Usual)*(emergency-100)/100/litre))})
		}
	}
	slices.SortStableFunc(list, func(a, b option) int { return cmp.Compare(a.more, b.more) })
	// The rest of the trip can be cheaper with another place by about this much.
	const other = 15 * Euro
	best, wasLate := -1, false
	var least, usual Money
	for _, o := range list {
		if best >= 0 && !wasLate && o.more+usual-other > least {
			break
		}
		costs, isLate := try(o.index)
		if usual == 0 || costs < usual {
			usual = costs
		}
		if total := o.more + costs; best < 0 || wasLate && !isLate || wasLate == isLate && total < least {
			best, least, wasLate = o.index, total, isLate
		}
	}
	return best
}

// Burns returns how much fuel a vehicle and its driver need for a way, in ml.
func (c Crew) Burns(truck Rates, meters int64) int64 {
	r := c.Model.Type.Rates(truck)
	return int64(math.Round(float64(meters) / 1000 / 100 * r.LitresPer100Km * c.factors().Fuel * litre))
}
