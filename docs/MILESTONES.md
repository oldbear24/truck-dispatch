# Milestones in detail

Every idea of the game has one place here, so that nothing gets lost. [PLAN.md](PLAN.md) says **how** things work and why, and
this file says **when** they come and what belongs to them.

**How to use it**

- Tick a box when the thing is released. If something changes, change it here, too.
- One step is one large update. The order can change, and each step needs a yes of the owner before anybody builds it.
- `(M2)` to `(M7)` is the milestone of PLAN.md, section 7, to which something belongs.
- What is true for every step is in "Before every release" at the end. The last part says where each idea of the plan is.

| Step | Name | State |
|---|---|---|
| 1 | Fuel and radio | Released on 29 December 2026, v0.13.0 |
| 2 | Your own yard, with Bavaria and Austria | Released on 30 December 2026, v0.14.0 |
| 3 | "A truck with a life": wear, repair, number plates, old trucks and a museum | First half released on 30 December 2026, v0.15.0. The second half is proposed |
| 4 | Drivers with a life, with your own talents and your own house | Proposed |
| 5 | Weather and roads, with a better "Ride along" | Proposed |
| 6 | Customers and contracts, with own lines | Proposed |
| 7 | Money and business, with a property market | Proposed |
| 8 | A year in the world, with living cities | Proposed |
| 9 | Together | Proposed |
| 10 | Ready for strangers | Proposed |
| 11 | Bigger warehouses and special freight | Proposed |
| 12 | The map grows | Goes on beside the others |
| 13 | Sea ports of Europe | Much later |
| 14 | Own trains, planes and boats | Nine lines are built, on test servers only. Winds, the sea ship and two lines in Finland come next |
| H | The huge update, v0.21.0 | Being built. Nothing is released in between, except urgent repairs |
| S | Surprises | One or two with every step |

---

## Step 1: Fuel and radio

**Goal:** where a truck fills up and where it stops is a decision. **Done when:** v0.13.0 is out. It is out since 29 December 2026.

- [x] A tank for every truck and van, and fuel prices by country, station and day (M2)
- [x] The player chooses where to fill up and how much, also for a booked load
- [x] Stops that are out of order for a while, with reason and end on the map (M2)
- [x] Radio warnings about weight checks, and the question "drive on, or go around?" (M2)
- [x] Admin: prices of each country, closing and opening stops
- [x] News texts for trailers, fuel and radio
- [x] Faster tests on GitHub and on the PC

## Step 2: Your own yard, with Bavaria and Austria

**Goal:** the player builds something of their own and sees it grow. **Released** with v0.14.0. **Done when:** a player with three trucks has a full small yard that pays
for itself, and nobody who ignores it has lost anything. The exact rules are in the contract of the lead (`yard-contract.md`, outside of this repository).

**2.1 Land and building (M4)**
- [x] The yard on Home becomes building land with 3 plots, for everybody and for free
- [x] It grows to 6 and to 10 plots, and buildings stay where they are
- [x] Yards in other cities, and giving them up again
- [x] Every yard has a real place on the map, in a real industrial area (the owner asked for it on 30 December 2026). The player picks it when buying land, service trucks start there, and a tap on its sign opens the yard
- [x] A building site with a crane that grows in three steps, stopping it, tearing a building down
- [x] Three levels of each building, and each one looks different
- [x] Costs and earnings every 7 game days. Without money, buildings sleep, and nothing is taken away

**2.2 What buildings do (M4)**
- [x] Workshop: own service trucks, and a service for vehicles that lowers the chance of a breakdown
- [x] Fuel station: a big tank that is filled on a cheap day
- [x] Warehouse: rent, and loads that only this company sees
- [x] Office: the loads of the city are always visible, and a second dispatcher
- [x] Truck wash: a little money, and vehicles that shine

**2.3 Service trucks (M2, M4)**
- [x] They drive on real roads to an own vehicle that has broken down
- [x] Calls of strangers near the yard, for the evening
- [x] Help for other companies for a fee
- [x] On the map, in messages and in "Ride along"
- [x] A real model for the service truck, inside and outside of the yard. The one in "Ride along" today is only a simple stand-in, and the owner finds it really bad

**2.4 Looks (M4)**
- [x] Decoration: fence, gate, sign, flags, lamps, trees, benches, a bigger kennel
- [x] Visiting the yards of others
- [ ] The large yard runs well on a phone. Measured only with a phone size and a processor made 6 times slower (8 ms for a picture), nobody has tried a real one

**2.5 Bavaria and Austria (M6)**
- [x] Munich, Nuremberg, Regensburg, Augsburg, Würzburg, Passau, Vienna, Linz, Salzburg, Graz, Innsbruck and Klagenfurt, with real places and stops
- [x] Linz, Regensburg and Vienna as river ports in a drought
- [x] The Alps and long tunnels in "Ride along"
- [x] New worlds learn all roads in at most 75 minutes, and players do not have to wait longer meanwhile. The dispatcher then finds loads earlier, too (known gap)
- [x] Fuel prices of Austria

**2.6 Trouble anywhere on the road (M2)**, the owner asked for it on 29 December 2026
- [x] Jams, burning cars and all the others also happen between two rest areas, at a point that all roads with both of them share
- [x] The sign on the map, the message of the driver, the way around and "Ride along" use that point
- [x] Trouble in an old world stays where it is. Weight checks stay at rest areas, because the police needs room there

**2.7 Side roads and bridges in "Ride along" (M2)**, the owner wants it together with the yard (29 December 2026): "side roads look like grey ground", they join in a strange way, and bridges
sometimes overlap the road
- [x] A small map in "Ride along" (wish of the owner, v0.18.0): near the truck or the whole trip, and a button to switch it off
- [x] One sees all roads of the map around the truck, and not only its own. Roads close beside it move a little to the side instead of vanishing
- [x] A slip road joins with a lane of its own that gets narrower, with lines and a painted wedge, and leaves in the same way
- [x] Side roads look like roads: darker asphalt, white lines, edges with grass and posts, signs and some traffic. They follow the hills, and cross on a real bridge or below one
- [x] Bridges never overlap the road (the owner saw it on 29 December 2026): a bridge above has enough room below it and beside it, also where two cross close to each other or at a small angle
- [x] The road goes on before the place where the truck loads and behind the place where it unloads. Today it begins and ends right there, so a part of the street is missing, and cars of others drive over
  nothing (the owner saw it on 29 December 2026)
- [ ] Roundabouts are round (the owner saw it on 29 December 2026; 9 of 14 are, the rest is in 5.2): the truck drives around a green middle, with the other roads that lead in and out
- [x] No two roads lie on each other or flicker, and nothing grows through a road

**2.8 Accessories in their right size, part 1**, the owner asked for it on 30 December 2026: name plates and horns are huge
- [x] Name plates in the window and in front, horns and mascots have a real size and stand in the right place
- [ ] Every other accessory was looked at on every vehicle. Most were, but not all stickers, curtains and trailers

## Step 3: Wear, repair and old trucks

**Goal:** a truck is something that one cares for, and the workshop gets a real job. **Done when:** looking after trucks earns clearly more than
driving them until they break, and twenty trucks can be cared for by rules.

**The first half, "A truck with a life", is released** with v0.15.0, the owner said yes to it on 30 December 2026: 3.1, 3.2, 3.3, number plates, pennants, big numbers, dirt and rust from 3.4, and the
museum from 3.5. The second half is an update of its own: 12-tonne trucks, upgrades with effects, delivery times and renting, accidents, the open day, the towing truck, the
yearly inspection and the police that looks at tyres. The exact rules are in the contract of the lead (`truck-life-contract.md`, outside of this repository).

- [x] The letter "Two trucks" of the grandfather leads to the yard. It comes with the second truck, and with the update for whoever has two already (approved by the owner on 30 December 2026, built)

**3.0 Wishes of the owner from playing v0.14.0** (approved on 30 December 2026, they come with the first half)
- [x] Stop a trip: the truck drives to the next stop on its way and waits there for a new order. Without a load that is free, a load that is not on board yet goes back for the usual fee, and one on board
  can go on later or be given up in the nearest city, for a penalty of 20% of its pay
- [x] From a stop on the road, a truck can drive to any city or fetch a load
- [x] Fetch a trailer: a trip to the city where it stands, and the change at the end. Also as the first part of a load that needs this trailer

**3.1 Wear (M3)**
- [x] Each part has its own condition: engine, oil and filters, cooling, gearbox and clutch, brakes, tyres of each axle, battery, suspension, body with lights
- [ ] Trailers have tyres, brakes and body that wear. For now, they have only a look, a plate and a diary, because a trailer costs no maintenance
- [x] It depends on distance, load and the habits of the driver
- [ ] It depends on hills, too (weather comes in step 5)
- [x] Effects come before a breakdown: more fuel, also with heavy loads. The player sees the risk. (Nobody drives slower, because the driving time is also the place on the road)
- [x] Which part breaks follows from its condition, and no longer only from chance
- [x] Old vehicles start in a fair condition, so nobody gets a bill for the past

**3.2 Repair (M3)**
- [x] A workshop in every city, the own one is cheaper and quicker, and it orders the parts for all other cities
- [x] Three ways for each vehicle: everything is done as before, a rule does it, or the player decides each repair
- [x] Original and cheap parts
- [ ] A small stock of parts in the own workshop, mechanics
- [ ] Service, new tyres, and one inspection in a game year, with dates
- [x] Service book: every repair and the cost for 100 km
- [ ] A hint when selling is cheaper than repairing
- [x] Rules instead of clicks, such as "replace parts below 30%, in my own workshop, up to 800 EUR"
- [ ] The police also looks at tyres and brakes
- [ ] When a truck breaks down badly, another own truck can come and take over its load
- [ ] The player can lower a risk before the trip: with a service, with insurance (step 7), or with a safer road

**3.3 Trucks with a past (M3)**
- [x] Used truck ads with photos, sellers who do not always tell the truth, and haggling
- [x] An inspection before buying shows the hidden condition
- [x] Barn finds: a rusty old truck that is restored part by part in the yard
- [x] Truck memories: a diary with the first trip, the longest one and the best month, also after the sale

**3.4 New vehicles and upgrades (M2, M3)**
- [ ] 12-tonne trucks for city freight
- [ ] Upgrades that do something and that one sees in 3D: spoiler, skirts, larger tank, better cab
- [ ] New trucks need some days until they are delivered, renting for a short time
- [ ] Trucks differ in more than price: power, fuel, comfort of the cab, how reliable they are, what they are still worth, and the emission class that counts for tolls
- [x] Number plates (new, the owner asked for them on 30 December 2026): every truck, van, trailer and service truck has its own, in the style of its country and region. One sees it in 3D and on its
  card, and other cars in "Ride along" have plates, too
- [x] A number plate with a text of the player's choice, for some money
- [x] Pennants in the window (new): a small flag for each country where the truck has been
- [x] Big numbers on the clock (new): at 100,000 km and more, the truck gets a small badge, there is cake in the yard, and its diary has a line about it
- [ ] Accessories, part 2: finer models for what is not good after part 1, and accessories that fit each cab
- [x] Left over from part 1: the red heart is easy to see on a red truck, the train horns on Božena stand above the round roof lamps, and the upright pipes on the high Fjellmark end below 4 m (v0.18.0)
- [x] Dirt, rust, worn tyres and damage in 3D, a click on a part shows its condition
- [ ] Accidents: rare, never deadly, with damage and a few days off. A total loss is possible, and the player sees the risk before

**3.5 More for the yard (new, the owner liked it on 29 December 2026)**
- [x] Museum: a hall in the yard for old trucks with three levels. The player decides what stands where. Visitors come and pay a little
- [ ] Postcards and trophies in the museum
- [x] A truck that retires can go into the museum with its diary, and Božena has a place of honour
- [ ] Open day: once in a season, the player invites everybody. Visitors walk around in 3D, and the look of the yard, shining trucks and the museum decide how many come
- [ ] The open day brings a present or a new customer (customers in step 6), and other players can visit it, too

**3.6 Towing truck (new)**
- [ ] The next level of the service trucks: a large recovery truck with a crane, from a workshop of level 3
- [ ] It pulls own trucks and those of others out of the ditch and brings them to a workshop
- [ ] Hard jobs with a choice, such as quickly with one truck or safely with two, and a scene in "Ride along"

## Step 4: Drivers with a life

**Goal:** drivers are people, and the player keeps them because they like them. **Done when:** a good driver who stays is worth more than a cheap new one.

- [ ] Skills that grow: saving fuel, punctuality, care, experience. Licences for dangerous and very large freight (M3)
- [ ] Tiredness, mood and health, from pay, time at home, the truck and unfair plans (M3)
- [ ] Holidays, sick days, a favourite truck, a home city. Who is unhappy says so first, and nobody just disappears (M3)
- [ ] Weekly limits, weekly rest and split breaks for driving hours (M2)
- [ ] More than one spare driver, and a fair rest when two share a truck (known gap)
- [ ] Waiting counts as a part of the daily rest, and long driving days come back also for trucks that never stand still (known gaps)
- [ ] Parking for the night: rest areas fill up in the evening. Book a guarded place, or search late, or risk stolen cargo (M3)
- [ ] Rest-stop meetings: waving to other drivers with ready-made messages (M3)
- [ ] Driver calls with a risk, such as skipping a break for extra money (M2)
- [ ] Drivers in 3D: they walk around the yard, drink coffee and wash their trucks (M4)
- [ ] Clothes in the colours of the company (new): jackets for drivers and mechanics, a hat in winter
- [ ] Life around the yard (new): the postman comes in the morning, a cat sits on the wall, and Colleague is not happy about it
- [ ] Service trucks and trucks drive in and out through the gate of the yard. Today they appear and disappear at their place
- [ ] Drivers of one company greet each other (new): they flash their lights when they meet, seen in "Ride along"
- [ ] Lunch of the country (new): at a rest area, the driver writes what is for lunch, such as svíčková, currywurst or pierogi. The player collects the menu
- [ ] Better dispatchers: regions, cargo, home every few days, and vans. With skill, mistakes and character (M3)
- [ ] The player ("You") can choose a face and a name (known gap)
- [ ] Relay (new): two trucks meet halfway at a real rest area and change their trailers, so both drivers sleep at home and the load arrives earlier. First with own trucks, with those of friends in step 9
- [ ] The plan of a relay shows both trips together, what it saves, and what happens if one of the two is late
- [ ] Wages and applicants differ by city and country (M3)
- [ ] Languages of drivers: whoever speaks the language of a country has fewer problems there
- [ ] Unhappy drivers can be hired away by other companies, and good ones can be won
- [ ] A driver can surprise in a good way, for example calm down a nervous customer (STORY.md)

**Your own talents (new, the owner chose it on 30 December 2026)**
- [ ] The player ("You") gets experience from what the company does well: punctual trips, good plans, helping others
- [ ] With it, one chooses talents, such as negotiator (better pay), mechanic (cheaper repairs), planner (less time lost), neighbour (more help from others). Nobody can have all of them
- [ ] A talent can be changed later, for some time or money, so that no choice is wrong for ever
- [ ] In the simulation, no talent is always the best one, and a company without any earns as much as today
- [ ] Companies that exist already get experience for what they have done

**Your own house (new, the owner had the idea on 30 December 2026)**
- [ ] The player pays themselves a wage from the company. This private money buys everything for the house, so one decides between the company and a good life
- [ ] Everybody begins with a small, simple flat. Later comes a new flat, then a house with a garden, then a large house, each at a real place on the map near the yard
- [ ] Rooms and things have levels, and the owner wants that an upgrade brings some benefit. First ideas, all small:
  - bed: "You" is rested sooner, and a day on the road can be a little longer within the rules
  - desk: one more hint for the way back, and experience for own talents comes a little quicker
  - kitchen: guests come, and drivers who were there are in a better mood
  - workbench in the garage: small repairs of the own car and the van are cheaper
  - garden: a calm place, the player is quicker in a good mood after a bad day
- [ ] One furnishes it in 3D: rooms, colours, furniture, kitchen, garden, a garage with an own car. One sees each thing before paying, as in the yard
- [ ] Memories have a place there: grandfather's letters on the desk, postcards on the wall, small models of own trucks on the shelf, cups, pictures of the best moments
- [ ] Colleague can live there or in the yard, and guests come: drivers, neighbours, Uwe from Hamburg
- [ ] The benefits are worth having and never needed: in the simulation, a company whose owner stays in the first flat earns at most a few percent less
- [ ] Others can visit it if the player allows that

## Step 5: Weather and roads

**Goal:** the time of the year changes how one plans. **Done when:** a player who reads the forecast earns more in winter than one who does not.

- [ ] Weather changes driving times and wear: snow, ice, storm, heat, fog (M3)
- [ ] Snow and storms on the map before they arrive: wait, drive around, or take the risk (M3)
- [ ] Winter tyres, and a check of the cooling in summer (M3)
- [ ] Building sites that are announced before, last days or weeks, and need freight (M2)
- [ ] Condition of roads: they wear out, and they get better after building work (M3)
- [ ] Driving bans for trucks on Sundays, by country and freight (M2)
- [ ] Planner with a choice: fastest, cheapest, without tolls (M2)
- [ ] What if (new): after a trip, the report shows how another road, another load or an earlier start would have gone. It uses only what the company could know, so it never tells a secret
- [ ] More than one way around trouble on a part of a trip (known gap)
- [ ] Forbidden shortcuts, with risk, fine and blocked time shown before. Some drivers do it on their own (M2)
- [ ] Convoys: trucks that go the same way save fuel (M2)

**5.2 "Ride along", second version** (the owner asked for it on 29 December 2026: weird roads, weird models, and side roads that meet the own road in a strange way. The sharpness of the
picture is not the problem)

*Why it happens:* the game is 4 times as fast as real time, so the land is drawn 4 times smaller, but the road and the truck have their real size. Bends are then 4 times as tight, exits lie
on top of each other, and roads beside each other touch. Side roads are only flat strips on the land: they have no lines, no lane to join, and just end at the own road.

*First: see it as the owner sees it*
- [ ] A button "This looks wrong" in the ride saves the place and a picture, so that the admin finds it again
- [ ] A list of about 20 bad places on real roads and of all models, with pictures before and after. The owner looks at them before the release

*Left over from step 2* (measured on nine roads with 769 km on 30 December 2026; the owner found the look good enough)
- [ ] Austria and other places, seen by the owner while playing v0.14.0 on 30 December 2026: some surfaces are missing, and some roads that join the main road still look strange. Look at real
  roads in the Alps first (Salzburg, Innsbruck, Klagenfurt, the tunnels), with the counts from above and for loose ends
- [ ] On a very slow device, land and roads come too late, and the truck drives through an empty world for some seconds (seen on 30 December 2026 with a page made 8 times slower, the same in v0.14.0). Load them
  earlier, or let the truck wait for them
- [ ] The first picture comes faster. It takes 0.7 to 1.4 seconds on a fast PC, and took 0.3 to 0.7 before. Nobody has measured a slow one or a phone
- [ ] Something hangs lower than 4 m over the truck's lane in three short places: near Gera (gera-greiz, samples 4800 and 4856) and near Göttingen (sample 5825)
- [ ] The truck's own road is steeper than 12% in 19 short places, at most 21%
- [ ] Edge lines inside of another road (1,717 pieces), loose ends of roads and railways (430), and about 0.9% of all points that are no road between the lines of a road
- [ ] All roundabouts are round. Today 9 of 14 are, because the map data of the others is harder to read
- [ ] Dresden: green gaps in the wall and light plates. Jihlava: a small bridge with nothing below it. A hole in the pavement at a loading place
- [ ] Cars from the other side on a road with two separate halves
- [ ] Loading ramps look for a straight place, as workshops do (Munich Allach is crooked), and no bank covers their asphalt (Leipzig, near the start towards Delitzsch)

*Junctions* (side roads, slip roads and bridges come earlier, in step 2)
- [ ] Junctions with a stop line and signs, and crossings with traffic lights in towns

*The own road*
- [ ] Each kind of road has a smallest radius that is drawn, and a motorway never turns like a street
- [ ] The width changes slowly, and bridges and tunnels begin and end without steps and waves
- [ ] Markings, rails, lamps and signs as in each country

*Models*
- [ ] Look at every model beside a person of 1.80 m: size, proportions, colours and one style for all
- [ ] Cars, vans and other trucks in more kinds, with wheels that turn and lights
- [ ] Fuel stations, rest areas and loading places stand beside the road and not on it, with a way in and out
- [ ] Real fuel prices on the big signs of the stations (new), those of the day
- [ ] One sees the cargo (new): coal and sand in the tipper, containers in different colours, pallets, steel or potatoes at the loading place
- [ ] Trees, fields, houses, farms and factories in more kinds, which fit the country and the season
- [ ] People who move, and a driver who looks into the mirrors
- [ ] The own truck leans in bends, and dirt, snow and rain show on it

*Land and light*
- [ ] Clouds, a better sky and fog far away, wet roads and spray, lights at night
- [ ] More traffic that overtakes and lets others in
- [ ] It still runs well on a phone, measured on a real one

## Step 6: Customers and contracts

**Goal:** work that one can rely on, and promises that one must keep. **Done when:** a company with contracts plays differently from one that lives from the market, and both earn a living.

- [ ] Regular customers with a name, a mood and a memory (M5)
- [ ] Mail: customers, the bank and the police write, and the player answers with a click (M2)
- [ ] Contracts: the same trip every week, with targets, extra pay and penalties (M5)
- [ ] Tenders with sealed offers over 12 to 24 real hours (M5)
- [ ] A name for what one does well: cooled food, steel, city freight, special transports (M5)
- [ ] A good reputation: some loads, customers and tenders come only to companies that are punctual and careful (M5)
- [ ] Loading times: a booked time at the ramp, and pay for waiting (M2)
- [ ] Several stops on one trip (M2)
- [ ] Sensitive cargo: temperature, papers for dangerous goods, securing the load (M2)
- [ ] Calendar with deliveries, services, holidays and driving bans (M2)
- [ ] A booked load can move to another vehicle (known gap)
- [ ] An own truck can take the rest of a load that is too heavy (known gap)
- [ ] Two fuel stops on a very long trip (known gap)
- [ ] Industries: factories that make and need goods, so that loads follow from them (M5)
- [ ] Prices follow supply and demand on each road, and a road that everybody uses pays less for some time (M5)
- [ ] More kinds of cargo: liquids, cars, large machines, building material, and freight of high value that thieves like
- [ ] Trouble with cargo: a customer rejects damaged goods, or something was stolen. A good lock, a guarded place and a careful driver help
- [ ] Special trailers for more freight: box, tanker, flatbed, low-loader, car carrier (M2)
- [ ] Hints for the way back, so that fewer trucks drive empty (M2)
- [ ] Map of good roads: where the own company earned most for each km, as colours on the map (M2)
- [ ] Freight as a table with filters for large companies
- [ ] Stamp book (new): every new place of a customer gives a stamp on the delivery note, and the player tries to get all of them

**Friends in every city (new)**
- [ ] Whoever serves a city often and on time gets to know people there, in three or four steps that one sees in the Notebook
- [ ] A friend brings something small and useful: a free parking place, a hint, a small present, a special job. Never so much that one has to do it
- [ ] It says nothing about the secret character of the city, and nobody loses a friend by being away

**Own lines (new, a large part of this step)**
- [ ] The player founds a line between two cities or more, with a timetable, such as Prague to Berlin every evening at six
- [ ] Vehicles are given to a line, and the board shows it. A dispatcher can look after lines
- [ ] Parcels and pallets come by themselves. How many follows from punctuality, price and how long the line runs already
- [ ] Lines show on the map in the colour of the company, and connect with each other in own warehouses
- [ ] A line can lose money in the beginning, the player sees a forecast before, and can end it at any time
- [ ] In the simulation, lines are another good way to live, and not the best one for everybody

**Small games for active players (new)**
- [ ] Evening round with the van: about ten addresses in and around one city, and the player finds the best order. The real roads and opening times count, and every evening is different
- [ ] Loading puzzle: pallets must stand well in the trailer. Whoever does it well saves fuel and damage, and whoever skips it gets the usual result
- [ ] House moving with the van (new): a family moves to another flat. The player plans boxes, sofa and piano, the order, and where to park. Funny people, fair pay, about ten minutes

## Step 7: Money and business

**Goal:** a large company is a question of money, too. **Done when:** a big company has other problems than a small one, and nobody goes bankrupt.

- [ ] Customers pay after some days, and one sees what comes in when (M5)
- [ ] Loans, overdraft, selling bills earlier, and a credit rating (M5)
- [ ] A rescue plan of the bank instead of bankruptcy (M5)
- [ ] Insurance: cheap or good (M5)
- [ ] Taxes, simple and explained (M5)
- [ ] Finance page: forecast, profit by truck, road and customer (M5)
- [ ] Green transport: electric and gas trucks with their own limits, charging in the own yard, customers who pay for it (M5)
- [ ] Limits on growth: a large company needs an office and managers (M5)
- [ ] Branch managers for 20 to 100 trucks, who plan a whole region by rules (M5). Headquarters and regional offices of PLAN.md 4.4 are the admin centre of the property market below, so they are planned only once
- [ ] More people in the office: sales finds customers, an accountant watches the costs (M5)
- [ ] Ten trucks take longer than today: about 6 weeks is the goal of the plan, 2 to 3 weeks is the truth

- [ ] Sponsoring (new): the company pays for a football team or a town festival. Its name is on the wall of the stadium and in "Ride along", and more small customers come from that city

**Property market (new, the owner asked for it on 30 December 2026)**
- [ ] Finished buildings for sale at real places on the map, a few in each city, also where the company has no yard. The yard is where one builds, and this is what one buys
- [ ] Admin centre: the headquarters of PLAN.md. It is needed for a really large company: more dispatchers, branch managers for far cities, less work for the player. In the middle of a city, with the name of the company on the roof.
  In another country, it is the regional office that helps with the rules there
- [ ] Workshop in another city: own service trucks also start there, and vehicles get their repairs there
- [ ] Warehouse in another city: loads can wait there, and own lines meet there
- [ ] Truck stop at a motorway: own drivers sleep there safely and for free, others pay. It can get a fuel station, a restaurant and a motel
- [ ] House with flats for drivers: more and better people apply in that city, and they are happier
- [ ] Each one has a past: cheap and old, so it needs work first, or new and expensive. An inspection before buying shows hidden problems, as with used trucks
- [ ] One can improve it, rent it out, or sell it again. The price changes slowly with the city (living cities in step 8), so it can be a good or a bad deal
- [ ] The bank gives a loan for it. Costs come every week, and without money it sleeps, but nobody loses it
- [ ] In the simulation, property earns less than good driving, but it is calm. Nobody can live from it alone, and nobody must have any

## Step 8: A year in the world

**Goal:** something happens in the world, and it is worth coming back for it. **Done when:** a first chapter has begun and ended with real players.

- [ ] Chapters of three months with titles, a last week, and a page in the story of each company (M2)
- [ ] Own milestones of each company, with rewards that one sees (M2)
- [ ] Achievements (M2)
- [ ] One shared goal of the world in each chapter (M2)
- [ ] Big building projects that stay on the map with the names of the companies (M5)
- [ ] Shared events, such as sand for a flooded region (M5)
- [ ] Disasters: flood, forest fire, hurricane, snow chaos. The drought is there already (M5)
- [ ] World events: strikes, fuel crises, trade bans, closed borders, invented wars, new tolls (M5, M6)
- [ ] Some cities change their character with a new chapter (M5)
- [ ] Haulier of the month on the sign of a city (M5)
- [ ] Game newspaper (M5)
- [ ] Radio Karel (new): a small station with short texts about what happened in the world, jokes, the weather, and greetings between players from a list
- [ ] Living cities (new): a city grows from what companies bring. Every city has a size and a wish, such as building material or machines
- [ ] A city that grows gets new houses, factories, places and freight, for everybody and for good. The map and "Ride along" show it
- [ ] The names of those who helped most stay on the map. Small companies count, too, and no city ever shrinks below its size of today
- [ ] What a city needs is public, its character stays secret
- [ ] Look with real players whether the goal of a drought is right (known gap)
- [ ] Admin can start, move and stop all of it, and begin a chapter

## Step 9: Together

**Goal:** other players make the game better. **Done when:** two friends have played for two weeks and helped each other more than once.

- [ ] Company page: looks, yard, titles, what one is good at (M6)
- [ ] Rankings by profit, punctuality and tonnes, and the share of each city (M6)
- [ ] Helping: passing on a load and sharing the money, renting out parking and workshop time (M3)
- [ ] Several people in one company, with different rights (M3)
- [ ] Computer rivals with a name, a boss and a style (M5)
- [ ] Computer companies that carry what nobody wants (M5)
- [ ] Subcontracting between players (M5)
- [ ] Groups of companies with shared yards and tenders (M6)
- [ ] Good neighbour: who warns and helps often is known for it (M2)
- [ ] A market for used trucks between players (M5)
- [ ] More offers in cities when more trucks are active, so that thinking still pays with 200 trucks (known gap)

## Step 10: Ready for strangers

**Goal:** somebody who does not know the owner can play. **Done when:** five strangers have played for a week without help (M6).

- [ ] A calm start: what a new player sees on the first, second and seventh day
- [ ] Real phones: dragging loads, notifications, speed of the 3D views, iPhone and Android
- [ ] Rules for names and reports, blocking somebody, a page about privacy
- [ ] Protection against robots and several accounts, limits on requests
- [ ] Watching the server: memory, slow answers, errors, backups that were really tried
- [ ] Old events and old roads are cleaned up (known gap)
- [ ] Live data tells no more than the page shows (known gap)
- [ ] Map fonts and icons come from the own server (known gap)
- [ ] The licence of the code and of the map data is decided
- [ ] A load test with 200 companies
- [ ] A sheltered start: some freight only for new companies, and limits on giving money to others
- [ ] Small things (known gaps): a message on the phone never covers the send button, the page says before sending that an empty trip is too expensive, offers that are gone
  disappear at once, the bank names the places of trips inside a city, the numbers on the bar stay after a reload
- [ ] Stored roads follow new bypasses on the map, not only new regions (known gap)
- [ ] More languages, if the owner wants them

## Step 11: Bigger warehouses and special freight

**Goal:** a yard is a place where freight changes trucks. **Done when:** a company can live from its warehouses.

- [ ] Loads can wait in the own warehouse (M4)
- [ ] Groupage: small loads of several customers in one truck (M4)
- [ ] Splitting a long trip: one truck brings it, another one takes it on (M4)
- [ ] Cold store, tank farm and container yard for special freight (M4)
- [ ] Workers and forklifts, and modules for buildings: more docks, solar roof, rest room, a charging place (M4)
- [ ] Renting out space to other players (M4)
- [ ] Driver academy: training and licences (M4)
- [ ] Rare plots at a port or a railway terminal, with a crane (M4)
- [ ] Trailers on trains (new): a trailer goes over night by rail between two terminals, and another truck takes it in the morning. With a timetable, a price for a place, and a train that can be full

## Step 12: The map grows

**Goal:** new places again and again, in small steps. Each region is a checklist of its own, and it can come together with another step.

- [x] Czechia and eastern Germany, 24 cities
- [x] Western Poland, Liberec and Frankfurt (Oder), 31 cities
- [x] Thuringia and Slovakia, 39 cities
- [ ] Bavaria and Austria, 51 cities (step 2)
- [ ] The rest of Poland, about 62 cities: Warsaw, Łódź, Poznań, Gdańsk, Kraków, Bydgoszcz, Toruń, Lublin, Rzeszów, Białystok and Olsztyn
- [ ] Hungary, Slovenia and Croatia, about 70 cities: Budapest, Győr, Szeged, Debrecen, Ljubljana, Koper, Zagreb and Rijeka
- [ ] Switzerland and the north of Italy, about 79 cities: Zurich, Basel, Bern, Milan, Turin, Verona, Bologna, Venice and Trieste
- [ ] Western Germany, about 91 cities: Cologne, Düsseldorf, Dortmund, Essen, Münster, Frankfurt, Kassel, Mainz, Saarbrücken, Mannheim, Stuttgart and Karlsruhe
- [ ] Denmark and the south of Sweden with ferries, about 98 cities: Copenhagen, Aarhus, Odense, Esbjerg, Malmö, Gothenburg and Helsingborg
- [ ] The Netherlands, Belgium and Luxembourg, about 107 cities: Rotterdam, Amsterdam, Eindhoven, Groningen, Antwerp, Brussels, Ghent, Liège and Luxembourg
- [ ] The north, in the order of the owner from 31 December 2026: the Baltic states, Finland, Sweden and Denmark, Norway. It waits until the owner asks for new regions again
  - [ ] Finland first, in the order of the owner from 2 January 2027, nine cities: Helsinki, Turku, Tampere, Lahti, Jyväskylä, Kuopio, Vaasa, Oulu and Rovaniemi, with a ferry from Travemünde
- [ ] Later, in an order that nobody has decided: Romania and Bulgaria, France in two or three parts, Great Britain, Spain and Portugal
- Ukraine, Belarus and Russia stay closed because of the war

The owner said yes to this order on 29 December 2026. The cities are first ideas.

| Region | With step | What is new there | Raw map to download |
|---|---|---|---|
| Bavaria and Austria | 2 | Alps, long tunnels, ports on the Danube | 1.7 GB, done |
| Rest of Poland | 3 | A large port on the Baltic Sea, long and flat roads | about 1.6 GB |
| Hungary, Slovenia, Croatia | 4 | Ports on the Adriatic Sea, holiday traffic, trips of several days | about 0.9 GB |
| Switzerland, north of Italy | 5 | High passes that close in winter, a border with customs | about 1.8 GB |
| Western Germany | 6 | Many large cities close to each other, good for own lines | about 2.3 GB |
| Denmark, south of Sweden | 8 | Ferries, large bridges, dark winters | about 1.6 GB |
| Netherlands, Belgium, Luxembourg | 11 | The largest sea ports, containers, flowers that must stay cool | about 2.2 GB |

**Opening a country together** (the owner said yes to the idea on 29 December 2026). It comes for the first time with the rest of Poland.
- [ ] Some days before, the news tells that a border opens soon, and the map shows the barrier
- [ ] The cities at that border send for building material, barriers and signs. These loads pay like usual ones
- [ ] Everybody sees how much is still missing. The goal follows from how many companies play, as in a drought, so it also works alone
- [ ] When enough has arrived, the barrier goes up for all. If nobody helps, it opens by itself some days later, so no country stays closed for ever
- [ ] A sign at the border keeps the names of those who helped, and "Ride along" shows it
- [ ] Admin can start it, change the goal and open the border at once

**What must be solved on the way**
- [ ] Learning roads: the number grows faster than the number of cities. A new world must not need hours, so the server learns first what is needed first
- [ ] The build on GitHub needs 61 minutes with Bavaria and Austria, and may take 6 hours at most. The network has about as many bytes as the raw maps, so with all of these it is about 15 GB on
  the disk of the server, and about 8 GB to download with the background map (estimates)
- [x] The background map was a rectangle, so it grew with countries that have no roads yet. Now it has several boxes: the mainland, the Baltic Sea and Finland
- [ ] More cities with the same number of players: enough freight and life everywhere
- [ ] Customs and other rules at the borders of the European Union

**For each region:** cities and what they send, real places, real stops, heights, fuel and tolls, weather, driving bans, border for old worlds, time to learn the
roads, balance, news, memory and size on the server, and the owner's yes before each download.

- [ ] Ferries as a part of a trip, the driver can rest on board (M6)
- [ ] Closed borders and what they do to trips on the road (M6)
- [ ] Waiting at a border with customs, such as Switzerland, and papers that make it quicker
- [ ] Other currencies: today everything is in euros. Exchange rates only if they make the game better, and not only harder
- [ ] Special rules by country: weight, tolls, emission classes

## Step 13: Sea ports

**Goal:** a container travels from door to door across a sea in Europe (M7). Much later, and only if the steps before work well with real players.

- [ ] Large sea ports with ships that have a timetable
- [ ] Containers that change from truck to ship to truck, with several companies
- [ ] Freight for overseas ends at a large sea port, or begins there

*Other continents are no goal any more* (the owner, 31 December 2026: "Europe first, and others maybe not"). It is only a note for "maybe one day".

---

## H: The huge update, v0.21.0

On 31 December 2026 the owner decided to put everything that is ready into one huge update, to stop adding regions after
Poland for now, and to make the game itself better instead.

**Built and tested together** (a box gets its tick with the release)

- [ ] Poland with its border, which opens with loads of building material
- [ ] Finland with nine cities, behind the sea, and the ferry from Travemünde. It opens with building material, too. Cooled, tipper and container loads over the sea
- [ ] Sky, clouds and weather in "Ride along", seven new badges, and the album of the road
- [ ] The big map in 3D from near by: land, houses, roads with bridges and tunnels, traffic, trains with barriers, planes, with a switch for slow devices
- [ ] On it: light, seasons, snow, fog, rain and falling snow of the game, own yards with their buildings, halls with ramps, stops, and trucks that drive to their ramp
- [ ] The plan for the day: loads, empty drives and rests of a truck up to a day ahead, as a draft, and booked with one click
- [ ] Giving loads back costs 50 EUR each, and 75 EUR within 24 hours after another time. One click counts as one time
- [ ] Workshop level 2 brings 260 EUR for each bill, because the many new cities made it weak
- [ ] CB radio: short messages of other drivers on the road
- [ ] The own small car of the owner: drive anywhere, see 107 sights, do small work
- [ ] The own flat, with things that one buys for it (step 4)
- [ ] Nine lines of step 14, if the owner wants them in the release. The switch is off
- [ ] "Ride along" and the flat map come back by themselves after a short break of the server

**Still on its way into it**

- [ ] Clouds at their own heights, the open sea, and "Ride along" on the ferry (built, the speed is not measured everywhere)
- [ ] Few signs on the map for many vehicles of one city, and one heading for each kind in the list of vehicles (built)
- [ ] Winds at three heights, and a weather map (built, not looked at everywhere)
- [ ] The world in real time, as a second kind of world. The worlds of today stay 4 times as fast

**Before it is released**

- [ ] Speed of the 3D map and of the new sky, with a graphics card, without one, and on a phone
- [ ] Better models for the 3D map: airports and large rail terminals made by hand, vehicles, trains, planes
- [ ] The map file is a new one, `central-europe-7`, 5.3 GB to download: the owner has to change the Compose text, or to set `MAP_REGION`
- [ ] The owner has read all new texts

## Step 14: Own trains, planes and boats

The long goal of the game, decided by the owner on 31 December 2026: trains, planes and boats that one owns, inside Truck
Dispatch, with one small piece in every update. The truck stays the heart and does the first and the last kilometres.
First there are only two stops for each, to find out what is fun. That runs on a test server, and the switch is off in every
released world.

**Built, on test servers**

- [ ] **Trains:** Prague to Hamburg, Nuremberg to Vienna, Rostock to Brno. A locomotive, up to 20 wagons, fixed departures, a breakdown with a choice
- [ ] **Planes:** Prague to Vienna, Berlin to Munich, Leipzig to Bratislava. A flight plan in which loads and fuel share the weight, weather at the goal, circling, landing somewhere else, an engine fire with a choice
- [ ] **Boats:** Dresden to Magdeburg, Linz to Bratislava, Magdeburg to Hamburg. Very much freight, very slow, and the water of the river decides how deep they may be loaded
- [ ] Three sizes of each, a dealer, used ones, leasing, great finds, own colours and names, care and repairs, as for trucks
- [ ] Crews with habits, who send messages from the way
- [ ] Others on the line: one waits for a free track, a runway, a berth or a lock. Sometimes only one runway is open
- [ ] Own land beside terminals, airports and ports, with a store, works and an office
- [ ] Emergencies. Nobody who is away loses a vehicle or a lot of money
- [ ] "Ride along" on rails, on water and in the air

**Being built**

- [ ] An own ship on the Baltic Sea, Lübeck to Helsinki, in three sizes, with an icebreaker in winter
- [ ] A train and a plane inside Finland
- [ ] Winds change how long a plane flies and what it needs

**Later**

- [ ] After trying it: what stays, real balance, own worlds for it or not
- [ ] Before the game is public: a limit for the orders that one company may take on a line, for example 6 and 4 more for each own vehicle there, so that nobody takes everything and brings nothing
- [ ] The office works while one is away: it takes orders and prepares the next trip
- [ ] Airports and large rail terminals made by hand
- [ ] Own prices for current and kerosene in Finland
- [ ] A second airport near Helsinki for bad weather
- [ ] One free berth for each company and port, and a fee for more
- [ ] Airports as customers for express freight of trucks and vans
- [ ] A place for a trailer on the trains of others, a place on a cargo flight, own wagons in the trains of others
- [ ] More stops and lines

## S: Surprises

One or two of these come with every step, because they are small and make people smile.

- [ ] Postcards from drivers, with a wall for them in the Notebook (M2)
- [ ] A complete country of postcards brings something for the yard
- [x] **Special places for vans** (the owner's idea of 30 December 2026: "note Grossglockner for later, I would like to have some places where a van can go, tied to some postcards, some cargo"). Beautiful places on the
  map that no truck reaches, with a sign of their own. The first one is the Großglockner with its mountain road in Austria
  - **Decided by the owner on 30 December 2026:** this is the next update after v0.15.0. It starts with about 8 places, a special load for the van at each one and a postcard for the first visit. The
    owner sees the list of places and all texts before anybody builds them
  - A van gets a small special load there: food for the mountain hut, a new telescope, a wedding cake. It has to arrive in one piece, and pays with more than money
  - The first visit brings a postcard with the own van in front of the place, for the wall in the Notebook and the museum
  - Some are open only in summer, as the real mountain road, and some loads come only in one season
  - More places to look at: Hallstatt and the Königssee, the Bastei and the Pravčice Gate, the Brocken, the chalk cliffs of Rügen, the Adršpach rocks, the High Tatras, the Sněžka
  - Questions for the plan: are toll roads and closed roads right in the map, how do the bends look in "Ride along", and does a van have the heights for it
  - **Released** with v0.16.0 on 31 December 2026: Großglockner, Hallstatt, Bastei, Königsstuhl, Adršpach, Sněžka, Štrbské Pleso and Książ Castle, with a wall of postcards in the Notebook. With v0.17.0 also Königssee,
    Český Krumlov and Neuschwanstein, and trips there without a load. The Brocken has no public road
- [x] Own road map: every road that was driven lights up, with a percentage for each country (M2), v0.17.0
- [ ] Special jobs: a stage for a band, a wind turbine blade with an escort, the Christmas tree for Prague (M2)
- [ ] The ghost truck, and grandfather's secret (M2)
- [ ] More letters: second truck, first winter, the ghost truck, and what the key opens (M2)
- [ ] Small presents in letters, such as a load from Uwe
- [ ] Photo mode (M3)
- [ ] Truck show, where players vote (M3)
- [ ] Weekly challenge (M3)
- [ ] Stolen truck hunt (M3)
- [ ] Sounds: engines, rain, the yard at night, quiet music, off by default (M4)
- [ ] Own horn for each truck (new), when there are sounds
- [ ] View from the driver's seat in "Ride along"
- [ ] Own widgets on Home, such as the fuel price or the next delivery (M2)
- [ ] A logo that the player draws, on trucks, yard and map
- [ ] Fireworks at New Year in the yard
- [ ] Departure board (new): a large board like at a railway station with all own trucks, where they go, when they arrive and who is late. Good for a second screen, and it needs nobody to click
- [ ] Film of the yard (new): in about 30 seconds, one sees how the yard has grown since the first day. The page draws it from the history that the server keeps, so no pictures are stored
- [x] Colleague on tour (v0.18.0): the dog rides along with a driver, is seen in "Ride along" with his head out of the window, and jumps out at home
- [ ] Colleague finds small things on his tours and brings them home, for the yard or the museum

## Done already

Accounts and recovery codes, money in a real ledger, freight and secret characters of cities, notebook, van, training trip, places in cities, dealer and
leasing, job interviews, decoration of vehicles in 3D, yard with dog and seasons, weather for the mood, drought, goals, film, record book, admin panel, app with
notifications and summary, board, dispatcher, real stops, trouble, breakdowns, messages, trailers, heavy loads and weight checks, ride along. When each one came is
in PLAN.md, section 10.

## Before every release

- [ ] The rules are written down first, and the owner has said yes
- [ ] An old world of the last version goes on: same money, same trips, to the cent
- [ ] Whoever ignores the new thing earns as much as before
- [ ] The test companies show no best plan that is always right, and the limits of older tests still hold
- [ ] Nothing leaks: future events, characters, prices of tomorrow, what others have
- [ ] Works with two servers, repeated clicks and a server that was away for days
- [ ] Somebody who did not write it has looked for mistakes
- [ ] Tried in a real browser, also at phone size and only with the keyboard
- [ ] Admin can start, change and stop it, and it is in the log
- [ ] News text, PLAN.md, this file, README, release notes and a short test list for the owner

## Idea box

New ideas that nobody has decided yet. They get a step when the owner likes them.

1. **Buying a small company:** a computer company is in trouble, and one can take it over with its trucks, drivers and yard, but also with its debts.
2. **Messages to Discord:** the trucks write into a channel of the player when they arrive, break down or ask something.
3. **"Ride along" as a live background** on the desktop or a second screen, without buttons.

The owner saw these three on 30 December 2026 and did not choose them.

*The first ideas got a step on 29 December 2026: museum, open day and towing truck in step 3, relay in step 4, "What if" in step 5, own lines, the
evening round and the loading puzzle in step 6, Radio Karel and living cities in step 8, trailers on trains in step 11, opening a country together in
step 12, and Colleague on tour in S. Ten small details followed on 30 December: pennants and big numbers in step 3, clothes, life around the yard, greetings and lunch in step 4,
fuel prices on signs and cargo that one sees in step 5, the stamp book in step 6, and the horn in S.*

## Where each idea of the plan is

| PLAN.md | Here |
|---|---|
| 4.1 Load, cargo classes, reputation, loading times, sensitive cargo, rejected and stolen cargo, empty running, places to load and unload | Step 6, places are done |
| 4.1 Trip with several stops, groupage | Steps 6 and 11 |
| 4.1 Planner, driving bans, weather on the map | Step 5 |
| 4.1 Driver hours, parking for the night | Step 4 |
| 4.1 Ferries | Step 12 |
| 4.1 Fuel stops, stops that are out of order | Step 1 |
| 4.1 Service trucks, incidents, how bad and how often, messages of drivers | Step 2, accidents and another truck that takes over in step 3, border delay in step 12, theft in steps 4, 6 and S |
| 4.1 Better dispatchers | Step 4, a second one in step 2 |
| 4.2 Tractors, vehicle sizes, upgrades, acquisition, used trucks | Step 3, electric ones in step 7 |
| 4.2 Trailers | Three kinds are done, more in step 6 |
| 4.2 Condition and maintenance, wear, repairs, service book, regular dates, rules instead of clicks, 3D view | Step 3 |
| 4.2 Truck memories | Step 3 |
| 4.2 Make it yours, company colours and logo | Done, own logo in S |
| 4.3 Drivers, state, life, labour market | Step 4 |
| 4.3 Staff | Mechanics in step 3, warehouse workers in 11, managers, sales and accountant in 7 |
| 4.4 Depot, workshop, warehouse, fuel station, plots of three sizes | Step 2 |
| 4.4 Charging station, headquarters, regional office | Step 7, the last two as the admin centre of the property market |
| 4.4 Cross-dock, cold store, tank farm, container yard, driver academy, special place | Step 11 |
| 4.5 Freight generation, ways to get work, regular customers | Step 6 |
| 4.5 Supply and demand, roads that pay less when all use them | Step 6 |
| 4.5 Costs, cash flow, insurance, green transport, limits on runaway growth, no bankruptcy | Step 7 |
| 4.5 NPC carriers, when a world is full | Step 9 |
| 4.6 All of Europe | Steps 12 and 13 |
| 4.7 Helping, competing, rankings, alliances, computer rivals, run one company together | Step 9 |
| 4.7 Radio warnings, convoys | Steps 1 and 5 |
| 4.7 Protection | Step 10 |
| 4.8 Chapters, titles, shared goal, last week, own milestones, characters that change | Step 8 |
| 4.9 Achievements | Step 8, everything else is done |
| 4.10 Weather and time of the year, road maintenance, building sites, condition of roads | Step 5 |
| 4.10 Shared events, big building projects, disasters, world events | Step 8 |
| 4.10 The yard lives through the year | Done, fireworks in S |
| 4.11 Admin panel | Grows with each step |
| 4.12 Forbidden shortcuts, driver calls | Steps 5 and 4 |
| 4.12 Barn finds, drivers in 3D, rest-stop meetings | Steps 3 and 4 |
| 4.12 Haulier of the month, game newspaper | Step 8 |
| 4.12 Postcards, own road map, special jobs, ghost truck, story, photo mode, truck show, weekly challenge, stolen truck hunt, sounds and radio | S |
| 4.13 Mail, calendar | Step 6 |
| 4.13 Used truck ads | Step 3 |
| 4.13 Own Home panel | S |
| 1 Currency | Step 12 |
| 5 Finance, buildings, inbox, load market with tenders and filters, map of good roads | Steps 7, 2 and 6 |
| 10 Known gaps | In the step that is marked with "known gap", and the small ones in step 10 |
