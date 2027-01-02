import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import { Cities } from '../cities';
import type { Carrier, CarrierTrip, Line } from './api';
import { lineFor, lineOf, wayOfLine, whereIs } from './carrier';
import { ClosedLines } from './CarrierDeal';
import { groupsOf, roleName, seatName } from './crewWords';
import { kindOfLine, lineOfWord, wordOfLine } from './lineId';
import { callOf, otherName } from './others';
import { phaseText } from './phase';
import { radioOf } from './radio';
import { roles } from './roles';
import type { SeaDay, StormOption } from './seaApi';
import { highest, iceText, inStormOrder, isStormFor, optionText, seaRisks, seaText, skyOf, stormText, weatherAt, windText } from './seaWords';
import { whyItStands } from './stayWords';
import { spotOfOther } from './traffic';
import { choiceText, emergencyTitle, kindsText } from './words';

// A ship on the Baltic Sea: a fourth kind, with two ways, storms and ice. The forms are those of section 13 of its contract.

const cities = new Map([['luebeck', 'Lübeck'], ['helsinki', 'Helsinki']].map(([id, name]) => [id, { id, name, places: [] }])) as unknown as Parameters<typeof Cities>[0]['value'];
const day = (n: number, waves: readonly [number, number, number], more: Partial<SeaDay> = {}): SeaDay => ({
  day: n, startsAt: n * 1000, sure: n === 1 ? 'now' : 'tomorrow', waters: (['south', 'middle', 'gulf'] as const).map((id, i) => ({ id, sky: waves[i]! > 3 ? 'storm' : 'clouds', windKmh: 30, windFrom: 298, waves: waves[i]! })), ...more,
});
const line = {
  id: 'sea-1', kind: 'ship', stops: [{ id: 'luebeck-port', city: 'luebeck', name: 'Skandinavienkai seaport' }, { id: 'helsinki-port', city: 'helsinki', name: 'Vuosaari seaport' }],
  points: [[10, 54], [25, 60]], meters: 1_157_000,
  sea: {
    today: day(1, [1.1, 0.9, 0.7]), next: [day(2, [4, 4, 4]), day(3, [0.2, 0.4, 0.8])], waters: [{ id: 'south', from: 0, to: 373_000 }, { id: 'middle', from: 373_000, to: 984_000 }, { id: 'gulf', from: 984_000, to: 1_157_000 }],
    sheltered: { meters: 1_196_000, points: [[10, 54], [17, 56], [25, 60]], waters: [{ id: 'south', from: 0, to: 381_000 }, { id: 'middle', from: 381_000, to: 1_025_000 }, { id: 'gulf', from: 1_025_000, to: 1_196_000 }] },
  },
} as unknown as Line;
const trip = (way: 'usual' | 'sheltered' | null) => ({ from: 'luebeck-port', to: 'helsinki-port', departsAt: 0, arrivesAt: 100, way, parts: [{ startsAt: 0, endsAt: 100, fromMeters: 0, toMeters: way === 'sheltered' ? 1_196_000 : 1_157_000, phase: 'drive' }], loads: [] }) as unknown as CarrierTrip;

describe('a fourth kind', () => {
  it('has its own word in the addresses', () => {
    expect([kindOfLine('sea-1'), wordOfLine('sea-1'), lineOfWord('ship1')]).toEqual(['ship', 'ship1', 'sea-1']);
    const at = { panel: 'trucks', line: 'sea-1', carrier: 7, isLoad: true } as const;
    expect(parseAddress(formatAddress(at))).toMatchObject({ panel: 'trucks', carrier: 7, isLoad: true });
  });
  it('is only named where there is one', () => {
    const of = (...kinds: string[]) => kindsText(kinds.map((kind) => ({ kind }) as Line));
    expect([of('train', 'plane', 'boat'), of('train', 'train', 'plane', 'boat', 'ship'), of('ship')]).toEqual(['Trains, planes and boats', 'Trains, planes, boats and ships', 'Ships']);
  });
  it('has a name for everybody on board, and a place in the list of people', () => {
    for (const role of roles) expect(roleName[role], role).toBeTruthy();
    expect(groupsOf.flatMap((g) => g.roles).toSorted()).toEqual([...roles].toSorted());
    expect(seatName.sailor).not.toBe(seatName.sailor2);
  });
});

describe('the two ways over the sea', () => {
  const at = (way: 'usual' | 'sheltered' | null, now: number) => { const c = { trip: trip(way), stop: null }; return whereIs(c, lineOf(line, c), now).meters; };
  it('have their own metres, and a trip stays on one of them', () => {
    expect([at('usual', 50), at('sheltered', 50), at(null, 100), at('sheltered', 100)]).toEqual([578_500, 598_000, 1_157_000, 1_196_000]);
    expect(lineFor(line, false)).toBe(line);
    expect(lineFor(line, true)).toBe(lineFor(line, true));
    expect(wayOfLine(lineFor(line, true)).points).toHaveLength(3);
    // Every other line has only one.
    const river = { ...line, sea: null } as Line;
    expect(lineFor(river, true)).toBe(river);
  });
  it('count for the ships of others, too', () => {
    const other = { id: 'trip-4', kind: 'ship', model: 'sea_1', look: 1, isBack: false, isPlayer: true, isSheltered: true, parts: trip('sheltered').parts } as Parameters<typeof spotOfOther>[0] & { isSheltered: boolean };
    expect(spotOfOther(other, wayOfLine(lineFor(line, other.isSheltered)), 50).meters).toBe(598_000);
    expect([otherName({ ...other, company: 'Boss Trans' }), otherName({ ...other, isPlayer: false, model: 'freighter' })]).toEqual(['Ship of Boss Trans', 'Freighter']);
    expect(callOf({ ...other, isPlayer: false, model: 'freighter', id: 'boat-3-0-12' })).toBe('Freighter 12');
  });
  it('have their own weather, and half of the waves behind the islands', () => {
    expect(weatherAt(line.sea!, 380_000, 1500, false)).toMatchObject({ id: 'middle', waves: 0.9 });
    expect(weatherAt(line.sea!, 380_000, 1500, true)).toMatchObject({ id: 'south', waves: 0.55 });
    expect(weatherAt(line.sea!, 1_157_000, 2500, false)).toMatchObject({ id: 'gulf', waves: 4 });
  });
});

describe('the words about the sea', () => {
  it('say how high the waves are, and what that means for one ship', () => {
    expect([0, 0.9, 2.4, 3.9, 6].map(seaText)).toEqual(['Calm sea', 'Small waves', 'Waves', 'High waves', 'Very high waves']);
    expect([isStormFor(2.7, 2.8), isStormFor(2.8, 2.8)]).toEqual([false, true]);
    expect(highest(line.sea!.today)?.id).toBe('south');
    expect(highest({ waters: [] })).toBeUndefined();
    expect([windText(298), windText(0), windText(359), windText(-90), windText(200)]).toEqual(['from the north-west', 'from the north', 'from the north', 'from the west', 'from the south']);
    expect([skyOf('storm'), skyOf('hail')]).toEqual(['storm', 'clouds']);
    expect(stormText({ waves: 2.1, most: 2.8, days: [line.sea!.today, line.sea!.next[0]!] })).toBe('A storm is on its way, with waves of up to 4.0 m. Your ship likes them below 2.8 m.');
  });
  const option = (more: Partial<StormOption>): StormOption => ({ id: 'behind', departsAt: 0, arrivesAt: 3_600_000, cost: 360_000, why: null, chance: 0, costsAtMost: 0, lateAtMost: 0, ...more });
  it('show the answer that counts without one first, and when each of them is there', () => {
    expect(inStormOrder([option({ id: 'slow' }), option({ id: 'wait' }), option({}), option({ id: 'new' as never })]).map((o) => o.id)).toEqual(['behind', 'wait', 'slow']);
    expect(optionText(option({}))).toMatch(/^The waves are only half as high there\..* It arrives at [^.]+\.$/);
    expect(optionText(option({ id: 'wait', departsAt: 1_800_000 }))).toMatch(/It leaves at .+, and arrives at .+\.$/);
    expect(optionText(option({ lateAtMost: 1_800_000 }))).toContain('Other wind and fog can make it up to 30 min later.');
    expect(optionText(option({ chance: 3, lateAtMost: 1_800_000 }))).toContain('In 3 of 100 cases, a storm comes that nobody has foretold. Then it is up to 30 min later.');
  });
  it('say what can happen, also if that is only some wind', () => {
    const risk = (kind: string, chance: number, costsAtMost = 0, lateAtMost = 0) => ({ kind, chance, costsAtMost, lateAtMost });
    expect(seaRisks([risk('unexpectedStorm', 0, 0, 1_800_000), risk('shipEngine', 5, 450_000), risk('looseLoad', 0), risk('illPerson', 1, 90_000), risk('pirates', 50)]).map((r) => r.text)).toEqual([
      'Other wind and fog can make it up to 30 min later.', 'On 5 of 100 trips, the engine stops at sea. You choose what it does, and that costs up to €4,500.',
      'On 1 of 100 trips, somebody on board gets ill. You choose what it does, and that costs up to €900. Everybody gets well again.',
    ]);
    expect(seaRisks([risk('unexpectedStorm', 0)])).toEqual([]);
    expect(seaRisks(null)).toEqual([]);
  });
  it('know the ice, and who breaks it', () => {
    expect([iceText(null), iceText(undefined)]).toEqual([undefined, undefined]);
    expect(iceText({ cm: 8, isBehindBreaker: false, waitMs: 0 })).toContain('It breaks its own way');
    expect(iceText({ cm: 30, isBehindBreaker: true, waitMs: 600_000 })).toContain('waits about 10 min for the icebreaker');
  });
});

describe('what a ship does', () => {
  it('has words for each new phase and each new wait', () => {
    const at = { start: 'A', goal: 'B', hasLoads: true };
    for (const phase of ['pilot', 'slowInStorm', 'inIce', 'behindBreaker']) expect(phaseText('ship', { startsAt: 0, endsAt: 1, fromMeters: 0, toMeters: 1, phase }, at), phase).toMatch(/^[A-Z]/);
    expect(whyItStands({ kind: 'seaStorm', where: 'Gotland' })).toBe('Waits for the end of the storm, near Gotland');
    expect(whyItStands({ kind: 'icebreaker', where: '' })).toBe('Waits for the icebreaker');
    expect(whyItStands({ kind: 'oncoming', where: 'Travemünde', by: { kind: 'ferry', isPlayer: false } })).toBe('Lets the ferry go first in the narrow water near Travemünde');
    expect(whyItStands({ kind: 'oncoming', where: 'Meissen', by: { kind: 'barge', isPlayer: false } })).toContain('narrow bend near Meissen');
  });
  it('asks with its own words, and a boat keeps the old ones', () => {
    const c = { name: 'Racek', number: 1 } as Carrier;
    expect(emergencyTitle('ship', c, { kind: 'looseLoad' })).toBe('Containers on Racek have come loose');
    expect(emergencyTitle('ship', c, { kind: 'illPerson' })).toBe('Somebody on Racek is ill');
    expect(['repair', 'tug', 'secure', 'slowly', 'helicopter', 'port'].map((id) => choiceText({ id, price: 1, lasts: 1 }, line))).toEqual(['Repair it at sea', 'Call a tug', 'Turn into the wind and tie them down', 'Go on slowly', 'Call the helicopter', 'Go to the nearest port']);
    expect(choiceText({ id: 'repair', price: 1, lasts: 1 }, { ...line, kind: 'boat' })).toBe('Anchor and repair it');
  });
  it('never hears of a river on the radio', () => {
    const phases = ['loading', 'pilot', '', 'seaStorm', 'icebreaker', 'behindBreaker', 'pilot', 'unloading'];
    const parts = phases.map((phase, i) => ({ startsAt: i * 60_000, endsAt: (i + 1) * 60_000, fromMeters: i, toMeters: i + 1, phase, ...(phase === 'seaStorm' || phase === 'icebreaker' ? { stay: { kind: phase, where: 'Gotland' } } : {}) })) as unknown as Parameters<typeof radioOf>[0]['parts'];
    for (let seed = 0; seed < 12; seed++) {
      const said = radioOf({ kind: 'ship', me: 'Racek', parts, start: 'Lübeck', goal: 'Helsinki', emergency: { kind: 'shipEngine', at: 150_000 }, seed: String(seed) });
      expect(said.length).toBeGreaterThan(5);
      expect(said.map((s) => s.text).join(' ')).not.toMatch(/river|lock|bend|\{/i);
    }
  });
});

it('a line behind a closed border says when it opens, and offers nothing', () => {
  const html = renderToStaticMarkup(<Cities value={cities}><ClosedLines lines={[{ id: 'sea-1', kind: 'ship', stops: line.stops, opensWith: 'finland' }]} /></Cities>);
  expect(html).toContain('Your first ship can go from Lübeck to Helsinki as soon as Finland is open.');
  expect(html).not.toMatch(/<a |<button/);
  expect(renderToStaticMarkup(<ClosedLines lines={undefined} />)).toBe('');
});
