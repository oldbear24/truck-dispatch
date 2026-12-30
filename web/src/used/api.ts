// Ads for used trucks, as in used.go. Example data for them are in `dev/fakeUsed.ts`.
import { request, type Look, type VehicleType } from '../api';
import type { CarePart } from '../garage/catalogue/maintenance';
import type { VehicleId } from '../garage/catalogue/vehicles';
import type { Plate } from '../plates/plate';

export interface Seller { name: string; /** Null for more than one person. */ age: number | null; face: number }

/** What a mechanic has written down. Only the company that has paid for it gets it. */
export interface Findings {
  /** Percent for every part. */
  parts: Partial<Record<CarePart, number>>;
  /** What the mechanic writes when there is no such defect. */
  words: string | null;
  /** What it costs to make each worn part new, in a workshop of the city or the own one, and how many game minutes it takes. */
  repairs: { part: CarePart; price: number; minutes: number; /** What the mechanic writes about something that the seller has left out, such as "Worn out by the mountains." The first repair of this part is a big one, once. */ defect: string | null }[];
}

/** Whether the seller has taken an offer, has named another price, does not go down, or does not want to talk any more. */
export type Answer = 'takes' | 'counters' | 'stays' | 'ends';
export interface Line { /** Null for the first words of the seller. */ offer: number | null; answer: Answer | null; words: string }
export interface Talk {
  /** What the seller wants now. After `takes`, this is the agreed price. */
  price: number;
  offersLeft: number;
  state: 'open' | 'agreed' | 'over';
  lines: Line[];
}

/** An ad as everybody sees it. `check` and `talk` belong to the own company. */
export interface Ad {
  id: number;
  seller: Seller;
  headline: string;
  text: string;
  type: VehicleType;
  model: VehicleId;
  look: Look;
  plate: Plate | null;
  /** What one sees from outside: from 0 to 1, and in percent. */
  dirt: number;
  body: number;
  meters: number;
  /** In game years. */
  years: number;
  city: string;
  /** What stands in the ad. */
  price: number;
  /** The price of the same model at the dealer, new. */
  newPrice: number | null;
  /** What the dealer would pay right after the purchase, if nothing is wrong with it. It follows from what this company has to pay now. */
  dealerPays: number;
  until: number;
  check: { price: number; findings: Findings | null };
  talk: Talk | null;
}

export const getAds = () => request<Ad[]>('/api/used');
/** @param price What the player has seen. */
export const checkAd = (id: number, price: number, key: string) => request<Ad>(`/api/used/${id}/check`, { price, key });
/** The seller answers at once. An offer without an amount only begins the talk. */
export const talkTo = (id: number, offer: number | null, key: string) => request<Ad>(`/api/used/${id}/offer`, { offer, key });
export const buyUsed = (id: number, price: number, name: string, key: string) => request<{ id: number }>(`/api/used/${id}/buy`, { price, name, key });
