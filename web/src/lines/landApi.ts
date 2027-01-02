import { type Back, type LevelTerms, type Plot, request } from '../api';
import type { Owned, YardLook } from '../yard/decor/catalogue';
import type { YardSize } from '../yard/plan';
import type { BuildingLevel, SiteStep } from '../yard/plots';
import type { Line } from './api';

// Own land beside a terminal, an airport or a port. It has the forms of a yard, so the pages of a yard can show it. See 10.7 in the contract.

export const landKinds = ['crane', 'works', 'store', 'tank', 'office'] as const;
export type LandKind = (typeof landKinds)[number];

/** A place for a building: 'crane' and 'works' at the front, and the plots behind them from '1' on. */
export interface LandPlace extends Pick<Plot, 'level' | 'site' | 'back'> {
  place: string;
  /** A newer server may know more kinds. */
  kind: string | null;
  /** The numbers of the level that works now, as in the catalogue. Null at level 0. */
  does?: Record<string, number> | null;
  /** Only for an office: what hired trucks have cost less in the last so many game days. */
  saved?: { amount: number; days: number } | null;
}
/** What is kept for the own carriers. Amounts are in the unit of the line, and prices in cents for 100 of them. */
export interface LandTank {
  amount: number;
  size: number;
  price: number;
  room: number;
  ordered: { amount: number; price: number; arrivesAt: number } | null;
  offer: { price: number; until: number };
}
export interface Land {
  id: number;
  stop: string;
  size: YardSize;
  growsSince: number | null;
  growsUntil: number | null;
  isAsleep: boolean;
  look: YardLook;
  owned: Owned;
  places: LandPlace[];
  tank: LandTank | null;
  books: { earns: number; costs: number; nextAt: number };
  back: Back;
}
export interface LandCatalogue {
  sizes: Record<YardSize, { plots: number; sites: number; allows: Record<string, { level: BuildingLevel; count: number }>; grow: { price: number; hours: number } | null }>;
  buildings: Record<string, LevelTerms[]>;
  billDays: number;
  land: { price: number; percentBack: number };
}

/** Two lines can share a stop, and land belongs to one of them. */
export const getLandCatalogue = (stop: string, line: Line['id']) => request<LandCatalogue>(`/api/line-lands/catalogue?stop=${encodeURIComponent(stop)}&line=${encodeURIComponent(line)}`);
/** With everything here that costs money, the price is the one that the player has seen. If it is another one by now, the server refuses, see Outdated. */
export const buyLand = (line: Line['id'], stop: string, price: number, key: string) => request<{ id: number }>('/api/line-lands', { line, stop, price, key });
export const growLand = (land: number, price: number, key: string) => request<unknown>(`/api/line-lands/${land}/grow`, { price, key });
export const leaveLand = (land: number, key: string) => request<{ amount: number }>(`/api/line-lands/${land}/leave`, { key });
export const buildOn = (land: number, place: string, kind: string, price: number, key: string) => request<unknown>(`/api/line-lands/${land}/build`, { place, kind, price, key });
export const stopOn = (land: number, place: string, key: string) => request<{ amount: number }>(`/api/line-lands/${land}/stop`, { place, key });
export const tearDownOn = (land: number, place: string, key: string) => request<{ amount: number }>(`/api/line-lands/${land}/tear-down`, { place, key });
export const dressLand = (land: number, look: YardLook, price: number, key: string) => request<unknown>(`/api/line-lands/${land}/look`, { look, price, key });
export const orderEnergy = (land: number, amount: number, price: number, key: string) => request<unknown>(`/api/line-lands/${land}/tank`, { amount, price, key });

/** The land of any company, as the map shows it. Everybody sees what stands there, as with a yard. */
export interface PublicLand {
  id: number;
  stop: string;
  /** Missing as long as the server does not say it. Then it is the first line with this stop. */
  line?: Line['id'];
  companyId: number;
  /** Of the company. */
  name: string;
  colours: [string, string];
  size: YardSize;
  /** Missing as long as the server does not say it. */
  look?: YardLook;
  places: { place: string; kind: string | null; level: 0 | BuildingLevel; site: { level: BuildingLevel; step: SiteStep } | null }[];
}
export const getLandMap = () => request<PublicLand[]>('/api/line-lands/map');
