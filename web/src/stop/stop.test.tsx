import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Standing, Trip, Truck } from '../api';
import type { Names } from '../names';
import { standsText, truckState } from '../text';
import { Stopped } from './Stopped';
import { StopTrip } from './StopTrip';

const stop = { id: 'n1', kind: 'services', name: 'Rasthof Dresdner Tor', near: 'Nossen', fuel: true, lon: 13.4, lat: 51 } as const;
const load = { from: 'dresden', to: 'jena', fromPlace: 'a', toPlace: 'b', cargo: 'coal', tonnes: 22, reward: 40_000, dueAt: 5000 };
const truck = (more: Partial<Truck>) => ({ id: 1, name: 'Božena', type: 'truck', number: 1, cityId: null, placeId: null, trip: null, next: null, driver: { id: 1, name: 'Eva', readyAt: 0 }, own: {}, ...more }) as Truck;
const at = (more: Partial<Standing> = {}): Truck => truck({ at: { stop, since: 0, load: null, ...more } });
const names = { city: (id: string) => id, place: () => undefined } as Names;

describe('a vehicle that was stopped', () => {
  it('waits at its stop, with or without a load', () => {
    expect(truckState(at(), 10, names)).toBe('Waits at Rasthof Dresdner Tor');
    expect(truckState(at({ load }), 10, names)).toBe('Waits at Rasthof Dresdner Tor, with a load for jena');
    expect(standsText(at(), () => null)).toBe('Give it something to do');
  });

  it('can take a new order, or drive on and give the load up', () => {
    const page = (t: Truck) => renderToStaticMarkup(<Stopped truck={t} now={10} />);
    expect(page(at())).toMatch(/Choose a load.*Drive to a city/);
    expect(page(at({ load }))).toMatch(/Coal, 22 t.*Drive on to.*Give the load up/);
    expect(page(truck({}))).toBe('');
  });
});

it('can be stopped only while it is on its way, and only once', () => {
  const button = (more: Partial<Truck>) => renderToStaticMarkup(<StopTrip truck={truck(more)} balance={0} now={10} />);
  const trip = { arrivesAt: 100, segments: [] } as unknown as Trip;
  expect(button({ trip })).toContain('Stop this trip');
  expect([button({}), button({ trip, own: null }), button({ trip: { ...trip, arrivesAt: 5 } }), button({ trip: { ...trip, stopsAt: { stop, at: 50 } } })]).toEqual(['', '', '', '']);
});
