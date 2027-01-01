package sim_test

import (
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// landSpends is what carriers spend at the stop with the land, without any building there. What an office, works and a
// store of energy save follows from it, because nobody drives another way because of them.
type landSpends struct {
	hired sim.Money // trucks
	care  sim.Money // at both stops
	uses  []energyUse
	loads int
}

type energyUse struct {
	at    time.Duration
	units int
}

func (s *landSpends) trucks(at int, m sim.Money) {
	if at == 0 {
		s.hired += m
	}
}

func (s *landSpends) leaves(at int, departs time.Duration, needs int, care sim.Money) {
	s.care += care
	if at == 0 {
		s.uses = append(s.uses, energyUse{departs, needs})
	}
}

// landPlayer is somebody who looks in at some hours of the real day.
type landPlayer struct {
	name   string
	who    string // as in TestAYearOnTheLines
	visits []float64
}

var landPlayers = []landPlayer{
	{"sensible", "", []float64{7, 12.5, 17, 20, 22.5}},
	{"naive", "naive", []float64{7, 12.5, 17, 20, 22.5}},
	{"looks in every half hour", "", func() (list []float64) {
		for h := 8.0; h < 24; h += 0.5 {
			list = append(list, h)
		}
		return list
	}()},
}

// atTerminal is the share of a trip that it waits for a track, a stand or a berth at its start, on average over all
// trips. Measured with the rules of the traffic: 7.9 of 62 minutes for a usual train, and hardly ever for the others.
var atTerminal = map[string]float64{"train": 0.012}

// landWeek plays some carriers of one company that share the orders at both stops, and returns what they bring in a
// real week, and what they spend.
func landWeek(model string, n int, p landPlayer, land map[sim.LandKind]int, sheds int, isSlow bool, refill time.Duration, worlds, weeks int, more ...func(l *ownLine)) (each []float64, spends []landSpends) {
	k, _ := lineOf(model)
	hour := func(d int, h float64) time.Duration {
		return time.Duration((float64(d) + h/24) * 24 * sim.DefaultSpeed * float64(time.Hour))
	}
	for seed := range uint64(worlds) {
		var all []*ownLine
		for i := range n {
			l := openLine(k, model, seed*10+uint64(i), 0, tuning{waits: true, longer: waitsFor[k.ID], land: land, who: p.who})
			l.place, l.sheds, l.slow, l.refill = atTerminal[k.ID], sheds, isSlow, refill
			for _, do := range more {
				do(l)
			}
			all = append(all, l)
		}
		visit := func(do func(l *ownLine)) {
			for i, l := range all {
				if from := all[(i+n-1)%n]; from != l { // everybody sees the same list
					l.offers, l.looked, l.own = from.offers, from.looked, from.own
				}
				do(l)
			}
		}
		for d := range 7 * weeks {
			for _, h := range p.visits {
				now := hour(d, h)
				visit(func(l *ownLine) { l.until(now); l.visit(now) })
			}
		}
		end := hour(7*weeks, 0)
		var sum landSpends
		week := 0.0
		for _, l := range all {
			l.until(end)
			week += float64(l.earned-l.spent) / 100 / float64(weeks)
			sum.loads += l.spends.loads
			sum.hired, sum.care, sum.uses = sum.hired+l.spends.hired, sum.care+l.spends.care, append(sum.uses, l.spends.uses...)
		}
		slices.SortFunc(sum.uses, func(a, b energyUse) int { return int(a.at - b.at) })
		spends, each = append(spends, sum), append(each, week)
	}
	return each, spends
}

// energyAt is what energy costs at a moment, as a share of its usual price: by the hour for a train, and by the day for
// what one keeps in a tank.
func energyAt(k sim.LineKind, seed uint64, at time.Duration) float64 {
	if k.Machine.Energy.Tank == 0 {
		return float64(sim.EnergyHours[int(at/time.Hour)%24]) / 100
	}
	prices := sim.FuelPrices{Secret: binary.BigEndian.AppendUint64(nil, seed)}
	return 1 + float64(prices.Wave("DE", int(at/(24*time.Hour))))/10_000
}

var fillings = map[string]int{"train": 10_000, "plane": 1_600, "boat": 5_000}

// storeSaves is what a store of energy saves in a real week, without its rent. The player orders when he looks in. Somebody
// sensible does that when it is cheap, and everybody else whenever there is room. With isFlat, the store pays the average
// price of the day, and not that of the hour.
func storeSaves(k sim.LineKind, p landPlayer, spends []landSpends, size int, off float64, weeks int, isFlat bool, filling int) float64 {
	const comes = 4 * time.Hour
	usual, sum := float64(k.Machine.Energy.Price)/100/100, 0.0
	for seed, s := range spends {
		room, stock, average := size*filling, 0, 0.0
		type order struct {
			at    time.Duration
			units int
			price float64
		}
		var open *order
		next := 0
		use := func(until time.Duration) {
			for ; next < len(s.uses) && s.uses[next].at <= until; next++ {
				u := s.uses[next]
				if open != nil && open.at <= u.at {
					average = (average*float64(stock) + open.price*float64(open.units)) / float64(stock+open.units)
					stock, open = stock+open.units, nil
				}
				if now := energyAt(k, uint64(seed), u.at); average < now {
					n := min(stock, u.units)
					sum, stock = sum+float64(n)*(now-average)*usual, stock-n
				}
			}
			if open != nil && open.at <= until {
				average = (average*float64(stock) + open.price*float64(open.units)) / float64(stock+open.units)
				stock, open = stock+open.units, nil
			}
		}
		for d := range 7 * weeks {
			for _, h := range p.visits {
				now := time.Duration((float64(d) + h/24) * 24 * sim.DefaultSpeed * float64(time.Hour))
				use(now)
				price := energyAt(k, uint64(seed), now)
				if isFlat && k.ID == "train" {
					price = 1
				}
				isCheap := price <= 0.8 || k.ID != "train" && price <= 1 || isFlat && k.ID == "train"
				if open == nil && room-stock >= 100 && (p.who == "naive" || isCheap || stock < room/8 && price <= 1) {
					open = &order{now + comes, room - stock, price * (1 - off/100)}
				}
			}
		}
		use(1 << 62)
	}
	return sum / float64(len(spends)*weeks)
}

// gain is how much more a building brings in a real week, and how sure that is: two thirds of all such measurements are not
// farther away from the truth.
func gain(with, without []float64) (mean, sure float64) {
	n, sum, squares := float64(len(with)), 0.0, 0.0
	for i := range with {
		d := with[i] - without[i]
		sum, squares = sum+d, squares+d*d
	}
	mean = sum / n
	return mean, math.Sqrt(max(0, squares/n-mean*mean) / n)
}

func average1(list []float64) (sum float64) {
	for _, x := range list {
		sum += x / float64(len(list))
	}
	return sum
}

// What each building does for the own carriers at its stop, in EUR for a real week and without any rent. The prices in
// land.go are made from this.
func TestWhatLandSaves(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LAND_PRICES"))
	if err != nil {
		t.Skip("only if somebody asks for it: LAND_PRICES=200")
	}
	const weeks = 12
	for _, model := range []string{"rail_1", "air_1", "river_1"} {
		k, _ := lineOf(model)
		for _, n := range []int{1, 2} {
			for _, p := range landPlayers {
				usual, spends := landWeek(model, n, p, nil, 1, false, 0, worlds, weeks)
				var hired, care, loads float64
				for _, s := range spends {
					hired, care, loads = hired+float64(s.hired)/100, care+float64(s.care)/100, loads+float64(s.loads)
				}
				all := float64(worlds * weeks)
				hired, care, loads = hired/all, care/all, loads/all
				if p.who == "naive" {
					care /= 2 // the rule mends a part wherever it breaks, and somebody sensible waits for his own works
				}
				say := func(what, text string) { t.Logf("%-5s %d %-24s %-12s %s", k.ID, n, p.name, what, text) }
				say("brings", fmt.Sprintf("%6.0f, %.0f loads loaded or unloaded here, %.0f for hired trucks here, %.0f for care", average1(usual), loads, hired, care))
				played := func(what string, kind sim.LandKind, levels, sheds []int, isSlow bool) {
					var text []string
					for i, level := range levels {
						with, _ := landWeek(model, n, p, map[sim.LandKind]int{kind: level}, sheds[i], isSlow, 0, worlds, weeks)
						mean, sure := gain(with, usual)
						text = append(text, fmt.Sprintf("%6.0f +-%-4.0f", mean, sure))
					}
					say(what, strings.Join(text, " "))
				}
				played("crane", sim.Crane, []int{1, 2, 3}, []int{1, 1, 1}, false)
				played("shed", sim.GoodsShed, []int{1, 2, 3}, []int{1, 1, 1}, false)
				if p.who == "" && len(p.visits) == 5 {
					played("2, 4, 8 sheds", sim.GoodsShed, []int{3, 3, 3}, []int{2, 4, 8}, false)
				}
				tank := func(what string, isFlat bool) {
					var text []string
					for _, l := range sim.EnergyStore.Levels() {
						text = append(text, fmt.Sprintf("%6.0f", storeSaves(k, p, spends, l.Fillings, float64(l.PercentOff), weeks, isFlat, fillings[k.ID])))
					}
					say(what, strings.Join(text, " "))
				}
				if tank("tank", false); k.ID == "train" {
					tank("tank, flat", true)
				}
			}
		}
	}
}

// Other ways to make the store of a train and the shed of a plane, for the same player as above.
func TestOtherLand(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LAND_PRICES"))
	if err != nil {
		t.Skip("only if somebody asks for it: LAND_PRICES=200")
	}
	const weeks = 12
	for _, n := range []int{1, 2} {
		for _, p := range landPlayers {
			k, _ := lineOf("rail_1")
			_, spends := landWeek("rail_1", n, p, nil, 1, false, 0, worlds, weeks)
			for _, filling := range []int{10_000, 5_000, 3_000, 2_000, 1_000} {
				var text []string
				for _, isFlat := range []bool{false, true} {
					for _, l := range sim.EnergyStore.Levels() {
						text = append(text, fmt.Sprintf("%6.0f", storeSaves(k, p, spends, l.Fillings, float64(l.PercentOff), weeks, isFlat, filling)))
					}
					text = append(text, "|")
				}
				t.Logf("train %d %-24s %6d kWh: %s", n, p.name, filling, strings.Join(text, " "))
			}
			if len(p.visits) > 5 {
				continue
			}
			usual, _ := landWeek("air_1", n, p, nil, 1, false, 0, worlds, weeks)
			for _, refill := range []time.Duration{12, 24, 48, 72} {
				var text []string
				for level := 1; level <= 3; level++ {
					with, _ := landWeek("air_1", n, p, map[sim.LandKind]int{sim.GoodsShed: level}, 1, false, refill*time.Hour, worlds, weeks)
					mean, sure := gain(with, usual)
					text = append(text, fmt.Sprintf("%6.0f +-%-4.0f", mean, sure))
				}
				t.Logf("plane %d %-24s every %d hours: %s", n, p.name, refill, strings.Join(text, " "))
			}
		}
	}
}

// A crane and a shed together bring about as much as both of them alone. A crane of a boat does not load quicker.
func TestLandTogether(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LAND_PRICES"))
	if err != nil {
		t.Skip("only if somebody asks for it: LAND_PRICES=200")
	}
	const weeks = 12
	for _, model := range []string{"rail_1", "air_1", "river_1"} {
		k, _ := lineOf(model)
		refill := 12 * time.Hour
		if k.ID == "plane" {
			refill = 24 * time.Hour
		}
		for _, n := range []int{1, 2} {
			for _, p := range landPlayers[:2] {
				usual, _ := landWeek(model, n, p, nil, 1, false, 0, worlds, weeks)
				var text []string
				for _, x := range []struct {
					land  map[sim.LandKind]int
					sheds int
				}{{map[sim.LandKind]int{sim.Crane: 1, sim.GoodsShed: 1}, 1}, {map[sim.LandKind]int{sim.Crane: 2, sim.GoodsShed: 3}, 4}, {map[sim.LandKind]int{sim.Crane: 3, sim.GoodsShed: 3}, 8}} {
					with, _ := landWeek(model, n, p, x.land, x.sheds, k.ID == "boat", refill, worlds, weeks)
					mean, sure := gain(with, usual)
					text = append(text, fmt.Sprintf("%6.0f +-%-4.0f", mean, sure))
				}
				t.Logf("%-5s %d %-10s crane and sheds on small, medium and large land: %s", k.ID, n, p.name, strings.Join(text, " "))
			}
		}
	}
}

// Three ways to use the crane, each against the same player without one: it leaves earlier, it leaves as without a
// crane, or it also gathers loads until the last moment, which comes later with a crane.
func TestWaysToUseACrane(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LAND_PRICES"))
	if err != nil {
		t.Skip("only if somebody asks for it: LAND_PRICES=200")
	}
	const weeks = 12
	for _, model := range []string{"rail_1", "air_1", "river_1"} {
		k, _ := lineOf(model)
		for _, n := range []int{1, 2} {
			for _, p := range landPlayers {
				for _, x := range []struct {
					name string
					do   func(l *ownLine)
				}{
					{"leaves earlier", func(*ownLine) {}},
					{"same departure", func(l *ownLine) { l.keeps = true }},
					{"and gathers", func(l *ownLine) { l.keeps, l.gather = true, true }},
				} {
					usual, had := landWeek(model, n, p, nil, 1, false, 0, worlds, weeks, x.do)
					var text []string
					for level := 1; level <= 3; level++ {
						with, has := landWeek(model, n, p, map[sim.LandKind]int{sim.Crane: level}, 1, false, 0, worlds, weeks, x.do)
						mean, sure := gain(with, usual)
						var a, b int
						for i := range has {
							a, b = a+has[i].loads, b+had[i].loads
						}
						text = append(text, fmt.Sprintf("%6.0f +-%-4.0f (loads %+5.1f%%)", mean, sure, 100*float64(a-b)/float64(b)))
					}
					t.Logf("%-5s %d %-24s %-15s brings %6.0f: %s", k.ID, n, p.name, x.name, average1(usual), strings.Join(text, " "))
				}
			}
		}
	}
}
