import { type ComponentType, lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import type { Almanac, City, Driver, RoutePoint, ServiceTruck, Truck, YardOnMap } from '../api';
import { useBorders } from '../border/borders';
import { useNames } from '../cities';
import { stick } from '../collections/foundOnTheWay';
import { recallLevel } from '../garage/view/device';
import { AtSea } from '../ferry/AtSea';
import { courseOf } from '../ferry/words';
import { Broken, Guard } from '../Guard';
import { useRoads } from '../hooks/useRoads';
import { useSwitch } from '../hooks/useSwitch';
import { positionAt, roadIdsOf } from '../progress';
import { vehicleOf } from '../shop/vehicle';
import { truckState } from '../text';
import { hourOf } from '../yard/light';
import { northOf } from '../yard/north';
import type { Season } from '../yard/outside';
import { useTrailers } from '../trailers/trailers';
import { canRideAlong, driverOf, expectedAt, helpOf, isSameWay, leavesOf, pulledAt, weatherAt, withHelp } from './company';
import { lostText, Looking } from './Looking';
import { RideMap } from './RideMap';
import { planOf } from './stages';

const load = () => import('./RideView');
/** After an update, the server does not have the files of an older page any more. Then this part says so. */
export const orLost = <P extends { onClose: () => void }>(part: Promise<ComponentType<P>>): Promise<{ default: ComponentType<P> }> =>
  part.then((view) => ({ default: view }), () => ({ default: ({ onClose }: P) => <Broken text={lostText} onClose={onClose} /> }));
const RideView = lazy(() => orLost(load().then((m) => m.RideView)));

/** So long somebody looks at a truck before its ride is prepared, in milliseconds. */
const looks = 500;

/** Somebody looks at a truck on the map and may ride along with the next click. So its land is begun already. It shows nothing itself. */
export function WarmRide({ truck, isMine, roads, cities, speed, now }: Pick<Props, 'truck' | 'isMine' | 'cities' | 'speed' | 'now'> & { roads: ReadonlyMap<string, RoutePoint[]> }) {
  const { trip } = truck;
  const leaves = leavesOf(truck, useTrailers(), isMine);
  const leg = trip?.segments.find((s) => now() < s.endsAt)?.leg;
  const isReady = trip !== null && canRideAlong(truck, now()) && roadIdsOf(trip).every((id) => roads.has(id));
  useEffect(() => {
    if (!isReady || recallLevel() === 'still') return;
    const timer = window.setTimeout(() => {
      const plan = planOf(trip!, roads, now(), speed, leaves);
      const place = positionAt(trip!, roads, now());
      if (!plan || !place) return;
      void Promise.all([import('./warm'), load().then((m) => m.loadScene())])
        .then(([{ warmRide }]) => warmRide(plan.route, place, cities, `${location.origin}/tiles/region.pmtiles`, `${location.origin}/heights`)).catch(() => {});
    }, looks);
    return () => window.clearTimeout(timer);
  }, [truck.id, trip?.id, leg, isReady]);
  return null;
}

interface Props {
  truck: Truck;
  isMine: boolean;
  /** There, the small map is off until the player wants it. */
  isPhone?: boolean;
  crew: readonly Driver[];
  /** The service trucks that are on the road, and the yards of everybody, for the colours of their companies. */
  helpers?: readonly ServiceTruck[];
  yards?: readonly YardOnMap[] | null;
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
export function Ride({ truck, isMine, isPhone = false, crew, helpers = [], yards = null, cities, almanac, season, speed, gameTimeAt, now, tick, onClose }: Props) {
  const names = useNames();
  // It comes while the roads are loading.
  useEffect(() => { load().then((m) => m.loadScene()).catch(() => {}); }, []);
  const { trip } = truck;
  const isOnTheWay = canRideAlong(truck, tick);
  useEffect(() => { if (!isOnTheWay) onClose(); }, [isOnTheWay]);

  const leaves = leavesOf(truck, useTrailers(), isMine);
  const roads = useRoads(trip ? roadIdsOf(trip) : []);
  const isLoaded = trip !== null && roadIdsOf(trip).every((id) => roads.has(id));
  const stage = trip?.segments.find((s) => tick < s.endsAt);
  const leg = stage?.leg;
  const isAtSea = stage?.kind === 'ferry';
  const hasLanded = trip?.segments.some((s) => s.kind === 'ferry' && s.leg === leg && s.endsAt <= tick) === true;
  const plan = useMemo(() => (trip && isLoaded && !isAtSea ? planOf(trip, roads, now(), speed, leaves) : null), [trip?.id, trip?.segments, leg, hasLanded, isAtSea, isLoaded, speed, leaves]);
  const help = helpOf(truck, helpers, yards);
  const stages = useMemo(() => withHelp(plan?.stages ?? [], help), [plan, JSON.stringify(help)]);
  // A new list would begin the ride again.
  const way = useRef<RoutePoint[] | null>(null);
  if (plan && !(way.current && isSameWay(way.current, plan.route))) way.current = plan.route;

  // His ears move here, so they are not in the wind yet.
  const vehicle = useMemo(() => ({ ...vehicleOf(truck), ...(truck.hasDog && { dog: 'out' as const }) }), [truck.hasDog, truck.model, truck.look, truck.name, truck.plate?.text, truck.shape?.body, truck.shape?.tyres]);
  const trailer = pulledAt(truck, vehicle, leaves, tick);
  const [hasMap, showMap] = useSwitch('truck-dispatch-ride-map', !isPhone);
  const place = trip && isLoaded ? positionAt(trip, roads, tick) : undefined;
  // A minute further, the ship is far enough to see where she goes.
  const ahead = isAtSea && isLoaded ? positionAt(trip!, roads, Math.min(stage.endsAt - 1, tick + 60_000)) : undefined;
  const course = place && ahead ? courseOf(place, ahead) : 50;
  const weather = weatherAt(almanac, cities, place);
  const { lat } = northOf(place?.[1]);
  const next = expectedAt(almanac, cities, place);
  const airLuck = almanac?.airLuck?.[0];
  const outside = useMemo(() => ({ season, ...weather, ...northOf(lat), ...(next && { next }), ...(airLuck && { airLuck }) }), [season, weather, lat, next, airLuck]);
  const borders = useBorders();
  const opened = useMemo(() => borders.flatMap(({ line, sign, cities: behind }) => {
    const there = cities.filter((c) => behind.includes(c.id));
    const mean = (of: (c: City) => number) => there.reduce((sum, c) => sum + of(c), 0) / there.length;
    return sign && there.length ? [{ line, words: sign, middle: [mean((c) => c.lon), mean((c) => c.lat)] as const }] : [];
  }), [borders, cities]);
  if (!isOnTheWay) return null;
  const name = isMine ? truck.name : truck.companyName;
  const waits = (
    <>
      <p className="ride-state" role="status">{truckState(truck, tick, names)}</p>
      <Looking name={name} />
      <div className="ride-tools"><button type="button" className="plain" onClick={onClose}>Close</button></div>
    </>
  );
  if (isAtSea) {
    return (
      <div className="ride-along">
        <AtSea stage={stage} sea={trip!.legs[stage.leg]?.sea} vehicle={vehicle} trailer={trailer} name={name} state={truckState(truck, tick, names)} now={tick} hour={hourOf(gameTimeAt(tick))} day={Math.floor(gameTimeAt(tick) / 86_400_000)} outside={outside} course={course} onClose={onClose} />
      </div>
    );
  }
  return (
    <div className="ride-along">
      {!(plan && way.current) ? waits : (
        <Guard at={String(truck.id)} instead={<Broken text={lostText} onClose={onClose} />}><Suspense fallback={waits}>
          <RideView route={way.current} stages={stages} speed={speed} now={now} gameTime={() => gameTimeAt(now())} vehicle={vehicle} trailer={trailer}
            driver={driverOf(truck, crew, isMine)} name={name} cities={cities} outside={outside} state={truckState(truck, tick, names)}
            chart={{ isOn: hasMap, onSwitch: () => showMap(!hasMap), draw: ({ width }) => {
              const wide = Math.round(isPhone ? Math.min(150, width * 0.4) : Math.min(380, Math.max(210, width * 0.2)));
              return <RideMap trip={trip!} roads={roads} cities={cities} number={truck.number} type={truck.type} isMine={isMine} tick={tick} width={wide} height={Math.round(wide * 0.72)} />;
            } }}
            borders={opened} isOther={!isMine} onFound={(sticker) => stick(sticker, truck.id)} onClose={onClose} />
        </Suspense></Guard>
      )}
    </div>
  );
}
