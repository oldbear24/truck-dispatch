package story

import (
	"math/rand/v2"
	"strconv"
	"strings"
)

// What a driver writes when something happens on the road. <place> is a village
// or town near by. They never tell more than they can know at that moment.
var fromTheRoad = map[string][]string{
	// Broken down
	"flat_tyre": {
		"{Bang|Pfff}. That was a tyre. I stand near <place> and {look at it|try to be nice to it}. It does not help.",
		"We have a flat tyre near <place>. The good news: only {one|one of many}.",
	},
	"battery": {
		"I turned the engine off for {a minute|one phone call}. Now it does not want to go on. The battery is empty, near <place>.",
		"The battery is dead, near <place>. The {radio|heater|kettle} was nice, though.",
	},
	"hose": {
		"A hose of the brakes is broken, near <place>. The truck brakes {very well|perfectly} now. It only does not stop doing it.",
		"It hisses like {a snake|my old cat}. A brake hose, near <place>. I don't go one metre like this.",
	},
	"belt": {
		"First it {sang|whistled}, then it was quiet. The belt of the engine is gone, near <place>.",
		"The belt is broken, near <place>. My {grandmother|uncle} used a stocking for this. I only have {socks|one sock}.",
	},
	"lights": {
		"All lights are out, near <place>. {I can see the stars very well|It is quite romantic}, but the police would not think so.",
		"The lights went off near <place>. I shook the {fuse box|cable}. Now the horn is off, too.",
	},

	// Weighed by the police
	"too_heavy": {
		"The police has a scale near <place>. It says <weight> tonnes, and {it does not lie|I asked it twice}. I go nowhere before somebody takes the rest.",
		"They have weighed us near <place>. <weight> tonnes. I said that I had a big {breakfast|lunch|dinner}. Nobody laughed.",
		"A policeman near <place> looked at the scale, then at me, then at the scale. <weight> tonnes. {He writes very slowly|He has a nice pen}. We need another truck for the rest.",
	},

	// Trouble on the road
	"jam": {
		"There is a long traffic jam ahead, near <place>. {People are getting out and make coffee|Somebody plays the guitar already}.",
		"Everything stands near <place>. {I can read the number plates from here|I know the people around me by name soon}.",
	},
	"burning_car": {
		"A car burns ahead, near <place>. Everybody is out and well, {only the picnic is lost|but the car will not make it}. The road is closed for now.",
		"Smoke near <place>: a car is on fire. The firemen are there, nobody is hurt. We have to wait.",
	},
	"lost_load": {
		"A truck has lost its load near <place>. There are {apples|potatoes|toilet rolls|oranges} everywhere. {Many people help, and some eat|It smells nice}.",
		"Somebody did not close the door well. Near <place>, the road is full of {boxes|onions|garden chairs}.",
	},
	"fallen_tree": {
		"A tree lies on the road near <place>. {It is bigger than me, so I leave it there|Two men with a saw look at it and think}.",
		"The wind has put a tree on the road, near <place>. {It looks comfortable|It does not want to move}.",
	},
	"animals": {
		"There are {cows|sheep|goats|horses} on the road near <place>. {They have time|One of them looks at me as if I was wrong here}.",
		"A family of {ducks|geese|wild pigs} walks on the motorway near <place>. The police walk behind them, very slowly.",
	},
	"burst_pipe": {
		"A water pipe has burst near <place>. {The road is a river now|The children there are very happy}.",
	},
	"bridge_joint": {
		"Something on the bridge near <place> is broken, and it goes clack-clack. Only one lane is open.",
	},
	"night_works": {
		"They repair the road near <place>. One man works, {four look at him|five give advice}. We go one by one.",
	},
	"demonstration": {
		"People with signs walk on the road near <place>. They are friendly, {but slow|and they have soup}.",
	},
	"film_team": {
		"They make a film near <place> and have closed the road. {I asked if they need a truck driver. They don't|Somebody famous is there. I didn't know him}.",
	},
	"slow_transport": {
		"In front of me, near <place>, goes {a piece of a wind turbine|half a house|a very big boat}. It needs the whole road. {It goes slower than my grandmother|Snails overtake us}.",
	},
}

// FromTheRoad returns what a driver writes about something that has happened. The
// weight is what a scale of the police shows, and matters only there.
func FromTheRoad(rng *rand.Rand, cause, near string, weight float64) string {
	list := fromTheRoad[cause]
	if len(list) == 0 {
		return "Something is wrong here, near " + near + "."
	}
	return strings.NewReplacer("<place>", near, "<weight>", strconv.FormatFloat(weight, 'f', -1, 64)).Replace(choose(rng, list[rng.IntN(len(list))]))
}
