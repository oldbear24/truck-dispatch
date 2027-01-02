import type { Land } from './landApi';
import type { LineKind } from './lineId';
import type { SeaLine, SeaQuote, Storm } from './seaApi';
import { request, type TrailerKind } from '../api';
import type { CrewQuote, SeatOf, SeatOnTrip } from './crewApi';
import type { CarrierLook } from '../garage';
import type { LngLat } from '../map/style';
import type { LinePart } from './way';

// Own trains, later planes and boats. The forms are in the contract `first-lines-contract.md`. Money in cents, times in Unix milliseconds, metres from the first stop.

/** A line on which nothing goes yet, because one of its stops is in a country that is still closed. */
export interface ClosedLine { id: string; kind: LineKind; stops: [LineStop, LineStop]; /** The country, such as 'finland'. */ opensWith: string }
export interface Lines { lines: Line[]; closedLines?: ClosedLine[] }
/** The kinds that the dealer has. A newer server may know more, see `wagonOf`. */
export type WagonKind = 'closed' | 'open' | 'container' | 'cooled';
/** Everything about one kind of wagon for the company. */
export interface OwnWagons {
  kind: WagonKind;
  price: number;
  /** With each trip with a load on it. */
  saves: number;
  /** So many trips until it has paid for itself. */
  paysAfter: number;
  /** The same in real time, if it goes along every time. Missing on an older server, like `useful`. */
  paysMs?: number;
  /** So many of this kind could go along at once with all trains of the company. 0 without a train. */
  useful?: number;
  /** How many more the company can buy. */
  most: number;
  /** Own ones that stand free at each stop, and those that are on a trip or planned for one. */
  here: Record<string, number>;
  away: number;
  /** What the dealer pays for the next one, 0 without any. */
  worth: number;
}
/** One kind on a trip. What the own ones save is in the cost of the trip already. */
export interface WagonsOnTrip { kind: WagonKind; own: number; rented: number; saves: number }
export interface Line {
  /** Such as "rail" or "rail-2". What goes there is in `kind`. */
  id: string;
  /** How long trips from a stop take, with a little reserve: `firstMs` until the loads in its store are unloaded at the other end, and `againMs` from then until the next ones from the same stop are there, too. Missing on an older server. */
  trips?: Record<string, { firstMs: number; againMs: number; /** For a boat that rests at anchor in the nights. */ againAtAnchorMs?: number }>;
  /** Only for planes, and only what is known already: now, or later. Missing on an older server. */
  closedRunways?: ClosedRunway[];
  /** Own land beside its stops. Missing on an older server. */
  lands?: Land[];
  /** All kinds of wagons. Null for planes and boats, and missing on an older server. */
  wagons?: OwnWagons[] | null;
  kind: LineKind;
  stops: [LineStop, LineStop];
  meters: number;
  /** Between the rails, if it is not as usual. The trains can never leave such a line then. */
  gaugeMm?: number | null;
  points: LngLat[];
  models: CarrierModel[];
  departures: number[];
  closesMs: number;
  carriers: Carrier[];
  offers: LineOrder[];
  orders: LineOrder[];
  /** Whether hired trucks left at once when the company has taken its last orders. Missing on an older server, which takes only one order at a time. */
  hiresAtStart?: boolean;
  /** The other airport, where a plane lands when it cannot land at its goal. Missing or null for the others. */
  alternate?: LineStop | null;
  /** What a look costs. Missing on an older server, and then nobody can change it. */
  looks?: { usual: LineLook; /** For new colours and a new pattern together. */ paint: number; /** An own registration, or null where there is none. */ sign: { price: number; letters: number; of: 'letters' | 'digits' } | null; extras: { id: string; price: number }[] };
  /** Work on the line, for today and the two days after it. */
  works?: { startsAt: number; where: string; meters: number; lasts: number }[];
  /** What moves it and what that costs. `hours` is for the 24 hours of a game day, in percent, or null if it is always the same. */
  energy?: LineEnergy;
  /** Only for a river. */
  water?: LineWater | null;
  /** Only for the sea. Missing on an older server. */
  sea?: SeaLine | null;
  /** What does the first and the last kilometres. Missing means trucks. */
  vehicle?: 'truck' | 'van';
}
export interface LineStop { id: string; place: string; city: string; name: string; at: LngLat }
export interface CarrierModel { id: string; name: string; price: number; maxLoads: number; maxTonnes: number; emptyTonnes: number; fastKmh: number; slowKmh: number; /** Only for a plane. `emptyTonnes` above is 0 then. */ air?: { emptyTonnes: number; tankKg: number; kgPerMinute: number } | null; /** Only for a boat: how deep it lies when it is empty, and what each centimetre more carries. */ water?: { emptyCm: number; tonnesPerCm: number } | null; /** Only for a ship: waves of this height are a storm for it. */ sea?: { mostWaves: number } | null }
export interface Carrier { id: number; number: number; model: string; /** Null on the way. */ stop: string | null; /** The way on the ground where a plane stands, see ground.ts: at the beginning of one that leads out, or at the end of one that leads in. */ stand?: string | null; trip: CarrierTrip | null; /** It is being repaired until then. */ busyUntil?: number | null; /** In the own works, and not on the track or on the apron. */ inWorks?: boolean; /** So long before its departure it has to be planned at the stop where it stands. An own crane needs less time than the terminal. Missing means the time of the line. */ closesMs?: number; /** How the trip before has ended. */ last?: LastTrip | null; /** What the player calls it. Null as long as it has only its number. Missing on an older server, like all that follows. */ name?: string | null; /** Its registration, such as "299 204" or "OK-NVT". */ sign?: string; isOwnSign?: boolean; /** The stop where it was bought. */ home?: string; look?: LineLook; /** What is in it belongs to it. Null for a locomotive, and missing on an older server, like all that follows. */ tank?: { amount: number; size: number } | null; /** The condition of each part, from 100 to 0. */ parts?: Record<string, number>; /** From 0 to 100. */ dirt?: number; /** Parts that wait for the player, the worst first, and 'check'. */ due?: string[]; /** Who sits in it. Missing on an older server, like what follows. */ crew?: SeatOf[]; /** What selling pays now. Null for a leased one. */ value?: number | null; lease?: CarrierLease | null; /** What is still to pay, if half of it was paid at first. Missing on an older server. */ debt?: CarrierDebt | null }
/** As for a truck. `back` is what of the deposit comes back today. */
/** What is still to pay. Nobody ever takes the carrier away for it. */
export interface CarrierDebt {
  payment: number;
  everyDays: number;
  nextAt: number;
  /** Payments to go, with the late ones. */
  left: number;
  /** How many are late, and what those cost together. They have no fee. */
  missed: number;
  open: number;
  /** What it costs to pay all of it today. */
  sum: number;
  /** What the company gets if it sells it today. */
  back: number;
  /** So much less it is worth than what is still to pay. Above 0, nobody can sell it. */
  short: number;
  /** Two or more are late: it finishes its trip and then stays. */
  waits: boolean;
}
export interface CarrierLease { payment: number; everyDays: number; nextAt: number; deposit: number; missed: number; back: number }
export interface LineLook { main: string; second: string; scheme: Scheme; extras: string[] }
/** `why` is null if it came to its goal. With a storm at the start it never left. */
/** Why a plane cannot land now. The last two are only where an airport has one runway: its snow is cleared, or a broken plane stands on it. */
export type Blocked = 'fog' | 'storm' | 'snow' | 'broken';
export interface LastTrip { from: string; to: string; endsAt: string; why: Blocked | 'engineFire' | 'stormAtStart' | 'lowWaterAtStart' | null; at: number }
export interface CarrierTrip {
  id: number;
  from: string;
  to: string;
  state: 'planned' | 'underway';
  departsAt: number;
  arrivesAt: number;
  /** Ids of the loads, in the order of the wagons. */
  loads: number[];
  tonnes: number;
  cost: number;
  parts: LinePart[];
  emergency: Emergency | null;
  /** Who is on board. */
  crew?: SeatOnTrip[];
  /** Hired trucks bring its loads on as soon as it is there. */
  goOn?: boolean;
  /** Of a ship: on which of its two ways it goes, and what the player has said about a storm. Null or missing for all others. */
  way?: 'usual' | 'sheltered' | null;
  storm?: Storm | null;
  /** As in the quote, and planned before some runway was closed. */
  elsewhere?: string | null;
  /** As in the quote. */
  ownCrane?: { from: boolean; to: boolean };
  /** Which wagons go along. Missing for a trip from before. */
  wagons?: WagonsOnTrip[] | null;
  fuelKg?: number | null;
  /** Where it really ends: after a fire or in bad weather at another stop than `to`. */
  endsAt?: string;
  /** It circles over its goal. `until` is when its fuel for waiting ends, and not when the fog does. */
  hold?: { kind: Blocked | 'shallow'; since: number; until: number } | null;
}
/** The river on one day of the game. Today and tomorrow are certain. */
export interface Water {
  day: number;
  cm: number;
  level: 'low' | 'normal' | 'high';
  /** So much a boat can carry then, without its own weight. */
  mostTonnes: number;
  /** The same for each model. Missing on an older server, which has only one. */
  most?: Record<string, number>;
  sure: 'now' | 'tomorrow' | 'later';
  /** Why it is not as on the day before. */
  because?: 'rain' | 'melt' | 'drought' | 'usual' | null;
  /** Since the day before, in centimetres. */
  change?: number;
  /** Where it has rained or snow has melted on the day before. */
  regions?: string[];
  /** When this day begins, in real time. */
  startsAt?: number;
}
export interface LineWater { /** So much water stays free below a boat. It is in all other numbers already. Missing on an older server. */ keelCm?: number; today: Water; /** The three days after it. */ next: Water[]; shallow: { name: string; meters: number } }
export interface WaterRisk { kind: 'shallow' | 'lowWaterAtStart' | 'engineTrouble'; chance: number; costsAtMost: number; lateAtMost: number }
/** What a plan for a boat has more than one for a train. */
export interface RiverQuote {
  water: { start: Water; needsCm: number; /** What could still be loaded. */ roomTonnes: number; crossesAt: number; crossing: Water; /** With so much, it passes the shallow place whatever the weather does. */ safeTonnes: number } | null;
  risks: WaterRisk[];
}
/** The weather as far as one knows it. */
export interface Outlook { kind: string; day: number; sure: 'now' | 'tomorrow' | 'later' }
/** What can happen on a flight: how likely of 100, how likely it still lands at its goal then, and the most that it costs and how late it can get. */
export interface Risk { kind: Blocked | 'stormAtStart' | 'engineFire' | 'locomotive'; chance: number; lands: number | null; costsAtMost: number; lateAtMost: number }
/** One runway of an airport that nobody uses for some time. All planes take the other one, if there is one. */
export interface ClosedRunway { stop: string; /** In places.json. */ runway: string; /** Such as '12/30'. */ name: string; /** A newer server can know more. */ kind: 'maintenance' | 'broken' | 'snow' | (string & {}); /** Planes normally use this one. */ isUsual: boolean; startsAt: number; endsAt: number }
/** What a flight plan has more than a quote for a train. */
export interface AirQuote {
  fuel: { kg: number; leastKg: number; mostKg: number; wayKg: number; reserveKg: number; waitsMs: number; /** For a real minute of waiting. */ kgPerMinute: number };
  weight: { tonnes: number; most: number };
  weather: { start: Outlook; goal: Outlook };
  risks: Risk[];
}
/** What the way of a trip is like. Everything in it is in the price and the arrival of the trip already. */
export interface WayQuote {
  mode: string;
  /** All choices, each with everything in it. `burns` is what its energy is worth today, and `cost` has only what must be bought. */
  options: { id: string; cost: number; arrivesAt: number; energy: number; burns: number }[];
  /** Where it will stand still, in the order of the trip. */
  stays: {
    kind: string; where: string; meters: number; lasts: number; price: number;
    /** The rest is only there with the traffic of others. */
    startsAt?: number;
    /** Whom it waits for: the same id as in the traffic. Null for works, snow, ice and a bridge. */
    by?: { id: string; kind: string; isPlayer: boolean } | null;
    /** How many are before it in the queue. */
    before?: number;
  }[];
  /** In km/h at the chosen height: more than 0 helps. Only for a plane. */
  wind: number | null;
  /** Only for a boat. */
  slower: 'fog' | 'ice' | null;
}
export interface LineEnergy { unit: 'kWh' | 'kg' | 'l'; /** At a stop, or for a train in a country. */ prices: { where: string; per100: number }[]; hours: number[] | null }
/** What the energy of a trip costs, and what is in the tank before and after it. */
export interface EnergyQuote { /** How much of `buys` comes from the own store, and what 100 of it have cost. The price has it already. Missing without one. */ own?: number; ownPer100?: number; unit: LineEnergy['unit']; needs: number; least: number; most: number; /** At the departure. */ amount: number; buys: number; per100: number; /** A part of the cost of the trip. */ price: number; /** After a quiet trip. */ left: number }
/** What worn parts do: in percent, and tonnes that it may not carry any more. */
export interface Effects { energy: number; slower: number; lessTonnes: number; stop: number }
export interface Emergency {
  /** The part that has failed. */
  part?: string;
  kind: string;
  at: number;
  decideUntil: number;
  meters: number;
  choices: { id: string; price: number; lasts: number; /** Where the plane lands then. */ endsAt?: string; /** And when. Missing on a server that does not say it. */ arrivesAt?: number }[];
  safe: string;
  chosen: string | null;
  goesOnAt: number | null;
}
export interface Hire { price: number; meters: number; lasts: number }
export interface LineOrder {
  id: number;
  /** From the own goods shed, so nobody else sees it. */
  isOwn?: boolean;
  /** That each load needs on a train. Null for planes and boats, and missing on an older server. */
  wagon?: WagonKind | null;
  /** That an own truck needs for the first and the last kilometres. Hired ones always bring the right one. Null for vans. */
  trailer?: TrailerKind | null;
  from: string;
  to: string;
  fromPlace: string;
  toPlace: string;
  cargo: string;
  loads: number;
  /** Of one load. */
  tonnes: number;
  pay: number;
  expiresAt: number;
  dueMs: number;
  dueAt: number | null;
  state: 'open' | 'taken' | 'done' | 'givenBack';
  hire: { first: Hire; last: Hire; /** From the other airport to the customer. */ beside?: Hire; /** The same on an older server, which has only one other airport. */ brno?: Hire };
  giveBackFee: number;
  items: LineLoad[];
  paid: number | null;
  penalty: number | null;
}
export interface LineLoad {
  id: number;
  state: 'atCustomer' | 'toStop' | 'inStore' | 'onCarrier' | 'inFarStore' | 'toCustomer' | 'delivered';
  by: 'own' | 'hired' | null;
  freightId: number | null;
  carrier: number | null;
  /** In the store of the other airport, otherwise null or missing. */
  stop?: string | null;
  /** A hired truck comes by itself as soon as there is enough money for it. */
  waitsFor?: 'money' | null;
  arrivesAt: number | null;
}

type Scheme = CarrierLook['scheme'];

export interface LineLifeTrip { id: number; from: string; to: string; endsAt: string; departsAt: number; arrivedAt: number; meters: number; loads: number; tonnes: number; earned: number; cost: number; emergency: string | null; choice: string | null; delayMs: number }
/** Everything that a train, a plane or a boat has done. */
export interface LineLife {
  since: number;
  /** What a used one had done before. */
  before?: { meters: number; years: number } | null;
  boughtFor: number;
  trips: number;
  meters: number;
  /** In game time. */
  movedMs: number;
  loads: number;
  tonnes: number;
  /** Its share of the orders that are paid, and of those that are not yet. */
  earned: number;
  expected: number;
  /** For trips, emergencies and paint, without what it has cost itself. */
  spent: number;
  first: LineLifeTrip | null;
  heaviest: LineLifeTrip | null;
  /** The last ten, the newest first. */
  latest: LineLifeTrip[];
  bestMonth: { day: number; profit: number; trips: number } | null;
  /** The oldest first. */
  diary: { kind: 'bought' | 'firstTrip' | 'trips' | 'km' | 'firstEmergency' | 'longestDelay'; at: number; n: number; what: string | null }[];
}
export const getLineLife = (carrier: number) => request<LineLife>(`/api/carriers/${carrier}/life`);
export const dressCarrier = (carrier: number, name: string | null, look: LineLook, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/look`, { key, name, look, price });
export const signCarrier = (carrier: number, text: string, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/sign`, { key, text, price });

export type LineQuality = 'original' | 'cheap';
export interface CarrierPart { part: string; percent: number; kmLeft: number; quality: LineQuality; does: 'energy' | 'slower' | 'weight' | 'stop' | 'fire'; /** How long the work takes. */ lasts: number; /** What a new one costs, and how far it goes. */ original: number; cheap: number; cheapKm: number; km: number }
/** How a train, a plane or a boat is, and who looks after it. */
export interface LineCare {
  /** The own works where it stands. The prices and times here are the lower ones already. Missing on an older server. */
  works?: { stop: string; partsPercentOff: number; percentLess: number } | null;
  way: 'rules' | 'self';
  /** The rule: new parts below this condition, for at most so much money at a time. */
  below: number;
  upTo: number;
  parts: CarrierPart[];
  /** What the seller of a used one has not said, until that is repaired once. */
  defect?: { part: string; price: number; words: string } | null;
  effects: Effects;
  /** Of an emergency on the next trip, of 100. */
  chance: number;
  /** `kmLeft` is negative if it is late. */
  check: { every: number; kmLeft: number; price: number; lasts: number };
  wash: { price: number; lasts: number };
  canNow: boolean;
  why: string | null;
  book: { at: number; what: string; was: number | null; quality: LineQuality | null; price: number; by: 'you' | 'rule' | 'emergency' | /** How it was when the company bought it used. */ 'before'; stop: string | null }[];
}
export const getLineCare = (carrier: number) => request<LineCare>(`/api/carriers/${carrier}/care`);
export const setLineCare = (carrier: number, rule: Pick<LineCare, 'way' | 'below' | 'upTo'>, key: string) => request<unknown>(`/api/carriers/${carrier}/care`, { key, ...rule });
export interface LineWork { items: { part: string; quality: LineQuality }[]; check: boolean; wash: boolean }
/** What the work costs together, and when it would be done if it began now. It has an answer also while the work is not possible. */
export interface WorkQuote { price: number; endsAt: number; /** `part` is a part, 'check' or 'wash'. */ lines: { part: string; kind: LineQuality | null; price: number }[] }
export const quoteWork = (carrier: number, work: LineWork) => request<WorkQuote>(`/api/carriers/${carrier}/work/quote`, work);
export const workOnCarrier = (carrier: number, work: LineWork, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/work`, { key, ...work, price });

/** Null where the server has no lines, which is so everywhere but in the test game. */
export async function getLines(): Promise<Lines | null> {
  const res = await fetch('/api/lines');
  return res.status === 404 ? null : request<Lines>('/api/lines');
}

/** What a trip would be like. Asking changes nothing. */
export interface LineQuote {
  /** Those that matter for this flight. Missing on an older server, like `elsewhere`. */
  closedRunways?: ClosedRunway[];
  /** The stop where a plane lands if it cannot land at its goal. Its start, if the other airport is closed. Null for all but planes. */
  elsewhere?: string | null;
  /** Whether it is loaded and unloaded at an own crane. Missing on an older server. */
  ownCrane?: { from: boolean; to: boolean };
  /** Null for planes and boats, and missing on an older server. */
  wagons?: WagonsOnTrip[] | null;
  /** What the trip leaves, below 0 for a loss. `wear` is in it already. With `moreLoads` like these it would lose nothing, and null means that they do not fit, or that it earns something anyway. Null without a load, and missing on an older server. */
  result?: { earns: number; wear: number; moreLoads: number | null; /** What the customers take off for the delay, in `earns` already. Missing on an older server, like `latePays`. */ lateCosts?: number; /** What the loads of the late orders still bring, also in `earns`. */ latePays?: number } | null;
  /** What customers pay more for these loads because an old one brings them. Missing on an older server. */
  bonus?: number;
  /** The next departure with a place among the others, if this one has none. Missing on an older server. */
  nextAt?: number | null;
  /** When it is at its goal, before it is unloaded. */
  comesAt?: number;
  tonnes: number;
  kmh: number;
  cost: number;
  departsAt: number;
  arrivesAt: number;
  /** The orders that would be late. */
  late: number[];
  /** Why it is not possible. The numbers are there anyway. */
  why: string | null;
  /** The cost shared by all loads. Null without a load, and missing on a server that does not send it. */
  perLoad?: number | null;
  energy?: EnergyQuote;
  effects?: Effects;
  crew?: CrewQuote;
  way?: WayQuote;
  /** `price` is paid at the goal and not with the trip. It is there also if it is off. */
  goOn?: { isOn: boolean; loads: number; price: number };
  /** Of a train, a plane and a boat in their own words. Null for a train on an older server. */
  risks?: readonly { kind: string; chance: number; costsAtMost: number; lateAtMost: number }[] | null;
}
export type BoatQuote = LineQuote & RiverQuote;
export type ShipQuote = LineQuote & { sea: SeaQuote | null };
/** A plan for a flight: a quote as for a train, and what a plane has more. */
export type FlightQuote = LineQuote & AirQuote;
/** What the player has chosen for a trip. For a plane, `departsAt` can be null for "as soon as everything is loaded", and `fuelKg` for the least fuel. */
export interface TripWish { loads: readonly number[]; departsAt: number | null; fuelKg?: number | null; /** In the tank at the departure, in the unit of the line. Null for the least. */ fuel?: number | null; /** Only for a plane that stands at the other airport. */ to?: string; /** Only for a boat: at night it lies at anchor, instead of sailing with a second crew. */ atAnchor?: boolean; /** The choice for the way. Without it, the usual one. */ mode?: string; /** Hired trucks bring the loads on from the goal. Without it, as the last time. */ goOn?: boolean; /** What the player has seen. If it gets much later because of others, the server asks again. */ arrivesAt?: number; /** Only for a ship. Missing for the way behind the islands. */ storm?: Storm }
export const quoteTrip = (carrier: number, wish: TripWish) => request<LineQuote>(`/api/carriers/${carrier}/quote`, wish);
export const planTrip = (carrier: number, wish: TripWish, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/trips`, { key, ...wish, price });
export const cancelTrip = (carrier: number, key: string) => request<unknown>(`/api/carriers/${carrier}/trips/cancel`, { key });
export const chooseWay = (carrier: number, choice: string, price: number, key: string) => request<unknown>(`/api/carriers/${carrier}/choice`, { key, choice, price });
/** What hired trucks cost that bring all loads of some orders to the stop, and when the last one is there. */
export const quoteTake = (orders: readonly number[]) => request<{ price: number; arrivesAt: number | null }>('/api/line-orders/take/quote', { orders, hire: true });
/** All of them or none. With `hire`, the trucks leave at the same moment. */
export const takeOrders = (orders: readonly number[], hire: boolean, price: number, key: string) => request<unknown>('/api/line-orders/take', { orders, hire, price, key });
export const takeOrder = (order: number, key: string) => request<unknown>(`/api/line-orders/${order}/take`, { key });
export const giveOrderBack = (order: number, price: number, key: string) => request<unknown>(`/api/line-orders/${order}/give-back`, { key, price });
export const hireTrucks = (loads: readonly number[], price: number, key: string) => request<unknown>('/api/line-loads/hire', { key, loads, price });
