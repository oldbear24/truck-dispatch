package story

import (
	"math/rand/v2"
	"strings"
)

// The CB radio. The user approved every word on 31 December 2026, so nobody changes one without
// asking. Words in braces come from the game.

// CBLine is one of its lines.
type CBLine int

// What drivers say about the road. It is always true.
const (
	CBJam CBLine = iota + 1
	CBInJam
	CBClosed
	CBBroken
	CBFog
	CBSnow
	CBRain
	CBWater
	CBBorder
	CBSight

	CBMorning // greetings
	CBEvening
	CBNiceTruck

	CBJoke // the first of five

	CBSayThanks CBLine = iota + 5 // what the player can say
	CBSayGoodTrip
	CBSayJam
	CBSayBroken
	CBSayNiceTruck
	CBSayGoodNight

	CBThankYou // what drivers answer
	CBYouToo
	CBSlowly
	CBParkWell
)

// CBJokes is how many there are, from CBJoke on.
const CBJokes = 5

var cbLines = map[CBLine]string{
	CBJam:       "Careful, traffic jam before {city}. Nothing moves here.",
	CBInJam:     "I am in the jam near {city}. Good that I have sandwiches.",
	CBClosed:    "The car park {stop} is closed. Drive on to the next one.",
	CBBroken:    "Somebody has broken down near {city}. Slow down, please.",
	CBFog:       "Fog near {city}. Lights on, colleagues.",
	CBSnow:      "It is snowing near {city}. Slowly, slowly.",
	CBRain:      "Rain near {city}. The truck is getting clean, and I am getting wet.",
	CBWater:     "Everybody is bringing water to {city}. Nice to see that.",
	CBBorder:    "At the border, {tonnes} tonnes are still missing. Who helps?",
	CBSight:     "If you come past {place}, look out of the window. Beautiful!",
	CBMorning:   "Good morning to everybody on the road to {city}.",
	CBEvening:   "Good evening from the road to {city}. Who else is awake?",
	CBNiceTruck: "That is a nice truck, {truck}! Good trip!",

	CBJoke:     "My dispatcher asks where I am. In the truck, I say.",
	CBJoke + 1: "I have the best office in the world. Only the windows are always dirty.",
	CBJoke + 2: "My navigation says: turn around when possible. It has said that since Brno.",
	CBJoke + 3: "The coffee here is so strong that it could drive the truck alone.",
	CBJoke + 4: "I wanted to be a pilot. Now I have more wheels, too.",

	CBSayThanks:    "Thank you, colleague!",
	CBSayGoodTrip:  "Good trip, and dry roads!",
	CBSayJam:       "Careful, traffic jam behind me!",
	CBSayBroken:    "Slow down, somebody has broken down here.",
	CBSayNiceTruck: "Nice truck!",
	CBSayGoodNight: "Good night, everybody.",

	CBThankYou: "Thank you! The next coffee is on me.",
	CBYouToo:   "You too, colleague!",
	CBSlowly:   "Understood, I go slowly.",
	CBParkWell: "Good night! Park well.",
}

// Text is the line with its word filled in, for those that have one.
func (l CBLine) Text(word string) string {
	text := cbLines[l]
	if from, to := strings.Index(text, "{"), strings.Index(text, "}"); from >= 0 && to > from {
		return text[:from] + word + text[to+1:]
	}
	return text
}

// CBName is the first name of a driver of the game who talks on the radio.
func CBName(rng *rand.Rand) string {
	name, _ := NewPerson(rng, nil)
	return name
}
