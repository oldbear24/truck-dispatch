import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type Vehicle, vehicleModels } from '../garage/catalogue/vehicles';
import { buildVehicle } from '../garage/models/build';
import { buildService } from '../garage/models/service';
import { NumberPlate } from './NumberPlate';
import { inventedPlate, type Plate, plateShapes, plateSize } from './plate';

const countries = ['DE', 'CZ', 'PL', 'SK', 'AT', 'FI'];
/** All points of a shape. Only the dots are written as arcs. */
const pointsOf = (path: string) => (path.includes('a') ? [] : [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const));

describe('a number plate', () => {
  it('has every letter and number inside of its edge, also when there are many', () => {
    for (const country of [...countries, '', 'XX']) for (const text of ['M TD 2041', 'ABC-123', 'ABCDEFGH', 'IJKLMNOP', 'QRSTUVWX', 'YZ012345', '6789ÄÖÜ', 'WWWWWWWW', 'MMMM WW 8888', '']) {
      const shapes = plateShapes({ country, text });
      const ink = shapes.filter((s) => s.line === '#16191d');
      expect(ink.length, `${country} ${text}`).toBeGreaterThanOrEqual(text.replaceAll(/[ -]/g, '').length);
      for (const { path, width } of ink) for (const [x, y] of pointsOf(path)) {
        expect(x - width! / 2, `${country} ${text}`).toBeGreaterThan(46);
        expect(x + width! / 2, `${country} ${text}`).toBeLessThan(plateSize.width - 3);
        expect(y > 5 && y < plateSize.height - 5, `${country} ${text}`).toBe(true);
      }
    }
  });

  it('looks different in each country, and says its text to those who cannot see it', () => {
    expect(new Set(countries.map((country) => JSON.stringify(plateShapes({ country, text: 'A 1234' })))).size).toBe(countries.length);
    expect(renderToStaticMarkup(NumberPlate({ plate: { country: 'AT', text: 'W 12345 A' } }))).toContain('aria-label="Number plate W 12345 A, Austria"');
  });

  it('can be invented for the car of a stranger, always the same one, and never a bad one', () => {
    for (const country of countries) {
      const all = Array.from({ length: 600 }, (_, i) => inventedPlate(country, i));
      expect(all[7]).toEqual(inventedPlate(country, 7));
      expect(new Set(all.map((p) => p.text)).size).toBeGreaterThan(580);
      for (const { text } of all) expect(text.slice(text.indexOf(' ') + 1), text).not.toMatch(/HJ|KZ|NS|SA|SS|18|88/);
    }
    const form = (country: string) => inventedPlate(country, 3).text.replace(/[A-ZÄÖÜ]/g, 'A').replace(/\d/g, '1');
    expect([form('CZ'), form('PL'), form('SK'), form('FI')]).toEqual(['1A1 1111', 'AA 11111', 'AA 111AA', 'AAA-111']);
    expect(inventedPlate('XX', 1).country).toBe('DE');
  });
});

describe('the number plates of a vehicle', () => {
  const plate: Plate = { country: 'CZ', text: '1A2 3456' };
  /** Where a picture looks to, and whether one can read it from there. */
  const platesOf = (kit: ReturnType<typeof buildVehicle>) => kit.arts.flatMap(({ art, start }) => {
    if (art.kind !== 'number') return [];
    const { position, normal, uv } = kit.pictures;
    const corner = (i: number) => [0, 1, 2].map((axis) => position[(start + i) * 3 + axis]!) as [number, number, number];
    const [a, b] = [corner(0), corner(1)];
    const [way, right] = [Math.sign(normal[start * 3]!), uv[(start + 1) * 2]! - uv[start * 2]!];
    return [{ art, x: a[0], way, y: a[1], isReadable: Math.sign(b[2] - a[2]) * right === -way }];
  });

  it.each(vehicleModels.map((m) => m.id))('are at both ends of %s, or behind on a trailer, and can be read', (model) => {
    const vehicle: Vehicle = { model, plate };
    const found = platesOf(buildVehicle(vehicle));
    const isTrailer = vehicleModels.find((m) => m.id === model)!.kind === 'trailer';
    expect(found.map((p) => p.way).sort()).toEqual(isTrailer ? [-1] : [-1, 1]);
    for (const { art, isReadable, y } of found) {
      expect(art).toEqual({ kind: 'number', plate });
      expect(isReadable).toBe(true);
      expect(y).toBeGreaterThan(0.25);
      expect(y).toBeLessThan(1.15);
    }
  });

  it('are on service trucks, too, and a vehicle at the dealer has one without a country', () => {
    for (const kind of ['own', 'cheap'] as const) expect(platesOf(buildService({ kind, plate })).map((p) => p.art.plate)).toEqual([plate, plate]);
    expect(platesOf(buildVehicle({ model: 'bozena' }))[0]!.art.plate).toEqual({ country: '', text: 'TD 0041' });
  });
});
