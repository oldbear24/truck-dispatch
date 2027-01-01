import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { choiceOf, formatAddress, parseAddress } from '../address';
import type { City } from '../api';
import { Cities } from '../cities';
import type { Carrier, Line } from './api';
import { coloursOf, dayDepth, depthOf, lockText, pieceOf, riverText } from './river';
import type { RiverDay, RiverMap } from './riverApi';
import { RiverPanel } from './RiverPanel';
import { wayOf } from './way';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const way = wayOf([[0, 0], [1, 0], [2, 0], [3, 0]], 300);
const min = 60_000;
const day = (cm: number, leastCm: number, more: Partial<RiverDay> = {}): RiverDay => ({ day: 1, startsAt: 0, sure: 'now', cm, isFlood: false, isLockNeeded: false, stretches: [{ from: 0, to: 150, depthCm: cm + 60, leastCm: leastCm + 60 }, { from: 150, to: 250, depthCm: cm, leastCm }, { from: 250, to: 300, depthCm: cm + 30, leastCm: leastCm + 30 }], ...more });
const river = (days: RiverDay[]): RiverMap => ({ shallow: { name: 'Petronell', meters: 200 }, days, boats: [], locks: [{ name: 'Melk', meters: 100, isAlways: true, takesMs: 2 * min, waitMs: min }, { name: 'Magdeburg', meters: 290, isAlways: false, takesMs: 2 * min, waitMs: 0 }] });
const line = { id: 'river-2', kind: 'boat', meters: 300, stops: [{ id: 'a', city: 'linz', name: 'Linz' }, { id: 'b', city: 'bratislava', name: 'Pálenisko' }], carriers: [{ id: 7, number: 2, name: null }] } as unknown as Line;
const panel = (days: RiverDay[], needsCm: number | null, more: object = {}) => renderToStaticMarkup(
  <Cities value={new Map(['linz', 'bratislava'].map((id) => [id, { id, name: id } as City]))}><RiverPanel line={line} river={river(days)} error={null} onRetry={() => {}} boat={line.carriers[0] as Carrier} needsCm={needsCm} as="trip" crossesAt={null} day={0} onDay={() => {}} {...more} /></Cities>);

describe('the map of the water', () => {
  it('has an address for a boat, and one for the loads of a plan', () => {
    for (const path of ['/map?water=river', '/map?water=river-2&carrier=7', '/map?water=river-2&carrier=7&needs=215']) { expect(formatAddress(parseAddress(path))).toBe(path); expect(choiceOf(parseAddress(path))).toMatch(/^water-/); }
  });
  it('compares in the same way as the server, also where both are equal', () => {
    const stretch = { depthCm: 200, leastCm: 180 };
    expect([180, 181, 200, 201].map((needs) => depthOf(stretch, needs))).toEqual(['deep', 'just', 'just', 'shallow']);
  });
  it('draws each part of the river once and without a gap', () => {
    const { deep, just, shallow } = coloursOf(way, day(200, 180), 210);
    expect([deep.length, just.length, shallow.length]).toEqual([2, 0, 1]);
    expect(shallow[0]).toEqual([[1.5, 0], [2, 0], [2.5, 0]]);
    expect(deep[0]!.at(-1)).toEqual(shallow[0]![0]);
    expect(pieceOf(way, 0, 300)).toEqual(way.points);
  });
  it('says what the shallow place decides, and less surely for later days', () => {
    const r = river([]);
    expect(riverText(day(200, 200), r, 150)).toBe('The water is deep enough for it, also near Petronell.');
    expect(riverText(day(200, 180, { sure: 'later' }), r, 190)).toMatch(/^It should just get past Petronell\./);
    expect(riverText(day(200, 200), r, 210)).toMatch(/^It lies too deep near Petronell\. Take fewer loads/);
    expect(riverText(day(200, 180, { sure: 'later' }), r, 210)).toMatch(/^It will probably lie too deep near Petronell\. More rain/);
    expect(riverText(day(200, 180, { sure: 'tomorrow' }), r, 210)).toContain('probably');
    expect(riverText(day(120, 120, { isLockNeeded: true }), r, 100)).toContain('go through the lock in Magdeburg');
    // In a flood, nobody goes, whatever the depth is.
    expect([riverText(day(900, 900, { isFlood: true }), r, 100), dayDepth(day(900, 900, { isFlood: true }), r, 100)]).toEqual(['There is a flood. All boats stay where they are on this day.', 'shallow']);
  });
  it('shows a number only for the boat and for the shallow place', () => {
    const html = panel([day(215, 215), day(260, 260, { day: 2 })], 230);
    const text = html.replace(/<[^>]*>/g, ' ');
    expect([...text.matchAll(/(\d+) cm/g)].map((m) => m[1])).toEqual(['230', '215']);
    expect(text).toMatch(/Today\s+Too shallow/);
    expect(text).toMatch(/Tomorrow\s+Deep enough/);
    expect(text).toContain('only show about how it is there');
  });
  it('shows a lock for low water only when boats need it', () => {
    expect(panel([day(215, 215)], 100)).toContain('Melk');
    expect(panel([day(215, 215)], 100)).not.toContain('Magdeburg');
    expect(panel([day(115, 115, { isLockNeeded: true })], 100)).toContain('Magdeburg');
    expect([lockText({ takesMs: 2 * min, waitMs: min }), lockText({ takesMs: 2 * min, waitMs: 0 })]).toEqual(['2 min in the lock, and usually 1 min of waiting before it', '2 min in the lock']);
  });
  it('says for which loads, and when the boat comes past', () => {
    expect(panel([day(215, 215)], 230, { as: 'plan' })).toContain('with the loads that you have chosen');
    expect(panel([day(215, 215)], 120, { as: 'empty' })).toContain('without a load. With loads, it lies deeper');
    expect(panel([day(215, 215)], 230, { crossesAt: new Date(2027, 0, 1, 12).getTime() })).toContain('It comes past Petronell at 12:00.');
    expect(panel([day(215, 215)], null)).not.toContain('On which day');
  });
});
