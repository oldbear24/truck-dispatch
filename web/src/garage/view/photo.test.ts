import { Box3, type Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from '../models/build';
import { clear, sellersPlaces } from '../models/places';
import { type Box, phoneLens, standFor } from './camera';
import { createPlace, seenFromOutside, shotOf } from './photo';

const ads = Array.from({ length: 200 }, (_, i) => i * 7 + 1);

describe('the photo in an ad', () => {
  it('is always the same for one ad, and different for the next one', () => {
    expect(ads.map(shotOf)).toEqual(ads.map(shotOf));
    expect(new Set([1, 2, 3, 4, 5].map((ad) => shotOf(ad).place.id)).size).toBe(sellersPlaces.length);
    expect(new Set(ads.map((ad) => JSON.stringify([shotOf(ad).around, shotOf(ad).roll]))).size).toBe(ads.length);
    // Some have a thumb on it, and some do not.
    const thumbs = ads.filter((ad) => shotOf(ad).thumb).length;
    expect(thumbs).toBeGreaterThan(80);
    expect(thumbs).toBeLessThan(170);
  });

  it('shows nothing that one cannot see from outside', () => {
    const seen = seenFromOutside({
      model: 'heavy', name: 'Marta', dirt: 0.4, paint: { main: '#ffffff' }, parts: { mirrors: 'mirrors-chrome' }, flags: ['CZ'],
      condition: { body: 41, engine: 7, brakes: 3, 'tyres-1': 12 }, barn: { done: [] },
    }, 5);
    expect(seen).toEqual({ model: 'heavy', dirt: 0.4, paint: { main: '#ffffff' }, parts: { mirrors: 'mirrors-chrome' }, condition: { body: 41 }, plate: seen.plate });
    expect(JSON.stringify(seenFromOutside({ model: 'heavy', condition: { engine: 7 } }, 5))).toBe(JSON.stringify(seenFromOutside({ model: 'heavy', condition: { engine: 99 } }, 5)));
    expect(seen.plate!.text).not.toContain('TD');
  });

  it.each(vehicleModels.filter(({ kind }) => kind !== 'trailer').map(({ id }) => id))('has nearly all of a %s on it, and it is not small', (model) => {
    const { min, max } = new Box3().setFromArray(buildVehicle({ model }, null, true).body.position);
    const box: Box = { min: min.toArray(), max: max.toArray() };
    for (const ad of ads.slice(0, 60)) {
      const shot = shotOf(ad);
      const { at, target } = standFor(shot, box, 1.5);
      const [eye, out] = [new Vector3(...at), new Vector3(...at).sub(new Vector3(...target)).normalize()];
      const right = new Vector3(0, 1, 0).cross(out).normalize();
      const up = out.clone().cross(right);
      const tan = Math.tan((phoneLens / 2) * (Math.PI / 180));
      const [xs, ys]: [number[], number[]] = [[], []];
      for (let i = 0; i < 8; i++) {
        const way = new Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).sub(eye);
        const deep = -way.dot(out);
        const [x, y, r] = [way.dot(right) / deep / tan / 1.5, way.dot(up) / deep / tan, (shot.roll * Math.PI) / 180];
        xs.push((x * 1.5 * Math.cos(r) + y * Math.sin(r)) / 1.5 - shot.aside[0] * 2);
        ys.push(y * Math.cos(r) - x * 1.5 * Math.sin(r) + shot.aside[1] * 2);
      }
      const most = Math.max(...xs.map(Math.abs), ...ys.map(Math.abs));
      expect(most, `ad ${ad}`).toBeLessThan(1.12);
      expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), `ad ${ad}`).toBeGreaterThan(1.15);
    }
  });

  it.each(sellersPlaces)('nothing but short weeds stands where the vehicle is: $id', (place) => {
    const { geometry } = createPlace({ place }, 3).children[0] as Mesh;
    const position = geometry.getAttribute('position');
    expect(position.array.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < position.count; i++) {
      const far = Math.hypot(position.getX(i), position.getZ(i));
      if (far < clear - 0.2) expect(position.getY(i), `${position.getX(i)} ${position.getZ(i)}`).toBeLessThan(0.5);
    }
    // It is built once for each photo, also on a phone.
    expect(geometry.getIndex()!.count / 3).toBeLessThan(16_000);
  });
});
