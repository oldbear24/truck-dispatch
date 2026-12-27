import { describe, expect, it } from 'vitest';
import {
  type Area, type Desk, type Rect, type Win, close, focus, frameOf, freeArea, inFront, keepOnScreen, minimise, minimiseOthers, move, open, resize,
  restore, snap, snapAt, tidyUp,
} from './windows';

const area: Area = { width: 1280, height: 650 };
const size = { width: 400, height: 500 };
const win = (id: string, rect: Partial<Rect> = {}, more: Partial<Win> = {}): Win =>
  ({ id, rect: { x: 100, y: 50, width: 400, height: 300, ...rect }, side: null, state: 'open', ...more });
const at = (desk: Desk, id: string) => frameOf(desk.find((w) => w.id === id)!, area);
const ids = (desk: Desk) => desk.map((w) => w.id).join();
const isInside = (r: Rect, a: Area) => r.x >= 0 && r.y >= 0 && r.x + r.width <= a.width && r.y + r.height <= a.height;
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('opening', () => {
  it('puts the first windows on both sides and leaves the map between them free', () => {
    const desk = open(open([], 'a', size, area), 'b', size, area);
    expect(at(desk, 'a').x).toBeLessThan(50);
    expect(at(desk, 'b').x + at(desk, 'b').width).toBeGreaterThan(area.width - 50);
    expect(overlap(at(desk, 'a'), at(desk, 'b'))).toBe(false);
  });

  it('uses the room next to a window on a large screen', () => {
    const large = { width: 1920, height: 1000 };
    let desk: Desk = [];
    for (const id of ['a', 'b', 'c']) desk = open(desk, id, size, large);
    const frames = desk.map((w) => frameOf(w, large));
    expect(frames.some((f, i) => frames.some((g, k) => k > i && overlap(f, g)))).toBe(false);
  });

  it('keeps the title bar of a covered window in sight when there is no room', () => {
    let desk: Desk = [];
    for (const id of ['a', 'b', 'c']) desk = open(desk, id, size, area);
    const [a, , c] = desk.map((w) => frameOf(w, area));
    expect(c!.y).toBeGreaterThanOrEqual(a!.y + 40);
    expect(isInside(c!, area)).toBe(true);
  });

  it('covers a spared window last', () => {
    const screen = { width: 1280, height: 644 }; // what the bar leaves of 1280 x 720
    const start = focus(open(open([], 'list', { width: 400, height: 640 }, screen), 'spared', { width: 380, height: 420 }, screen), 'list');
    const plan = { width: 400, height: 660 };
    const coversIt = (desk: Desk) => overlap(frameOf(desk.at(-1)!, screen), frameOf(desk.find((w) => w.id === 'spared')!, screen));
    const isGood = (desk: Desk) => !coversIt(open(desk, 'plan', plan, screen, ['spared']));

    expect(isGood(start)).toBe(true);
    expect(isGood(focus(start, 'spared'))).toBe(true);
    expect(isGood(minimise(start, 'list'))).toBe(true);
    expect(isGood(snap(snap(start, 'spared', 'left'), 'list', 'right'))).toBe(true);
    expect(isGood(snap(minimise(start, 'list'), 'spared', 'left'))).toBe(true);
    // Its old place counts only as long as nothing to spare is there.
    const before = close(open(start, 'plan', plan, screen, ['spared']), 'plan');
    expect(frameOf(open(before, 'plan', plan, screen, ['spared']).at(-1)!, screen)).toEqual(frameOf(before.at(-1)!, screen));
    expect(isGood(move(before, 'spared', { x: 0, y: 0 }, screen))).toBe(true);
    // There is no other place on a very narrow screen.
    const narrow = { width: 760, height: 500 };
    expect(isInside(frameOf(open(start, 'plan', plan, narrow, ['spared']).at(-1)!, narrow), narrow)).toBe(true);
  });

  it('brings a closed window back where it was, in front', () => {
    let desk: Desk = [win('a', { x: 321 }), win('b')];
    desk = open(close(desk, 'a'), 'a', size, area);
    expect(at(desk, 'a').x).toBe(321);
    expect(inFront(desk)?.id).toBe('a');
  });
});

describe('order', () => {
  it('brings a window to the front and changes nothing when it already is there', () => {
    const desk = focus([win('a'), win('b'), win('c')], 'a');
    expect(ids(desk)).toBe('b,c,a');
    expect(focus(desk, 'a')).toBe(desk);
    expect(focus(desk, 'nothing')).toBe(desk);
  });

  it('passes over minimised and closed windows', () => {
    const desk = minimise(close([win('a'), win('b'), win('c')], 'c'), 'b');
    expect(inFront(desk)?.id).toBe('a');
    expect(inFront(minimise(desk, 'a'))).toBeUndefined();
  });

  it('can leave one window or none', () => {
    const desk = [win('a'), win('b'), win('c', {}, { state: 'closed' })];
    expect(minimiseOthers(desk, 'a').map((w) => w.state)).toEqual(['open', 'minimised', 'closed']);
    expect(inFront(minimiseOthers(desk))).toBeUndefined();
  });
});

describe('moving and resizing', () => {
  it('never lets a window leave the screen', () => {
    for (const to of [{ x: -900, y: -900 }, { x: 9000, y: 9000 }]) expect(isInside(at(move([win('a')], 'a', to, area), 'a'), area)).toBe(true);
    expect(isInside(keepOnScreen({ x: 50, y: 50, width: 5000, height: 5000 }, area), area)).toBe(true);
  });

  it('shows every window on a small screen and remembers its place for a large one', () => {
    const w = win('a', { x: 800, y: 300 });
    const small = { width: 740, height: 400 };
    expect(isInside(frameOf(w, small), small)).toBe(true);
    expect(frameOf(w, area)).toEqual(w.rect);
  });

  it('keeps the opposite edge in place, also at the smallest and the largest size', () => {
    const from = win('a').rect;
    for (const x of [-9000, -40, 9000]) {
      const r = at(resize([win('a')], 'a', 'w', from, { x, y: 0 }, area), 'a');
      expect(r.x + r.width).toBe(from.x + from.width);
      expect(isInside(r, area)).toBe(true);
    }
    const r = at(resize([win('a')], 'a', 'se', from, { x: 9000, y: 9000 }, area), 'a');
    expect(r).toEqual({ x: 100, y: 50, width: 1180, height: 600 });
  });
});

describe('snapping', () => {
  it('knows the edges', () => {
    expect([3, 200, 1277].map((x) => snapAt({ x, y: 300 }, area))).toEqual(['left', null, 'right']);
  });

  it('fills half the screen and gives the old size back when moved away', () => {
    const desk = snap([win('a')], 'a', 'right');
    expect(at(desk, 'a')).toEqual({ x: 640, y: 0, width: 640, height: 650 });
    expect(at(move(desk, 'a', { x: 200, y: 20 }, area), 'a')).toEqual({ x: 200, y: 20, width: 400, height: 300 });
    expect(at(snap(desk, 'a', null), 'a')).toEqual(win('a').rect);
  });
});

describe('tidying up', () => {
  it('lets no windows overlap as long as they fit', () => {
    const desk = tidyUp(['a', 'b', 'c', 'd'].map((id) => win(id)), area);
    const frames = desk.map((w) => frameOf(w, area));
    expect(frames.every((f) => isInside(f, area))).toBe(true);
    expect(frames.some((f, i) => frames.some((g, k) => k > i && overlap(f, g)))).toBe(false);
    const free = freeArea(desk, area);
    expect(free.right - free.left).toBeGreaterThan(400);
  });

  it('keeps every title bar in sight when there are too many', () => {
    const low = { width: 1280, height: 420 };
    const desk = tidyUp(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => win(id)), low);
    for (const side of [0, 1]) {
      const tops = desk.map((w) => frameOf(w, low)).filter((f) => (f.x > 600 ? 1 : 0) === side).map((f) => f.y).sort((a, b) => a - b);
      expect(tops).toHaveLength(3);
      expect(tops[1]! - tops[0]!).toBeGreaterThanOrEqual(40);
      expect(tops[2]! - tops[1]!).toBeGreaterThanOrEqual(40);
    }
  });

  it('leaves each window on the side where it is and ignores the ones that are not open', () => {
    const desk = tidyUp([win('right', { x: 850 }), win('left', { x: 20 }), win('gone', { x: 555 }, { state: 'minimised' })], area);
    expect(at(desk, 'left').x).toBeLessThan(at(desk, 'right').x);
    expect(at(desk, 'gone').x).toBe(555);
  });
});

describe('the free part of the map', () => {
  it('is the widest strip between windows', () => {
    expect(freeArea([win('a', { x: 0 }), win('b', { x: 880 })], area)).toEqual({ left: 400, right: 880 });
    expect(freeArea([], area)).toEqual({ left: 0, right: 1280 });
  });

  it('is the whole map when windows cover it', () => {
    expect(freeArea(snap(snap([win('a'), win('b')], 'a', 'left'), 'b', 'right'), area)).toEqual({ left: 0, right: 1280 });
  });
});

describe('storing', () => {
  it('reads back what was written', () => {
    const desk = [win('a', {}, { side: 'left' }), win('b', {}, { state: 'closed' })];
    expect(restore(JSON.stringify(desk), ['a', 'b'])).toEqual(desk);
  });

  it('ignores what it does not know', () => {
    expect(restore(null, ['a'])).toBeNull();
    expect(restore('{"a":1}', ['a'])).toBeNull();
    expect(restore('not json', ['a'])).toBeNull();
    const broken = { ...win('a'), rect: { x: null } };
    expect(restore(JSON.stringify([broken, null, win('old'), win('b'), win('b')]), ['a', 'b'])).toEqual([win('b')]);
  });
});
