// Package sim holds the game rules. It does no I/O, reads no clock and takes
// randomness as an argument, so the same inputs always give the same result.
package sim

import "time"

// DefaultSpeed is how many game hours pass per real hour.
const DefaultSpeed = 4.0

// Clock maps real time to game time. Both agree at Epoch.
type Clock struct {
	Epoch time.Time
	Speed float64
}

// Game returns the game time at a real moment.
func (c Clock) Game(real time.Time) time.Time {
	return c.Epoch.Add(time.Duration(float64(real.Sub(c.Epoch)) * c.Speed))
}

// Real returns how much real time a game duration takes.
func (c Clock) Real(game time.Duration) time.Duration {
	return time.Duration(float64(game) / c.Speed)
}
