// Mirrors the package admin and the admin files of the package game on the
// server. Money is in euro cents, and times are Unix milliseconds.
import { type Border, type City, type Closure, type Look, type News, type PublicYard, type Stop, type TrailerKind, type Trouble, type VehicleType, type World, request } from '../api';
import type { VehicleId } from '../garage/catalogue/vehicles';

export interface Place { id: string; name: string; kind: string }

export interface ServerState {
  /** Null if nobody knows. */
  version: string | null;
  startedAt: number;
  now: number;
  players: number;
  /** Seen in the last 24 hours. */
  playersToday: number;
  trucksOnTheRoad: number;
  databaseBytes: number;
  waitingEvents: WaitingEvents[];
  /** That the server still tries again, at most 50. */
  failedEvents: FailedEvent[];
  router: {
    answers: boolean; error: string | null; tookMs: number;
    /** Whether its map lacks a part that this version knows. Null if the server has not looked yet. */
    hasOldMap?: boolean | null;
    /** Names of the cities that wait for their part of the map. */
    notOpen?: string[];
  };
  backup: { lastAt: number | null; note: string };
}

export interface WaitingEvents {
  kind: string;
  count: number;
  /** By more than five minutes. */
  overdue: number;
  nextAt: number;
}

export interface FailedEvent {
  id: number;
  kind: string;
  about: { city?: string; tripId?: number; companyId?: number } | null;
  runAt: number;
  attempts: number;
  retryAt: number | null;
  error: string;
}

export interface Player {
  /** Of the account. */
  id: number;
  username: string;
  isAdmin: boolean;
  signedUpAt: number;
  /** Accurate to one hour, null if nobody knows. */
  lastVisitAt: number | null;
  hasRecoveryCode: boolean;
  /** Null if the player may sign in. */
  lock: { since: number; reason: string } | null;
  company: { id: number; name: string; homeCity: string };
  balance: number;
  trucks: PlayerTruck[];
  /** Missing on a server from before trailers. */
  trailers?: PlayerTrailer[];
  /** As every visitor sees them. Missing on an older server. */
  yards?: PublicYard[];
}

export interface PlayerTrailer {
  id: number;
  number: number;
  kind: TrailerKind;
  /** Null behind a truck. */
  city: string | null;
  /** The id of the truck that pulls it. */
  truck: number | null;
  isLeased: boolean;
}

export interface PlayerTruck {
  id: number;
  number: number;
  type: VehicleType;
  name: string;
  /** Null while on a trip, like the place. */
  city: string | null;
  place: string | null;
  trip: { from: string; to: string; fromPlace: string | null; toPlace: string | null; cargo: string | null; arrivesAt: number } | null;
  /** Has booked a load after the trip. */
  hasNext: boolean;
  /** Why it is stuck, null if all is well. */
  trouble: string | null;
  model: VehicleId;
  look: Look;
  /** The name, null when nobody drives it. */
  driver: string | null;
  isLeased: boolean;
  /** Where it stands at the road. Null in a city and on a trip. */
  stop?: Stop | null;
  /** Null without one and for vans. */
  trailer?: TrailerKind | null;
}

export interface PlayerPage {
  /** That match, also on other pages. */
  total: number;
  players: Player[];
}

/** An open offer. How many a city has, and how well they pay, tells something about it. */
export interface Offer {
  id: number;
  vehicle: VehicleType;
  from: string;
  to: string;
  fromPlace: string;
  toPlace: string;
  cargo: string;
  tonnes: number;
  trailer?: TrailerKind | null;
  /** Tonnes above the limit. */
  tooHeavy?: number;
  reward: number;
  meters: number;
  expiresAt: number;
  dueAt: number;
}

/** What is left out is chosen by the server. */
export interface NewOffer {
  from: string;
  to: string;
  cargo: string;
  fromPlace?: string;
  toPlace?: string;
  tonnes?: number;
  reward?: number;
  /** In game time. */
  openHours?: number;
}

export interface Price {
  name: string;
  unit: string;
  value: number;
  default: number;
  min: number;
  max: number;
}

export interface LogEntry {
  id: number;
  at: number;
  admin: string;
  action: string;
  subject: string;
  before: unknown;
  after: unknown;
  /** Empty if there was none. */
  reason: string;
  /** Could tell something about the character of a city, or what will happen. */
  spoiler: boolean;
}

/** What every action on a player's money or account needs. */
export interface Confirmation { adminPassword: string; reason: string }

/** The first place is the main one of the city. */
export const placesOf = (world: World, city: string): Place[] => (world.cities.find((c) => c.id === city) as (City & { places?: Place[] }) | undefined)?.places ?? [];

export const getServer = () => request<ServerState>('/api/admin/server');
/** The newest first, or those before an older one. */
export const getLog = (before = 0) => request<LogEntry[]>(`/api/admin/log?before=${before}`);
export const logPage = 100;

const search = (text: string, offset = 0) => request<PlayerPage>(`/api/admin/players?${new URLSearchParams({ search: text, offset: String(offset) })}`);

/** The first pages of the players with this text in the username or the company name. */
export async function findPlayers(text: string, pages: number): Promise<PlayerPage> {
  let found = await search(text);
  for (let page = 1; page < pages && found.players.length < found.total; page++) {
    const more = await search(text, found.players.length);
    if (more.players.length === 0) break;
    found = { total: more.total, players: [...found.players, ...more.players] };
  }
  return found;
}

/** The server knows players only by their names. After a reload the page does not know the name, and goes through all of them. */
export async function getPlayer(id: number, username?: string): Promise<Player | null> {
  const known = username === undefined ? undefined : (await search(username)).players.find((p) => p.id === id);
  if (known) return known;
  for (let offset = 0; ;) {
    const { total, players } = await search('', offset);
    const found = players.find((p) => p.id === id);
    if (found) return found;
    offset += players.length;
    if (players.length === 0 || offset >= total) return null;
  }
}

export const givePassword = (id: number, c: Confirmation) => request<{ password: string }>(`/api/admin/players/${id}/password`, c);
export const lockPlayer = (id: number, c: Confirmation) => request<Player>(`/api/admin/players/${id}/lock`, c);
export const unlockPlayer = (id: number, c: Confirmation) => request<Player>(`/api/admin/players/${id}/unlock`, c);
export const renameCompany = (id: number, name: string, reason: string) => request<Player>(`/api/admin/companies/${id}/name`, { name, reason });
/** Everything that is built in a yard is ready now, also new land. */
export const finishYard = (id: number, reason: string, key: string) => request<unknown>(`/api/admin/yards/${id}/finish`, { reason, key });
export const correctMoney = (id: number, amount: number, key: string, c: Confirmation) => request<Player>(`/api/admin/companies/${id}/money`, { ...c, amount, key });
export const moveTruck = (id: number, city: string, place: string, reason: string) => request<Player>(`/api/admin/trucks/${id}/move`, { city, place, reason });
/** Takes away what others should not read or see on a vehicle. */
export const resetVehicle = (id: number, what: { name: boolean; sign: boolean; look: boolean }, reason: string) => request<Player>(`/api/admin/trucks/${id}/reset`, { ...what, reason });

/** The vehicle gets a usual plate again. Every text is there only once in the whole game, so it is enough. */
export const resetPlate = (text: string, reason: string) => request<Player>('/api/admin/plates/reset', { text, reason });

export const getOffers = (city: string) => request<{ spoiler: string; offers: Offer[] }>(`/api/admin/freight?${new URLSearchParams({ city })}`);
export const addOffer = (offer: NewOffer, reason: string, key: string) => request<unknown>('/api/admin/freight', { ...offer, reason, key });
export const removeOffer = (id: number, reason: string) => request<unknown>(`/api/admin/freight/${id}/remove`, { reason });

export const getPrices = () => request<Price[]>('/api/admin/prices');
/** Null goes back to the usual value. */
export const changePrices = (changes: Record<string, number | null>, reason: string) => request<Price[]>('/api/admin/prices', { changes, reason });

/** An event that is announced, on, or over. The owner plays too, so the server does not say here what it has planned. */
export interface AdminEvent {
  id: number;
  kind: string;
  state: 'warning' | 'active' | 'recovery' | 'over';
  cities: string[];
  startsAt: number;
  /** Null while only the server knows it, like the next one. */
  endsAt: number | null;
  /** When the region has recovered. */
  overAt: number | null;
  goalTonnes: number;
  tonnes: number;
  helpers: { company: string; tonnes: number }[];
}

/** The newest first. */
export const getEvents = () => request<AdminEvent[]>('/api/admin/events');
/** Without a number of days, only the server knows how long it lasts. */
export const startEvent = (event: { kind: string; hasWarning: boolean; days: number | null }, reason: string, key: string) =>
  request<AdminEvent[]>('/api/admin/events', { ...event, reason, key });
export const endEvent = (id: number, endsAt: number, reason: string) => request<AdminEvent[]>(`/api/admin/events/${id}/end`, { endsAt, reason });
export const getAdminBorders = () => request<Border[]>('/api/admin/borders');
/** The cities send for material at once. */
export const startBorder = (region: string, reason: string) => request<Border[]>(`/api/admin/borders/${region}/start`, { reason });
export const setBorderGoal = (region: string, goalTonnes: number, reason: string) => request<Border[]>(`/api/admin/borders/${region}/goal`, { goalTonnes, reason });
export const openBorder = (region: string, reason: string) => request<Border[]>(`/api/admin/borders/${region}/open`, { reason });
export const stopEvent = (id: number, reason: string) => request<AdminEvent[]>(`/api/admin/events/${id}/stop`, { reason });

/** Something on a road. */
export type AdminTrouble = Trouble & { byAdmin: boolean };
/** What is on the roads now, and what an admin can start. */
export const getTroubles = () => request<{ now: AdminTrouble[]; kinds: string[] }>('/api/admin/troubles');
/** The hours and minutes are in the game. The server looks for a busy road near the city. */
export const startTrouble = (trouble: { kind: string; city: string; hours: number; delayMinutes: number }, key: string) => request<unknown>('/api/admin/troubles', { ...trouble, key });
export const endTrouble = (id: number, key: string) => request<unknown>(`/api/admin/troubles/${id}/end`, { key });

/** A stop that is closed now. */
export type AdminClosure = Closure & { byAdmin: boolean };
/** What is closed now, and the reasons that an admin can choose. */
export const getAdminClosures = () => request<{ now: AdminClosure[]; reasons: string[] }>('/api/admin/closures');
/** The hours are in the game. The server looks for a busy stop near the city. */
export const closeStop = (closure: { reason: string; city: string; hours: number }, key: string) => request<unknown>('/api/admin/closures', { ...closure, key });
export const openStop = (id: number, key: string) => request<unknown>(`/api/admin/closures/${id}/end`, { key });

/** Also what no player can see yet. */
export const getPlannedNews = () => request<News[]>('/api/admin/news');
/** It starts now with 0, and without an end it stays until an admin removes it. */
export const announce = (text: string, startsAt: number, endsAt: number | null, reason: string, key: string) =>
  request<News[]>('/api/admin/news', { text, startsAt, endsAt, reason, key });
export const removeNews = (id: number, reason: string) => request<News[]>(`/api/admin/news/${id}/remove`, { reason });
