import type { PanelId } from './address';
import type { Order, Segment, StageKind, Truck } from './api';
import { type Fit, cityOf, isAtLoad, placeOf } from './fleet';
import { clock, kilometres } from './format';
import { cargoName } from './freight';
import { type Drive, isFetching } from './legs';
import { stageAt } from './progress';

type CityName = (id: string) => string;
type PlaceName = (id: string | null) => string | null;

export const panelName: Record<PanelId, string> = {
  home: 'Home', freight: 'Freight', trucks: 'Trucks', map: 'Map', trips: 'Trips', bank: 'Bank', notebook: 'Notebook', admin: 'Admin',
};

export const stageName: Record<StageKind, string> = { load: 'Loading', drive: 'Driving', break: 'Break', rest: 'Daily rest', unload: 'Unloading' };

/** What is on the trailer. Empty trips have no cargo. */
export const loadText = (t: { cargo: string | null; tonnes: number | null }) => (t.cargo === null ? 'Empty' : `${cargoName(t.cargo)}, ${t.tonnes} t`);

/** Adds the place to a text, if it is known. */
const at = (place: string | null) => (place === null ? '' : ` at ${place}`);

/** A stage of a trip with its place. With several drives, each one says where it goes. */
export function stageText({ kind, leg }: Segment, legs: Drive[], placeName: PlaceName): string {
  const { fromPlace = null, toPlace = null, loaded = false } = legs[leg] ?? {};
  const goal = placeName(toPlace);
  switch (kind) {
    case 'load': return stageName.load + at(placeName(fromPlace));
    case 'unload': return stageName.unload + at(goal);
    case 'drive': return legs.length > 1 && goal !== null ? `Driving ${loaded ? '' : 'empty '}to ${goal}` : stageName.drive;
    default: return stageName[kind];
  }
}

/** Why a trip is longer than the road of its load. */
export const approachText = (approach: Drive, placeName: PlaceName) =>
  `First ${kilometres(approach.meters)} empty to ${placeName(approach.toPlace) ?? 'the load'}`;

export function truckState({ cityId, trip }: Truck, now: number, cityName: CityName): string {
  if (!trip) return `Waits in ${cityName(cityId!)}`;
  if (isFetching(trip, now)) return `Fetching a load, to ${cityName(trip.to)}`;
  return `${stageName[trip.segments[stageAt(trip.segments, now)]!.kind]}, to ${cityName(trip.to)}`;
}

/** Where in its city a truck without a trip stands. */
export function standsText(truck: Truck, placeName: PlaceName): string {
  const place = placeName(placeOf(truck));
  return place === null ? 'No load' : `At ${place}`;
}

/** Where a truck can take its next load. */
export function whereNext(truck: Truck, cityName: CityName, placeName: PlaceName): string {
  const { cityId, trip, next } = truck;
  const place = placeName(placeOf(truck));
  if (!trip) return `Ready in ${cityName(cityId!)}${place === null ? '' : `, at ${place}`}`;
  return `Arrives in ${cityName(trip.to)}, ${clock(trip.arrivesAt)}${next ? `, and goes on to ${cityName(next.to)}` : at(place)}`;
}

/** What a truck can do with an order, in a few words. */
export function fitText(fit: Fit, truck: Truck, order: Order, cityName: CityName): string {
  const city = cityName(cityOf(truck)!);
  switch (fit.kind) {
    case 'now': return `Ready in ${city}${'to' in order ? '' : isAtLoad(truck, order) ? ', at the load' : ', but not at the load'}`;
    case 'next': return `Arrives in ${city}, ${clock(fit.at)}`;
    case 'away': return `Waits in ${cityName(fit.city)}`;
    case 'elsewhere': return `Drives to ${cityName(fit.city)}`;
    case 'taken': return `Has a next load to ${cityName(fit.to)}`;
    case 'onRoad': return `On the road until ${clock(fit.until)}`;
    case 'there': return `Is already in ${city}`;
  }
}
