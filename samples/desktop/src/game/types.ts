// The same shapes as in web/src/api.ts. The sample has no server, so all times
// are game time in milliseconds. Money is in euro cents.

export interface City {
  id: string;
  name: string;
  country: string;
  lon: number;
  lat: number;
}

export type StageKind = 'load' | 'drive' | 'break' | 'rest' | 'unload';

export interface Segment {
  kind: StageKind;
  startsAt: number;
  endsAt: number;
  driveFrom: number;
  driveTo: number;
}

/** Longitude, latitude, and the driving time needed to get there. */
export type RoutePoint = [lon: number, lat: number, driven: number];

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

export interface Trip {
  id: number;
  from: string;
  to: string;
  meters: number;
  departedAt: number;
  arrivesAt: number;
  segments: Segment[];
  /** Null when the truck drives empty. */
  freight: Freight | null;
}

export interface Truck {
  id: number;
  /** Counts up within the company. */
  number: number;
  companyId: number;
  companyName: string;
  cityId: string | null;
  trip: Trip | null;
  /** Taken for when the current trip ends. */
  next: Freight | null;
}

export type Cost = 'fuel' | 'tolls' | 'wages' | 'upkeep';

export interface Quote {
  meters: number;
  departsAt: number;
  arrivesAt: number;
  segments: Segment[];
  penalty: number;
  costs: Record<Cost, number>;
  profit: number;
}

export interface Transaction {
  id: number;
  at: number;
  kind: 'capital' | 'freight' | 'trip_costs';
  from: string | null;
  to: string | null;
  amount: number;
  /** After this transaction. */
  balance: number;
  parts: Partial<Record<Cost, number>>;
}

/** What a truck of the player found when it came to a city. */
export interface Visit {
  city: string;
  at: number;
  /** Number of offers. */
  loads: number;
  /** Their average pay per kilometre in cents, or null without offers. */
  perKm: number | null;
}

export interface NewsItem {
  id: number;
  at: number;
  kind: 'sent' | 'delivered' | 'arrived' | 'market';
  companyId: number | null;
  /** Number of the truck, if one is involved. */
  truck: number | null;
  /** Where it happened. */
  city: string;
  text: string;
  /** What the player's bank account gained or lost. */
  amount: number | null;
}
