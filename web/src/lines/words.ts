import { sentence } from '../api';
import { clock, money, plural } from '../format';
import { cargoName } from '../freight';
import type { Text } from '../happenings';
import type { IconName } from '../Icon';
import { listText } from '../names';
import { isStranded } from './store';
import type { Blocked, Carrier, ClosedLine, Emergency, LastTrip, Line, LineLoad, LineOrder } from './api';

interface Kind { /** One of them. */ name: string; low: string; /** What one buys. */ model: string; /** What carries one load. */ slot: string; stop: string; icon: IconName }
export const kindOf: Record<Line['kind'], Kind> = {
  train: { name: 'Train', low: 'train', model: 'train', slot: 'wagon', stop: 'terminal', icon: 'rail' },
  plane: { name: 'Plane', low: 'plane', model: 'plane', slot: 'place', stop: 'airport', icon: 'plane' },
  boat: { name: 'Boat', low: 'boat', model: 'boat', slot: 'place', stop: 'port', icon: 'port' },
  ship: { name: 'Ship', low: 'ship', model: 'ship', slot: 'place', stop: 'port', icon: 'ferry' },
};

/** The stages of a load on its way, in their order. */
export const stages: readonly { state: LineLoad['state']; name: string }[] = [
  { state: 'atCustomer', name: 'At the customer' },
  { state: 'toStop', name: 'On a truck' },
  { state: 'inStore', name: 'In the store' },
  { state: 'onCarrier', name: 'On the train' },
  { state: 'inFarStore', name: 'In the other store' },
  { state: 'toCustomer', name: 'On a truck' },
  { state: 'delivered', name: 'Delivered' },
];
/** A line by its two cities, such as "Prague to Hamburg". */
export const laneOf = ({ stops }: Pick<Line, 'stops'>, names: { city: (id: string) => string }): string => `${names.city(stops[0].city)} to ${names.city(stops[1].city)}`;
/** The lines with one heading for each kind, in the order in which they are. Where a kind has more than one line, each name says which one it is. */
export function byKind<T extends Pick<Line, 'kind'>>(lines: readonly T[]): { kind: Line['kind']; lines: T[]; hasMore: boolean }[] {
  return [...new Set(lines.map((l) => l.kind))].map((kind) => { const all = lines.filter((l) => l.kind === kind); return { kind, lines: all, hasMore: all.length > 1 }; });
}
/** What goes on these lines, such as "Trains, planes and boats". A world without ships never hears of them. */
export const kindsText = (lines: readonly Pick<Line, 'kind'>[]): string => listText(byKind(lines).map(({ kind }, i) => `${i ? kindOf[kind].low : kindOf[kind].name}s`));
const countryOf: Record<string, string> = { finland: 'Finland' };
/** For a line on which nothing goes yet. The city behind the border has no name on an old page, so it has its own. */
export const closedText = ({ kind, stops, opensWith }: ClosedLine, names: { city: (id: string) => string }): string =>
  `Your first ${kindOf[kind]?.low ?? 'vehicle'} can go from ${names.city(stops[0].city)} to ${names.city(stops[1].city)} as soon as ${countryOf[opensWith] ?? 'the country there'} is open.`;
/** Its own name, or "Train 1". */
export const nameOf = (kind: Line['kind'], { name, number }: Pick<Carrier, 'name' | 'number'>): string => name ?? `${kindOf[kind].name} ${number}`;
/** The same in the middle of a sentence. */
export const lowName = (kind: Line['kind'], { name, number }: Pick<Carrier, 'name' | 'number'>): string => name ?? `${kindOf[kind].low} ${number}`;

/** What does the first and the last kilometres of a line. */
export const bringerOf = ({ vehicle }: Pick<Line, 'vehicle'>): 'truck' | 'van' => vehicle ?? 'truck';
export const stageName = (stage: (typeof stages)[number], line: Pick<Line, 'kind' | 'vehicle'>): string =>
  (stage.state === 'onCarrier' ? `On the ${kindOf[line.kind].low}` : stage.state === 'toStop' || stage.state === 'toCustomer' ? `On a ${bringerOf(line)}` : stage.name);

/** So many loads of an order are at each stage. */
export const countsOf = ({ items }: Pick<LineOrder, 'items'>): number[] => stages.map((s) => items.filter((l) => (isStranded(l) ? 'inFarStore' : l.state) === s.state).length);

/** When the last one of the loads on trucks arrives, for one of the two ways. */
export function lastAt({ items }: Pick<LineOrder, 'items'>, state: 'toStop' | 'toCustomer'): number | null {
  const times = items.flatMap((l) => (l.state === state && l.arrivesAt !== null ? [l.arrivesAt] : []));
  return times.length ? Math.max(...times) : null;
}

export const goodsOf = ({ cargo, loads, tonnes }: Pick<LineOrder, 'cargo' | 'loads' | 'tonnes'>) => `${cargoName(cargo)}, ${plural(loads, 'load')} of ${tonnes} t`;

/** What the player can choose after something has happened, and what that means. */
export function choiceText({ id, endsAt }: Emergency['choices'][number], line: Pick<Line, 'stops' | 'alternate'> & Partial<Pick<Line, 'kind'>>): string {
  switch (id) {
    case 'wait': return 'Wait for the repair';
    case 'hire': return 'Hire another locomotive';
    case 'back': return endsAt ? `Fly back to ${stopName(line, endsAt)}` : 'Fly back';
    case 'elsewhere':
    case 'brno': return `Land at ${stopName(line, endsAt ?? line.alternate?.id ?? null)}`;
    case 'goOn': return 'Go on with one engine';
    case 'repair': return line.kind === 'ship' ? 'Repair it at sea' : 'Anchor and repair it';
    case 'tug': return 'Call a tug';
    case 'secure': return 'Turn into the wind and tie them down';
    case 'slowly': return 'Go on slowly';
    case 'helicopter': return 'Call the helicopter';
    case 'port': return 'Go to the nearest port';
    default: return id;
  }
}
export const isFire = ({ kind }: Pick<Emergency, 'kind'>): boolean => kind === 'engineFire';
export const emergencyTitle = (kind: Line['kind'], carrier: Pick<Carrier, 'name' | 'number'>, e: Pick<Emergency, 'kind'>): string => (isFire(e) ? `An engine of ${lowName(kind, carrier)} is on fire` : e.kind === 'looseLoad' ? `Containers on ${lowName(kind, carrier)} have come loose` : e.kind === 'illPerson' ? `Somebody on ${lowName(kind, carrier)} is ill` : `${nameOf(kind, carrier)} has broken down`);
export const isOpenQuestion = (e: Emergency | null | undefined): e is Emergency => !!e && e.chosen === null;
/** All vehicles that wait for an answer of the player. */
export const questions = (lines: readonly Line[]): { line: Line; carrier: Carrier; emergency: Emergency }[] =>
  lines.flatMap((line) => line.carriers.flatMap((carrier) => (isOpenQuestion(carrier.trip?.emergency) ? [{ line, carrier, emergency: carrier.trip!.emergency! }] : [])));

export const stopName = ({ stops, alternate }: Pick<Line, 'stops' | 'alternate'>, id: string | null): string => [...stops, alternate].find((s) => s?.id === id)?.name ?? 'an unknown place';

const blocked: Record<Blocked, string> = { fog: 'there is fog', storm: 'there is a thunderstorm', snow: 'they clear snow from the only runway', broken: 'a broken plane stands on the only runway' };
/** Why a plane cannot land, in the middle of a sentence. A newer server can know more reasons. */
export const blockedBy = (kind: string): string => blocked[kind as Blocked] ?? 'nobody can land now';
/** Whether it waits for the weather, or for the people on the runway. */
export const isWeather = (kind: string): boolean => kind === 'fog' || kind === 'storm';

/** Why the trip before did not end at its goal. Empty if it did. */
export function endedText({ why, to }: LastTrip, line: Pick<Line, 'stops' | 'alternate'>): string {
  switch (why) {
    case 'fog': return `It could not land at ${stopName(line, to)} because of the fog.`;
    case 'storm': return `It could not land at ${stopName(line, to)} because of a thunderstorm.`;
    case 'snow': return `It could not wait for the snow plough at ${stopName(line, to)}.`;
    case 'broken': return `It could not land at ${stopName(line, to)}, because a broken plane stood on the only runway.`;
    case 'engineFire': return 'One of its engines was on fire on the way.';
    case 'lowWaterAtStart': return 'The water was too low for it, and you got all your money back.';
    case 'stormAtStart': return 'A thunderstorm kept it on the ground, and you got all your money back.';
    default: return '';
  }
}

/** What has happened since the page asked the last time. */
export function lineNews(before: readonly Line[], now: readonly Line[]): Text[] {
  const news: Text[] = [];
  for (const line of now) {
    const old = before.find((l) => l.id === line.id);
    if (!old) continue;
    for (const c of line.carriers) {
      const was = old.carriers.find((o) => o.id === c.id);
      const name = nameOf(line.kind, c);
      const links = [{ text: 'Have a look', to: { panel: 'trucks' as const, line: line.id, carrier: c.id } }];
      const truck = -1000 - c.id; // away from the numbers of the trucks
      const emergency = c.trip?.emergency;
      const hold = c.trip?.hold;
      if (isOpenQuestion(emergency) && !was?.trip?.emergency) {
        news.push({ truck, title: emergencyTitle(line.kind, c, emergency), detail: `${isFire(emergency) ? 'Nobody is hurt. ' : ''}It needs your decision until ${clock(emergency.decideUntil)}.`, isBad: true, links });
      } else if (hold?.kind === 'shallow') {
        if (!was?.trip?.hold) news.push({ truck, title: `${name} lies too deep for the water`, detail: `A second boat takes over what is too much. It goes on at ${clock(hold.until)}.`, links });
      } else if (hold && !was?.trip?.hold) {
        news.push({ truck, title: `${name} waits over its goal`, detail: `${sentence(`${blockedBy(hold.kind)} at ${stopName(line, c.trip!.to)}`)} Its fuel for waiting lasts until ${clock(hold.until)}.`, links });
      } else if (was?.trip && !c.trip && c.stop) {
        const n = was.trip.loads.length;
        const loads = `${plural(n, 'load')} ${n === 1 ? 'is' : 'are'}`;
        const place = stopName(line, c.stop);
        if (c.stop === was.trip.to) {
          news.push({ truck, title: `${name} has arrived`, detail: n ? `${loads} in the store at ${place} now.` : `It stands at ${place} now.`, links });
        } else if (c.last && c.last.at !== was.last?.at) {
          news.push(c.last.why === 'lowWaterAtStart'
            ? { truck, title: `${name} could not leave`, detail: `The water is too low for it. You got all your money back${n ? `, and ${loads} in the store again` : ''}.`, isBad: true, links }
            : c.last.why === 'stormAtStart'
            ? { truck, title: `${name} could not take off`, detail: `There is a thunderstorm at ${place}. You got all your money back${n ? `, and ${loads} in the store again` : ''}.`, isBad: true, links }
            : { truck, title: `${name} has landed at ${place}`, detail: `${endedText(c.last, line)} ${n ? `${loads} in the store there now.` : ''}`.trim(), isBad: true, links });
        }
      }
    }
    const paid = line.orders.filter((o) => o.state === 'done' && old.orders.some((p) => p.id === o.id && p.state === 'taken'));
    if (paid.length) news.push({ truck: -999, title: paid.length === 1 ? 'An order is done' : `${paid.length} orders are done`, detail: listText(paid.map((o) => `${cargoName(o.cargo)}: ${money(o.paid ?? 0)}`)), isParty: true, links: [{ text: 'Have a look', to: { panel: 'freight' as const, line: line.id } }] });
  }
  return news;
}

/** The one in the middle, which is right for most companies. */
export const usualOf = ({ models }: Pick<Line, 'models'>): Line['models'][number] => models.find((m) => m.id.endsWith('_1')) ?? models[0]!;
/** Whether a name in an address is that of a train, a plane or a boat, also before the dealer has told it. */
export const isCarrierModel = (id: string): boolean => /^(rail|air|river)_/.test(id);

/** A carrier by its number, with its line. */
export function carrierIn(lines: { lines: readonly Line[] } | null, id: number | undefined): { line: Line; carrier: Carrier } | undefined {
  for (const line of lines?.lines ?? []) {
    const carrier = line.carriers.find((c) => c.id === id);
    if (carrier) return { line, carrier };
  }
  return undefined;
}
