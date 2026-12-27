package push

import (
	"time"
	_ "time/tzdata" // the server's system may not know the time zones
)

// quietHours is the part of a player's day in which no device makes a sound. It
// can go across midnight. If both ends are the same, there is none.
type quietHours struct {
	from, to int // minutes of the day
	zone     *time.Location
}

func (q quietHours) contains(t time.Time) bool {
	local := t.In(q.zone)
	minute := local.Hour()*60 + local.Minute()
	if q.from <= q.to {
		return q.from <= minute && minute < q.to
	}
	return minute >= q.from || minute < q.to
}

// next returns when the next quiet hours after t start. If a day skips that
// time because the clocks change, it is right after the gap.
func (q quietHours) next(t time.Time) time.Time {
	local := t.In(q.zone)
	for day := 0; ; day++ {
		start := time.Date(local.Year(), local.Month(), local.Day()+day, 0, q.from, 0, 0, q.zone)
		if start.After(t) {
			return start
		}
	}
}

// zoneOf knows the names that browsers use, like "Europe/Prague".
func zoneOf(name string) (*time.Location, bool) {
	if name == "" || name == "Local" || len(name) > 64 {
		return nil, false
	}
	zone, err := time.LoadLocation(name)
	return zone, err == nil
}
