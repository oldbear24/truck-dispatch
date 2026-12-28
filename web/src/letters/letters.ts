import type { Freight, Letter, Order, Truck } from '../api';
import { fitOf, isReadyFor } from '../fleet';

/** The letter that every new company gets. It leads to the training trip. */
export const firstLetter = 'start';

export type Part = { kind: 'greeting' | 'text' | 'name' | 'postscript'; text: string };

/** The parts of a letter, which has an empty line between its paragraphs. */
export function partsOf(text: string): Part[] {
  const all = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const postscript = all.findIndex((p) => p.startsWith('P.S.'));
  const name = (postscript < 0 ? all.length : postscript) - 1;
  return all.map((p, i): Part => ({
    kind: i === 0 && p.endsWith(',') ? 'greeting' : i > name ? 'postscript' : i === name && i > 0 && p.length < 40 ? 'name' : 'text', text: p,
  }));
}

export const unreadOf = (letters: Letter[]) => letters.filter((l) => !l.read);

/** What a new player could do first: open the letter, or drive the training trip that it is about. */
export type FirstStep = { kind: 'letter'; letter: Letter } | { kind: 'training'; load: Freight };

/** Null for everybody who has finished a trip, and when the truck is busy with something else. Nobody has to follow the steps. */
export function firstStep({ letters, hasTrips, offers, fleet }: { letters: Letter[]; hasTrips: boolean; offers: Freight[]; fleet: Truck[] }): FirstStep | null {
  if (hasTrips) return null;
  const letter = letters.find((l) => l.id === firstLetter);
  if (letter && !letter.read) return { kind: 'letter', letter };
  const load = offers.find((f) => f.training);
  const order: Order | undefined = load && { freight: load };
  return load && fleet.some((t) => isReadyFor(fitOf(t, order!))) ? { kind: 'training', load } : null;
}
