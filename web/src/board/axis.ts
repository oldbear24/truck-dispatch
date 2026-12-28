// The time axis of the board. It is in real time, like every clock of the page.
export const hour = 3_600_000;

export interface Axis {
  start: number;
  end: number;
  /** The width of an hour in pixels. */
  perHour: number;
}

/** So far the board reaches at least, and so much free time it shows after the last plan. */
const least = 12 * hour;
const spare = 4 * hour;

/** A moment in the local time of the player, at the start of its hour. */
const fullHour = (t: number) => new Date(t).setMinutes(0, 0, 0);

/** @param ends When each vehicle has done everything that is planned. */
export function axisFor(ends: number[], now: number, perHour: number): Axis {
  return { start: fullHour(now - hour / 2), end: fullHour(Math.max(now + least, ...ends.map((e) => e + spare))) + hour, perHour };
}

export const widthOf = (axis: Axis, ms: number) => (ms / hour) * axis.perHour;
export const xOf = (axis: Axis, t: number) => widthOf(axis, t - axis.start);
export const timeAt = (axis: Axis, x: number) => axis.start + (x / axis.perHour) * hour;

const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
/** A label needs about this many pixels. */
const labelWidth = 44;

export interface Mark { at: number; text: string; isDay: boolean }

/** The full hours that have a label, without crowding. Midnight has the name of the day that begins. */
export function marksOf({ start, end, perHour }: Axis): Mark[] {
  const step = [1, 2, 3, 6, 12].find((s) => s * perHour >= labelWidth) ?? 24;
  const marks: Mark[] = [];
  for (let at = start; at < end; at += hour) {
    const h = new Date(at).getHours();
    if (h % step === 0) marks.push({ at, text: h === 0 ? weekday.format(at) : `${String(h).padStart(2, '0')}:00`, isDay: h === 0 });
  }
  return marks;
}

/** The widths of an hour that the player can choose. Van trips are short, and trucks can be planned for days. */
export const zooms = [24, 48, 76, 130, 220] as const;

const edge = 56;
const fastest = 18;

/**
 * How far the board scrolls in one frame while something is dragged near one of its edges. It is 0 in the middle.
 * @param moved How far it was dragged so far. Without a move towards the edge, nothing scrolls, because many loads lie there.
 */
export function pushAt(at: number, from: number, to: number, moved: number): number {
  const before = from + edge - at;
  const behind = at - (to - edge);
  if (before > 0 && moved < 0) return -Math.min(1, before / edge) * fastest;
  if (behind > 0 && moved > 0) return Math.min(1, behind / edge) * fastest;
  return 0;
}
