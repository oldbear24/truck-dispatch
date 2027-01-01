import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { choiceOf, formatAddress, parseAddress } from '../address';
import { findSteps } from '../garage';
import { createCover } from '../garage/carriers/build';
import { carrierFromOutside } from '../garage/carriers/photo';
import { wornAs } from '../garage/carriers/worn';
import type { CarrierFind } from '../barn/api';
import { BarnCard, BarnFind, BarnList, carrierOf } from '../barn/BarnFind';
import { addressOf as placeOf, stepsOf, textOf } from '../barn/words';
import { energyName, energyText, partOf } from '../lines/careWords';
import { lineName } from '../panels/Bank';
import { AdPage } from './AdPage';
import { type CarrierAd, keyOf } from './api';
import { addressOf, carrierInAd, hiddenParts } from './words';

const now = Date.now();
const ad: CarrierAd = {
  id: 5, seller: { name: 'Otakar', age: 57, face: 5 }, headline: 'It has always arrived', text: 'Very good soup.', type: 'train', line: 'rail', model: 'rail_1', look: { main: '#a33a2c', second: '#e9dfc3', scheme: 'band', extras: [] },
  plate: null, sign: '299 916', dirt: 0.5, body: 60, meters: 811_000_000, years: 8, city: 'prague', stop: 'prague-uhrineves', price: 4_320_000, newPrice: 12_000_000, dealerPays: 3_670_000, until: now + 9e6, check: { price: 40_000, findings: null }, talk: null,
};
const page = (more: Partial<CarrierAd> = {}) => renderToStaticMarkup(<AdPage ad={{ ...ad, ...more }} balance={10_000_000} speed={4} taken={[]} onChanged={() => {}} onBought={() => {}} />);

describe('an ad for a train, a plane or a boat', () => {
  it('has an address and a name of its own, because a truck can have the same number', () => {
    for (const a of ['/trucks/used/train-5', '/trucks/used/5', '/trucks/used', '/trucks/barn/boat-3', '/trucks/barn/3']) expect(formatAddress(parseAddress(a))).toBe(a);
    expect(formatAddress(addressOf(ad))).toBe('/trucks/used/train-5');
    expect([choiceOf(parseAddress('/trucks/used/train-5')), choiceOf(parseAddress('/trucks/used/5')), keyOf(ad)]).toEqual(['ad-train-5', 'ad-5', 'carrier-5']);
  });

  it('asks the same questions as one for a truck, and tells nothing before the check', () => {
    const before = page();
    expect(before).toMatch(/Used train.*Has driven.*What nobody has told you.*Transformer.*Check it for €400/s);
    expect(before).not.toContain('bad');
    expect(hiddenParts(ad)).toHaveLength(6);
    expect(hiddenParts({ ...ad, type: 'boat' })).not.toContain('Hull below the water');
    const after = page({ check: { price: 40_000, findings: { parts: { motors: 20, brakes: 90 }, words: null, repairs: [{ part: 'motors', price: 1_200_000, minutes: 600, defect: 'Two motors have stopped helping.' }] } } });
    expect(after).toMatch(/Motors.*20% <small>bad<\/small>.*Two motors have stopped helping\..*Time for the work/s);
  });

  it('shows on its photo only what one sees from outside', () => {
    const seen = carrierFromOutside({ ...carrierInAd(ad), name: 'Klara', company: 'Novák', condition: { motors: 3, hull: 41 }, loads: ['#fff'] });
    expect(seen).toMatchObject({ name: '', company: '', loads: [], condition: { hull: 41 }, registration: '299 916' });
  });
});

const find = (type: CarrierFind['type'], more: Partial<CarrierFind> = {}): CarrierFind => ({
  id: 3, state: 'here', type, line: { train: 'rail', plane: 'air', boat: 'river' }[type] as CarrierFind['line'], stop: 'x', city: 'prague', from: null, words: 'Dear neighbour.', price: 400_000, until: null, wayHours: 9, arrivesAt: null, shape: 'long',
  known: { model: 'rail_old', name: 'Bublina', sign: '310 072' }, barn: { isCovered: false, done: [] }, steps: [{ step: findSteps[type][0], price: 900_000, hours: 48 }], work: null, why: null, carrierId: null, ...more,
});
const shed = (f: CarrierFind) => renderToStaticMarkup(<BarnFind find={f} balance={10_000_000} speed={4} now={now} onChanged={() => {}} />);

describe('a great find', () => {
  it('has words for each of its steps', () => {
    for (const type of ['train', 'plane', 'boat'] as const) for (const step of stepsOf(find(type))) expect(textOf(find(type), step)).toMatchObject({ name: expect.stringMatching(/^[A-Z]/), does: expect.stringMatching(/\.$/) });
  });

  it('says nothing about itself before the cloth is gone', () => {
    const heard = shed(find('boat', { state: 'heard', known: null, until: now + 9e6, barn: { isCovered: true, done: [] } }));
    expect(heard).toMatch(/In an old harbour near.*Nobody knows.*Your neighbour wants.*€4,000/s);
    expect(heard).not.toMatch(/Mrož|[Ss]team|In a barn|your yard/);
    expect(shed(find('boat', { known: null, barn: { isCovered: true, done: [] } }))).toMatch(/Everybody there has stopped working.*Pull the blanket away/s);
  });

  it('is restored in five steps, and goes at the end', () => {
    expect(shed(find('train'))).toMatch(/A steam locomotive!.*Five things to repair.*Boiler.*€9,000/s);
    const done = find('train', { barn: { done: findSteps.train }, steps: [], carrierId: 12 });
    expect(shed(done)).toMatch(/It goes again!.*href="\/trucks\/train-12".*Go to Bublina/s);
    expect(renderToStaticMarkup(<BarnList finds={[done]} chosen={null} />)).toBe('');
    expect(renderToStaticMarkup(<BarnList finds={[find('train')]} chosen={choiceOf(placeOf(find('train')))} />)).toMatch(/aria-current="true".*0 of 5 steps are done/s);
    expect(renderToStaticMarkup(<BarnCard find={find('plane', { state: 'heard', until: now })} now={now} />)).toContain('/trucks/barn/plane-3');
  });

  it('looks better with each step, and its cloth is where it was', () => {
    const worn = (done: readonly string[]) => wornAs(carrierOf(find('train', { barn: { done } })));
    expect([worn([]).condition!['tyres-1'], worn(['wheels']).condition!['tyres-1']]).toEqual([7, 100]);
    expect(worn([]).dirt).toBeGreaterThan(worn(['boiler']).dirt!);
    expect(worn(findSteps.train).dirt).toBe(0);
    const { min, max } = createCover(carrierOf(find('train', { barn: { isCovered: true, done: [] } }))).box;
    expect(max.x - min.x).toBeGreaterThan(18);
  });

  it('has a name of its own in the bank', () => {
    const barn = (parts: Record<string, number>) => lineName({ kind: 'barn', amount: -50_000, parts });
    expect([barn({ lines: -50_000 }), barn({ vehicles: -50_000 })]).toEqual(['Great find', 'Old truck from a barn']);
  });

  it('burns coal, if it is a steam locomotive', () => {
    expect([energyName('kg', 'train'), energyName('kg', 'plane'), energyName('kWh', 'train')]).toEqual(['Coal', 'Fuel', 'Current']);
    expect(energyText({ unit: 'kg', least: 0, most: 0, needs: 6200, amount: 6200, buys: 6200, per100: 1600, price: 99_200, left: 0 } as Parameters<typeof energyText>[0], 'train')).toBe('It needs 6,200 kg for €992, at €16.00 for 100 kg.');
    expect([partOf('train', 'transformer', 'rail_old').name, partOf('train', 'transformer', 'rail_1').name, partOf('train', 'couplings', 'rail_old').name]).toEqual(['Boiler', 'Transformer', 'Couplings']);
  });
});
