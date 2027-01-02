import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import type { City } from '../api';
import { Cities } from '../cities';
import { whatText } from '../panels/Bank';
import type { Carrier, CarrierTrip, LastTrip, Line } from './api';
import { tripText } from './CarrierTrip';
import { dearText } from './dealerWords';
import { Gauge } from './Gauge';
import { loadGround, runwaysOf } from './ground';
import { blockedBy, endedText } from './words';

const stop = (id: string, city: string, name: string) => ({ id, city, name, place: id, at: [25, 60] as [number, number] });
const stops = [stop('helsinki-airport', 'helsinki', 'Helsinki Airport'), stop('rovaniemi-airport', 'rovaniemi', 'Rovaniemi Airport')] as Line['stops'];
const line = { id: 'air-4', kind: 'plane', stops, alternate: stop('oulu-airport', 'oulu', 'Oulu Airport'), orders: [] } as unknown as Line;
const from = (why: LastTrip['why']) => endedText({ from: stops[0].id, to: stops[1].id, endsAt: 'oulu-airport', why, at: 1 }, line);

beforeAll(loadGround);

describe('the lines inside Finland', () => {
  it('tells why a plane cannot land on the only runway', () => {
    const trip = { from: stops[0].id, to: stops[1].id, endsAt: null, elsewhere: 'oulu-airport', departsAt: 1, arrivesAt: 1e9, loads: [], parts: [{ phase: 'cruise', startsAt: 1, endsAt: 1e9, fromMeters: 0, toMeters: 706_000 }], hold: { kind: 'snow', since: 5, until: 100 } } as unknown as CarrierTrip;
    const say = (kind: string) => tripText(line, { trip: { ...trip, hold: { ...trip.hold!, kind } } } as Carrier, 10)!;
    expect(say('snow')).toMatch(/^It circles over Rovaniemi Airport, because they clear snow from the only runway\. .* If the runway is not free by then, it lands at Oulu Airport\.$/);
    expect(say('broken')).toContain('because a broken plane stands on the only runway');
    expect(say('fog')).toMatch(/because there is fog\. .* If the weather is not better by then/);
    expect(blockedBy('elk')).toBe('nobody can land now');
  });

  it('tells it after the landing and in the bank, too', () => {
    expect([from('snow'), from('broken')]).toEqual(['It could not wait for the snow plough at Rovaniemi Airport.', 'It could not land at Rovaniemi Airport, because a broken plane stood on the only runway.']);
    expect(whatText({ kind: 'line_emergency', what: 'snow', line: 'air-4' } as Parameters<typeof whatText>[0])).toBe('It could not wait for the snow plough at its goal');
  });

  it('warns about a plane for shorter ways', () => {
    expect(dearText({ loads: 5, more: 30 }, 'plane')).toBe('On this line, a full plane of this kind takes only about 5 loads. Each of them costs about 30% more than with the best plane there.');
  });

  it('says that wider rails keep a train in its country', () => {
    const show = (gaugeMm?: number) => renderToStaticMarkup(<Cities value={new Map([['helsinki', { country: 'FI' } as City]])}><Gauge line={{ stops, gaugeMm }} /></Cities>);
    expect(show()).toBe('');
    expect(show(1524)).toContain('The rails in Finland are wider, so this train stays in Finland.');
  });

  it('knows that only Helsinki has two runways', () => {
    expect(['helsinki-airport', 'rovaniemi-airport', 'oulu-airport'].map((s) => runwaysOf(s, 'air-4').length)).toEqual([2, 1, 1]);
  });
});
