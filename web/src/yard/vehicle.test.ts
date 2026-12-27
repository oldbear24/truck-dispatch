import { describe, expect, it } from 'vitest';
import { problemsOf } from '../garage/catalogue/rules';
import { sizeOf, sizes } from './plan';
import { modelsOf, nameOf, trailerOf } from './vehicle';

describe('the vehicles of the yard', () => {
  it('are the ones of the garage, with everything on them', () => {
    const vehicle = { model: 'longhaul', paint: { main: '#123456' }, parts: { lightbar: 'lightbar-round' } } as const;
    expect(modelsOf([{ id: 7, number: 2, isHome: true, vehicle }]).get(7)).toEqual({ kind: 'truck', vehicle });
  });

  it('are the inherited ones when nobody says more', () => {
    const models = modelsOf([{ id: 1, number: 1, isHome: true }, { id: 2, number: 2, isHome: true, kind: 'van' }]);
    expect([...models.values()]).toEqual([{ kind: 'truck', vehicle: { model: 'bozena' } }, { kind: 'van', vehicle: { model: 'flea' } }]);
  });

  it('have a trailer in their own colours, but vans have none', () => {
    const trailer = trailerOf({ model: 'regional', paint: { main: '#123456' }, parts: { scheme: 'scheme-wave' } })!;
    expect(trailer).toMatchObject({ model: 'curtain', paint: { main: '#123456', second: '#fff3dc' }, parts: { scheme: 'scheme-wave' } });
    expect(problemsOf(trailer)).toEqual([]);
    expect([trailerOf({ model: 'flea' }), trailerOf({ model: 'van' })]).toEqual([null, null]);
  });

  it('know their size', () => {
    expect([sizeOf('heavy'), sizeOf('van')]).toEqual([sizes.truck, sizes.van]);
    expect(sizeOf('flea').x).toBeLessThan(sizes.van.x);
  });
});

it('calls vehicles by their name, or else by their number', () => {
  expect(nameOf({ number: 3 })).toBe('Truck 3');
  expect(nameOf({ number: 3, kind: 'van' })).toBe('Van 3');
  expect(nameOf({ number: 3, kind: 'van', name: 'Flea' })).toBe('Flea');
});
