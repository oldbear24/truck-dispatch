import type { Place } from './api';

interface Cargo { id: string; minTonnes: number; maxTonnes: number; places: string[] }

/** Mirrors Cargoes and SeasonalCargoes in server/internal/sim/economy.go, because the server tells nobody which there are. It checks every load again. */
export const cargoes: Cargo[] = [
  { id: 'pallets', minTonnes: 8, maxTonnes: 24, places: ['warehouse', 'industrial'] },
  { id: 'beverages', minTonnes: 18, maxTonnes: 24, places: ['warehouse', 'market', 'industrial'] },
  { id: 'paper', minTonnes: 16, maxTonnes: 24, places: ['industrial', 'warehouse', 'port'] },
  { id: 'furniture', minTonnes: 5, maxTonnes: 12, places: ['warehouse'] },
  { id: 'food', minTonnes: 10, maxTonnes: 22, places: ['market', 'warehouse'] },
  { id: 'steel', minTonnes: 20, maxTonnes: 25, places: ['industrial'] },
  { id: 'car_parts', minTonnes: 6, maxTonnes: 18, places: ['industrial', 'warehouse'] },
  { id: 'machinery', minTonnes: 8, maxTonnes: 24, places: ['industrial', 'port'] },
  { id: 'parcels', minTonnes: 4, maxTonnes: 14, places: ['warehouse'] },
  { id: 'grain', minTonnes: 22, maxTonnes: 25, places: ['port', 'rail', 'industrial'] },
  { id: 'timber', minTonnes: 18, maxTonnes: 25, places: ['industrial', 'port', 'rail'] },
  { id: 'containers', minTonnes: 10, maxTonnes: 25, places: ['port', 'rail'] },
  // Those that the cities send only in one season
  { id: 'building_material', minTonnes: 20, maxTonnes: 25, places: ['industrial', 'port', 'rail'] },
  { id: 'plants', minTonnes: 4, maxTonnes: 14, places: ['market', 'warehouse'] },
  { id: 'cooled_food', minTonnes: 10, maxTonnes: 20, places: ['market', 'warehouse'] },
  { id: 'potatoes', minTonnes: 20, maxTonnes: 25, places: ['market', 'warehouse'] },
  { id: 'salt', minTonnes: 20, maxTonnes: 25, places: ['industrial', 'port', 'rail'] },
  { id: 'heating_material', minTonnes: 18, maxTonnes: 25, places: ['industrial', 'port', 'rail'] },
];

/** Where a cargo can be loaded and unloaded. */
export const suitable = (cargo: Cargo, places: Place[]) => places.filter((p) => cargo.places.includes(p.kind));
