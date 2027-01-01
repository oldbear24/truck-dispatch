import type { CarLook } from '../garage/cars/look';
import type { LngLat } from '../map/style';
import { positionAt, type Roads, stageAt } from '../progress';
import type { Car, CarQuote, CarTrip } from './api';

// The one place that knows where the small car is, on which road, and how it looks. The flat map and the land in 3D both ask here.

/** As `OnLand` for a van, see map/land.ts. */
export interface CarOnLand {
  id: number;
  /** Where it is, or was and will be some real milliseconds before and after now. Null until its road is loaded. */
  at: (later: number) => LngLat | null;
  car: () => CarLook;
  /** Its model is made again when this changes. */
  look: string;
  /** The road of its trip, from its start to its goal, also on the way back. Empty while it stands. */
  road: readonly LngLat[];
  /** False in a break, and while it stands. */
  isDriving: boolean;
}

export const lookOfCar = ({ model, look, plate }: Pick<Car, 'model' | 'look' | 'plate'>): CarLook => ({ model, main: look.main, second: look.second, plate });

/** Where it is at a moment. Undefined while the road there is not loaded. */
export const placeOfCar = ({ trip, at }: Pick<Car, 'trip' | 'at'>, roads: Roads, now: number): LngLat | undefined =>
  (trip ? positionAt(trip, roads, now) : at ? [at.lon, at.lat] : undefined);

/** The roads of a trip or of an offer, one for each leg that is loaded. */
export const roadsOfCar = ({ legs }: Pick<CarTrip | CarQuote, 'legs'>, roads: Roads): LngLat[][] =>
  legs.flatMap(({ routeId }) => { const road = roads.get(routeId); return road ? [road.map(([lon, lat]): LngLat => [lon, lat])] : []; });

/** Everything for the land in 3D. Load its roads with `useRoads(roadIdsOf(trip))` first. */
export function carOnLand(car: Car, roads: Roads, now: number): CarOnLand {
  const look = lookOfCar(car);
  const stage = car.trip?.segments[stageAt(car.trip.segments, now)];
  return {
    id: car.id, at: (later) => placeOfCar(car, roads, now + later) ?? null, car: () => look, look: JSON.stringify(look),
    // Only put together for who asks, because the map in 3D wants the rest with every picture.
    get road() { return car.trip ? roadsOfCar(car.trip, roads).flat() : []; },
    isDriving: stage?.kind === 'drive' && now < stage.endsAt,
  };
}
