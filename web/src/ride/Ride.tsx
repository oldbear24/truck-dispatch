import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import type { Almanac, City, Driver, Truck } from '../api';
import { useNames } from '../cities';
import { useRoads } from '../hooks/useRoads';
import { vehicleOf } from '../shop/vehicle';
import { truckState } from '../text';
import type { Season } from '../yard/outside';
import { trailerOf } from '../yard/vehicle';
import { canRideAlong, driverOf, rideOf, weatherAt } from './company';

const RideView = lazy(() => import('./RideView').then((m) => ({ default: m.RideView })));

interface Props {
  truck: Truck;
  isMine: boolean;
  crew: readonly Driver[];
  cities: City[];
  almanac: Almanac | null;
  season: Season;
  /** The time in the game at a moment, in milliseconds. */
  gameTimeAt: (now: number) => number;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onClose: () => void;
}

/** A ride along with a truck of the game, from the road that it is on now. It ends when the truck arrives. */
export function Ride({ truck, isMine, crew, cities, almanac, season, gameTimeAt, now, tick, onClose }: Props) {
  const names = useNames();
  const isOnTheWay = canRideAlong(truck, tick);
  useEffect(() => { if (!isOnTheWay) onClose(); }, [isOnTheWay]);

  const here = truck.trip && rideOf(truck.trip, tick);
  const road = useRoads([here?.routeId]).get(here?.routeId ?? '');
  // The scene asks for the way in every picture, also between two seconds.
  const latest = useRef({ truck, now, gameTimeAt, driven: 0 });
  Object.assign(latest.current, { truck, now, gameTimeAt });
  const routeId = here?.routeId;
  const driven = useMemo(() => () => {
    const at = latest.current.truck.trip && rideOf(latest.current.truck.trip, latest.current.now());
    // At the end of a road the truck waits there, until the page knows the next one.
    if (at?.routeId === routeId) latest.current.driven = at!.driven;
    return latest.current.driven;
  }, [routeId]);

  const vehicle = useMemo(() => vehicleOf(truck), [truck.model, truck.look, truck.name]);
  const trailer = useMemo(() => trailerOf(vehicle), [vehicle]);
  const weather = useMemo(() => (road ? weatherAt(almanac, cities, road, here?.driven ?? 0) : undefined), [almanac, cities, road]);
  const outside = useMemo(() => ({ season, ...weather }), [season, weather]);
  if (!isOnTheWay || !here) return null;
  const name = isMine ? truck.name : truck.companyName;
  return (
    <div className="ride-along">
      {road && (
        <Suspense>
          <RideView key={here.routeId} route={road} driven={driven} gameTime={() => latest.current.gameTimeAt(latest.current.now())} vehicle={vehicle} trailer={trailer}
            driver={driverOf(truck, crew, isMine)} name={name} cities={cities} outside={outside} onClose={onClose} />
        </Suspense>
      )}
      <p className="ride-state" role="status">{truckState(truck, tick, names)}</p>
    </div>
  );
}
