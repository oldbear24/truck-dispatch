import { expect, it } from 'vitest';
import { countryOf } from './country';

it('knows the signs of the countries', () => {
  expect(['CZ', 'DE', 'PL', 'SK'].map((code) => countryOf(code).sign)).toEqual(['CZ', 'D', 'PL', 'SK']);
  expect(countryOf('SK').name).toBe('Slovakia');
});

it('shows the code of a country that it does not know', () => {
  expect(countryOf('AT')).toEqual({ sign: 'AT', name: 'AT' });
});
