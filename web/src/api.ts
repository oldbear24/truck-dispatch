// Mirrors server/internal/game/views.go and freight.go. Times are real time in
// Unix milliseconds. Driving progress is in game milliseconds. Money is in euro
// cents.

export interface City {
  id: string;
  name: string;
  country: string;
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

export interface Segment {
  kind: StageKind;
  startsAt: number;
  endsAt: number;
  driveFrom: number;
  driveTo: number;
}

export interface Trip {
  id: number;
  from: string;
  to: string;
  routeId: number;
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

export interface Truck {
  id: number;
  /** Counts up within the company. */
  number: number;
  companyId: number;
  companyName: string;
  cityId: string | null;
  trip: Trip | null;
}

export interface Quote {
  from: string;
  to: string;
  routeId: number;
  meters: number;
  departsAt: number;
  arrivesAt: number;
  segments: Segment[];
  /** What the customer pays, less the penalty for a late delivery. */
  income: number;
  penalty: number;
  costs: Record<Cost, number>;
  profit: number;
}

export type Cost = 'fuel' | 'tolls' | 'wages' | 'upkeep';

/** An offer on the market. */
export interface Freight {
  id: number;
  from: string;
  to: string;
  cargo: string;
  tonnes: number;
  reward: number;
  meters: number;
  expiresAt: number;
  dueAt: number;
}

/** Take freight where it goes, or drive empty to a city. */
export type Order = { freight: Freight } | { to: string };

export interface Transaction {
  id: number;
  at: number;
  kind: 'capital' | 'freight' | 'trip_costs';
  /** Cities of the trip, if there was one. */
  from: string | null;
  to: string | null;
  amount: number;
  /** After this transaction. */
  balance: number;
  /** By account. Positive is a gain. */
  parts: Record<string, number>;
}

export interface Finance {
  balance: number;
  /** Newest first, at most 100. */
  transactions: Transaction[];
}

export interface Me {
  username: string;
  company: { id: number; name: string; homeCity: string };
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

async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
export const signUp = (form: SignUp) => request<Me>('/api/signup', form);
export const signIn = (username: string, password: string) => request<Me>('/api/signin', { username, password });
export const signOut = () => request<unknown>('/api/signout', {});
export const getRoute = (id: number) => request<RoutePoint[]>(`/api/routes/${id}`);
export const getMarket = () => request<Freight[]>('/api/market');
export const getFinance = () => request<Finance>('/api/finance');
export const getQuote = (truckId: number, order: Order) => request<Quote>('/api/quotes', { truckId, ...inBody(order) });
export const sendTruck = (truckId: number, order: Order, key: string) => request<unknown>('/api/trips', { truckId, ...inBody(order), key });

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
  trucks: Truck[];
}

/** Keeps a live connection open, reconnecting until the session has ended. */
export function connect(onMessage: (m: LiveMessage) => void, onStatus: (online: boolean) => void, onSignedOut: () => void): () => void {
  let socket: WebSocket | undefined;
  let timer: number | undefined;
  let delay = 1000;
  let closed = false;
  const open = () => {
    const url = new URL('/api/live', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    socket.onmessage = (e) => {
      delay = 1000;
      onStatus(true);
      onMessage(JSON.parse(e.data));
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
