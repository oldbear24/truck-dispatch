import { request } from '../api';
import type { HomeLook, ThingId } from './decor/catalogue';

// The own flat and the private money of the player. Nobody else sees any of it. The forms are in own-home-contract.md, section 6.

/** What is bought for the home, and how often. It may also know things that this page does not. */
export type OwnedThings = Partial<Record<ThingId, number>>;
export interface Wage {
  /** With every bill, in cents. 0 is none. */
  amount: number;
  step: number;
  most: number;
  billsAYear: number;
  nextAt: number | null;
  /** From earlier bills. They are paid as soon as somebody looks in. */
  ready: number;
  /** Why the last one was not paid. Nobody owes it. */
  waits: 'money' | 'away' | null;
  /** What has to be left in the company after a wage: all of `due`, and `reserve`. */
  keeps: number;
  reserve: number;
  /** What the company has to pay in the next `days`. */
  due: { leases: number; people: number; buildings: number; debts: number; /** Fuel and tolls for trips that go on or are planned. */ trips?: number };
  /** Of the game. */
  days: number;
  /** Of the company. */
  balance: number;
  /** What the company has earned in the last 7 days of the game. Can be below 0. */
  lastWeek: number;
}
export interface HomeMoney {
  id: number;
  at: number;
  kind: 'wage' | 'things';
  amount: number;
  balance: number;
  things: Record<string, number>;
}
/** What the thing in the room does now, and what each level does, from none to 3. */
export interface Help {
  /** Minutes until one is rested in the home city. */
  bed: { level: number; minutes: number[] };
  /** Minutes that loading there takes less. */
  desk: { level: number; minutes: number[] };
  /** Less fuel and wear on trips that begin there. */
  kitchen: { level: number; percent: number[] };
}
export type HelpKind = keyof Help;
export interface Memory { id: string; at: number }
export type ModelKind = 'truck' | 'van' | 'train' | 'plane' | 'boat' | 'ship' | 'car';
export interface ModelMemory { kind: ModelKind; model: string; at: number }
export interface HomeMemories { letters: Memory[]; postcards: Memory[]; sights: Memory[]; badges: Memory[]; models: ModelMemory[] }
export interface OwnHome {
  kind: string;
  city: string;
  address: { id: string; name: string; lon: number; lat: number } | null;
  look: HomeLook;
  owned: OwnedThings;
  /** Private, in cents. */
  money: number;
  wage: Wage;
  /** The latest first. */
  statement: HomeMoney[];
  help: Help;
  memories: HomeMemories;
}

/** Null with an older server, which has no homes. */
export async function getHome(): Promise<OwnHome | null> {
  const res = await fetch('/api/home');
  return res.status === 404 ? null : request<OwnHome>('/api/home');
}
export const dressHome = (look: HomeLook, price: number, key: string) => request<unknown>('/api/home/look', { look, price, key });
export const chooseWage = (amount: number, key: string) => request<unknown>('/api/home/wage', { amount, key });
