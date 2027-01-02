package sim

import (
	"math/rand/v2"
	"slices"
	"strings"
)

// CarrierLook is how a train, a plane or a boat looks. It is only for the eyes.
type CarrierLook struct {
	Main   string   `json:"main"` // as #rrggbb
	Second string   `json:"second"`
	Scheme string   `json:"scheme"`
	Extras []string `json:"extras"`
}

// CarrierSchemes are the patterns of the two colours, the same as for trucks.
var CarrierSchemes = []string{"plain", "twotone", "roof", "band", "slash", "wave"}

// LookRules is what can be changed on a kind of carrier, and for how much.
type LookRules struct {
	Usual  CarrierLook
	Paint  Money // for any change of the colours or of the pattern
	Extras []LookExtra

	Letters, Digits int // of an own sign. Without any, nobody can choose it.
}

type LookExtra struct {
	ID    string `json:"id"`
	Price Money  `json:"price"`
}

// Price is what it costs to change a look. Taking something off is free.
func (r LookRules) Price(before, after CarrierLook) (sum Money) {
	if before.Main != after.Main || before.Second != after.Second || before.Scheme != after.Scheme {
		sum += r.Paint
	}
	for _, x := range r.Extras {
		if slices.Contains(after.Extras, x.ID) && !slices.Contains(before.Extras, x.ID) {
			sum += x.Price
		}
	}
	return sum
}

// Sign is the usual one of a carrier in a country, such as "299 204", "OK-NVT" or "09912345". There are
// no locomotives of class 299 and no boats with 099 in reality.
func (k LineKind) Sign(rng *rand.Rand, country string) string {
	some := func(from string, n int) string {
		b := make([]byte, n)
		for i := range b {
			b[i] = from[rng.IntN(len(from))]
		}
		return string(b)
	}
	switch {
	case k.Air != nil:
		return k.OwnSign(some("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 3), country)
	case k.Water != nil, k.Sea != nil:
		return "099" + some("0123456789", 5)
	}
	return k.OwnSign(some("0123456789", 3), country)
}

var planeCountries = map[string]string{"CZ": "OK", "AT": "OE", "DE": "D", "PL": "SP", "SK": "OM", "FI": "OH"}

// OwnSign is one with a text that somebody has chosen.
func (k LineKind) OwnSign(text, country string) string {
	if k.Air != nil {
		return planeCountries[country] + "-" + strings.ToUpper(text)
	}
	return "299 " + text
}

var trainLook = LookRules{Usual: CarrierLook{"#5fa23f", "#f3e6c3", "band", []string{}}, Paint: 1_500 * Euro, Digits: 3,
	Extras: []LookExtra{{"lamps-long", 400 * Euro}, {"horn-deep", 750 * Euro}, {"sign-front", 120 * Euro}, {"flags", 90 * Euro}}}

var planeLook = LookRules{Usual: CarrierLook{"#f4f6f7", "#5fa23f", "twotone", []string{}}, Paint: 1_200 * Euro, Letters: 3,
	Extras: []LookExtra{{"nose-stripe", 300 * Euro}, {"lights-bright", 600 * Euro}, {"sign-nose", 120 * Euro}, {"flag-tail", 150 * Euro}}}

var boatLook = LookRules{Usual: CarrierLook{"#22384c", "#5fa23f", "plain", []string{}}, Paint: 1_800 * Euro,
	Extras: []LookExtra{{"flag-stern", 60 * Euro}, {"lamps-deck", 450 * Euro}, {"horn-deep", 750 * Euro}, {"sign-bow", 120 * Euro}, {"flowers", 40 * Euro}}}
