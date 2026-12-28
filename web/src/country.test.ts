import { expect, it } from 'vitest';
import { countryOf } from './country';

it('knows the signs of the countries', () => {
  expect(['CZ', 'DE', 'PL'].map((code) => countryOf(code).sign)).toEqual(['CZ', 'D', 'PL']);
  expect(countryOf('PL').name).toBe('Poland');
});

it('shows the code of a country that it does not know', () => {
  expect(countryOf('SK')).toEqual({ sign: 'SK', name: 'SK' });
});
