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
}

/** What a place is made for. There is a symbol for each kind, see Icon.tsx. */
export type PlaceKind = 'port' | 'rail' | 'industrial' | 'warehouse' | 'market' | 'town' | 'customer';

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
}

export type StageKind = 'load' | 'drive' | 'break' | 'rest' | 'unload';

/** One drive of a trip. The next one follows without a pause. */
export interface Leg {
  /** The places are null for a trip from before cities had them. */
  fromPlace: string | null;
  toPlace: string | null;
  routeId: string;
  meters: number;
  /** Carries freight. */
  loaded: boolean;
}

export interface Segment {
  kind: StageKind;
  /** Index in the legs of the trip, also while the truck stands still. */
  leg: number;
  startsAt: number;
  endsAt: number;
  /** Driving time since the start of the leg. */
  driveFrom: number;
  driveTo: number;
}

export interface Trip {
  id: number;
  from: string;
  to: string;
  legs: Leg[];
  /** Of all legs. */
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
}

/** Says what a vehicle can carry. Every load is for one type. */
export type VehicleType = 'truck' | 'van';

/** A vehicle of any type. */
export interface Truck {
  id: number;
  /** Counts up within the company. */
  number: number;
  type: VehicleType;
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
}

/** A load that a truck on the road takes after its trip, as it looks from now. */
export interface NextLoad {
  freightId: number;
  from: string;
  to: string;
  legs: Leg[];
  cargo: string;
  tonnes: number;
  /** Of all legs. */
  meters: number;
  reward: number;
  /** The reward, less the penalty for a late delivery. */
  income: number;
  costs: Costs;
  profit: number;
  dueAt: number;
  departsAt: number;
  arrivesAt: number;
}

export interface Quote {
  from: string;
  to: string;
  legs: Leg[];
  /** Of all legs. */
  meters: number;
  departsAt: number;
  arrivesAt: number;
  segments: Segment[];
  /** What the customer pays, less the penalty for a late delivery. */
  income: number;
  penalty: number;
  costs: Costs;
  profit: number;
}

export type Cost = 'fuel' | 'tolls' | 'wages' | 'upkeep';
export type Costs = Record<Cost, number>;

/** An offer on the market. */
export interface Freight {
  id: number;
  /** No other type can take it. */
  vehicle: VehicleType;
  /** The first trip of a new company. Nobody else sees it. */
  training?: boolean;
  /** The disaster that this load helps against. */
  event?: DisasterKind | null;
  from: string;
  to: string;
  fromPlace: string;
  toPlace: string;
  cargo: string;
  tonnes: number;
  reward: number;
  /** With the load, without a short drive to it. */
  meters: number;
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
  /** Of all legs. */
  meters: number;
  departedAt: number;
  arrivedAt: number;
  /** After the penalty for a late delivery. */
  income: number;
  profit: number;
  late: boolean;
}

/** Explains the result of a finished trip. */
export interface TripReport extends TripSummary {
  legs: Leg[];
  segments: Segment[];
  /** Null when the truck drove empty. */
  reward: number | null;
  dueAt: number | null;
  /** In game milliseconds, because the penalty counts game hours. */
  lateBy: number;
  penalty: number;
  costs: Costs;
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
}

/** Take freight where it goes, or drive empty to a city. */
export type Order = { freight: Freight } | { to: string };

export interface Transaction {
  id: number;
  at: number;
  kind: 'capital' | 'freight' | 'trip_costs' | 'correction';
  /** Cities of the trip, if there was one. */
  from: string | null;
  to: string | null;
  amount: number;
  /** After this transaction. */
  balance: number;
  /** By account. Positive is a gain. */
  parts: Record<string, number>;
  /** Why an admin corrected the account, otherwise null. */
  reason: string | null;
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

/** The world has moved on, so trying the same again does not help. */
export class Refused extends Error {}

export async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('The server cannot be reached. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) throw new NotSignedIn('You are signed out. Reload the page and sign in again.');
  if (!res.ok) {
    const text = data?.error ? sentence(data.error) : `The server answered with error ${res.status}.`;
    throw res.status === 409 ? new Refused(text) : new Error(text);
  }
  return data as T;
}

const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;
const inBody = (o: Order) => ('freight' in o ? { freightId: o.freight.id } : o);

export const getWorld = () => request<World>('/api/world');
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
/** Only from cities where a truck of the player stands, or is on its way to. */
export const getMarket = () => request<Freight[]>('/api/market');
/** Only cities that were visited, the latest visit first. */
export const getNotebook = () => request<CityNotes[]>('/api/notebook');
export const getFinance = () => request<Finance>('/api/finance');
/** The latest finished trips, newest first, at most 50. */
export const getTrips = () => request<TripSummary[]>('/api/trips');
export const getTrip = (id: number) => request<TripReport>(`/api/trips/${id}`);
/** With isNext for a truck on the road, which would leave after its trip. */
export const getQuote = (truckId: number, order: Order, isNext = false) => request<Quote>('/api/quotes', { truckId, ...inBody(order), next: isNext });
export const sendTruck = (truckId: number, order: Order, key: string) => request<unknown>('/api/trips', { truckId, ...inBody(order), key });
export const bookNext = (truckId: number, freightId: number, key: string) => request<unknown>('/api/bookings', { truckId, freightId, key });
export const cancelNext = (truckId: number) => request<unknown>(`/api/bookings/${truckId}`, undefined, 'DELETE');

/** False while the server is still preparing the map after its first start. */
export const isMapReady = () => fetch('/tiles/region.pmtiles', { method: 'HEAD' }).then((r) => r.ok, () => false);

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
  /** Empty if only something else has changed. */
  trucks: Truck[];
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
      onMessage(JSON.parse(e.data), isFirst);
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

export type GoalId = 'delivery' | 'other_city' | 'next_load' | 'cities' | 'earnings';

/** Mirrors goals.go. One of the first things that a new player tries. It is done when now has reached of. */
export interface Goal { id: GoalId; now: number; of: number }

export const getGoals = () => request<Goal[]>('/api/goals');

/** What the company has received, the latest first. */
export const getLetters = () => request<Letter[]>('/api/letters');
export const readLetter = (id: string) => request<unknown>(`/api/letters/${id}/read`, {});
