package story

import "strings"

// Border has the words for the opening of a border, see docs/STORY.md. {region} stands for the new
// part of the map, and {towns} for some of the cities near it.
var Border = struct {
	Soon, Begins, Opened, OpenedAlone string // the news
	SignTitle, Sign, SignAlone        string // the sign that stays at the border
}{
	Soon:        "The border to {region} opens soon. The road is almost ready, but the barrier is still down. In a few hours, the cities near the border send for building material.",
	Begins:      "{towns} send for building material for the border to {region}. Every load helps. When enough has arrived, the barrier goes up for everybody.",
	Opened:      "The barrier is up! The road to {region} is open for everybody. Thank you to all who have brought something. The first loads from there come in the next minutes.",
	OpenedAlone: "The barrier is up. The road to {region} is open for everybody. The first loads from there come in the next minutes.",
	SignTitle:   "Welcome to {region}",
	Sign:        "This border was opened by:",
	SignAlone:   "Nobody knows who opened this barrier. One morning, it was up.",
}

// PartNews is what the news tell about one part of the map besides that, before its border opens and
// on the day. A part without an entry has only the texts for every border.
type PartNews struct{ Before, OnTheDay string }

var PartsOfTheMap = map[string]PartNews{
	"eastern-poland": {
		"The map ends in the middle of Poland, and every driver asks what comes behind it. Soon you can see for yourself: from the mountains behind Kraków to the sea in Gdańsk, and east until the storks stop counting trucks. Fill up your tank and your thermos.",
		"Eleven new cities are open: Warsaw, Łódź, Poznań, Gdańsk, Kraków, Bydgoszcz, Toruń, Lublin, Rzeszów, Białystok and Olsztyn. Some old roads can be shorter from today. Nobody has written down yet which city gives a lot. You know the pencil that we mean.",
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
