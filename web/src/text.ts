import type { PanelId } from './address';
import type { Order, Segment, StageKind, Trip, Truck, VehicleType } from './api';
import { type Fit, cityOf, isAtLoad, nextLoads, placeOf, stepsOf, waitsForStep } from './fleet';
import { clock, kilometres, money, plural } from './format';
import { goodsText } from './freight';
import { hereStation, ownStation, placeText } from './fuel/words';
import { type Drive, isFetching, isGivenUp } from './legs';
import { isOutside, type Names, listText, standsAt, tripEnds } from './names';
import { isWithoutDriver } from './people/crew';
import { toward } from './ferry/words';
import { stageAt } from './progress';
import { brokenText, waitsText } from './road/causes';
import { type Spot, spotAt, stopText, wayOf } from './road/stops';
import { calledIn, lacksText } from './trailers/words';
import { typeName } from './vehicles';

type PlaceName = (id: string | null) => string | null;

export const panelName: Record<PanelId, string> = {
  home: 'Home', freight: 'Freight', board: 'Board', trucks: 'Vehicles', map: 'Map', people: 'People', trips: 'Trips', bank: 'Bank', notebook: 'Notebook', admin: 'Admin',
};

export const stageName: Record<StageKind, string> = { load: 'Loading', drive: 'Driving', break: 'Break', rest: 'Daily rest', unload: 'Unloading', wait: 'Waiting', repair: 'Broken down', swap: 'Changing the trailer', check: 'Weight check', unload_rest: 'Waiting', refuel: 'Filling up', service: 'Service', park: 'Waiting', workshop: 'New parts', harbour: 'Waiting for the ferry', ferry: 'At sea' };

/** What a vehicle carries. Empty trips have no cargo. */
export const loadText = (t: { cargo: string | null; tonnes: number | null }) => (t.cargo === null ? 'Empty' : goodsText(t.cargo, t.tonnes ?? 0));

/** Adds the place to a text, if it is known. */
const at = (place: string | null) => (place === null ? '' : ` at ${place}`);

/** A stage of a trip with its place. With several drives, each one says where it goes. */
export function stageText(segments: Segment[], i: number, legs: Drive[], placeName: PlaceName, fuel?: Trip['fuel']): string {
  const { kind, leg, stop, cause, detour } = segments[i]!;
  const { fromPlace = null, toPlace = null, loaded = false } = legs[leg] ?? {};
  const goal = placeName(toPlace);
  switch (kind) {
    case 'load': return stageName.load + at(placeName(fromPlace));
    case 'unload': return stageName.unload + at(goal);
    case 'break':
    case 'rest': return stageName[kind] + spotText(spotAt(segments, i, legs), placeName);
    case 'swap': return stageName.swap;
    case 'park': return `Waiting for you${stop ? ` at ${stopText(stop)}` : ''}`;
    case 'refuel': return `${stageName.refuel} at ${stop ? stopText(stop) : fuel?.stop?.at === 'yard' ? ownStation : fuel?.stop?.at === 'here' ? hereStation : 'the station in the city'}`;
    case 'harbour': return `Waiting for ${toward(legs[leg]?.sea)}`;
    case 'ferry': return `At sea on ${toward(legs[leg]?.sea)}`;
    case 'service': return `${stageName.service} in the workshop`;
    case 'workshop': return `${stageName.workshop} in the workshop`;
    case 'check': return stageName.check + (stop ? ` at ${stopText(stop)}` : '');
    case 'unload_rest':
    case 'wait': return `${stageName.wait} ${waitsText(kind === 'wait' ? cause : 'too_heavy')}`;
    case 'repair': return `${stageName.repair} with ${brokenText(cause)}`;
    case 'drive':
      if (detour != null) return !stop ? (cause === 'weight_check' ? 'Going around the police check' : 'Driving around trouble') : wayOf(segments, i) === 'back' ? 'Back to the road' : `Leaving the road to ${stopText(stop)}`;
      return legs.length > 1 && goal !== null ? `Driving ${loaded ? '' : 'empty '}to ${goal}` : stageName.drive;
  }
}

const spotText = (spot: Spot, placeName: PlaceName) => (spot === 'road' ? ' at the road' : 'stop' in spot ? ` at ${stopText(spot.stop)}` : at(placeName(spot.place)));

/** Why a trip is longer than the road of its load. With the names of two cities, the truck comes from another one. */
export const approachText = (approach: Drive, placeName: PlaceName, between?: { from: string; to: string }) =>
  `First ${kilometres(approach.meters)} empty ${between ? `from ${between.from} to ${between.to}` : `to ${placeName(approach.toPlace) ?? 'the load'}`}`;

/** The stages in which a vehicle stands on the road and does not want to. */
const isStuck = ({ kind }: Segment) => kind === 'wait' || kind === 'repair' || kind === 'check' || kind === 'unload_rest';

/** The stage of a vehicle that stands on the road now because it is broken or something is in its way, or null. */
export function troubleOf({ trip }: Pick<Truck, 'trip'>, now: number): Segment | null {
  const s = trip && now >= trip.departedAt && now < trip.arrivesAt ? trip.segments[stageAt(trip.segments, now)] : undefined;
  return s && isStuck(s) ? s : null;
}

/** What a vehicle that stands on its way is doing, or null while it drives or works. */
function standText({ id, trip, own }: Truck, now: number, names: Names): string | null {
  const i = stageAt(trip!.segments, now);
  const s = trip!.segments[i];
  if (!s) return null;
  const { kind, cause } = s;
  const sea = trip!.legs[s.leg]?.sea;
  const near = names.near?.(id, cause ?? '') ?? s.stop?.near;
  switch (kind) {
    case 'swap': return 'Changes the trailer';
    case 'harbour': return `Waits in the port for ${toward(sea)}, which leaves at ${clock(s.endsAt)}`;
    case 'ferry': return `At sea on ${toward(sea)}, which lands at ${clock(s.endsAt)}`;
    case 'park': return `Waits${s.stop ? ` at ${stopText(s.stop)}` : ' on the road'} because you stopped it`;
    case 'workshop': return 'Gets new parts in a workshop';
    case 'service': return `Gets a service in ${own ? 'your' : 'its own'} workshop`;
    case 'refuel': return `Fills up at ${s.stop ? stopText(s.stop) : trip!.fuel?.stop ? placeText(trip!.fuel.stop, names.city) : 'the station in the city'}`;
    case 'check': return `Stands ${waitsText('weight_check')}${near ? ` near ${near}` : ''}`;
    case 'unload_rest': return `Waits${near ? ` near ${near}` : ''} ${waitsText('too_heavy')}`;
    case 'wait': return `Waits ${waitsText(cause)}${near ? ` near ${near}` : ''}`;
    case 'repair': return `Has ${brokenText(cause)}${near ? ` near ${near}` : ''}`;
    case 'break':
    case 'rest': return `${kind === 'rest' ? 'Rests' : 'Takes a break'}${spotText(spotAt(trip!.segments, i, trip!.legs), (p) => names.place(p)?.name ?? null)}`;
    default: return null;
  }
}

export function truckState(truck: Truck, now: number, names: Names): string {
  const { cityId, placeId, trip } = truck;
  if (truck.isShown) return `Stands in the museum in ${names.city(cityId!)}`;
  if (truck.at) return `Waits at ${stopText(truck.at.stop)}${truck.at.load ? `, with a load for ${names.city(truck.at.load.to)}` : ''}`;
  if (!trip && truck.own?.busy && truck.own.busy.until > now) return truck.own.busy.with === 'workshop' ? `Gets new parts in a workshop in ${names.city(cityId!)}` : `Changes its trailer ${standsAt(names, cityId!, placeId).at}`;
  const step = waitsForStep(truck);
  if (step && step.departsAt > now) return `Waits ${standsAt(names, cityId!, placeId).at} until ${clock(step.departsAt)}, then to ${tripEnds(names, step).to.name}`;
  if (!trip) return `Waits ${standsAt(names, cityId!, placeId).at}${isWithoutDriver(truck) ? ', without a driver' : ''}`;
  const goal = tripEnds(names, trip).to.name;
  // The driver still sits in the train. Nobody knows the drivers of other companies.
  if (now < trip.departedAt) return `Waits for ${truck.driver === null || truck.driver === undefined ? 'its driver' : truck.driver.name === 'You' ? 'you' : truck.driver.name}, then to ${goal}`;
  const here = trip.segments[stageAt(trip.segments, now)];
  if (here?.kind === 'ferry' && trip.stopsAt?.stop) return `At sea on ${toward(trip.legs[here.leg]?.sea)}, and ${trip.stopsAt.choice === 'giveUp' ? `brings its load to ${names.city(trip.to)}` : `stops at ${stopText(trip.stopsAt.stop)}`} after it has landed at ${clock(here.endsAt)}`;
  if (isGivenUp(trip) && !trip.stopsAt) return `Brings its load to ${names.city(trip.to)}, because you gave it up`;
  if (trip.stopsAt?.choice === 'giveUp') return `Turns around at ${trip.stopsAt.stop ? stopText(trip.stopsAt.stop) : goal}, and brings its load to ${names.city(trip.to)}`;
  if (trip.stopsAt) return `Drives to ${trip.stopsAt.stop ? stopText(trip.stopsAt.stop) : goal} and stops there`;
  const stand = standText(truck, now, names);
  if (stand !== null) return `${stand}, then to ${goal}`;
  if (trip.fetches && now < (trip.segments.find((s) => s.kind === 'swap')?.startsAt ?? 0)) return `Fetching ${calledIn(trip.fetches)} in ${names.city(trip.fetches.city)}${trip.cargo === null ? '' : `, then to ${goal}`}`;
  if (isFetching(trip, now)) return `Fetching a load, to ${goal}`;
  return `${stageName[trip.segments[stageAt(trip.segments, now)]!.kind]}, to ${goal}`;
}

/** When a vehicle can go on, in one or two words. */
export function whenReady(t: Truck, now: number): string {
  if (t.isShown) return 'Museum';
  if (t.trip) return clock(t.trip.stopsAt?.at ?? t.trip.arrivesAt);
  if (isWithoutDriver(t)) return 'No driver';
  const step = waitsForStep(t);
  if (step && step.departsAt > now) return clock(step.departsAt);
  const readyAt = Math.max(t.driver?.readyAt ?? 0, t.own?.busy?.until ?? 0);
  return readyAt > now ? clock(readyAt) : 'Ready';
}

/** Where in its city a truck without a trip stands. The state has the name of a special place already. */
export function standsText(truck: Truck, { place: placeOfId }: Pick<Names, 'place'>): string {
  if (truck.isShown) return 'Visitors look at it';
  if (truck.at) return 'Give it something to do';
  const step = waitsForStep(truck);
  if (step) return `Next: ${loadText(step).toLowerCase()}`;
  const place = placeOfId(placeOf(truck));
  return !place || place.kind === 'special' ? 'No load' : `At ${place.name}`;
}

/** Where the next steps go: "Kiel and Brno". */
export const goalsText = (truck: Truck, names: Names) => listText(stepsOf(truck).map((l) => tripEnds(names, l).to.name));

/** Where a truck arrives when it has done everything that is planned, such as "in Kiel". */
export function endsAt(truck: Truck, names: Names): string {
  const last = stepsOf(truck).at(-1) ?? truck.trip;
  if (!last && truck.at) return `at ${stopText(truck.at.stop)}`;
  return last ? tripEnds(names, last).to.at : standsAt(names, truck.cityId!, truck.placeId).at;
}

/** Where a truck can take its next load. */
export function whereNext(truck: Truck, names: Names): string {
  const { trip } = truck;
  const goesOn = stepsOf(truck).length > 0;
  if (truck.at) return truckState(truck, 0, names);
  const spot = standsAt(names, cityOf(truck)!, placeOf(truck)).at;
  const place = names.place(placeOf(truck));
  const detail = place && !isOutside(place) ? `, at ${place.name}` : '';
  if (!trip) return goesOn ? `Waits ${spot} until ${clock(stepsOf(truck)[0]!.departsAt)}, and goes on to ${goalsText(truck, names)}` : `${isWithoutDriver(truck) ? 'Without a driver' : 'Ready'} ${spot}${detail}`;
  return `Arrives ${spot}, ${clock(trip.arrivesAt)}${goesOn ? `, and goes on to ${goalsText(truck, names)}` : detail}`;
}

/** A link to the loads for a vehicle. */
export const findText = (offers: number, type: VehicleType, city: string) =>
  (offers > 0 ? `Choose from ${plural(offers, `${type} load`)} in ${city}` : `Find ${type} loads in ${city}`);

/** The button that gives next steps back. Without a load, it is only an empty drive. */
export const cancelText = (loads: number, fee: number) =>
  `Cancel ${loads === 0 ? 'this drive' : loads > 1 ? (loads === 2 ? 'both loads' : `all ${loads} loads`) : 'this load'}${fee > 0 ? `, costs ${money(fee)}` : ', costs nothing'}`;

const countOf = (n: number) => ['no', 'one', 'two', 'three'][n] ?? String(n);

/** What a truck can do with an order, in a few words. */
export function fitText(fit: Fit, truck: Truck, order: Order, names: Names): string {
  const { city: cityName } = names;
  const spot = truck.at ? `at ${stopText(truck.at.stop)}` : standsAt(names, cityOf(truck)!, placeOf(truck)).at;
  switch (fit.kind) {
    case 'now': return fit.emptyFrom !== undefined && 'freight' in order ? `Ready ${spot}, drives empty to ${cityName(order.freight.from)} first` : `Ready ${spot}${'to' in order ? '' : isAtLoad(truck, order) ? ', at the load' : ', but not at the load'}`;
    case 'noDriver': return `Nobody drives it. It waits ${spot}`;
    case 'next': return `Arrives ${endsAt(truck, names)}, ${clock(fit.at)}${fit.emptyFrom !== undefined && 'freight' in order ? `, then drives empty to ${cityName(order.freight.from)}` : ''}`;
    case 'away': return truck.at ? `Waits ${spot}` : `Waits in ${cityName(fit.city)}`;
    case 'elsewhere': return `Drives to ${cityName(fit.city)}`;
    case 'loaded': return `Waits ${spot} with a load. It has to deliver that first`;
    case 'waits': return `Waits for the next step of its plan, until ${clock(fit.until)}`;
    case 'taken': return `Has ${countOf(nextLoads(truck).length)} next loads already, to ${goalsText(truck, names)}`;
    case 'onRoad': return `On the road until ${clock(fit.until)}`;
    case 'there': return 'to' in order && names.place(order.to)?.kind === 'special' ? 'Is already there' : `Is already in ${cityName(cityOf(truck)!)}`;
    case 'noTrailer': return lacksText(fit, cityName);
    case 'wrongType': return `${typeName[truck.type]}, but the load is for a ${fit.needs}`;
  }
}
