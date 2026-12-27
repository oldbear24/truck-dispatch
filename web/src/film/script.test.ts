import { describe, expect, it } from 'vitest';
import type { RoutePoint } from '../api';
import { flat } from '../drawing';
import type { LngLat } from '../map/style';
import type { Names } from '../names';
import type { Film, FilmTrip } from './api';
import { cameraOf, lensOf, mapView } from './camera';
import { captionTime, earnedAt, filmAt, popsOf, realAt, scriptOf, totalsOf } from './script';

const hour = 3_600_000;
const where: Record<string, LngLat> = { prague: [14.5, 50.1], hamburg: [10, 53.5], brno: [16.6, 49.2], kiel: [10.1, 54.3] };
const names: Names = { city: (id) => id[0]!.toUpperCase() + id.slice(1), place: () => undefined };
const cash = (cents: number) => `${cents / 100} EUR`;

let ids = 0;
const trip = (from: string, to: string, departs: number, takes: number, more: Partial<FilmTrip> = {}): FilmTrip => ({
  id: ++ids, truckNumber: 1, truckType: 'truck', truckName: 'Rosa', from, to, fromPlace: null, toPlace: null, cargo: 'steel', tonnes: 20, meters: 600_000,
  departedAt: departs * hour, arrivedAt: (departs + takes) * hour, income: 90_000, profit: 40_000, late: false, isFirstVisit: false,
  legs: [{ fromPlace: null, toPlace: null, routeId: `${from}-${to}`, meters: 600_000, loaded: true }],
  segments: [{ kind: 'drive', leg: 0, startsAt: departs * hour, endsAt: (departs + takes) * hour, driveFrom: 0, driveTo: 1000 }], ...more,
});

const film = (shown: FilmTrip[], more: Partial<Film> = {}): Film => ({
  season: 0, trips: shown.length, isOver: true, shown, vehicles: [],
  roads: Object.fromEntries(shown.map((t): [string, RoutePoint[]] => [`${t.from}-${t.to}`, [[...where[t.from]!, 0], [...where[t.to]!, 1000]]])), ...more,
});
const write = (f: Film) => scriptOf(f, 'prague', names, cash);

const week = film([
  trip('prague', 'hamburg', 0, 5, { isFirstVisit: true }), trip('hamburg', 'kiel', 5, 1, { profit: -3000, late: true, isFirstVisit: true }), trip('kiel', 'hamburg', 60, 1, { cargo: null, tonnes: null, profit: -9000 }),
  trip('hamburg', 'prague', 61, 5, { profit: 52_000 }), trip('prague', 'brno', 100, 3),
]);

describe('the pace of the film', () => {
  it('shows every moment of the trips once, in order', () => {
    const s = write(week);
    let before = -1;
    for (let t = s.from; t <= s.until; t += 50) {
      const real = realAt(s, t);
      expect(real).toBeGreaterThanOrEqual(before);
      before = real;
    }
    expect(realAt(s, 0)).toBe(0);
    expect(realAt(s, s.length)).toBe(103 * hour);
    for (const t of week.shown) expect(realAt(s, filmAt(s, t.arrivedAt))).toBeCloseTo(t.arrivedAt, -1);
  });

  it('is quick while nothing drives', () => {
    const s = write(week);
    expect(filmAt(s, 60 * hour) - filmAt(s, 6 * hour)).toBeLessThanOrEqual(450);
    expect(filmAt(s, 5 * hour) - filmAt(s, 0)).toBeGreaterThan(1000);
  });

  it('takes about half a minute at most, and also shows a single trip', () => {
    const many = Array.from({ length: 300 }, (_, i) => trip('prague', 'brno', i * 0.6, 0.4));
    const [one, all] = [write(film([trip('prague', 'brno', 0, 3)])), write(film(many))];
    expect(one.length).toBeGreaterThan(8000);
    expect(one.length).toBeLessThan(12_000);
    expect(all.length).toBeLessThan(30_000);
    expect(filmAt(all, 299.9 * hour) - filmAt(all, 0)).toBeGreaterThan(15_000);
  });
});

describe('what the film tells', () => {
  it('counts the money up to exactly the sum of the trips', () => {
    const s = write(week);
    expect(earnedAt(s, s.from)).toBe(0);
    expect(earnedAt(s, filmAt(s, 5 * hour) + 400)).toBe(40_000);
    expect(earnedAt(s, s.length)).toBe(totalsOf(week).cents);
    expect(totalsOf(week)).toEqual({ trips: 5, meters: 3_000_000, tonnes: 80, cities: 4, cents: 120_000, loads: 4, onTime: 3 });
  });

  it('never says two things at once', () => {
    const s = write(film(week.shown, { vehicles: [{ type: 'van', name: 'Greta', at: 5.1 * hour }] }));
    expect(s.captions.map((c) => c.text)).toContain('Greta joins you');
    s.captions.slice(1).forEach((c, i) => expect(c.at - s.captions[i]!.at).toBeGreaterThanOrEqual(captionTime));
  });

  it('gives the star to a new vehicle, or else to the best trip', () => {
    expect(write(week).star).toMatchObject({ city: 'prague', title: 'Hamburg to Prague', detail: 'Your best trip, 520 EUR' });
    expect(write(film(week.shown, { vehicles: [{ type: 'van', name: 'Greta', at: 70 * hour }] })).star).toMatchObject({ city: 'prague', title: 'Greta joined you' });
    expect(write(film([trip('prague', 'brno', 0, 3, { isFirstVisit: true })])).star?.detail).toBe('Your best trip, 400 EUR, and your first time there');
    expect(write(film([trip('prague', 'brno', 0, 3, { profit: -100 })])).star).toBeNull();
  });

  it('shows where a trip in one city has ended', () => {
    const s = write(film([trip('prague', 'prague', 0, 1), trip('prague', 'kiel', 2, 1, { profit: 100 })], { roads: { 'prague-prague': [[14.5, 50.1, 0], [14.7, 50.2, 1000]], 'prague-kiel': [[14.7, 50.2, 0], [10, 54, 1000]] } }));
    expect(s.arrivals.map((a) => a.place)).toEqual([[14.7, 50.2], undefined]);
    expect(s.star?.place).toEqual([14.7, 50.2]);
  });

  it('adds amounts that would cover each other', () => {
    const at = (time: number, city: string, cents: number) => ({ at: time, city, cents, trip: week.shown[0]! });
    expect(popsOf([at(0, 'kiel', 100), at(100, 'brno', 50), at(200, 'kiel', 30), at(5000, 'kiel', 7), at(9000, 'brno', 0)]))
      .toEqual([{ at: 0, city: 'kiel', cents: 130 }, { at: 100, city: 'brno', cents: 50 }, { at: 5000, city: 'kiel', cents: 7 }]);
  });
});

describe('the camera', () => {
  const s = write(week);
  const look = cameraOf(week, s, Object.values(where));
  const contains = (t: number, place: LngLat) => {
    const [f, p] = [look(t), flat(place)];
    const [x, y] = [1e-9, 1e-9];
    return p.x >= f.left - x && p.x <= f.right + x && p.y >= f.top - y && p.y <= f.bottom + y;
  };

  it('always has the roads in the picture that are in use', () => {
    for (let t = 0; t <= s.length; t += 37) {
      const real = realAt(s, t);
      for (const k of week.shown.filter((k) => t >= s.from && t <= s.until && k.departedAt <= real && k.arrivedAt >= real)) {
        expect(contains(t, where[k.from]!) && contains(t, where[k.to]!), `${k.from} to ${k.to} at ${t}`).toBe(true);
      }
    }
  });

  it('begins and ends with everything, and goes nearer in between', () => {
    const width = (t: number) => look(t).right - look(t).left;
    for (const t of [0, s.length]) for (const c of Object.values(where)) expect(contains(t, c)).toBe(true);
    const least = Math.min(...Array.from({ length: Math.floor(s.length / 100) }, (_, i) => width(i * 100)));
    expect(least).toBeLessThan(0.7 * width(0));
  });

  it('moves softly', () => {
    const size = look(0).right - look(0).left;
    for (let t = 0; t < s.length - 16; t += 16) expect(Math.abs(look(t + 16).left - look(t).left)).toBeLessThan(size * 0.02);
  });

  it('shows the same place on the map as in the drawing', () => {
    const [size, edge] = [{ width: 800, height: 600 }, { top: 100, right: 20, bottom: 60, left: 200 }];
    const lens = lensOf(look(0), size, edge);
    const { center, zoom } = mapView(lens, size);
    const c = flat(center);
    expect(c.x * lens.scale + lens.x).toBeCloseTo(400, 6);
    expect(c.y * lens.scale + lens.y).toBeCloseTo(300, 6);
    expect((512 * 2 ** zoom) / (2 * Math.PI)).toBeCloseTo(lens.scale, 6);
    for (const place of Object.values(where).map(flat)) {
      const [x, y] = [place.x * lens.scale + lens.x, place.y * lens.scale + lens.y];
      expect(x > 199 && x < 781 && y > 99 && y < 541).toBe(true);
    }
  });

  it('does not go too near when only a van drives in one city', () => {
    const local = film([trip('prague', 'prague', 0, 1)], { roads: { 'prague-prague': [[14.5, 50.1, 0], [14.52, 50.11, 1000]] } });
    const f = cameraOf(local, write(local), Object.values(where))(5000);
    expect(f.right - f.left).toBeCloseTo(0.007);
  });

  it('works without any road', () => {
    const bare = film(week.shown, { roads: {} });
    expect(cameraOf(bare, write(bare), Object.values(where))(3000).left).toBeCloseTo(flat(where.hamburg!).x);
  });
});
