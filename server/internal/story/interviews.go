package story

import (
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Job interviews, see docs/STORY.md. What people say is true, but not
// everything: they tell only some of their habits, and the caller must not even
// pass on the one that they hide. No jokes about origin, gender, age or bodies.

// The names of drivers. Whoever draws a face can tell the two lists apart, see
// NewPerson.
var (
	namesA = strings.Fields(`Marta Helga Lenka Petra Ingrid Zuzana Birgit Hana Monika Eva Alena Silke Renata Greta Ivana Anke Věra Dana
		Gabi Milena Frauke Radka Tereza Heike Simona Blanka Kerstin Ludmila Elif Agata Danuta Wiebke Šárka Romy Klára Antje`)
	namesB = strings.Fields(`Tomáš Jiří Pavel Hannes Klaus Milan Otto Radek Sven Lukáš Jörg Petr Zdeněk Bernd Marek Ondřej Fritz Vojtěch
		Henning Libor Detlef Jakub Malte Roman Dušan Enno Bohumil Emre Piotr Stanislav Torsten Igor Matěj Arne Kamil Joachim`)
)

// NewPerson returns a name that is not taken yet, and a number from which the
// page draws a face. The number is even for a name of the first list and odd for
// one of the second, so that no beard ends up on the wrong person.
func NewPerson(rng *rand.Rand, taken []string) (name string, face int) {
	list, odd := namesA, rng.IntN(2)
	if odd == 1 {
		list = namesB
	}
	if free := slices.DeleteFunc(slices.Clone(list), func(n string) bool { return slices.Contains(taken, n) }); len(free) > 0 {
		list = free // in a huge company, two people can have the same name
	}
	return list[rng.IntN(len(list))], 2*rng.IntN(5000) + odd
}

// Speaker is somebody who answers a job advert, as far as the words may know.
type Speaker struct {
	Tells []string // the traits that are no secret, see sim.Traits
	Age   int
	Home  string // name of the city
}

// The pieces below are sentences with choices: {a|b} is one of both, and choices
// can be inside of others. <home> and <years> are filled in.

// told says how somebody tells about a trait.
var told = map[string][]string{
	"gentle": {
		"I brake so {early|softly} that {my coffee|the soup|a boiled egg} stays on the dashboard.",
		"My last boss {never found out|forgot} what new {brakes|tyres} cost.",
		"When I stop, {the load|a crate of eggs|the dog on the other seat} {does not notice|just keeps sleeping}.",
		"I have carried {a wedding cake|forty glass lamps|my aunt's piano|a very old clock} to {Brno|Kiel|Plzeň|Rostock}. It arrived {as it left|in one piece}.",
		"{Brakes|Tyres} are like friends. One should not {push them too hard|wear them out}.",
	},
	"kerbs": {
		"I park well. {Mostly|Nearly always}. The kerbs in {small|old} towns are {very high|closer than they look}.",
		"If you hear a {bump|small bump}, that was only a kerb. {We know each other|I say sorry every time}.",
		"My mirrors {are fine|have seen a lot}. It's the {kerbs|corners} that {jump out|move}.",
		"I know every kerb {between here and the motorway|in <home>}. {Some of them quite well|Most of them personally}.",
	},
	"light_foot": {
		"I drive as if there was {an egg|a sleeping cat|a small bird} under the pedal.",
		"My last boss thought that the fuel gauge was broken, because it {never moved|hardly moved}.",
		"The people at the {pump|filling station} don't know my name. {They hardly see me|I'm sorry about that, they seem nice}.",
		"Slow? No. {Calm|Relaxed}. The {tank|fuel bill} {likes me|is my friend}.",
	},
	"quick": {
		"I learn fast! I also drive fast. {Not too fast. Well.|A little.|Only where it is allowed. The tank doesn't care.}",
		"{An empty road|The left lane} and I are {good|old} friends. So are the pump and I.",
		"I don't like {to wait|slow mornings}. {The engine doesn't, either|The engine and I agree about that}. It gets thirsty.",
		"The pedal and I understand each other very well. {Maybe too well|The fuel bill knows about it}.",
	},
	"rolls": {
		"I see a red light {a kilometre|two streets} before I get there. Then I just {roll|let the truck roll}.",
		"Why race to a red light? It {waits for everybody|isn't going anywhere}. {I roll|I let go and roll}.",
		"The best stop is the one that {I don't need|never happens}. So I roll and {hum|wait for green}.",
		"I look far ahead. {On the road, I mean. Not in life.|My sister says, only on the road.}",
	},
	"cosy": {
		"In my breaks the engine {hums|keeps running}, {the radio plays|the heater is on} and I have {tea|a blanket|a crossword}. {That is a break|It's the best part of the day}.",
		"I like it {warm|cosy}. In a break, the engine {stays on|may sing for me}.",
		"A cold cab and I {don't work well together|have a long history}. So the engine {runs a little longer|stays on in the break}.",
	},
	"quiet_breaks": {
		"When I stop, the engine stops. {Then one can hear the birds|It wants a break, too|I like that moment}.",
		"I turn the engine off {at every long red light|even when I only fetch a coffee}. {An old habit|My neighbours love it|It's my favourite key}.",
		"Silence is {cheap|the best radio station}. I switch the engine off {whenever we stand|at every stop}.",
	},
	"handy": {
		"A {loose screw|strange noise} makes me {curious|nervous}. So I never leave without {my own tools|a small hammer and a big one|two screwdrivers}.",
		"I have repaired {a mirror with a spoon|a hose with a bicycle tube|a lamp with a hairpin|a door with a belt}. It {still works|held for a year}.",
		"If it {rattles|squeaks}, I {find it|fix it before lunch}. {Then the truck sleeps better|Otherwise I can't sleep}.",
		"My toolbox is heavier than my {suitcase|lunch box}. {I also use it more|You will be glad about it}.",
	},
	"crumbs": {
		"I eat at the wheel. {The radio|The gear stick|The left window} has {seen|tasted} {everything|a lot of soup}.",
		"There will be crumbs. {I'm sorry already|The sparrows at every gate like me|I do own a small brush, somewhere}.",
		"My cab smells of {garlic bread|pancakes|fried onions}. {One gets used to it|Some buttons stick a little|The horn sticks a little, too}.",
	},
	"tidy": {
		"Every {Saturday|Friday|Sunday} I wash the truck. {One finds things under the dirt|The dirt hides the small problems}.",
		"A clean truck shows you {where it hurts|what is wrong}. Mine is clean{| even in November| even after Magdeburg in the rain}.",
		"I own {three|four|five} buckets and {a favourite sponge|eleven sponges}. {The truck will shine.|Where is the tap?}",
	},
	"papers": {
		"My papers are ready before {the engine is off|I reach the gate}. {Nobody waits for me|I hate waiting at the ramp}.",
		"I have a folder for {everything|every stamp}. {There is also one for the folders|Green is for lunch}. So I'm never long at the ramp.",
		"At the ramp I'm {done|gone} before {the coffee is ready|somebody has found a pen}.",
	},
	"chatty": {
		"I know everybody at every ramp. {Ask me about Olga's garden|We always have a lot to talk about|It takes a moment to say goodbye}.",
		"People tell me things. {At the gate, at the ramp, at the next ramp|I can't just drive off in the middle of a story}.",
		"I'm never lonely. I talk to the guard, the forklift driver and the customer. {In that order|It takes as long as it takes}.",
	},
	"helps": {
		"I can't just stand there while others load. {Give me a pallet.|Where are the gloves?|So I carry something, too.}",
		"When they load, I {carry|push|pull}, too. {Then we all get home earlier|It's quicker, and I stay warm}.",
		"Four hands are faster than two. {So I help at the ramp|At the ramp I bring mine}.",
	},
	"minutes": {
		"I write down every minute of work. {Also the short ones|The first one, too}. {My notebook is very thick|I like it when things are right}.",
		"Work is work, and I write all of it down. {To the minute|My watch is very exact}.",
		"I have {a good watch|two watches} and a {sharp pencil|thick notebook}. No minute of work {gets lost|is forgotten}.",
	},
	"wrong_turns": {
		"I turned right where I should have turned left, and found {the best bakery of my life|a lake|a very friendly village}. {It happens|It happens more often than you think}.",
		"I always arrive. The way there {is sometimes a surprise|is sometimes a bit longer|is a matter of taste}.",
		"{The navigation|My map} and I don't always agree. {Then we both see more of the country|We say sorry to each other later}.",
		"Exits come {very suddenly|without asking}. {The next one is also nice|I have met good people behind the wrong one}.",
	},
	"shortcuts": {
		"I know a shorter way to {nearly every|almost any} gate. {No, I don't tell it to everybody|It's all in a small green book}.",
		"There is always a road that {saves ten kilometres|nobody uses}. I {collect|remember} them like {others collect stamps|songs}.",
		"The others take the {big|usual} road. I {smile|wave} and know one that is shorter. {A legal one|Trucks may use it, I have checked}.",
	},
	"experienced": {
		"<years> years on the road. {I have seen every kind of snow|Nothing surprises me, except good coffee|I know the hills by their first names}.",
		"<years> years, two accidents, both were the other one. {I don't talk on the phone while driving, so don't call me|I still have the photos}.",
		"I have known this motorway for <years> years. {It has got wider|We have both changed a little}.",
	},
	"beginner": {
		"My licence is {two weeks|a month|nine days} old. {It still smells new|I look at it every day}. I learn something on every trip.",
		"Before this I was a {baker|gardener|librarian|piano teacher|lighthouse guide}. {Trucks are louder|Trucks are bigger|Nobody honked there}. I'm still learning.",
		"This would be my first job at the wheel. {I'm nervous, in a good way|I have told everybody already}. I ask {when I don't know something|a lot}.",
	},
}

// Nothing here may say anything about how somebody drives or works.
var (
	hellos = []string{
		"Good morning! {Is there coffee?|What a nice yard.|Is this the right gate?}",
		"I'll be short.",
		"So. {Where do I start?|This is me.}",
		"My {mother|sister|neighbour|dentist} {has seen|told me about} your advert.",
		"I came by {bus|train|bicycle|tram}. {Nice trees here|Nice street|It rained a bit}.",
		"You look busy. I'll make it short.",
		"I have written this down, but {I can't read it|the dog has it now|I left it on the bus}.",
	}
	goodbyes = []string{
		"On {Friday|Sunday} evening I'm at home in <home>. My {daughter|son|sister|neighbour} plays the {trumpet|drums|accordion|tuba}. Somebody has to listen.",
		"I sing in tunnels. {Only in tunnels|It sounds best there|Nobody has complained yet}.",
		"I have {a cat|a parrot|a tortoise|a goldfish} called {Diesel|Monday|Mister Gear|Biscuit}. {It runs the house|You would like each other}.",
		"I make {very good|famous} {pancakes|goulash|potato salad|plum cake|pickles}. {I bring some on Mondays|My family is tired of it}.",
		"I don't need much. {A radio|A window|A thermos} and {a blanket|some peace|a good song} will do.",
		"My plants are at my {brother's|neighbour's|aunt's}. So I'm free.",
		"The dog at your gate has my {sandwich|glove|hat|left shoe}. {He can keep it|I think we are friends now|He seems happy with it}.",
		"I collect {postcards|bottle caps|sugar packets|old maps|train tickets}. {The wall is full|I have two of everything|Somebody has to}.",
		"I could start {today|this evening|right now}. {My bag is packed|I have told my plants|The bag is in the {car|hall|bus}}.",
		"I can't {dance|cook|draw|play chess}, but I can {whistle|fold a map|bake bread|tell a story}.",
		"Please don't ask about {the goat|the fountain|the parade|the thing with the balloon}. {It ended well|Everybody is fine|It was in the newspaper}.",
		"I like {rain on the windscreen|the road at six in the morning|small lakes next to the road|the smell of a new map}.",
		"In <home> they call me {the Professor|Sunshine|Captain|the Count}. {Nobody knows why|It's a long story}.",
		"I read {crime stories|poems|cookbooks|old newspapers} in the evening. {I never guess who did it|Aloud, if nobody minds}.",
		"My {grandmother|aunt|sister} says hello. {She doesn't know you|I promised to say that}.",
	}
)

const longestAnswer = 260 // characters

// Answers lets people introduce themselves. In one interview, nobody tells the
// same as somebody else.
func Answers(rng *rand.Rand, people []Speaker) []string { return answers(rng, people, told) }

func answers(rng *rand.Rand, people []Speaker, told map[string][]string) []string {
	var used []string
	pick := func(pieces []string) string {
		free := slices.DeleteFunc(slices.Clone(pieces), func(p string) bool { return slices.Contains(used, p) })
		p := free[rng.IntN(len(free))]
		used = append(used, p)
		return p
	}
	answers := make([]string, len(people))
	for i, who := range people {
		var pieces []string
		for _, trait := range who.Tells {
			pieces = append(pieces, pick(told[trait]))
		}
		rng.Shuffle(len(pieces), func(a, b int) { pieces[a], pieces[b] = pieces[b], pieces[a] })
		habits, hello, goodbye := strings.Join(pieces, " "), "", " "+pick(goodbyes)
		if rng.IntN(3) == 0 {
			hello = pick(hellos) + " "
		}
		say := func(text string) bool {
			text = strings.NewReplacer("<home>", who.Home, "<years>", strconv.Itoa(yearsOnTheRoad(rng, who.Age))).Replace(choose(rng, text))
			answers[i] = text
			return utf8.RuneCountInString(text) <= longestAnswer
		}
		// The habits are what counts, so they always stay.
		_ = say(hello+habits+goodbye) || say(habits+goodbye) || say(habits)
	}
	return answers
}

// yearsOnTheRoad is a number that the age allows.
func yearsOnTheRoad(rng *rand.Rand, age int) int {
	most := max(age-20, 1)
	return max(most-rng.IntN(8), 1)
}

// choose takes one of the choices in every pair of braces, also in those that
// are inside of others.
func choose(rng *rand.Rand, text string) string {
	for {
		end := strings.IndexByte(text, '}')
		if end < 0 {
			return text
		}
		start := strings.LastIndexByte(text[:end], '{')
		choices := strings.Split(text[start+1:end], "|")
		text = text[:start] + choices[rng.IntN(len(choices))] + text[end+1:]
	}
}
