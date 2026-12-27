import type { Visit } from './types';

export interface Page {
  city: string;
  visits: number;
  lastAt: number;
  /** What a truck usually finds, such as "mostly 1 or 2 loads". */
  loads: string;
  /** Average pay per kilometre in cents, or null if there was never a load. */
  perKm: number | null;
}

/** One page for every city that a truck has been to, the latest first. */
export function pagesOf(visits: Visit[]): Page[] {
  return [...new Set(visits.map((v) => v.city))].map((city): Page => {
    const list = visits.filter((v) => v.city === city);
    const paid = list.flatMap((v) => v.perKm ?? []);
    return {
      city, visits: list.length, lastAt: Math.max(...list.map((v) => v.at)), loads: usual(list.map((v) => v.loads)),
      perKm: paid.length ? paid.reduce((a, b) => a + b, 0) / paid.length : null,
    };
  }).sort((a, b) => b.lastAt - a.lastAt);
}

/** Leaves out the rarest numbers at both ends. */
function usual(counts: number[]): string {
  const sorted = counts.toSorted((a, b) => a - b);
  const skip = Math.floor(sorted.length / 4);
  const low = sorted[skip]!;
  const high = sorted[sorted.length - 1 - skip]!;
  const often = counts.length > 1 ? 'mostly ' : '';
  if (low === high) return `${often}${low === 0 ? 'no loads' : low === 1 ? '1 load' : `${low} loads`}`;
  return `${often}${low} ${high - low === 1 ? 'or' : 'to'} ${high} loads`;
}
