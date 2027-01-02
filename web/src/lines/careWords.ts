import type { CarrierKind } from '../garage';
import type { Effects, EnergyQuote, Line, LineCare, LineEnergy, LineQuote } from './api';
import { exactMoney, money } from '../format';

/** What the parts are called and what they do, in the words of the trucks: short, and with a smile where there is room for it. */
const parts: Record<Exclude<CarrierKind, 'ship'>, Record<string, { name: string; low: string; does: string; below: string }>> = {
  train: {
    motors: { name: 'Motors', low: 'motors', does: 'Four of them move the whole train.', below: 'it is slower' },
    transformer: { name: 'Transformer', low: 'transformer', does: 'It makes the current of the wire fit the motors. One hears it humming.', below: 'it needs more current' },
    brakes: { name: 'Brakes', low: 'brakes', does: 'They stop seven hundred tonnes. Nobody has ever regretted new ones.', below: 'it may pull less' },
    wheels: { name: 'Wheels', low: 'wheels', does: 'Steel on steel. They have to be perfectly round.', below: 'it needs more current' },
    collector: { name: 'Current collector', low: 'current collector', does: 'It takes the current from the wire above, and it wears like a pencil.', below: 'it needs more current' },
    couplings: { name: 'Couplings', low: 'couplings', does: 'They hold all the wagons.', below: 'it may pull less' },
  },
  plane: {
    left: { name: 'Left engine', low: 'left engine', does: 'One half of everything that keeps it in the air.', below: 'it catches fire more easily' },
    right: { name: 'Right engine', low: 'right engine', does: 'The other half.', below: 'it catches fire more easily' },
    propellers: { name: 'Propellers', low: 'propellers', does: 'They pull it through the air.', below: 'it needs more fuel' },
    tyres: { name: 'Tyres and brakes', low: 'tyres and brakes', does: 'Each landing leaves a little of them on the runway.', below: 'it may carry less' },
    flaps: { name: 'Flaps', low: 'flaps', does: 'They let it fly slowly enough to land.', below: 'it needs more fuel' },
    instruments: { name: 'Instruments', low: 'instruments', does: 'They know where the ground is when nobody can see it.', below: 'an emergency takes longer' },
    hull: { name: 'Hull', low: 'hull', does: 'Metal and paint, and it has to stay smooth.', below: 'it needs more fuel' },
  },
  boat: {
    engine: { name: 'Engine', low: 'engine', does: 'It is slow, large and patient.', below: 'it is slower' },
    gearbox: { name: 'Gearbox', low: 'gearbox', does: 'It brings the power to the screw.', below: 'it is slower' },
    screw: { name: 'Screw', low: 'screw', does: 'It pushes the boat, and it meets every stone of the river.', below: 'it needs more diesel' },
    rudder: { name: 'Rudder', low: 'rudder', does: 'The river has many bends.', below: 'an emergency takes longer' },
    pumps: { name: 'Pumps', low: 'pumps', does: 'They keep the water where it belongs: outside.', below: 'it may carry less' },
    hull: { name: 'Hull below the water', low: 'hull', does: 'Mussels and weeds like it very much.', below: 'it needs more diesel' },
  },
};
/** A ship has the same parts as a boat, only much larger ones. */
const partsOfShip: typeof parts.boat = {
  ...parts.boat,
  rudder: { ...parts.boat.rudder!, does: 'As high as a house. The ship answers a little later.' },
  hull: { ...parts.boat.hull!, does: 'Salt water, barnacles, and a lot of red paint.' },
};
/** A steam locomotive has the same parts for the server, but other things are in their places. */
const steam: typeof parts.train = {
  motors: { name: 'Cylinders', low: 'cylinders', does: 'The steam pushes, and the rods turn the wheels.', below: 'it is slower' },
  transformer: { name: 'Boiler', low: 'boiler', does: 'Fire on one side, water on the other, and everybody is polite to it.', below: 'it needs more coal' },
  brakes: { ...parts.train.brakes!, does: 'They stop two hundred tonnes, and everybody hears it.' },
  wheels: { ...parts.train.wheels!, below: 'it needs more coal' },
  collector: { name: 'Chimney', low: 'chimney', does: 'The smoke has to get out, or the fire gets lazy.', below: 'it needs more coal' },
};
export const isSteam = (model: string | undefined): boolean => model === 'rail_old';
const partsOf = (kind: CarrierKind, model?: string) => (isSteam(model) ? { ...parts.train, ...steam } : kind === 'ship' ? partsOfShip : parts[kind]);
export const partOf = (kind: CarrierKind, part: string, model?: string) => partsOf(kind, model)[part] ?? { name: part, low: part, does: '', below: '' };
/** For the model, in the order in which one goes through them. */
export const partNames = (kind: CarrierKind, model?: string): Record<string, string> => Object.fromEntries(Object.entries(partsOf(kind, model)).map(([id, p]) => [id, p.name]));

/** What belongs to all of it and not to one part. */
export const workName = (kind: CarrierKind, what: string, model?: string): string => (what === 'check' ? 'Check' : what === 'wash' ? 'Washed' : partOf(kind, what, model).name);

/** What the worn parts do now. Empty if they do nothing. */
export function effectTexts({ energy, slower, lessTonnes, stop }: Effects, kind: CarrierKind, model?: string): string[] {
  const what = isSteam(model) ? 'coal' : kind === 'train' ? 'current' : kind === 'plane' ? 'fuel' : 'diesel';
  const percent = (n: number) => `${Math.round(n * 10) / 10}%`;
  return [
    energy >= 0.1 && `It needs ${percent(energy)} more ${what}.`,
    slower >= 0.1 && `It is ${percent(slower)} slower.`,
    lessTonnes > 0 && `It may ${kind === 'train' ? 'pull' : 'carry'} ${Math.round(lessTonnes * 100) / 100} t less.`,
    stop >= 1 && `An emergency takes ${percent(stop)} longer.`,
  ].filter((t) => t !== false);
}

export const ruleText = ({ below, upTo }: Pick<LineCare, 'below' | 'upTo'>): string => `New parts below ${below}%, for at most ${money(upTo)} at a time`;

const units: Record<LineEnergy['unit'], { what: string; unit: string }> = { kWh: { what: 'Current', unit: 'kWh' }, kg: { what: 'Fuel', unit: 'kg' }, l: { what: 'Diesel', unit: 'l' } };
/** Only a train burns something that is counted in kilos and is not fuel for a plane. */
export const energyName = (unit: LineEnergy['unit'], kind?: CarrierKind): string => (unit === 'kg' && kind === 'train' ? 'Coal' : units[unit].what);
export const energyAmount = (n: number, unit: LineEnergy['unit']): string => `${Math.round(n).toLocaleString('en-GB')} ${units[unit].unit}`;

/** What the energy of a trip costs, and where it comes from. */
export function energyText({ unit, needs, amount, buys, per100, price, left, own = 0, ownPer100 = 0 }: EnergyQuote, kind?: CarrierKind): string {
  const u = units[unit].unit;
  const per = `${exactMoney(per100)} for 100 ${u}`;
  const ownPer = `${exactMoney(ownPer100)} for 100 ${u}`;
  /** Where it comes from, if something of it is from the own store. */
  const from = own <= 0 ? `, at ${per}` : own >= buys ? `, all of it from your own store at ${ownPer}` : `. ${energyAmount(own, unit)} of it come from your own store at ${ownPer}, and the rest costs ${per}`;
  // Coal lies in the tender, and a locomotive has no tank.
  if (unit === 'kWh' || kind === 'train') return `It needs ${energyAmount(needs, unit)} for ${money(price)}${from}.`;
  return `${buys > 0 ? `${energyAmount(amount - buys, unit)} are in the tank, and ${energyAmount(buys, unit)} are ${own >= buys ? 'filled in' : 'bought'} for ${money(price)}${from}.` : 'The tank is full enough, so nothing has to be bought.'} After a quiet trip, ${energyAmount(left, unit)} are left.`;
}

/** The price of the current at this hour of a game day: "cheap", "usual" or "dear". Undefined where it is always the same. */
export function hourText({ energy }: Pick<Line, 'energy'>, gameHour: number): { text: string; percent: number } | undefined {
  const percent = energy?.hours?.[Math.floor(gameHour) % 24];
  return percent === undefined ? undefined : { percent, text: percent < 100 ? `Cheap current, ${100 - percent}% less` : percent > 100 ? `Dear current, ${percent - 100}% more` : 'Usual price for current' };
}

/** What can go wrong with a train on a trip, and what that costs. Undefined on a server that does not say it. */
export function trainRisk(risks: LineQuote['risks']): string | undefined {
  const r = risks?.find((x) => x.kind === 'locomotive' && x.chance > 0);
  return r && `On ${r.chance} of 100 trips, the locomotive breaks down. You choose what it does, and that costs up to ${money(r.costsAtMost)}.`;
}
