import { describe, expect, it } from 'vitest';
import { problemsOf } from '../garage/catalogue/rules';
import type { Vehicle, VehicleId } from '../garage/catalogue/vehicles';
import { sizes } from './plan';
import { apart, modelsOf, nameOf, sizeOf, trailerOf, withTrailers } from './vehicle';

describe('the vehicles of the yard', () => {
  it('are the ones of the garage, with everything on them', () => {
    const vehicle = { model: 'longhaul', paint: { main: '#123456' }, parts: { lightbar: 'lightbar-round' } } as const;
    expect(modelsOf([{ id: 7, number: 2, isHome: true, vehicle }]).get(7)).toEqual({ kind: 'truck', vehicle, trailer: trailerOf(vehicle) });
  });

  it('are the inherited ones when nobody says more', () => {
    const models = modelsOf([{ id: 1, number: 1, isHome: true }, { id: 2, number: 2, isHome: true, kind: 'van' }]);
    expect([...models.values()]).toEqual([{ kind: 'truck', vehicle: { model: 'bozena' }, trailer: trailerOf({ model: 'bozena' }) }, { kind: 'van', vehicle: { model: 'flea' }, trailer: null }]);
  });

  it('have a trailer in their own colours, but vans have none', () => {
    const trailer = trailerOf({ model: 'regional', paint: { main: '#123456' }, parts: { scheme: 'scheme-wave' } })!;
    expect(trailer).toMatchObject({ model: 'curtain', paint: { main: '#123456', second: '#fff3dc' }, parts: { scheme: 'scheme-wave' } });
    expect(problemsOf(trailer)).toEqual([]);
    expect([trailerOf({ model: 'flea' }), trailerOf({ model: 'van' })]).toEqual([null, null]);
  });

  it('pull what the page says, or nothing', () => {
    const trailer = { model: 'tipper', cargo: 'coal' } as const;
    const pulled = (more: object) => modelsOf([{ id: 1, number: 1, isHome: true, ...more }]).get(1)!.trailer;
    expect(pulled({ trailer })).toBe(trailer);
    expect(pulled({ trailer: null })).toBeNull();
    expect(pulled({ trailer: undefined })).toMatchObject({ model: 'curtain' });
    expect(pulled({ kind: 'van', trailer })).toBeNull();
  });

  it('know their size', () => {
    const size = (model: VehicleId, trailer: Vehicle | null = null) => sizeOf({ vehicle: { model }, trailer });
    expect([size('heavy', { model: 'curtain' }), size('van')]).toEqual([sizes.truck, sizes.van]);
    expect(size('flea').x).toBeLessThan(sizes.van.x);
    expect(size('heavy').x).toBeLessThan(sizes.truck.x);
    expect(size('tipper').y).toBeLessThan(size('reefer').y);
    expect(sizeOf({ vehicle: { model: 'container', cargo: 'container' }, trailer: null }).y).toBeGreaterThan(size('container').y + 2);
  });

  it('are never mixed up with trailers of the same id', () => {
    const all = withTrailers([{ id: 1, number: 1, isHome: true }, { id: 0, number: 2, isHome: false }], [{ id: 1, number: 1, vehicle: { model: 'reefer' } }, { id: 0, number: 2, vehicle: { model: 'tipper' } }]);
    expect(modelsOf(all).size).toBe(4);
    expect(all.slice(2).map((t) => [apart(t.id), t.kind, t.isHome])).toEqual([[1, 'trailer', true], [0, 'trailer', true]]);
    expect(modelsOf(all).get(apart(1))).toEqual({ kind: 'trailer', vehicle: { model: 'reefer' }, trailer: null });
  });
});

it('calls vehicles by their name, or else by their number', () => {
  expect(nameOf({ number: 3 })).toBe('Truck 3');
  expect(nameOf({ number: 3, kind: 'van' })).toBe('Van 3');
  expect(nameOf({ number: 3, kind: 'trailer' })).toBe('Trailer 3');
  expect(nameOf({ number: 3, kind: 'van', name: 'Flea' })).toBe('Flea');
});
