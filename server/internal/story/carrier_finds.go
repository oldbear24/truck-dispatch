package story

// What somebody writes about a train, a plane or a boat in a shed, see docs/STORY.md.

var findWords = map[string]string{
	"train": "Dear neighbour, behind our station there is a shed, and nobody can find the key. Through a hole in the door, one sees wheels. Very big wheels. Would you like to have what is in there?",
	"plane": "Dear neighbour, I wanted to park my tractor in the old hangar, but there is something in it already. It has wings, and a family of owls. The owls are moving out this week. Would you like to have the rest?",
	"boat":  "Dear neighbour, the water in our old harbour is very low this year, and now a chimney looks out of it. The ducks sit on it and are very proud. Would you like to have what is below?",
}

// FindWords returns the letter about one kind.
func FindWords(kind string) string { return findWords[kind] }

// FindNames are what everybody calls them.
var FindNames = map[string]string{"rail_old": "Bublina", "air_old": "Beruška", "river_old": "Mrož"}
