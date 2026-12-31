package places

import "slices"

// Sight is a beautiful place that belongs to a city near by. A van stands there as in a
// town, but no usual load ever leads there. See sim.Sight.
type Sight struct {
	ID, City, Name string
	Lon, Lat       float64  // on a road that a van may use, also for the way back
	ClosedIn       []string // seasons
}

// Sights are all of them. A place that is stored never changes, so a released one does not
// change either.
func Sights() []Sight { return slices.Clone(sights) }

var sights = []Sight{
	{"grossglockner", "salzburg", "Großglockner", 12.7515, 47.0745, []string{"winter"}},
	{"hallstatt", "salzburg", "Hallstatt", 13.6470, 47.5560, nil},
	{"bastei", "dresden", "Bastei", 14.0560, 50.9672, nil},
	{"koenigsstuhl", "stralsund", "Königsstuhl", 13.6155, 54.5616, nil},
	{"adrspach", "hradec", "Adršpach", 16.1115, 50.6146, nil},
	{"snezka", "hradec", "Sněžka", 15.7340, 50.6940, nil},
	{"strbske-pleso", "poprad", "Štrbské Pleso", 20.0620, 49.1190, nil},
	{"ksiaz", "wroclaw", "Książ Castle", 16.2900, 50.8440, nil},
	{"koenigssee", "salzburg", "Königssee", 12.9870, 47.5905, nil},
	{"cesky-krumlov", "budejovice", "Český Krumlov", 14.3175, 48.8127, nil},
	{"neuschwanstein", "munich", "Neuschwanstein", 10.7370, 47.5560, nil},
}
