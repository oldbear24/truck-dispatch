import type { CareWay } from '../api';
import type { CarePart } from '../garage/catalogue/maintenance';

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** Below this, a part costs fuel or breaks down more often. Above it, nothing happens. */
export const limit = 30;
/** From here on, there is a friendly word. */
export const soonFrom = 40;

export type PartState = 'good' | 'soon' | 'worn';
export const stateOf = (percent: number): PartState => (percent < limit ? 'worn' : percent < soonFrom ? 'soon' : 'good');
export const stateName: Record<PartState, string> = { good: 'Good', soon: 'Soon', worn: 'Too worn' };

/** "1,900 km left" */
export function leftText(percent: number, kmLeft: number | null): string {
  if (kmLeft === null) return '';
  if (percent < limit) return 'Time for a new one';
  // Nobody can know it better than that.
  const round = kmLeft >= 10_000 ? 1000 : 100;
  return `${whole.format(Math.max(round, Math.round(kmLeft / round) * round))} km left`;
}
export const kmText = (km: number) => `${whole.format(km)} km`;

/** What each part does, and what happens when it is too worn. */
export const about: Record<Exclude<CarePart, 'tyres'>, { does: string; below: string }> = {
  engine: { does: 'It moves everything. With good care it lasts as long as a house.', below: 'more fuel with heavy loads, and it stops more often' },
  oil: { does: 'It keeps the engine happy. The cheapest thing on this list, and the one that comes back most often.', below: 'more fuel, and the hoses do not like it' },
  cooling: { does: 'It keeps the engine cool on a long hill.', below: 'more fuel with heavy loads, and hoses that burst' },
  gearbox: { does: 'It brings the power to the wheels. One hears it when it is tired.', below: 'more fuel with heavy loads, and it breaks down more often' },
  brakes: { does: 'They stop forty tonnes. Nobody has ever regretted new ones.', below: 'it breaks down more often' },
  'tyres-1': { does: 'They steer.', below: 'more fuel, and flat tyres' },
  'tyres-2': { does: 'They push, and they carry most of the weight.', below: 'more fuel, and flat tyres' },
  'tyres-3': { does: 'They carry what is too much for the others.', below: 'more fuel, and flat tyres' },
  battery: { does: 'It starts the engine in the morning, and keeps the lights on at night.', below: 'some mornings it does not start' },
  suspension: { does: 'Springs and dampers, between the road and the coffee of the driver.', below: 'it breaks down more often' },
  body: { does: 'Metal, paint and lights. This is where rust begins.', below: 'rust that everybody sees, and lights that go out' },
};

/** In the middle of a sentence. */
export const shortName: Record<CarePart, string> = {
  engine: 'engine', oil: 'oil', cooling: 'cooling', gearbox: 'gearbox', brakes: 'brakes', 'tyres-1': 'front tyres', 'tyres-2': 'tyres of the second axle', 'tyres-3': 'tyres of the third axle', battery: 'battery', suspension: 'suspension', tyres: 'tyres', body: 'body',
};

/** What the rule costs for 100 km if it replaces parts at another condition. Earlier means more new parts. */
export const ruleCost = (cents: number, saved: number, below: number) => (cents * (100 - saved)) / (100 - below);

export const wayName: Record<CareWay, string> = { all: 'Everything is done for me', rules: 'By a rule', self: 'I decide each repair' };
export const wayText: Record<CareWay, string> = {
  all: 'The workshop keeps all parts in order. You pay for it by the km, with each trip, and never have to think about it.',
  rules: 'Parts wear, and your rule has them replaced in time, before a trip.',
  self: 'Parts wear, and nothing is replaced until you say so. You see it early enough.',
};
/** "about €3.60 for 100 km" */
export const perKmText = (centsPer100Km: number, isExact = false) => `${isExact ? '' : 'about '}€${(centsPer100Km / 100).toFixed(2)} for 100 km`;
