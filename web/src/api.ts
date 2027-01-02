import { learnLoads, readAnswer } from './cards/special';
import type { Ferry, FerryTrip, LegSea } from './ferry/ferries';
import type { YardSize } from './yard/plan';
import type { Owned as OwnedDecor, YardLook } from './yard/decor/catalogue';
import type { BuildingKind, BuildingLevel, SiteStep } from './yard/plots';
import type { PartId, Slot } from './garage/catalogue/parts';
import type { TrailerType } from './garage/catalogue/trailers';
import type { Paint, VehicleId } from './garage/catalogue/vehicles';
import type { CarePart } from './garage/catalogue/maintenance';
import type { Plate } from './plates/plate';

// Mirrors views.go, places.go, roads.go, freight.go, booking.go, report.go and notebook.go in server/internal/game.
// Times are real time in Unix milliseconds. Driving progress is in game
// milliseconds. Money is in euro cents.

import type { Season } from './almanac/calendar';

export interface City {
  id: string;
  name: string;
  country: string;
  lon: number;
  lat: number;
  /** The first one is where empty trips to the city end. */
  places: Place[];
  /** False while the game waits for its part of the map. Then nobody can drive there. Missing on a server from before that. */
  isOpen?: boolean;
}

/** What a place is made for. There is a symbol for each kind, see Icon.tsx. */
export type PlaceKind = 'port' | 'rail' | 'industrial' | 'warehouse' | 'market' | 'town' | 'customer' | 'special' | 'airport';

/** Where vehicles load and unload. */
export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  lon: number;
  lat: number;
}

export interface World {
  now: number;
  epoch: number;
  speed: number;
  cities: City[];
  /** Not in the lists of the cities, because no usual load goes there. */
  specialPlaces?: SpecialPlace[];
  /** Mountain passes, tunnels and bridges for which there is a badge. */
  greatRoads?: GreatRoad[];
  /** Missing as long as nobody can reach a city behind the sea. */
  ferries?: Ferry[] | null;
}

export interface GreatRoad {
  id: string;
  name: string;
  kind: 'pass' | 'tunnel' | 'bridge';
  country: string;
  lon: number;
  lat: number;
  /** Such as "7.9 km long". */
  fact: string;
}
/** One that a vehicle of the company was the first to drive. */
export interface GreatRoadWon { id: string; at: number; /** With the small car of the owner. */ byCar?: boolean; truck: { id: number; name: string }; /** "You" for the player, and null for a very old trip. */ driver: string | null }
/** One in the album. The names of all stickers are in ride/finds.ts. */
export interface AlbumSticker { sticker: string; at: number; /** The next one. */ city: string; truckId: number }

/** A beautiful place near a city. Only a van with a special load gets there. */
export interface SpecialPlace {
  id: string;
  name: string;
  /** That it belongs to. */
  city: string;
  country: string;
  lon: number;
  lat: number;
  /** What somebody needs there. */
  load: string;
  /** Seasons. */
  closedIn: string[];
}

/** All roads that the own vehicles have driven. */
export interface RoadMap {
  /** Of all roads of the game. The countries are empty until the server has looked at the first road. */
  percent: { all: number; countries: { country: string; percent: number }[] };
  /** Of different roads, about. */
  meters: number;
  /** Encoded, see decodeLine. */
  lines: string[];
}

/** From the first delivery of the company at a special place. Driver and van are as they were then. */
export interface Postcard {
  place: string;
  at: number;
  words: string;
  driver: { name: string; face: number };
  van: Pick<Truck, 'look'> & { model: string; plate: Truck['plate'] };
}
export interface Postcards {
  /** The newest first. */
  cards: Postcard[];
  /** Loads that the company can see now. */
  open: { place: string; until: number }[];
  /** Places that nobody can reach now. */
  closed: { place: string; until: number }[];
}

/**
 * A vehicle waits for trouble on the road, and stands for a repair after it has broken down. A truck can also change its trailer
 * at the start, stand at a weight check, and wait until another truck has taken what was too much. Every vehicle can fill up.
 */
export type StageKind = 'load' | 'drive' | 'break' | 'rest' | 'unload' | 'wait' | 'repair' | 'swap' | 'check' | 'unload_rest' | 'refuel' | 'service' | 'park' | 'workshop' | 'harbour' | 'ferry';

/** What a trailer is good for. Every truck load needs one of them, and curtain is the normal one. */
export type TrailerKind = TrailerType;

/** Mirrors trailer.go. A trailer of the own company. It is behind a truck, or it stands in a city. */
export interface Trailer {
  id: number;
  /** Counts up within the company, apart from the vehicles. */
  number: number;
  kind: TrailerKind;
  /** Null behind a truck. */
  cityId: string | null;
  /** Null while it stands alone. */
  truckId: number | null;
  /** The truck that takes it with a next load. Until then, nobody else can have it. */
  reservedBy: number | null;
  /** From grandfather, like Božena. */
  isInherited: boolean;
  /** The truck with which it came, and with which it goes back. */
  comesWith: number | null;
  /** What selling pays now. Null when it cannot be sold alone. */
  value: number | null;
  lease: Lease | null;
  /** Missing on a server from before number plates, as everywhere. */
  plate?: Plate | null;
}

/** What is behind the truck on a trip. */
export interface TripTrailer {
  id: number;
  number: number;
  kind: TrailerKind;
  /** The truck changes to this one at the start. */
  takes: boolean;
  /** The one that stays in the city then. Null if the truck had none. */
  leaves: number | null;
}

/** What can happen to a truck that is too heavy: how likely it is in percent, what the police wants, and what the truck that takes the rest costs, by answer. */
export interface WeightCheck { chance: number; fine: number; help?: { quick: number; cheap: number }; /** A check on this road of which the company has heard on the radio. Missing on a server from before the radio. */ heard?: { near: string; heardAt: number } | null }

/** What is in the tank of a vehicle that stands. On a trip, it is what the vehicle had at the departure. */
export interface TankOf { litres: number; tank: number; /** Average price of a litre in it, in cents. */ price: number }

export type FuelAmount = 'full' | 'needed';
/** Where the driver fills up: the station of the city where the trip begins, the own one there, the id of a stop at the road, or nowhere. */
export interface FuelChoice { at: 'city' | 'yard' | 'none' | (string & {}); amount: FuelAmount }

/** A place to fill up: the station of a city, the own one there (`at` is "yard"), the one where the vehicle stands at the road ("here"), or a stop on the way. Either the city or the stop is null. */
export interface FuelPlace { at: string; city: string | null; stop: Stop | null; /** Of a litre, in cents. */ price: number }

/** The fuel of one trip in whole litres. The trip pays for what it burns, and not for what it fills up. */
export interface TripFuel {
  start: number;
  burns: number;
  end: number;
  tank: number;
  /** Average price of what is burned, in cents per litre. */
  price: number;
  /** Null if the vehicle does not fill up. */
  stop: (FuelPlace & { litres: number; amount: FuelAmount }) | null;
  /** What the driver had to buy on the way, because the tank was empty. */
  extra?: { litres: number; price: number } | null;
  /** False if the plan has decided it, and not the player. */
  chosen: boolean;
}

/** `saves` is in cents, against the usual price. It is below 0 where fuel is expensive. */
export interface FuelBuy { litres: number; saves: number }
export interface FuelOption extends FuelPlace { arrivesAt: number; /** Null for an empty trip. */ isLate: boolean | null; full: FuelBuy; needed: FuelBuy }

/** What the player can choose. Only a quote has it, and the answer about a load that is booked. */
export interface FuelOptions {
  /** The station of the city first, then those at the road in their order. */
  options: FuelOption[];
  /** The tank is enough without filling up. */
  canSkip: boolean;
  /** Where the plan would fill up, or null for nowhere. */
  suggested: string | null;
}

/** A trailer that a truck takes on the way: at the end of the leg `after`, in that city. */
export interface Fetched { id: number; number: number; kind: TrailerKind; city: string; after: number }

/** Parts of a trip and of its plan. All of them are missing on a server from before trailers. */
interface Pulling {
  /** Null for most. Until then the truck pulls `trailer`. */
  fetches?: Fetched | null;
  /** Null without a trailer, for vans and for other companies. */
  trailer?: TripTrailer | null;
  /** Tonnes above the limit, now. It is 0 again after another truck has taken the rest. Null for other companies. */
  tooHeavy?: number | null;
  /** Null unless the truck is too heavy. */
  check?: WeightCheck | null;
  /** Null for other companies and for trips from before fuel, and missing on a server from before it. */
  fuel?: TripFuel | null;
}

export type StopKind = 'services' | 'rest_area' | 'parking' | 'fuel' | 'port';

/** A real place at or near a road where drivers can take a break. */
export interface Stop {
  id: string;
  kind: StopKind;
  /** Empty for most. */
  name: string;
  /** The next town. */
  near: string;
  /** Has a fuel station. */
  fuel: boolean;
  lon: number;
  lat: number;
}

/** A road that a vehicle takes instead of a part of the road of a leg: to a stop, back from it, or around trouble. */
export interface Detour { routeId: string; meters: number }

/** One drive of a trip. The next one follows without a pause. */
export interface Leg {
  /** The places are null for a trip from before cities had them. */
  fromPlace: string | null;
  toPlace: string | null;
  routeId: string;
  meters: number;
  /** Carries freight. */
  loaded: boolean;
  /** The driving time where the vehicle has left the road before its end. Missing for all others. */
  untilMs?: number;
  /** Missing for a road that stays on land. */
  sea?: LegSea | null;
}

export interface Segment {
  kind: StageKind;
  /** Index in the legs of the trip, also while the truck stands still. */
  leg: number;
  startsAt: number;
  endsAt: number;
  /** Driving time since the start of the leg, or of the detour. After a detour it jumps, because a part of the road was skipped. */
  driveFrom: number;
  driveTo: number;
  /** Where the vehicle takes a break or rests, and also on the drives to a stop away from the road and back. Without one, it stands at the road or where it loads. */
  stop?: Stop | null;
  /** Why it waits or what is broken, see road/causes.ts. */
  cause?: string | null;
  /** Index in the detours of the trip. Then the vehicle is on that road, and not on the one of the leg. */
  detour?: number | null;
}

export interface Trip extends Pulling {
  id: number;
  from: string;
  to: string;
  legs: Leg[];
  /** Missing on a server from before them, as in all other plans. */
  detours?: Detour[];
  /** Crossings by ferry. Missing when there is none, as in all other plans. */
  ferries?: FerryTrip[] | null;
  /** Of all legs, with the detours. */
  meters: number;
  departedAt: number;
  arrivesAt: number;
  segments: Segment[];
  /** Null when the truck drives empty. */
  cargo: string | null;
  tonnes: number | null;
  /** Null when the truck drives empty, and for other companies. */
  reward: number | null;
  dueAt: number | null;
  /** The reward, less the penalty for a late delivery. */
  income: number | null;
  /** The dispatcher has chosen the load. Always false for other companies. */
  byDispatcher?: boolean;
  /** The player has stopped it, and the vehicle drives only as far as this. Either the stop or the city is null. */
  stopsAt?: { choice: StopChoice['id']; stop: Stop | null; city: string | null; at: number } | null;
  /** Where it has begun, if that was at the road. */
  fromStop?: Stop | null;
  /** False while the player does not see the loads of its goal. Missing on an older server. */
  opensMarket?: boolean;
  /** When that changes, if it does before the arrival. See stop/later.ts. Missing on an older server. */
  marketAt?: number | null;
}

/** A vehicle that was stopped on its way stands at a real stop beside the road. Only its owner sees the load that is still on it. */
export interface Standing { stop: Stop; /** The nearest one. Missing on an older server. */ city?: string; since: number; /** The road on which it came, and how far it has driven on it. Missing on an older server. */ routeId?: string; drivenMs?: number; load: Pick<Freight, 'from' | 'to' | 'fromPlace' | 'toPlace' | 'cargo' | 'tonnes' | 'reward' | 'dueAt'> | null }

/** What the player can do with a trip that runs, see stop/. */
export interface StopChoice extends Fees {
  /** End it there, keep the load and drive on another time, or give the load up. */
  id: 'stop' | 'later' | 'giveUp';
  price: number;
  parts: { load?: number; next?: number; penalty?: number };
  /** Next loads that go back to the market. */
  nextLoads?: number;
  /** Where the load goes then, how far that is from the stop, and when it is there. Null for the others. */
  giveUpCity?: string | null;
  giveUpMeters?: number | null;
  arrivesAt?: number | null;
}
export interface StopPlan {
  /** Why it cannot stop, in a sentence. */
  why: string | null;
  /** When it is free without that, if it cannot. */
  freeAt?: number | null;
  /** One of both, if it can. */
  stop: Stop | null;
  city: string | null;
  stopsAt: number | null;
  choices: StopChoice[];
  /** It has only just left. Until then, the player sees the loads of its goals only so many minutes after it leaves. Null for most. */
  looksLater?: { until: number; minutes: number } | null;
}

/** Says what a vehicle can carry. Every load is for one type. */
export type VehicleType = 'truck' | 'van';

/** What differs from the standard of the model. */
export interface Look {
  /** Null takes the standard part away. */
  parts: Partial<Record<Slot, PartId | null>>;
  paint: Partial<Paint>;
  /** Free text on the mudguards, empty for none. */
  sign: string;
}

/** Who drives a vehicle. */
export interface DriverOf {
  id: number;
  name: string;
  /** When the driver is at the vehicle. Often in the past. */
  readyAt: number;
}

export interface Lease {
  payment: number;
  /** In game days. */
  everyDays: number;
  nextAt: number;
  /** Comes back with the vehicle. */
  deposit: number;
  /** Payments in a row that the account could not pay. After two, the vehicle goes back as soon as it stands still. */
  missed: number;
}

/** What only the owner knows about a vehicle. */
export interface Owned {
  /** From grandfather. It stays in the company for ever. */
  isInherited: boolean;
  /** What selling pays now, also for one on the road. Null when it can never be sold. */
  value: number | null;
  /** Null when it is not leased. */
  lease: Lease | null;
  /** The dispatcher books its next loads. Never for a van. */
  isPlanned?: boolean;
  /** Which dispatcher plans it. Missing with a server that knows only one. */
  desk?: number;
  /** Until then the dispatcher leaves it alone, because the player has cancelled a load. */
  planPausedUntil?: number | null;
  /** Until then, the player sees the loads of its goals only some time after it leaves, because it was stopped too soon. Null for most. */
  looksLaterUntil?: number | null;
  /** Why the dispatcher has booked nothing: no load in sight fits the rules. */
  planNote?: 'noLoad' | null;
  /** It stands and has something to do until then. It can get an order in the meantime. Null for most. */
  /** Small flags for all countries where it has been. */
  showsFlags?: boolean;
  /** How its parts are looked after. Missing on an older server. */
  care?: { way: CareWay; /** The parts that wait for a decision of the player, the worst first. Those on the list are not among them. */ due: CarePart[]; /** So many parts are on the list for the next departure. */ planned: number } | null;
  busy?: { with: 'trailer' | 'workshop' | (string & {}); until: number } | null;
}

/** A vehicle of any type. */
export interface Truck {
  /** How much is in its draft, and which one that is. Null for other companies, and missing on an older server. */
  draft?: { steps: number; version: number } | null;
  id: number;
  /** Counts up within the company. */
  number: number;
  type: VehicleType;
  /** An id of the catalogue in the garage. */
  model: VehicleId;
  look: Look;
  /** Such as Božena or Flea. */
  name: string;
  companyId: number;
  companyName: string;
  /** Both are null while it is on a trip. */
  cityId: string | null;
  placeId: string | null;
  trip: Trip | null;
  /** Null when there is none, and for other companies. */
  next: NextLoad | null;
  /** The load after the next one. Only there if there is a next one. A server from before the board does not send it. */
  afterNext?: NextLoad | null;
  /** All next steps in their order, also empty drives and a third load. Null for other companies. Missing on a server from before the plan for the day. */
  steps?: PlanStep[] | null;
  /** Null when nobody drives it, and for other companies. */
  driver: DriverOf | null;
  /** The kind behind it, also of other companies. Null without one and for vans. Missing on a server from before trailers. */
  trailer?: TrailerKind | null;
  /** Null for other companies. Missing on a server from before fuel. */
  fuel?: TankOf | null;
  /** It stands in the museum of a yard in its city, and does not drive. Missing on a server from before museums. */
  isShown?: boolean;
  /** Null for other companies, and without a workshop. Missing on a server from before yards. */
  service?: { isOn: boolean; /** Until the next one. At 0 it gets one when it leaves from a yard with a workshop. */ kmLeft: number } | null;
  /** It was washed in the own yard, and shines until then. */
  shinesUntil?: number | null;
  plate?: Plate | null;
  /** How it looks from outside, in steps of 10 percent, also for others. */
  shape?: { body: number; tyres: number };
  /** Of the trailer behind it. Null without one. */
  trailerPlate?: Plate | null;
  /** It stands at the road. Then it is in no city and on no trip. */
  at?: Standing | null;
  /** Null for other companies. */
  own: Owned | null;
  /** The dog of its company rides along. Missing on an older server. */
  hasDog?: boolean;
  /** For the km that it has driven for its company, the highest one. Null without one. */
  badge?: { km: number; at: number } | null;
  /** Countries whose flags are in its window. Empty if its company does not want that. */
  flags?: string[];
}

/** A load that a truck on the road takes after its trip, or after another load, as it looks from now. */
export interface NextLoad extends Pulling, Fees {
  freightId: number;
  /** Where the load starts. The truck may come from another city, see the first leg. */
  from: string;
  to: string;
  legs: Leg[];
  cargo: string;
  tonnes: number;
  detours?: Detour[];
  ferries?: FerryTrip[] | null;
  /** Of all legs, with the detours. */
  meters: number;
  reward: number;
  /** The reward, less the penalty for a late delivery. */
  income: number;
  costs: Costs;
  profit: number;
  dueAt: number;
  departsAt: number;
  arrivesAt: number;
  /** Everything below is missing on a server from before the board. */
  segments?: Segment[];
  byDispatcher?: boolean;
  /** What it costs to cancel this load together with those after it. */
  cancelFee?: number;
  wear?: Wear | null;
}

/** What giving one load back costs: for the first time in a day, again within a day, or as it was agreed before that rule. */
export interface LoadFee { freightId: number; fee: number; why: 'first' | 'later' | 'old' }
/** How a price for giving loads back is made up. Everything is missing on an older server. */
export interface Fees { cancelFees?: LoadFee[]; /** When it costs less again. Null if waiting changes nothing. */ feeFallsAt?: number | null; /** What each load costs then. */ feeFallsTo?: number | null }

/** What a truck does in one step of its plan. In a draft, a rest is a step of its own. */
export type StepKind = 'load' | 'drive' | 'rest';

/** A next step that is booked. For an empty drive, `freightId` is 0 and there is no cargo. */
export interface PlanStep extends NextLoad {
  /** The id of the step. */
  step: string;
  kind: 'load' | 'drive';
  /** The driver rests before this step until then. */
  restsUntil: number | null;
  /** False for a third load and for a drive. The loads of its goal are not to be seen yet. */
  opensMarket: boolean;
  /** Null for a drive. */
  time: StepTime | null;
}

export type DelayKind = 'trip' | 'before' | 'pause' | 'empty' | 'loading' | 'breaks' | 'rests' | 'workshop' | 'other' | 'road';
/** Whether a load arrives in time. All of it is real time. */
export interface StepTime {
  /** Negative if it is late. */
  spareMs: number;
  parts: Record<'emptyMs' | 'loadingMs' | 'drivingMs' | 'breaksMs' | 'restsMs' | 'workshopMs' | 'otherMs', number>;
  /** What takes longest of all that makes it late. `step` counts from 0, first the booked steps and then those of the draft. */
  reason: { what: DelayKind; step: number | null; ms: number } | null;
}

/** One thing that a truck would do, as the page sends it. */
export type DraftStep =
  | { kind: 'load'; freightId: number; fetch?: number; fuel?: FuelChoice; service?: boolean; load?: DraftLoad | null }
  | { kind: 'drive'; to: string; trailer?: TrailerKind; fuel?: FuelChoice; service?: boolean }
  | { kind: 'rest'; until: number };

/** What the player has seen of a load. It stays when the load is gone. */
export interface DraftLoad { from: string; to: string; fromPlace: string; toPlace: string; cargo: string; tonnes: number; reward: number; dueAt: number; trailer: TrailerKind | null | '' }

/** What the server says about one step of a draft. */
export type DraftStepView = DraftStep & {
  state: 'ok' | 'gone' | 'impossible' | 'tooMany';
  why: string | null;
  /** Null for a rest, and for what is gone or impossible. */
  plan: Quote | null;
  time: StepTime | null;
};

export interface PlanSum { income: number; costs: number; profit: number; meters: number; emptyMeters: number; startsAt: number | null; endsAt: number | null; /** The city at the end. */ to: string | null; late: number; spareMs: number | null }

/** The plan that the player thinks about. Nothing of it is booked. */
export interface Draft {
  truckId: number;
  version: number;
  steps: DraftStepView[];
  /** Why nobody can plan anything for this truck now. */
  why: string | null;
  /** So many steps are booked already. */
  booked: number;
  /** So many loads can still be booked. */
  room: number;
  sum: PlanSum;
  /** Together with the booked steps. */
  all: PlanSum;
}

export interface Quote extends Pulling {
  from: string;
  to: string;
  legs: Leg[];
  detours?: Detour[];
  ferries?: FerryTrip[] | null;
  /** Of all legs, with the detours. */
  meters: number;
  departsAt: number;
  arrivesAt: number;
  segments: Segment[];
  /** What the customer pays, less the penalty for a late delivery. */
  income: number;
  penalty: number;
  costs: Costs;
  profit: number;
  fuel?: (TripFuel & FuelOptions) | null;
  /** A service in the own workshop that is due where the trip begins, in minutes of the game. It is not in if the player does not want it, or if only that would make the load late. */
  service?: { minutes: number; isIn: boolean } | null;
  fromStop?: Stop | null;
  /** When the player sees the loads of its goal. Null if that is as soon as it leaves. */
  marketAt?: number | null;
  /** Only for giving a load up. */
  price?: number;
  /** Worn parts that count on this trip, and repairs that come first. Null if there is nothing to say. */
  wear?: Wear | null;
}

export interface Wear {
  /** Percent. */
  moreFuel: number;
  risk: 'usual' | 'higher' | 'high';
  because: CarePart[];
  /** Before it leaves. The price is in the maintenance of the trip. The minutes are only what is left of the work, because it begins at the arrival. */
  repairs: Work | null;
  /** Only the work would make the load late, so it waits for another trip. */
  isLeftOut?: boolean;
  /** So many percent of the usual breakdowns do not happen, because the parts are good. */
  breaksLess?: number;
}

/** The dispatcher only costs something for the loads that they have booked, and a service truck only after a breakdown. Fines come from weight checks. */
export type Cost = 'fuel' | 'tolls' | 'ferry' | 'wages' | 'upkeep' | 'fines' | 'service' | 'dispatcher';
/** Without a ferry, its part is missing. */
export type Costs = Record<Exclude<Cost, 'ferry'>, number> & { ferry?: number };

/** An offer on the market. */
export interface Freight {
  id: number;
  /** No other type can take it. */
  vehicle: VehicleType;
  /** The first trip of a new company. Nobody else sees it. */
  training?: boolean;
  /** From a customer of the own warehouse. Nobody else sees it. */
  isOwn?: boolean;
  /** It belongs to an order for an own train, which pays for it at the end. */
  lineLoad?: number;
  /** Null for a van. Believe it and not the cargo. Missing on a server from before trailers. */
  trailer?: TrailerKind | null;
  /** Tonnes above the limit, 0 for most. */
  tooHeavy?: number;
  /** The disaster that this load helps against. */
  event?: DisasterKind | 'border' | null;
  from: string;
  to: string;
  fromPlace: string;
  toPlace: string;
  cargo: string;
  tonnes: number;
  reward: number;
  /** With the load, without a short drive to it. */
  meters: number;
  /** The one that it has to take over the sea, which is not in the metres. Missing for most. */
  ferry?: string | null;
  /** Null for an old offer until the server has planned the road. */
  routeId: string | null;
  expiresAt: number;
  dueAt: number;
}

/**
 * What the player's own trucks have seen in a city. At least half of the visits
 * saw a number of loads between loadsFrom and loadsTo. The pay is in cents per
 * km. It is null, like the cargo, if there never was a load.
 */
export interface CityNotes {
  city: string;
  visits: number;
  lastVisitAt: number;
  loadsFrom: number;
  loadsTo: number;
  averagePay: number | null;
  bestPay: number | null;
  /** Seen most often. */
  topCargo: string | null;
  /** In how many of the visits there was a load for a special trailer. */
  trailers?: { kind: TrailerKind; visits: number }[];
}

/** A finished trip in the list. */
export interface TripSummary {
  id: number;
  truckNumber: number;
  truckType: VehicleType;
  truckName: string;
  from: string;
  to: string;
  /** Without the short drive to the load. Null for a trip from before cities had places. */
  fromPlace: string | null;
  toPlace: string | null;
  /** Null when the truck drove empty. */
  cargo: string | null;
  tonnes: number | null;
  /** Of all legs, with the detours. */
  meters: number;
  departedAt: number;
  arrivedAt: number;
  /** After the penalty for a late delivery. */
  income: number;
  profit: number;
  late: boolean;
  /** The player has ended it before its goal. The city is that where it was, or the nearest one. Null for most. */
  stopped?: { choice: StopChoice['id']; stop: Stop | null; city: string } | null;
  /** Null for a van, without a trailer and for a trip from before trailers. */
  trailer?: TrailerKind | null;
  /** Tonnes above the limit at the start. */
  tooHeavy?: number;
}

/** Explains the result of a finished trip. */
export interface TripReport extends TripSummary {
  legs: Leg[];
  segments: Segment[];
  detours?: Detour[];
  ferries?: FerryTrip[] | null;
  /** Null when the truck drove empty. */
  reward: number | null;
  dueAt: number | null;
  /** In game milliseconds, because the penalty counts game hours. */
  lateBy: number;
  penalty: number;
  costs: Costs;
  /** Null for a trip from before fuel. */
  fuel?: TripFuel | null;
  /** Those from a yard that came after a breakdown. Missing on an older server. */
  serviceTrucks?: { kind: 'own' | 'neighbour'; name: string; companyId: number; companyName: string }[];
  /** The kind of trailer that the truck has fetched on the way. Null for most. */
  fetched?: TrailerKind | null;
  /** Where it has begun, if that was at the road. */
  fromStop?: Stop | null;
  /** The load that the player has given up, and what that has cost. */
  gaveUp?: { cargo: string; tonnes: number; from: string; to: string; reward: number; penalty: number } | null;
}

export type WeatherKind = 'clear' | 'clouds' | 'rain' | 'storm' | 'heat' | 'fog' | 'frost' | 'snow';

/** The weather of a game day. The amounts go from 0 to 1. */
export interface WeatherDay {
  kind: WeatherKind;
  temperature: number;
  /** Lies on the ground. */
  snow: number;
  /** Falls now. */
  snowfall: number;
  rain: number;
  fog: number;
}

export interface Forecast {
  day: number;
  season: Season;
  kind: WeatherKind;
  temperature: number;
  /** The second day is only a guess. */
  isSure: boolean;
}

/** A part of the map with the same weather. */
export interface Region {
  id: string;
  name: string;
  cities: string[];
  today: WeatherDay;
  /** The next two game days. */
  forecast: Forecast[];
}

export type DisasterKind = 'drought';

/** A new part of the map in an old world. All companies open its border together. */
export interface Border {
  region: string;
  /** Such as "middle and eastern Poland". */
  name: string;
  /** Waiting for the new map, only in the news, the loads are there, or open. */
  state: 'waiting' | 'soon' | 'building' | 'open';
  /** Behind it. */
  cities: string[];
  /** Those that send for material. */
  towns: string[];
  line: [lon: number, lat: number][];
  /** A ferry goes there, and the line is its quay. */
  isSea?: boolean;
  startsAt: number | null;
  /** By itself. */
  opensAt: number | null;
  openedAt: number | null;
  goalTonnes: number;
  tonnes: number;
  ownTonnes: number;
  helpers: { company: string; tonnes: number }[];
  /** All companies that have helped. The words come from the server. */
  sign: { title: string; text: string; companies: string[] } | null;
}
export const getBorders = () => request<Border[]>('/api/borders');

/** Something that hits a whole region, and where all companies can help. */
export interface Disaster {
  id: number;
  kind: DisasterKind;
  state: 'warning' | 'active' | 'recovery' | 'over';
  cities: string[];
  startsAt: number;
  /** Null while nobody knows. */
  endsAt: number | null;
  /** For all companies together. */
  goalTonnes: number;
  tonnes: number;
  ownTonnes: number;
  /** The best first, at most five. */
  helpers: { company: string; tonnes: number }[];
}

/** Mirrors outside.go: what the player can know about the world around the companies. */
export interface Almanac {
  year: number;
  season: Season;
  day: number;
  daysInSeason: number;
  nextDayAt: number;
  nextSeasonAt: number;
  isChristmas: boolean;
  /** Cargo that more customers want in this season. */
  wanted: string[];
  regions: Region[];
  events: Disaster[];
  /** For today and the two days after it: where the wind comes from, and how strong it is for the weather. Both from 0 to 1. Older servers do not send it. */
  airLuck?: [number, number][];
}

/** Take freight where it goes, or drive empty to a city. Then the truck can take another trailer along. Without `fuel`, the plan decides where to fill up, and without `service`, whether there is time for one. */
export type Order = ({ freight: Freight } | { to: string; trailer?: TrailerKind }) & { /** The truck drives to this free trailer first and takes it. Without a load, it then waits there. */ fetch?: Trailer } & Wishes;
/** What the player has chosen in a plan. */
export interface Wishes { fuel?: FuelChoice; service?: boolean }

export interface Transaction {
  id: number;
  at: number;
  kind: 'capital' | 'freight' | 'trip_costs' | 'correction' | 'vehicle' | 'sale' | 'lease' | 'deposit' | 'decoration' | 'advert' | 'school' | 'dispatcher' | 'cancel_fee' | 'land' | 'building' | 'yard' | 'service_job' | 'plate' | 'penalty' | 'repair' | 'inspection' | 'barn'
    | 'carrier' | 'line_trip' | 'line_trip_back' | 'line_emergency' | 'hired_truck' | 'line_order' | 'line_fee' | 'line_payment' | 'wagons'
    | 'small_work' | 'own_wage' | 'home';
  /** Cities of the trip, if there was one. */
  from: string | null;
  to: string | null;
  amount: number;
  /** After this transaction. */
  balance: number;
  /** By account. Positive is a gain. */
  parts: Record<string, number>;
  /** Why an admin corrected the account, or why a lease has ended. Otherwise null. */
  reason: string | null;
  /** The name of the one that was bought, sold, leased or decorated. Otherwise null. */
  vehicle: string | null;
  /** The kind, if it is about a trailer. */
  trailer?: TrailerKind | null;
  /** The city, if it is about a yard. */
  yard?: string | null;
  /** The terminal, airport or port, if it is about the land there. */
  land?: string | null;
  /** Such as "Workshop, level 2", if it is about something in a yard. */
  what?: string | null;
  /** Whether it is about the own trains or planes. Missing on a server that does not say it. */
  line?: string | null;
}

export interface Finance {
  balance: number;
  /** Newest first, at most 100. */
  transactions: Transaction[];
}

export interface Me {
  username: string;
  company: { id: number; name: string; homeCity: string };
  hasRecoveryCode: boolean;
  /** Only there for admins. */
  admin?: boolean;
}

export interface SignUp {
  username: string;
  password: string;
  company: string;
  homeCity: string;
}

/** Longitude, latitude, and the driving time needed to get there. */
export type RoutePoint = [lon: number, lat: number, driven: number];

class NotSignedIn extends Error {}

/** Nobody knows whether the server has done it, because its answer is missing. */
export class Unclear extends Error {}

/** The world has moved on, so trying the same again does not help. */
export class Refused extends Error {}

/** The server does not know this, or not any more. An older one does not know everything that the page can ask. */
export class Unknown extends Error {}

/** The load needs another trailer, and no free one stands where the trip begins. */
export class NoTrailer extends Refused {
  /** @param city Where the nearest free one stands, or null if there is none. @param id That one. An older server does not say it. */
  constructor(text: string, readonly kind: TrailerKind, readonly city: string | null, readonly id: number | null = null) { super(text); }
}

/** The plan is another one than the player has seen. After another look, the same can be sent again. */
export class Outdated extends Refused {}

export async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Unclear('The server cannot be reached. Check your connection and try again.');
  }
  const data = await res.text().then(readAnswer).catch(() => null) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (res.status === 401) throw new NotSignedIn('You are signed out. Reload the page and sign in again.');
  if (!res.ok) {
    const text = data?.error ? sentence(data.error) : `The server answered with error ${res.status}.`;
    if (res.status === 409 && data?.noTrailer) throw new NoTrailer(text, data.noTrailer.kind, data.noTrailer.city, data.noTrailer.id);
    if (res.status === 409 && data?.draft) throw new DraftFails(text, data.draft);
    // The first server that asked for another look had no field for it.
    if (res.status === 409 && (data?.newPlan || /look at it again/.test(text))) throw new Outdated(text);
    if (res.status === 404) throw new Unknown(text);
    throw res.status === 409 ? new Refused(text) : res.status >= 500 ? new Unclear(text) : new Error(text);
  }
  return data as T;
}

/** Nothing of the draft was booked, because something has changed. */
export class DraftFails extends Refused {
  constructor(text: string, readonly draft: Draft) { super(text); }
}

/** Makes a sentence of a reason that the server gives. */
export const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
const wishesIn = ({ fuel, service, fetch }: Wishes & Pick<Order, 'fetch'>) => ({ ...(fetch && { fetch: fetch.id }), ...(fuel && { fuel }), ...(service !== undefined && { service }) });
export const inBody = (o: Order) => ({ ...('freight' in o ? { freightId: o.freight.id } : o.fetch ? {} : { to: o.to, ...(o.trailer && { trailer: o.trailer }) }), ...wishesIn(o) });

export const getWorld = async () => {
  const world = await request<World>('/api/world');
  learnLoads(world.specialPlaces ?? []);
  return world;
};
/** The signed-in player, or null for a visitor. */
export const getMe = () => request<Me>('/api/me').catch((e) => {
  if (e instanceof NotSignedIn) return null;
  throw e;
});
export const signUp = (form: SignUp) => request<Me & NewCode>('/api/signup', form);
export const signIn = (username: string, password: string) => request<Me>('/api/signin', { username, password });
export const signOut = () => request<unknown>('/api/signout', {});
export const getRoute = (id: string) => request<RoutePoint[]>(`/api/routes/${id}`);
/** The season, the weather and what happens in the world. */
export const getAlmanac = () => request<Almanac>('/api/outside');
/** All stops for big trucks. They almost never change. */
export const getStops = () => request<Stop[]>('/api/stops');

/** What a litre costs on this day of the game, in cents. */
export interface FuelPrices {
  day: number;
  /** Midnight of the game. After that, there are new prices. */
  until: number;
  usual: number;
  /** The station of each city, today and the day before. */
  cities: Record<string, { price: number; before: number }>;
  /** All fuel stations for trucks, by the id of the stop. */
  stations: Record<string, number>;
}
export const getFuelPrices = () => request<FuelPrices>('/api/fuel');

/** A stop that is closed for some time. */
export interface Closure {
  id: number;
  stop: Stop;
  /** See fuel/closed.ts. */
  reason: string;
  /** One can still take a break there. */
  onlyFuel: boolean;
  startsAt: number;
  endsAt: number;
}
/** Only those of now. */
export const getClosures = () => request<Closure[]>('/api/closures');
/** The newest first, at most 50. */
export const getMessages = () => request<DriverMessage[]>('/api/messages');
/** @param serviceTruckId The one that the player has seen. If it has got something else to do by now, the server refuses. */
export const answerMessage = (id: number, option: AnswerId, serviceTruckId?: number) => request<unknown>(`/api/messages/${id}/answer`, { option, ...(serviceTruckId !== undefined && { serviceTruckId }) });
/** All up to this one. */
export const readMessages = (upTo: number) => request<unknown>('/api/messages/read', { upTo });
/** Only from cities where a truck of the player stands, where it is on its way to, or where one of its next loads ends. */
export const getMarket = () => request<Freight[]>('/api/market');
/** Only cities that were visited, the latest visit first. */
/** The dog gets into a vehicle at home, or comes home from anywhere with 0. */
export const sendDog = (truckId: number) => request<unknown>('/api/dog', { truckId }, 'PUT');
export const getRoadMap = () => request<RoadMap>('/api/road-map');
/** The badges of the company, the newest first. */
export const getGreatRoads = () => request<GreatRoadWon[]>('/api/great-roads');
export const getAlbum = () => request<AlbumSticker[]>('/api/album');
export const addSticker = (sticker: string, truckId: number) => request<{ isNew: boolean }>('/api/album', { sticker, truckId });
export const getPostcards = () => request<Postcards>('/api/postcards');
export const getNotebook = () => request<CityNotes[]>('/api/notebook');
export const getFinance = () => request<Finance>('/api/finance');
/** The latest finished trips, newest first, at most 50. */
export const getTrips = () => request<TripSummary[]>('/api/trips');
export const getTrip = (id: number) => request<TripReport>(`/api/trips/${id}`);
/** With isNext for a truck on the road, which would leave after everything that it has planned. */
export const getQuote = (truckId: number, order: Order, isNext = false) => request<Quote>('/api/quotes', { truckId, ...inBody(order), next: isNext });
/** @param trailerId The one in the plan that the player has seen. An older server refuses what it does not know, so nothing is sent without one. */
export const sendTruck = (truckId: number, order: Order, key: string, trailerId?: number) => request<unknown>('/api/trips', { truckId, ...inBody(order), key, ...(trailerId && { trailerId }) });
/** Changes the trailer for another one in the same city, for free. */
export const changeTrailer = (truckId: number, trailerId: number, key: string) => request<unknown>(`/api/vehicles/${truckId}/trailer`, { trailerId, key });
export const getStopPlan = (truckId: number) => request<StopPlan>(`/api/trucks/${truckId}/stop`);
/** @param price What the player has seen. If it is another one by now, nothing happens. */
export const stopTrip = (truckId: number, choice: StopChoice['id'], { stop, city }: Pick<StopPlan, 'stop' | 'city'>, price: number, key: string) => request<unknown>(`/api/trucks/${truckId}/stop`, { choice, stop: stop?.id ?? '', city: city ?? '', price, key });
/** Takes back that a loaded vehicle waits, as long as it is not there yet. */
export const keepDriving = (truckId: number, { stop, city }: Pick<StopPlan, 'stop' | 'city'>, key: string) => request<unknown>(`/api/trucks/${truckId}/stop`, { choice: 'driveOn', stop: stop?.id ?? '', city: city ?? '', price: 0, key });
/** A vehicle that waits at the road with its load drives on, or gives the load up. */
export const getOnward = (truckId: number, kind: 'goOn' | 'giveUp') => request<Quote>('/api/quotes', { truckId, [kind]: true, next: false });
/** @param start The stop where the player has seen it. */
export const sendOnward = (truckId: number, kind: 'goOn' | 'giveUp', price: number, start: string, key: string) => request<unknown>('/api/trips', { truckId, [kind]: true, price, start, key });
/** Adds a load at the end of what the truck has planned. */
/** @param start The place where the trip begins in the quote. If the dispatcher has booked something since, it is another trip, and the server refuses. */
export const bookNext = (truckId: number, freightId: number, start: string | null, key: string, trailerId?: number, wishes: Wishes & Pick<Order, 'fetch'> = {}) => request<unknown>('/api/bookings', { truckId, freightId, start: start ?? '', key, ...(trailerId && { trailerId }), ...wishesIn(wishes) });
/** Where the truck can fill up for a next load, as it looks now. */
export const getNextFuel = (truckId: number, freightId: number) => request<{ fuel: TripFuel & FuelOptions }>(`/api/trucks/${truckId}/fuel?freightId=${freightId}`);
/** Changes where the truck fills up on a trip that is booked. With null, the plan decides again. */
export const setFuel = (truckId: number, freightId: number, fuel: FuelChoice | null, key: string) => request<unknown>(`/api/trucks/${truckId}/fuel`, { freightId, fuel, key });
/** Also cancels the loads after it. The fee is the one that the player has seen. If it is another one now, nothing happens. */
export const getDraft = (truckId: number) => request<Draft>(`/api/trucks/${truckId}/draft`);
/** Only what the server wants to know about a step. The answer has more. */
const stepIn = (s: DraftStep): DraftStep => {
  switch (s.kind) {
    case 'rest': return { kind: 'rest', until: s.until };
    case 'drive': return { kind: 'drive', to: s.to, ...(s.trailer && { trailer: s.trailer }), ...(s.fuel && { fuel: s.fuel }), ...(s.service !== undefined && { service: s.service }) };
    case 'load': return { kind: 'load', freightId: s.freightId, ...(s.fetch && { fetch: s.fetch }), ...(s.fuel && { fuel: s.fuel }), ...(s.service !== undefined && { service: s.service }) };
  }
};
export const saveDraft = (truckId: number, version: number, steps: readonly DraftStep[]) => request<Draft>(`/api/trucks/${truckId}/draft`, { version, steps: steps.map(stepIn) }, 'PUT');
/** Books all steps or none. The player has seen these numbers, so a load that would bring less by now is not booked. */
export const bookDraft = (draft: Draft, key: string) => request<unknown>(`/api/trucks/${draft.truckId}/draft/book`, { version: draft.version, incomes: draft.steps.map((s) => s.plan?.income ?? 0), key });
/** Gives a booked step back, and all after it. */
export const cancelStep = (truckId: number, step: string, fee: number) => request<unknown>('/api/bookings/cancel', { truckId, step, fee });
/** Another end for the rest before a booked step, or null for no rest. */
export const setRest = (truckId: number, step: string, until: number | null, key: string) => request<unknown>('/api/bookings/rest', { truckId, step, until, key });
export const cancelNext = (truckId: number, freightId: number, fee: number) => request<unknown>('/api/bookings/cancel', { truckId, freightId, fee });

/** False while the server is still preparing the map after its first start. */
export const isMapReady = () => fetch('/tiles/region.pmtiles', { method: 'HEAD', signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false);

/** crypto.randomUUID exists only on HTTPS and localhost, this works anywhere. */
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

interface LiveMessage {
  now: number;
  /** Of the player's own company. */
  balance: number;
  /** The same. */
  unreadLetters?: number;
  /** All trailers of the own company, each time. */
  trailers?: Trailer[];
  /** Empty if only something else has changed. */
  trucks: Truck[];
  /** Vehicles of any company that were sold or given back. */
  gone?: number[];
  /** Everything that is on the roads now. */
  troubles?: Trouble[];
  /** From drivers of the company. */
  messages?: MessageCount;
  /** Another number means that a stop has closed or was opened again. */
  closures?: number;
  /** Everything that the company has heard. */
  radio?: Heard[];
  /** Another number means that another player has said something on the CB radio near an own vehicle. Missing with a server that has none. */
  cb?: number;
  /** All of the own company. An older server knows none. */
  yards?: Yard[];
  /** Another number means that the map of all yards has changed. */
  yardMap?: number;
  /** Another number says that something about the own trains is new. Missing where the server has none. */
  lines?: number;
  /** Another number says that something about the small car of the owner is new. Missing without one. */
  carNews?: number;
  /** All of the own company, and those of others that are on the road. */
  serviceTrucks?: ServiceTruck[];
  /** Strangers who wait for one of the own service trucks. */
  calls?: (Omit<Call, 'takes'> & { /** For a service truck that starts now. */ thereAt: number })[];
}

/** Something of which drivers have warned on the radio. Nobody knows whether it is still there. */
export interface Heard { id: number; kind: string; lon: number; lat: number; near: string; heardAt: number; /** The warning is too old then. It tells nothing about the end of what is there. */ until: number; /** One of the own drivers has seen it last. */ byOwn: boolean }

export interface MessageCount { open: number; unread: number }

/** Something on the road that everybody has to pass who comes by. */
export interface Trouble {
  id: number;
  /** Like the cause of a stage, see road/causes.ts. */
  kind: string;
  lon: number;
  lat: number;
  near: string;
  startsAt: number;
  endsAt: number;
  /** In the game, for each vehicle. */
  delayMinutes: number;
}

/** What the player can answer. A breakdown and a truck that is too heavy have the first two, and trouble and the radio the others. */
export type AnswerId = 'quick' | 'cheap' | 'own' | 'neighbour' | 'wait' | 'around';

/** What the trip will be like with an answer. */
export interface Option { id: AnswerId; price: number; arrivesAt: number; /** Null for an empty trip, for which nobody waits. */ isLate: boolean | null; profit: number; /** The one that comes from a yard, of the own company or of another one. Missing on an older server. */ serviceTruck?: { id: number; companyId: number; name: string; comesAt: number } | null; /** When the ferry leaves that the vehicle gets then. */ ferryAt?: number | null }

/** A driver tells what has happened on the road, and asks what to do. */
export interface DriverMessage {
  id: number;
  at: number;
  truckId: number;
  truckName: string;
  driver: { id: number; name: string; face: number; age: number };
  /** `closed` and `postcard` only tell something, and `radio` is about a check of which another driver has warned. */
  kind: 'breakdown' | 'trouble' | 'too_heavy' | 'closed' | 'radio' | 'postcard';
  /** The special place of a postcard. Null for all others, and `near` has its name. */
  place?: string | null;
  cause: string;
  text: string;
  near: string;
  /** An answer is possible until then. After that, the driver does the cheap or the simple thing. */
  isOpen: boolean;
  until: number;
  /** Empty if it is not open. */
  options: Option[];
  /** Around the trouble, so that there is something to decide. Missing on an older server. */
  hasWay?: boolean;
  /** What the police wants from a truck that is too heavy. Null for all others. */
  fine?: number | null;
  /** What was decided, or null if nobody has answered. */
  answer: AnswerId | null;
  isRead: boolean;
}

/**
 * Keeps a live connection open, reconnecting until the session has ended. The
 * first message of every connection has all trucks, later ones only changes.
 */
export function connect(onMessage: (m: LiveMessage, isFirst: boolean) => void, onStatus: (online: boolean) => void, onSignedOut: () => void): () => void {
  let socket: WebSocket | undefined;
  let timer: number | undefined;
  let delay = 1000;
  let closed = false;
  const open = () => {
    const url = new URL('/api/live', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    let isFirst = true;
    socket.onmessage = (e) => {
      delay = 1000;
      onStatus(true);
      onMessage(readAnswer(e.data) as LiveMessage, isFirst);
      isFirst = false;
    };
    socket.onclose = () => {
      if (closed) return;
      onStatus(false);
      timer = window.setTimeout(async () => {
        const me = await getMe().catch(() => undefined);
        if (closed) return;
        if (me === null) onSignedOut();
        else open();
      }, delay);
      delay = Math.min(delay * 2, 15_000);
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    socket?.close();
  };
}

/** Mirrors recovery.go. The server never shows the code again. */
export interface NewCode { recoveryCode: string }

/** Sets a new password, signs the player in and uses up the code. */
export const recover = (form: { username: string; code: string; password: string }) => request<Me & NewCode>('/api/recovery', form);
export const renewCode = (password: string) => request<NewCode>('/api/recovery-code', { password });

/** Mirrors news.go. A message for all players, or for a single company. */
export interface News {
  id: number;
  /** Nobody else gets it. */
  personal: boolean;
  text: string;
  startsAt: number;
  /** Null stays until an admin removes it. */
  endsAt: number | null;
}

/** What the player should read now, newest first. */
export const getNews = () => request<News[]>('/api/news');

/** Mirrors letters.go. */
export interface Letter {
  id: string;
  at: number;
  title: string;
  /** Paragraphs with an empty line between them. */
  text: string;
  read: boolean;
}

export type GoalId = 'delivery' | 'other_city' | 'next_load' | 'cities' | 'earnings' | 'vehicle' | 'driver';

/** Mirrors goals.go. One of the first things that a new player tries. It is done when now has reached of. */
export interface Goal { id: GoalId; now: number; of: number }

export const getGoals = () => request<Goal[]>('/api/goals');

/** What the company has received, the latest first. */
export const getLetters = () => request<Letter[]>('/api/letters');
export const readLetter = (id: string) => request<unknown>(`/api/letters/${id}/read`, {});

/** Mirrors dealer.go and decoration.go. A model that a company can get. */
export interface Offered {
  id: VehicleId;
  type: VehicleType;
  price: number;
  /** What selling pays after one game year of normal use. */
  valueAfterYear?: number;
  isUsed: boolean;
  /** Null when it can only be bought. */
  lease: { deposit: number; /** The first one is due at once. */ payment: number; /** In game days. */ everyDays: number } | null;
  litresPer100Km: number;
  /** In cents, and not always whole ones. */
  upkeepPerKm: number;
}

export interface Prices {
  models: Offered[];
  parts: Partial<Record<PartId, number>>;
  /** For one change of the colours, however many of them change. */
  paint: number;
  /** The normal one first. */
  trailers?: OfferedTrailer[];
  /** For an own text on a number plate. */
  plate?: number;
}

type LeaseOffer = NonNullable<Offered['lease']>;

/** A kind of trailer that a company can get. */
export interface OfferedTrailer {
  kind: TrailerKind;
  price: number;
  /** What selling pays after one game year. */
  valueAfterYear: number;
  lease: LeaseOffer | null;
  /** On top of what the truck needs, for the cooling. */
  extraFuelPercent: number;
  /** What it is for, and who sends that. Empty for the normal one, because every city has something for it. */
  cargo: { id: string; /** Null for the whole year. */ season: Season | null; cities: string[] }[];
}

/** Vehicles, trailers and service trucks have number plates. */
/** The small car is the only one of its kind, so its number is 0. */
export type PlateOf = 'vehicles' | 'trailers' | 'service-trucks' | 'car';
/** An own text on a number plate. An empty one brings a usual plate back, for free. */
/** Everything is done and paid by the km, or a rule replaces parts, or the player decides. */
export type CareWay = 'all' | 'rules' | 'self';
export type Quality = 'original' | 'cheap';
/** The workshop in the own yard, or the one that every city has. */
export type Workshop = 'own' | 'city';
/** A part to be replaced, and by what. */
export interface NewPart { part: CarePart; quality: Quality }
/** Takes so many minutes of the game. */
export interface Work { shop: Workshop; items: NewPart[]; price: number; minutes: number }
export interface PartCare { part: CarePart; percent: number; /** Until it matters. Null with "all", because the percent are only a picture then. */ kmLeft: number | null; /** What is in it now. */ quality?: Quality }
/** What a new part costs somewhere, how long that takes in minutes of the game, and how many km each kind lasts. */
export interface Job { minutes: number; original: { price: number; km: number }; cheap: { price: number; km: number } }
export interface Care {
  way: CareWay;
  /** Of all parts. With "all", it is only for the picture. */
  parts: PartCare[];
  /** The own one is first, in the city of its yard. It works only when the vehicle leaves from there. The other one is where the vehicle is, or where its trip ends. */
  shops: { id: Workshop; city: string; /** Less than usual, such as 12.5. With an own workshop, parts cost less in every city, too. */ percentOff: number; jobs: Partial<Record<CarePart, Job>> }[];
  /** Happens before the next departure. The price is the most that it can cost. */
  planned: Work | null;
  /** It stands in a city, so that somebody can begin at once. */
  canNow: boolean;
  /** What each way costs for 100 km. Only the first one is exact. */
  ways: Record<CareWay, number>;
  /** What a normal workshop wants to bring all parts to 80 %, when the player goes back to "all". */
  toAll: number;
  /** What selling pays now, and what it would pay with "all". Null for one that nobody can sell. */
  value?: { now: number; kept: number } | null;
  /** So many percent of the usual breakdowns do not happen, because the parts are good. 0 with "all". */
  breaksLess?: number;
  /** Whoever has just gone back to "all" can take that back until the next departure. Then the old parts and this money return. Otherwise null. */
  undo?: number | null;
  /** What the seller of a used vehicle has left out, in the words of a mechanic. The first repair of that part is a big one. */
  defect?: { part: CarePart; price: number; words: string } | null;
}
/** Replaces parts below so many percent, up to an amount for one visit. */
export interface CareRule { below: number; where: 'own' | 'any'; upTo: number }
export interface FleetCare {
  rule: CareRule;
  vehicles: { id: number; way: CareWay; /** What the player has to decide, the worst first. */ due: PartCare[]; /** Why the rule has not done it. */ why: 'price' | 'place' | null }[];
  /** What a normal workshop wants when everything is done for all vehicles again. */
  toAll: number;
}
export interface BookEntry { id: number; at: number; meters: number; /** Both are null where the book begins, after everything was done for the player. */ city: string | null; shop: Workshop | null; items: NewPart[]; price: number; /** Who wanted it. */ by: 'you' | 'rule' | 'change' }
export interface ServiceBook { entries: BookEntry[]; total: number; /** Null before the first km. */ per100Km: number | null; /** No part was ever driven for too long, which is good for a sale. */ isComplete: boolean; /** So far it still has to drive with own care, until a complete book is worth more. */ kmToBonus?: number; /** It had another life before, of which nobody knows. */ isOld: boolean }

export const getCare = (id: number) => request<Care>(`/api/trucks/${id}/care`);
export const getBook = (id: number) => request<ServiceBook>(`/api/trucks/${id}/book`);
export const setCare = (id: number, way: CareWay, price: number, key: string) => request<unknown>(`/api/vehicles/${id}/care`, { way, price, key });
/** @param isNow Otherwise it waits for the next departure. An empty list takes everything off again. */
export const planRepairs = (id: number, shop: Workshop, items: NewPart[], price: number, isNow: boolean, key: string) => request<unknown>(`/api/vehicles/${id}/repairs`, { shop, items, price, isNow, key });
export const getFleetCare = () => request<FleetCare>('/api/care');
/** The same way for every vehicle. */
export const setCareForAll = (way: CareWay, price: number, key: string) => request<unknown>('/api/care/all', { way, price, key });
export const setCareRule = (rule: CareRule) => request<unknown>('/api/care/rule', rule, 'PUT');

/** One line of a diary that leads to the report of the trip. */
interface LifeTrip { id: number; from: string; to: string; /** Null for an empty one. */ cargo: string | null; meters: number; arrivedAt: number }
interface Been { where: string; trips: number; firstAt: number }
/** A vehicle that the company had. */
export interface GoneTruck extends Pick<Truck, 'id' | 'number' | 'type' | 'model' | 'name' | 'look'> {
  plate: Plate | null;
  since: number;
  /** Null as long as the company has it. */
  goneAt: number | null;
  /** Null for one that went back to the dealer, too. */
  soldFor: number | null;
  /** For this company. */
  meters: number;
  /** What it had done before, for one from an ad. Years of the game. */
  before?: { meters: number; years: number } | null;
}
/** The diary of a vehicle, also of one that is gone. */
export interface Life extends GoneTruck {
  isInherited: boolean;
  trips: number;
  /** What the freight has paid, and the same without the costs of the trips. */
  income: number;
  profit: number;
  first: LifeTrip | null;
  longest: LifeTrip | null;
  /** 28 days of the game from this one on, counted from 0. */
  bestMonth: { day: number; profit: number; trips: number } | null;
  /** In the order of the first visit. */
  countries: Been[];
  cities: Been[];
  breakdowns: number;
  /** In game milliseconds. */
  workshopMs: number;
  badges: { km: number; at: number }[];
  nextBadge: { km: number; kmLeft: number } | null;
  showsFlags: boolean;
  /** Those that this vehicle was the first to drive. Missing on an older server. */
  greatRoads?: { id: string; at: number }[];
  ferries?: { ferry: string; trips: number; firstAt: number }[] | null;
}
export const getLife = (id: number) => request<Life>(`/api/trucks/${id}/life`);
export const getGoneTrucks = () => request<GoneTruck[]>('/api/trucks/gone');
export const setFlags = (id: number, isOn: boolean) => request<unknown>(`/api/vehicles/${id}/flags`, { isOn }, 'PUT');
export const setPlate = (of: PlateOf, id: number, text: string, price: number, key: string) => request<unknown>(of === 'car' ? '/api/car/plate' : `/api/${of}/${id}/plate`, { text, price, key });
export const getDealer = () => request<Prices>('/api/dealer');
export type How = 'buy' | 'lease';
export const getVehicle = (order: { model: VehicleId; how: How; name: string }, key: string) => request<{ id: number }>('/api/vehicles', { ...order, key });
export const sellVehicle = (id: number, key: string) => request<unknown>(`/api/vehicles/${id}/sell`, { key });
/** It stands in the home city at once. */
export const getTrailer = (order: { kind: TrailerKind; how: How }, key: string) => request<{ id: number }>('/api/trailers', { ...order, key });
export const sellTrailer = (id: number, key: string) => request<unknown>(`/api/trailers/${id}/sell`, { key });
export const returnTrailer = (id: number, key: string) => request<unknown>(`/api/trailers/${id}/return`, { key });
export const returnVehicle = (id: number, key: string) => request<unknown>(`/api/vehicles/${id}/return`, { key });
/** The name of a vehicle and everything that shows on it. */
export interface Dress { name: string; look: Look }
export const dressVehicle = (id: number, dress: Dress, key: string) => request<unknown>(`/api/vehicles/${id}/look`, { ...dress, key }, 'PUT');
export const getDressPrice = (id: number, dress: Dress) => request<{ price: number }>(`/api/vehicles/${id}/look/price`, dress);
/** Null takes the driver out. */
export const setDriver = (vehicleId: number, driverId: number | null) => request<unknown>(`/api/vehicles/${vehicleId}/driver`, { driverId }, 'PUT');

/** Mirrors drivers.go. */
export interface Person {
  id: number;
  name: string;
  age: number;
  /** Any number. Each one is another face, see people/faces.ts. */
  face: number;
  homeCity: string;
  wagePerHour: number;
}

export interface Driver extends Person {
  /** The player. */
  isOwner: boolean;
  canLeave: boolean;
  vehicleId: number | null;
  /** Where somebody without a vehicle is, otherwise null. */
  city: string | null;
  /** When the driver is at the vehicle. Null without one. */
  readyAt: number | null;
  /** Finished ones. */
  trips: number;
  /** What the company knows about the driver. */
  traits: { id: string; text: string }[];
}

export interface Applicant extends Person {
  words: string;
}

export interface People {
  drivers: Driver[];
  advert: { price: number; canPlace: boolean; /** Why not. */ why: string | null };
  applicants: Applicant[];
  /** Null when nobody waits. */
  applicantsUntil: number | null;
}

export const getPeople = () => request<People>('/api/people');
export const placeAdvert = (key: string) => request<unknown>('/api/adverts', { key });
export const hire = (applicantId: number, key: string) => request<{ id: number }>(`/api/applicants/${applicantId}/hire`, { key });
export const dismiss = (driverId: number, key: string) => request<unknown>(`/api/drivers/${driverId}/dismiss`, { key });

/** By these the dispatcher chooses a load. */
export interface Rules {
  /** The lowest pay in cents, over all km of the trip, also the empty ones, and after a penalty. */
  minPerKm: number;
  /** The longest empty drive to a load in another city. */
  maxEmptyKm: number;
  /** Also loads that go over the sea. Missing on an older server. */
  overSea?: boolean;
}

export interface Dispatcher {
  /** Null while nobody has the job. */
  person: {
    name: string;
    age: number;
    face: number;
    hiredAt: number;
    nextPayAt: number;
    /** Unpaid: they do not plan until the wage is paid. Waits: the player was away for a long time. */
    state: 'works' | 'unpaid' | 'waits';
  } | null;
  rules: Rules;
  limits: Record<'minPerKm' | 'maxEmptyKm', [lowest: number, highest: number]>;
  /** The wage is for some game days, and comes on top of an amount for each load that they book. */
  terms: { wage: number; everyDays: number; perLoad: number };
  canHire: boolean;
  /** Why not. */
  why: string | null;
  /** How many can work for the company. An office of level 2 has a second desk. Missing on a server from before yards. */
  desks?: number;
}

/** @param desk The first or the second one. Each has a person with rules of their own. */
export const getDispatcher = (desk = 1) => request<Dispatcher>(desk === 1 ? '/api/dispatcher' : `/api/dispatcher?desk=${desk}`);
/** Pays the first wage at once. */
const at = (desk: number) => (desk === 1 ? {} : { desk });
export const hireDispatcher = (key: string, desk = 1) => request<unknown>('/api/dispatcher/hire', { key, ...at(desk) });
export const dismissDispatcher = (key: string, desk = 1) => request<unknown>('/api/dispatcher/dismiss', { key, ...at(desk) });
export const setRules = (rules: Rules, desk = 1) => request<unknown>('/api/dispatcher/rules', { ...rules, ...at(desk) }, 'PUT');
/** Whether the dispatcher books the next loads of a truck. */
export const setPlanned = (vehicleId: number, isPlanned: boolean, desk = 1) => request<unknown>(`/api/vehicles/${vehicleId}/planned`, { isPlanned, ...at(desk) }, 'PUT');

// The own yards, see yards/.

/** A real place where a yard stands or can stand. */
export interface Site {
  id: string;
  /** Of the street or the area. */
  name: string;
  lon: number;
  lat: number;
  motorwayMinutes: number;
}

/** Money that comes back. The first entry counts that is not over yet, and the last one has no end. The amount can change while the page is open. */
export type Back = readonly { amount: number; until: number | null }[];

/** A vehicle in a museum, as everybody sees it. */
export interface Guest extends Pick<Truck, 'id' | 'name' | 'type' | 'model' | 'look'> { plate: Plate | null }
export interface Plot {
  /** Counted from 1. */
  plot: number;
  /** Null for a free one. A building that is new has level 0 until it is finished. */
  kind: BuildingKind | null;
  level: 0 | BuildingLevel;
  /** What is built there now. */
  site: { level: BuildingLevel; startedAt: number; endsAt: number; /** For stopping it. */ back: Back } | null;
  /** For tearing the building down. Null as long as no level is finished. */
  back: Back | null;
  /** Who stands in this museum, in the order of its stands, with null for a free one. Null for all other buildings, and missing on an older server. */
  guests?: (Guest | null)[] | null;
}
/** The tank of the fuel station in a yard. Amounts are in litres, and prices in cents for one. */
export interface YardFuel {
  litres: number;
  tank: number;
  /** So much can be ordered now. */
  room: number;
  /** What the fuel in it has cost on average. */
  price: number;
  ordered: { litres: number; price: number; arrivesAt: number } | null;
  /** What an order costs today, with the discount of the station, and until when. */
  offer: { price: number; until: number };
}
export interface Yard {
  id: number;
  city: string;
  size: YardSize;
  isHome: boolean;
  /** Null in a city for which the server knows no places. */
  site: Site | null;
  /** What another place in the same city costs, in cents. The first move of the yard at home is free. */
  movePrice: number;
  /** For giving it up with everything in it. Null for the one at home. */
  back: Back | null;
  /** It gets larger between these two moments. Both are null otherwise. */
  growsSince: number | null;
  growsUntil: number | null;
  /** The money did not reach for its costs, so the buildings do nothing for now. */
  isAsleep: boolean;
  look: YardLook;
  /** Everything that was bought for its looks, also what is put away. */
  owned: OwnedDecor;
  plots: Plot[];
  /** Null without a fuel station. */
  fuel: YardFuel | null;
  /** What all its buildings bring and cost until the next bill, in cents. */
  books: { earns: number; costs: number; nextAt: number };
}

/** What one level of a building costs and does. The numbers in `does` depend on the kind, see yards/words.ts. */
export interface LevelTerms {
  price: number;
  hours: number;
  /** Every so many game days, see `billDays`. */
  costs: number;
  does: Record<string, number>;
  /** Game days until it has paid for itself, with the vehicles that the company has today. An estimate. Null when nobody can say. */
  paysBackDays?: number | null;
}
interface SizeTerms {
  plots: number;
  truckPlaces: number;
  /** How many buildings can be built at the same time. */
  sites: number;
  /** The highest level, and how many of them fit. */
  allows: Record<BuildingKind, { level: BuildingLevel; count: number }>;
  /** To the next size. Null for the largest one. */
  grow: { price: number; hours: number } | null;
}
export interface YardCatalogue {
  sizes: Record<YardSize, SizeTerms>;
  buildings: Record<BuildingKind, LevelTerms[]>;
  billDays: number;
  /** What it costs to lease one more truck, and what that would bring in `billDays` game days. Null when nobody can say. Missing on an older server. */
  nextTruck?: { price: number; brings: number } | null;
  /** What a small yard in another city costs, and how much of what was paid comes back later. */
  land: { price: number; percentBack: number; /** What a move costs after the free one. */ move: number };
}

/** @param yard For which the buildings pay back. Without one, that is the yard at home. */
export const getYardCatalogue = (yard?: number) => request<YardCatalogue>(`/api/yard/catalogue${yard === undefined ? '' : `?yard=${yard}`}`);
/** A new building, or the next level of the one that is there. As with everything here that costs money, the price is the one that the player has seen. If it is another one by now, the server refuses, see Outdated. */
export const build = (yard: number, plot: number, kind: BuildingKind, price: number, key: string) => request<unknown>(`/api/yards/${yard}/build`, { plot, kind, price, key });
export const stopBuilding = (yard: number, plot: number, key: string) => request<{ amount: number }>(`/api/yards/${yard}/stop`, { plot, key });
export const tearDown = (yard: number, plot: number, key: string) => request<{ amount: number }>(`/api/yards/${yard}/tear-down`, { plot, key });
/** Where nobody has a yard yet. */
export const getFreeSites = (city: string) => request<Site[]>(`/api/cities/${encodeURIComponent(city)}/sites`);
export const buyYard = (city: string, siteId: string, price: number, key: string) => request<{ id: number }>('/api/yards', { city, siteId, price, key });
/** With everything in it, to a free place in the same city. */
export const moveYard = (yard: number, siteId: string, price: number, key: string) => request<unknown>(`/api/yards/${yard}/move`, { siteId, price, key });
export const growYard = (yard: number, price: number, key: string) => request<unknown>(`/api/yards/${yard}/grow`, { price, key });
export const leaveYard = (yard: number, key: string) => request<{ amount: number }>(`/api/yards/${yard}/leave`, { key });
/** @param price What the player has seen. If it is another one by now, the server refuses. */
export const dressYard = (yard: number, look: YardLook, price: number, key: string) => request<unknown>(`/api/yards/${yard}/look`, { look, price, key });
export const orderFuel = (yard: number, litres: number, price: number, key: string) => request<unknown>(`/api/yards/${yard}/fuel`, { litres, price, key });
/** Whether a vehicle gets its service when it leaves from a yard with a workshop. */
export const setService = (vehicle: number, isOn: boolean) => request<unknown>(`/api/trucks/${vehicle}/service`, { isOn });

/** What everybody sees of a yard: no numbers, no tank, and of a building site only how far it looks. */
export interface PublicYard {
  id: number;
  city: string;
  size: YardSize;
  isHome: boolean;
  site: Site | null;
  look: YardLook;
  plots: { plot: number; kind: BuildingKind | null; level: 0 | BuildingLevel; site: { level: BuildingLevel; step: SiteStep } | null; guests?: (Guest | null)[] | null }[];
  growth: SiteStep | null;
}
export const getYardsOf = (company: number) => request<{ name: string; yards: PublicYard[] }>(`/api/companies/${company}/yards`);

/** A yard of any company, as the map shows it. */
export interface YardOnMap {
  id: number;
  companyId: number;
  /** Of the company. */
  name: string;
  city: string;
  size: YardSize;
  site: Site;
  /** The main one and the second one of the company. */
  colours: [string, string];
  /** Something is built there now. */
  isBuilding: boolean;
}
export const getYardMap = () => request<YardOnMap[]>('/api/yards/map');

// Service trucks, see service/.

/** A service truck of a workshop. It has its own work and is no vehicle of the company. */
export interface ServiceTruck {
  id: number;
  yardId: number;
  companyId: number;
  companyName: string;
  name: string;
  city: string;
  plate?: Plate | null;
  /** Null for other companies, like the last three. */
  helpsOthers: boolean | null;
  /** Null while it stands in the yard. */
  job: ServiceJob | null;
  /** How many strangers it can still help today. */
  callsLeft: number | null;
  /** The next midnight of the game. */
  moreCallsAt: number | null;
  /** The same in words. */
  callsText: string | null;
}

/** It gets ready until `startsAt`, drives along the road until `thereAt`, works until `readyAt`, and drives the same road back until `backAt`. */
export interface ServiceJob {
  kind: 'own' | 'neighbour' | 'stranger';
  /** The one that is broken. Null for a stranger. */
  truckId: number | null;
  /** Of a stranger, such as "camper". */
  vehicle: string | null;
  cause: string;
  near: string;
  routeId: string;
  startsAt: number;
  thereAt: number;
  readyAt: number;
  backAt: number;
  /** What the owner gets, and what the drive costs. Null for other companies. */
  pays: number | null;
  costs: number | null;
}

/** Somebody stands beside the road and waits for help. */
export interface Call {
  id: number;
  yardId: number;
  cause: string;
  vehicle: string;
  near: string;
  lon: number;
  lat: number;
  routeId: string;
  /** Only there. */
  km: number;
  /** The same in the game. */
  driveMinutes: number;
  workMinutes: number;
  pays: number;
  /** Of the drive there and back. */
  costs: number;
  /** After that, somebody else helps. */
  until: number;
  /** Real milliseconds until a service truck is there that starts now. */
  takes: number;
}

export const takeCall = (call: number, serviceTruckId: number, key: string) => request<unknown>(`/api/calls/${call}`, { serviceTruckId, key });
/** What is missing stays as it is. */
export const setServiceTruck = (id: number, change: { name?: string; helpsOthers?: boolean }) => request<unknown>(`/api/service-trucks/${id}`, change);
