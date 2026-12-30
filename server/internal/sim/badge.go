package sim

// BadgesAt are the distances in kilometres for which a vehicle gets a badge. A truck drives
// about 2,000 km in a real day. Released ones never change.
var BadgesAt = []int64{10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000}

// BadgeFor returns the highest badge for a distance, or 0.
func BadgeFor(meters int64) (km int64) {
	for _, b := range BadgesAt {
		if meters >= b*1000 {
			km = b
		}
	}
	return km
}

// NextBadge returns the one after that, or 0 if there is none.
func NextBadge(meters int64) int64 {
	for _, b := range BadgesAt {
		if meters < b*1000 {
			return b
		}
	}
	return 0
}
