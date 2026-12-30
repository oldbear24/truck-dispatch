import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { City, Truck } from './api';
import { Cities, isNotOpen, notOpenText } from './cities';
import { HomeCities } from './Entrance';
import { SendTruck } from './panels/Freight';

// The style of the map asks for the address of the page.
vi.hoisted(() => vi.stubGlobal('location', new URL('http://localhost/')));

const city = (id: string, name: string, isOpen?: boolean): City => ({ id, name, country: 'AT', lon: 14, lat: 47, places: [], ...(isOpen !== undefined && { isOpen }) });
const cities = [city('prague', 'Prague', true), city('graz', 'Graz', false), city('kiel', 'Kiel')];
const page = (content: React.ReactNode) => renderToStaticMarkup(<Cities value={new Map(cities.map((c) => [c.id, c]))}>{content}</Cities>);

it('takes a city as open unless the server says something else', () => {
  expect(cities.map(isNotOpen)).toEqual([false, true, false]);
  expect(notOpenText(['Graz'])).toBe('Graz is not open yet, because the game still waits for its part of the map.');
  expect(notOpenText(['Graz', 'Linz', 'Vienna'])).toBe('Graz, Linz and Vienna are not open yet, because the game still waits for their part of the map.');
});

it('offers no city as home that is not open', () => {
  const html = page(<select><HomeCities cities={cities} /></select>);
  expect(html).toMatch(/<option value="graz" disabled="">Graz, not open yet<\/option>/);
  expect(html).toMatch(/<option value="kiel">Kiel<\/option>/);
});

it('sends nobody there', () => {
  const truck = { id: 1, number: 1, type: 'truck', name: 'Božena', cityId: 'prague', placeId: null, trip: null, next: null } as unknown as Truck;
  expect(page(<SendTruck city="graz" fleet={[truck]} />)).not.toContain('<a');
  expect(page(<SendTruck city="kiel" fleet={[truck]} />)).toContain('Plan an empty trip here');
});
