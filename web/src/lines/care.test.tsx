import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { carrierParts, type CarrierKind } from '../garage';
import type { Carrier, EnergyQuote, Line } from './api';
import { CareShort, TankPart } from './CareShort';
import { effectTexts, energyText, hourText, partNames, partOf, workName } from './careWords';
import { EnergyPart } from './EnergyPart';

const none = { energy: 0, slower: 0, lessTonnes: 0, stop: 0 };
const fuel: EnergyQuote = { unit: 'kg', needs: 290, least: 590, most: 1600, amount: 590, buys: 230, per100: 11_800, price: 27_140, left: 300 };

describe('the parts of a train, a plane and a boat', () => {
  it('have a name for everything that the model shows', () => {
    for (const kind of Object.keys(carrierParts) as CarrierKind[]) {
      expect(Object.keys(partNames(kind)).sort()).toEqual(Object.keys(carrierParts[kind]).sort());
      for (const part of Object.keys(carrierParts[kind])) expect([partOf(kind, part).does.length > 10, partOf(kind, part).below.startsWith('it') || partOf(kind, part).below.startsWith('an')]).toEqual([true, true]);
    }
    expect([partOf('train', 'new').name, workName('boat', 'check'), workName('boat', 'hull')]).toEqual(['new', 'Check', 'Hull below the water']);
  });

  it('do something bad only when they are worn', () => {
    expect(effectTexts(none, 'train')).toEqual([]);
    expect(effectTexts({ energy: 4, slower: 2.25, lessTonnes: 28.8, stop: 50 }, 'train')).toEqual(['It needs 4% more current.', 'It is 2.3% slower.', 'It may pull 28.8 t less.', 'An emergency takes 50% longer.']);
    expect(effectTexts({ ...none, energy: 1, lessTonnes: 0.07 }, 'plane')).toEqual(['It needs 1% more fuel.', 'It may carry 0.07 t less.']);
  });

  it('have a tank beside them, but not a locomotive', () => {
    const html = (unit: 'kg' | 'kWh', tank: Carrier['tank']) => renderToStaticMarkup(<TankPart line={{ kind: 'plane', energy: { unit, prices: [], hours: null } } as unknown as Line} carrier={{ id: 3, tank } as Carrier} />);
    expect(html('kg', { amount: 360, size: 1600 })).toMatch(/Tank.*Now.*360 kg.*A full tank is 1,600 kg\./s);
    expect(html('kWh', null)).toBe('');
  });

  it('wait for the player on the page', () => {
    const html = (more: Partial<Carrier>) => renderToStaticMarkup(<CareShort line={{ id: 'air', kind: 'plane', energy: { unit: 'kg', prices: [], hours: null } } as unknown as Line} carrier={{ id: 3, number: 1, model: 'm', stop: null, trip: null, parts: { left: 80, tyres: 38 }, tank: { amount: 360, size: 1600 }, ...more }} />);
    expect(html({ due: ['tyres', 'check'], dirt: 70 })).toMatch(/Tyres and brakes and the check: please look at it\..*It is very dirty\./s);
    expect(html({})).toMatch(/All parts are good\..*It is clean\./s);
    expect(html({ parts: undefined })).toBe('');
  });
});

describe('the energy of a trip', () => {
  it('says what is bought, and what is there already', () => {
    expect(energyText(fuel)).toBe('360 kg are in the tank, and 230 kg are bought for €271, at €118.00 for 100 kg. After a quiet trip, 300 kg are left.');
    expect(energyText({ ...fuel, buys: 0, price: 0 })).toBe('The tank is full enough, so nothing has to be bought. After a quiet trip, 300 kg are left.');
    expect(energyText({ ...fuel, unit: 'kWh', needs: 5_200, per100: 1_400, price: 72_800 })).toBe('It needs 5,200 kWh for €728, at €14.00 for 100 kWh.');
    const current = { ...fuel, unit: 'kWh' as const, needs: 5_200, buys: 5_200, per100: 1_400, ownPer100: 1_150 };
    expect(energyText({ ...current, own: 3_000, price: 65_300 })).toBe('It needs 5,200 kWh for €653. 3,000 kWh of it come from your own store at €11.50 for 100 kWh, and the rest costs €14.00 for 100 kWh.');
    expect(energyText({ ...current, own: 5_200, price: 59_800 })).toBe('It needs 5,200 kWh for €598, all of it from your own store at €11.50 for 100 kWh.');
    expect(energyText({ ...fuel, own: 230, ownPer100: 10_900, price: 25_070 })).toMatch(/^360 kg are in the tank, and 230 kg are filled in for €251, all of it from your own store at €109\.00 for 100 kg\./);
  });

  it('is cheaper for a train at night', () => {
    const energy: Line['energy'] = { unit: 'kWh', prices: [], hours: Array.from({ length: 24 }, (_, h) => (h < 6 ? 80 : h < 9 ? 125 : 100)) };
    expect([2.5, 7, 12, 24.1].map((h) => hourText({ energy }, h)?.text)).toEqual(['Cheap current, 20% less', 'Dear current, 25% more', 'Usual price for current', 'Cheap current, 20% less']);
    expect(hourText({ energy: { ...energy, hours: null } }, 2)).toBeUndefined();
  });

  it('can be chosen only where there is a tank', () => {
    const line = { kind: 'boat' } as Line;
    expect(renderToStaticMarkup(<EnergyPart line={line} energy={fuel} effects={none} fuel={null} onFuel={() => {}} />)).toMatch(/type="range" min="590" max="1600".*Full tank/s);
    expect(renderToStaticMarkup(<EnergyPart line={line} energy={fuel} effects={none} />)).not.toContain('range');
    expect(renderToStaticMarkup(<EnergyPart line={line} energy={undefined} effects={undefined} />)).toBe('');
  });
});
