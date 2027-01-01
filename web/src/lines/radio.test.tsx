import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadGround } from './ground';
import { callOf } from './others';
import { answersIn, heardNow, type OnAir, radioOf, silence, staysFor } from './radio';
import { RideRadio } from './RideRadio';
import { talks } from './radioWords';
import type { LinePart } from './way';

const sec = 1000;
type Stay = NonNullable<LinePart['stay']>;
const part = (phase: string, from: number, to: number, more: Partial<LinePart> = {}): LinePart => ({ startsAt: from * sec, endsAt: to * sec, fromMeters: 0, toMeters: 0, phase, off: null, stay: null as unknown as Stay, ...more });
const wait = (kind: string, from: number, to: number, where = 'Melk', by?: Stay['by']) => part(kind, from, to, { stay: { kind, where, ...(by && { by }) } as Stay });
const plane = (parts: LinePart[], more: Partial<OnAir> = {}): OnAir => ({ kind: 'plane', me: 'Bruno', parts, start: 'Prague Airport', goal: 'Vienna Airport', from: 'prague-airport', to: 'vienna-airport', seed: 'x', ...more });
const train = (parts: LinePart[], more: Partial<OnAir> = {}): OnAir => ({ kind: 'train', me: 'Train 1', parts, start: 'East', goal: 'West', seed: 'x', ...more });
const boat = (parts: LinePart[], more: Partial<OnAir> = {}): OnAir => ({ kind: 'boat', me: 'Boat 1', parts, start: 'Linz', goal: 'Bratislava', seed: 'x', ...more });
/** For every way to say the same, one trip with another seed. */
const allWords = (on: OnAir) => new Set(Array.from({ length: 60 }, (_, i) => radioOf({ ...on, seed: `s${i}` }).map((s) => `${s.from}: ${s.text}`)).flat());

beforeAll(loadGround);
describe('the radio of the lines', () => {
  it('follows a plane from its stand to the sky, with the names of the runways', () => {
    const queue = (before: number, from: number, to: number) => ({ ...wait('queue', from, to, 'Prague Airport'), before });
    const said = allWords(plane([part('boarding', 0, 60), part('taxiOut', 60, 120), queue(2, 120, 150), queue(1, 150, 180), queue(0, 180, 210), part('takeOff', 210, 240), part('climb', 240, 300)]));
    for (const text of ['Tower: Bruno, you can drive to runway 06/24.', 'Tower: Bruno, number three, please wait.', 'Bruno: Number two, Bruno.', 'Tower: Bruno, you are next. Please wait before the runway.', 'Tower: Bruno, runway 06/24 is yours. You are free for the take-off.', 'Bruno: Here we go, Bruno.']) expect(said).toContain(text);
  });
  it('says so if it is the other runway', () => {
    const off = { from: [0, 0], to: [1, 1], runway: 'prague-b' } as unknown as LinePart['off'];
    const said = [...allWords(plane([part('boarding', 0, 60), part('taxiOut', 60, 120), part('takeOff', 120, 150, { off }), part('climb', 150, 300)]))];
    expect(said).toContain('Tower: Bruno, we use runway 12/30 now. The other one is closed.');
    expect(said.join()).not.toContain('06/24');
  });
  it('lets a plane land only when the runway is free', () => {
    const said = radioOf(plane([part('approach', 0, 20), wait('holding', 20, 90), part('approach', 90, 110), part('landing', 110, 130), part('taxiIn', 130, 200)]));
    expect(said.filter((s) => /free to land|can land|come in/i.test(s.text) && !s.isCrew).map((s) => s.at)).toEqual([90 * sec]);
    expect(said.find((s) => s.at === 20 * sec)?.text).toMatch(/circle/);
  });
  it('tells a train who passes it, and when it can go on', () => {
    const said = allWords(train([part('loading', 0, 60), part('drive', 60, 120), wait('passing', 120, 180, 'Děčín', { id: 'p', kind: 'passenger', isPlayer: false }), part('drive', 180, 400), part('unloading', 400, 500)]));
    for (const text of ['Signal box: Train 1, the signal is green. You can go.', 'Signal box: Train 1, please take the side track at Děčín. A passenger train comes from behind.', 'Train 1: Side track, Train 1. Let them pass.', 'Signal box: Train 1, the line is free again. You can go on.', 'Signal box: Train 1, welcome to West. Your track is free.']) expect(said).toContain(text);
  });
  it('speaks with a boat at a lock, in a bend and at night', () => {
    const said = allWords(boat([part('loading', 0, 60), part('drive', 60, 100), wait('lockQueue', 100, 160), wait('chamber', 160, 260), part('drive', 260, 320), wait('oncoming', 320, 380, 'Riesa'), part('drive', 380, 420), part('anchor', 420, 800), part('drive', 800, 900)]));
    for (const text of ['Lock: Boat 1, your chamber is open. Come in slowly.', 'Lock: Boat 1, the gate is open. Have a good trip.', 'Another skipper: Boat 1, I come through the bend near Riesa. Please wait for me.', 'Boat 1: The anchor is down. Good night.', 'Boat 1: Good morning. The anchor is up.']) expect(said).toContain(text);
  });
  it('hears of an emergency and of bad weather at once', () => {
    const fire = radioOf(plane([part('cruise', 0, 300)], { emergency: { kind: 'engineFire', at: 50 * sec } }));
    expect(fire.map((s) => [s.from, s.isCrew])).toEqual([['Bruno', true], ['Tower', false]]);
    expect(radioOf(plane([part('cruise', 0, 300)], { hold: { kind: 'fog', since: 300 * sec } }))[0]!.text).toMatch(/fog/);
    expect(radioOf(plane([wait('queue', 0, 60, '', { id: 'f', kind: 'airliner', isPlayer: false, landsFirst: true } as Stay['by'])]))[0]!.text).toMatch(/engine fire/);
  });
  it('is calm: nobody speaks at the same time, and there is silence after an answer', () => {
    // A lock every two seconds would be a lot to say.
    const busy = boat(Array.from({ length: 60 }, (_, i) => (i % 2 ? part('drive', i * 2, i * 2 + 2) : wait('chamber', i * 2, i * 2 + 2, `L${i}`))));
    const said = radioOf(busy);
    expect(said.length).toBeGreaterThan(3);
    said.slice(1).forEach((s, i) => expect(s.at - said[i]!.at).toBeGreaterThanOrEqual(answersIn));
    const calls = said.filter((s) => !s.isCrew);
    calls.slice(1).forEach((s, i) => expect(s.at - calls[i]!.at).toBeGreaterThanOrEqual(staysFor + silence));
  });
  it('shows a call with its answer, and then nothing', () => {
    const on = train([part('loading', 0, 60), part('drive', 60, 300)]);
    const list = radioOf(on);
    expect([59, 60, 64, 75].map((s) => heardNow(list, s * sec).length)).toEqual([0, 1, 2, 0]);
    const html = renderToStaticMarkup(<RideRadio on={on} now={64 * sec} />);
    expect(html).toMatch(/aria-live="polite".*Signal box.*is-crew.*Train 1/);
  });
  it('always says the same for the same trip, and never a word with a gap', () => {
    const on = train([part('loading', 0, 60), part('drive', 60, 120), wait('signal', 120, 200, ''), part('unloading', 200, 300)], { goal: undefined });
    expect(radioOf(on)).toEqual(radioOf(on));
    for (const text of allWords(on)) expect(text).not.toMatch(/[{}]|undefined/);
  });
  it('has no gap that nobody can fill, and several ways to say everything', () => {
    for (const [topic, { says, ...more }] of Object.entries(talks)) {
      const answer = 'answer' in more ? (more.answer as readonly string[]) : [];
      for (const text of [...says, ...answer]) for (const [, name] of text.matchAll(/\{(\w+)\}/g)) expect(['me', 'place', 'runway', 'who', 'number'], topic).toContain(name);
      expect(says.length, topic).toBeGreaterThan(1);
    }
  });
  it('calls the others by their numbers, and a player by the company', () => {
    const of = (id: string, kind: 'train' | 'plane' | 'boat', model: string, more = {}) => callOf({ id, kind, model, isPlayer: false, ...more });
    expect([of('passenger-0-0-9', 'train', 'passenger'), of('plane-prague-airport-21-4', 'plane', 'airliner'), of('boat-0-0-31', 'boat', 'barge'), of('trip-7', 'train', 'rail_1', { isPlayer: true, company: 'Boss Trans' })]).toEqual(['Passenger train 9', 'Flight 2104', 'Barge 31', 'Train of Boss Trans']);
  });
});
