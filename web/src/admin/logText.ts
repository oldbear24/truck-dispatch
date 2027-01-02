import { exactMoney, plural } from '../format';
import { cargoName, goodsText } from '../freight';
import { reasonName } from '../fuel/closed';
import { troubleName } from '../road/causes';
import type { LogEntry } from './api';
import { nameOf, priceWith } from './prices';
import { when } from './when';

/** An entry of the log as somebody would tell it. */
export interface Line {
  what: string;
  more: string[];
  /** Could tell the admin, who plays too, something about a city. */
  spoilers: string[];
}

export interface Names {
  city: (id: string) => string;
  place: (id: string) => string;
  /** Of the prices, by name. */
  units: Record<string, string>;
}

/** Old entries stay as they were written, so nothing in them is certain. */
type Data = Record<string, unknown>;
const data = (v: unknown): Data => (typeof v === 'object' && v !== null ? (v as Data) : {});
const word = (v: unknown) => (typeof v === 'string' ? v : 'unknown');
const cents = (v: unknown) => (typeof v === 'number' ? exactMoney(v) : 'an unknown amount');

export function lineOf(entry: LogEntry, names: Names): Line {
  const { admin, action, subject } = entry;
  const [before, after] = [data(entry.before), data(entry.after)];
  const spot = (d: Data) => [typeof d.city === 'string' && names.city(d.city), typeof d.place === 'string' && names.place(d.place)].filter(Boolean).join(', ');
  const line = (what: string, more: (string | false)[] = [], spoilers: string[] = []): Line => ({ what, more: more.filter((m) => m !== false), spoilers });
  const offer = (o: Data) => [
    o.from === o.to ? `in and around ${names.city(word(o.from))}` : `${names.city(word(o.from))} to ${names.city(word(o.to))}`,
    typeof o.cargo === 'string' && (typeof o.tonnes === 'number' ? goodsText(o.cargo, o.tonnes) : cargoName(o.cargo)),
    typeof o.reward === 'number' && `pays ${exactMoney(o.reward)}`,
  ].filter(Boolean).join(', ');

  switch (action) {
    case 'password': return line(`${admin} gave ${subject} a new password.`);
    case 'lock': return before.locked === true
      ? line(`${admin} changed the reason why ${subject} is locked.`, [`Before: ${word(before.reason)}`])
      : line(`${admin} locked ${subject}.`);
    case 'unlock': return line(`${admin} unlocked ${subject}.`, [`The lock was for: ${word(before.reason)}`]);
    case 'rename': return line(`${admin} renamed the company ${word(before.name)} to ${word(after.name)}.`);
    case 'money': {
      const amount = typeof after.amount === 'number' ? after.amount : 0;
      return line(amount < 0 ? `${admin} took ${cents(-amount)} from ${subject}.` : `${admin} gave ${subject} ${cents(after.amount)}.`,
        [`Balance before: ${cents(before.balance)}, after: ${cents(after.balance)}`]);
    }
    case 'move_truck': {
      const [trip, next, afterNext] = [data(before.trip), data(before.next), data(before.afterNext)];
      const load = data(trip.load);
      return line(`${admin} moved ${subject} to ${spot(after)}.`,
        [before.trip ? `It was on a trip to ${names.city(word(trip.to))}, which is over.` : `It stood in ${spot(before)}.`, before.next != null && (before.afterNext != null ? 'Its two next loads are cancelled.' : 'Its next load is cancelled.')],
        [trip.load != null && `Lost load: ${offer(load)}`, before.next != null && `Cancelled load: ${offer(next)}`, before.afterNext != null && `Cancelled load: ${offer(afterNext)}`].filter((s) => s !== false));
    }
    case 'reset_vehicle': {
      const [was, is] = [data(before.look), data(after.look)];
      return line(`${admin} reset ${subject}.`, [before.name !== after.name && `Name before: ${word(before.name)}, after: ${word(after.name)}`,
        typeof was.sign === 'string' && was.sign !== '' && was.sign !== is.sign && `Removed text: ${was.sign}`]);
    }
    case 'reset_plate': return line(`${admin} took back the number plate ${word(before.plate)} of a ${{ truck: 'vehicle', trailer: 'trailer', service_truck: 'service truck' }[word(after.of)] ?? 'vehicle'} of ${subject}.`, [`It has ${word(after.plate)} now.`]);
    case 'add_freight': return line(`${admin} put a load on the market: ${offer(after)}.`);
    case 'remove_freight': return line(`${admin} took a load off the market.`, [], [offer(before)]);
    case 'prices': {
      const changed = Object.keys(after);
      return line(`${admin} changed ${changed.length === 1 ? `the price "${nameOf(changed[0]!)}"` : plural(changed.length, 'price')}.`,
        changed.map((name) => `${nameOf(name)}: ${[before[name], after[name]].map((v) => priceWith(names.units[name] ?? '', Number(v)).trim()).join(' → ')}`));
    }
    case 'add_news': return line(`${admin} wrote to all players: "${word(after.text)}"`, [
      typeof after.startsAt === 'number' && after.startsAt > entry.at + 60_000 && `Starts: ${when(after.startsAt)}`,
      typeof after.endsAt === 'number' && `Ends: ${when(after.endsAt)}`,
    ]);
    case 'start_trouble': return subject === 'weight_check' ? line(`${admin} sent the police with a scale.`, [], [`Near ${word(after.near)}`]) : line(`${admin} put trouble on the road near ${word(after.near)}: ${troubleName(subject)}.`,
      [typeof after.hours === 'number' && `It lasts ${plural(after.hours, 'game hour')}`, typeof after.delayMinutes === 'number' && `Each vehicle waits ${after.delayMinutes} game minutes`]);
    case 'end_trouble': return before.kind === 'weight_check' ? line(`${admin} ended a weight check.`, [], [`Near ${word(before.near)}`]) : line(`${admin} ended the trouble near ${word(before.near)}: ${troubleName(word(before.kind))}.`);
    case 'start_closure': return line(`${admin} closed a stop near ${word(after.near)}: ${reasonName(subject)}.`, [typeof after.hours === 'number' && `It stays closed for ${plural(after.hours, 'game hour')}`]);
    case 'end_closure': return line(`${admin} opened the stop near ${word(before.near)} again.`, [typeof before.reason === 'string' && `It was closed: ${reasonName(before.reason)}`]);
    case 'start_event': return line(`${admin} started a ${subject}${after.hasWarning === true ? ', one game day after a warning' : ''}.`, [],
      typeof after.days === 'number' ? [`It lasts ${plural(after.days, 'game day')}`] : []);
    case 'end_event': return line(`${admin} chose another end for the ${subject}.`, [], typeof after.endsAt === 'number' ? [`It ends: ${when(after.endsAt)}`] : []);
    case 'stop_event': return line(`${admin} stopped the ${subject}.`, before.state === 'warning' ? ['There was only a warning, so it never came.'] : [`${Number(before.tonnes ?? 0)} of ${Number(before.goalTonnes ?? 0)} tonnes had been delivered.`]);
    case 'start_border': return line(`${admin} let the cities at the border ${regionName(subject)} send for material.`);
    case 'change_border_goal': return line(`${admin} changed what the border ${regionName(subject)} needs: ${Number(before.goalTonnes ?? 0)} → ${Number(after.goalTonnes ?? 0)} tonnes.`);
    case 'open_border': return line(`${admin} opened the border ${regionName(subject)}.`, [], [`${Number(before.tonnes ?? 0)} of ${Number(before.goalTonnes ?? 0)} tonnes had arrived.`]);
    case 'finish_yard': return line(`${admin} finished everything that was built in the yard of ${word(after.company)} in ${names.city(word(after.city))}.`);
    case 'add_call': return line(`${admin} let somebody call the workshop of ${word(after.company)} in ${names.city(word(after.city))}.`);
    case 'remove_news': return line(`${admin} ended the message "${word(before.text)}"`);
    default: return line(`${admin} did "${action}" with ${subject}. This version of the page does not know more about it.`);
  }
}

/** "eastern-poland" as "Eastern Poland". */
const regionName = (region: string) => region.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** Adds older or newer entries to a list without repeating any. The newest come first. */
export function merge(a: LogEntry[], b: LogEntry[]): LogEntry[] {
  return [...new Map([...a, ...b].map((e) => [e.id, e])).values()].sort((x, y) => y.id - x.id);
}
