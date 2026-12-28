package game

// roadStop is a place to stop along a stored road. Times are driving time on
// that road in milliseconds.
type roadStop struct {
	ID string `json:"id"`
	At int64  `json:"at"` // where the vehicle leaves the road, or passes the stop

	// Only for a stop away from the road.
	Back     int64  `json:"back,omitempty"`    // where it is on the road again
	In       int64  `json:"in,omitempty"`      // id in route_cache of the road to the stop
	InRoute  string `json:"inRoute,omitempty"` // its public id, for the page
	InMs     int64  `json:"inMs,omitempty"`
	Out      int64  `json:"out,omitempty"`
	OutRoute string `json:"outRoute,omitempty"`
	OutMs    int64  `json:"outMs,omitempty"`
	Meters   int64  `json:"meters,omitempty"` // that the whole way is longer than the skipped part of the road, never negative
}
