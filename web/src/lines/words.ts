import { clock, money, plural } from '../format';
import { cargoName } from '../freight';
import type { Text } from '../happenings';
import { listText } from '../names';
import type { Carrier, Emergency, Line, LineLoad, LineOrder } from './api';

interface Kind { /** One of them. */ name: string; low: string; /** What one buys. */ model: string; /** What carries one load. */ slot: string; stop: string }
export const kindOf: Record<Line['kind'], Kind> = {
  train: { name: 'Train', low: 'train', model: 'locomotive', slot: 'wagon', stop: 'terminal' },
  plane: { name: 'Plane', low: 'plane', model: 'plane', slot: 'place', stop: 'airport' },
  boat: { name: 'Boat', low: 'boat', model: 'boat', slot: 'place', stop: 'port' },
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
export const stageName = (stage: (typeof stages)[number], kind: Line['kind']): string => (stage.state === 'onCarrier' ? `On the ${kindOf[kind].low}` : stage.name);

/** So many loads of an order are at each stage. */
export const countsOf = ({ items }: Pick<LineOrder, 'items'>): number[] => stages.map((s) => items.filter((l) => l.state === s.state).length);

/** When the last one of the loads on trucks arrives, for one of the two ways. */
export function lastAt({ items }: Pick<LineOrder, 'items'>, state: 'toStop' | 'toCustomer'): number | null {
  const times = items.flatMap((l) => (l.state === state && l.arrivesAt !== null ? [l.arrivesAt] : []));
  return times.length ? Math.max(...times) : null;
}

export const goodsOf = ({ cargo, loads, tonnes }: Pick<LineOrder, 'cargo' | 'loads' | 'tonnes'>) => `${cargoName(cargo)}, ${plural(loads, 'load')} of ${tonnes} t`;

export const choiceName: Record<string, string> = { wait: 'Wait for the repair', hire: 'Hire another locomotive' };
export const isOpenQuestion = (e: Emergency | null | undefined): e is Emergency => !!e && e.chosen === null;
/** All vehicles that wait for an answer of the player. */
export const questions = (lines: readonly Line[]): { line: Line; carrier: Carrier; emergency: Emergency }[] =>
  lines.flatMap((line) => line.carriers.flatMap((carrier) => (isOpenQuestion(carrier.trip?.emergency) ? [{ line, carrier, emergency: carrier.trip!.emergency! }] : [])));

export const stopName = ({ stops }: Pick<Line, 'stops'>, id: string | null): string => stops.find((s) => s.id === id)?.name ?? 'an unknown place';

/** What has happened since the page asked the last time. */
export function lineNews(before: readonly Line[], now: readonly Line[]): Text[] {
  const news: Text[] = [];
  for (const line of now) {
    const old = before.find((l) => l.id === line.id);
    if (!old) continue;
    const links = [{ text: 'Have a look', to: { panel: 'lines' as const, line: line.id } }];
    for (const c of line.carriers) {
      const was = old.carriers.find((o) => o.id === c.id);
      const name = `${kindOf[line.kind].name} ${c.number}`;
      const truck = -1000 - c.id; // away from the numbers of the trucks
      const emergency = c.trip?.emergency;
      if (isOpenQuestion(emergency) && !was?.trip?.emergency) news.push({ truck, title: `${name} has broken down`, detail: `It needs your decision until ${clock(emergency.decideUntil)}.`, isBad: true, links });
      else if (was?.trip && !c.trip && c.stop === was.trip.to) {
        const n = was.trip.loads.length;
        news.push({ truck, title: `${name} has arrived`, detail: n ? `${plural(n, 'load')} ${n === 1 ? 'is' : 'are'} in the store at ${stopName(line, c.stop)} now.` : `It stands at ${stopName(line, c.stop)} now.`, links });
      }
    }
    const paid = line.orders.filter((o) => o.state === 'done' && old.orders.some((p) => p.id === o.id && p.state === 'taken'));
    if (paid.length) news.push({ truck: -999, title: paid.length === 1 ? 'An order is done' : `${paid.length} orders are done`, detail: listText(paid.map((o) => `${cargoName(o.cargo)}: ${money(o.paid ?? 0)}`)), isParty: true, links });
  }
  return news;
}
