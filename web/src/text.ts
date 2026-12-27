import type { PanelId } from './address';
import type { StageKind, Truck } from './api';
import { type Fit, placeOf } from './fleet';
import { clock } from './format';
import { cargoName } from './freight';
import { stageAt } from './progress';

type CityName = (id: string) => string;

export const panelName: Record<PanelId, string> = {
  home: 'Home', freight: 'Freight', trucks: 'Trucks', map: 'Map', trips: 'Trips', bank: 'Bank', notebook: 'Notebook',
};

export const stageName: Record<StageKind, string> = { load: 'Loading', drive: 'Driving', break: 'Break', rest: 'Daily rest', unload: 'Unloading' };

/** What is on the trailer. Empty trips have no cargo. */
export const loadText = (t: { cargo: string | null; tonnes: number | null }) => (t.cargo === null ? 'Empty' : `${cargoName(t.cargo)}, ${t.tonnes} t`);

export function truckState({ cityId, trip }: Truck, now: number, cityName: CityName): string {
  if (!trip) return `Waits in ${cityName(cityId!)}`;
  return `${stageName[trip.segments[stageAt(trip.segments, now)]!.kind]}, to ${cityName(trip.to)}`;
}

/** Where a truck can take its next load. */
export function whereNext({ cityId, trip, next }: Truck, cityName: CityName): string {
  if (!trip) return `Ready in ${cityName(cityId!)}`;
  return `Arrives in ${cityName(trip.to)}, ${clock(trip.arrivesAt)}${next ? `, and goes on to ${cityName(next.to)}` : ''}`;
}

/** What a truck can do with an order, in a few words. */
export function fitText(fit: Fit, truck: Truck, cityName: CityName): string {
  const place = cityName(placeOf(truck)!);
  switch (fit.kind) {
    case 'now': return `Ready in ${place}`;
    case 'next': return `Arrives in ${place}, ${clock(fit.at)}`;
    case 'away': return `Waits in ${cityName(fit.city)}`;
    case 'elsewhere': return `Drives to ${cityName(fit.city)}`;
    case 'taken': return `Has a next load to ${cityName(fit.to)}`;
    case 'onRoad': return `On the road until ${clock(fit.until)}`;
    case 'there': return `Is already in ${place}`;
  }
}
