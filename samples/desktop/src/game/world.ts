import { drivenAt, splitRoute } from './progress';
import type { City, RoutePoint, Truck } from './types';

/** The start cities of server/internal/game/world.go. */
export const cities: City[] = [
  { id: 'prague', name: 'Prague', country: 'CZ', lon: 14.61, lat: 50.11 },
  { id: 'brno', name: 'Brno', country: 'CZ', lon: 16.65, lat: 49.17 },
  { id: 'ostrava', name: 'Ostrava', country: 'CZ', lon: 18.27, lat: 49.8 },
  { id: 'plzen', name: 'Plzeň', country: 'CZ', lon: 13.36, lat: 49.72 },
  { id: 'dresden', name: 'Dresden', country: 'DE', lon: 13.72, lat: 51.08 },
  { id: 'leipzig', name: 'Leipzig', country: 'DE', lon: 12.39, lat: 51.4 },
  { id: 'berlin', name: 'Berlin', country: 'DE', lon: 13.33, lat: 52.44 },
  { id: 'magdeburg', name: 'Magdeburg', country: 'DE', lon: 11.65, lat: 52.18 },
  { id: 'hanover', name: 'Hanover', country: 'DE', lon: 9.73, lat: 52.43 },
  { id: 'hamburg', name: 'Hamburg', country: 'DE', lon: 10.07, lat: 53.53 },
  { id: 'kiel', name: 'Kiel', country: 'DE', lon: 10.13, lat: 54.3 },
  { id: 'rostock', name: 'Rostock', country: 'DE', lon: 12.1, lat: 54.13 },
];

const byId = new Map(cities.map((c) => [c.id, c]));
export const cityOf = (id: string) => byId.get(id)!;
export const cityName = (id: string) => byId.get(id)?.name ?? 'an unknown place';

export interface Road {
  points: RoutePoint[];
  meters: number;
}

const averageSpeed = 72_000 / 3_600_000; // metres per millisecond
const pieces = 60;
const roads = new Map<string, Road>();

/** A made-up road: a gentle S-curve between two cities. */
export function roadBetween(from: string, to: string): Road {
  const known = roads.get(`${from}-${to}`);
  if (known) return known;
  // Both directions use the same line, so it is always built from one end.
  const [a, b] = [from, to].sort().map(cityOf) as [City, City];
  const flat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const dx = (b.lon - a.lon) * flat;
  const dy = b.lat - a.lat;
  const seed = [...a.id, ...b.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1009, 7);
  const bend = (0.05 + (seed % 7) / 100) * (seed % 2 ? 1 : -1);
  const wave = 0.02 + (seed % 5) / 250;
  const line = Array.from({ length: pieces + 1 }, (_, i): [number, number] => {
    const t = i / pieces;
    const aside = bend * Math.sin(Math.PI * t) + wave * Math.sin(3 * Math.PI * t);
    return [a.lon + (dx * t - dy * aside) / flat, a.lat + dy * t + dx * aside];
  });
  if (from !== a.id) line.reverse();
  let meters = 0;
  const points = line.map(([lon, lat], i): RoutePoint => {
    const before = line[i - 1];
    if (before) meters += Math.hypot((lon - before[0]) * flat, lat - before[1]) * 111_200;
    return [lon, lat, meters / averageSpeed];
  });
  const road = { points, meters: Math.round(meters) };
  roads.set(`${from}-${to}`, road);
  return road;
}

/** Where a truck is at a moment. */
export function positionOf(t: Truck, now: number): [lon: number, lat: number] {
  if (t.trip) return splitRoute(roadBetween(t.trip.from, t.trip.to).points, drivenAt(t.trip.segments, now)).position;
  const { lon, lat } = cityOf(t.cityId!);
  return [lon, lat];
}
