// Everything that the player can put into the own flat. The server knows the same ids. A thing stands in a fixed place, as the decoration of a yard does.

export const thingKinds = ['floor', 'walls', 'lamp', 'kitchen', 'table', 'sofa', 'music', 'desk', 'rug', 'shelf', 'picture', 'plant', 'bed', 'wardrobe', 'curtains', 'basket'] as const;
export type ThingKind = (typeof thingKinds)[number];

interface SlotInfo { name: string; room: 'living' | 'bedroom' | 'both'; kind: ThingKind; /** It cannot be empty. */ isNeeded?: boolean }
export const homeSlots = {
  floor: { name: 'Floor', room: 'both', kind: 'floor', isNeeded: true },
  'walls-living': { name: 'Walls of the living room', room: 'living', kind: 'walls', isNeeded: true },
  'walls-bedroom': { name: 'Walls of the bedroom', room: 'bedroom', kind: 'walls', isNeeded: true },
  lamp: { name: 'Lamps', room: 'both', kind: 'lamp', isNeeded: true },
  kitchen: { name: 'Kitchen', room: 'living', kind: 'kitchen', isNeeded: true },
  table: { name: 'Table', room: 'living', kind: 'table', isNeeded: true },
  sofa: { name: 'Sofa', room: 'living', kind: 'sofa', isNeeded: true },
  music: { name: 'Beside the sofa', room: 'living', kind: 'music' },
  desk: { name: 'Desk', room: 'living', kind: 'desk' },
  'rug-living': { name: 'Rug in the living room', room: 'living', kind: 'rug' },
  'picture-living': { name: 'On the wall beside the window', room: 'living', kind: 'picture' },
  'plant-living': { name: 'Plant in the living room', room: 'living', kind: 'plant' },
  bed: { name: 'Bed', room: 'bedroom', kind: 'bed', isNeeded: true },
  wardrobe: { name: 'Wardrobe', room: 'bedroom', kind: 'wardrobe', isNeeded: true },
  shelf: { name: 'Shelf for small models', room: 'living', kind: 'shelf' },
  'rug-bedroom': { name: 'Rug in the bedroom', room: 'bedroom', kind: 'rug' },
  'plant-bedroom': { name: 'Plant in the bedroom', room: 'bedroom', kind: 'plant' },
  curtains: { name: 'Curtains', room: 'both', kind: 'curtains' },
  basket: { name: 'For Colleague', room: 'living', kind: 'basket' },
} as const satisfies Record<string, SlotInfo>;
export type HomeSlot = keyof typeof homeSlots;

interface Thing { id: string; name: string; kind: ThingKind; /** In whole euros of private money. What is there at the beginning costs nothing. */ price: number; /** Of a thing with a small benefit. */ level?: 1 | 2 | 3 }
export const homeThings = [
  { id: 'floor-lino', name: 'Old lino', kind: 'floor', price: 0 }, { id: 'floor-boards', name: 'Wooden boards', kind: 'floor', price: 450 }, { id: 'floor-oak', name: 'Dark oak', kind: 'floor', price: 900 },
  { id: 'walls-white', name: 'White', kind: 'walls', price: 0 }, { id: 'walls-yellow', name: 'Warm yellow', kind: 'walls', price: 150 }, { id: 'walls-blue', name: 'Quiet blue', kind: 'walls', price: 150 }, { id: 'walls-green', name: 'Sage green', kind: 'walls', price: 150 }, { id: 'walls-stripes', name: 'Striped wallpaper', kind: 'walls', price: 220 },
  { id: 'lamp-bulb', name: 'Only a bulb', kind: 'lamp', price: 0 }, { id: 'lamp-shade', name: 'Paper shade', kind: 'lamp', price: 90 }, { id: 'lamp-headlight', name: 'Old headlight', kind: 'lamp', price: 180 },
  { id: 'kitchen-plate', name: 'Hot plate and a small fridge', kind: 'kitchen', price: 0 }, { id: 'kitchen-simple', name: 'Simple kitchen', kind: 'kitchen', price: 500, level: 1 }, { id: 'kitchen-wood', name: 'Wooden kitchen', kind: 'kitchen', price: 1200, level: 2 }, { id: 'kitchen-large', name: 'Kitchen for guests', kind: 'kitchen', price: 2400, level: 3 },
  { id: 'table-crate', name: 'Freight crate', kind: 'table', price: 0 }, { id: 'table-round', name: 'Round table', kind: 'table', price: 260 }, { id: 'table-oak', name: 'Oak table', kind: 'table', price: 620 },
  { id: 'sofa-chair', name: 'Grandfather\'s armchair', kind: 'sofa', price: 0 }, { id: 'sofa-two', name: 'Small sofa', kind: 'sofa', price: 450 }, { id: 'sofa-corner', name: 'Corner sofa', kind: 'sofa', price: 900 },
  { id: 'music-radio', name: 'Old radio', kind: 'music', price: 110 }, { id: 'music-records', name: 'Record player', kind: 'music', price: 380 }, { id: 'music-stove', name: 'Small stove', kind: 'music', price: 900 },
  { id: 'desk-board', name: 'Board on two trestles', kind: 'desk', price: 200, level: 1 }, { id: 'desk-wood', name: 'Wooden desk', kind: 'desk', price: 700, level: 2 }, { id: 'desk-office', name: 'Desk with two screens', kind: 'desk', price: 1600, level: 3 },
  { id: 'rug-round', name: 'Round rug', kind: 'rug', price: 120 }, { id: 'rug-stripes', name: 'Woven rug', kind: 'rug', price: 150 }, { id: 'rug-road', name: 'Rug with a road', kind: 'rug', price: 260 },
  { id: 'shelf-board', name: 'Two boards', kind: 'shelf', price: 80 }, { id: 'shelf-case', name: 'Glass case', kind: 'shelf', price: 360 },
  { id: 'picture-mountain', name: 'Mountain in the evening', kind: 'picture', price: 140 }, { id: 'picture-clock', name: 'Station clock', kind: 'picture', price: 190 }, { id: 'picture-postcards', name: 'Board for postcards', kind: 'picture', price: 60 },
  { id: 'plant-cactus', name: 'Cactus', kind: 'plant', price: 30 }, { id: 'plant-fig', name: 'Fig tree', kind: 'plant', price: 140 }, { id: 'plant-lemon', name: 'Lemon tree', kind: 'plant', price: 180 },
  { id: 'bed-pallets', name: 'Mattress on pallets', kind: 'bed', price: 0 }, { id: 'bed-simple', name: 'Simple bed', kind: 'bed', price: 350, level: 1 }, { id: 'bed-wide', name: 'Wide bed', kind: 'bed', price: 900, level: 2 }, { id: 'bed-good', name: 'The best bed', kind: 'bed', price: 1900, level: 3 },
  { id: 'wardrobe-rack', name: 'Clothes rack', kind: 'wardrobe', price: 0 }, { id: 'wardrobe-wood', name: 'Wooden wardrobe', kind: 'wardrobe', price: 380 }, { id: 'wardrobe-painted', name: 'Painted wardrobe', kind: 'wardrobe', price: 640 },
  { id: 'curtains-plain', name: 'Light curtains', kind: 'curtains', price: 110 }, { id: 'curtains-red', name: 'Red curtains', kind: 'curtains', price: 130 },
  { id: 'basket-plain', name: 'Dog basket', kind: 'basket', price: 90 },
] as const satisfies readonly Thing[];
export type ThingId = (typeof homeThings)[number]['id'];
export type HomeLook = Partial<Record<HomeSlot, ThingId>>;

/** What stands there when nobody has bought anything. */
export const firstLook: HomeLook = { floor: 'floor-lino', 'walls-living': 'walls-white', 'walls-bedroom': 'walls-white', lamp: 'lamp-bulb', kitchen: 'kitchen-plate', table: 'table-crate', sofa: 'sofa-chair', bed: 'bed-pallets', wardrobe: 'wardrobe-rack' };
/** Memories come from the game and cost nothing. */
export interface Memories { /** Letters of grandfather on the desk, or on the table without one. */ letters: number; postcards: number; /** The paint of small models, in the order in which the company had them. */ models: readonly { kind: 'truck' | 'van' | 'train' | 'plane' | 'boat' | 'ship' | 'car'; main: string }[] }
