// All rules for windows. Pure functions, so that they can be tested without a
// browser and moved to another client.

/** The part of the screen that windows may use. It starts at 0, 0. */
export interface Area { width: number; height: number }
export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Rect extends Point, Size {}
export type Side = 'left' | 'right';
/** Edges that a resize handle moves, such as "n" or "se". */
export type Edges = 'n' | 'e' | 's' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface Win {
  id: string;
  /** Where the player put it. A smaller screen shows it elsewhere, see frameOf. */
  rect: Rect;
  /** Set while the window fills one half of the screen. */
  side: Side | null;
  state: 'open' | 'minimised' | 'closed';
}

/** Every window that was ever opened. The last one is in front. */
export type Desk = readonly Win[];

export const smallest: Size = { width: 300, height: 200 };
const gap = 12;
const titleBar = 44;
/** A new window leaves at least this much of the map free, if it can. */
const mapStrip = 400;
/** How near the pointer must come to the edge of the screen to snap. */
const snapZone = 16;

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const isOpen = (w: Win) => w.state === 'open';
const change = (desk: Desk, id: string, part: Partial<Win>) => desk.map((w) => (w.id === id ? { ...w, ...part } : w));
const covers = (r: Rect, others: Rect[]) =>
  others.some((o) => o.x < r.x + r.width && r.x < o.x + o.width && o.y < r.y + r.height && r.y < o.y + o.height);
const framesOf = (desk: Desk, area: Area, ids: readonly string[]) => desk.filter((w) => isOpen(w) && ids.includes(w.id)).map((w) => frameOf(w, area));

/** Shrinks and moves a rectangle until all of it is on the screen. */
export function keepOnScreen(r: Rect, area: Area): Rect {
  const width = Math.min(Math.max(r.width, smallest.width), area.width);
  const height = Math.min(Math.max(r.height, smallest.height), area.height);
  return { width, height, x: clamp(r.x, 0, area.width - width), y: clamp(r.y, 0, area.height - height) };
}

/** Where a window is shown now. The player's own place is kept for a larger screen. */
export function frameOf(w: Win, area: Area): Rect {
  if (!w.side) return keepOnScreen(w.rect, area);
  const width = area.width / 2;
  return { x: w.side === 'left' ? 0 : width, y: 0, width, height: area.height };
}

export const inFront = (desk: Desk): Win | undefined => desk.findLast(isOpen);

/**
 * Opens a window, or brings back one that was used before, in its old place.
 * It avoids covering the spared windows if there is any other place for it.
 */
export function open(desk: Desk, id: string, size: Size, area: Area, spared: readonly string[] = []): Desk {
  const old = desk.find((w) => w.id === id);
  if (!old) return [...desk, { id, rect: place(desk, size, area, spared), side: null, state: 'open' }];
  const back = focus(change(desk, id, { state: 'open' }), id);
  if (isOpen(old) || !covers(frameOf(old, area), framesOf(desk, area, spared))) return back;
  return change(back, id, { side: null, rect: place(desk, old.rect, area, spared) });
}

export function focus(desk: Desk, id: string): Desk {
  const w = desk.find((k) => k.id === id);
  return !w || desk.at(-1) === w ? desk : [...desk.filter((k) => k !== w), w];
}

export const close = (desk: Desk, id: string): Desk => change(desk, id, { state: 'closed' });
export const minimise = (desk: Desk, id: string): Desk => change(desk, id, { state: 'minimised' });

/** Leaves only one window open, for screens with room for one. */
export const minimiseOthers = (desk: Desk, id?: string): Desk =>
  desk.map((w) => (isOpen(w) && w.id !== id ? { ...w, state: 'minimised' } : w));

/** Moves a window. One that filled half the screen gets its own size back. */
export function move(desk: Desk, id: string, to: Point, area: Area): Desk {
  const w = desk.find((k) => k.id === id);
  return w ? change(desk, id, { side: null, rect: keepOnScreen({ ...w.rect, ...to }, area) }) : desk;
}

/** Drags some edges of a window that had the given frame. The others stay where they are. */
export function resize(desk: Desk, id: string, edges: Edges, from: Rect, by: Point, area: Area): Desk {
  let { x, y, width, height } = from;
  const right = x + width;
  const bottom = y + height;
  if (edges.includes('e')) width = clamp(width + by.x, smallest.width, area.width - x);
  if (edges.includes('s')) height = clamp(height + by.y, smallest.height, area.height - y);
  if (edges.includes('w')) {
    x = clamp(x + by.x, 0, right - smallest.width);
    width = right - x;
  }
  if (edges.includes('n')) {
    y = clamp(y + by.y, 0, bottom - smallest.height);
    height = bottom - y;
  }
  return change(desk, id, { side: null, rect: keepOnScreen({ x, y, width, height }, area) });
}

export const snap = (desk: Desk, id: string, side: Side | null): Desk => change(desk, id, { side });

/** The half of the screen that a dragged window would fill if it were dropped here. */
export function snapAt(pointer: Point, area: Area): Side | null {
  if (pointer.x <= snapZone) return 'left';
  return pointer.x >= area.width - snapZone ? 'right' : null;
}

/** Puts the open windows in a column on each side, so that the map between them is free. */
export function tidyUp(desk: Desk, area: Area): Desk {
  const width = Math.min(clamp(area.width * 0.3, smallest.width, 420), area.width);
  const frames = desk.filter(isOpen).map((w) => ({ id: w.id, ...frameOf({ ...w, side: null }, area), at: frameOf(w, area) }));
  // Each window goes to the side that it is nearer to, as far as both sides stay even.
  frames.sort((a, b) => a.at.x + a.at.width / 2 - (b.at.x + b.at.width / 2) || a.at.y - b.at.y);
  const half = Math.ceil(frames.length / 2);
  const rects = new Map<string, Rect>();
  for (const [column, x] of [[frames.slice(0, half), gap], [frames.slice(half), area.width - gap - width]] as const) {
    column.sort((a, b) => a.at.y - b.at.y);
    const heights = share(column.map((f) => f.height), area.height - gap * (column.length + 1));
    let y = gap;
    column.forEach((f, i) => {
      const height = heights[i]!;
      const below = column.length - 1 - i;
      rects.set(f.id, keepOnScreen({ x, y, width, height }, area));
      // Windows that do not fit below each other overlap, with every title bar in sight.
      const last = area.height - gap - smallest.height - (below - 1) * titleBar;
      y = below ? Math.max(y + titleBar, Math.min(y + height + gap, last)) : y;
    });
  }
  return desk.map((w) => (rects.has(w.id) ? { ...w, side: null, rect: rects.get(w.id)! } : w));
}

/** Divides a height. Whoever wants less than an equal part leaves the rest to the others. */
function share(wanted: number[], total: number): number[] {
  const given = wanted.map(() => 0);
  let left = total;
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a]! - wanted[b]!);
  order.forEach((i, n) => {
    given[i] = Math.max(smallest.height, Math.min(wanted[i]!, left / (order.length - n)));
    left -= given[i]!;
  });
  return given;
}

/** Finds a free place for a new window beside the others. */
function place(desk: Desk, size: Size, area: Area, sparedIds: readonly string[]): Rect {
  const others = desk.filter(isOpen).map((w) => frameOf(w, area));
  const spared = framesOf(desk, area, sparedIds);
  const width = Math.min(size.width, area.width - 2 * gap);
  const columns = [gap, area.width - gap - width, ...others.flatMap((o) => [o.x + o.width + gap, o.x - gap - width])]
    .filter((x) => x >= gap && x + width <= area.width - gap);
  // A place for the full height is better than one for most of it.
  const free = [size.height, size.height * 0.7].flatMap((least) => columns.flatMap((x) => {
    const beside = others.filter((o) => o.x < x + width && x < o.x + o.width);
    return [gap, ...beside.map((o) => o.y + o.height + gap)]
      .map((y) => ({ x, y, width, height: Math.min(size.height, area.height - gap - y) }))
      .filter((r) => r.height >= least && !covers(r, beside));
  }));
  const leavesMap = (r: Rect) => {
    const strip = freeStrip([...others, r], area.width);
    return strip.right - strip.left >= Math.min(mapStrip, area.width / 3);
  };
  // Without such a place, on top of the window that was used longest ago, with its title bar in sight.
  const onTop = others.map((o) => {
    const x = o.x + o.width / 2 < area.width / 2 ? o.x : o.x + o.width - width;
    const y = o.y + titleBar;
    return keepOnScreen({ x, y, width, height: Math.min(size.height, area.height - gap - y) }, area);
  });
  return free.find(leavesMap) ?? onTop.find((r) => !covers(r, spared)) ?? (spared.length ? free[0] : undefined) ?? onTop[0] ??
    keepOnScreen({ x: gap, y: gap, ...size }, area);
}

/** The widest upright strip that no window covers. */
function freeStrip(frames: Rect[], width: number): { left: number; right: number } {
  let best = { left: 0, right: 0 };
  let left = 0;
  for (const f of [...frames, { x: width, width: 0 }].sort((a, b) => a.x - b.x)) {
    if (f.x - left > best.right - best.left) best = { left, right: f.x };
    left = Math.max(left, f.x + f.width);
  }
  return best;
}

/** The part of the map that the player can see, or all of it when too little is left. */
export function freeArea(desk: Desk, area: Area): { left: number; right: number } {
  const strip = freeStrip(desk.filter(isOpen).map((w) => frameOf(w, area)), area.width);
  return strip.right - strip.left >= 240 ? strip : { left: 0, right: area.width };
}

/** Reads a stored desk. Null if there is none or it cannot be used. */
export function restore(text: string | null, known: readonly string[]): Desk | null {
  try {
    const list: unknown = JSON.parse(text ?? 'null');
    if (!Array.isArray(list)) return null;
    const good = list.filter(isWin).filter((w) => known.includes(w.id));
    return good.filter((w, i) => good.findIndex((k) => k.id === w.id) === i);
  } catch {
    return null;
  }
}

function isWin(value: unknown): value is Win {
  const w = value as Win | null;
  return typeof w?.id === 'string' && (w.side === null || w.side === 'left' || w.side === 'right') &&
    ['open', 'minimised', 'closed'].includes(w.state) &&
    [w.rect?.x, w.rect?.y, w.rect?.width, w.rect?.height].every(Number.isFinite);
}
