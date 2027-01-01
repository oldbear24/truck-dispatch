import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parts, slots } from '../src/garage/catalogue/parts';
import { vehicleModels } from '../src/garage/catalogue/vehicles';
import { homeSlots, homeThings } from '../src/home/decor/catalogue';
import { decorItems, decorSlots } from '../src/yard/decor/catalogue';
import { file, forServer, homeFile, homeForServer, yardFile, yardForServer } from './catalogue.mjs';

it.each([
  ['vehicles', file, forServer({ slots, parts, vehicleModels })],
  ['yard', yardFile, yardForServer({ decorSlots, decorItems })],
  ['home', homeFile, homeForServer({ homeSlots, homeThings })],
])('the server has the catalogue of today: %s', (_, from, today) => {
  expect(JSON.parse(readFileSync(from, 'utf8')), 'the file is old, run "npm run catalogue"').toEqual(today);
});
