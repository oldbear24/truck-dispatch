package sim

import (
	"slices"
	"time"
)

// Season is a quarter of the game year.
type Season string

const (
	Spring Season = "spring"
	Summer Season = "summer"
	Autumn Season = "autumn"
	Winter Season = "winter"
)

// Seasons are all of them, in the order of the year.
var Seasons = []Season{Spring, Summer, Autumn, Winter}

// DaysInSeason are game days. With the usual speed, that is one real week.
const DaysInSeason = 28

// Date is a day in the game year.
type Date struct {
	Year   int // from 1
	Season Season
	Day    int // from 1 to DaysInSeason
}

// DateOf returns the date of a game day. Days count from 0, the one on which the
// world began. So every world begins on the first day of spring.
func DateOf(day int) Date {
	season := day / DaysInSeason
	return Date{season/len(Seasons) + 1, Seasons[season%len(Seasons)], day%DaysInSeason + 1}
}

// IsChristmas reports whether the lights are on.
func (d Date) IsChristmas() bool { return d.Season == Winter && d.Day >= 3 && d.Day <= 10 }

const gameDay = 24 * time.Hour

// Day returns which game day it is at a real moment, counted from 0. It changes
// at midnight of the game clock.
func (c Clock) Day(real time.Time) int {
	return int(c.Game(real).UTC().Truncate(gameDay).Sub(c.firstMidnight()) / gameDay)
}

// DayStart returns the first real millisecond of a game day.
func (c Clock) DayStart(day int) time.Time {
	real := c.Epoch.Add(c.Real(c.firstMidnight().Add(time.Duration(day) * gameDay).Sub(c.Epoch))).Truncate(time.Millisecond)
	for c.Day(real) < day {
		real = real.Add(time.Millisecond)
	}
	return real
}

func (c Clock) firstMidnight() time.Time { return c.Epoch.UTC().Truncate(gameDay) }

// wanted is the cargo of which there is more in a season. Everybody may know it.
// At least two of them go on a normal trailer, so that everybody notices the season.
var wanted = map[Season][]string{
	Spring: {"building_material", "plants", "timber"},
	Summer: {"beverages", "cooled_food", "parcels"},
	Autumn: {"grain", "potatoes", "furniture"},
	Winter: {"salt", "heating_material", "parcels", "food"},
}

const (
	wantedOften = 2    // times as often as in the rest of the year
	wantedPay   = 1.08 // relative to the rest of the year
	otherPay    = 1.00 // of all other cargo. Less than 1 would take something away from everybody who has only normal trailers.
)

// Wanted returns which cargo customers want more than usual.
func (s Season) Wanted() []string { return slices.Clone(wanted[s]) }

// Good is a kind of cargo that a city sends, with the pay of the season.
type Good struct {
	Cargo
	Often int // relative to the others
}

// Goods returns what a city sends in a season: what it always sends, and those
// of its seasonal cargoes that are wanted now. Nothing else about the city goes
// in here, so what changes with the season tells nobody whether the city is good
// or poor. Without a season, it is what the city usually sends. Normal and special
// trailers have lists of their own, see Split.
func (s Season) Goods(sends, seasonal []string) (goods []Good) {
	for i, id := range sends {
		g := Good{s.Price(CargoByID(id)), len(sends) - i}
		if slices.Contains(wanted[s], id) {
			g.Often *= wantedOften
		}
		goods = append(goods, g)
	}
	for _, id := range seasonal {
		if slices.Contains(wanted[s], id) && !slices.Contains(sends, id) {
			goods = append(goods, Good{s.Price(CargoByID(id)), len(sends)})
		}
	}
	return goods
}

// Price returns a cargo with what it pays in a season.
func (s Season) Price(c Cargo) Cargo {
	switch {
	case s == "":
	case slices.Contains(wanted[s], c.ID):
		c.Pay *= wantedPay
	default:
		c.Pay *= otherPay
	}
	return c
}
