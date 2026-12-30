import type { VehicleId } from './vehicles';

/** The places on a vehicle that take one part each. */
export const slots = {
  cab: { name: 'Cab', isNeeded: true },
  scheme: { name: 'Paint', isNeeded: true },
  roof: { name: 'Roof', isNeeded: false },
  sides: { name: 'Side spoilers', isNeeded: false },
  skirts: { name: 'Side skirts', isNeeded: false },
  tank: { name: 'Tank', isNeeded: true },
  wheels: { name: 'Wheels', isNeeded: true },
  lightbar: { name: 'Lamps on the roof', isNeeded: false },
  frontlamps: { name: 'Lamps in front', isNeeded: false },
  sidelamps: { name: 'Lamps along the sides', isNeeded: false },
  beacons: { name: 'Beacons', isNeeded: false },
  horns: { name: 'Horns', isNeeded: false },
  visor: { name: 'Sun visor', isNeeded: false },
  mirrors: { name: 'Mirrors', isNeeded: true },
  bullbar: { name: 'Bull bar', isNeeded: false },
  exhaust: { name: 'Exhaust', isNeeded: true },
  mudguards: { name: 'Mudguards', isNeeded: true },
  'sticker-door': { name: 'Sticker on the doors', isNeeded: false },
  'sticker-back': { name: 'Sticker at the back', isNeeded: false },
  curtains: { name: 'Curtains', isNeeded: false },
  plate: { name: 'Name plate', isNeeded: false },
  mascot: { name: 'Mascot', isNeeded: false },
} as const;
export type Slot = keyof typeof slots;

/** What the game adds to a part, such as its price and what it changes. It is empty, because nobody has decided it yet. */
export interface PartGame { price?: number; effects?: Readonly<Record<string, number>> }

export interface Part {
  id: string;
  name: string;
  /** Where it can be put. Stickers have more than one place. */
  slots: readonly Slot[];
  fits: readonly VehicleId[];
  /** Parts that cannot be on the same vehicle. It is enough to name them on one side. */
  excludes?: readonly string[];
  description: string;
  game?: PartGame;
}

const old = ['murmel', 'pelikan'] as const;
const tractors = ['bozena', 'regional', 'longhaul', 'heavy'] as const;
const modern = ['regional', 'longhaul', 'heavy'] as const;
const trucks = [...tractors, 'city'] as const;
const vans = ['flea', 'van'] as const;
const cabs = [...trucks, ...vans] as const;
const boxes = ['curtain', 'box', 'reefer', 'tanker'] as const;
const trailers = [...boxes, 'tipper', 'container', 'flatbed', 'lowloader'] as const;
const all = [...cabs, ...old, ...trailers] as const;
const stickers = ['sticker-door', 'sticker-back'] as const;

const list = [
  { id: 'cab-day', name: 'Day cab', slots: ['cab'], fits: [...modern, 'city'], description: 'Short and light. The driver sleeps at home.' },
  { id: 'cab-sleeper', name: 'Sleeper cab', slots: ['cab'], fits: [...modern, 'city'], description: 'A bed behind the seats, for a night on the road.' },
  { id: 'cab-high', name: 'High cab', slots: ['cab'], fits: modern, description: 'One can stand in it, and there is room for a second bed and a coffee machine.' },

  { id: 'scheme-plain', name: 'One colour', slots: ['scheme'], fits: all, description: 'Simple and serious.' },
  { id: 'scheme-twotone', name: 'Two colours', slots: ['scheme'], fits: all, description: 'The second colour covers the lower third.' },
  { id: 'scheme-roof', name: 'Light top', slots: ['scheme'], fits: all, description: 'The second colour covers the roof, as grandfather liked it.' },
  { id: 'scheme-band', name: 'Belt', slots: ['scheme'], fits: all, description: 'A wide and a thin line go all the way around.' },
  { id: 'scheme-slash', name: 'Slanted stripes', slots: ['scheme'], fits: all, description: 'Two slanted stripes that look fast, even in the yard.' },
  { id: 'scheme-wave', name: 'Wave', slots: ['scheme'], fits: all, description: 'The second colour rises and falls like the sea.' },

  { id: 'roof-wing', name: 'Roof edge', slots: ['roof'], fits: trucks, description: 'A small spoiler at the end of the roof.' },
  { id: 'roof-fairing', name: 'Roof spoiler', slots: ['roof'], fits: [...modern, 'city'], excludes: ['cab-high'], description: 'Leads the wind over the trailer. A high cab does that by itself.' },
  { id: 'roof-rack', name: 'Roof rack', slots: ['roof'], fits: vans, description: 'For everything that does not fit inside, or that nobody dares to open.' },

  { id: 'side-fins', name: 'Side spoilers', slots: ['sides'], fits: tractors, excludes: ['exhaust-stack', 'exhaust-stacks'], description: 'Close the gap to the trailer. They need the place of an upright exhaust.' },

  { id: 'skirts-truck', name: 'Side skirts', slots: ['skirts'], fits: tractors, excludes: ['tank-chrome', 'exhaust-side'], description: 'Painted covers between the wheels. They hide what is behind them.' },
  { id: 'skirts-trailer', name: 'Trailer skirts', slots: ['skirts'], fits: boxes, description: 'Long covers under the trailer that keep the wind out.' },

  { id: 'tank-standard', name: 'Standard tank', slots: ['tank'], fits: [...trucks, ...old], description: 'One tank, on the right side.' },
  { id: 'tank-long', name: 'Long-range tanks', slots: ['tank'], fits: trucks, description: 'A long tank on each side, for fewer stops.' },
  { id: 'tank-chrome', name: 'Chrome tanks', slots: ['tank'], fits: [...trucks, ...old], description: 'Round, bright and very hard to keep clean.' },

  { id: 'wheels-steel', name: 'Steel wheels', slots: ['wheels'], fits: all, description: 'Strong and cheap, with holes all around.' },
  { id: 'wheels-caps', name: 'Chrome caps', slots: ['wheels'], fits: all, description: 'Steel wheels with a bright cap in the middle and a ring around it.' },
  { id: 'wheels-alloy', name: 'Alloy wheels', slots: ['wheels'], fits: all, description: 'Light wheels with spokes, polished.' },
  { id: 'wheels-covers', name: 'Smooth covers', slots: ['wheels'], fits: all, description: 'Closed covers in the colour of the vehicle.' },

  { id: 'lightbar-round', name: 'Round roof lamps', slots: ['lightbar'], fits: cabs, description: 'Four big lamps on a chrome pipe.' },
  { id: 'lightbar-led', name: 'Flat light bar', slots: ['lightbar'], fits: cabs, description: 'One thin line of light over the windscreen.' },
  { id: 'lamps-fog', name: 'Fog lamps', slots: ['frontlamps'], fits: cabs, description: 'Two small yellow lamps, low in the bumper.' },
  { id: 'lamps-long', name: 'Driving lamps', slots: ['frontlamps'], fits: cabs, description: 'Two large lamps that wake up every deer in the forest.' },
  { id: 'lamps-marker', name: 'Marker lamps', slots: ['sidelamps'], fits: all, description: 'A row of small orange lamps. Best seen at night.' },

  { id: 'beacons-twin', name: 'Two beacons', slots: ['beacons'], fits: cabs, description: 'Orange lamps on both sides of the roof, for wide and slow work.' },
  { id: 'beacons-bar', name: 'Beacon bar', slots: ['beacons'], fits: cabs, excludes: ['roof-rack'], description: 'A long orange bar across the roof.' },
  { id: 'horns-twin', name: 'Twin horns', slots: ['horns'], fits: [...cabs, ...old], excludes: ['roof-rack'], description: 'Two long chrome trumpets. Please not at night.' },
  { id: 'horns-train', name: 'Train horns', slots: ['horns'], fits: trucks, excludes: ['roof-fairing'], description: 'Five trumpets that were made for something much bigger. A roof spoiler leaves no room for them.' },

  { id: 'visor-dark', name: 'Dark visor', slots: ['visor'], fits: cabs, description: 'Keeps the evening sun out of the eyes.' },
  { id: 'visor-painted', name: 'Painted visor', slots: ['visor'], fits: cabs, description: 'A deep visor in the second colour.' },
  { id: 'visor-chrome', name: 'Chrome visor', slots: ['visor'], fits: cabs, description: 'Like a polished cap.' },

  { id: 'mirrors-standard', name: 'Standard mirrors', slots: ['mirrors'], fits: [...cabs, ...old], description: 'Black, and good to clean.' },
  { id: 'mirrors-chrome', name: 'Chrome mirrors', slots: ['mirrors'], fits: [...cabs, ...old], description: 'The same view, but more beautiful.' },
  { id: 'mirrors-cameras', name: 'Cameras', slots: ['mirrors'], fits: [...modern, 'city', 'van'], description: 'Small arms with cameras instead of mirrors.' },

  { id: 'bullbar-low', name: 'Low bar', slots: ['bullbar'], fits: cabs, description: 'A chrome pipe in front of the bumper.' },
  { id: 'bullbar-full', name: 'Bull bar', slots: ['bullbar'], fits: trucks, description: 'A big frame in front of the grille. Bulls are rare on the motorway, but one never knows.' },

  { id: 'exhaust-low', name: 'Low exhaust', slots: ['exhaust'], fits: [...trucks, ...old], description: 'Below the frame, where nobody looks.' },
  { id: 'exhaust-side', name: 'Side pipes', slots: ['exhaust'], fits: tractors, description: 'Chrome pipes along both sides.' },
  { id: 'exhaust-stack', name: 'Upright exhaust', slots: ['exhaust'], fits: [...tractors, ...old], description: 'One pipe behind the cab, with a small flap that dances.' },
  { id: 'exhaust-stacks', name: 'Two upright pipes', slots: ['exhaust'], fits: [...tractors, ...old], description: 'One on each side, in chrome.' },

  { id: 'flaps-plain', name: 'Plain mudguards', slots: ['mudguards'], fits: all, description: 'Black rubber.' },
  { id: 'flaps-sign', name: 'Mudguards with a sign', slots: ['mudguards'], fits: all, description: 'With a small sign for the name of the company.' },

  { id: 'sticker-swallow', name: 'Swallow', slots: stickers, fits: all, description: 'It always finds the way home.' },
  { id: 'sticker-daisy', name: 'Daisy', slots: stickers, fits: all, description: 'For grandmother.' },
  { id: 'sticker-lightning', name: 'Lightning', slots: stickers, fits: all, description: 'Makes nothing faster.' },
  { id: 'sticker-coffee', name: 'Coffee cup', slots: stickers, fits: all, description: 'The real fuel.' },
  { id: 'sticker-paw', name: 'Paw', slots: stickers, fits: all, description: 'Signed by Colleague.' },
  { id: 'sticker-sun', name: 'Sun', slots: stickers, fits: all, description: 'It shines on every trip.' },
  { id: 'sticker-heart', name: 'Heart', slots: stickers, fits: all, description: 'Somebody at home painted it.' },
  { id: 'sticker-flag', name: 'Chequered flag', slots: stickers, fits: all, description: 'For the one who paid for lunch.' },

  { id: 'curtains-red', name: 'Red curtains', slots: ['curtains'], fits: [...cabs, ...old], description: 'Velvet with golden fringes.' },
  { id: 'curtains-check', name: 'Checked curtains', slots: ['curtains'], fits: [...cabs, ...old], description: 'Like the ones in the kitchen, because they are from the kitchen.' },
  { id: 'curtains-blue', name: 'Blue curtains', slots: ['curtains'], fits: [...cabs, ...old], description: 'Plain and dark, for a good sleep.' },

  { id: 'plate-window', name: 'Lit name plate', slots: ['plate'], fits: [...cabs, ...old], description: 'A lit plate behind the windscreen with a name of your choice.' },
  { id: 'plate-front', name: 'Enamel name plate', slots: ['plate'], fits: [...cabs, ...old], description: 'A plate below the windscreen with a name of your choice.' },

  { id: 'mascot-dog', name: 'Dog', slots: ['mascot'], fits: [...cabs, ...old], description: 'A small one who nods at every bump. The real one stays by the gate.' },
  { id: 'mascot-scarf', name: 'Football scarf', slots: ['mascot'], fits: [...cabs, ...old], description: 'In the colours of the vehicle. The club is a matter of opinion.' },
  { id: 'mascot-dice', name: 'Pair of dice', slots: ['mascot'], fits: [...cabs, ...old], description: 'They hang from the roof and always show a six.' },
  { id: 'mascot-cactus', name: 'Cactus', slots: ['mascot'], fits: [...cabs, ...old], description: 'Needs less water than the driver.' },
  { id: 'mascot-duck', name: 'Rubber duck', slots: ['mascot'], fits: [...cabs, ...old], description: 'Looks ahead and never complains.' },
] as const satisfies readonly Part[];

export type PartId = (typeof list)[number]['id'];
export type CataloguePart = Part & { id: PartId };
export const parts: readonly CataloguePart[] = list;

const byId = new Map<string, CataloguePart>(parts.map((p) => [p.id, p]));
export const partOf = (id: string): CataloguePart | undefined => byId.get(id);
