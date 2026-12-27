import { clock, exactMoney, kilometres, plural } from './format';
import { cargoName } from './freight';
import type { Page } from './notebook';
import { stageAt } from './progress';
import type { Fit } from './sim';
import type { Freight, StageKind, Truck } from './types';
import { cityName, roadBetween } from './world';

export const stageName: Record<StageKind, string> = { load: 'Loading', drive: 'Driving', break: 'Break', rest: 'Daily rest', unload: 'Unloading' };

export const loadText = (f: Freight | null) => (f ? `${cargoName(f.cargo)}, ${f.tonnes} t` : 'Empty');

export function truckState(t: Truck, now: number): string {
  if (!t.trip) return `Waits in ${cityName(t.cityId!)}`;
  return `${stageName[t.trip.segments[stageAt(t.trip.segments, now)]!.kind]}, to ${cityName(t.trip.to)}`;
}

/** What a truck can do with a load. */
export function fitText(fit: Fit, f: Freight): string {
  if (fit.kind === 'now') return `Ready in ${cityName(f.from)}`;
  if (fit.kind === 'next') return `In ${cityName(f.from)} on ${clock(fit.from)}`;
  if (fit.kind === 'away') return `In ${cityName(fit.city)}, ${kilometres(roadBetween(fit.city, f.from).meters)} away`;
  return fit.reason;
}

export const pageText = (p: Page) => `${plural(p.visits, 'visit')}, ${p.loads}${p.perKm === null ? '' : `, about ${exactMoney(p.perKm)}/km`}`;
