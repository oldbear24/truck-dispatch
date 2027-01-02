import { request } from '../api';
import type { Line } from './api';
import type { Role } from './roles';

export type { Role };

/** The people of the trains, planes and boats. Every carrier has seats, and in each one sits somebody of the company, or a hired person for that trip. */
export type Seat = 'driver1' | 'driver2' | 'captain' | 'firstOfficer' | 'skipper' | 'deckhand' | 'skipper2' | 'deckhand2' | 'master' | 'mate' | 'shipEngineer' | 'sailor' | 'sailor2';

interface Person { id: number; name: string; age: number; face: number; homeCity: string; role: Role; wagePerHour: number }
export interface Member extends Person {
  carrier: number | null;
  seat: Seat | 'pupil' | null;
  /** Where somebody without a carrier is. */
  city: string | null;
  /** On the way to the carrier by train until then. */
  readyAt: number | null;
  /** Too tired for another trip until then. */
  restedAt: number | null;
  trips: number;
  /** Finished trips with this carrier. */
  knows: number;
  /** That the company knows about. */
  traits: { id: string; text: string }[];
  /** Still learning. */
  lessons: { done: number; of: number } | null;
  /** The truck driver that this was, who can go back to the trucks. */
  wasDriver: number | null;
}
export interface CrewApplicant extends Person { words: string; until: number }
export interface CrewMessage { id: number; at: number; carrier: number; member: number; name: string; face: number; age: number; role: Role; kind: 'change' | 'night' | 'emergency' | 'hold' | 'shallow' | 'arrived'; text: string; isRead: boolean }
export interface Crew {
  members: Member[];
  applicants: CrewApplicant[];
  /** The newest first. */
  messages: CrewMessage[];
  adverts: { role: Role; line: Line['id']; price: number; canPlace: boolean; why: string | null }[];
  /** What truck drivers can learn. */
  school: { role: Role; line: Line['id']; price: number; trips: number; why: string | null; /** Truck drivers who have begun or finished this already, and so pay nothing. */ licensed?: number[] }[];
}
/** Who sits where. `member` is null for a hired person. */
export interface SeatOf { seat: Seat | 'pupil'; role: Role; member: number | null }
/** The same on a trip, with the person as it was then. */
export interface SeatOnTrip extends SeatOf { name: string | null; face: number | null; age: number | null }
export interface CrewQuote {
  /** `why` says why the own person of this seat cannot go, and `readyAt` when that is over. */
  seats: { seat: Seat | 'pupil'; role: Role; member: number | null; why: 'tired' | 'coming' | null; readyAt: number | null; hoursMs: number; price: number; hiredPrice: number }[];
  /** Less than with hired people only. */
  saves: number;
  /** From this departure on, all own people can go. Null if they can now, or if there are none. */
  ownAt: number | null;
  /** How long a boat lies at anchor. */
  atAnchorMs: number;
}

export const getCrew = () => request<Crew>('/api/crew');
export const placeCrewAdvert = (role: Role, price: number, key: string) => request<unknown>('/api/crew/adverts', { key, role, price });
export const hireMember = (applicant: number, key: string) => request<unknown>(`/api/crew/applicants/${applicant}`, { key });
export const readCrewMessages = (upTo: number) => request<unknown>('/api/crew/read', { upTo });
export const dismissMember = (member: number, key: string) => request<unknown>(`/api/crew/members/${member}/dismiss`, { key });
export const learnRole = (driver: number, role: Role, carrier: number, price: number, key: string) => request<unknown>(`/api/drivers/${driver}/learn`, { key, role, carrier, price });
export const setSeat = (carrier: number, seat: Seat, member: number | null, key: string) => request<unknown>(`/api/carriers/${carrier}/crew`, { key, seat, member });
