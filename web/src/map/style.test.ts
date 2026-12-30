import { expect, it, vi } from 'vitest';
import type { City } from '../api';

it('does not name the cities of the game a second time, in no language', async () => {
  vi.stubGlobal('location', { origin: 'https://game.example' });
  const { styleFor } = await import('./style');
  const vienna: City = { id: 'vienna', name: 'Vienna', country: 'AT', lon: 16.4, lat: 48.2, places: [] };
  const names = styleFor(true, [vienna]).layers.find((l) => l.id === 'places_locality');
  const filter = JSON.stringify(names && 'filter' in names && names.filter);
  // The map has the name of the country, "Wien", and the English one beside it.
  expect(filter).toContain('["!in","name","Vienna"');
  expect(filter).toContain('["!in","name:en","Vienna"');
  vi.unstubAllGlobals();
});
