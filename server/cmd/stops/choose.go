package main

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strings"
)

type stop struct {
	id, kind   string // see the ranks
	trucks     bool   // a big truck may stop there
	fuel       bool
	name, near string // near is the next village or town
	country    string // such as "DE"
	lat, lon   float64
}

type town struct {
	name     string
	lat, lon float64
}

// ranks say which kind stays when several things on the map are one real place.
var ranks = map[string]int{"services": 0, "rest_area": 1, "parking": 2, "fuel": 3}

// stopOf reads what a thing on the map is for a driver, if anything.
func stopOf(tags map[string]string) (stop, bool) {
	is := func(key string, values ...string) bool { return slices.Contains(values, tags[key]) }
	if is("access", "private", "no", "customers", "permit") || is("disused", "yes") || is("abandoned", "yes") {
		return stop{}, false
	}
	places := tags["capacity:hgv"]
	forTrucks := is("hgv", "yes", "designated", "only", "official") || places != "" && places != "0" && places != "no"
	switch {
	case is("highway", "services", "rest_area"):
		// Hardly any of them says that trucks may stop, because everybody knows
		// it. But hikers and cyclists have some, too, and in Poland the forests. The
		// police also checks trucks at real rest areas, and those have toilets.
		if isForHikers.MatchString(tags["name"]) || isWorkshop.MatchString(tags["name"]) || ofForests.MatchString(tags["operator"]) || is("police", "checkpoint") && !is("toilets", "yes") ||
			is("bicycle", "designated") || is("hiking", "yes") {
			return stop{}, false
		}
		if tags["name"] == "" && fuelCompany.MatchString(tags["operator"]) { // an ordinary fuel station, often in Slovak cities
			return stop{kind: "fuel", trucks: forTrucks, fuel: true}, true
		}
		return stop{kind: tags["highway"], trucks: !is("hgv", "no"), name: placeName(tags["name"])}, true
	case is("amenity", "parking") && forTrucks:
		return stop{kind: "parking", trucks: true}, true // their names are mostly "TRUCK" or a company
	case is("amenity", "fuel"):
		return stop{kind: "fuel", trucks: forTrucks || is("fuel:HGV_diesel", "yes"), fuel: true}, true // named after brands
	}
	return stop{}, false
}

var (
	// A "MOP" is a rest area on a Polish motorway, but a "MOR" is one for
	// cyclists, and a "miejsce postoju" is a small parking place in a forest.
	isForHikers = regexp.MustCompile(`(?i)wander|fahrrad|radweg|radler|cyklo|rower|grillplatz|schutzhütte|spielplatz|bushalte|haltestelle|\bMOR\b|leśn|kąpielisk|przystań|miejsce postoju|agroturystyka|ośrodek|^bänke$|hängematten|hügelgräber|waldklassenzimmer|sportheim|^lavička$|^stacja [^p]`)
	fuelCompany = regexp.MustCompile(`(?i)slovnaft|omv|orlen|oil|fuel`)
	isWorkshop  = regexp.MustCompile(`(?i)pneuservis|tachogra`)
	ofForests   = regexp.MustCompile(`(?i)nadleśnictwo|lasy państwowe|\bALP\b`)

	// Brands and companies do not belong into the game. What remains of a name
	// without them is still the name of the place.
	company = regexp.MustCompile(`(?i)\b(aral|shell|esso|total(energies)?|omv|jet|mol|orlen|benzina|eni|agip|bp|avia|hem|star|hoyer|serways|tank ?& ?rast|raiffeisen|bft|oil!?|euro ?rastpark|maxi|24|mcdonald'?s|burger king|kfc|subway|nordsee|dinea|marché|starbucks|big ?bistro|motorest|bon ?point|robin ?oil|tank ?ono|eurooil|čepro|lukoil|slovnaft|lotos|bliska|moya|circle ?k|amic|pieprzyk|huzar|citronex|delta ?trans|skd|polcar|dagata|rosis|bz|port ?20[01]0|score|asfinag|landzeit|rosenberger|huter|dokl|autohof bergler|rosi[’']s|sortimo|abc|neste( k)?|st1|teboil|seo|gasum|sata1|cng|lng|juustoportti|pirkanhovi|pukaron paroni|tuuliharja|tuuliruusu|riviera|tamppari)\b|lähi-|kyläseppä|aapiskukko|kitusen kievari|rahkomet.*`)
	legal   = regexp.MustCompile(`(?i)\b(gmbh|ag|kg|co|ohg|e\. ?k|s\. ?r\. ?o|spol|a\. ?s|inc|ltd|sp\. ?z ?o\. ?o|sp\. ?j|s\. ?a)\b\.?`)

	// These alone say nothing about where it is.
	nothing = regexp.MustCompile(`(?i)^(\W|\d|lkw|truck|tir|stop|center|centrum|parking|park|parkplatz|rastplatz|rasthof|raststätte|rastanlage|raststation|rasthaus|kettenan?legeplatz|kettenablegeplatz|privatparkplatz|trucker hof|service|station|rest ?area|autohof|odpočívka|odpočívadlo|parkoviště|tankstelle|čerpací stanice|restaurant|restaurace|motel|hotel|bistro|imbiss|p\+?r?|wc|süd|nord|ost|west|links|rechts|vlevo|vpravo|mop|miejsce|odpoczynku|obsługi|podróżnych|postojowe|stacja|paliw|benzynowa|zajazd|restauracja|auto ?port|północ|południe|wschód|zachód|i{1,3}|levähdysalue|levähdyspaikka|taukopaikka|huoltoasema|uimaranta|[pe])*$`)

	// "MOP (III) Mszana Północ A1": how large it is and the number of the road.
	category = regexp.MustCompile(`^MOP \(?I{1,3}\)? `)
	// "Kynek - Smer NR (R1A - Pravý)": the side of the road is for the drivers there.
	direction = regexp.MustCompile(`(?i) [-–] smer .*`)
	roadSign  = regexp.MustCompile(` [AS]\d+$`)
	brackets  = regexp.MustCompile(`\(\s*\)`)
)

// placeName returns the name of a place without brands, or nothing if it is only
// that of a company.
func placeName(name string) string {
	if legal.MatchString(name) {
		return ""
	}
	name, _, _ = strings.Cut(name, ",")     // "Klíčany, D8, km 3.1"
	name = strings.TrimPrefix(name, "PWC ") // "Parkplatz mit WC", a sign and no name
	name = direction.ReplaceAllString(name, "")
	if strings.HasPrefix(name, "MOP ") {
		name = category.ReplaceAllString(roadSign.ReplaceAllString(name, ""), "MOP ")
	}
	name = strings.Join(strings.Fields(brackets.ReplaceAllString(company.ReplaceAllString(name, " "), " ")), " ")
	name = strings.Trim(name, " -–,;/&")
	if nothing.MatchString(name) || len([]rune(name)) > 40 {
		return ""
	}
	first := []rune(name)
	return strings.ToUpper(string(first[0])) + string(first[1:])
}

const (
	samePlace = 0.2 // km
	mapDegree = 111.195
)

func distance(latA, lonA, latB, lonB float64) float64 {
	return mapDegree * math.Hypot((lonB-lonA)*math.Cos((latA+latB)/2*math.Pi/180), latB-latA)
}

// cells finds things near a point without looking at all of them.
type cells map[[2]int][]int

func cell(lat, lon float64) [2]int {
	return [2]int{int(math.Floor(lat * 20)), int(math.Floor(lon * 12))} // about 5.5 km
}

func (c cells) add(i int, lat, lon float64) {
	k := cell(lat, lon)
	c[k] = append(c[k], i)
}

func (c cells) around(lat, lon float64, do func(i int)) {
	k := cell(lat, lon)
	for y := k[0] - 1; y <= k[0]+1; y++ {
		for x := k[1] - 1; x <= k[1]+1; x++ {
			for _, i := range c[[2]int{y, x}] {
				do(i)
			}
		}
	}
}

// choose makes one stop out of everything that belongs together: parking places
// and fuel stations are parts of the services around them. The two sides of a
// motorway stay apart, because each of them is mapped as services of its own.
func choose(found []stop, towns []town) (list []stop) {
	found = slices.DeleteFunc(found, func(s stop) bool { return s.lat == 0 })
	slices.SortFunc(found, func(a, b stop) int {
		return cmp.Or(cmp.Compare(ranks[a.kind], ranks[b.kind]), cmp.Compare(btoi(a.name == ""), btoi(b.name == "")), cmp.Compare(btoi(!a.trucks), btoi(!b.trucks)), cmp.Compare(a.id, b.id))
	})
	near := cells{}
	seen := map[string]bool{} // on a border, two files have the same place
	for _, s := range found {
		if seen[s.id] {
			continue
		}
		seen[s.id] = true
		part, least := -1, samePlace
		near.around(s.lat, s.lon, func(i int) {
			// Two named areas are never one place, but the same area is often mapped twice.
			if other := list[i]; ranks[s.kind] < 2 && s.name != "" && s.name != other.name {
				return
			}
			if d := distance(s.lat, s.lon, list[i].lat, list[i].lon); d < least {
				part, least = i, d
			}
		})
		if part < 0 {
			near.add(len(list), s.lat, s.lon)
			list = append(list, s)
			continue
		}
		list[part].fuel = list[part].fuel || s.fuel
		// With parking for trucks next to it, a fuel station is good for them, too.
		list[part].trucks = list[part].trucks || s.trucks
	}
	places := cells{}
	for i, t := range towns {
		places.add(i, t.lat, t.lon)
	}
	for i := range list {
		s, least := &list[i], math.Inf(1)
		places.around(s.lat, s.lon, func(j int) {
			if d := distance(s.lat, s.lon, towns[j].lat, towns[j].lon); d < least {
				s.near, least = towns[j].name, d
			}
		})
	}
	slices.SortFunc(list, func(a, b stop) int { return cmp.Or(cmp.Compare(ranks[a.kind], ranks[b.kind]), cmp.Compare(a.id, b.id)) })
	return list
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

// isBehindTheMap reports whether the map ends at the border of a country. The files have
// a few of its stops, but no road of the game leads there. Those of Hungary, Denmark and
// the Netherlands were released before this rule, so they stay.
func isBehindTheMap(country string) bool {
	return slices.Contains([]string{"BY", "CH", "IT", "LI", "LT", "RU", "SI", "UA"}, country)
}
