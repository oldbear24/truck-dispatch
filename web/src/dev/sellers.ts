// Only for development: the sellers of used trucks as proposed in docs/STORY.md. In the game, the server will have these words.

import type { CarePart } from '../garage/catalogue/maintenance';

/** How somebody talks about a price. The words follow only from what happens, and never from how near an offer was. */
export type Tone = 'calm' | 'proud' | 'hurried' | 'exact' | 'cheerful';

export interface SellerWords {
  name: string;
  /** Null for more than one person. */
  age: number | null;
  headline: string;
  /** `<truck>` can also be a van. */
  text: string;
  /** What is true, too, and what nobody says. The server only gives this ad to a truck that it fits to. */
  leavesOut: string;
  /** What the mechanic writes after the check. The part has a hidden defect, and its first repair is a big one. Null if there is none. */
  mechanic: { part: CarePart | null; words: string };
  tone: Tone;
}

export const sellers: readonly SellerWords[] = [
  { name: 'Alois', age: 68, tone: 'calm', headline: 'Only driven on Sundays',
    text: 'I only drove it on Sundays. To the market and back, for many years. It knows the way alone.',
    leavesOut: 'The market is 600 km away, behind two mountains. The gearbox knows them well.',
    mechanic: { part: 'gearbox', words: 'Worn out by the mountains.' } },
  { name: 'Katrin', age: 44, tone: 'cheerful', headline: 'Best radio in town',
    text: 'The radio is wonderful. Loud and clear, on all stations. I always had it on. Very loud.',
    leavesOut: 'Without the radio, one hears the gearbox.',
    mechanic: { part: 'gearbox', words: 'One hears it without the radio.' } },
  { name: 'Bruno', age: 52, tone: 'proud', headline: 'Brakes hardly used',
    text: 'I look far ahead when I drive, so I hardly ever used the brakes. The horn works very well, too.',
    leavesOut: 'Brakes that nobody uses get rusty.',
    mechanic: { part: 'brakes', words: 'Rusty, because nobody ever used them.' } },
  { name: 'Miloš', age: 37, tone: 'calm', headline: 'Kept in a dry garage',
    text: 'It stood in a dry garage for two years. No rain, no snow, no sun. It was very quiet in there.',
    leavesOut: 'Nobody has started it in these two years. The battery is empty, and the tyres are hard.',
    mechanic: { part: 'battery', words: 'Empty after two years without a start.' } },
  { name: 'Renate', age: 59, tone: 'cheerful', headline: 'The warmest cab of all',
    text: 'In this <truck>, you will never be cold. The heater is so good that I did not even have to switch it on.',
    leavesOut: 'The warm air comes from the engine. The cooling is nearly gone.',
    mechanic: { part: 'cooling', words: 'Nearly gone. The heat comes from the engine.' } },
  { name: 'Radim', age: 29, tone: 'hurried', headline: 'Must go this week',
    text: 'I have bought a boat. The <truck> is fine, the boat is not. Please come soon, it is raining into the boat.',
    leavesOut: 'Nothing about the truck. It really is fine, and he needs the money. Sometimes an ad is just honest.',
    mechanic: { part: null, words: 'No big repair. It really is fine.' } },
  { name: 'Jan and Pavel', age: null, tone: 'cheerful', headline: 'Two owners, one opinion',
    text: 'My brother says that it pulls to the left. I say that it pulls to the right. So it drives straight.',
    leavesOut: 'The suspension and the front tyres are worn. On both sides.',
    mechanic: { part: 'suspension', words: 'Worn out on both sides.' } },
  { name: 'Silvia', age: 33, tone: 'proud', headline: 'Fresh paint',
    text: 'Freshly painted in spring, by hand, by me. Three coats of paint. In some places even four.',
    leavesOut: 'Why some places needed four. There is rust below.',
    mechanic: { part: 'body', words: 'Rust under the fourth coat of paint.' } },
  { name: 'Egon', age: 61, tone: 'proud', headline: 'It runs!',
    text: 'The engine runs, every morning at five. The whole street can tell you. We do not talk much any more.',
    leavesOut: 'The engine is worn out, and that is why it is so loud.',
    mechanic: { part: 'engine', words: 'Worn out, and the whole street hears it.' } },
  { name: 'Hana', age: 47, tone: 'exact', headline: 'All papers included',
    text: 'I have every bill since the first day, sorted by colour. You get the folder, too. It is quite heavy.',
    leavesOut: 'Why there are so many bills. But everything in them has been repaired, so this truck is better than it sounds.',
    mechanic: { part: null, words: 'No big repair. Everything has been repaired already.' } },
  { name: 'Detlef', age: 55, tone: 'cheerful', headline: 'Two new tyres!',
    text: 'Two new tyres, only a month old! I am very happy with them. The <truck> comes with them for free.',
    leavesOut: 'How old the other tyres are, and everything else.',
    mechanic: { part: 'tyres-2', words: 'Much older than the two new ones.' } },
  { name: 'Ivo', age: 41, tone: 'hurried', headline: 'No oil on the floor',
    text: 'There is not one drop of oil under this <truck>. I looked this morning. You can look, too.',
    leavesOut: 'There is hardly any oil in the truck, either.',
    mechanic: { part: 'engine', words: 'There is hardly any oil in it.' } },
  { name: 'Viktor', age: 50, tone: 'proud', headline: 'Strong as a bear',
    text: 'It pulled a house once. A small one. Since then we take it slowly, and that saves a lot of diesel.',
    leavesOut: 'Since the house, the clutch slips, and it cannot go any faster.',
    mechanic: { part: 'gearbox', words: 'The clutch slips since the house.' } },
  { name: 'The fire brigade of Lhota', age: null, tone: 'calm', headline: 'Four fires in thirty years',
    text: 'We used it for four fires and all parades. It is very clean, and it can drive slowly for hours.',
    leavesOut: 'Hours of slow parades in the sun are hard work for the cooling and the clutch.',
    mechanic: { part: 'cooling', words: 'Tired from hours of slow parades.' } },
  { name: 'Nordfracht, vehicle sales', age: null, tone: 'exact', headline: 'Usual signs of use',
    text: 'The vehicle has the usual signs of use for its age. We cannot say more by phone, by letter or in person.',
    leavesOut: 'Everything, but very politely. Many parts are worn a little, and none of them is broken.',
    mechanic: { part: null, words: 'Many parts are a little worn, none broken.' } },
];

/** `<price>` is what the seller wants now, `<offer>` what the player has just said. */
export const answers: Record<Tone, { greets: string; takes: string; counters: readonly string[]; stays: string; ends: string }> = {
  calm: {
    greets: 'Sit down first. Do you take sugar? So, what do you say?',
    takes: '<offer>. All right. Be nice to it.',
    counters: ['Hm. Let me look out of the window for a moment. <price>.', 'I have slept on it. A short sleep. <price>.'],
    stays: '<price>. I do not need to sell today. I can also just look at it.',
    ends: 'No. I think it stays here with me. Have a safe way home.',
  },
  proud: {
    greets: 'You will not find a second one like this. I am listening.',
    takes: '<offer>. You know a good thing when you see it. Agreed.',
    counters: ['For this one? Look at it again, from the front. <price>.', 'It heard that. Now we both need a moment. <price>.'],
    stays: '<price>, and that is my last word. We both agree on that, it and I.',
    ends: 'I do not think that you two would be happy together. Goodbye.',
  },
  hurried: {
    greets: 'Hello, yes, it is still here. How much? I have to go soon.',
    takes: '<offer>? Yes. Good. Where do I sign?',
    counters: ['No no no. <price>, and you take it today.', 'I am already in my coat. <price>.'],
    stays: '<price>. Really. My bus comes in four minutes.',
    ends: 'For that I would miss my bus. No. Goodbye!',
  },
  exact: {
    greets: 'Good day. The price is in the ad. You may name another one.',
    takes: '<offer>. I have written that down. We have a deal.',
    counters: ['I have looked at my list. The list says <price>.', 'I have corrected my list, with a ruler. <price>.'],
    stays: '<price>. There is no other list.',
    ends: 'There is no line on my form for this offer. I will close the folder now.',
  },
  cheerful: {
    greets: 'Oh, how nice, a visitor! So, what is it worth to you?',
    takes: '<offer>, wonderful! I will wave when you drive off.',
    counters: ['Ha! That was a good one. Now a real one: <price>.', 'You are fun. <price>, and I put a cake on the seat.'],
    stays: '<price>. My cakes are good, but I cannot live on them.',
    ends: 'That was not so funny any more. I will keep it. Bye!',
  },
};

/** Who tells about something in a barn, as proposed in docs/STORY.md. */
export const heard = {
  driver: 'I asked for the way, and a farmer asked me if I know old trucks. Something big stands in his barn, under a blanket. He does not know what it is. The hens like it.',
  other: 'I stopped for a coffee, and the lady at the next table wants her barn back. There is something under a blanket in it. It was there when she bought the farm, and it has never moved.',
  letter: 'Dear neighbour, I am selling the old farm. In the barn there is something under a blanket. My father never talked about it, and now nobody can ask him. Would you like to have it?',
};
