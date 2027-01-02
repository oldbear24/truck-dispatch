import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Line, LineQuote, WayQuote } from './api';
import { inOrder, modeText, stayLine, weatherOfWay, whyItStands, worksText } from './stayWords';
import { WayPart } from './WayPart';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const now = new Date(2027, 0, 1, 12, 0).getTime();
const option = (id: string, cost: number) => ({ id, cost, arrivesAt: now, energy: 1, burns: 50_000 });
const way: WayQuote = { mode: 'usual', options: [option('fast', 300_000), option('usual', 250_000), option('slow', 220_000)], stays: [{ kind: 'oncoming', where: 'Coswig', meters: 1, lasts: 120_000, price: 0 }], wind: null, slower: 'fog' };

describe('the way of a trip', () => {
  it('has the usual choice in the middle, and one that the page does not know at the end', () => {
    expect(inOrder([...way.options, option('new', 1)]).map((o) => o.id)).toEqual(['slow', 'usual', 'fast', 'new']);
    expect(inOrder(['high', 'usual', 'low'].map((id) => ({ id }))).map((o) => o.id)).toEqual(['low', 'usual', 'high']);
    expect(inOrder(['goods', 'express', 'usual'].map((id) => ({ id }))).map((o) => o.id)).toEqual(['express', 'usual', 'goods']);
    expect([modeText('train', 'goods').name, modeText('boat', 'new').name]).toEqual(['Slow slot', 'new']);
  });

  it('says why it stands still, how long, and what that costs', () => {
    expect(stayLine({ kind: 'passing', where: 'Dresden', meters: 1, lasts: 60_000, price: 0 })).toBe('Lets a faster train pass near Dresden: 1 min');
    expect(stayLine({ kind: 'ice', where: 'Prague', meters: 0, lasts: 120_000, price: 18_000 })).toBe('Ice is washed off the wings: 2 min, €180');
    expect(whyItStands({ kind: 'new', where: 'Riesa' })).toBe('Waits near Riesa');
    const works = { startsAt: now, where: 'Riesa', meters: 1, lasts: 120_000 };
    expect([worksText(works, now), worksText(works, now - 1)]).toEqual(['Work on the line near Riesa now: each train waits 2 min.', 'Work on the line near Riesa from 12:00: each train waits 2 min.']);
  });

  it('knows the wind from behind and from the front', () => {
    const say = (wind: number | null, slower: WayQuote['slower'] = null) => weatherOfWay({ wind, slower });
    expect([say(40), say(-61.4), say(2), say(null), say(null, 'ice')]).toEqual(['The wind helps, with 40 km/h.', 'The wind comes from the front, with 61 km/h.', 'There is almost no wind at this height.', undefined, 'Ice on the river makes it slower.']);
  });

  it('shows all three with their prices, and nothing with an older server', () => {
    const line = { kind: 'boat' } as Line;
    const html = renderToStaticMarkup(<WayPart line={line} quote={{ way } as unknown as LineQuote} onMode={() => {}} />);
    expect(html).toMatch(/Slow, €2,200.*burns diesel for €500.*Usual, €2,500.*Fast, €3,000.*Fog on the river.*narrow bend near Coswig: 2 min/s);
    expect(renderToStaticMarkup(<WayPart line={line} quote={{} as LineQuote} onMode={() => {}} />)).toBe('');
  });
});

it('tells why a boat goes through a lock', () => {
  expect(whyItStands({ kind: 'lock', where: 'Magdeburg', by: null })).toBe('Goes through the lock in Magdeburg, because the water is low');

  it('shows the sky of a flight over its three heights, and only with a server that knows it', () => {
    const plane = { ...line, id: 'air', kind: 'plane', meters: 291_000, points: [[14.3, 50.1], [16.6, 48.1]], stops: [{ id: 'a', city: 'prague', at: [14.3, 50.1] }, { id: 'b', city: 'vienna', at: [16.6, 48.1] }] } as unknown as Line;
    const wind = { from: 270, kmh: 30 };
    const air = [{ fromMeters: 0, toMeters: 291_000, at: 0, region: 'bohemia', kind: 'rain', temperature: 6, sure: 'now', freezesAt: 900, layers: [{ kind: 'stratus', cover: 0.96, base: 500, top: 3800 }], ground: wind, middle: wind, high: wind, storm: false }];
    const options = ([['low', 1000], ['usual', 3000], ['high', 7000]] as const).map(([id, high]) => ({ ...option(id, 90_000), high, wind: 12, iceMeters: high < 5000 ? 200_000 : 0, more: 0 }));
    const flight = { ...way, mode: 'usual', options, stays: [], wind: 12, slower: null, best: { mode: 'high', why: 'ice' }, ice: { meters: 200_000, price: 5000 }, stormMs: 0, air };
    const show = (given: object) => renderToStaticMarkup(<WayPart line={plane} quote={{ way: given } as unknown as LineQuote} onMode={() => {}} from={plane.stops[0]!} to={plane.stops[1]!} />);
    const html = show(flight);
    expect(html).toContain('side-view');
    expect(html).toContain('Best on this flight: high, because it stays out of the ice.');
    expect(html).toContain('3,000 m high, 12 km/h of wind from behind, ice for 200 km.');
    expect(html).toContain('The ice on its wings costs €50 for 200 km.');
    expect(html).not.toMatch(/NaN|undefined/);
    const old = show({ ...way, mode: 'usual', options: ['low', 'usual', 'high'].map((id) => option(id, 90_000)), stays: [], wind: 12, slower: null });
    expect(old).not.toContain('side-view');
    expect(old).toContain('The wind helps, with 12 km/h.');
  });
});
