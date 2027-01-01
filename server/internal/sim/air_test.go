package sim

import (
	"math/rand/v2"
	"testing"
	"time"
)

// The table that the player sees in the plan of a flight: more fuel means less freight, and a better
// chance to land in a fog.
func TestFuelOrFreight(t *testing.T) {
	a := Plane.Air
	const way, toBrno, fromPrague = 291_047, 118_400, 206_300
	wayKg, reserve := a.Fuel(way, toBrno, 1)
	if least := wayKg + reserve; wayKg != 290 || least != 590 {
		t.Errorf("to Vienna, it needs %d kg for the way and %d with the reserve", wayKg, least)
	}
	if w, r := a.Fuel(way, fromPrague, 1); w+r != 660 {
		t.Errorf("to Prague, it needs %d kg, want 660", w+r)
	}
	for _, tc := range []struct {
		hours       int
		left        float64
		fog, storms int
	}{{0, 3.0, 0, 0}, {1, 2.7, 20, 57}, {2, 2.4, 60, 100}, {3, 2.1, 100, 100}} {
		kg := 590 + 300*tc.hours
		if a.CanWait(kg-590) != time.Duration(tc.hours)*time.Hour {
			t.Errorf("%d kg are enough to wait for %v", kg, a.CanWait(kg-590))
		}
		if a.Most(tc.left, 0) < kg || a.Most(tc.left+0.1, 0) >= kg {
			t.Errorf("with %.1f t of freight, %d kg of fuel fit, want %d", tc.left, a.Most(tc.left, 0), kg)
		}
		if f, s := Lands(Fog, a.CanWait(kg-590)), Lands(Storm, a.CanWait(kg-590)); f != tc.fog || s != tc.storms {
			t.Errorf("after %d hours, it lands in %d of 100 fogs and %d of 100 storms, want %d and %d", tc.hours, f, s, tc.fog, tc.storms)
		}
	}
	if a.Most(0, 0) != a.TankKg || a.Most(3.6, 0) != 0 || a.Most(9, 0) != 0 {
		t.Error("the tank or the weight has no limit")
	}
}

// What the plan says about the weather has to come true.
func TestTheChancesOfAFlightAreRight(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	const n = 100_000
	for _, sky := range []Sky{Fog, Storm} {
		for _, waits := range []time.Duration{0, 45 * time.Minute, 2 * time.Hour, 3 * time.Hour} {
			lands := 0
			for range n {
				if ClosedBy(rng, sky) <= waits {
					lands++
				}
			}
			if got, want := 100*float64(lands)/n, float64(Lands(sky, waits)); got < want-0.7 || got > want+1.7 {
				t.Errorf("%s, and it can wait %v: it lands in %.1f of 100, and the plan says %.0f", sky, waits, got, want)
			}
		}
	}
	if ClosedBy(rng, Snow) != 0 || ClosedBy(rng, Clear) != 0 {
		t.Error("other weather closes an airport, too")
	}
	// The forecasts of the almanac, over many years.
	c := Climate{Swing: 1, Wind: 1}
	for ahead := 1; ahead <= 2; ahead++ {
		for _, season := range Seasons {
			said, came := 0.0, 0
			before := c.Typical(Date{Season: season, Day: 1})
			for i := range 40_000 {
				d := Date{Season: season, Day: 1 + i%DaysInSeason}
				real := c.Next(rng, d, before, false)
				early, late := c.Foretell(rng, d, before, real, false)
				forecast := late.Sky
				if ahead == 2 {
					forecast = early.Sky
				}
				said += float64(SkyChance(Fog, forecast, ahead, season))
				if real.Sky == Fog {
					came++
				}
				before = real
			}
			if got, want := 100*float64(came)/40_000, said/40_000; got > want+2.5 || got < want-4 {
				t.Errorf("%d days ahead in %s, a fog came in %.1f of 100, and the plans say %.1f", ahead, season, got, want)
			}
		}
	}
}
