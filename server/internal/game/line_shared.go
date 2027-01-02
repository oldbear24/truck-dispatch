package game

import (
	"slices"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Two lines of a kind can share a stop: a port at the end of one river way and the beginning of the next, or an airport
// that is beside one line and at the end of another. What is there only once belongs to both: the runways and when they
// are closed, the stands, the berths, and the others who use them. All of that counts on the host of the stop, which is
// the first line that has it. So that line stays as it was before the other one came. Land, orders, wagons and the
// carriers themselves belong to one line.

// hostOf is the number of that line in allLines.
func hostOf(l line, stop string) int {
	for i, x := range allLines {
		if x.id == l.id || x.kind.ID == l.kind.ID && x.hasStop(stop) {
			return i
		}
	}
	return 0
}

// host is the line on which the place of something at a stop counts.
func (g *Game) host(l line, stop string) line {
	x := allLines[hostOf(l, stop)]
	if x.id == l.id {
		return l
	}
	if open, err := g.line(x.id); err == nil {
		return open
	}
	return g.ready(x) // its other stop is not in this world
}

// slotLine is the id of the line under which a slot is stored.
func (l line) slotLine(s sim.Slot) string {
	if _, stop, _ := s.Space(); l.hasStop(stop) {
		return allLines[hostOf(l, stop)].id
	}
	return l.id
}

// allStops are the two stops of a line, and the airport beside it.
func (l line) allStops() []string {
	if l.alternate == nil {
		return l.stops[:]
	}
	return append(slices.Clone(l.stops[:]), l.alternate.ID)
}

// sharedStops are those with another host, and their hosts.
func (l line) sharedStops() (stops, hosts []string) {
	for _, stop := range l.allStops() {
		if x := allLines[hostOf(l, stop)]; x.id != l.id {
			stops, hosts = append(stops, stop), append(hosts, x.id)
		}
	}
	return stops, hosts
}
