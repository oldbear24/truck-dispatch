package places

import "slices"

// Point is a position on the map.
type Point struct{ Lon, Lat float64 }

// GreatRoad is a mountain pass, a long tunnel or a large bridge for which a company gets a badge.
type GreatRoad struct {
	ID, Name string
	Kind     string // pass, tunnel or bridge
	Country  string
	Fact     string  // from the map. Where the map and other sources differ a little, it says "more than".
	Beside   float64 // how far a road may be from the points in metres, 0 for the usual distance
	Through  []Point // from one end to the other. At a pass, these are three kilometres of the road.

	From, To, Vehicle string // two places whose road leads there, for the check at GitHub
}

// GreatRoads are all of them. New ones come at the end, and the server then looks for them on
// all old trips, too. A released one never goes away.
//
// Each of them lies on roads between places of the game, and the points are cut out of such a
// road (OpenStreetMap, ODbL). Only vans get to the Großglockner, and to those in a city mostly
// vans. The new bridge to Rügen has the old dam right beside it.
func GreatRoads() []GreatRoad { return slices.Clone(greatRoads) }

var greatRoads = []GreatRoad{
	{"hochtor", "Großglockner High Alpine Road", "pass", "AT", "2,504 m high", 0, []Point{{12.84042, 47.07368}, {12.84204, 47.07837}, {12.84259, 47.08119}, {12.83912, 47.0863}, {12.83783, 47.09024}}, "grossglockner", "salzburg-siezenheim", "van"},
	{"semmering", "Semmering Tunnel", "tunnel", "AT", "3.4 km long", 0, []Point{{15.84973, 47.63835}, {15.84571, 47.63202}, {15.83676, 47.62739}, {15.82589, 47.62534}, {15.81547, 47.62561}}, "vienna-wiener-neudorf", "klagenfurt-hoertendorf", "truck"},
	{"bosruck", "Bosruck Tunnel", "tunnel", "AT", "5.5 km long", 0, []Point{{14.34816, 47.59083}, {14.35021, 47.60218}, {14.34941, 47.61471}, {14.34024, 47.62565}, {14.33135, 47.63556}}, "graz-thondorf", "linz-hoersching", "truck"},
	{"plabutsch", "Plabutsch Tunnel", "tunnel", "AT", "9.9 km long", 0, []Point{{15.40423, 47.03291}, {15.37974, 47.04119}, {15.37905, 47.0634}, {15.37962, 47.08569}, {15.37977, 47.10619}}, "graz-thondorf", "linz-hoersching", "truck"},
	{"tauern", "Tauern Tunnel", "tunnel", "AT", "6.5 km long", 0, []Point{{13.43766, 47.18331}, {13.43026, 47.19576}, {13.42712, 47.21032}, {13.42398, 47.22488}, {13.42176, 47.23828}}, "klagenfurt-viktring", "salzburg-siezenheim", "truck"},
	{"rennsteig", "Rennsteig Tunnel", "tunnel", "DE", "7.9 km long", 0, []Point{{10.77413, 50.71177}, {10.75239, 50.703}, {10.72974, 50.69257}, {10.7088, 50.68087}, {10.68956, 50.67075}}, "erfurt-thoerey", "wuerzburg-rottendorf", "truck"},
	{"elbe-tunnel", "Elbe Tunnel", "tunnel", "DE", "3.1 km long", 0, []Point{{9.9282, 53.53779}, {9.92023, 53.54116}, {9.91155, 53.54481}, {9.90291, 53.5485}, {9.89783, 53.55333}}, "hamburg-altenwerder", "hamburg-pinneberg", "van"},
	{"koehlbrand", "Köhlbrand Bridge", "bridge", "DE", "3.6 km long", 0, []Point{{9.92347, 53.51781}, {9.93251, 53.52221}, {9.9459, 53.52068}, {9.95874, 53.51779}, {9.97005, 53.5172}}, "hamburg-altenwerder", "hamburg-hammerbrook", "van"},
	{"ruegen", "Rügen Bridge", "bridge", "DE", "2.8 km long", 40, []Point{{13.10242, 54.30188}, {13.10755, 54.30673}, {13.11626, 54.31058}, {13.12433, 54.31488}, {13.13176, 54.31884}}, "stralsund-luedershagen", "stralsund-bergen", "van"},
	{"bumbalka", "Bumbálka Pass", "pass", "CZ", "870 m high", 0, []Point{{18.41539, 49.38802}, {18.4119, 49.39321}, {18.40995, 49.39896}, {18.40196, 49.39974}, {18.39417, 49.40168}}, "zilina-hricov", "ostrava-hrabova", "truck"},
	{"blanka", "Blanka Tunnel", "tunnel", "CZ", "more than 5 km long", 0, []Point{{14.4018, 50.09647}, {14.4138, 50.09793}, {14.41719, 50.10469}, {14.4226, 50.11228}, {14.43456, 50.11373}}, "prague-kladno", "prague-horni-pocernice", "van"},
	{"radotin", "Radotín Bridge", "bridge", "CZ", "2.3 km long", 0, []Point{{14.37439, 49.99485}, {14.37683, 49.99295}, {14.38033, 49.99146}, {14.38391, 49.99005}, {14.38721, 49.98876}}, "prague-kladno", "prague-lipence", "van"},
	{"certovica", "Čertovica Pass", "pass", "SK", "more than 1,200 m high", 0, []Point{{19.71758, 48.90162}, {19.72614, 48.90364}, {19.73591, 48.90551}, {19.74153, 48.90986}, {19.7446, 48.91542}}, "banskabystrica-salkova", "poprad-svit", "truck"},
	{"branisko", "Branisko Tunnel", "tunnel", "SK", "5 km long", 0, []Point{{20.90446, 48.99649}, {20.88972, 48.99977}, {20.87492, 49.00529}, {20.85979, 49.01031}, {20.84431, 49.01051}}, "kosice-juh", "poprad-matejovce", "truck"},
	{"visnove", "Višňové Tunnel", "tunnel", "SK", "more than 7 km long", 0, []Point{{18.88606, 49.13483}, {18.8628, 49.13574}, {18.83773, 49.13849}, {18.81294, 49.142}, {18.79312, 49.14999}}, "zilina-martin", "zilina-teplicka", "van"},
	{"danube", "Danube Bridge near Bratislava", "bridge", "SK", "2.9 km long", 0, []Point{{17.16906, 48.08788}, {17.16067, 48.08558}, {17.15155, 48.08307}, {17.14243, 48.08057}, {17.13404, 48.07827}}, "bratislava-palenisko", "vienna-freudenau", "truck"},
	{"szklarska", "Szklarska Pass", "pass", "PL", "886 m high", 0, []Point{{15.42509, 50.80582}, {15.42797, 50.81173}, {15.43335, 50.81739}, {15.4417, 50.82149}, {15.44779, 50.82629}}, "liberec-dolni-nadrazi", "wroclaw-katy-wroclawskie", "truck"},
	{"redzinski", "Rędzin Bridge", "bridge", "PL", "more than 1.7 km long", 0, []Point{{16.95139, 51.15159}, {16.95548, 51.15415}, {16.95992, 51.15694}, {16.96439, 51.15971}, {16.96876, 51.16208}}, "wroclaw-klecina", "wroclaw-trzebnica", "van"},
}
