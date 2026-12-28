import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import type { Almanac, City, Driver, RoutePoint, Truck } from '../api';
import { useNames } from '../cities';
import { useRoads } from '../hooks/useRoads';
import { positionAt, roadIdsOf } from '../progress';
import { vehicleOf } from '../shop/vehicle';
import { truckState } from '../text';
import type { Season } from '../yard/outside';
import { useTrailers } from '../trailers/trailers';
import { canRideAlong, driverOf, isSameWay, leavesOf, pulledAt, weatherAt } from './company';
import { planOf } from './stages';

const load = () => import('./RideView');
const RideView = lazy(() => load().then((m) => ({ default: m.RideView })));

interface Props {
  truck: Truck;
  isMine: boolean;
  crew: readonly Driver[];
  cities: City[];
  almanac: Almanac | null;
  season: Season;
  /** How much faster the game is than reality. */
  speed: number;
  /** The time in the game at a moment, in milliseconds. */
  gameTimeAt: (now: number) => number;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onClose: () => void;
}

/** A ride along with a truck of the game, leg by leg. It ends when the truck arrives. */
export function Ride({ truck, isMine, crew, cities, almanac, season, speed, gameTimeAt, now, tick, onClose }: Props) {
  const names = useNames();
  // It comes while the roads are loading.
  useEffect(() => { load().then((m) => m.loadScene()).catch(() => {}); }, []);
  const { trip } = truck;
  const isOnTheWay = canRideAlong(truck, tick);
  useEffect(() => { if (!isOnTheWay) onClose(); }, [isOnTheWay]);

  const leaves = leavesOf(truck, useTrailers(), isMine);
  const roads = useRoads(trip ? roadIdsOf(trip) : []);
  const isLoaded = trip !== null && roadIdsOf(trip).every((id) => roads.has(id));
  const leg = trip?.segments.find((s) => tick < s.endsAt)?.leg;
  const plan = useMemo(() => (trip && isLoaded ? planOf(trip, roads, now(), speed, leaves) : null), [trip?.id, trip?.segments, leg, isLoaded, speed, leaves]);
  // A new list would begin the ride again.
  const way = useRef<RoutePoint[] | null>(null);
  if (plan && !(way.current && isSameWay(way.current, plan.route))) way.current = plan.route;

  const vehicle = useMemo(() => vehicleOf(truck), [truck.model, truck.look, truck.name]);
  const trailer = pulledAt(truck, vehicle, leaves, tick);
  const place = trip && isLoaded ? positionAt(trip, roads, tick) : undefined;
  const weather = weatherAt(almanac, cities, place);
  const outside = useMemo(() => ({ season, ...weather }), [season, weather]);
  if (!isOnTheWay) return null;
  const state = <p className="ride-state" role="status">{truckState(truck, tick, names)}</p>;
  return (
    <div className="ride-along">
      {!(plan && way.current) ? state : (
        <Suspense fallback={state}>
          <RideView route={way.current} stages={plan.stages} speed={speed} now={now} gameTime={() => gameTimeAt(now())} vehicle={vehicle} trailer={trailer}
            driver={driverOf(truck, crew, isMine)} name={isMine ? truck.name : truck.companyName} cities={cities} outside={outside} state={truckState(truck, tick, names)} onClose={onClose} />
        </Suspense>
      )}
    </div>
  );
}
