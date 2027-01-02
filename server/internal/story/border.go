package story

import "strings"

// Opening is everything that one reads while a new part of the map opens.
type Opening struct {
	Soon, Begins, Opened, OpenedAlone string // the news
	SignTitle, Sign, SignAlone        string // the sign that stays at the border
}

// Border has the words for the opening of a border, see docs/STORY.md. {region} stands for the new
// part of the map, and {towns} for some of the cities near it.
var Border = Opening{
	Soon:        "The border to {region} opens soon. The road is almost ready, but the barrier is still down. In a few hours, the cities near the border send for building material.",
	Begins:      "{towns} send for building material for the border to {region}. Every load helps. When enough has arrived, the barrier goes up for everybody.",
	Opened:      "The barrier is up! The road to {region} is open for everybody. Thank you to all who have brought something. The first loads from there come in the next minutes.",
	OpenedAlone: "The barrier is up. The road to {region} is open for everybody. The first loads from there come in the next minutes.",
	SignTitle:   "Welcome to {region}",
	Sign:        "This border was opened by:",
	SignAlone:   "Nobody knows who opened this barrier. One morning, it was up.",
}

// Sea has the same words for a part of the map behind the sea, where the first ferry waits for its
// ramp and not for a barrier.
var Sea = Opening{
	Soon:        "The first ferry to {region} sails soon. The quay is almost ready, but the ramp is still up. In a few hours, the cities near the sea send for building material.",
	Begins:      "{towns} send for building material for the ferry to {region}. Every load helps. When enough has arrived, the ramp goes down for everybody.",
	Opened:      "The ramp is down! The ferry to {region} takes everybody from now on. Thank you to all who have brought something. The first loads from there come in the next minutes.",
	OpenedAlone: "The ramp is down. The ferry to {region} takes everybody from now on. The first loads from there come in the next minutes.",
	SignTitle:   "Welcome to {region}",
	Sign:        "This quay was finished by:",
	SignAlone:   "Nobody knows who finished this quay. One morning, the ramp was down.",
}

// PartNews is what the news tell about one part of the map besides that, before its border opens and
// on the day. A part without an entry has only the texts for every border.
type PartNews struct{ Before, OnTheDay string }

var PartsOfTheMap = map[string]PartNews{
	"eastern-poland": {
		"The map ends in the middle of Poland, and every driver asks what comes behind it. Soon you can see for yourself: from the mountains behind Kraków to the sea in Gdańsk, and east until the storks stop counting trucks. Fill up your tank and your thermos.",
		"Eleven new cities are open: Warsaw, Łódź, Poznań, Gdańsk, Kraków, Bydgoszcz, Toruń, Lublin, Rzeszów, Białystok and Olsztyn. Some old roads can be shorter from today. Nobody has written down yet which city gives a lot. You know the pencil that we mean.",
	},
	"finland": {
		"In the ports, people talk about a ship that sails north for a night and a day. Behind the sea is a land with more lakes than anybody has counted, where the elk has the right of way because nobody argues with it. Soon you can take your truck there. Pack a second thermos.",
		"Nine cities behind the sea are open: Helsinki, Turku, Tampere, Lahti, Jyväskylä, Kuopio, Vaasa, Oulu and Rovaniemi. Trucks pay no tolls there, and the sun keeps its own hours in the far north. Nobody has written down yet which city gives a lot.",
	},
}

// AtBorder puts the names into one of these texts.
func AtBorder(text, region string, towns []string) string {
	list := strings.Join(towns, ", ")
	if n := len(towns); n > 1 {
		list = strings.Join(towns[:n-1], ", ") + " and " + towns[n-1]
	}
	return strings.NewReplacer("{region}", region, "{towns}", list).Replace(text)
}
