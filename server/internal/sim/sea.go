package sim

import (
	"cmp"
	"math"
	"slices"
	"time"
)

// The open sea. Its wind follows from the weather that everybody sees, and its waves follow from the wind. So whoever
// reads the forecast can see a storm come. The page has the same waves in web/src/sky/waves.ts.

// SeaRules is what a line over the sea has in common.
type SeaRules struct {
	MostWaves float64 // metres. Higher ones are a storm for this ship.
	MostIce   float64 // cm. From here on, it waits for the icebreaker.
	InStorm   float64 // the share of its speed that is left if it goes on through one

	// Behind the islands, the waves are lower, but there is less room, and somebody who knows the way comes along.
	BehindWaves float64 // as a share of those on the open sea
	BehindSpeed float64
	BehindPilot Money

	PilotKmh    float64 // near a port
	PilotMeters int64
}

// SeaWater is a part of the sea with its own weather.
type SeaWater struct {
	ID      string   // stored nowhere, but the page knows its name
	Until   [2]int64 // metres of the usual way, and of the one behind the islands
	Freezes bool     // in winter
	Regions []string // whose weather it has. With two of them, it is in the middle between both.
}

// What a player chooses for a storm.
const (
	StormWait   = "wait"   // in the port, until it is over
	StormBehind = "behind" // on the way behind the islands
	StormSlow   = "slow"   // through it
)

// Storms are all of them. The first one is for somebody who does not choose.
var Storms = []string{StormBehind, StormWait, StormSlow}

// StayIcebreaker is a ship that waits at the edge of the ice.
const StayIcebreaker = "icebreaker"

// StaySeaStorm is a ship that stands with its bow into the wind until the next midnight.
const StaySeaStorm = "seaStorm"

// Phases of a ship on its way, besides the usual one.
const (
	PhasePilot       = "pilot"       // slowly through the narrow water of a port
	PhaseSlowInStorm = "slowInStorm" // through a storm
	PhaseInIce       = "inIce"       // thin enough to go through it alone
	PhaseInConvoy    = "behindBreaker"
)

// SeaMark is an island or a coast, so that people can say where a ship is.
type SeaMark struct {
	Name string
	At   [2]float64 // lon and lat
}

// SeaNow is a water on one day, or what people expect of it.
type SeaNow struct {
	Sky   Sky
	Wind  Wind
	Waves float64 // metres from below to above
	Ice   float64 // cm
	IsFog bool    // also if its sky is another one, for the worst that can come
}

// WavesOf is how high the waves of a wind are.
func WavesOf(w Wind) float64 { return 0.12 + 5*math.Pow(max(0, min(w.Kmh/110, 1)), 1.55) }

// On is the water in the weather of its regions, in their order. All waters have the same luck of the day.
func (w SeaWater) On(skies []Sky, luck AirLuck) (n SeaNow) {
	most := -1.0
	for _, s := range skies {
		x := SeaWind(s, luck)
		if x.Kmh > most {
			n.Sky, most = s, x.Kmh // the stronger one of two
		}
		n.Wind.From = x.From // the same everywhere
		n.Wind.Kmh += x.Kmh / float64(len(skies))
	}
	n.Waves = WavesOf(n.Wind)
	return n
}

const (
	// How much slower a ship is for each metre of the waves: against them, across them, and with them.
	wavesAgainst, wavesAcross, wavesWith = 0.06, 0.035, 0.01
	seaFog                               = 0.85 // of its speed
)

// slowed is how much of its speed a ship has that goes in a direction.
func (n SeaNow) slowed(course float64, waves float64) float64 {
	along := math.Cos((course - n.Wind.From) * math.Pi / 180) // 1 is right into the wind
	each := wavesAcross
	if along > 0.5 {
		each = wavesAgainst
	} else if along < -0.5 {
		each = wavesWith
	}
	share := 1 - each*waves
	if n.Sky == Fog || n.IsFog {
		share *= seaFog
	}
	return share
}

// Pace says how fast something goes on each part of its way. Nil is always as fast.
type Pace []PaceStep

// PaceStep goes on until a part of the way and a part of the time, both from 0 to 1.
type PaceStep struct {
	Way   float64 `json:"way"`
	Time  float64 `json:"time"`
	Phase string  `json:"phase,omitempty"` // empty for the usual one
}

// TimeAt is the part of the time that is over at a part of the way.
func (p Pace) TimeAt(way float64) float64 {
	return p.turn(way, func(s PaceStep) (float64, float64) { return s.Way, s.Time })
}

// WayAt is the other way round.
func (p Pace) WayAt(time float64) float64 {
	return p.turn(time, func(s PaceStep) (float64, float64) { return s.Time, s.Way })
}

func (p Pace) turn(x float64, of func(PaceStep) (from, to float64)) float64 {
	if len(p) == 0 || x <= 0 || x >= 1 {
		return x
	}
	a, b := 0.0, 0.0
	for _, s := range p {
		to, other := of(s)
		if x <= to {
			return b + (other-b)*(x-a)/max(to-a, 1e-12)
		}
		a, b = to, other
	}
	return 1
}

// PhaseAt is what something does after a part of the time.
func (p Pace) PhaseAt(time float64) string {
	for _, s := range p {
		if time < s.Time {
			return s.Phase
		}
	}
	return ""
}

// Within turns a number from 0 to 1 into a part of the time in which something is in a phase. false if it never is.
func (p Pace) Within(phase string, x float64) (time float64, ok bool) {
	all, before := 0.0, 0.0
	for _, s := range p {
		if s.Phase == phase {
			all += s.Time - before
		}
		before = s.Time
	}
	before, x = 0, x*all
	for _, s := range p {
		if s.Phase == phase {
			if x <= s.Time-before {
				return before + x, true
			}
			x -= s.Time - before
		}
		before = s.Time
	}
	return 0, false
}

// Rest is the pace from a part of the time on.
func (p Pace) Rest(time float64) (list Pace) {
	if len(p) == 0 || time <= 0 {
		return p
	}
	way := p.WayAt(time)
	for _, s := range p {
		if s.Time > time+1e-9 && s.Way > way {
			list = append(list, PaceStep{min((s.Way-way)/max(1-way, 1e-12), 1), min((s.Time-time)/max(1-time, 1e-12), 1), s.Phase})
		}
	}
	return list
}

// Voyage is the way of a ship through the weather.
type Voyage struct {
	Starts Moment
	Meters int64
	Behind int64 // metres that are behind it already
	IsBack bool
	Course []float64 // of the line, see CoursesOf

	Kmh       float64 // in a calm sea
	Rules     SeaRules
	Waters    []SeaWater
	IsBehind  bool   // behind the islands
	Storm     string // what the player has chosen
	HasStood  bool   // it stands only once in a storm. If that stays, it goes on slowly.
	InConvoy  bool   // it is behind the icebreaker already
	TimesFast int    // for a test game, 0 is usual

	On func(day int) []SeaNow // for each of the waters
}

// Sailed is how such a voyage goes.
type Sailed struct {
	Moves  time.Duration // without the time in which it stands
	Pace   Pace
	Stands []SeaStand
	Storms []string // the waters in which it meets one, each of them once
	Meets  float64  // the highest waves
	Ice    float64  // the thickest that it goes through, in cm
	Convoy bool     // it follows the icebreaker there
	Visits []SeaVisit
}

// SeaVisit is a water that a ship crosses on a day.
type SeaVisit struct{ Day, Water int }

// SeaStand is where a ship stands because of the weather.
type SeaStand struct {
	Kind   string // StaySeaStorm or StayIcebreaker
	Meters int64  // of the line
	Takes  time.Duration
}

func (s Sailed) Takes() time.Duration {
	sum := s.Moves
	for _, x := range s.Stands {
		sum += x.Takes
	}
	return sum
}

const (
	thinIce     = 5.0 // cm. Less than that changes nothing.
	inThinIce   = 0.8 // of its speed
	convoyKmh   = 14
	convoyEvery = 6 * time.Hour // from midnight on, a ship with the others behind it

	iceGrows, iceMelts, mostIce = 0.18, 1.5, 40.0 // cm for each degree of a day
	// IceRemembers is how many days of weather decide about the ice.
	IceRemembers = 40
)

// IceAfter is how thick the ice is after some days, from the temperatures at noon.
func IceAfter(degrees []float64) (cm float64) {
	for _, t := range degrees {
		if t < 0 {
			cm -= t * iceGrows
		} else {
			cm -= t * iceMelts
		}
		cm = max(0, min(cm, mostIce))
	}
	return cm
}

// WorstIce is the most that it can be on the next day.
func WorstIce(cm float64, c Climate, d Date) float64 {
	const colder = 14 // than usual, which hardly ever happens
	return max(0, min(cm-min(0, max(c.usual(d)-colder, -18))*iceGrows, mostIce))
}

// UsualDegrees is what everybody expects of a day.
func (c Climate) UsualDegrees(d Date) float64 { return c.usual(d) }

// Everything is worked out in steps that are so long.
const seaStep = 10_000 // metres

func courseOf(a, b [2]float64) float64 {
	c := math.Atan2((b[0]-a[0])*math.Cos((a[1]+b[1])/2*math.Pi/180), b[1]-a[1]) * 180 / math.Pi
	return math.Mod(c+360, 360)
}

// CoursesOf is where a line leads, in degrees from north, for each step of its way.
func CoursesOf(meters int64, at func(meters int64) [2]float64) (list []float64) {
	for m := int64(0); m < meters; m += seaStep {
		list = append(list, courseOf(at(m), at(min(m+seaStep, meters))))
	}
	return list
}

// Sail works it out. Whoever looks at the sea again on a later day gets the same, as long as the weather is what
// people have expected.
func (v Voyage) Sail() (s Sailed) {
	way := 0
	if v.IsBehind {
		way = 1
	}
	line := func(gone int64) int64 { // metres of the line
		if v.IsBack {
			return v.Meters - gone
		}
		return gone
	}
	waterAt := func(gone int64) int {
		i := slices.IndexFunc(v.Waters, func(w SeaWater) bool { return line(gone) < w.Until[way] })
		if i < 0 {
			return len(v.Waters) - 1
		}
		return i
	}
	// Where the speed can change besides at midnight
	var borders []int64
	for m := v.Behind/seaStep*seaStep + seaStep; m < v.Meters; m += seaStep {
		borders = append(borders, m)
	}
	borders = append(borders, v.Rules.PilotMeters, v.Meters-v.Rules.PilotMeters, v.Meters)
	slices.SortFunc(borders, func(a, b int64) int { return cmp.Compare(a, b) })
	type piece struct {
		meters float64
		takes  time.Duration
		phase  string
		kmh    float64
	}
	var pieces []piece
	now, gone, stood, convoy := v.Starts, float64(v.Behind), v.HasStood, v.InConvoy
	fast := float64(max(v.TimesFast, 1))
	known, waters := -1, []SeaNow(nil)
	for _, end := range borders {
		if float64(end) <= gone {
			continue
		}
		middle := int64(gone+float64(end)) / 2
		course := v.Course[min(int(line(middle)/seaStep), len(v.Course)-1)]
		if v.IsBack {
			course += 180
		}
		for float64(end)-gone > 0.5 {
			i := waterAt(middle)
			if d := now.Day(); d != known || waters == nil {
				known, waters = d, v.On(d)
			}
			n := waters[i]
			waves := n.Waves
			if v.IsBehind {
				waves *= v.Rules.BehindWaves
			}
			tomorrow := Moment(now.Day()+1) * day
			kmh, phase := v.Kmh*n.slowed(course, waves), ""
			if v.IsBehind {
				kmh *= v.Rules.BehindSpeed
			}
			if n.Ice >= thinIce {
				waves = 0 // below the ice, the sea is quiet
			}
			s.Meets = max(s.Meets, waves)
			if x := (SeaVisit{now.Day(), i}); len(s.Visits) == 0 || s.Visits[len(s.Visits)-1] != x {
				s.Visits = append(s.Visits, x)
			}
			if waves > v.Rules.MostWaves {
				if !slices.Contains(s.Storms, v.Waters[i].ID) {
					s.Storms = append(s.Storms, v.Waters[i].ID)
				}
				if v.Storm != StormSlow && !v.IsBehind && !stood {
					stood = true
					s.Stands = append(s.Stands, SeaStand{StaySeaStorm, line(int64(gone)), tomorrow.Sub(now)})
					now = tomorrow
					continue
				}
				kmh, phase = v.Kmh*v.Rules.InStorm, PhaseSlowInStorm
			}
			if n.Ice >= thinIce {
				kmh, phase, s.Ice = v.Kmh*inThinIce, PhaseInIce, max(s.Ice, n.Ice)
				if n.Ice >= v.Rules.MostIce {
					if !convoy {
						convoy = true
						next := (now - rounded + Moment(convoyEvery) - 1) / Moment(convoyEvery) * Moment(convoyEvery)
						if takes := next.Sub(now); takes > 0 {
							s.Stands = append(s.Stands, SeaStand{StayIcebreaker, line(int64(gone)), takes})
							now = next
							continue // it can be another day by then
						}
					}
					kmh, phase, s.Convoy = min(v.Kmh, convoyKmh), PhaseInConvoy, true
				}
			}
			if middle < v.Rules.PilotMeters || middle > v.Meters-v.Rules.PilotMeters {
				if kmh > v.Rules.PilotKmh {
					kmh = v.Rules.PilotKmh
				}
				phase = PhasePilot
			}
			kmh *= fast
			takes := time.Duration((float64(end) - gone) / 1000 / kmh * float64(time.Hour))
			meters := float64(end) - gone
			if left := tomorrow.Sub(now); takes > left {
				takes = left
				meters = kmh * 1000 * left.Hours()
			}
			if k := len(pieces) - 1; k >= 0 && pieces[k].phase == phase && math.Abs(pieces[k].kmh-kmh) < 0.05*fast {
				pieces[k].meters, pieces[k].takes = pieces[k].meters+meters, pieces[k].takes+takes
			} else {
				pieces = append(pieces, piece{meters, takes, phase, kmh})
			}
			gone, now, s.Moves = gone+meters, now.Add(takes), s.Moves+takes
		}
		gone = float64(end)
	}
	all, done, over := float64(v.Meters-v.Behind), 0.0, time.Duration(0)
	for i, p := range pieces {
		done, over = done+p.meters, over+p.takes
		x := PaceStep{done / all, float64(over) / float64(max(s.Moves, 1)), p.phase}
		if i == len(pieces)-1 {
			x.Way, x.Time = 1, 1
		}
		s.Pace = append(s.Pace, x)
	}
	return s
}
