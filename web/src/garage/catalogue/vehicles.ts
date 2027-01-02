import type { Plate } from '../../plates/plate';
import type { Barn } from './barn';
import type { Condition } from './maintenance';
import type { PartId, Slot } from './parts';

export type Kind = 'tractor' | 'rigid' | 'van' | 'trailer';

/** All makers are invented. Each one has a face that one recognises. */
export const brands = {
  vltan: {
    name: 'Vltan', character: 'Honest trucks from a small town by a river. Simple, a bit loud, and somebody in every village can repair them.',
    face: 'Two round eyes and a grille that smiles.',
  },
  fjellmark: {
    name: 'Fjellmark', character: 'Calm trucks from the far north, made for long nights and people who like their coffee in peace.',
    face: 'Tall, narrow lamps, and a light line over the grille in the shape of a mountain.',
  },
  brockhorn: {
    name: 'Brockhorn', character: 'Heavy trucks for heavy things. Not elegant, not quick, and impressed by nothing.',
    face: 'A square jaw, two stacked lamps on each side, and a chrome bar bent like horns.',
  },
  passero: {
    name: 'Passero', character: 'Small, quick and cheerful vehicles for narrow streets. The name means sparrow.',
    face: 'Big slanted eyes and a small beak.',
  },
  grantl: {
    name: 'Grantl', character: 'Built in the mountains until 1961 by three brothers who never agreed. The trucks climb every pass, and they let everybody know it.',
    face: 'A long bonnet, a frown over the grille, and lids over both lamps.',
  },
  zorza: {
    name: 'Zorza', character: 'A small factory by the sea in the sixties that wanted to build aeroplanes, and was only allowed to build trucks.',
    face: 'A round window on the world, and a light chin like the pouch of a pelican.',
  },
} as const;
export type Brand = keyof typeof brands;

export interface Paint {
  /** All colours are written as #rrggbb. */
  main: string;
  second: string;
  /** Colour of the wheels. */
  rims: string;
}

export type VehicleId =
  | 'bozena' | 'murmel' | 'pelikan' | 'regional' | 'longhaul' | 'heavy' | 'city' | 'flea' | 'van'
  | 'curtain' | 'box' | 'reefer' | 'tipper' | 'tanker' | 'container' | 'flatbed' | 'lowloader';

export interface VehicleModel {
  id: VehicleId;
  name: string;
  brand?: Brand;
  kind: Kind;
  axles: number;
  description: string;
  /** No dealer has it. Somebody finds it in a barn. */
  isOld?: boolean;
  paint: Paint;
  /** What it has when it is new. A place that is missing here is empty, and one that is not in `slotsOf` does not exist. */
  standard: Partial<Record<Slot, PartId>>;
  /** What can be seen on it, for models that carry their cargo in the open. */
  cargo?: readonly CargoId[];
}

export const cargoes = {
  steel: 'Steel coils', timber: 'Timber', pipes: 'Pipes', container: 'A container', gravel: 'Gravel', grain: 'Grain', coal: 'Coal', sand: 'Sand', salt: 'Salt', digger: 'A digger', boiler: 'A boiler',
} as const;
export type CargoId = keyof typeof cargoes;

const steel = '#c3c9cd';
const truck: Partial<Record<Slot, PartId>> = {
  tank: 'tank-standard', wheels: 'wheels-steel', mirrors: 'mirrors-standard', exhaust: 'exhaust-low', mudguards: 'flaps-plain', scheme: 'scheme-plain',
};
const trailer: Partial<Record<Slot, PartId>> = { wheels: 'wheels-steel', mudguards: 'flaps-plain', scheme: 'scheme-plain' };

export const vehicleModels: readonly VehicleModel[] = [
  {
    id: 'bozena', name: 'Vltan 41', brand: 'vltan', kind: 'tractor', axles: 2,
    description: 'Grandfather\'s old truck. Loud, always right, and better not angry. She is green, because the paint was cheap.',
    paint: { main: '#5fa23f', second: '#f3e6c3', rims: '#b8402f' }, standard: { ...truck, exhaust: 'exhaust-stack', scheme: 'scheme-roof', visor: 'visor-chrome' },
  },
  {
    id: 'murmel', name: 'Grantl H 55', brand: 'grantl', kind: 'tractor', axles: 2, isOld: true,
    description: 'Everybody calls it Murmel, because it whistles on the way up and sleeps all winter. No dealer has one. They only turn up in barns.',
    paint: { main: '#8e2f2a', second: '#1f2328', rims: '#e6d9b2' }, standard: { ...truck, scheme: 'scheme-plain', mirrors: 'mirrors-chrome' },
  },
  {
    id: 'pelikan', name: 'Zorza Pelikan', brand: 'zorza', kind: 'tractor', axles: 2, isOld: true,
    description: 'Round like a drop of water and never in a hurry. Only a few hundred were built, and most of them carried fish.',
    paint: { main: '#3c9296', second: '#f3e8cd', rims: '#c9502f' }, standard: { ...truck, scheme: 'scheme-plain', mirrors: 'mirrors-chrome' },
  },
  {
    id: 'regional', name: 'Vltan Rovina', brand: 'vltan', kind: 'tractor', axles: 2,
    description: 'A plain truck for short and medium trips. It has everything a driver needs, and nothing else.',
    paint: { main: '#ffab1a', second: '#fff3dc', rims: steel }, standard: { ...truck, cab: 'cab-day' },
  },
  {
    id: 'longhaul', name: 'Fjellmark Nord', brand: 'fjellmark', kind: 'tractor', axles: 2,
    description: 'A quiet truck with a high cab and a real bed. Made for a whole week away from home.',
    paint: { main: '#2f6fb8', second: '#e8eef4', rims: steel }, standard: { ...truck, cab: 'cab-high', visor: 'visor-dark', tank: 'tank-long' },
  },
  {
    id: 'heavy', name: 'Brockhorn Ox', brand: 'brockhorn', kind: 'tractor', axles: 3,
    description: 'Three axles and a very big engine. It pulls what others only look at.',
    paint: { main: '#b5382c', second: '#f1e7d6', rims: steel }, standard: { ...truck, cab: 'cab-sleeper', visor: 'visor-dark', exhaust: 'exhaust-stack' },
  },
  {
    id: 'city', name: 'Passero 12', brand: 'passero', kind: 'rigid', axles: 2,
    description: 'A 12-tonne truck with its own box. Big enough for a day of deliveries, and small enough for the old town.',
    paint: { main: '#1f8a8c', second: '#f2efe4', rims: steel }, standard: { ...truck, cab: 'cab-day' },
  },
  {
    id: 'flea', name: 'Passero 1', brand: 'passero', kind: 'van', axles: 2,
    description: 'Grandfather\'s old van. It is small and fast and jumps over every bump. Grandmother wanted a car.',
    paint: { main: '#5f9fc4', second: '#f5ead0', rims: '#f5ead0' }, standard: { wheels: 'wheels-caps', roof: 'roof-rack', mirrors: 'mirrors-chrome', mudguards: 'flaps-plain', scheme: 'scheme-roof' },
  },
  {
    id: 'van', name: 'Passero Largo', brand: 'passero', kind: 'van', axles: 2,
    description: 'A large modern van with a high roof. One can stand in it, and it still finds a place to park.',
    paint: { main: '#e4e8eb', second: '#c9402f', rims: steel }, standard: { wheels: 'wheels-steel', mirrors: 'mirrors-standard', mudguards: 'flaps-plain', scheme: 'scheme-plain' },
  },
  {
    id: 'curtain', name: 'Curtainsider', kind: 'trailer', axles: 3, description: 'Curtains on both sides, so a forklift gets to every pallet. The trailer for nearly everything.',
    paint: { main: '#ffab1a', second: '#fff3dc', rims: steel }, standard: { ...trailer, scheme: 'scheme-slash' },
  },
  {
    id: 'box', name: 'Box trailer', kind: 'trailer', axles: 3, description: 'Hard walls and a lock. For things that others would like to have, too.',
    paint: { main: '#e4e8eb', second: '#2f6fb8', rims: steel }, standard: { ...trailer, scheme: 'scheme-twotone' },
  },
  {
    id: 'reefer', name: 'Reefer', kind: 'trailer', axles: 3, description: 'A fridge on wheels. The cooling unit in front hums all night.',
    paint: { main: '#eef3f6', second: '#4aa3d8', rims: steel }, standard: { ...trailer, scheme: 'scheme-wave' },
  },
  {
    id: 'tipper', name: 'Tipper', kind: 'trailer', axles: 3, description: 'For sand, coal, grain and salt. It unloads itself in a minute.',
    paint: { main: '#c9402f', second: '#f1e7d6', rims: steel }, standard: trailer, cargo: ['gravel', 'grain', 'coal', 'sand', 'salt'],
  },
  {
    id: 'tanker', name: 'Tanker', kind: 'trailer', axles: 3, description: 'For milk, oil and other things that would rather run away.',
    paint: { main: '#dfe6ec', second: '#2f6fb8', rims: steel }, standard: { ...trailer, scheme: 'scheme-band' },
  },
  {
    id: 'container', name: 'Container chassis', kind: 'trailer', axles: 3, description: 'Only a frame with locks. The container brings its own walls.',
    paint: { main: '#b5382c', second: '#e4e8eb', rims: steel }, standard: trailer, cargo: ['container'],
  },
  {
    id: 'flatbed', name: 'Flatbed', kind: 'trailer', axles: 3, description: 'A floor and nothing else, for steel, timber and everything that a crane has to lift.',
    paint: { main: '#2f6fb8', second: '#e8eef4', rims: steel }, standard: trailer, cargo: ['steel', 'timber', 'pipes'],
  },
  {
    id: 'lowloader', name: 'Low-loader', kind: 'trailer', axles: 3, description: 'Close to the ground, for machines that are too tall or too heavy for the others.',
    paint: { main: '#ffab1a', second: '#1f2a36', rims: steel }, standard: trailer, cargo: ['digger', 'boiler'],
  },
];

/** What stands on the plates of vehicles that have no number yet. Two of them are older than the company. */
const firstPlates: Partial<Record<VehicleId, string>> = { bozena: 'TD 0041', flea: 'TD 0001', murmel: 'TD 0055', pelikan: 'TD 0062' };
export const plateOf = ({ model, plate }: Pick<Vehicle, 'model' | 'plate'>): Plate => plate ?? { country: '', text: firstPlates[model] ?? 'TD 2041' };

const byId = new Map(vehicleModels.map((m) => [m.id, m]));
export const modelOf = (id: VehicleId) => byId.get(id)!;

/** The countries of the map that have a flag for the dashboard. */
export const flagIds = ['CZ', 'DE', 'PL', 'SK', 'AT', 'FI'] as const;
export type FlagId = (typeof flagIds)[number];

/** One vehicle or trailer of a player, with everything that shows on it. Only `model` is needed. */
export interface Vehicle {
  model: VehicleId;
  /** Null takes the standard part away. */
  parts?: Readonly<Partial<Record<Slot, PartId | null>>>;
  paint?: Readonly<Partial<Paint>>;
  /** Free text on the name plate, such as Božena. */
  name?: string;
  /** The number plate. Without one, it is a vehicle at the dealer. */
  plate?: Plate;
  /** Free text on the mudguards, such as the name of the company. */
  sign?: string;
  /** Small flags on the dashboard, in the order in which the truck has seen the countries. */
  flags?: readonly FlagId[];
  condition?: Condition;
  /** Only for a truck from a barn that is not finished yet. */
  barn?: Barn;
  /** From 0 for washed to 1 for very dirty. */
  dirt?: number;
  cargo?: CargoId;
  /** Colleague, the dog, on the seat beside the driver, or with his head out of the window. With "wind", his ears fly in a still picture, too. */
  dog?: 'sits' | 'out' | 'wind';
}
