import type { City, VehicleType } from '../api';
import { type Label, type Point, flat, labelsThatFit } from '../drawing';
import { roundChange } from '../format';
import type { LngLat } from '../map/style';
import { type Roads, positionAt, splitTrip, waysOf } from '../progress';
import { signShapes } from '../TruckSign';
import type { Film, FilmTrip } from './api';
import type { Edge, Lens, Size } from './camera';
import { type Pop, type Script, filmAt, popTime, popsOf, realAt } from './script';

/** Milliseconds of the film. */
const ringTime = 700;
const fadeTime = 250;
const coolsIn = 600;

const plate = '"Sofia Sans Semi Condensed Variable", "Sofia Sans Variable", system-ui, sans-serif';

interface Running { trip: FilmTrip; from: number; until: number }
interface Worn { path: Path2D; at: number[] }
interface Spot { city: City; at: Point; since: number; visits: number }

/** Paints one moment of a film above the map. The same moment always looks the same. */
export class Painter {
  private roads: Roads;
  private running: Running[];
  /** By route, with the times at which a trip on it ended. A way with a detour stands for itself. */
  private worn = new Map<string, Worn>();
  private spots: Spot[] = [];
  private others: Point[] = [];
  private pops: Pop[];
  private names = new Map<string, { isShown: boolean; since: number }>();
  private last = -Infinity;
  private color: (name: string) => string;

  constructor(film: Film, private script: Script, private cities: ReadonlyMap<string, City>) {
    this.roads = new Map(Object.entries(film.roads));
    this.running = film.shown.map((trip) => ({ trip, from: filmAt(script, trip.departedAt), until: filmAt(script, trip.arrivedAt) }));
    this.pops = popsOf(script.arrivals);
    const seen = new Map<string, Spot>();
    const see = (id: string, since: number, visits: number) => {
      const city = cities.get(id);
      if (!city) return;
      const spot = seen.get(id) ?? { city, at: flat([city.lon, city.lat]), since, visits: 0 };
      seen.set(id, { ...spot, since: Math.min(spot.since, since), visits: spot.visits + visits });
    };
    for (const { trip, from, until } of this.running) {
      see(trip.from, from, 0);
      see(trip.to, until, 1);
      const ways = waysOf(trip, this.roads);
      trip.legs.forEach(({ routeId }, i) => {
        if (!ways[i]!.length) return;
        const key = trip.segments.some((s) => s.leg === i && s.detour != null) || trip.legs[i]!.untilMs !== undefined ? `${trip.id}/${i}` : routeId;
        const worn = this.worn.get(key) ?? { path: pathOf(ways[i]!.map(flat)), at: [] };
        worn.at.push(until);
        this.worn.set(key, worn);
      });
    }
    if (script.star) see(script.star.city, script.star.at, 0);
    this.spots = [...seen.values()].sort((a, b) => b.visits - a.visits);
    this.others = [...cities.values()].filter((c) => !seen.has(c.id)).map((c) => flat([c.lon, c.lat]));
    const style = getComputedStyle(document.documentElement);
    const known = new Map<string, string>();
    this.color = (name) => {
      if (!known.has(name)) known.set(name, style.getPropertyValue(name).trim());
      return known.get(name)!;
    };
  }

  paint(ctx: CanvasRenderingContext2D, t: number, lens: Lens, size: Size, edge: Edge, ratio: number): void {
    const on = (p: Point): Point => ({ x: p.x * lens.scale + lens.x, y: p.y * lens.scale + lens.y });
    const at = (place: LngLat) => on(flat(place));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.lineCap = ctx.lineJoin = 'round';

    // The roads of the trips that are over. Those that were used often are wider.
    ctx.save();
    ctx.transform(lens.scale, 0, 0, lens.scale, lens.x, lens.y);
    ctx.strokeStyle = this.color('--route');
    for (const { path, at } of this.worn.values()) {
      const times = at.filter((a) => a <= t).length;
      if (!times) continue;
      ctx.globalAlpha = Math.min(0.85, 0.45 + 0.08 * times);
      ctx.lineWidth = Math.min(5, 2 + 0.6 * (times - 1)) / lens.scale;
      ctx.stroke(path);
    }
    ctx.restore();

    const real = realAt(this.script, t);
    const active = this.running.filter((r) => t >= r.from && t < r.until + coolsIn && t >= this.script.from);
    for (const r of active) this.trail(ctx, r, t, real, at);

    ctx.fillStyle = 'transparent';
    ctx.strokeStyle = this.color('--worn');
    ctx.lineWidth = 1.5;
    for (const p of this.others.map(on)) ring(ctx, p, 3.5);
    this.towns(ctx, t, on, size, edge);
    for (const r of active) {
      const place = t < r.until && positionAt(r.trip, this.roads, real);
      if (place) this.sign(ctx, at(place), r.trip.truckNumber, r.trip.truckType);
    }
    this.star(ctx, t, on);
    this.amounts(ctx, t, on);
    this.last = t;
  }

  private spotOf({ city, place }: { city: string; place?: LngLat }): Point | undefined {
    const c = this.cities.get(city);
    return place ? flat(place) : c && flat([c.lon, c.lat]);
  }

  /** The road behind a truck glows, and cools down after the arrival. */
  private trail(ctx: CanvasRenderingContext2D, { trip, until }: Running, t: number, real: number, at: (p: LngLat) => Point) {
    const parts = splitTrip(trip, this.roads, Math.min(real, trip.arrivedAt));
    if (!parts) return;
    const heat = t < until ? 1 : 1 - (t - until) / coolsIn;
    parts.forEach(({ behind }, i) => {
      if (!behind) return;
      const line = pathOf(behind.map(at));
      ctx.strokeStyle = this.color(trip.legs[i]!.loaded ? '--amber' : '--empty');
      for (const [width, alpha] of [[13, 0.14], [7, 0.24], [3, 1]] as const) {
        ctx.globalAlpha = alpha * heat;
        ctx.lineWidth = width;
        ctx.stroke(line);
      }
    });
    ctx.globalAlpha = 1;
  }

  private towns(ctx: CanvasRenderingContext2D, t: number, on: (p: Point) => Point, size: Size, edge: Edge) {
    const seen = this.spots.filter((s) => s.since <= t).map((s) => ({ ...s, p: on(s.at) }));
    for (const a of this.script.arrivals) {
      const age = (t - a.at) / ringTime;
      const spot = age >= 0 && age < 1 && this.spotOf(a);
      if (!spot) continue;
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = this.color(a.cents < 0 ? '--warn' : '--work');
      ctx.lineWidth = 3;
      ring(ctx, on(spot), 7 + 26 * (1 - (1 - age) ** 2));
    }
    ctx.globalAlpha = 1;
    for (const { p } of seen) {
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = this.color('--sign');
      ctx.lineWidth = 3;
      ring(ctx, p, 5.5);
    }
    ctx.font = `650 16px ${plate}`;
    const { star } = this.script;
    const labels = labelsThatFit(seen.flatMap(({ city, p }): Label[] => {
      const width = ctx.measureText(city.name).width;
      const beside = star?.city === city.id && !star.place && t >= star.at ? 20 : 12;
      return [{ text: city.name, x: p.x + beside, y: p.y, width }, { text: city.name, x: p.x - beside - width, y: p.y, width }];
    }), { signs: seen.map(({ p }): Label => ({ text: '', x: p.x - 7, y: p.y, width: 14, height: 14 })), road: [] }, { width: size.width, height: size.height - edge.bottom / 2 });
    // After a jump there is nothing to fade from.
    const isJump = Math.abs(t - this.last) > 500;
    for (const { city, p } of seen) {
      const label = labels.find((l) => l.text === city.name);
      const before = this.names.get(city.id);
      if (!before || before.isShown !== Boolean(label) || isJump) this.names.set(city.id, { isShown: Boolean(label), since: isJump ? -Infinity : t });
      if (!label) continue;
      ctx.globalAlpha = Math.min(1, Math.max(0, (t - this.names.get(city.id)!.since) / fadeTime));
      write(ctx, city.name, { x: label.x, y: p.y + 5.5 }, this.color('--headlight'));
    }
    ctx.globalAlpha = 1;
  }

  /** The same sign as everywhere else. */
  private sign(ctx: CanvasRenderingContext2D, { x, y }: Point, number: number, type: VehicleType) {
    const { width, text, body, window, wheels } = signShapes[type];
    const scale = 26 / 28;
    ctx.save();
    ctx.translate(x - (width * scale) / 2, y - 13);
    ctx.scale(scale, scale);
    const shape = new Path2D(body);
    ctx.strokeStyle = '#0d141b';
    ctx.lineWidth = 6;
    ctx.stroke(shape);
    ctx.fillStyle = this.color('--amber');
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.fill(shape);
    ctx.stroke(shape);
    ctx.fillStyle = this.color('--ink');
    ctx.fill(new Path2D(window));
    ctx.lineWidth = 1.75;
    for (const cx of wheels) ring(ctx, { x: cx, y: 23 }, 3);
    ctx.font = `800 15px ${plate}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(number), text, 18.5);
    ctx.restore();
  }

  private star(ctx: CanvasRenderingContext2D, t: number, on: (p: Point) => Point) {
    const { star } = this.script;
    const spot = star && t >= star.at && this.spotOf(star);
    if (!spot) return;
    const { x, y } = on(spot);
    const age = Math.min(1, (t - star.at) / ringTime);
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = ctx.strokeStyle = this.color('--amber');
    if (age < 1) {
      ctx.globalAlpha = 1 - age;
      ctx.lineWidth = 3;
      for (let i = 0; i < 10; i++) {
        const turn = (i / 10) * 2 * Math.PI;
        const [near, far] = [18 + 22 * age, 26 + 34 * age];
        ctx.beginPath();
        ctx.moveTo(Math.sin(turn) * near, -Math.cos(turn) * near);
        ctx.lineTo(Math.sin(turn) * far, -Math.cos(turn) * far);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const size = 15 * (age < 0.4 ? 0.4 + 2.2 * age : 1.28 - 0.28 * Math.min(1, (age - 0.4) / 0.4));
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const [turn, r] = [(i / 10) * 2 * Math.PI, i % 2 ? size * 0.45 : size];
      ctx.lineTo(Math.sin(turn) * r, -Math.cos(turn) * r);
    }
    ctx.closePath();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#0d141b';
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  private amounts(ctx: CanvasRenderingContext2D, t: number, on: (p: Point) => Point) {
    ctx.textAlign = 'center';
    for (const { at, cents, ...where } of this.pops) {
      const age = (t - at) / popTime;
      const spot = age >= 0 && age < 1 && this.spotOf(where);
      if (!spot) continue;
      const p = on(spot);
      ctx.globalAlpha = Math.min(1, 3 * (1 - age));
      ctx.font = `750 ${Math.abs(cents) < 20_000 ? 17 : 23}px ${plate}`;
      write(ctx, roundChange(cents), { x: p.x, y: p.y - 22 - 26 * (1 - (1 - age) ** 2) }, this.color(cents < 0 ? '--warn' : '--work'));
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'start';
  }
}

function pathOf(points: Point[]): Path2D {
  const path = new Path2D();
  for (const { x, y } of points) path.lineTo(x, y);
  return path;
}

function ring(ctx: CanvasRenderingContext2D, { x, y }: Point, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
}

function write(ctx: CanvasRenderingContext2D, text: string, { x, y }: Point, color: string) {
  ctx.strokeStyle = 'rgb(18 26 35 / 0.85)';
  ctx.lineWidth = 4;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
