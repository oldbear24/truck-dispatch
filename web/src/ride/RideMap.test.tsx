import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { City, RoutePoint, Trip } from '../api';
import { around, drawn, RideMap } from './RideMap';

const hour = 3_600_000;
/** Straight to the east, one point each km. */
const road = Array.from({ length: 101 }, (_, i): RoutePoint => [13 + i / 72, 51, (i / 100) * hour]);
const trip = { id: 1, from: 'dresden', to: 'cottbus', legs: [{ routeId: 'a', fromPlace: null, toPlace: null, meters: 100_000, loaded: true }], segments: [{ kind: 'drive', leg: 0, startsAt: 0, endsAt: hour, driveFrom: 0, driveTo: hour }] } as unknown as Trip;
const cities = [{ id: 'cottbus', name: 'Cottbus', lon: 14.38, lat: 51 }] as City[];
const map = (isMine: boolean) => renderToStaticMarkup(<RideMap trip={trip} roads={new Map([['a', road]])} cities={cities} number={3} type="truck" isMine={isMine} tick={hour / 2} width={260} height={180} />);
const lineOf = (html: string, kind: string) => new RegExp(`class="${kind}" points="([^"]*)"`).exec(html)![1]!.split(' ').filter(Boolean).map((p) => p.split(',').map(Number) as [number, number]);

it('has the vehicle in the middle, the road ahead of it and the one behind it', () => {
  const [behind, ahead] = [lineOf(map(true), 'is-behind'), lineOf(map(true), 'is-ahead')];
  expect(ahead[0]![0]).toBeCloseTo(130, 0);
  expect(ahead.at(-1)![0]).toBeGreaterThan(260);
  expect(behind.at(-1)![0]).toBeLessThan(0);
  // What nobody can see is not drawn.
  expect(ahead.length + behind.length).toBeLessThan(40);
});

it('tells nothing about the way of others', () => {
  const html = map(false);
  expect([lineOf(html, 'is-behind'), lineOf(html, 'is-ahead')]).toEqual([[], []]);
  expect(html).not.toContain('class="goal"');
  expect(html).not.toContain('<button');
});

it('has north above', () => {
  const at = around([14, 51], 10, { width: 200, height: 150 });
  expect(at([14, 51])).toEqual({ x: 100, y: 75 });
  expect(at([14, 51.01]).y).toBeLessThan(75);
  expect(drawn([[14, 51], [14, 51.000001], [14.01, 51]], at, { width: 200, height: 150 }).split(' ')).toHaveLength(2);
});
