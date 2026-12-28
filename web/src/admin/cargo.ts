import type { TrailerKind } from '../api';
import type { Place } from './api';

interface Cargo { id: string; minTonnes: number; maxTonnes: number; places: string[]; trailer: TrailerKind }

/** Mirrors Cargoes, SpecialCargoes and SeasonalCargoes in server/internal/sim/economy.go, because the server tells nobody which there are. It checks every load again. */
export const cargoes: Cargo[] = [
  { id: 'pallets', minTonnes: 8, maxTonnes: 24, places: ['warehouse', 'industrial'], trailer: 'curtain' },
  { id: 'beverages', minTonnes: 18, maxTonnes: 24, places: ['warehouse', 'market', 'industrial'], trailer: 'curtain' },
  { id: 'paper', minTonnes: 16, maxTonnes: 24, places: ['industrial', 'warehouse', 'port'], trailer: 'curtain' },
  { id: 'furniture', minTonnes: 5, maxTonnes: 12, places: ['warehouse'], trailer: 'curtain' },
  { id: 'food', minTonnes: 10, maxTonnes: 22, places: ['market', 'warehouse'], trailer: 'curtain' },
  { id: 'steel', minTonnes: 20, maxTonnes: 25, places: ['industrial'], trailer: 'curtain' },
  { id: 'car_parts', minTonnes: 6, maxTonnes: 18, places: ['industrial', 'warehouse'], trailer: 'curtain' },
  { id: 'machinery', minTonnes: 8, maxTonnes: 24, places: ['industrial', 'port'], trailer: 'curtain' },
  { id: 'parcels', minTonnes: 4, maxTonnes: 14, places: ['warehouse'], trailer: 'curtain' },
  { id: 'grain', minTonnes: 22, maxTonnes: 25, places: ['port', 'rail', 'industrial'], trailer: 'tipper' },
  { id: 'timber', minTonnes: 18, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'curtain' },
  { id: 'containers', minTonnes: 10, maxTonnes: 25, places: ['port', 'rail'], trailer: 'container' },
  // Those that need a special trailer all year
  { id: 'frozen_food', minTonnes: 10, maxTonnes: 22, places: ['market', 'warehouse'], trailer: 'reefer' },
  { id: 'dairy', minTonnes: 12, maxTonnes: 22, places: ['market', 'warehouse'], trailer: 'reefer' },
  { id: 'fish', minTonnes: 6, maxTonnes: 18, places: ['port', 'market', 'warehouse'], trailer: 'reefer' },
  { id: 'coal', minTonnes: 22, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'tipper' },
  { id: 'sand', minTonnes: 22, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'tipper' },
  { id: 'sea_goods', minTonnes: 12, maxTonnes: 25, places: ['port', 'rail'], trailer: 'container' },
  // Those that the cities send only in one season
  { id: 'building_material', minTonnes: 20, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'curtain' },
  { id: 'plants', minTonnes: 4, maxTonnes: 14, places: ['market', 'warehouse'], trailer: 'curtain' },
  { id: 'cooled_food', minTonnes: 10, maxTonnes: 20, places: ['market', 'warehouse'], trailer: 'reefer' },
  { id: 'potatoes', minTonnes: 20, maxTonnes: 25, places: ['market', 'warehouse'], trailer: 'curtain' },
  { id: 'salt', minTonnes: 20, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'tipper' },
  { id: 'heating_material', minTonnes: 18, maxTonnes: 25, places: ['industrial', 'port', 'rail'], trailer: 'tipper' },
];

/** No trailer may carry more. What is really heavy can weigh more, for somebody who takes the risk. See weight.go. */
export const legalTonnes = 25;
const heavy = ['steel', 'timber', 'beverages', 'paper', 'grain', 'coal', 'sand', 'salt', 'containers'];
export const mostTonnes = ({ id, maxTonnes }: Pick<Cargo, 'id' | 'maxTonnes'>) => (heavy.includes(id) ? 30 : maxTonnes);

/** Where a cargo can be loaded and unloaded. */
export const suitable = (cargo: Cargo, places: Place[]) => places.filter((p) => cargo.places.includes(p.kind));
