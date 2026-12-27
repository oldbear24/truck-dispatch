import { expect, it } from 'vitest';
import type { Freight, Place } from './api';
import { byLoads, loadsByPlace, shortPlaceName } from './places';

const from = (fromPlace: string) => ({ fromPlace }) as Freight;

it('leaves out the kind of a place where a symbol shows it', () => {
  expect(['Altenwerder container port', 'Westhafen river port', 'Nordhafen canal port', 'Billwerder rail terminal', 'Horní Počernice warehouse district', 'Kaditz wholesale market', 'Borská pole industrial area', 'Kladno town centre'].map(shortPlaceName))
    .toEqual(['Altenwerder', 'Westhafen', 'Nordhafen', 'Billwerder', 'Horní Počernice', 'Kaditz', 'Borská pole', 'Kladno']);
  // A name that would be only a city or nothing stays whole.
  expect(['Rostock seaport', 'Port', 'Old quarry'].map(shortPlaceName)).toEqual(['Rostock seaport', 'Port', 'Old quarry']);
});

it('counts the loads at each place and puts the busy ones first', () => {
  const loads = loadsByPlace([from('rail'), from('port'), from('rail')]);
  expect([...loads]).toEqual([['rail', 2], ['port', 1]]);
  const places = ['market', 'port', 'warehouse', 'rail'].map((id) => ({ id }) as Place);
  expect(byLoads(places, loads).map((p) => p.id)).toEqual(['rail', 'port', 'market', 'warehouse']);
});
