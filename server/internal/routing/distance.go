package routing

// Distance is in metres, as the crow flies, and good for some hundred kilometres.
func Distance(a, b LonLat) float64 { return distance(a, b) }
