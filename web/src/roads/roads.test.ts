import { expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import { decodeLine, percent } from './roadMap';

it('reads the lines of the server, with the longitude first', () => {
  // The example from the description of the format
  expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  expect(decodeLine('')).toEqual([]);
});

it('has at most one decimal place', () => {
  expect([0, 0.1, 12.4, 100].map(percent)).toEqual(['0%', '0.1%', '12.4%', '100%']);
});

it('has a page in the notebook, and a way to the map', () => {
  for (const at of ['/notebook/roads', '/map?roads']) expect(formatAddress(parseAddress(at))).toBe(at);
});
