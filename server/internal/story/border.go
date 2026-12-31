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

// AtBorder puts the names into one of these texts.
func AtBorder(text, region string, towns []string) string {
	list := strings.Join(towns, ", ")
	if n := len(towns); n > 1 {
		list = strings.Join(towns[:n-1], ", ") + " and " + towns[n-1]
	}
	return strings.NewReplacer("{region}", region, "{towns}", list).Replace(text)
}
