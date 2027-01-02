# Truck Dispatch: game plan

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
group that drives in all of Europe. Real map, real roads, and trips that take real hours.

Numbers marked *(tune)* are starting values for balancing, not final design.

## 1. Decisions

| Topic | Decision | Status |
|---|---|---|
| Players | One persistent shared world, server-authoritative | Decided |
| Map | Real world, trucks follow real roads | Decided |
| Time | Real-time idle: no pause, trips take real hours | Decided |
| Depth | Dispatch, fleet and drivers, buildings, economy: all deep | Decided |
| Clock speed | 4 game hours per real hour | Decided |
| First region | Central Europe. The map then grows slowly in small steps, one country or a part of one at a time. Never all of Europe at once | Decided |
| Goal of the map | **Europe.** Other continents are only a note for "maybe one day", and nobody plans them (the owner, 31 December 2026) | Decided |
| Project type | Hobby, non-commercial | Decided |
| Backend | Game server in Go, PostgreSQL database | Decided |
| World lifetime | One world that is never wiped. Chapters of three real months are milestones on the way. See 4.8 | Decided |
| Game year | Four real weeks: spring, summer, autumn and winter with one real week, 28 game days, each. See 4.10 | Decided |
| Language | English only for now | Decided |
| 3D style | Low-poly for depots and trucks, with the game Motor Town as the example. Own models only | Decided |
| Truck brands | Fictional brands (real names and logos are trademarks) | **Proposed** |
| Currency | One currency (EUR) at first, exchange rates later | **Proposed** |

### Why a 4x clock

Assumes 70 km/h average, 1 h loading, 1 h unloading, and EU driver rules (45 min break per 4.5 h of
driving, 9 h daily driving extendable to 10 h, 11 h daily rest).

| Trip | Game time | Real time at 1x | Real time at 4x |
|---|---|---|---|
| 150 km regional | 4.1 h | 4.1 h | 1 h |
| 650 km (about Prague to Hamburg) | 12.8 h | 12.8 h | 3.2 h |
| 2,000 km long haul | 65.8 h | 2.7 days | 16.5 h |

At 1x a new player with one truck makes about one decision per day. At 4x, short trips suit an active
evening and long trips suit overnight. A game day lasts 6 real hours, so players in every time zone see
both day and night. The speed is one server constant, set before launch and hard to change afterwards.

## 2. Design pillars

1. **Every check-in has a decision worth making.** Three to five visits a day, 5 to 15 minutes each. A long evening
   must be fun too, so there is always something to do while the trucks drive: short van trips, work on trucks and
   yards, looking for a bargain, planning the next days, and answering mail and calls.
2. **Detail you can delegate.** You plan the first truck by hand. With a few trucks you hire a dispatcher, at
   100 you appoint branch managers. The detail stays available but is never compulsory.
3. **The map is the game.** Trucks, depots, loads and congestion are all visible on it.
4. **Being online first is not an advantage.** Markets use time windows and sealed bids, not click races.
5. **Losses are explainable.** Every trip has a full cost breakdown.

## 3. Core loop

    Find load -> assign truck + trailer + driver -> plan route -> trip runs for hours
        -> events may need a decision -> delivery, invoice, reputation
        -> invest in trucks, people, buildings -> reach better loads and new regions

| Stage | Fleet *(tune)* | New things to manage |
|---|---|---|
| Owner-operator | 1-3 | Manual dispatch, spot loads, rented parking |
| Local haulier | 4-15 | First depot, workshop, first dispatcher, leasing |
| Regional carrier | 16-60 | Warehouses, tenders, specialised trailers |
| International | 61-250 | Branches in several countries, contracts, fuel hedging |
| European group | 250+ | Branches in many countries, ports, acquisitions |

**Growing must change the work, not multiply it:** alone with a truck and a van, then drivers, then a yard, then a
dispatcher who takes the easy trips. Goals for an average player *(tune)*: second truck after 2 days, third after a
week, first yard after 2 weeks, ten trucks after about 6 weeks. The test companies check this. Today, a player who
leases has ten trucks after about 3 weeks, because a big company has hardly any extra costs. One who thinks and uses the
whole board needs only about 13 days. Yards (milestone 4) should change that. Before
v0.9.0, about 18,000 to 20,000 EUR for each truck from the fourth on would have given the 6 weeks, now it takes more.

**Companies become good at what they do.** Many punctual deliveries of one kind, such as cooled food, heavy steel,
city freight, dangerous goods or special transports, bring better customers, better pay and special equipment for it.
Nobody has to choose at the start, and changing direction is possible but takes time.

**Bad luck needs a choice before it.** The player sees the risk before sending a truck and can lower it with service,
insurance or a safer route. Whatever happens then brings a decision and not only a bill. A really heavy accident can
make a truck a total loss, and insurance pays if there is one. A company without money gets a rescue plan from the
bank and never loses everything.

## 4. Systems

### 4.1 Dispatch and logistics

- **Load:** cargo type, weight, pallets/volume, pickup window, delivery window, late penalty, required
  trailer, required driver licence, minimum reputation, payment terms.
- **Cargo classes:** general, refrigerated, bulk, liquid, hazardous (ADR), containers, vehicles,
  construction, oversized, high value.
- **Trip:** an ordered list of stops. Supports full loads, multi-drop, groupage and return loads.
- **Planner:** compares fastest, cheapest and toll-avoiding routes, and shows ETA, driver-hours
  feasibility, fuel stops, tolls and expected profit before you commit.
- **Driver hours:** a rules engine with one rule pack per region (EU first), in full detail: daily and weekly
  limits, weekly rest and split breaks.
- **Driving bans:** heavy trucks stand still on most of Sunday in Germany, and by a similar rule in Czechia. Each
  country has its own rule, and some freight, such as cooled food, may still drive.
- **Ferries:** some routes use a ferry, for example from Rostock. The driver can rest on board.
- **Weather on the map:** snow and storms are visible before they arrive. Wait, drive around or take the risk.
- **Real places to stop:** rest areas, truck parking places and fuel stations come from the real map and stand where they
  really are. The owner decided this on 28 December 2026, and the detours are the owner's idea. How it works today:
  - The command `server/cmd/stops` picks them out of the raw map files into `server/internal/stops/stops.csv`, a file of its
    own with the licence of the map data: 13,599 stops, 3,555 of them for big trucks. Several things on the map that belong
    together are one stop. Names are those of the place, never of a brand or company, and most stops have none. The game then
    says "a rest area near Nossen".
  - Hardly any rest area on the map says whether trucks are allowed. All count except those that are closed to them. Fuel
    stations and parking places need a mark for trucks. Vans can use all of them.
  - Each stored road has a list of the stops along it, on the right side only, with the driving time to each one. The server
    works them out in the background, also for all roads of an older world.
  - A driver stops at the last place before the hours run out. If the last one at the road is more than 30 minutes back, a
    smaller one up to 3 km away is better: at most 15 game minutes each way, on real roads, and the plan shows it before the
    player sends the truck. On the roads between all cities, moments in which the last good stop is more than 30 minutes
    back fall from 13% to 3% by that. If nothing is in reach, the driver stops at the road, so that no trip becomes
    impossible.
  - The big map shows the stops for trucks from near by. The number of parking places does not matter yet.
- **Stops that are out of order** (the owner's idea, 28 December 2026): some rest areas and fuel stations are closed for a
  while. How it works today:
  - A power cut, a burst pipe or building work closes the whole stop. A station without diesel or with broken pumps sells no
    fuel, but drivers can still take a break there. It lasts from 3 game hours to 10 game days, and about 1.5 of 100 stops for
    trucks are closed at a time *(tune)*.
  - The map shows a closed stop with its reason and its end, and everybody sees it. A new plan leaves it out if it is still
    closed when the vehicle gets there.
  - If a stop closes while a driver is on the way there, he hears of it at that moment, and the server works out the rest of
    the trip again. If he has to stop more than 30 minutes earlier, or to fill up somewhere else, a message says so. Whoever
    stands there already finishes the break.
  - Chance never leaves a gap of more than an hour of driving between two places of a road, so nobody has to break the rules
    for driving hours. An admin can do that, and then a driver stops at the road.
  - It changes the plan of about 1.5% of all trips, and costs a company 0.1% to 0.3% of its income in the simulation.
  - The admin can close a busy stop near a city, and open every closed one again.
- **Fuel stops:** prices differ by country, station and day, so it pays to think about where to fill up. How it works today,
  all numbers *(tune)*:
  - A truck has a tank for 600 litres, a van for 80. A trip pays for the fuel that it burns, at the average price of what is
    in the tank. No money leaves at the pump, so nobody can get stuck, and a trip still costs what its plan said.
  - A driver fills up at the station of the city where the trip begins, or at a real fuel station right at the road, at most
    once on a trip. That takes 10 game minutes, or 5 with a van.
  - Without a word of the player, the plan fills up only when the tank is not enough for the trip and a small reserve, and
    then takes the cheapest place. The player can choose another place, none at all, and between a full tank and only what
    the trip needs. The price is fixed when the trip begins.
  - The usual price is 1.50 EUR. Germany is at 113% of that, Finland at 112%, Austria at 108%, Slovakia at 98%, Czechia at 97% and Poland at 92%. Services at
    a motorway cost more, every station is a little above or below others, and every country goes slowly up and down. All of
    it follows from a secret number of the world, and nobody can work out the prices of tomorrow.
  - In the simulation, somebody who never looks at fuel earns as much as before there were tanks, and somebody who plans it
    earns 2.5% to 4.3% more. The admin can change the usual price and the level of each country.
  - Later, a bigger tank or an own fuel station pays off, too.
- **Parking for the night:** the real rest areas fill up in the evening. Book a guarded place, or risk a late search or
  stolen cargo.
- **Places to load and unload:** every city has several real places, such as a port, an industrial area, a warehouse
  district or a railway terminal. A load goes from one place to another, and trucks drive exactly there.
  There are three to five named places per city. A place fits its cargo, such as containers at the port and steel in
  the industrial area. The map shows them when the player zooms in. A truck whose next load waits at another place in
  the same city makes a short drive there first. Markets, characters and the notebook stay per city.
- **Loading times:** the player books a time at the ramp. Late trucks wait, and slow customers pay for waiting time.
- **Weight checks** (the owner's idea, 28 December 2026). How it works today:
  - A truck may carry 25 t. About 1 of 12 loads has 26 to 30 t, only of cargo that is really heavy. It pays for its weight
    and 3% more *(tune)*. The plan shows the weight, the risk and the fine before the truck leaves, so it is always a decision
    and never a trap. These loads come on top of the others.
  - The police stands at a real rest area for 3 to 8 game hours. Every truck that comes by loses 10 game minutes. Nobody sees
    a check before, also not in the plan. Drivers who have met one warn the others (radio warnings, 4.7).
  - How many checks there are follows from the roads of the world, so that a truck meets one every 2,000 km on average.
  - A truck that is too heavy pays 80 EUR for each tonne too much, and may go on only when another truck has taken the rest.
    The driver asks which one should come: 45 game minutes for 220 EUR, or 3 game hours for 110 EUR.
  - Other companies see a truck that takes a break, and a legal weight. If it was only weighed, they notice nothing until it
    stands still for another reason, and then it seems to have stood there 10 game minutes longer.
  - Who follows the rules never pays a fine. Driving hours are no topic, because drivers always keep them.
  - Later, an own truck can take the rest, and when vehicles wear out, the police looks at tyres and brakes, too.
  - The admin can start and end a check. The dispatcher never takes a load that is too heavy.
- **Sensitive cargo:** cooled goods need the right temperature, dangerous goods need papers and a trained driver,
  and badly secured cargo gets damaged.
- **Trip report:** after each trip, what happened on the way, every cost, and why it made or lost money.
- **Empty running:** tracked per truck, with return-load suggestions from the dispatcher.
- **Incidents:** congestion, blocked roads, weather, breakdown, puncture, accident, inspection, border delay,
  theft, rejected cargo. Some resolve themselves, others offer a choice (wait, detour, repair, swap truck).
- **Service trucks:** a broken-down truck stands on the road until a service truck reaches it. Players buy their
  own service trucks (milestone 4, with the yards), or pay an NPC service to come. Own service trucks can also help other
  companies for a fee. **Today** *(tune)*, a truck breaks down on about 1 of 15 trips. The player chooses a quick and
  expensive service truck (90 EUR, 15 game minutes) or a slow and cheap one (50 EUR, 75 game minutes). Without an answer,
  the cheap one comes after 20 real minutes. The plan of the trip counts with that from the first moment, so an answer
  always makes the arrival earlier. With the lost time, a breakdown costs about 158 EUR without an answer and about 98 EUR
  with the better one. All that happens on the road, with the stops at real places, takes 9.4% of the income of an average
  player who only takes the best pay, and 7.5% of one who thinks (with 51 cities; the tests allow 10% and 8%).
- **Messages of drivers:** a driver writes when the vehicle breaks down or when there is trouble ahead, with buttons for the
  answer and what each one leads to. They are short, funny and never say more than the driver can know. A button in the head
  of the page opens them, and a notification comes to the phone when an answer matters.
- **A trip can change on the way.** The server stores what a trip was worked out from. When something happens, it works out
  the whole trip again with that, and everything before that moment comes out as it was.
- **How bad and how often** *(tune)*: about 1 in 15 trips has a small incident, heavy accidents are very rare.
  Accidents cost damage, delay and money, and at most a few days off for the driver. A really heavy one can make the
  truck a total loss. Nobody dies.
- **A simple dispatcher** (the owner decided on 28 December 2026 to have one in the first update of milestone 2): the
  player hires one person who books the next loads by rules, such as the lowest pay per km and the longest empty drive.
  The plan is on the board, and the player can change it. The dispatcher sees only what the company sees, costs a wage,
  and must not earn more than a player who thinks. The test companies check that.

  **How it works today** *(tune)*: 400 EUR every 7 game days, and 50 EUR for each load that they booked, on arrival. They
  look at each truck that the player has switched on, no vans, as soon as it leaves and in every game hour. They book one
  next load, the one with the best pay per km of all km, and never think about the destination. After the player has
  cancelled a load, they leave that truck alone for 4 game hours. Without money for the wage they stop, and there are no
  debts. When the player was away for 7 real days, they stop, too, and cost nothing. Otherwise the trucks of everybody who
  ever played would take the loads away from the others.

  What a truck earns in a real day in the simulation, after the wage:

  | Who plans | 1 truck | 3 trucks | 10 trucks |
  |---|---|---|---|
  | A player who thinks, 5 visits a day | 1,959 EUR | 2,039 EUR | 1,971 EUR |
  | A player who thinks, 2 visits a day | 1,539 EUR | 1,624 EUR | 1,519 EUR |
  | The dispatcher with the best rules that were found | 1,028 EUR | 1,317 EUR | 1,537 EUR |
  | A player as in v0.8.0 who takes the best pay | 1,177 EUR | 1,143 EUR | 1,139 EUR |
- **Two next loads:** every vehicle can have two loads after the one that it is on. The second one is for a night or a day
  without the player. Whoever always uses it earns less, because loads that are booked long before often arrive late.
- **Loads in another city:** a truck can take any load that the company sees, and drives there empty first. If that trip
  loses money, the company needs money for it, like for an empty trip.
- **Cancelling costs 50 EUR** *(tune)* for each load, because a next load opens the market of the city where it ends.
  Without the fee, booking a load only to look at a market would bring about 7% more. Loads after a cancelled one go, too.
- **Better dispatchers** (milestone 3): more rules, such as regions, cargo and home every N days. Skill, mistakes and
  character then decide how good a plan is and how many trucks each one can handle.

### 4.2 Fleet

- **Tractors:** power, consumption, tank/battery range, emission class (affects tolls), cab comfort,
  reliability, purchase price, residual value. Diesel first, then LNG and electric with charging limits.
- **Trailers:** curtainsider, box, reefer, tipper, tanker, container chassis, flatbed, low-loader, car carrier. What there is
  today *(tune)*:

  | Kind | Buy | Lease | For |
  |---|---|---|---|
  | Normal trailer | 12,000 EUR | 3,000 + 120 | Most loads. One comes with every truck. |
  | Cooling trailer | 26,000 EUR | 6,500 + 290 | Frozen food, milk and fish, and cooled food in summer. The truck burns 5% more. |
  | Tipper | 19,000 EUR | 5,000 + 210 | Coal, sand and grain, and salt and heating material in winter |
  | Container trailer | 18,000 EUR | 5,000 + 200 | Containers, and goods from and to ports |

  - Loads for special trailers come on top of the others and pay about half as much again. In the simulation, a special
    trailer has paid for itself after 6 to 8 real weeks, but the way to ten trucks does not get shorter by one.
  - A truck changes its trailer in a city in 30 game minutes, if its next load needs another one. The old one stays there. A
    next load reserves its trailer. Inside a city, a trailer has no place of its own.
  - All normal trailers are alike. A truck goes back to the dealer with one of them. Who has no normal trailer and no money
    may always drive to one, so nobody gets stuck.
- **Condition and maintenance:** detailed, part by part, see below.
- **Acquisition:** new (delivery lead time), used (hidden condition unless inspected), lease, rent.
  A player-to-player used market comes later.
- **What the dealer has today** *(tune)*. A lease has a deposit, which comes back, and a payment every 7 game days:

  | Model | Buy | Lease | Good for |
  |---|---|---|---|
  | Vltan 41, used | 20,000 EUR | no | Little money |
  | Vltan Rovina | 48,000 EUR | 11,000 + 600 | Growing quickly |
  | Fjellmark Nord | 72,000 EUR | 17,000 + 840 | Trucks that hardly ever stand still, because it uses least |
  | Brockhorn Ox | 85,000 EUR | no | Money that should not melt away, because it keeps its value |
  | Passero Largo, a van | 14,000 EUR | 3,500 + 120 | Playing in the evening |

  In the simulation, an average player leases the second truck after 1.8 real days and the third after 7.3.
- **Rules for having vehicles:** nobody buys or leases below zero. What grandfather left can never be sold, so nobody gets
  stuck. A lease payment that would take the company below -2,000 EUR is missed. After two missed ones, the vehicle
  finishes what it has begun and goes back, and the deposit pays. So a player who is away for months has no big debts.
- **Vehicle sizes:** vans and 12-tonne trucks next to the big ones. Vans are cheap, quick in cities and good for
  small parcels, so a new player can grow faster.
- **Every new company starts with one big truck and one old van.** The truck earns the big money overnight. The van
  does trips of 15 to 30 real minutes in and around a city, so there is something to do right now. This needs a
  route profile for vans, places to deliver to around each city, and a van for companies that already exist.
- **Truck memories:** each truck has a name and a diary with its first trip, longest trip and best month. After a
  sale the player keeps a picture.
- **Make it yours:** a name, extra lamps, stickers, curtains and a small mascot behind the window. They show in the yard
  and on the card that other players see.
- **Upgrades:** trucks can be upgraded, and a 3D view of the truck shows every upgrade.

#### Maintenance

- **Parts, each with its own condition in percent:** engine, oil and filters, cooling, gearbox and clutch, brakes,
  tyres per axle, battery and electrics, suspension, body and lights. Trailers have tyres, brakes and body.
- **Wear** depends on distance, load, hills, weather and driver. Hills wear brakes, heavy loads wear tyres and
  suspension, cold wears the battery, and old oil wears the engine.
- **Effects come before a breakdown:** worn tyres and old filters burn more fuel, a weak engine is slower on hills,
  bad brakes make accidents more likely. Below a limit the risk of a breakdown grows, and the player sees that risk.
- **Repairs** cost parts, work and time in a workshop. Every city has an NPC workshop. An own workshop is cheaper
  and needs mechanics and parts in stock. Cheap parts wear faster than original ones.
- **Regular dates:** oil service about every 20,000 km, new tyres about every 60,000 km *(tune)*, one official
  inspection per game year, and winter tyres in winter.
- **Service book:** every repair of a truck with its cost, the cost per km, and a hint when selling is cheaper than
  repairing. A complete book raises the resale price.
- **Used trucks** hide their condition until the player pays for an inspection. Own trucks always show it.
- **Rules instead of clicks:** for example "replace parts below 30%, in my own workshop, up to 800 EUR". One truck
  can be managed by hand, twenty trucks run by rules.
- **3D view:** dirt, rust, worn tyres and damage are visible. A click on a part shows its condition.

**Today** (v0.15.0; the numbers are in `server/internal/sim/wear.go`, `used.go` and `barn.go`):

- **Three ways to look after a vehicle.** "Everything is done for me" is the way of every vehicle, old and new, and costs the same for each
  km as before, to the cent. With "By a rule", new parts come by themselves before a trip. With "I decide each repair", the player does it.
  Whoever leaves the first way begins with all parts at 80%, and pays to bring them back to 80% later.
- **Parts** wear with distance, load and the habits of the driver. Above 30%, a part has no bad effect, and good parts mean up to 30% fewer
  breakdowns. Below it, all worn parts together cost up to 6% more fuel, 5% more with more than 15 t, and up to four times as many breakdowns.
- **Repairs** belong to a departure: the player makes a list, or the rule does. The time that the vehicle has stood in the city counts, so it
  seldom waits. Cheap parts cost 60% and last 65% as long. The own workshop is 25 / 30 / 35% cheaper at home and half of that in every
  other city. A load is never late because of a rule.
- **Balance** (816 companies for each line, one truck, 40 days, against "Everything is done for me"): a rule earns 0.5% less without a workshop
  and 0.6% more with one, repairing in time 0.3% more, and never repairing 6 to 7% less.
- **Used trucks** stand in the newspaper "The Truck Stop", about five ads for everybody. 12 of the 15 sellers hide a part whose first repair costs 4
  to 12% of the price of a new vehicle, and in one of three of their ads it has been repaired already. A mechanic finds it for 90 EUR. Each
  seller has decided the lowest price before anybody comes, so no answer says how near an offer was.
- **Barn finds:** a company hears of one at most every 14 real days. It costs 1,500 EUR, and nobody knows the model before the blanket is gone,
  also not the page. Five steps in the own workshop make it drive again.

### 4.3 Drivers and staff

- **Drivers:** experience, eco-driving, punctuality, care, licences (ADR, oversized), languages, home city.
- **State:** hours used, fatigue, morale, health. Morale depends on pay, time at home, truck quality and
  unrealistic schedules. Unhappy drivers resign or get poached.
- **Life:** holidays, sick days, a favourite truck and time at home. Drivers send short messages, such as "Traffic
  jam near Dresden, I will be 20 minutes late". A message never tells more than the driver can know at that moment.
- **Job interviews:** two or three people apply for a job, each with a face, a story and one weak point, such as "never
  late, but hates night trips". What they say is true but not everything, see [STORY.md](STORY.md).
- **How it works today:** the working hours belong to the driver. A company starts with the player ("You") in the truck and a
  helper in the van. A job advert costs 200 EUR and brings three people for one game day. Each one tells about one or two
  habits and hides another one, which the company notices after 5 finished trips. Habits change fuel, upkeep or paid hours
  by at most about 10%. Drivers are paid only for the hours of trips. A new driver comes to a vehicle by train in 2 to 8
  game hours, and a company can have one more driver than vehicles.
- **Labour market:** supply and wages differ by city and country, so depot location matters.
- **Staff:** dispatchers, mechanics, warehouse workers, sales, accountants, branch managers.

### 4.4 Buildings

Each city offers a limited number of plots in its real industrial areas. Price depends on city demand
and distance to a motorway junction, so good locations are scarce and contested.

| Building | Purpose |
|---|---|
| Headquarters | Company level, admin capacity |
| Depot | Truck parking, driver base, unlocks local loads |
| Workshop | Cheaper and faster repairs, inspections |
| Warehouse / cross-dock | Storage income, groupage, splitting long hauls |
| Cold store, tank farm, container yard | Unlock specialised cargo |
| Fuel / charging station | Bulk fuel prices, sales to others |
| Driver academy | Training and licences |
| Regional office | Opens a country, houses managers |

Buildings have levels, construction time, staff slots, running costs and modules (extra docks, truck wash,
rest area, solar roof). Spare capacity can be rented to other players.

Each depot has a 3D view that changes with every new building and every upgrade. Buildings stand on fixed plots
inside the yard, players do not place them freely. The light in all 3D views follows the game clock, while the
menus around them stay dark.

Plots have different sizes, and each size looks different and can do different things *(tune)*:

| Plot | Building plots | Truck places | Good at |
|---|---|---|---|
| City yard, small | 3 | 4 | Close to customers: vans and city freight. No room for a big workshop |
| Industrial yard, medium | 6 | 12 | A bit of everything: workshop, warehouse, office |
| Motorway hub, large | 10 | 30 | Long trips: own fuel station, truck wash, big warehouse, guarded parking to rent out |
| Special place, rare | 8 | 20 | A port or railway terminal with a crane: containers and special freight |

A yard can grow by buying the land next to it, if it is free. A company can own several yards in different cities.

**Today** (v0.14.0; the numbers are in `server/internal/sim/yard.go` and `service.go`, and the page gets them from the server):

- **Land:** everybody has a small yard at home for free, for ever. It grows to medium for 25,000 EUR and to large for 80,000. A
  small one in another city costs 12,000 EUR everywhere, needs a city that the company knows, and gives 40% back. Every yard stands
  at a real place, which belongs to one company only. The first move at home is free, later ones cost 5,000 EUR.
- **Buildings** have three levels, which take 16, 48 and 96 game hours to build. One bill every 7 game days books costs and earnings of
  all yards. Without money, the buildings sleep and cost nothing. After 7 real days away, they neither earn nor cost anything.

  | Building | Price of levels 1, 2 and 3 in EUR | What it does |
  |---|---|---|
  | Workshop | 7,500 / 7,500 / 12,000 | 50 / 60 / 70% fewer breakdowns for 12,000 km after a service, 1 / 1 / 2 service trucks |
  | Warehouse | 6,000 / 6,000 / 10,000 | Rent, and 1 / 2 / 3 loads that only this company sees |
  | Office | 2,500 / 4,000 / 5,000 | The loads of the city are always visible, a second dispatcher from level 2, the 3 nearest cities with level 3, and a cheaper dispatcher |
  | Fuel station | 5,000 / 5,500 / 10,000 | A tank of 5,000 / 15,000 / 40,000 l, 4 / 6 / 8% cheaper than the city, and it sells to strangers |
  | Truck wash | 2,500 / 3,000 / 6,000 | Earns a little, and vehicles shine |
  | Museum (v0.15.0) | 4,500 / 6,000 / 10,000 | 1 / 3 / 6 stands for own vehicles. About 5 to 9 visitors in a game day, and rare vehicles make the ticket dearer |

- **Own loads** of a warehouse do not follow the character of the city, because they would tell it.
- **Service trucks** drive on real roads. They help own vehicles (10 EUR and 0.60 EUR for each km there), those of other companies near by (40 EUR
  and 0.50 EUR), and strangers who call, at most 3 for each service truck in a game day. All times of a job are fixed when it starts.
- **Balance:** whoever ignores the yard has the same game to the cent. Each level pays for itself after about 4 to 11 real weeks for
  whoever it is best for, with three trucks. A full small yard brings 6 to 18% more. It is never a short cut: ten trucks come later with a yard, and the
  page tells a new player to get a second truck first.
- **Decoration** is only for the eye. Everybody can visit the yards of others.

### 4.5 Economy and finance

- **Freight generation:** cities have industries that produce and consume goods. Loads come from real
  imbalances between them, so prices follow supply and demand per lane instead of being random.
- **Choosing a load is the most frequent decision, so it must be a real one.** What matters most is where the truck
  ends up and what it can take from there. Risk (deadlines, weather) and moving prices come on top later.
- **Every city has a character** that stays the same for at least a whole chapter: what it sends out, what it needs, how
  many loads it has and how well they pay. Loads to a city that is hard to leave pay more. The game does not explain
  this, players find out by driving there.
- **Every world mixes its own secret characters,** because the code is public. Which cargo fits a city is known, such as
  steel from Ostrava, but not whether the city is good or bad. The characters are in the database and never leave the
  server.
- **Proof that thinking pays:** in a simulation, a player who looks at the destination earns about 22% more than one
  who always takes the best pay per km. Changes to the economy must keep at least 15%.
- **When a world is full:** a city replaces its last load at once, so everybody always earns a living, also with 150
  companies. But in a crowd, everybody takes what is left, and thinking pays less: about 21% more for one company alone
  in 39 cities, 17% with 30 trucks in the world, 8% with 90 and 2% with 226. So a world has room for about 1 to 2 trucks
  per city. Before that many play, cities should have more offers when more trucks are active.
- **A city's market is visible only to companies with a truck there, on its way there or with a next load that ends
  there**, later also with a yard, a driver's tip or a regular customer. The server does not send other offers at all, so nobody can read them in the
  browser. Today `/api/market` still sends everything, and the list for empty trips shows it.
- **Fair start:** every city always has at least one paid load, and the home city is a good place to begin.
- **Notebook:** an app that remembers what the company's own trucks have seen, such as "Berlin: 3 visits, mostly 1 or
  2 loads, about 1.40 EUR/km".
- **Ways to get work:**
  1. *Spot market:* offers stay open for hours. What you see depends on depots and reputation.
  2. *Tenders:* sealed bids over 12-24 real hours, scored on price and reputation.
  3. *Contracts:* recurring volume with service targets, bonuses and penalties.
  4. *Subcontracting:* pass loads to other players (later).
- **Regular customers** have a name, a mood and a memory. Good work brings better freight, too many delays lose them.
- **Green transport:** electric trucks and low fuel use bring customers who pay more for clean deliveries.
- **Insurance:** the player chooses how much is covered. Cheap insurance means paying more after an accident.
- **NPC carriers** haul whatever players do not, so the economy works with 5 players or 5,000.
- **Costs:** fuel by country, tolls, wages, maintenance, insurance, property, interest, tax, fines.
- **Cash flow:** customers pay in 14-60 game days. Factoring, overdrafts, loans, leasing and a credit rating
  make growth a financing problem as well as a logistics one.
- **Limits on runaway growth:** falling rates on saturated lanes, rising admin overhead, local driver shortages.
- **No bankruptcy:** a company without money gets a rescue plan from the bank, for example smaller payments for a
  while or selling a truck. It never has to start again.

Reference trip for balancing, 650 km *(tune)*:

| Item | EUR |
|---|---|
| Revenue (1.60/km) | 1,040 |
| Fuel (30 l/100 km at 1.50) | -293 |
| Driver | -180 |
| Tolls (0.20/km) | -130 |
| Maintenance and tyres (0.05/km) | -33 |
| Lease / depreciation | -100 |
| **Contribution before overhead and empty km** | **304** |

At about four such trips per real day, a 20,000 EUR used truck pays for itself in roughly two real weeks.
Leasing should make the second truck reachable within the first two days.

### 4.6 All of Europe

- **Europe is the goal** (the owner, 31 December 2026: "Europe first, and others maybe not"). One Europe that is pretty and full of life is worth more than a large
  and empty world. Other continents would need other trucks, signs and rules, so they would be a second game.
- All of Europe is visible from day one, but the map grows slowly: one country or a part of one at a time, as an
  event with news before. The next step comes only when the last one works well and players use it. Neighbours of open
  regions come first, for example western Germany, Poland, Slovakia or Austria.
- Each step stays small enough for the 4 GB server: measure the size of the routes image and the memory before.
  With Bavaria and Austria, the network has 5.1 GB on the disk. The images are 2.3 GB for the roads and 1.3 GB for the
  background map to download. The route planner has two workers and needs 440 MB of its own memory, and
  about 200 MB more for each further worker. The rest are pages of the file that the system can drop again. So the time for the
  roads is the limit, and not the memory. That was measured on a PC. On a server with 4 GB, fewer pages stay in the memory, and
  a road can take longer.
- **A land behind the sea** is a part of the map of its own (`land` in `growths`). The nine cities of Finland have roads to each other
  and none to the mainland, so nobody asks the route planner for one. They add few roads, and no old road becomes shorter. Trucks
  pay no tolls there. The pay of a load has the usual tolls in it, so it is lower by them, and the work is worth as much as elsewhere.
- **The sun of the far north** follows from the latitude (`north.ts`): in Rovaniemi it does not set in summer and does not rise in
  winter. South of 57 degrees, each season has one time at which it rises.
- **All roads of a new world** (13,540 with 51 cities) take 56 minutes if the route planner needs half a second for each. The
  server asks for two at the same time, and only for one after an error or a slow answer. A question of a player always comes
  first: while one waits, no road in the background begins. With about 75 cities, even that takes longer than 75 minutes. Then
  the matrix function of Valhalla can help: it finds lengths about 35 times faster, but no line for the map, so the game would ask
  for the line of a road only when somebody needs it.
- Each region is a content pack: cities, industries, plots, driver rules, weight limits, fuel, tolls, trucks.
- Every city has 20 to 30 real sites for the yards of companies, in areas for industry and trade that a 40 t truck reaches:
  `server/internal/sites/sites.csv`, 1,454 in all. `server/cmd/sites` makes them out of the raw map files with a route
  planner. It keeps the cities that the list already has, because a site with a yard never moves.
- Every city also has real houses for the homes of the players, near those sites: `server/internal/houses/houses.csv`, 3,466 in
  all. They have a street and no number, because real people live there. `server/cmd/houses` makes them out of the same files.
- Seas inside of Europe are crossed by ferries and by ships with containers: one company hauls the container to the port, a ship
  leg runs on a schedule, and a branch or partner delivers it on the other side. Freight for overseas ends at a sea port.

### 4.7 Multiplayer

**Good neighbours:** companies compete for the best business every day, but helping each other is worth it when
something goes wrong. The game must be fun for a small group, and also for one player who is online alone.

- **Competing:** the best freight in a city, regular customers, haulier of the month, and good plots.
- **Watching others is part of the game.** Markets are hidden, but everybody sees all trucks and their cargo on the
  map. Where rivals drive often, there is probably good freight. A switch on the map hides other companies' trucks for
  players who want a calm map.
- **Helping:** repair another company's truck for a fee, rent out parking places or workshop time, pass on a load and
  share the money, and deliver together for big building projects.
- **Radio warnings:** a driver who meets a weight check warns the trucks behind on the same road, at once and without a word
  of the player. How it works today:
  - The own company always hears it, and so does every company with a truck whose way still leads past that place. Nobody else
    notices anything. Trouble on the road is on the map for everybody anyway.
  - One hears where the police was and when, and not how long it stays or who was there. The map shows it for 2 game hours
    after the last warning.
  - A driver whose truck is too heavy asks whether to drive on or to go around. The police can be gone by then, and without an
    answer he drives on. Always being too heavy still pays less than following the rules.
  - Later: who warns often is known as a good neighbour.
- **Convoys:** trucks that go the same way at the same time can drive together, of one company or of friends. They save
  fuel, and a breakdown is less bad.
- **Nobody can damage another company.** No stealing, blocking or sabotage between players.
- Company profiles, rankings (profit, punctuality, tonnage by region), and market share per city.
- **Run one company together:** several players share a company with different rights, for example one for trips and
  one for trucks and money.
- **Computer rivals with character:** companies with a name, a boss and a style, such as cheap but always late. They
  compete for freight and customers, so the world feels alive with few players.
- Alliances with shared depots, group tenders and chat (later).
- Protection: no direct sabotage, a sheltered new-player freight pool, and limits on transfers between
  companies to deter multi-accounting.

### 4.8 Chapters are milestones

A chapter is what earlier versions of this plan called a season. A season is now only a time of the year (4.10).

- **Nothing is wiped.** Companies keep their money, trucks, drivers, yards and knowledge for good.
- A chapter lasts three real months, which are three game years. It has goals and an end, and then the next one begins.
- **Several titles instead of one winner:** biggest growth, most punctual (with a minimum number of trips), best
  neighbour, best specialist of each kind of freight, explorer with the most new roads, best newcomer in the first
  four weeks after starting, and the most beautiful truck, chosen by all players. Titles count only what happened in
  this chapter, so an old and rich company does not win by itself.
- **One shared goal:** the whole world works on a huge project for the chapter, such as a port or a railway terminal.
  If it is finished in time, everybody gets a reward, and it stays on the map with the names of the companies.
- **The last week is special:** a final report, all titles, pictures of the best trucks, and a new page in the story
  of every company that can be read years later.

**Every company has its own milestones in each chapter**, which fit its size *(tune)*:

| Size | For example |
|---|---|
| Small | 20 punctual deliveries, or visit 3 new cities |
| Medium | Build the first workshop, or earn 50,000 EUR |
| Big | Open a yard in a second country, or restore a barn find |

The reward is something that everybody can see, such as a badge on the trucks, a special paint or a sign in the yard.
It is not much money, so that rich companies do not get even further ahead.

**New regions keep the world fresh.** When a country opens, nobody knows its cities, so new and old companies start
there side by side.

**With each new chapter a few cities change their character,** and the news announces it. For example, a new factory
opens in Magdeburg and many good loads start there. So there is always something to discover, although nothing is wiped.

### 4.9 Coming back, goals and looks

- **Phone notifications** for arrivals, breakdowns and decisions. Players choose which ones they get. The server
  makes its own keys and keeps them in the database, so Coolify needs no new setting.
- **Install like an app:** the game can be put on the phone's home screen and opens full screen. iPhones allow web
  notifications only then.
- **First delivery after about 3 minutes:** the very first trip is a short training trip with a real delivery and pay,
  because even the shortest normal trip takes almost an hour.
- **Recovery code:** every player gets a code at sign-up and can set a new password with it, because there is no e-mail.
  Players who exist already can create one while they are signed in.
- **While you were away:** the game opens with a short summary of finished trips, money and waiting decisions.
- **The week as a film:** a season is one real week, so there is a film of each season, about 30 seconds long. The own
  trucks race over the map, times without a trip are over quickly, the money counts up and the best moment gets a star:
  a new vehicle, or else the best trip. It is made in the browser from the stored trips, and the sum is exactly that of
  the trip reports. The season that runs now already has a film "so far". Home offers the film of a season that has just
  ended until somebody has watched it on that device, and Trips lists all of them.
- **First goals** teach a new player the game: a first delivery, one to another city, a next load booked ahead, three
  other cities, and 2,000 EUR from customers. They are worked out from what has happened, so nothing is stored and a goal
  that was reached stays reached. There is no reward, and the card goes away when all are done.
- **Company colours and logo** show on trucks in 3D, in the depot and on the map.
- **Achievements** of a chapter go on the results page that players keep.

### 4.10 The world around the companies

- **Weather and time of the year** follow a short game year and change demand, prices, roads and events. One
  real week is one season with 28 game days, so four weeks are a whole game year. The game shows it instead of a real
  date, for example "Winter, day 12".

  | | Weather | Wanted freight | What can happen |
  |---|---|---|---|
  | Spring | Rain, floods, fog | Building material, timber, plants | Flooded roads, building sites |
  | Summer | Heat, thunderstorms | Drinks, cooled food, holiday parcels | Burst tyres, holiday traffic |
  | Autumn | Storm, fog, first frost | Grain, potatoes, furniture | Trees on the road, harvest rush |
  | Winter | Snow, ice, short days | Salt, heating material, Christmas parcels | Closed mountain roads, dead batteries |

  **Today:** the weather is only for the yard, the map and the mood. It changes neither driving times nor costs. Every world
  begins on the first day of spring. In each season some cargo is wanted: it comes twice as often and pays 8% more. Six
  kinds exist only in their season: building material and plants, cooled food, potatoes, salt and heating material.
  The Christmas lights are on from winter day 3 to 10. The forecast is right in about 9 of 10 cases for the next day, and
  in 6 of 10 for the day after.

  Weather differs by region and is the same for all players. A forecast covers two days, and the second day is less
  certain. The server must not tell the browser more than the forecast. Players get ready with winter tyres or a check of
  the cooling. City characters stay secret, but the time of the year shifts what a city sends and needs.
- **The yard lives through the year:** leaves in autumn, snow in winter, lights on the trucks at Christmas and fireworks
  at New Year. The dog leaves tracks in the snow.
- **Shared events:** all companies work on one goal, for example sand for a flooded region. Everyone who helps gets
  a reward.
- **Big building projects:** for example a bridge that needs 200 loads over several weeks. Everyone can deliver, and
  the finished work stays on the map with the names of the best companies.
- **Disasters,** about one large one per season, always in one region, invented and never a copy of a real one:

  | Season | Disaster | What it does | How companies help |
  |---|---|---|---|
  | Spring | Flood on a river | Bridges and roads near it close, places at the river stop | Sandbags, pumps, drinking water |
  | Summer | Drought | Ships cannot sail, so river ports send everything by truck | Many loads in the river ports, such as Dresden and Vienna |
  | Summer | Forest fire | Smoke, closed motorways, long detours | Water, equipment, belongings of people |
  | Autumn | Hurricane | Trees on roads, light vans must stop | Generators, roof material |
  | Winter | Snow chaos | A region is cut off, trucks stand for hours | Salt, food |

  First comes a warning some real hours before, then roads close step by step, then the region is rebuilt for days or
  weeks. A truck inside can always drive out. Aid loads pay a normal price and count for the title "best neighbour",
  and the whole world sees the progress. Good money comes with the rebuilding, so that nobody gets rich because others
  suffer. If enough companies help, the region recovers faster, and a sign on the map names them. No pictures of hurt
  people. The admin can start, move and stop each one. The drought comes first, together with weather, because no road
  has to close for it.

  **The drought today** *(tune)*: in about 3 of 4 summers, on a day that only the server knows, with a warning one game day
  before. For 8 to 12 game days, the river ports send about twice as many loads: Berlin, Bratislava, Dresden, Linz, Magdeburg,
  Regensburg, Vienna and Wrocław. A drought keeps the cities that it was planned with. The goal is 60 tonnes for
  each active company, all together. When it is reached, the drought ends at once and the recovery is quicker. Aid loads pay
  like those of an ordinary city. The best five helpers are named on the map until the next drought.
- **Small troubles on the road** happen all the time and at a real place that everybody sees on the map: a burning car,
  a lost load, a fallen tree, animals on the motorway, a burst water pipe, a broken bridge joint, night roadworks, a
  demonstration, a film team, a very slow special transport. They last 1 to 6 game hours and cost the trucks that come
  by 10 to 60 game minutes *(tune)*. The plan of a trip shows those that are known already. A driver can wait or take
  another road, and radio warnings tell the others. They belong to the incidents in 4.1.

  **Today** there are 11 kinds, always at a rest area, because the roads know which ones they pass. They come by chance,
  on busy roads more often, and the admin can start and end them. There are 2.5 at a time on
  average, so a truck meets one every 90 hours of driving, or on about 1 of 15 trips. On the real roads, one of them is in the
  way of 4.1% of all trips with 39 cities and of 2.9% with 51. So a larger map needs more of them, or players meet less than
  before. The way around closes everything within 700 m of the trouble. In a test with 200 real cases there always was one,
  usually 7 minutes longer.
- **Road maintenance** is planned and known before, so players can prepare:
  - **Condition of roads:** motorways wear out slowly, faster with many trucks, frost and heat. A bad road wears tyres
    and suspension and is a little slower. The map can show it.
  - **Building sites** are announced some game days ahead and last from a few game days to some game weeks, mostly from
    spring to autumn. Trucks lose 5 to 30 game minutes there *(tune)*, or the road is closed at night or completely
    and needs a detour. The plan of a trip counts it before the player sends the truck.
  - **They need freight:** asphalt, gravel, barriers and machines, with loads that go exactly to the site. If enough
    trucks deliver, it is finished earlier, and afterwards the road is fast and good for a long time.
- **World events:** trade bans, closed borders, wars, strikes, fuel crises and new tolls change prices, freight and
  routes for everyone.

Rules for world events: they are invented, and wars never copy real conflicts. They are announced before they
start, so that nobody loses by being asleep. A truck in a closed country may always drive out, and nobody loses
trucks or drivers. Each event also creates new work, such as aid transports.

### 4.11 Admin panel

The admin can start any event and manage everything in the game.

- **Events:** start, plan, change and stop any incident, shared event or world event, with place, strength and length.
- **Players and companies:** search, new password, lock and unlock, rename, give or take money, move or repair trucks.
- **Economy:** fuel price, tolls, freight pay and the other values marked *(tune)*, without a new release.
- **World:** freight on the market, cities, news for all players, and the start of a new chapter.
- **Server:** version, map, router, waiting and failed timed events.

Rules: only the server decides who is an admin. The name comes from a variable in Coolify, and it counts only for an
account that already exists, so that nobody can take the name first. Every action is written to a log that cannot be
changed. Money corrections are normal ledger transactions with a reason. Actions that delete player data need the
password again. Passwords are never shown.

### 4.12 Surprises and fun

- **Forbidden shortcuts:** a trip can use roads that are closed to trucks. It is shorter, but a truck that gets
  caught pays a fine and stands blocked for 2 to 12 game hours *(tune)*. The planner shows the risk, the fine and
  the blocked time before sending. Repeated cases cost more and lose customers' trust. Careless drivers sometimes do
  it on their own, careful ones refuse. Roads where the truck does not fit, such as low bridges, are never offered.
- **Ride along:** a click on a truck shows it driving in 3D, in the low-poly style of the yard. The owner chose on
  28 December 2026 that it shows the real places in a simple style:
  - The road bends like the real one. Forests, fields, rivers with bridges, and towns stand where they really are. The page
    takes them from the map that it has already. The hills are real, from small files with heights. The houses are not, but
    towns have streets, shops and flats, and there are harbours and industry.
  - The truck has its own look and trailer. Time of day and weather are those of the game, and motorway signs show the next
    city with the real distance.
  - One sees what the truck is doing: driving, a break at the rest area, waiting in trouble, a repair with the service truck
    beside it, or loading.
  - Trucks of other companies that are really near on the same road drive there, too, with their look and name. Nobody waits for
    a truck that has broken down: it stands at the side with its warning lights on, and the others pass. Otherwise one player
    could block the road for all. In a jam or at road works, all stand in a queue, as they do in the game.
  - The game is 4 times as fast as real time. The truck drives at a normal speed on the screen, and the landscape and the signs
    pass a bit faster than they really would.
  - One looks from beside or from behind, and sees the driver behind the wheel. The view from the driver's seat comes later,
    because each cab needs an inside.
  - It is only for looking. Nobody earns more with it, and it shows nothing that the map does not show.
  - First a small version for the owner to look at: one truck, one real road, day and night.
- **A small story:** the player's grandfather leaves an old truck, an old van and a box of letters. Letters tell about
  an old friend, a lost truck in a barn or a customer who still owes a favour. The story teaches the game instead of a
  tutorial, and starts with the training trip. Grandfather is warm and a bit funny, loved his trucks and laughs about
  his mistakes. His letters are short and in simple English. Together they lead to one small secret, which the plan does
  not tell. The style and the first letter are in [STORY.md](STORY.md).
- **The ghost truck:** sometimes, only at night in the game, a white truck without a company name is on the map and gone
  in the morning. Nobody explains it. Something happens when an own truck rests at the same place. It belongs to
  grandfather's secret, and the server must not tell the browser anything about it before the player sees it.
- **Postcards:** the first time a truck reaches a city, its driver sends a postcard with the own truck in front of a
  famous building, and a few words, see [STORY.md](STORY.md). The Notebook keeps
  the collection.
- **Own road map:** every road that the company's trucks have driven lights up, with a percentage per region.
- **Driver calls:** a driver asks for a decision with a risk, such as skipping a break for extra money.
- **Special jobs:** rare, difficult and well paid, such as a band's stage, a wind turbine blade with an escort, or
  the Christmas tree for Prague.
- **Barn finds:** a driver discovers an old truck that can be bought cheaply and restored part by part.
- **Weekly challenge:** the same task for everyone, won by planning and not by fast clicking.
- **Truck show:** players vote for the best-looking truck of the week.
- **Haulier of the month:** the company that brings most to a city gets its name on the city's sign on the map.
- **A dog** lives in the yard from the first day. He belongs to the story, see [STORY.md](STORY.md).
- **Drivers in 3D:** low-poly people in company colours walk around the yard, drink coffee and wash their trucks.
- **Rest-stop meetings:** players whose trucks rest at the same place can wave or send ready-made messages. No free
  text, so nothing has to be moderated.
- **Stolen truck hunt:** the player follows the last positions of a stolen truck and decides where to send the police.
- **Game newspaper:** weekly news about what really happened, such as the biggest company, the worst breakdown and
  new world events. It never tells what only the owner may know, such as rewards.
- **Photo mode:** take a picture of a truck or depot in 3D and share it.
- **Sounds and radio:** engines, rain, the yard at night and quiet music. Off by default.

### 4.13 Apps

**One big panel at a time.** A bar switches between the panels, and one panel fills the screen (decided after the owner
tried movable windows in v0.4.0, which go away). Each panel holds everything for one job, with a list on the left and
the details on the right. On a phone the details open over the list. Panels that do not work yet are not shown.

| Panel | Contents |
|---|---|
| Home | The own yard in 3D, with a few cards: trucks and what happened lately |
| Freight | Loads, and the trip plan with a small map of the road |
| Board | A timeline with one row per vehicle, loads that are dragged onto it, and the dispatcher |
| Trucks | All trucks, their trip and next loads |
| Map | The big map with trucks and cities. It is not visible anywhere else |
| Trips, Bank | Finished trips with reports, balance and statement |
| Notebook | What the own trucks have seen in each city |

**The yard on Home** has the light of the game clock. It shows the trucks that stand in the home city, and empty places
for those on the road. Every company starts with a small rented yard without buildings. Weak devices and browsers
without 3D get a still picture.

- **Mail:** customers, the bank, the police and drivers write, and the player answers with a click, such as "Accept",
  "Ask for more money" or "Say sorry". Driver calls, regular customers and events all use it.
- **Calendar:** deliveries, services, inspections, driver holidays and driving bans in one place. A service can be
  dragged to a day when the truck is free.
- **Used truck ads:** small ads with photos and a seller who does not always tell the truth. Players haggle about
  the price.
- **Own Home panel:** colours and small widgets, such as fuel price, weather or the next delivery.
- **Record book:** longest trip with a load, biggest profit in a game day and most tonnes in a week, which is a season,
  for the company and the world. It is in the Trips panel and is worked out from the finished trips.

## 5. Main screens

1. **Home:** the own yard in 3D, with a few cards (4.13).
2. **Map:** trucks, depots, loads, lane heatmap, alerts.
3. **Dispatch board:** timeline with one row per vehicle, loads dragged onto it. On a phone: tap a load, then a vehicle.
4. **Load market:** filterable table, tenders, contracts.
5. **Fleet**, **People**, **Buildings:** list plus detail page.
6. **Finance:** cash forecast, profit and loss, cost per km, profitability by truck, lane and customer.
7. **Inbox:** decisions waiting for the player, ordered by urgency.

Mobile matters for a check-in game: map, inbox, assigning a load and the dispatch board must work on a phone.

## 6. Architecture

### 6.1 The key idea: events, not ticks

The server never moves trucks. At dispatch it computes the trip as timed segments (drive, break, rest, load,
refuel). Each segment has a start, an end and a stretch of route geometry.

- The browser interpolates truck positions from the segment, so there is no position streaming.
- The server only wakes when something happens: segment end, incident, invoice due, construction done.
- A truck costs a handful of events per trip, so large fleets stay cheap.
- After downtime, the server processes overdue events in order and the world catches up.
- Future incidents are never sent to the client, otherwise players could read them in advance.

### 6.2 Stack

| Part | Choice | Why |
|---|---|---|
| Game server | Go: HTTP API, WebSocket, event worker | One binary, cheap concurrency, one process at first |
| Web | TypeScript, React, Vite, MapLibre GL | UI-heavy game, open-source WebGL map |
| Trip previews | Server quote endpoint | Game rules exist once, in Go. The browser only displays and interpolates |
| API types | TypeScript types generated from Go | Client and server cannot drift apart |
| Database | PostgreSQL with PostGIS | Transactions for money, spatial queries |
| Event queue | Postgres table, `FOR UPDATE SKIP LOCKED` | Events commit in the same transaction as game state |
| Routing | Self-hosted Valhalla | Truck profile with weight, height, axle load, hazmat and toll preference |
| Map tiles | Protomaps PMTiles | One static file, no tile server |
| Tests | `go test`, Vitest for the client, plus a simulation harness | See 6.4 |

    server/                    Go module
      cmd/game                 entry point: API, WebSocket, event worker
      internal/sim             pure game rules: no I/O, no clock, seeded randomness
      internal/game            commands, timed events and views, in database transactions
      internal/api             HTTP and WebSocket
      internal/store           database connection and migrations
      internal/routing         Valhalla client and route cache
    web/                       game client
    tools/mapdata              prepares road and background map data
    tools/world-builder        builds cities, industries and plots from open data
    data/regions               generated region packs
    compose.yaml               the full setup: game, database, routing, map data

### 6.3 Rules that must hold from the start

- Clients send commands, and the server validates everything.
- Money is stored as integer cents in a double-entry ledger. Balances are derived, never edited.
- A company can later have several players. Rights and actions therefore belong to an account, and trucks, money and
  freight to a company. Today `account.company_id` is unique, which a later migration has to change.
- The world is saved before every start of a new version and once a day, by the service `backup` in the Compose files.
- Every command carries an idempotency key, so a double click cannot buy two trucks.
- Events are safe to process twice.
- Routes are cached by origin, destination, vehicle class and preference. Valhalla is never called while
  rendering the map.
- OpenStreetMap-derived data lives in separate tables from game data (see licensing below).

### 6.4 Balance harness

Because `internal/sim` is pure, bot companies can play months of game time in a fast offline run. Every
economy change gets checked for bankruptcy rate, growth curve, best cargo, and dominant strategies.

### 6.5 Core tables

`company`, `ledger_entry`, `city`, `industry`, `plot`, `building`, `truck`, `trailer`, `driver`, `employee`,
`load`, `tender`, `bid`, `contract`, `trip`, `trip_stop`, `trip_segment`, `route_cache`, `incident`,
`invoice`, `loan`, `game_event`, `notification`

## 7. Milestones

Each one ends with something playable or visible. This is the short view. [MILESTONES.md](MILESTONES.md) has every idea of this plan in
detailed steps with boxes to tick, in the order in which they are built, and new ideas that nobody has decided yet.

| # | Name | Contents | Done when |
|---|---|---|---|
| 0 | Technical proof | Repo, map, Valhalla, segments, event worker | A truck drives Prague to Hamburg on real roads with legal breaks, and survives a server restart |
| 1 | Core loop | Accounts, company, ledger, about 60 cities, spot loads, city characters, notebook, a van from the start, places to load and unload, training trip, story, buy or lease a truck with a first 3D view and company colours, hire driver, dispatch, get paid, trip report, installable app, notifications, summary, first goals, one panel at a time, record book, the week as a film, a yard that lives through the year, admin panel for players, money and freight | A stranger can play for a week without help |
| 2 | Real dispatching | Timeline board with a simple dispatcher, 12-tonne trucks, trailers, cargo classes, loads that are too heavy and weight checks, multi-stop, route options, incidents, small troubles on the road and building sites that the admin can also start, service trucks, simple wear and service, real rest areas and fuel stations from the map, some of them out of order for a while, fuel stops, full driver hours, driving bans, loading times, sensitive cargo, driver messages and calls, radio warnings, convoys, forbidden shortcuts, own road map, special jobs, postcards, ride along, the ghost truck, mail, calendar, widgets on Home, time of the year, first chapter with titles, shared goal and company milestones, achievements | Planning well clearly beats accepting the first offer |
| 3 | Fleet and people | Wear and maintenance part by part, service book, maintenance rules, used truck ads with haggling, truck memories, help for other companies, weather on the map, driver skills, morale and life, parking for the night, rest-stop meetings, stolen truck hunt, barn finds, truck show, photo mode, weekly challenge, several players in one company, dispatchers with skill, mistakes and character | 20 trucks take no more time than 5 did |
| 4 | Buildings | Plots, depots, workshops, warehouses, groupage, upgrades, the dog, drivers in 3D, sounds and radio | Depot location changes strategy |
| 5 | Deep economy | Industry supply chains, tenders, contracts, regular customers, green transport, haulier of the month, insurance, credit, tax, NPC carriers and rivals with character, newspaper, disasters, shared events, big building projects, trade bans, strikes, fuel crises | Harness shows several viable strategies |
| 6 | Public beta | The map grows country by country, ferries, closed borders and wars, rankings, alliances, onboarding, moderation, monitoring | Stable with real players |
| 7 | Europe | More of Europe in small steps, ferries, sea ports, container legs | A container travels door to door across a sea |

Milestone 2 is large, so it is released in several small versions.

The balance harness starts in milestone 1 and grows with each system.

## 8. Risks

| Risk | Response |
|---|---|
| Scope: four deep systems plus multiplayer | Basic version of the loop first, one system deepened per milestone |
| Empty world at launch | NPC carriers and freight that does not depend on player count |
| Early players become unbeatable, because nothing is wiped | Titles count only the current chapter, rising overhead for big companies, saturated routes pay less, a protected start for new players, new regions as fresh starts |
| Tedium at scale | Automation is a core feature (milestones 2 and 3), not an extra |
| Routing data size and build memory for Europe | Start with a few countries. Measure before renting a server |
| Bots and multi-accounts | No click races, transfer limits, server-side rate limits |
| Map data licensing | See below |

**Licensing.** OpenStreetMap data uses the ODbL. The game must visibly credit OpenStreetMap, and databases
derived from it can carry share-alike obligations when used publicly. The guidance found does not settle how
this applies to stored routes in a game. Keeping derived map data separate limits the exposure. As a hobby
project the credit is still required. Get the rest checked if the game ever becomes commercial.

## 9. Open questions

None at the moment.

## 10. Where things stand

Last change: 29 December 2026. Update this section whenever something is finished, so that another session can
take over.

**Released:** v0.8.0 (accounts and companies with recovery codes, money and freight, booking the next load, trip reports,
one big panel at a time with the own yard in 3D, secret city characters, hidden markets and the notebook, places to load
and unload, the van, the training trip, four letters, the admin panel, the installable app with notifications and the
summary after an absence, seasons with weather and freight of their own, the drought, buying and leasing vehicles, drivers
with job interviews, decoration in 3D, first goals, the season as a film, the record book, 24 cities, map
`central-europe-2`).

**In v0.9.0 also:** the board with two next loads, loads from other cities, and a simple dispatcher.

**In v0.10.0 also:** real places to stop with detours, trouble on the road, breakdowns, and messages of drivers.

**In v0.11.0 also:** western Poland, Liberec and Frankfurt (Oder), 31 cities in all, and the map `central-europe-3`. An
existing world learns the roads to new cities by itself, and then asks again for old roads that can be shorter through
the new part. A better road is a new row, and only new offers, trips and bookings use it.

**In v0.12.0 also:** trailers with new cargo, loads that are too heavy, weight checks, ride along with a truck in 3D, and the
cities Erfurt, Jena, Gera, Bratislava, Žilina, Košice, Banská Bystrica and Poprad. That makes 39 cities, with the map
`central-europe-4`. The texts for the news are in `docs/STORY.md`.

**In v0.13.0 also:** "Fuel and radio".

- A tank for every vehicle, fuel prices by country, station and day, and a choice where to fill up, see 4.1. The migration is
  018. Every vehicle starts with a full tank. Trips and next loads from before cost what they were planned with.
- Stops that are closed for a while (4.1), and drivers who warn others of weight checks on the radio (4.7). The migration is
  019. A trip from before hears of closed stops like a new one.
- The list of stops knows the country of each one. `server/cmd/stops` reads the borders from the raw map files, so a new map
  needs no other file for that.
- The server tests take about a third of the processor time. Tests hand their database on to the next one, most of them have a
  small map with 12 cities, and GitHub runs them in five parts side by side. A test about the map, the characters or all
  cities takes the whole one, see `newWholeWorld`.

A test brings a world of 0.10.0, one of 0.11.0 and one of 0.12.0 to all of this in one step. Everything that was going on there
ends to the cent.

**In v0.14.0 also:** "Your own yard", with Bavaria and Austria.

- Land, buildings, building sites, decoration, visits and real places for all yards (4.4). The migration is 021. Every company from
  before gets its small yard at home, at a free place near the middle of the city.
- Own service trucks, help for other companies, and calls of strangers (4.4). The migration is 022.
- Trouble can stand between two stops (021). Trouble from before stays where it is.
- Bavaria and Austria with 12 cities, 51 in all, and the map `central-europe-5`. With an old map, the new version waits with
  the new cities until the new map is there.
- "Ride along" shows all roads around the truck, see `web/src/ride/net.ts`.
- A driver waits 20 and not 30 real minutes for an answer. Open questions keep their time.
- If an old server is still running, the migrations end what it holds up, see `endDeadlocks` in `store.go`.

A world of 0.13.0 was opened with both versions. Everything that 8 players see was the same, apart from the new cities and the new list
of stops. Five game days with the same clock, luck and commands gave the same 42,854,885 values.

**In v0.15.0 also:** "A truck with a life".

- Number plates (023), diary, flags and badges (024), fetching a trailer (025), stopping a trip (026), wear and repairs (027), used trucks (028),
  barn finds (029) and the museum (030).
- **Stopping a trip:** the truck turns to the nearest rest stop on its way and waits there. Without a load that is free, a load that is not on
  board yet costs 50 EUR, and one on board can go on later or be given up for 20% of its pay in the nearest city. An empty truck that stops with less than
  90 game minutes of driving sees the loads of its goals 90 game minutes later for 4 real days. Without that, turning around before
  each load to look at other markets brought up to 8% more.
- What needs new luck has a source of its own, so an old world goes on with the same luck as before.

**In v0.16.0:** "Beautiful places" (migration 031).

- Eight places that only vans reach (`server/internal/places/sights.go`, texts in STORY.md). Each belongs to a city, as the towns do, and the usual market never
  sends anything there. A special load for it comes 1 to 2 real days after the last one and pays about 23 EUR an hour with the way back, a usual van load 22.
- The first delivery of a company there brings a postcard, which keeps the van and the driver as they were. Großglockner is closed in winter.

**In v0.17.0:** the own road map (migration 032), three more special places, and empty trips to all of them.

- All roads of the game lie on a grid of about 1 km. The server stores which squares a finished trip has reached for the first time, also for old trips. The
  percentage is the share of all squares, for each country and in all, so driving a road twice counts once.
- A van can drive to a special place without a load, only from the city beside it. That brings no postcard.

**In v0.18.0:** Colleague, the dog, rides along (migration 033). The company remembers the vehicle, and he jumps out when that arrives in the home city.
It changes no money, time or luck. "Ride along" has a small map of its own.

**Next:** milestone 2. Milestone 1 is built, except the later steps to about 60 cities. Nobody has tried yet whether a
stranger can play for a week without help.

**Milestone 2, in this order:**

1. The timeline board together with a simple dispatcher: done, v0.9.0.
2. Real rest areas, truck parking and fuel stations with detours, together with trouble on the road, breakdowns with a
   choice of service truck, and driver messages: done, v0.10.0.
3. Trailers and new cargo, with loads that are too heavy and weight checks on the road. Among the cargo is coal, which
   Katowice and Ostrava send in the whole year: done, v0.12.0.
4. Fuel prices, choosing where to fill up, stops that are closed for a while, and radio warnings: done, v0.13.0.
5. The player's own yard with buildings and service trucks, together with Bavaria and Austria: done, v0.14.0. The server of the
   owner has about 3 GB of memory and over 100 GB of disk free.

**Milestone 1, in this order:**

1. Accounts and companies: done, v0.2.0.
2. Money and freight: done, v0.3.0.
3. Loads: booking one next load for a truck that is still on the road: done, v0.4.0.
4. City characters, hidden markets and the notebook (4.5): done, v0.5.0.
5. Places to load and unload in every city (4.1), and the van with short trips between them and around the city (4.2).
   With the van also the training trip, the recovery code (4.9) and the start of the story (4.12): done, v0.6.0.
6. Admin panel, first part: players, money, freight, prices, news and server state: done, v0.6.0. Each later feature adds
   its own controls.
7. Trucks and drivers, with job interviews and own decoration: trucks can be bought or leased, so that a second truck is
   possible within about two days. Drivers are hired separately and the player chooses who drives which truck. A driver
   has a name, a wage and a home city. Done, v0.7.0. Skills and morale come in milestone 3.
8. Installable app, phone notifications and the summary after an absence: done, v0.6.0. First goals for new players:
   done, v0.7.0. The week as a film: done, v0.8.0.
9. About 60 cities, and automated test companies that check the balance: 24 cities and the test companies are done, v0.8.0.
   With Thuringia and Slovakia there are 39 cities, see above. A city gets all useful roads to its 8 nearest cities, and
   to the others one road for each cargo. For 39 cities, that is about 8,900 roads.
10. The record book (4.13): done, v0.8.0.

**How to release:** the owner allows pre-releases without asking, but not anything that deletes player data. The
world is never wiped.

1. Wait for CI. After changes to the map tools or routes, also run the workflow "Map data" on the branch, and wait
   until its images are published.
2. Merge by fast-forward, `git push origin BRANCH:main`, so that main gets exactly the tested commits.
3. Publish a pre-release with a tag like `v0.5.0`. GitHub builds the image, checks it with the Coolify setup and moves
   the image tag `stable` to it. Servers get it with their next deployment, the owner only presses Deploy.
4. Tell the owner what is new. Only a changed Compose file has to be pasted again, so change it rarely.

The owner wants few, large updates and little talk about version numbers.

A released migration never changes. Up to 022 they are released, so a new rule gets a new file.

**Known gaps:**

- Weekly driving limits are missing (planned for milestone 2).
- Nobody has tried yet to drag loads on a real phone. In Chrome at phone size, tapping works.
- The dispatcher uses only roads that the server knows already, so in a very young world they find little.
- A booked load cannot move to another truck. The player cancels it, which costs the fee, and books it again.
- A vehicle can take only one other road for each part of a trip, so a second trouble there cannot be avoided.
- Nothing happens to trips that began before v0.10.0.
- A driver fills up at most once on a trip. Only a very long empty drive to a load and all the way back needs more than one
  tank. The driver then buys the rest on the way for 135% of the usual price, and the plan says so.
- A next load that begins after midnight of the game is planned with the fuel prices of today, because nobody may learn those
  of tomorrow. So it can cost a little more or less in the end.
- A rested driver who is in the same city takes over after 2 game hours, which is quicker than a daily rest of 11 hours.
  Only one spare driver is possible, so this helps one vehicle at a time.
- Nobody has measured yet whether the goal of a drought is right for real players. With 51 cities, a test company that
  does not care brings about 36 t in ten game days, and one that only helps about 133 t. The goal is 60 t, and the test wants
  120 t for somebody who helps. The farther the map reaches from the rivers, the less a company can help: without Linz, Regensburg
  and Vienna as river ports, it would be 96 t.
- The road network ends at the borders of Hesse, Baden-Württemberg, Switzerland, Italy, Slovenia, Hungary, Ukraine, Belarus,
  Lithuania and Russia, so a few roads go around them. The check of the roads on GitHub drives from and to Prague, Wrocław,
  Erfurt, Košice, Innsbruck and Warsaw.
- A 40 t truck needs 370 to 400 km between Kraków and Košice, and a car 260. The short roads through the Tatras are not for heavy
  trucks, so they take the motorway to Rzeszów and the pass of Barwinek. That is so in reality, too.
- A 40 t truck needs 380 to 410 km between Passau and Prague, and not 234, because two bridges of the Czech road 4 near Vimperk
  carry only 20 and 22 t. That is so in reality, too, and the pay follows the longer road.
- Cities in the middle of the map make trips shorter, and loading always takes the same time, so a truck earns a little
  less. Far cities do the opposite. With 24, 31 and 34 cities, saving for the largest truck takes 59.8, 60.5 and 60.9
  real days in 48 worlds, and with 39 cities 60.3 in 12 worlds. The test allows 65, which is about two months.
- The background map is a rectangle, so the server also stores countries without roads.
- The road takes 7.5% of the income of a player who thinks, and the test allows 8%. More trouble needs another look at that.
- If somebody warned of a check in more than about 7 of 10 cases, always being too heavy would be the best plan for a player who
  only takes the best pay. In the simulation, that happens in 34% of all cases with 150 companies.
- A trip can hear of a closed stop only if its plan leads there. A player who watches the map can know more than the driver.
- If the empty drive to a load and the drive with it pass the same trouble, the trip notes it only once.
- If an admin sets the fuel price of a country above about 116%, a station at a motorway there can cost more than the 135%
  that a driver pays for fuel in an emergency.
- Whether a booked load begins with a service in the own workshop cannot be changed later. The player cancels it and books it again.
- The roads of service trucks to breakdowns stay in the database for ever, like those of detours.
- Nobody can send an own truck for the rest of a load that is too heavy, and the police looks only at the weight.
- Somebody who reads the raw data can find a weight check where a truck of another company has to wait for help: it seems to
  take a break, but one of 310 or 55 minutes, and real breaks take 45. If a truck that has been weighed, or goes around a check,
  has a breakdown before its next stop, it jumps back a little on the map of others. If something else changes its plan before
  that, such as a closed stop, they can also see too early that its next stop takes longer. And whoever hears a warning can
  look at the map and guess who was there.
- Two versions of the server must not work on one database at the same time for longer than some seconds. An old one beside a new
  one would forget what a trip has burned. The Compose files start only one game server, so the old one stops first.
- The table `game_event` is never emptied. With 39 cities it gets about 3,700 rows a day. Finished ones could go after a
  month.
- The player ("You") has a random face and cannot choose another one.
- An offer that another company took can stay in the browser's list for up to a minute.
- A player learns only when sending that an empty trip is too expensive.
- Live data still sends the destination, route and arrival of rivals' trucks. The page hides them, but they reach the
  browser, because it needs them to move the trucks.
- The numbers on the bar are forgotten on reload.
- Companies from before v0.5.0 start with an empty notebook, also for cities that they know.
- A small yard has four places for trucks, two for vans and four for trailers that stand there alone. More at home are
  only counted on a sign. A trailer does not drive: it appears in its place, or goes, when a truck leaves or takes it.
- Notifications were tried with a stand-in for the push services and in Chrome, but not yet on real phones.
- The bank says "In and around Prague" for trips inside a city, because its transactions have no places.
- Companies from before v0.6.0 with a finished trip get the first letter, but no training trip.
- On phones, a message at the bottom can cover the send button for some seconds.
- Extended driving days are renewed only when a week changes while the truck stands still. A truck that always has a
  next load may miss that, so its driver rests more than needed.
- A driver who has already waited for part of a daily rest still has to do the full 11 hours.
- When a new map is published, stored roads are asked for again only if the map has a new part that can make them
  shorter, see `growths` in `renew.go`. New bypasses and other changes on the old map do not reach existing worlds.
- Map fonts and icons load from protomaps.github.io.
- The repository has no licence. The owner wants it that way for now.
