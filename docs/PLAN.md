# Truck Dispatch: game plan

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
worldwide group. Real map, real roads, and trips that take real hours.

Numbers marked *(tune)* are starting values for balancing, not final design.

## 1. Decisions

| Topic | Decision | Status |
|---|---|---|
| Players | One persistent shared world, server-authoritative | Decided |
| Map | Real world, trucks follow real roads | Decided |
| Time | Real-time idle: no pause, trips take real hours | Decided |
| Depth | Dispatch, fleet and drivers, buildings, economy: all deep | Decided |
| Clock speed | 4 game hours per real hour | Decided |
| First region | Central Europe, then all Europe, then other continents | Decided |
| Project type | Hobby, non-commercial | Decided |
| Backend | Game server in Go, PostgreSQL database | Decided |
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

1. **Every check-in has a decision worth making.** Three to five visits a day, 5 to 15 minutes each.
2. **Detail you can delegate.** You plan the first truck by hand. At 10 trucks you hire dispatchers, at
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
| Global group | 250+ | Subsidiaries per continent, ports, acquisitions |

## 4. Systems

### 4.1 Dispatch and logistics

- **Load:** cargo type, weight, pallets/volume, pickup window, delivery window, late penalty, required
  trailer, required driver licence, minimum reputation, payment terms.
- **Cargo classes:** general, refrigerated, bulk, liquid, hazardous (ADR), containers, vehicles,
  construction, oversized, high value.
- **Trip:** an ordered list of stops. Supports full loads, multi-drop, groupage and return loads.
- **Planner:** compares fastest, cheapest and toll-avoiding routes, and shows ETA, driver-hours
  feasibility, fuel stops, tolls and expected profit before you commit.
- **Driver hours:** a rules engine with one rule pack per region (EU first).
- **Empty running:** tracked per truck, with return-load suggestions from the dispatcher.
- **Incidents:** congestion, weather, breakdown, puncture, accident, inspection, border delay, theft,
  rejected cargo. Some resolve themselves, others offer a choice (own workshop, roadside repair, swap truck).
- **Automation:** dispatchers follow rules you set (minimum EUR/km, maximum empty km, regions, cargo,
  home every N days). Their skill determines plan quality and how many trucks each can handle.

### 4.2 Fleet

- **Tractors:** power, consumption, tank/battery range, emission class (affects tolls), cab comfort,
  reliability, purchase price, residual value. Diesel first, then LNG and electric with charging limits.
- **Trailers:** curtainsider, box, reefer, tipper, tanker, container chassis, flatbed, low-loader, car carrier.
- **Condition per component:** engine, gearbox, brakes, tyres, body. Wear depends on distance, load,
  terrain and driver skill.
- **Maintenance:** service plans, own workshop vs. third party, periodic inspections, parts stock.
- **Acquisition:** new (delivery lead time), used (hidden condition unless inspected), lease, rent.
  A player-to-player used market comes later.

### 4.3 Drivers and staff

- **Drivers:** experience, eco-driving, punctuality, care, licences (ADR, oversized), languages, home city.
- **State:** hours used, fatigue, morale, health. Morale depends on pay, time at home, truck quality and
  unrealistic schedules. Unhappy drivers resign or get poached.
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

### 4.5 Economy and finance

- **Freight generation:** cities have industries that produce and consume goods. Loads come from real
  imbalances between them, so prices follow supply and demand per lane instead of being random.
- **Ways to get work:**
  1. *Spot market:* offers stay open for hours. What you see depends on depots and reputation.
  2. *Tenders:* sealed bids over 12-24 real hours, scored on price and reputation.
  3. *Contracts:* recurring volume with service targets, bonuses and penalties.
  4. *Subcontracting:* pass loads to other players (later).
- **NPC carriers** haul whatever players do not, so the economy works with 5 players or 5,000.
- **Costs:** fuel by country, tolls, wages, maintenance, insurance, property, interest, tax, fines.
- **Cash flow:** customers pay in 14-60 game days. Factoring, overdrafts, loans, leasing and a credit rating
  make growth a financing problem as well as a logistics one.
- **Limits on runaway growth:** falling rates on saturated lanes, rising admin overhead, local driver shortages.
- **Bankruptcy:** restructuring first, then a restart that keeps some reputation. No permanent dead end.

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

### 4.6 Going worldwide

- The whole world is visible from day one. Regions open one at a time.
- Each region is a content pack: cities, industries, plots, driver rules, weight limits, fuel, tolls, trucks.
- Trucks do not cross oceans. Intercontinental work goes through ports: one company hauls the container to
  the port, a ship leg runs on a schedule, and a branch or partner delivers it on the other side.

### 4.7 Multiplayer

- Company profiles, rankings (profit, punctuality, tonnage by region), and market share per city.
- Alliances with shared depots, group tenders and chat (later).
- Protection: no direct sabotage, a sheltered new-player freight pool, and limits on transfers between
  companies to deter multi-accounting.

## 5. Main screens

1. **Map (home):** trucks, depots, loads, lane heatmap, alerts. Panels open over it.
2. **Dispatch board:** timeline with one row per truck, loads dragged onto it.
3. **Load market:** filterable table, tenders, contracts.
4. **Fleet**, **People**, **Buildings:** list plus detail page.
5. **Finance:** cash forecast, profit and loss, cost per km, profitability by truck, lane and customer.
6. **Inbox:** decisions waiting for the player, ordered by urgency.

Mobile matters for a check-in game: map, inbox and assigning a load must work on a phone. The full dispatch
board can be desktop-first.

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

Each one ends with something playable or visible.

| # | Name | Contents | Done when |
|---|---|---|---|
| 0 | Technical proof | Repo, map, Valhalla, segments, event worker | A truck drives Prague to Hamburg on real roads with legal breaks, and survives a server restart |
| 1 | Core loop | Accounts, company, ledger, about 60 cities, spot loads, buy truck, hire driver, dispatch, get paid | A stranger can play for a week without help |
| 2 | Real dispatching | Timeline board, trailers, cargo classes, multi-stop, route options, incidents, inbox | Planning well clearly beats accepting the first offer |
| 3 | Fleet and people | Component wear, maintenance, used market, driver skills and morale, dispatcher automation | 20 trucks take no more time than 5 did |
| 4 | Buildings | Plots, depots, workshops, warehouses, groupage, upgrades | Depot location changes strategy |
| 5 | Deep economy | Industry supply chains, tenders, contracts, credit, tax, NPC carriers | Harness shows several viable strategies |
| 6 | Public beta | All Europe, rankings, alliances, onboarding, moderation, monitoring | Stable with real players |
| 7 | World | Ports, container legs, North America, then further regions | A container travels door to door across an ocean |

The balance harness starts in milestone 1 and grows with each system.

## 8. Risks

| Risk | Response |
|---|---|
| Scope: four deep systems plus multiplayer | Basic version of the loop first, one system deepened per milestone |
| Empty world at launch | NPC carriers and freight that does not depend on player count |
| Early players become unbeatable | Saturation, overhead, regional openings as fresh starts, optional seasons |
| Tedium at scale | Automation is a core feature (milestone 3), not an extra |
| Routing data size and build memory for Europe | Start with a few countries. Measure before renting a server |
| Bots and multi-accounts | No click races, transfer limits, server-side rate limits |
| Map data licensing | See below |

**Licensing.** OpenStreetMap data uses the ODbL. The game must visibly credit OpenStreetMap, and databases
derived from it can carry share-alike obligations when used publicly. The guidance found does not settle how
this applies to stored routes in a game. Keeping derived map data separate limits the exposure. As a hobby
project the credit is still required. Get the rest checked if the game ever becomes commercial.

## 9. Open questions

1. One eternal world, or seasons that restart?
2. Interface language: English only, or several from the start?
