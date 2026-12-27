import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parts, slots } from '../src/garage/catalogue/parts';
import { vehicleModels } from '../src/garage/catalogue/vehicles';
import { file, forServer } from './catalogue.mjs';

it('the server has the catalogue of today', () => {
  expect(JSON.parse(readFileSync(file, 'utf8')), 'the file is old, run "npm run catalogue"').toEqual(forServer({ slots, parts, vehicleModels }));
});
