// Package story holds what people in the game write. The owner approves every
// text, see docs/STORY.md. Browsers never get the whole list, because a player
// should only read what has arrived.
package story

// Letter is from the grandfather. Paragraphs are separated by an empty line.
type Letter struct {
	ID    string // stored in the database, so it may never change
	Title string
	Text  string
}

// The moments when a letter arrives.
const (
	Start     = "start"      // when a company is founded
	FirstRest = "first_rest" // on the first daily rest of a driver
	FirstCity = "first_city" // on the first visit to a city that is not the home city
	FirstLoss = "first_loss" // after the first trip that lost money, also an empty one

	FirstBreakdown = "first_breakdown" // when a vehicle breaks down for the first time
	SecondTruck    = "second_truck"    // when a company has two trucks, vans do not count
)

// Letters are all of them, in the order of the story.
var Letters = []Letter{
	{Start, "The old truck is yours", `My dear,

if you read this, the old truck is yours now. Please don't laugh at the colour. I got a very good price for it, and now you know why.

She starts badly in the cold, just like me. But she never left me on the road. Well, twice. The second time was my fault.

Mr. Novák in the next street still waits for a few boxes. I promised him to bring them on Tuesday. I didn't say which Tuesday.

Start with him. It's a short trip, and he pays at once. Then you'll see if you like this life as much as I did.

Your grandfather

P.S. The small key in this envelope: don't throw it away. I'll tell you later what it opens.`},

	{FirstRest, "Colleague, the dog", `My dear,

by now you have met Colleague. I'm sorry that I didn't warn you. He eats bread, boots and delivery notes.

He came along on every trip for nine years. He never helped me once. But when I was tired, he put his head on my knee, and I stopped at the next car park. So maybe he was the best driver of us both.

Give him a good place by the gate. He wants to see who comes home.

And please be tired sometimes. The load can wait. You can't.

Your grandfather`},

	{FirstCity, "Uwe from Hamburg", `My dear,

so you have left home. Good. The first time I drove to Hamburg, I arrived at four in the morning and slept in front of the wrong gate. A man knocked on my door and shouted. That was Uwe.

For thirty years we fought for every load. He was faster. I was more punctual. Every Friday we ate lunch together, and the slower one paid. I paid very often.

Every city is different. Some give you a lot, some only take. Nobody will tell you which is which. Uwe never told me either, he just laughed.

So look around, and write it down.

Your grandfather`},

	{FirstLoss, "Jana's question", `My dear,

you have lost money today. I can feel it from here. Welcome to the family.

I once drove 600 kilometres with an empty truck, because I had heard of a very good load. There was a load. It was for a ship.

Jana didn't speak to me for a week. Then she put a piece of paper on the table. On it she had written only one sentence: "And how do you get home?"

It's still in the glove box. Before you say yes to a load, read it.

Your grandfather`},

	{FirstBreakdown, "Božena and the stocking", `My dear,

so now you stand at the road and look into an engine. Everybody does that. Nobody sees anything there.

Once, Božena stopped in the middle of a forest. The belt was broken, and the next village was twelve kilometres away. Jana was with me. She said nothing. She took off one stocking, gave it to me and looked out of the window.

We drove home with it. Forty kilometres, very slowly. At home she said: "The stocking was new."

I bought her ten pairs. She never let me forget the eleventh.

Call somebody who can do it. And while you wait, share your bread with the driver.

Your grandfather`},

	{SecondTruck, "Two trucks", `My dear,

so you have a second truck now. Jana said two trucks are two worries. She was right, but she smiled when she said it.

Look at the yard behind the house. There is more room than you think. I always wanted to build a workshop there. I only built a kennel, because the dog asked more often.

Start small. A roof, a light, a place for the tools. The rest comes by itself, and most of it on a Monday.

Your grandfather

P.S. The small key does not open anything in the yard. I know that you tried.`},
}
