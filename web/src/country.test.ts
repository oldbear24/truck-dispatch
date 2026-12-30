import { expect, it } from 'vitest';
import { countryOf } from './country';

it('knows the signs of the countries', () => {
  expect(['AT', 'CZ', 'DE', 'PL', 'SK'].map((code) => countryOf(code).sign)).toEqual(['A', 'CZ', 'D', 'PL', 'SK']);
  expect(countryOf('AT').name).toBe('Austria');
});

it('shows the code of a country that it does not know', () => {
  expect(countryOf('HU')).toEqual({ sign: 'HU', name: 'HU' });
});
