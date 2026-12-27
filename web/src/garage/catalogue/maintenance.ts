import type { Kind } from './vehicles';

/** The parts of a vehicle that wear, as in the plan. Tyres are counted per axle, from the front. A trailer has only one set of tyres. */
export const careParts = {
  engine: 'Engine',
  oil: 'Oil and filters',
  cooling: 'Cooling',
  gearbox: 'Gearbox and clutch',
  brakes: 'Brakes',
  'tyres-1': 'Tyres, front axle',
  'tyres-2': 'Tyres, second axle',
  'tyres-3': 'Tyres, third axle',
  battery: 'Battery and electrics',
  suspension: 'Suspension',
  tyres: 'Tyres',
  body: 'Body and lights',
} as const;

export type CarePart = keyof typeof careParts;

/** Condition of each part in percent, from 0 for broken to 100 for new. What is missing here is new. */
export type Condition = Readonly<Partial<Record<CarePart, number>>>;

const order = Object.keys(careParts) as CarePart[];
const perUnit = 16;

/** Number of a part in the models. Those of the trailer come after those of the vehicle. */
export const careIndex = (part: CarePart, unit: 0 | 1) => unit * perUnit + order.indexOf(part) + 1;

/** The part for a number of a model. Undefined for shapes that belong to no part. */
export function careAt(index: number): { part: CarePart; unit: 0 | 1 } | undefined {
  const part = order[(index % perUnit) - 1];
  return part && { part, unit: index >= perUnit ? 1 : 0 };
}

export const careSize = perUnit * 2;

/** These parts are behind others, so the view looks through the vehicle to show them. */
export const insideParts: ReadonlySet<CarePart> = new Set(['engine', 'oil', 'cooling', 'gearbox', 'brakes', 'battery', 'suspension']);

/** The parts that a kind of vehicle has. */
export function carePartsOf(kind: Kind, axles: number): CarePart[] {
  if (kind === 'trailer') return ['tyres', 'brakes', 'body'];
  const tyres = (['tyres-1', 'tyres-2', 'tyres-3'] as const).slice(0, axles);
  return ['engine', 'oil', 'cooling', 'gearbox', 'brakes', ...tyres, 'battery', 'suspension', 'body'];
}

export const conditionOf = (condition: Condition | undefined, part: CarePart) => Math.min(100, Math.max(0, condition?.[part] ?? 100));

/** How to say a condition in words. */
export function conditionText(percent: number): string {
  if (percent >= 85) return 'like new';
  if (percent >= 60) return 'good';
  if (percent >= 30) return 'worn';
  return percent > 0 ? 'bad' : 'broken';
}
