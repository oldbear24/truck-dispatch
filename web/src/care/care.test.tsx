import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import type { Truck, Wear } from '../api';
import { carePartsOf, careParts, type CarePart } from '../garage/catalogue/maintenance';
import { lineName } from '../panels/Bank';
import { truckState } from '../text';
import { CareShort, WearLine } from './CarePart';
import { PartLine, StateMark } from './Wear';
import { Rule } from './FleetCare';
import { about, leftText, ruleCost, shortName, stateOf } from './words';

const page = (content: ReactNode) => renderToStaticMarkup(content);
const textOf = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('the parts of a vehicle', () => {
  it('all have words', () => {
    for (const part of carePartsOf('tractor', 3)) {
      expect(about[part as keyof typeof about].does, part).toBeTruthy();
      expect(shortName[part], part).toBeTruthy();
    }
    expect(Object.keys(shortName).sort()).toEqual(Object.keys(careParts).sort());
  });

  it('have a friendly word from 40 on, and matter only below 30', () => {
    expect([100, 40, 39.9, 30, 29.9, 0].map(stateOf)).toEqual(['good', 'good', 'soon', 'soon', 'worn', 'worn']);
    expect([leftText(35, 1870), leftText(31, 20), leftText(80, 86_600), leftText(12, 0), leftText(70, null)]).toEqual(['1,900 km left', '100 km left', '87,000 km left', 'Time for a new one', '']);
  });

  it('differ by more than their colour', () => {
    const marks = (['good', 'soon', 'worn'] as const).map((state) => page(<StateMark state={state} />).replace(/is-\w+/, ''));
    expect(new Set(marks).size).toBe(3);
    const line = (percent: number, isPlanned = false) => textOf(page(<PartLine care={{ part: 'oil', percent, kmLeft: 500 }} isChosen={false} isPlanned={isPlanned} onChoose={() => {}} />));
    expect(line(34)).toBe('Oil and filters Soon 500 km left 34 percent');
    expect(line(34, true)).toContain('On the list');
  });
});

describe('the care for a vehicle', () => {
  const short = (care: NonNullable<Truck['own']>['care']) => textOf(page(<CareShort truck={{ id: 1, name: 'Božena', own: { care } } as unknown as Truck} />));

  it('wants nothing from somebody for whom everything is done', () => {
    expect(short({ way: 'all', due: [], planned: 0 })).toBe('Care Everything is done for me All parts are kept in order, and you pay for it with each trip. Look at its parts');
    expect(page(<CareShort truck={{ id: 1, own: {} } as unknown as Truck} />)).toBe('');
  });

  it('says what waits for a decision', () => {
    expect(short({ way: 'self', due: ['tyres-1', 'oil'], planned: 0 })).toContain('Front tyres and oil: look at it soon.');
    expect(short({ way: 'rules', due: ['gearbox'], planned: 0 })).toContain('Your rule cannot replace: gearbox. Please look at that.');
    expect(short({ way: 'self', due: ['oil'], planned: 1 })).toContain('1 new part before the next trip. Also look at: oil.');
  });

  it('is one line in a plan, and only if there is something to say', () => {
    const line = (wear: Wear | null | undefined) => textOf(page(<WearLine wear={wear} truck={{ id: 1, name: 'Božena' }} speed={4} />));
    const calm = { moreFuel: 0, risk: 'usual', because: [] as CarePart[], repairs: null } as const;
    expect([line(null), line(undefined), line(calm)]).toEqual(['', '', '']);
    expect(line({ ...calm, moreFuel: 3, risk: 'higher', because: ['tyres-1', 'oil'] })).toBe('It breaks down more easily and needs 3% more fuel, because of its front tyres and oil. Look after Božena');
    expect(line({ ...calm, moreFuel: 1, because: ['oil'] })).toContain('It needs 1% more fuel, because of its oil.');
    expect(line({ ...calm, repairs: { shop: 'city', items: [{ part: 'brakes', quality: 'original' }], price: 13_500, minutes: 28 } })).toBe('First the workshop: brakes. That takes 7 min and costs €135, which is in the numbers below.');
    expect(line({ ...calm, repairs: { shop: 'own', items: [{ part: 'oil', quality: 'cheap' }], price: 4000, minutes: 12 } })).toContain('First your workshop: oil.');
    const oil = { shop: 'city', items: [{ part: 'oil', quality: 'original' }], price: 7700, minutes: 0 } as const;
    expect(line({ ...calm, repairs: { ...oil, items: [...oil.items] }, breaksLess: 26 })).toBe('First the workshop: oil. Božena has stood there long enough for that, so you do not wait. It costs €77, which is in the numbers below. After that, it breaks down 26% less often than usual.');
    // Nobody says that it is better and worse at the same time.
    expect(line({ ...calm, repairs: { ...oil, items: [...oil.items] }, breaksLess: 10, risk: 'higher', because: ['brakes'] })).not.toContain('less often');
    expect(line({ ...calm, isLeftOut: true })).toBe('New parts wait for another trip, because this load would be late with them.');
  });

  it('says what the rule costs, and more for an earlier one', () => {
    expect([ruleCost(480, 35, 35), ruleCost(480, 35, 50)]).toEqual([480, 624]);
    const rule = textOf(page(<Rule rule={{ below: 35, where: 'any', upTo: 100_000 }} example={{ name: 'Božena', cents: 480 }} count={1} onDone={() => {}} />));
    expect(rule).toContain('For Božena, that is about €4.80 for 100 km.');
    expect(rule).toMatch(/30% 35% 40% 45% 50% in/);
  });

  it('is a stage of a trip, and holds up a vehicle that has it at once', () => {
    const names = { city: (id: string) => id, place: () => undefined } as unknown as Parameters<typeof truckState>[2];
    const truck = (more: object) => ({ id: 1, name: 'Božena', cityId: 'jena', placeId: null, trip: null, driver: { id: 1, name: 'Eva', readyAt: 0 }, own: {}, ...more }) as unknown as Truck;
    expect(truckState(truck({ own: { busy: { with: 'workshop', until: 50 } } }), 10, names)).toBe('Gets new parts in a workshop in jena');
    expect(truckState(truck({ own: { busy: { with: 'workshop', until: 50 } } }), 60, names)).toMatch(/^Waits/);
    expect(['repair', 'inspection'].map((kind) => lineName({ kind: kind as 'repair', amount: -100 }))).toEqual(['New parts', 'Mechanic for a used vehicle']);
    expect(lineName({ kind: 'repair', amount: 3691 })).toBe('Money back for new parts');
  });

  it('has addresses of its own', () => {
    for (const path of ['/trucks/care', '/trucks/4/care', '/trucks/4/book']) expect(formatAddress(parseAddress(path))).toBe(path);
  });
});
