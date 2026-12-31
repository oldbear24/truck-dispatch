import { careParts, type CarePart, carePartsOf, conditionOf, conditionText } from '../catalogue/maintenance';
import { partOf, type Slot, slots } from '../catalogue/parts';
import { fittedOn } from '../catalogue/rules';
import { cargoes, modelOf, type Vehicle } from '../catalogue/vehicles';

const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? ''));

/** Such as "Engine, 62 %, good". */
export const partText = (vehicle: Vehicle, part: CarePart) => {
  const percent = Math.round(conditionOf(vehicle.condition, part));
  return `${careParts[part]}, ${percent} %, ${conditionText(percent)}`;
};

const colours: [name: string, r: number, g: number, b: number][] = [
  ['white', 235, 238, 240], ['light grey', 195, 200, 205], ['grey', 120, 125, 130], ['black', 25, 28, 32], ['red', 190, 50, 40], ['orange', 240, 130, 30], ['yellow', 250, 190, 40],
  ['cream', 245, 232, 205], ['brown', 120, 75, 45], ['green', 85, 160, 65], ['dark green', 30, 90, 50], ['turquoise', 35, 140, 140], ['light blue', 100, 165, 205], ['blue', 45, 110, 185],
  ['dark blue', 30, 50, 100], ['purple', 120, 75, 155], ['pink', 235, 130, 170],
];

/** The nearest everyday word for a colour that is written as #rrggbb. */
export function colourName(css: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16)) as [number, number, number];
  const far = ([, r1, g1, b1]: (typeof colours)[number]) => (r - r1) ** 2 + (g - g1) ** 2 + (b - b1) ** 2;
  return colours.reduce((best, c) => (far(c) < far(best) ? c : best))[0];
}

/** Says in words what the picture shows, for people who do not see it. */
export function vehicleText(vehicle: Vehicle, trailer?: Vehicle | null): string {
  // Nobody has looked under it yet.
  if (vehicle.barn?.isCovered) return 'Something large under a brown blanket.';
  const model = modelOf(vehicle.model);
  const paint = { ...model.paint, ...vehicle.paint };
  const fitted = fittedOn(vehicle);
  const isPlain = fitted.scheme === 'scheme-plain';
  const [main, second] = [colourName(paint.main), colourName(paint.second)];
  const colour = isPlain || main === second ? main : `${main} and ${second}`;
  const name = vehicle.name ? `${vehicle.name}, ${model.name}` : model.name;
  const dirt = vehicle.dirt ?? 0;
  const extras = (Object.keys(slots) as Slot[]).filter((s) => fitted[s] && fitted[s] !== model.standard[s] && s !== 'scheme').map((s) => partOf(fitted[s]!)!.name.toLowerCase());
  const tired = carePartsOf(model.kind, model.axles).filter((p) => conditionOf(vehicle.condition, p) < 60).map((p) => partText(vehicle, p).toLowerCase());
  return [
    `${name}, ${colour}${dirt > 0.6 ? ', very dirty' : dirt > 0.25 ? ', a bit dirty' : ''}.`,
    vehicle.cargo && `Cargo: ${cargoes[vehicle.cargo].toLowerCase()}.`,
    extras.length > 0 && `With ${listed(extras)}.`,
    tired.length > 0 && `Needs care: ${tired.join('; ')}.`,
    vehicle.dog && (vehicle.dog === 'sits' ? 'Colleague, the dog, sits beside the driver.' : 'Colleague, the dog, has his head out of the window.'),
    trailer && `Behind it: ${vehicleText(trailer)}`,
  ].filter(Boolean).join(' ');
}
