package story

import (
	"math/rand/v2"
	"strings"
)

// The people on trains, planes and boats. As everywhere, they tell only some of their habits, and the
// caller must not even pass on the one that they hide. <thing> is "train", "plane" or "boat".

// toldByCrew says how somebody tells about a trait, see sim.CrewTraits.
var toldByCrew = map[string][]string{
	"careful": {
		"I treat a <thing> like {a borrowed bicycle|my grandmother's best plates}. It always comes back {clean|in one piece}.",
		"My last <thing> {looked new after three years|never saw the workshop before its time}. I am a bit proud of that.",
	},
	"rough": {
		"I stop a little hard now and then. {The cups have learned to fly|I say sorry to the coffee every time}.",
		"Everything that is not tied down {moves|travels} when I work. {So I tie it down|Nobody has complained. Nobody important}.",
	},
	"saver": {
		"Why push when it rolls by itself? {I wait|I look out of the window} and save {the power|a lot}.",
		"The bill for the energy and I are {good friends|on first-name terms}. It is {short|small} when I work.",
	},
	"quick": {
		"I don't like to be late. I don't even like to be on time. {Early is nice|Five minutes early is perfect}.",
		"With me, the <thing> {likes to run|arrives first}. {It gets a bit thirsty, though|It wants a little more for that}.",
	},
	"night_owl": {
		"Give me the night. {The stars don't talk so much|It is quiet, and everything runs well}.",
		"I am at my best when the others {sleep|have been asleep for hours}. {I have always been like that|My cat is the same}.",
	},
	"sleepy": {
		"By day I am wide awake. After midnight I am {present|there, more or less}.",
		"I bring two thermos bottles for the night. {Sometimes three|They don't help much, but they are warm}.",
	},
	"handy": {
		"If something squeaks, I look for it. {With a torch in my teeth|And I find it}.",
		"I always have {a screwdriver|some wire and tape} in my pocket. {It has saved two holidays|You would not believe what one can fix with that}.",
	},
	"silent": {
		"A strange noise? {It often goes away|I give it a day or two}. Sometimes it comes back {with a friend|louder}.",
		"I don't like to make a fuss. If something rattles, I {turn the radio up|hum along}.",
	},
	"tidy": {
		"I don't go home before everything is clean. {One finds things that way|You would be surprised what one finds}.",
		"My bucket comes along on every trip. {It has its own place|It is blue}.",
	},
	"cosy": {
		"I like it warm at work. {In May, too|Really warm}. I grow {tomatoes|a small lemon tree} behind the window.",
		"With me, nobody needs a coat on the <thing>. {Or a pullover|Some open a window. I close it again}.",
	},
	"pullover": {
		"My {aunt|neighbour} makes pullovers. {I have eleven|I wear two of them}, so I turn the heating off.",
		"Cold? I {walk up and down|drink tea}. The heating on a <thing> {is for guests|rests when I am there}.",
	},
	"papers": {
		"My papers are ready the evening before. {Nobody waits for me|I don't like to stand around}.",
		"I have a folder with colours. {Green means ready|All of it is green}. So we never wait at the office.",
	},
	"minutes": {
		"I write down every minute of work. {Also the one in which I write it down|With a pencil, and I own many pencils}.",
		"My notebook is exact. {Work is work|Seven minutes are seven minutes}.",
	},
	"weather_eye": {
		"I look at the clouds {before breakfast|from my window at home}, and then I know how the day goes.",
		"My knee knows the rain, and I know the clouds. {Together we are right quite often|We find the easy way}.",
	},
	"photos": {
		"I have {four hundred|a whole shelf of} photos from work. {For a good one, one has to slow down|The light in the morning, you know}.",
		"Some views one should not {rush|miss}. So I go a bit slower there. {You get a print|My calendar is very popular}.",
	},
	"experienced": {
		"I have done this for <years> years. {There is not much that I have not seen|The new ones ask me, and I like that}.",
		"<years> years at work, and I still {look forward to Mondays|like the sound in the morning}.",
	},
	"beginner": {
		"I have my licence since {spring|last month}. {I learn something every day|I ask a lot, I hope that is fine}.",
		"This would be my first real job on a <thing>. {I have read everything about it|I have dreamed about it since school}.",
	},
}

// CrewAnswers are the words of people who answer an advert for a train, a plane or a boat.
func CrewAnswers(rng *rand.Rand, people []Speaker, thing string) []string {
	list := answers(rng, people, toldByCrew)
	for i := range list {
		list[i] = strings.ReplaceAll(list[i], "<thing>", thing)
	}
	return list
}

// What a crew writes from the way. <place> is a town near by. They never tell more than they can know
// at that moment.
var fromTheLine = map[string][]string{
	// The second engine driver takes over.
	"change": {
		"I have taken over near <place>. {The seat is still warm|There is half a sandwich here. Is it mine now?}",
		"Change near <place>. Now it is my turn, and {my colleague sleeps already|my colleague does the crossword}.",
		"Near <place> we have changed seats. {The radio station, too|Everything is fine, the train has not noticed it}.",
	},
	// At anchor for the night
	"night": {
		"We lie at anchor near <place>. {The ducks say good night|The lamp is on, the soup is hot}. We go on at seven.",
		"It is dark, so we stay here, near <place>. {One hears the frogs|The river is very quiet}. Good night!",
		"Anchor down near <place>. {Somebody on the bank plays the accordion|The stars are out}. Tomorrow at seven we go on.",
	},
	// An emergency, by its kind
	"locomotive": {
		"The locomotive has {coughed|made a sad noise} and stopped, near <place>. We are fine. {It is not|It needs help}.",
		"We stand near <place>. The locomotive does not want to go on. I have {asked nicely|looked at it for a while}. What do we do?",
	},
	"engineFire": {
		"One engine has burned, near <place>. The fire is out, we are all well, and the other engine runs. {I need to know where we land|Tell me where to go}.",
		"Smoke from an engine near <place>. It is out now, and everybody is calm. {Even the flowers|I have done this in training many times}. Where do we land?",
	},
	"engineTrouble": {
		"The engine is {tired|quiet}, near <place>. We lie at anchor and {look at it|it looks at us}. A tug, or do we repair it here?",
		"No engine, near <place>. {The swans are faster than we are|A man with a fishing rod gives us advice}. What do we do?",
	},
	"shipEngine": {
		"The engine has stopped, out here on the sea. It is {very quiet|so quiet that I hear the gulls}. We are all well. A tug, or do we repair it?",
		"No engine, and water on all sides. {The engineer talks to it in a friendly voice|The engineer has asked for more light and less advice}. What do we do?",
	},
	"looseLoad": {
		"A container has come loose in the waves. It {knocks on all the others|wants to see the sea}. Nobody is hurt. Do we turn into the wind and tie it down, or go on slowly?",
		"One of our containers {dances|has started to walk}. We hold on to it, and it holds on to nothing. What do we do?",
	},
	"illPerson": {
		"Somebody of us is ill and needs a doctor. {He still makes jokes, so it cannot be too bad|We have put her to bed with a lot of tea}. A helicopter, or the next port?",
		"One of us has a bad stomach, and it was not the soup. {The captain holds his hand|The ship's cat keeps watch}. A helicopter, or do we go to the next port?",
	},
	// Weather and water
	"icebreaker": {
		"Ice, as far as one can see. We wait for the icebreaker, {the strongest ship that I know|and it is never late}. Then we follow it like ducklings.",
		"The sea is white here. {Somebody has built a snowman on deck|It cracks and sings all around us}. The icebreaker comes and takes us along.",
	},
	"seaStorm": {
		"Nobody has told us about this storm! We stand with the bow into the wind and wait until midnight. {The soup stays in the pot|Everything that can roll, rolls}.",
		"The sea has become very high. {My coffee has left without me|Even the gulls walk}. We hold the bow into the wind and go on when it gets better.",
	},
	"fog": {
		"I cannot see the runway. {I cannot see my own wing, either|It is somewhere down there}. We fly in circles and wait.",
		"Fog over the goal. {It looks like milk|Somebody has put a blanket on the airport}. We stay up here for a while.",
	},
	// An airport with only one runway
	"snow": {
		"They clear the snow from the runway, and it is the only one. {From up here, the ploughs look like toys|We have a very good view of it}. We fly in circles until they are done.",
		"The runway has disappeared under the snow. {Somebody is looking for it with a big plough|They say that it was there this morning}. We wait up here.",
	},
	"broken": {
		"A plane stands on the only runway and does not want to go. {It blinks at us|Six people push it}. We fly in circles until it is away.",
		"The only runway is taken by somebody with a flat tyre. {I have sent him my best wishes|He waves}. We wait up here.",
	},
	"storm": {
		"A storm stands right over the goal. We {stay away from it|let it go first} and fly in circles.",
		"Thunder over the goal. {It has the right of way|I don't argue with that}. We wait up here.",
	},
	"shallow": {
		"The water has fallen, near <place>. A second boat takes some of the load, {then we float over it|otherwise we would be an island}.",
		"Too shallow near <place>. {I have measured twice|The stones say hello}. Some of our load goes onto another boat.",
	},
	// At the goal
	"arrived": {
		"We are there! {Everything went well|Nobody was sick|It was a good one}.",
		"Arrived. {I have waved at all the children on the way|The coffee is ready, the load is, too}.",
		"We are in <place>. {The rest is paper|Now I want a big breakfast}.",
	},
	// The first trip of somebody, or the last one as a pupil
	"first": {
		"My first trip for you is over. {I would do it again tomorrow|I have only got lost at the coffee machine}.",
		"Arrived, and that was my first trip here! {I have told my whole family|I have kept the ticket of the parking meter}.",
	},
	"licence": {
		"I have it! My licence! {It is still warm from the printer|The photo is terrible, and I don't care}.",
		"They have given me the licence. {I have bowed to the examiner|I may do it alone now}. When do we start?",
	},
}

// FromTheLine is a message of somebody on a train, a plane or a boat.
func FromTheLine(rng *rand.Rand, kind, near string) string {
	list := fromTheLine[kind]
	if len(list) == 0 {
		return "Something is going on here, near " + near + "."
	}
	return strings.ReplaceAll(choose(rng, list[rng.IntN(len(list))]), "<place>", near)
}
