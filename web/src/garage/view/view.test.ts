import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { vehicleModels } from '../catalogue/vehicles';
import { arrange } from '../models/art';
import { createFlatModel } from '../models/flatModel';
import { type Box, cameraFor, limitLook, lookAtPart, project, spotIn, start, turnTo } from './camera';
import { levelAfter, recallLevel, sharpness } from './device';
import { drawFlat } from './flat';
import { hull } from './picture';
import { VehicleView } from './VehicleView';
import { colourName, vehicleText } from './words';

const box: Box = { min: [-7.5, 0, -1.4], max: [4.8, 4, 1.4] };
const size = { width: 900, height: 600 };

describe('the camera', () => {
  it('finds a place on a vehicle of any size', () => {
    const rounded = (at: [number, number, number]) => spotIn(box, at).map((v) => Number(v.toFixed(6)));
    expect(rounded([1, 0, 0.5])).toEqual([4.8, 0, 0]);
    expect(rounded([0, 1, 1])).toEqual([-7.5, 4, 1.4]);
  });

  it('shows nearly the whole box from everywhere', () => {
    for (let around = -180; around < 180; around += 15) {
      for (const above of [2, 13, 40, 62]) {
        for (const shape of [size, { width: 390, height: 600 }]) {
          for (let i = 0; i < 8; i++) {
            const spot = [0, 1, 2].map((axis) => ((i >> axis) & 1 ? box.max : box.min)[axis]!) as [number, number, number];
            const [x, y, depth] = project(spot, { around, above, zoom: 1 }, box, shape);
            expect(depth).toBeGreaterThan(0);
            for (const [v, end] of [[x, shape.width], [y, shape.height]] as const) {
              expect(v / end).toBeGreaterThan(-0.09);
              expect(v / end).toBeLessThan(1.09);
            }
          }
        }
      }
    }
  });

  it('stays above the floor and near the vehicle', () => {
    expect(limitLook({ around: 190, above: -20, zoom: 0.2 })).toEqual({ around: -170, above: 2, zoom: 1 });
    expect(limitLook({ around: -540, above: 90, zoom: 99 })).toEqual({ around: -180, above: 62, zoom: 4 });
    expect(cameraFor({ ...start, above: 2 }, box, 1.5).at[1]).toBeGreaterThan(box.max[1] / 2);
  });

  it('comes near to a part, and has it in the middle', () => {
    const [x, y] = project([3, 1, 1.2], { ...start, zoom: 2 }, box, size, [3, 1, 1.2]);
    expect([x, y].map(Math.round)).toEqual([450, 300]);
  });

  it('turns the shorter way', () => {
    expect(turnTo(170, -170)).toBe(190);
    expect(turnTo(-170, 170)).toBe(-190);
    expect(turnTo(10, 40)).toBe(40);
  });

  it('turns to a part only when it is on another side', () => {
    expect(lookAtPart(start, [3, 1, 1.2], box)).toBe(start);
    expect(lookAtPart({ ...start, around: 0 }, [3, 1, 1.2], box).around).toBe(48);
    expect(lookAtPart({ ...start, around: 180 }, [-5, 1, -1.2], box).around).toBe(-118);
    const behind = { ...start, around: 180 };
    expect(lookAtPart(behind, [3, 1, 0], box)).toBe(behind);
  });
});

describe('the device', () => {
  it('gets a simpler picture when it is slow', () => {
    expect(levelAfter('full', [8, 200, 9, 10, 9])).toBe('full');
    expect(levelAfter('full', [60, 70, 80])).toBe('light');
    expect(levelAfter('light', [60, 70, 80])).toBe('light');
    expect(levelAfter('light', [160, 170, 180])).toBe('still');
    expect(recallLevel()).toBeNull(); // there is no storage here
  });

  it('never gets more points than it can use', () => {
    expect(sharpness(size, 3, 'full')).toBe(2);
    expect(sharpness(size, 3, 'light')).toBe(1);
    expect(sharpness({ width: 3840, height: 2160 }, 2, 'full')).toBeLessThan(1);
  });
});

describe('the drawing without a graphics card', () => {
  it('shows every vehicle in the middle of a clear picture', () => {
    const small = { width: 120, height: 80 };
    for (const { id } of vehicleModels) {
      const { shape, box: around } = createFlatModel({ model: id });
      const pixels = drawFlat(shape, around, start, small);
      const isFilled = (x: number, y: number) => pixels[(y * small.width + x) * 4 + 3]! > 0;
      const filled = Array.from({ length: 120 * 80 }, (_, i) => isFilled(i % 120, Math.floor(i / 120))).filter(Boolean).length;
      expect(filled, id).toBeGreaterThan(120 * 80 * 0.1);
      expect(filled, id).toBeLessThan(120 * 80 * 0.75);
      expect(isFilled(0, 0) || isFilled(119, 0), id).toBe(false);
    }
  });
});

describe('the pictures on a vehicle', () => {
  it('all have a place of their own', () => {
    const sizes = [[4.4, 0.86], [1, 1], [1, 1], [0.5, 0.12], [0.8, 0.17], [0.4, 0.4]] as const;
    const spots = arrange(sizes, 1024);
    spots.forEach((a, i) => {
      expect(a.x + a.w <= 1024 && a.y + a.h <= 1024 && a.w > 40).toBe(true);
      for (const b of spots.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    });
  });
});

describe('in words', () => {
  it('says what one sees', () => {
    expect(vehicleText({ model: 'bozena', name: 'Božena', dirt: 0.4, condition: { engine: 25, brakes: 70 }, parts: { horns: 'horns-twin', mascot: 'mascot-dog' } }, { model: 'flatbed', cargo: 'timber' }))
      .toBe('Božena, Vltan 41, green and cream, a bit dirty. With twin horns and dog. Needs care: engine, 25 %, bad. Behind it: Flatbed, blue. Cargo: timber.');
    expect(colourName('#ffffff')).toBe('white');
    expect(colourName('#5f9fc4')).toBe('light blue');
  });

  it('is there before anything has loaded, with every part as a button', () => {
    const page = renderToStaticMarkup(createElement(VehicleView, { vehicle: { model: 'flea', name: 'Flea', condition: { brakes: 41.6 } }, trailer: null, onSelectPart: () => {} }));
    expect(page).toContain('Flea, Passero 1, light blue and cream.');
    expect(page).toContain('aria-label="Brakes, 42 %, worn"');
    expect(page.match(/<button/g)).toHaveLength(10);
    expect(renderToStaticMarkup(createElement(VehicleView, { vehicle: { model: 'flea' } }))).not.toContain('<button');
  });
});

it('finds the outline around some points', () => {
  const around = hull([[0, 0], [10, 0], [5, 5], [10, 10], [0, 10], [2, 7]]);
  expect(around).toHaveLength(4);
  expect(new Set(around.map(String))).toEqual(new Set(['0,0', '10,0', '10,10', '0,10']));
});
