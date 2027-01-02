import { clock, duration, money, plural } from '../format';
import type { Line } from './api';
import type { Crew, CrewQuote, Member, Role, Seat } from './crewApi';
import { nameOf } from './words';

export const roleName: Record<Role, string> = { engineDriver: 'Engine driver', captain: 'Captain', firstOfficer: 'First officer', skipper: 'Skipper', deckhand: 'Deckhand', master: 'Captain of a ship', mate: 'First mate', shipEngineer: 'Ship engineer', sailor: 'Sailor' };
export const lowRole = (role: Role): string => roleName[role].toLowerCase();
export const withArticle = (role: Role): string => `${role === 'engineDriver' ? 'an' : 'a'} ${lowRole(role)}`;

export const seatName: Record<Seat | 'pupil', string> = {
  driver1: 'First half of the way', driver2: 'Second half of the way', captain: 'Captain', firstOfficer: 'First officer',
  skipper: 'Skipper', deckhand: 'Deckhand', skipper2: 'Skipper of the second crew', deckhand2: 'Deckhand of the second crew',
  master: 'Captain', mate: 'First mate', shipEngineer: 'Engineer', sailor: 'First sailor', sailor2: 'Second sailor', pupil: 'Learns beside the others',
};

/** What somebody does now. */
export function memberState(m: Member, line: Line | undefined, now: number, cityName: (id: string) => string): string {
  const carrier = line?.carriers.find((c) => c.id === m.carrier);
  if (!line || !carrier) return m.city ? `Free, in ${cityName(m.city)}` : 'Free';
  const name = nameOf(line.kind, carrier);
  if (m.readyAt !== null && m.readyAt > now) return `On the way to ${name}, there at ${clock(m.readyAt)}`;
  if (m.seat === 'pupil') return `Learns on ${name}${m.lessons ? `, ${m.lessons.done} of ${plural(m.lessons.of, 'trip')}` : ''}`;
  if (carrier.trip?.state === 'underway') return `On the way with ${name}`;
  if (m.restedAt !== null && m.restedAt > now) return `Rests until ${clock(m.restedAt)}. Works on ${name}`;
  return `Works on ${name}`;
}

/** Those who can sit in a seat: of the right job, and not learning any more. Whoever is free comes first. */
export const fitting = ({ members }: Pick<Crew, 'members'>, role: Role): Member[] =>
  members.filter((m) => m.role === role && m.seat !== 'pupil' && m.lessons === null).sort((a, b) => Number(a.carrier !== null) - Number(b.carrier !== null) || a.name.localeCompare(b.name));

/** One seat in a plan: who sits there and what that costs. `isBad` if the own person cannot go. */
export function seatText({ member, why, readyAt, price }: CrewQuote['seats'][number], owner: Pick<Member, 'name'> | undefined): { text: string; isBad: boolean } {
  const own = owner?.name ?? 'Your own person';
  if (why) {
    const when = readyAt === null ? '' : clock(readyAt);
    const state = why === 'tired' ? `is too tired${when && ` until ${when}`}` : `is not there ${when ? `before ${when}` : 'yet'}`;
    return { isBad: true, text: `${own} ${state}. A hired person goes instead, for ${money(price)}` };
  }
  return { isBad: false, text: member === null ? `A hired person, ${money(price)}` : `${own}, ${money(price)}` };
}

/** What own people are worth on this trip. Undefined if nobody of the company goes. */
export const savesText = ({ saves }: Pick<CrewQuote, 'saves'>): string | undefined =>
  (saves > 0 ? `Your own people make this trip ${money(saves)} cheaper.` : saves < 0 ? `Your own people make this trip ${money(-saves)} dearer.` : undefined);

/** The two ways of a boat through the night, each with what the server says about it. */
export const nightText = (isAtAnchor: boolean, atAnchorMs: number): string =>
  (isAtAnchor ? `The first crew does everything, and sleeps from 21:00 to 07:00.${atAnchorMs > 0 ? ` The boat lies at anchor for ${duration(atAnchorMs)}.` : ''}` : 'With a second crew, it goes on day and night.');

/** Small headings in the list of all people. Pilots stand together, and so does the crew of a boat. */
export const groupsOf: readonly { name: string; roles: readonly Role[] }[] = [
  { name: 'Engine drivers', roles: ['engineDriver'] }, { name: 'Pilots', roles: ['captain', 'firstOfficer'] }, { name: 'Boat crew', roles: ['skipper', 'deckhand'] }, { name: 'Ship crew', roles: ['master', 'mate', 'shipEngineer', 'sailor'] },
];
/** Where somebody of this job sits. */
const seatsOf: Record<Role, readonly Seat[]> = { engineDriver: ['driver1', 'driver2'], captain: ['captain'], firstOfficer: ['firstOfficer'], skipper: ['skipper', 'skipper2'], deckhand: ['deckhand', 'deckhand2'], master: ['master'], mate: ['mate'], shipEngineer: ['shipEngineer'], sailor: ['sailor', 'sailor2'] };
const kindOfRole: Record<Role, Line['kind']> = { engineDriver: 'train', captain: 'plane', firstOfficer: 'plane', skipper: 'boat', deckhand: 'boat', master: 'ship', mate: 'ship', shipEngineer: 'ship', sailor: 'ship' };
/** The lines on which somebody of this job can work, those with own ones first. */
export const linesOfRole = (lines: readonly Line[], role: Role): Line[] =>
  lines.filter((l) => l.kind === kindOfRole[role]).sort((a, b) => Number(b.carriers.length > 0) - Number(a.carriers.length > 0));
/** The line on which somebody works now. Whoever is free gets the first one. */
export const lineOfMember = (lines: readonly Line[], { role, carrier }: Pick<Member, 'role' | 'carrier'>): Line | undefined => {
  const all = linesOfRole(lines, role);
  return all.find((l) => l.carriers.some((c) => c.id === carrier)) ?? all[0];
};

/** Seats with a hired person, on carriers that stand without a plan. Somebody who is free can take one. */
export const freeSeats = (lines: readonly Line[], role: Role): { carrier: Line['carriers'][number]; seat: Seat }[] =>
  lines.flatMap((l) => l.carriers).flatMap((carrier) => (carrier.trip ? [] : seatsOf[role].flatMap((seat) => (carrier.crew?.some((s) => s.seat === seat && s.member === null) ? [{ carrier, seat }] : []))));

/** What stands on the paper in the canteens. */
export const advertText: Record<Role, string> = {
  engineDriver: 'Long trains, quiet nights, and a flask of coffee that is always full. Wages by the hour, always on time.',
  captain: 'A small airline with a big heart. Good views every day. Wages by the hour, always on time.',
  firstOfficer: 'The seat on the right, and one day the one on the left. Wages by the hour, always on time.',
  skipper: 'A river, a boat, and nobody in a hurry. Wages by the hour, always on time.',
  deckhand: 'Fresh air, strong ropes, and soup at noon. Wages by the hour, always on time.',
  master: 'A real ship, the Baltic Sea, and a chair that turns. Wages by the hour, always on time.',
  mate: 'The night watch, the stars, and the best coffee on board. Wages by the hour, always on time.',
  shipEngineer: 'It is warm down there, and one always knows where one is needed. Wages by the hour, always on time.',
  sailor: 'Salt on the face, paint on the hands, and a bed that rocks. Wages by the hour, always on time.',
};

/** What the crews have said, and nobody has read yet. */
export const unread = (crew: Pick<Crew, 'messages'> | null): number => crew?.messages.filter((m) => !m.isRead).length ?? 0;
