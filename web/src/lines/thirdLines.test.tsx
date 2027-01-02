import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import { Cities } from '../cities';
import type { Line, Lines } from './api';
import { wayBeside } from './berths';
import { CarrierDeal } from './CarrierDeal';
import type { OfferedCarrier } from './dealerApi';
import { loadGround, runwaysOf, secondTrackAt, wayOutOf } from './ground';
import { LandCard } from './LandCard';
import type { Land, PublicLand } from './landApi';
import { everyLand, landsOnMap } from './landMap';
import { forWhom, isShared, landHome, ownLands } from './landWords';
import { findOther } from './others';
import { radioOf } from './radio';
import { eachOnce, type Movement } from './traffic';
import { becauseText } from './waterWords';

// Two lines of a kind can share a port or an airport: a boat in the Hansehafen of Magdeburg goes up or down the Elbe.

const city = (id: string) => id.slice(0, 1).toUpperCase() + id.slice(1);
const cities = new Map(['dresden', 'magdeburg', 'hamburg'].map((id) => [id, { id, name: city(id), places: [] }])) as unknown as Parameters<typeof Cities>[0]['value'];
const show = (node: React.ReactNode) => renderToStaticMarkup(<Cities value={cities}>{node}</Cities>);
const hafen = { id: 'magdeburg-hansehafen', place: 'magdeburg-hansehafen', city: 'magdeburg', name: 'Hansehafen', at: [11.68, 52.2] };
const end = (id: string, lon: number) => ({ id: `${id}-port`, place: `${id}-port`, city: id, name: `Port of ${city(id)}`, at: [lon, 52] });
const boats = (id: string, stops: unknown[], more: Partial<Line> = {}) => ({ id, kind: 'boat', stops, carriers: [], orders: [], lands: [], models: [], meters: 2000, points: [[11.68, 52.2], [11.69, 52.21]], energy: { unit: 'l' }, ...more }) as unknown as Line;
const up = boats('river', [end('dresden', 13.7), hafen]);
const down = boats('river-3', [hafen, end('hamburg', 9.9)]);
const both = [up, down];

describe('the dealer, where two lines share a port', () => {
  const model = (line: string): OfferedCarrier => ({ id: 'river_1', type: 'boat', line, name: 'Ilse', price: 15_000_000, lease: null, upkeepPerKm: 100, isUsed: false, valueAfterYear: 1, energyPer100Km: { amount: 1, unit: 'l' }, maxLoads: 20, maxTonnes: 800, slowKmh: 10, fastKmh: 15, tank: 4000, leastCm: 90, stops: both.find((l) => l.id === line)!.stops.map((s) => s.id), usual: { main: '#1f2a33', second: '#a5342a', scheme: 'plain', extras: [] } }) as unknown as OfferedCarrier;
  const models = [model('river'), model('river-3')];
  it('offers the port once for each line, says which line that is, and only one of them is chosen', () => {
    const html = show(<CarrierDeal models={models} all={models} lines={{ lines: both } as Lines} taken={[]} balance={99_000_000} speed={4} onNew={() => {}} />);
    const choice = html.slice(html.indexOf('Where shall it stand?'), html.indexOf('Its name'));
    expect(choice.match(/Hansehafen/g)).toHaveLength(2);
    expect(choice.match(/checked=""/g)).toHaveLength(1);
    expect(choice.indexOf('Dresden to Magdeburg')).toBeLessThan(choice.indexOf('Magdeburg to Hamburg'));
  });
});

describe('land at a shared port', () => {
  const land = (id: number): Land => ({ id, stop: hafen.id, size: 'small', growsSince: null, growsUntil: null, isAsleep: false, look: {}, owned: {}, tank: null, places: [], books: { earns: 0, costs: 0, nextAt: 0 }, back: [] }) as unknown as Land;
  const owned = [{ ...up, lands: [land(1)] }, { ...down, lands: [land(2)] }] as Line[];
  it('belongs to one line, and has an address of its own', () => {
    const [a, b] = ownLands(owned).map((o) => landHome(o.stop.id, o.line.id));
    expect(formatAddress(a!)).not.toBe(formatAddress(b!));
    for (const at of [a!, b!]) expect(parseAddress(formatAddress(at))).toEqual(at);
    // An old address, and one that somebody has changed
    expect(parseAddress('/?stop=magdeburg-hansehafen')).toEqual({ panel: 'home', stop: 'magdeburg-hansehafen' });
    expect(parseAddress('/?stop=magdeburg-hansehafen&line=nonsense')).toEqual({ panel: 'home', stop: 'magdeburg-hansehafen' });
  });
  it('says for which line it is, but only where that is not clear', () => {
    expect([isShared(both, hafen.id), isShared(both, 'dresden-port'), isShared([up], hafen.id)]).toEqual([true, false, false]);
    expect([forWhom(down, true, city), forWhom(down, false, city)]).toEqual(['your boats from Magdeburg to Hamburg', 'your boats']);
    expect(show(<LandCard own={ownLands(owned)[1]!} now={0} />)).toContain('for your boats from Magdeburg to Hamburg');
  });
  it('lies beside the river of its own line on the map, and that of others beside the first one until the server says more', () => {
    const other = (more: Partial<PublicLand>): PublicLand => ({ id: 9, stop: hafen.id, companyId: 4, name: 'Other', colours: ['#111111', '#222222'], size: 'small', places: [], ...more });
    const along = (lands: readonly PublicLand[]) => landsOnMap(both, lands).map((l) => l.along);
    const [first, second] = [wayBeside(up, hafen.id), wayBeside(down, hafen.id)];
    expect(first).not.toEqual(second);
    expect(along(everyLand(owned, [], { name: 'A', main: '#111111', second: '#222222' }, 0))).toEqual([first, second]);
    expect(along([other({}), other({ line: 'river-3' })])).toEqual([first, second]);
  });
});

describe('others at a shared airport', () => {
  const one = (id: string, kind: Movement['kind'], isPlayer = false) => ({ id, kind, isPlayer, model: 'airliner', look: 1, isBack: false, parts: [] }) as Movement;
  it('are only once on the map, and boats with the same name stay, because they are not the same ones', () => {
    const plane = one('plane-leipzig-airport-5-1', 'plane');
    const all = new Map([['air-3', [plane, one('plane-bratislava-airport-5-1', 'plane')]], ['air-2', [plane]], ['river', [one('boat-3-0-5', 'boat')]], ['river-3', [one('boat-3-0-5', 'boat')]]]);
    const seen = eachOnce(all, ['air-2', 'air-3', 'river', 'river-3', 'rail']);
    expect([...seen].map(([line, list]) => [line, list.map((m) => m.id)])).toEqual([['air-2', ['plane-leipzig-airport-5-1']], ['air-3', ['plane-bratislava-airport-5-1']], ['river', ['boat-3-0-5']], ['river-3', ['boat-3-0-5']]]);
    // An address with the other line still finds it.
    expect(findOther('air-3.plane-leipzig-airport-5-1', [{ id: 'air-3' } as Line], all)?.movement).toBe(plane);
  });
});

describe('the ground of the third lines', () => {
  beforeAll(loadGround);
  it('has the runways of each line under their own names', () => {
    expect(runwaysOf('leipzig-airport', 'air-2').map((r) => r.id).sort()).toEqual(['leipzig-a', 'leipzig-b']);
    expect(runwaysOf('leipzig-airport', 'air-3').map((r) => r.id).sort()).toEqual(['lej-a', 'lej-b']);
    expect(runwaysOf('prague-airport', 'air-3').map((r) => r.id).sort()).toEqual(['prg-a', 'prg-b']);
    expect(runwaysOf('leipzig-airport')).toHaveLength(2);
    for (const [line, stop] of [['air-3', 'bratislava-airport'], ['air-3', 'leipzig-airport'], ['air-2', 'leipzig-airport']] as const) expect(wayOutOf(stop, line), `${line} ${stop}`).not.toBeNull();
  });
  it('says on the radio that it goes to the other runway only if that is so', () => {
    const parts = (runway: string) => [{ startsAt: 0, endsAt: 60_000, phase: 'taxiOut', fromMeters: 0, toMeters: 0 }, { startsAt: 60_000, endsAt: 120_000, phase: 'takeOff', fromMeters: 0, toMeters: 1000, off: { runway } }] as unknown as Parameters<typeof radioOf>[0]['parts'];
    const first = (runway: string) => radioOf({ kind: 'plane', line: 'air-3', me: 'Plane 1', parts: parts(runway), start: 'Leipzig Airport', goal: 'Bratislava Airport', from: 'leipzig-airport', to: 'bratislava-airport', seed: 'x' })[0]!.text;
    expect(first('lej-a')).toContain('08R/26L');
    expect(first('lej-b')).toContain('08L/26R');
    expect(first('lej-a').replace('08R/26L', '')).not.toBe(first('lej-b').replace('08L/26R', ''));
  });
  it('knows on which side the second track of each railway is', () => {
    const sides = (line: string) => Array.from({ length: 80 }, (_, i) => Math.sign(secondTrackAt(i * 10_000, line))).join();
    expect(sides('rail-3')).not.toBe(sides('rail'));
    expect(sides('rail-3')).not.toBe(sides('unknown'));
  });
});

describe('the water of each river', () => {
  it('names the region where it has rained, and never an unknown one', () => {
    expect(becauseText({ because: 'rain', change: 20, regions: ['plain'] })).toBe('It rained in the North German Plain the day before.');
    expect(becauseText({ because: 'melt', change: 20, regions: ['bavaria', 'alps'] })).toBe('Snow melted in Southern Bavaria and the Northern Alps the day before.');
    expect(becauseText({ because: 'rain', change: 20, regions: ['somewhere'] })).toBe('It rained the day before.');
  });
});
