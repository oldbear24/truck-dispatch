import { expect, it } from 'vitest';
import type { Vehicle, VehicleId } from '../garage/catalogue/vehicles';
import { createFlatModel } from '../garage/models/flatModel';
import { drawShape } from '../garage/view/flat';
import { footOf, frontView } from './front';
import { sheet } from './frontView';
import { trailerOf } from './vehicle';

const scale = 20;
const size = { width: sheet.width * scale, height: sheet.height * scale };

/** Draws a vehicle and tells how much of the sheet it fills, and its average colour. */
function look(vehicle: Vehicle, snow = 0) {
  const { shape, box } = createFlatModel(vehicle, trailerOf(vehicle));
  const points = drawShape(shape, frontView(footOf(vehicle, box.max[0]), scale, snow), size);
  const spots = Array.from({ length: points.length / 4 }, (_, i) => i).filter((i) => points[i * 4 + 3]);
  const [xs, ys] = [spots.map((i) => i % size.width), spots.map((i) => Math.floor(i / size.width))];
  const [red, green, blue] = [0, 1, 2].map((c) => spots.reduce((sum, i) => sum + points[i * 4 + c]!, 0) / spots.length) as [number, number, number];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), red, green, blue };
}

it.each(['bozena', 'regional', 'longhaul', 'heavy', 'flea', 'van', 'curtain', 'reefer', 'tipper', 'container'] satisfies VehicleId[])('shows all of %s, standing on the ground', (model) => {
  const { left, right, top, bottom } = look({ model });
  expect(left).toBeGreaterThan(0);
  expect(right).toBeLessThan(size.width - 1);
  expect(left + right).toBeGreaterThan(size.width - 8);
  expect(left + right).toBeLessThan(size.width + 8);
  expect(top).toBeGreaterThan(0);
  expect(Math.abs(bottom - (sheet.height - sheet.below) * scale)).toBeLessThan(6);
});

it('shows the colours of the player, and snow on the roof', () => {
  const [red, blue] = ['#d02020', '#2020d0'].map((main) => look({ model: 'regional', paint: { main } }));
  expect(red!.red).toBeGreaterThan(red!.blue + 20);
  expect(blue!.blue).toBeGreaterThan(blue!.red + 20);
  const sum = ({ red, green, blue }: ReturnType<typeof look>) => red + green + blue;
  const dark: Vehicle = { model: 'van', paint: { main: '#202830' } };
  expect(sum(look(dark, 1))).toBeGreaterThan(sum(look(dark)) + 40);
});
