import { describe, expect, it } from 'vitest';
import { inventedPlate } from '../../plates/plate';
import { buildCar, carSize } from './build';
import { type CarLook, carModels, carPaint } from './look';

const look = (model: CarLook['model']): CarLook => ({ model, main: carPaint[model][0], second: carPaint[model][1], plate: inventedPlate('CZ', 1) });
const boxOf = (list: readonly number[]) => [0, 1, 2].map((k) => { const v = list.filter((_, i) => i % 3 === k); return [Math.min(...v), Math.max(...v)] as const; });

describe.each(carModels)('the small car %s', (model) => {
  const car = buildCar(look(model));
  const { long, wide, high } = carSize(model);
  it('stands on its wheels, and is as large as the road thinks', () => {
    const position = car.body.position as unknown as number[];
    expect(position.every(Number.isFinite)).toBe(true);
    const [x, y, z] = boxOf(position);
    expect(y![0]).toBeGreaterThan(-0.02);
    expect(y![0]).toBeLessThan(0.02);
    expect(y![1]).toBeLessThan(high + 0.35); // with what is on its roof
    expect(x![1] - x![0]).toBeLessThan(long + 0.25);
    expect(x![1] - x![0]).toBeGreaterThan(3);
    // Only the mirrors reach further.
    expect(z![1] - z![0]).toBeLessThan(wide + 0.5);
  });
  it('is smaller than a van, and simpler far away', () => {
    expect(long).toBeLessThan(4.3);
    expect(high).toBeLessThan(1.8);
    const small = buildCar(look(model), true);
    expect(car.body.index.length / 3).toBeLessThan(7000);
    expect(small.body.index.length).toBeLessThan(car.body.index.length * 0.75);
  });
});
