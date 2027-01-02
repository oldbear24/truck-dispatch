import type { LevelTerms } from '../api';
import { money, plural } from '../format';
import type { IconName } from '../Icon';
import { listText } from '../names';
import type { Ground } from '../yards/ground';
import type { Grown } from '../yards/useYardNews';
import { reloadLines } from './useLines';
import { type Line, type LineStop } from './api';
import { energyAmount } from './careWords';
import { buildOn, getLandCatalogue, type Land, type LandCatalogue, type LandKind, landKinds, type LandPlace, stopOn, tearDownOn } from './landApi';
import { kindOf, laneOf } from './words';

type Kind = Line['kind'];
const names: Record<Kind, Record<LandKind, string>> = {
  train: { crane: 'Gantry crane', works: 'Locomotive works', store: 'Goods shed', tank: 'Transformer house', office: 'Office' },
  plane: { crane: 'Loading ramp', works: 'Hangar', store: 'Cargo hall', tank: 'Fuel farm', office: 'Office' },
  boat: { crane: 'Quay crane', works: 'Slipway', store: 'Port warehouse', tank: 'Diesel tank', office: 'Office' },
  ship: { crane: 'Quay crane', works: 'Dock', store: 'Port warehouse', tank: 'Diesel tank', office: 'Office' },
};
const icons: Record<LandKind, IconName> = { crane: 'crane', works: 'workshop', store: 'warehouse', tank: 'fuel', office: 'office' };
const isKnown = (kind: string): kind is LandKind => (landKinds as readonly string[]).includes(kind);
export const landBuilding = (line: Kind, kind: string): string => (isKnown(kind) ? names[line][kind] : 'Building');

/** What a carrier has for itself under the own crane. */
export const ownPlace: Record<Kind, string> = { train: 'track', plane: 'stand', boat: 'berth', ship: 'berth' };
const purposes: Record<LandKind, (kind: Kind) => string> = {
  // A boat loads as quickly as at the port, and the crane lives from what others pay for it.
  crane: (k) => `Your ${kindOf[k].low}s have a ${ownPlace[k]} of their own here${k === 'boat' || k === 'ship' ? '' : ', and load and unload quicker'}. So they never wait for a free one. While they are away, others use the crane and pay for it.`,
  works: (k) => `Your ${kindOf[k].low}s get their new parts here, for less money and in less time.`,
  store: () => 'Customers pay rent, and you get orders that nobody else sees.',
  tank: (k) => (k === 'train' ? 'Your trains take their current from here, for the average price of the day. So the dear hours cost no more than the others.' : `You buy fuel on a cheap day, and your ${kindOf[k].low}s use it later.`),
  office: () => 'Somebody here knows all the carriers in town, so hired ones cost you less at this stop. Others pay rent for a desk.',
};

/** What a level does, as short lines. All numbers come from the server, and what it does not send is left out. */
export function landFacts(line: Pick<Line, 'kind' | 'energy' | 'vehicle'>, kind: string, { does }: Pick<LevelTerms, 'does'>, billDays: number): string[] {
  const k = line.kind;
  const lines: Record<LandKind, (string | false | undefined | 0)[]> = {
    crane: [does.percentLess && `Loading and unloading take ${does.percentLess}% less time`, `A ${ownPlace[k]} only for you, so no wait for a free one`],
    works: [does.partsPercentOff && `New parts cost ${does.partsPercentOff}% less here`, does.percentLess && `The work takes ${does.percentLess}% less time`, (does.carriers ?? 0) > 1 && `Room for ${does.carriers} ${kindOf[k].low}s at once`],
    store: [does.loads && plural(does.loads, 'more order that only you see', 'more orders that only you see'), does.percentMore && `They pay ${does.percentMore}% more than usual`, does.isCooled && 'Also for cooled goods'],
    tank: [does.size && `Room for ${energyAmount(does.size, line.energy?.unit ?? (k === 'train' ? 'kWh' : 'l'))}`, does.percentOff && (k === 'train' ? `Current for ${does.percentOff}% less than the average price of the day` : `Fuel for ${does.percentOff}% less than on that day at the ${kindOf[k].stop}`)],
    office: [does.trucksPercentOff && `Hired ${line.vehicle ?? 'truck'}s cost ${does.trucksPercentOff}% less here`],
  };
  return [...(isKnown(kind) ? lines[kind] : []), does.saves && `${kind === 'store' ? 'Its orders bring you' : 'Saves you'} about ${money(does.saves)}${kind === 'store' ? ' more' : ''} every ${billDays} game days`, does.earns && `Brings about ${money(does.earns)} every ${billDays} game days${kind === 'crane' ? ', from others who use it' : ''}`,
    // What one saves follows from the last days of the company. A crane never saves anything, and lives from the others.
    does.earns && !does.saves && kind !== 'crane' && isKnown(kind) && `This is only rent from others. From your own ${kindOf[k].low}s, there is nothing yet`].filter((l): l is string => !!l);
}

/** The page of a land on Home. */
export const landHome = (stop: string, line: Line['id']) => ({ panel: 'home', stop, line }) as const;
/** "The place for the crane", or "Plot 2" */
export const spotName = (line: Kind, place: string): string => (isKnown(place) ? `Place for the ${landBuilding(line, place).toLowerCase()}` : `Plot ${place}`);
export const sizeOfLand = { small: 'Small land', medium: 'Medium land', large: 'Large land' } as const;

/** For the panel that a yard has, too. */
export const landGround = (line: Pick<Line, 'id' | 'kind' | 'energy' | 'vehicle'>, land: Land): Ground<LandCatalogue> => {
  const after = async <T>(answer: Promise<T>) => { const done = await answer; await reloadLines(); return done; };
  return {
    key: `land-${land.id}`, home: landHome(land.stop, line.id), larger: 'larger land', here: 'on this land',
    size: land.size, isAsleep: land.isAsleep, plots: land.places.map((p) => ({ ...p, plot: p.place })),
    terms: () => getLandCatalogue(land.stop, line.id),
    kinds: ({ plot }) => (plot === 'crane' || plot === 'works' ? [plot] : ['store', 'tank', 'office']),
    name: (kind) => landBuilding(line.kind, kind), icon: (kind) => (isKnown(kind) ? icons[kind] : 'industrial'), purpose: (kind) => (isKnown(kind) ? purposes[kind](line.kind) : ''),
    facts: (kind, _level, terms, billDays) => landFacts(line, kind, terms, billDays),
    lost: (kind) => (kind === 'tank' ? 'What is kept in it is gone. You have not paid for it.' : undefined),
    build: ({ plot }, kind, price, key) => after(buildOn(land.id, String(plot), kind, price, key)),
    stop: ({ plot }, key) => after(stopOn(land.id, String(plot), key)),
    tearDown: ({ plot }, key) => after(tearDownOn(land.id, String(plot), key)),
  };
};

/** Two lines can have the same port or airport, but land there belongs to one of them. */
export const isShared = (lines: readonly Pick<Line, 'stops'>[], stop: string): boolean => lines.filter((l) => l.stops.some((s) => s.id === stop)).length > 1;
/** "your boats", or "your boats from Dresden to Magdeburg" where that is not clear. */
export const forWhom = (line: Pick<Line, 'kind' | 'stops'>, shared: boolean, city: (id: string) => string): string => `your ${kindOf[line.kind].low}s${shared ? ` from ${laneOf(line, { city })}` : ''}`;

/** All own lands with their lines and stops. Empty with an older server. */
export interface OwnLand { line: Line; stop: LineStop; land: Land; /** Another line has this stop, too, so the page says for which one the land is. */ isShared: boolean }
export const ownLands = (lines: readonly Line[] | undefined): OwnLand[] =>
  lines?.flatMap((line) => line.lands?.flatMap((land) => { const stop = line.stops.find((s) => s.id === land.stop); return stop ? [{ line, stop, land, isShared: isShared(lines, stop.id) }] : []; }) ?? []) ?? [];
/** What works here now. Null without land, while it is built, and while the land is asleep. */
export function worksAt({ lands }: Pick<Line, 'lands'>, stop: string | null, kind: LandKind): LandPlace | null {
  const land = lands?.find((l) => l.stop === stop);
  return (!land?.isAsleep && land?.places.find((p) => p.kind === kind && p.level > 0)) || null;
}
/** Beside the price of hired trucks, which the server has lowered already. Undefined without an own office at this stop. */
export function officeText(line: Pick<Line, 'lands'>, stop: string): string | undefined {
  const percent = worksAt(line, stop, 'office')?.does?.trucksPercentOff;
  return percent ? `${percent}% less, because of your office` : undefined;
}

/** In a plan and on the page of a trip. Only the server knows whether the own crane counts for it. Undefined if it does not. */
export function craneText(line: Pick<Line, 'kind' | 'lands' | 'stops'>, from: string | null, own: { from: boolean; to: boolean } | undefined): string | undefined {
  const [start, goal] = [line.stops.find((s) => s.id === from), line.stops.find((s) => s.id !== from)];
  const at = [...(own?.from && start ? [{ stop: start, does: 'Loading' }] : []), ...(own?.to && goal ? [{ stop: goal, does: 'Unloading' }] : [])];
  if (!at.length) return undefined;
  const quicker = at.flatMap(({ stop, does }) => { const percent = worksAt(line, stop.id, 'crane')?.does?.percentLess; return percent ? [`${does} takes ${percent}% less time.`] : []; });
  return [`Your own ${landBuilding(line.kind, 'crane').toLowerCase()} at ${listText(at.map((a) => a.stop.name))}, so no wait for a ${ownPlace[line.kind]} there.`, ...quicker].join(' ');
}

/** For the news that a building is ready, and that the land is larger. */
export const grownOf = ({ line, stop, land }: OwnLand): Grown => ({
  id: `land-${land.id}`, city: stop.city, place: stop.name, size: land.size, nameOf: (kind) => landBuilding(line.kind, kind), plots: land.places.map((p) => ({ ...p, plot: p.place })),
});
