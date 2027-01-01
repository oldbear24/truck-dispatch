package story

import "strings"

// Ads for used trucks, see docs/STORY.md. What a seller says is true, but not everything. The
// words of the mechanic say the rest, so only a company that has paid for the check may read
// them. No jokes about origin, gender, age or bodies.

// Seller is somebody who sells a used truck or van. The package sim knows what fits to the
// words, see SellerRules.
type Seller struct {
	ID       string // stored in the database, so it may never disappear
	Name     string
	Age      int // 0 for more than one person
	Face     int // see NewPerson
	Tone     string
	Headline string
	Text     string // <truck> is "truck" or "van"
	Mechanic string // a secret
}

// Sellers are all of them.
var Sellers = []Seller{
	{"alois", "Alois", 68, 41, "calm", "Only driven on Sundays",
		"I only drove it on Sundays. To the market and back, for many years. It knows the way alone.",
		"Worn out by the mountains."},
	{"katrin", "Katrin", 44, 74, "cheerful", "Best radio in town",
		"The radio is wonderful. Loud and clear, on all stations. I always had it on. Very loud.",
		"One hears it without the radio."},
	{"bruno", "Bruno", 52, 109, "proud", "Brakes hardly used",
		"I look far ahead when I drive, so I hardly ever used the brakes. The horn works very well, too.",
		"Rusty, because nobody ever used them."},
	{"milos", "Miloš", 37, 143, "calm", "Kept in a dry garage",
		"It stood in a dry garage for two years. No rain, no snow, no sun. It was very quiet in there.",
		"Empty after two years without a start."},
	{"renate", "Renate", 59, 176, "cheerful", "The warmest cab of all",
		"In this <truck>, you will never be cold. The heater is so good that I did not even have to switch it on.",
		"Nearly gone. The heat comes from the engine."},
	{"radim", "Radim", 29, 211, "hurried", "Must go this week",
		"I have bought a boat. The <truck> is fine, the boat is not. Please come soon, it is raining into the boat.",
		"No big repair. It really is fine."},
	{"jan-and-pavel", "Jan and Pavel", 0, 245, "cheerful", "Two owners, one opinion",
		"My brother says that it pulls to the left. I say that it pulls to the right. So it drives straight.",
		"Worn out on both sides."},
	{"silvia", "Silvia", 33, 278, "proud", "Fresh paint",
		"Freshly painted in spring, by hand, by me. Three coats of paint. In some places even four.",
		"Rust under the fourth coat of paint."},
	{"egon", "Egon", 61, 313, "proud", "It runs!",
		"The engine runs, every morning at five. The whole street can tell you. We do not talk much any more.",
		"Worn out, and the whole street hears it."},
	{"hana", "Hana", 47, 346, "exact", "All papers included",
		"I have every bill since the first day, sorted by colour. You get the folder, too. It is quite heavy.",
		"No big repair. Everything has been repaired already."},
	{"detlef", "Detlef", 55, 381, "cheerful", "Two new tyres!",
		"Two new tyres, only a month old! I am very happy with them. The <truck> comes with them for free.",
		"Much older than the two new ones."},
	{"ivo", "Ivo", 41, 415, "hurried", "No oil on the floor",
		"There is not one drop of oil under this <truck>. I looked this morning. You can look, too.",
		"There is hardly any oil in it."},
	{"viktor", "Viktor", 50, 449, "proud", "Strong as a bear",
		"It pulled a house once. A small one. Since then we take it slowly, and that saves a lot of diesel.",
		"The clutch slips since the house."},
	{"fire-brigade", "The fire brigade of Lhota", 0, 483, "calm", "Four fires in thirty years",
		"We used it for four fires and all parades. It is very clean, and it can drive slowly for hours.",
		"Tired from hours of slow parades."},
	{"nordfracht", "Nordfracht, vehicle sales", 0, 517, "exact", "Usual signs of use",
		"The vehicle has the usual signs of use for its age. We cannot say more by phone, by letter or in person.",
		"Many parts are a little worn, none broken."},
}

// CarrierSellers are those who sell a used train, plane or boat, see CarrierSellers of the package sim.
var CarrierSellers = []Seller{
	{"railway-club", "The railway club of Lhota", 0, 823, "cheerful", "Polished by eleven people",
		"Eleven of us have polished it every Saturday. Then we sat in the cab and listened to it. It can hum a whole song.",
		"It hums because it is tired."},
	{"otakar", "Otakar", 57, 551, "calm", "It has always arrived",
		"It has always arrived. Sometimes, they kept the soup warm for me at the last station. Very good soup.",
		"Two motors have stopped helping."},
	{"ingrid", "Ingrid", 48, 584, "exact", "One scratch, left side",
		"There is one scratch on the left side, 14 centimetres long. I have measured it twice. All the rest is in the folder.",
		"No big repair. I have found the scratch."},
	{"kolejka", "Kolejka, used locomotives", 0, 857, "hurried", "Loves long platforms",
		"Where others stop, this one still rolls a little. So you see more of the platform. Call today, we close at four.",
		"The brakes only ask politely."},
	{"flying-school", "The flying school of Mrakov", 0, 891, "cheerful", "Ten thousand landings",
		"Our pupils landed it every day, and some of them three times in one go. Now it would like a quiet life.",
		"The wheels have met every runway very hard."},
	{"bedrich", "Bedřich", 63, 619, "proud", "Knows every cloud",
		"I know every cloud from here to the sea. I fly by feeling, and I have never looked at all those needles.",
		"Half of the needles have gone to sleep."},
	{"leona", "Leona", 39, 652, "hurried", "The new one lands on Thursday",
		"My new one lands on Thursday, and I have only one hangar. This one is fine. It just has to be somewhere else.",
		"No big repair. It only needs another hangar."},
	{"marek", "Marek", 45, 687, "calm", "The right engine is excellent",
		"The right engine is the best that I have ever had. I could talk about it for hours. Please ask me about the right one.",
		"Nobody has asked him about the left one."},
	{"vojta", "Vojta", 66, 721, "calm", "The river knows the way",
		"I never had to go fast. The river brings you home, if you wait long enough. It is a very good river.",
		"The river did most of the work."},
	{"greta", "Greta", 51, 754, "cheerful", "With a place for a cat",
		"There is always a little water inside, so my cat could fish there. She was very happy. The cat stays with me.",
		"The pumps let the cat fish."},
	{"hugo", "Hugo", 34, 789, "proud", "Turns like a swan",
		"You turn the wheel, you drink a coffee, and then it turns. Like a swan, and never in a hurry.",
		"The rudder waits for the coffee."},
	{"river-works", "River Works 4, sales", 0, 925, "exact", "It floats",
		"The boat floats. We have checked that on Monday, on Wednesday and today. More is not a part of this advert.",
		"It floats. Many parts are a little worn, none broken."},
}

// RepairedBefore is what the mechanic writes if there is no big repair, although the words of
// the seller sound like one.
const RepairedBefore = "Somebody has repaired this not long ago."

// SellerByID returns one that exists.
func SellerByID(id string) Seller {
	for _, s := range Sellers {
		if s.ID == id {
			return s
		}
	}
	panic("no seller " + id) // the rules and a test know all of them
}

// CarrierSellerByID returns one that exists.
func CarrierSellerByID(id string) Seller {
	for _, s := range CarrierSellers {
		if s.ID == id {
			return s
		}
	}
	panic("no seller " + id)
}

// Words is the text of the ad for a kind of vehicle, "truck" or "van".
func (s Seller) Words(kind string) string { return strings.ReplaceAll(s.Text, "<truck>", kind) }

// tone is how somebody talks about the price. <price> is what the seller wants now, and
// <offer> what the player has said.
type tone struct {
	begins, agrees string
	names          [2]string // another price, first and second time
	stays, ends    string
}

var tones = map[string]tone{
	"calm": {
		begins: "Sit down first. Do you take sugar? So, what do you say?",
		agrees: "<offer>. All right. Be nice to it.",
		names:  [2]string{"Hm. Let me look out of the window for a moment. <price>.", "I have slept on it. A short sleep. <price>."},
		stays:  "<price>. I do not need to sell today. I can also just look at it.",
		ends:   "No. I think it stays here with me. Have a safe way home.",
	},
	"proud": {
		begins: "You will not find a second one like this. I am listening.",
		agrees: "<offer>. You know a good thing when you see it. Agreed.",
		names:  [2]string{"For this one? Look at it again, from the front. <price>.", "It heard that. Now we both need a moment. <price>."},
		stays:  "<price>, and that is my last word. We both agree on that, it and I.",
		ends:   "I do not think that you two would be happy together. Goodbye.",
	},
	"hurried": {
		begins: "Hello, yes, it is still here. How much? I have to go soon.",
		agrees: "<offer>? Yes. Good. Where do I sign?",
		names:  [2]string{"No no no. <price>, and you take it today.", "I am already in my coat. <price>."},
		stays:  "<price>. Really. My bus comes in four minutes.",
		ends:   "For that I would miss my bus. No. Goodbye!",
	},
	"exact": {
		begins: "Good day. The price is in the ad. You may name another one.",
		agrees: "<offer>. I have written that down. We have a deal.",
		names:  [2]string{"I have looked at my list. The list says <price>.", "I have corrected my list, with a ruler. <price>."},
		stays:  "<price>. There is no other list.",
		ends:   "There is no line on my form for this offer. I will close the folder now.",
	},
	"cheerful": {
		begins: "Oh, how nice, a visitor! So, what is it worth to you?",
		agrees: "<offer>, wonderful! I will wave when you drive off.",
		names:  [2]string{"Ha! That was a good one. Now a real one: <price>.", "You are fun. <price>, and I put a cake on the seat."},
		stays:  "<price>. My cakes are good, but I cannot live on them.",
		ends:   "That was not so funny any more. I will keep it. Bye!",
	},
}

// Greets begins a talk about the price.
func (s Seller) Greets() string { return tones[s.Tone].begins }

// Says answers an offer. The words follow only from what happens, and never from how near the
// offer was. The amounts are written as the page does it. Before is how many offers there were.
func (s Seller) Says(answer, price, offer string, before int) string {
	t := tones[s.Tone]
	words := map[string]string{"takes": t.agrees, "counters": t.names[min(before, 1)], "stays": t.stays, "ends": t.ends}[answer]
	return strings.NewReplacer("<price>", price, "<offer>", offer).Replace(words)
}
