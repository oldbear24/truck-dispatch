import type { PanelId } from './address';
import type { Order, Segment, StageKind, Truck, VehicleType } from './api';
import { type Fit, cityOf, isAtLoad, nextLoads, placeOf } from './fleet';
import { clock, kilometres, money, plural } from './format';
import { goodsText } from './freight';
import { type Drive, isFetching } from './legs';
import { type Names, listText, standsAt, tripEnds } from './names';
import { isWithoutDriver } from './people/crew';
import { stageAt } from './progress';
import { typeName } from './vehicles';

type PlaceName = (id: string | null) => string | null;

export const panelName: Record<PanelId, string> = {
  home: 'Home', freight: 'Freight', board: 'Board', trucks: 'Vehicles', map: 'Map', people: 'People', trips: 'Trips', bank: 'Bank', notebook: 'Notebook', admin: 'Admin',
};

export const stageName: Record<StageKind, string> = { load: 'Loading', drive: 'Driving', break: 'Break', rest: 'Daily rest', unload: 'Unloading' };

/** What a vehicle carries. Empty trips have no cargo. */
export const loadText = (t: { cargo: string | null; tonnes: number | null }) => (t.cargo === null ? 'Empty' : goodsText(t.cargo, t.tonnes ?? 0));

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

/** Why a trip is longer than the road of its load. With the names of two cities, the truck comes from another one. */
export const approachText = (approach: Drive, placeName: PlaceName, between?: { from: string; to: string }) =>
  `First ${kilometres(approach.meters)} empty ${between ? `from ${between.from} to ${between.to}` : `to ${placeName(approach.toPlace) ?? 'the load'}`}`;

export function truckState(truck: Truck, now: number, names: Names): string {
  const { cityId, placeId, trip } = truck;
  if (!trip) return `Waits ${standsAt(names, cityId!, placeId).at}${isWithoutDriver(truck) ? ', without a driver' : ''}`;
  const goal = tripEnds(names, trip).to.name;
  // The driver still sits in the train. Nobody knows the drivers of other companies.
  if (now < trip.departedAt) return `Waits for ${truck.driver === null || truck.driver === undefined ? 'its driver' : truck.driver.name === 'You' ? 'you' : truck.driver.name}, then to ${goal}`;
  if (isFetching(trip, now)) return `Fetching a load, to ${goal}`;
  return `${stageName[trip.segments[stageAt(trip.segments, now)]!.kind]}, to ${goal}`;
}

/** When a vehicle can go on, in one or two words. */
export function whenReady(t: Truck, now: number): string {
  if (t.trip) return clock(t.trip.arrivesAt);
  if (isWithoutDriver(t)) return 'No driver';
  return t.driver && t.driver.readyAt > now ? clock(t.driver.readyAt) : 'Ready';
}

/** Where in its city a truck without a trip stands. */
export function standsText(truck: Truck, placeName: PlaceName): string {
  const place = placeName(placeOf(truck));
  return place === null ? 'No load' : `At ${place}`;
}

/** Where the next loads go: "Kiel and Brno". */
export const goalsText = (truck: Truck, names: Names) => listText(nextLoads(truck).map((l) => tripEnds(names, l).to.name));

/** Where a truck arrives when it has done everything that is planned, such as "in Kiel". */
export function endsAt(truck: Truck, names: Names): string {
  const last = nextLoads(truck).at(-1) ?? truck.trip;
  return last ? tripEnds(names, last).to.at : standsAt(names, truck.cityId!, truck.placeId).at;
}

/** Where a truck can take its next load. */
export function whereNext(truck: Truck, names: Names): string {
  const { trip, next } = truck;
  const spot = standsAt(names, cityOf(truck)!, placeOf(truck)).at;
  const place = names.place(placeOf(truck));
  const detail = place && place.kind !== 'town' ? `, at ${place.name}` : '';
  if (!trip) return `${isWithoutDriver(truck) ? 'Without a driver' : 'Ready'} ${spot}${detail}`;
  return `Arrives ${spot}, ${clock(trip.arrivesAt)}${next ? `, and goes on to ${goalsText(truck, names)}` : detail}`;
}

/** A link to the loads for a vehicle. */
export const findText = (offers: number, type: VehicleType, city: string) =>
  (offers > 0 ? `Choose from ${plural(offers, `${type} load`)} in ${city}` : `Find ${type} loads in ${city}`);

/** The button that gives next loads back. */
export const cancelText = (loads: number, fee: number) =>
  `Cancel ${loads > 1 ? (loads === 2 ? 'both loads' : `all ${loads} loads`) : 'this load'}${fee > 0 ? `, costs ${money(fee)}` : ', costs nothing'}`;

/** What a truck can do with an order, in a few words. */
export function fitText(fit: Fit, truck: Truck, order: Order, names: Names): string {
  const { city: cityName } = names;
  const spot = standsAt(names, cityOf(truck)!, placeOf(truck)).at;
  switch (fit.kind) {
    case 'now': return fit.emptyFrom !== undefined && 'freight' in order ? `Ready ${spot}, drives empty to ${cityName(order.freight.from)} first` : `Ready ${spot}${'to' in order ? '' : isAtLoad(truck, order) ? ', at the load' : ', but not at the load'}`;
    case 'noDriver': return `Nobody drives it. It waits ${spot}`;
    case 'next': return `Arrives ${endsAt(truck, names)}, ${clock(fit.at)}${fit.emptyFrom !== undefined && 'freight' in order ? `, then drives empty to ${cityName(order.freight.from)}` : ''}`;
    case 'away': return `Waits in ${cityName(fit.city)}`;
    case 'elsewhere': return `Drives to ${cityName(fit.city)}`;
    case 'taken': return `Has two next loads already, to ${goalsText(truck, names)}`;
    case 'onRoad': return `On the road until ${clock(fit.until)}`;
    case 'there': return `Is already in ${cityName(cityOf(truck)!)}`;
    case 'wrongType': return `${typeName[truck.type]}, but the load is for a ${fit.needs}`;
  }
}
