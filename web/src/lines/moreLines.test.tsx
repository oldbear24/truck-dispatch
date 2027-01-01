import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { City, Transaction } from '../api';
import { formatAddress, parseAddress } from '../address';
import { Cities } from '../cities';
import type { Market } from '../hooks/useMarket';
import { TypeSwitch } from '../panels/Freight';
import { lineName, whatText } from '../panels/Bank';
import type { Line, OwnWagons } from './api';
import { CarrierDeal, CarrierModels } from './CarrierDeal';
import { freeSeats, lineOfMember, linesOfRole } from './crewWords';
import type { OfferedCarrier } from './dealerApi';
import { byModel } from './dealerWords';
import { kindOfLine, lineOfWord, sortLines, wordOfLine } from './lineId';
import { LineFreight } from './LineFreight';
import { doesNow } from './phase';
import { whyItStands } from './stayWords';
import { WagonDeal } from './WagonDeal';
import { choiceText } from './words';

// More than one line for the trains, the planes or the boats. All of it has to work with ids such as "rail-2".
const cities = new Map(['prague', 'hamburg', 'nuremberg', 'vienna'].map((id) => [id, { id, name: id[0]!.toUpperCase() + id.slice(1) } as City]));
const stop = (id: string, city: string) => ({ id, city, place: id, name: `${id} terminal`, at: [0, 0] });
const line = (id: string, from: string, to: string, more: object = {}) => ({ id, kind: kindOfLine(id), stops: [stop(`${id}-a`, from), stop(`${id}-b`, to)], carriers: [], orders: [], offers: [], models: [], meters: 1, ...more }) as unknown as Line;
const train = (id: number, more: object = {}) => ({ id, number: id, name: null, model: 'rail_1', stop: 'x', trip: null, ...more });
const model = (id: string, on: string, more: object = {}) => ({ id, type: 'train', line: on, name: 'Rail 1', price: 12_000_000, isUsed: false, upkeepPerKm: 30, lease: null, energyPer100Km: { amount: 1400, unit: 'kWh' }, maxLoads: 20, maxTonnes: 720, slowKmh: 60, fastKmh: 90, tank: null, leastCm: null, stops: [`${on}-a`, `${on}-b`], usual: { main: '#5fa23f', second: '#ffffff', scheme: 'plain', extras: [] }, ...more }) as unknown as OfferedCarrier;
const show = (node: React.ReactNode) => renderToStaticMarkup(<Cities value={cities}>{node}</Cities>);
const count = (html: string, part: string) => html.split(part).length - 1;

describe('a second line of the same kind', () => {
  it('has the kind and the word of the first one', () => {
    expect(['rail', 'air-2', 'river-12', 'road', 'rail-x'].map(kindOfLine)).toEqual(['train', 'plane', 'boat', undefined, undefined]);
    for (const id of ['rail', 'rail-2', 'air', 'air-2', 'river-3']) expect(lineOfWord(wordOfLine(id))).toBe(id);
    expect([wordOfLine('rail-2'), lineOfWord('lorry'), lineOfWord(undefined)]).toEqual(['train2', undefined, undefined]);
  });
  it('stands beside the first one in every list', () => {
    expect(sortLines(['rail', 'air', 'river', 'rail-2', 'air-2'].map((id) => line(id, 'prague', 'vienna'))).map((l) => l.id)).toEqual(['rail', 'rail-2', 'air', 'air-2', 'river']);
  });
  it('has addresses of its own', () => {
    for (const path of ['/freight/train2', '/freight/boat2/41', '/trucks/train2-12/care', '/trucks/used/plane2-5', '/trucks/barn/boat2-3']) expect(formatAddress(parseAddress(path))).toBe(path);
    expect(parseAddress('/freight/train2/41')).toEqual({ panel: 'freight', line: 'rail-2', order: 41 });
  });
  it('is in the bank like the first one', () => {
    const booked = (more: Partial<Transaction>) => ({ kind: 'line_trip', amount: -100, trailer: null, yard: null, ...more }) as Transaction;
    for (const kind of ['line_trip', 'line_order', 'hired_truck', 'carrier', 'line_payment'] as const) {
      for (const [first, second] of [['rail', 'rail-2'], ['air', 'air-2'], ['river', 'river-2']]) expect(lineName(booked({ kind, line: second }))).toBe(lineName(booked({ kind, line: first })));
    }
    // One that a newer server has invented must not stop the page.
    expect(() => lineName(booked({ line: 'space-1' }))).not.toThrow();
    expect(whatText({ kind: 'line_emergency', what: 'elsewhere', line: 'air-2' } as Transaction)).toBe('Engine fire, it landed at another airport');
  });
  it('shares one tab with the first one, and a second row shows both', () => {
    const offers = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));
    const both = [line('rail', 'prague', 'hamburg', { carriers: [train(1)], offers: offers(3) }), line('rail-2', 'nuremberg', 'vienna', { carriers: [train(2)], offers: offers(4) })];
    const tabs = (lines: Line[], chosen: string) => show(<TypeSwitch market={{ usable: new Map() } as unknown as Market} fleet={[]} chosen={chosen} lines={{ lines }} onChoose={() => {}} />);
    const html = tabs(both, 'rail-2');
    expect([count(html, '<span>Train</span>'), count(html, '7 orders'), count(html, 'Prague to Hamburg'), count(html, 'Nuremberg to Vienna')]).toEqual([1, 1, 1, 1]);
    // Whoever knows how it goes from the first line sees no steps for beginners on the second one.
    const page = (done: object[]) => show(<LineFreight lines={{ lines: [{ ...both[0]!, orders: done } as unknown as Line, { ...both[1]!, offers: [] }] }} line={{ ...both[1]!, offers: [] }} chosen={undefined} fleet={[]} now={0} tabs={null} />);
    expect([page([]).includes('first-trip'), page([{ id: 9, state: 'done', items: [] }]).includes('first-trip')]).toEqual([true, false]);
    // With trains on one line only, nothing changes.
    expect(tabs([both[0]!, line('rail-2', 'nuremberg', 'vienna')], 'rail')).not.toContain('of-lines');
  });
});

describe('the dealer with more lines', () => {
  const models = [model('rail_1', 'rail'), model('rail_2', 'rail'), model('rail_1', 'rail-2'), model('rail_2', 'rail-2')];
  const lines = [line('rail', 'prague', 'hamburg'), line('rail-2', 'nuremberg', 'vienna')];
  it('shows each model once', () => {
    expect(byModel(models).map((m) => m.length)).toEqual([2, 2]);
    expect(count(show(<CarrierModels models={models} chosen={undefined} balance={null} />), '<li')).toBe(2);
  });
  it('asks for the stop among those of all lines, and begins where the company has something', () => {
    const deal = (all: Line[]) => show(<CarrierDeal models={models.filter((m) => m.id === 'rail_1')} all={models} lines={{ lines: all }} taken={[]} balance={99_000_000} speed={4} onNew={() => {}} />);
    const html = deal(lines);
    expect(['rail-a terminal', 'rail-b terminal', 'rail-2-a terminal', 'rail-2-b terminal'].map((s) => count(html, s))).toEqual([1, 1, 1, 1]);
    expect(html).toContain('<dt>Line</dt><dd>Prague to Hamburg</dd>');
    expect(deal([lines[0]!, { ...lines[1]!, carriers: [train(2)] } as unknown as Line])).toContain('<dt>Line</dt><dd>Nuremberg to Vienna</dd>');
    expect(deal([lines[0]!])).not.toContain('stop-line');
  });
  it('sells wagons for each line, also if the first one has no room', () => {
    const wagons = (most: number, here: Record<string, number>) => ({ kind: 'open', price: 240_000, saves: 1200, paysAfter: 200, most, here, away: 0, worth: 1 }) as unknown as OwnWagons;
    const html = show(<WagonDeal all={[{ line: lines[0]!, wagons: wagons(0, { 'rail-a': 2 }) }, { line: lines[1]!, wagons: wagons(9, { 'rail-2-a': 1 }) }]} balance={1_000_000} onSay={() => {}} />);
    expect(html).toContain('You have 3 open wagons: 2 at rail-a terminal, 1 at rail-2-a terminal.');
    expect(html).toContain('Nuremberg to Vienna');
    expect(count(html, 'type="radio"')).toBe(4);
  });
});

describe('the people with more lines', () => {
  const lines = [line('rail', 'prague', 'hamburg'), line('rail-2', 'nuremberg', 'vienna', { carriers: [train(7, { crew: [{ seat: 'driver1', member: null }] })] }), line('air', 'prague', 'vienna')];
  it('work on all lines of their kind', () => {
    expect(linesOfRole(lines, 'engineDriver').map((l) => l.id)).toEqual(['rail-2', 'rail']);
    expect(lineOfMember(lines, { role: 'engineDriver', carrier: 7 })?.id).toBe('rail-2');
    expect(freeSeats(linesOfRole(lines, 'engineDriver'), 'engineDriver').map((s) => s.carrier.id)).toEqual([7]);
    expect(lineOfMember(lines, { role: 'skipper', carrier: null })).toBeUndefined();
  });
});

describe('what only the new lines have', () => {
  it('has words for the locks of the Danube and for the other airport', () => {
    expect([whyItStands({ kind: 'lockQueue', where: 'Melk' }), whyItStands({ kind: 'chamber', where: 'Melk' })]).toEqual(['Waits for a free chamber before the lock in Melk', 'Is in the lock in Melk']);
    const part = { startsAt: 0, endsAt: 10, fromMeters: 0, toMeters: 0, off: null, stay: { kind: 'chamber', where: 'Melk' }, phase: 'chamber' };
    expect(doesNow(line('river-2', 'vienna', 'vienna'), { from: 'river-2-a', to: 'river-2-b', loads: [], parts: [part] } as never, 5)).toBe('Is in the lock in Melk');
    const air = { stops: line('air-2', 'vienna', 'vienna').stops, alternate: { ...stop('leipzig', 'leipzig'), name: 'Leipzig Airport' } } as unknown as Line;
    expect(choiceText({ id: 'elsewhere', endsAt: 'leipzig' } as never, air)).toBe('Land at Leipzig Airport');
  });
});
