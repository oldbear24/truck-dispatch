package story

import "slices"

// Sight has the words for a beautiful place, see places.Sights. They are those of
// docs/STORY.md, which the owner has approved.
type Sight struct {
	ID    string
	Load  string // what somebody needs there
	Words string // on the postcard of the driver
}

// SightByID returns the words for a place that exists.
func SightByID(id string) Sight {
	return Sights[slices.IndexFunc(Sights, func(s Sight) bool { return s.ID == id })]
}

var Sights = []Sight{
	{"grossglockner", "A telescope for the mountain hut",
		"At 2,369 metres, even the van needs a break. A marmot has looked at our tyres. It seemed satisfied."},
	{"hallstatt", "A wedding cake",
		"The lake is so still that I saw two vans. I waved to the other one."},
	{"bastei", "Ropes for a climbing school",
		"These rocks have stood here for millions of years. I have stood here for ten minutes, and I am cold already."},
	{"koenigsstuhl", "40 pairs of rubber boots",
		"White rocks, green sea, grey van. Please let us wash it before the next picture."},
	{"adrspach", "A new boat for the small lake",
		"The rocks here have names: the Lovers, the Mayor, the Sugar Loaf. None of them looks like a van yet. I keep looking."},
	{"snezka", "Stamps for the post office at the top",
		"The cable car took our boxes to the top. The van wanted to go, too, but it has no ticket."},
	{"strbske-pleso", "Blankets for the hotel by the lake",
		"The air is so fresh here that I have put some of it into the tyres."},
	{"ksiaz", "A knight's armour",
		"The knight sat beside me the whole way. He did not talk much, but he was a good listener."},
	{"koenigssee", "A trumpet for the boat captain",
		"The captain played the trumpet, and the mountain played it back. I tried it with the horn. Now we have to leave."},
	{"cesky-krumlov", "Honey for the bears at the castle",
		"The bears looked at the honey, then at me, then at the honey again. I left quickly."},
	{"neuschwanstein", "400 candles",
		"The king who built this castle did not think of a parking place. I have been driving around it for half an hour."},
}
