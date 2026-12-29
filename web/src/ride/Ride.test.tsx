import { type ComponentType, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RoutePoint, Truck } from '../api';
import { orLost, Ride } from './Ride';
import { shownOf, startOf } from './RideView';

const segments = [{ kind: 'drive', leg: 0, startsAt: 0, endsAt: 1000, driveFrom: 0, driveTo: 100 }];
const trip = { id: 1, from: 'prague', to: 'kiel', legs: [{ fromPlace: null, toPlace: null, routeId: 'never', meters: 1, loaded: true }], segments, detours: [], departedAt: 0, arrivesAt: 1000, dueAt: 2000, cargo: 'steel', tonnes: 20 };
const truck = { id: 1, number: 1, type: 'truck', name: 'Božena', companyName: 'Test', look: { parts: {}, paint: {}, sign: '' }, cityId: null, driver: null, trailer: 'curtain', trip } as unknown as Truck;

describe('the ride', () => {
  it('says that it could not be loaded, with a way out, instead of taking the page away', async () => {
    const part = await orLost<{ onClose: () => void }>(Promise.reject(new Error('Failed to fetch dynamically imported module')));
    const html = renderToStaticMarkup(createElement(part.default, { onClose: () => {} }));
    expect(html).toContain('The ride could not be loaded.');
    expect(html).toContain('Load the page again</button>');
    expect(html).toContain('Close</button>');
    const View: ComponentType<{ onClose: () => void }> = () => null;
    expect((await orLost(Promise.resolve(View))).default).toBe(View);
  });

  it('can be closed while its road does not load', () => {
    const html = renderToStaticMarkup(<Ride truck={truck} isMine crew={[]} cities={[]} almanac={null} season="spring" speed={4} gameTimeAt={(t) => t} now={() => 500} tick={500} onClose={() => {}} />);
    expect(html).toContain('Looking for Božena on the road');
    expect(html).toContain('Close</button>');
  });

  it('goes on in other weather, and begins again on another road or in another season', () => {
    const route: RoutePoint[] = [[14, 50, 0], [15, 51, 100]];
    const props = { route, vehicle: { model: 'bozena' as const }, driver: { face: 1, age: 40 }, outside: { season: 'spring' as const, rain: 0 } };
    const start = startOf(props);
    expect(startOf({ ...props, outside: { season: 'spring', rain: 0.8, fog: 0.2 } })).toBe(start);
    expect(startOf({ ...props, outside: { season: 'winter' } })).not.toBe(start);
    expect(startOf({ ...props, route: [...route, [16, 52, 200]] })).not.toBe(start);
  });

  it('looks for the truck while another road is built, and never shows an empty picture', () => {
    expect(shownOf(null, 'a')).toBe('nothing');
    expect(shownOf({ start: 'a', shown: '3d' }, 'a')).toBe('3d');
    expect(shownOf({ start: 'a', shown: '3d' }, 'b')).toBe('nothing');
  });
});
