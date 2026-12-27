// Package sim holds the game rules. It does no I/O, reads no clock and takes
// randomness as an argument, so the same inputs always give the same result.
package sim

import "time"

// DefaultSpeed is how many game hours pass per real hour.
const DefaultSpeed = 4.0

// RealDuration converts a game duration to the real time it takes.
func RealDuration(game time.Duration, speed float64) time.Duration {
	return time.Duration(float64(game) / speed)
}
