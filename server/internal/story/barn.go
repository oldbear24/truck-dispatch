package story

// What somebody tells about a truck in a barn, see docs/STORY.md. Nobody knows what it is
// before the blanket is gone, so nothing here says more.

// Who tells it, as it is stored in the database.
const (
	BarnDriver = "driver"
	BarnOther  = "other" // another driver, with another story
	BarnLetter = "letter"
)

var barnWords = map[string]string{
	BarnDriver: "I asked for the way, and a farmer asked me if I know old trucks. Something big stands in his barn, under a blanket. He does not know what it is. The hens like it.",
	BarnOther:  "I stopped for a coffee, and the lady at the next table wants her barn back. There is something under a blanket in it. It was there when she bought the farm, and it has never moved.",
	BarnLetter: "Dear neighbour, I am selling the old farm. In the barn there is something under a blanket. My father never talked about it, and now nobody can ask him. Would you like to have it?",
}

// BarnWords returns the words of somebody.
func BarnWords(who string) string { return barnWords[who] }

// BarnNames are what everybody calls the old trucks.
var BarnNames = map[string]string{"murmel": "Murmel", "pelikan": "Pelikan"}
