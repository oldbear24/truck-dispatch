import { type ComponentProps, type CSSProperties, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Address } from '../address';
import { CityWeather } from '../almanac/AlmanacCards';
import { disasterIn } from '../almanac/almanac';
import type { Almanac, City, Closure, Driver, Heard, Trouble, Truck } from '../api';
import { Cities, Places } from '../cities';
import { canFetchIn, rowsOf, trucksOnMap, visibleCities } from '../fleet';
import { plural } from '../format';
import { useFuel } from '../fuel/fuel';
import { CityFuel } from '../fuel/Prices';
import type { Market } from '../hooks/useMarket';
import { useRoads } from '../hooks/useRoads';
import { useSize } from '../hooks/useSize';
import { useSwitch } from '../hooks/useSwitch';
import { Icon } from '../Icon';
import { type CityMark, CitySigns } from '../map/CitySigns';
import { ClosedSigns } from '../map/ClosedSigns';
import type { Look } from '../map/look';
import { type Camera, MapView, type View } from '../map/MapView';
import { useNear } from '../map/near';
import { PlaceSigns } from '../map/PlaceSigns';
import { RadioSigns } from '../map/RadioSigns';
import type { LngLat } from '../map/style';
import { Traffic, standOf } from '../map/Traffic';
import { StopSigns } from '../map/StopSigns';
import { TroubleSigns } from '../map/TroubleSigns';
import { TruckCard } from '../map/TruckCard';
import { isLocal } from '../names';
import { go, leave } from '../navigation';
import type { Notes } from '../notebook';
import { lineOf, positionAt, roadIdsOf } from '../progress';
import { Ride } from '../ride/Ride';
import { standingIn, useTrailers } from '../trailers/trailers';
import { typeName, vehicleTypes } from '../vehicles';
import type { Season } from '../yard/outside';
import { CityLoads, SendTruck, useHeld } from './Freight';
import { Seen } from './Notebook';

interface Props {
  isShown: boolean;
  address: Address;
  cities: City[];
  /** Of all companies. */
  trucks: Truck[];
  fleet: Truck[];
  companyId: number;
  homeCity: string;
  market: Market;
  notes: Notes | null;
  /** Null until it is loaded. */
  almanac: Almanac | null;
  /** What is on the roads. */
  troubles: Trouble[];
  /** Stops that are closed now. */
  closed: Closure[];
  /** What drivers have warned of. */
  radio: Heard[];
  /** Who works for the company. Empty until it is loaded. */
  crew: Driver[];
  season: Season;
  /** The time in the game at a moment, in milliseconds. */
  gameTimeAt: (now: number) => number;
  isPhone: boolean;
  /** Game hours per real hour. */
  speed: number;
  now: () => number;
  /** The same once a second, for texts. */
  tick: number;
}

/** What stands beside the map covers this much of it: a part of the width, or of the height on a phone. See .beside. */
const besideWidth = 400;
const besideShare = 0.6;

/** With the space above it. See .truck-card. */
const cardHeight = 420;
const troubleCardHeight = 260;

/** The mouse can run over a long list. Only where it stays, the road is loaded and the map moves. */
const settlesIn = { road: 150, camera: 400 };

/** The map with all trucks. It is kept while other panels are open, so that it opens at once and where it was, but it does nothing until then. */
export const MapPanel = memo(function MapPanel({ isShown, address, cities, trucks, fleet, companyId, homeCity, market, notes, almanac, troubles, closed, radio, crew, season, gameTimeAt, isPhone, speed, now, tick }: Props) {
  const [byId, places] = [useContext(Cities), useContext(Places)];
  const panel = useRef<HTMLElement>(null);
  const size = useSize(panel);
  const [camera, setCamera] = useState<Camera | null>(null);
  const city = isShown && address.city !== undefined ? byId.get(address.city) : undefined;

  const [hasRivals, showRivals] = useSwitch(`truck-dispatch-rivals-${companyId}`);
  const onMap = useMemo(() => trucksOnMap(trucks, companyId, hasRivals), [trucks, companyId, hasRivals]);
  const truck = isShown ? onMap.find((t) => t.id === address.truck) : undefined;
  const isRide = address.isRide === true && truck !== undefined;
  const hasFuel = useFuel() !== null;
  const [hasPrices, showPrices] = useSwitch(`truck-dispatch-fuel-prices-${companyId}`);
  const [followed, setFollowed] = useState<number | null>(null);
  const toggleRivals = () => {
    if (hasRivals && truck && truck.companyId !== companyId) leave();
    showRivals(!hasRivals);
  };

  // The road of a load that the player points at in the list beside the map
  const [pointed, setPointed] = useState<Look | null>(null);
  useEffect(() => () => setPointed(null), [city]); // a list that closes gets no more pointer events
  const settled = useSettled(pointed, settlesIn.road);
  const roads = useRoads(isShown ? [...onMap.flatMap((t) => (t.trip ? roadIdsOf(t.trip) : [])), settled?.routeId] : []);
  const stays = useSettled(pointed, settlesIn.camera);
  useEffect(() => {
    if (!stays) return;
    const road = stays.routeId !== null && roads.get(stays.routeId);
    camera?.reveal(road ? lineOf(road) : placesOf([stays.from, stays.to]), road && stays.from !== null ? isLocal({ from: stays.from, to: stays.to }) : false);
  }, [stays, camera]);

  // Where the map looks
  const placesOf = (ids: (string | null | undefined)[]) => ids.flatMap((id): LngLat[] => {
    const c = byId.get(id ?? '');
    return c ? [[c.lon, c.lat]] : [];
  });
  useEffect(() => {
    if (!camera || !isShown) return;
    if (city) camera.reveal([[city.lon, city.lat]]);
    else camera.settle();
  }, [camera, isShown, city, isPhone]);
  /** The truck that the player has found on the map already, or that the map has gone to. */
  const seen = useRef<number | undefined>(undefined);
  const onRoad = truck?.trip ? positionAt(truck.trip, roads, now()) : undefined;
  const isPlaced = truck !== undefined && (!truck.trip || onRoad !== undefined);
  useEffect(() => {
    if (!truck) {
      seen.current = undefined;
      setFollowed(null);
    }
    if (!camera || !isPlaced || seen.current === truck.id) return;
    seen.current = truck.id;
    const isShort = truck.trip !== null && isLocal(truck.trip);
    const isNear = isShort || camera.isNear();
    const parked = standOf(truck, rowsOf(onMap, companyId, isNear).get(truck.id) ?? 0, isNear, byId, places);
    // The card hangs below the truck, so on a small screen the truck stands a little higher than the middle.
    const up = Math.max(0, cardHeight - (size?.height ?? 0) / 2);
    if (onRoad) camera.goTo(onRoad, [0, up], isShort);
    else if (parked) camera.goTo(parked.at, [parked.shift[0], parked.shift[1] + up], isShort);
  }, [camera, truck?.id, isPlaced]);
  const select = (id: number) => {
    // On a phone the truck moves to the middle, because its card needs the room.
    if (!isPhone) seen.current = id;
    go({ panel: 'map', truck: id });
  };

  const present = troubles.filter((t) => t.endsAt > tick);
  const trouble = isShown ? present.find((t) => t.id === address.trouble) : undefined;
  const closure = isShown ? closed.find((c) => c.id === address.closed) : undefined;
  // Old warnings say nothing any more, and nobody tells that they are over.
  const warnings = radio.filter((h) => h.until > tick);
  const heard = isShown ? warnings.find((h) => h.id === address.radio) : undefined;
  const closedIds = useMemo(() => new Set(closed.map((c) => c.stop.id)), [closed]);
  /** What has a pin at the road and an open card. */
  const spot = trouble ?? closure?.stop ?? heard;
  const spotId = trouble ? `trouble-${trouble.id}` : closure ? `closed-${closure.id}` : heard && `radio-${heard.id}`;
  useEffect(() => {
    if (!camera || !spot) return;
    const at: LngLat = [spot.lon, spot.lat];
    if (isPhone) camera.goTo(at, [0, Math.max(0, troubleCardHeight - (size?.height ?? 0) / 2)]);
    else camera.reveal([at]);
  }, [camera, spotId]);

  const free = useMemo((): View => ({
    left: city && !isPhone ? besideWidth : 0, top: 0, right: size?.width ?? 0, bottom: (size?.height ?? 0) * (city && isPhone ? 1 - besideShare : 1),
  }), [size, city, isPhone]);
  const marks = useMemo(() => new Map([...market.visible].map((c): [string, CityMark] => {
    const offers = market.usable.get(c)?.length;
    return [c, offers ? { offers, label: `${plural(offers, 'offer')} for your vehicles there` } : { label: 'one of your vehicles is here or on its way' }];
  })), [market.visible, market.usable]);
  const trailers = useTrailers();
  const standing = useMemo(() => standingIn(trailers), [trailers]);
  const waiting = fleet.flatMap((t) => (t.trip ? [] : t.cityId ?? [])).sort().join();
  const own = useMemo(() => new Set([homeCity, ...waiting.split(',')]), [homeCity, waiting]);
  const dry = useMemo(() => new Set(cities.filter((c) => disasterIn(almanac, c.id)).map((c) => c.id)), [cities, almanac]);
  const [held, hold] = useHeld(market.byCity);

  return (
    <section ref={panel} className={isShown ? 'panel map-panel' : 'panel map-panel is-resting'} aria-label="Map" data-panel="map" tabIndex={-1}
      style={{ '--free-left': `${free.left}px`, '--free-bottom': `${(size?.height ?? 0) - free.bottom}px` } as CSSProperties}>
      {size && (
        <MapView ref={setCamera} cities={cities} free={free} className={pointed ? 'has-lit-road' : ''} onMoved={() => setFollowed(null)}
          tools={(<>
            {hasFuel && <button type="button" className="tool map-switch" aria-label="Fuel prices" aria-pressed={hasPrices}
              title={`Fuel prices from near by: ${hasPrices ? 'shown' : 'hidden'}`} onClick={() => showPrices(!hasPrices)}><Icon name={hasPrices ? 'fuel' : 'noFuel'} /></button>}
            <button type="button" className="tool map-switch" aria-label="Vehicles of other companies" aria-pressed={hasRivals}
              title={`Vehicles of other companies: ${hasRivals ? 'shown' : 'hidden'}`} onClick={toggleRivals}><Icon name={hasRivals ? 'trucks' : 'noRivals'} /></button>
          </>)}>
          {(map) => (
            <>
              <Signs map={map} cities={cities} marks={marks} trailers={standing} own={own} dry={dry} offers={market.usable} lit={pointed} chosen={city?.id} onSelect={(id) => go({ panel: 'map', city: id })} />
              <StopSigns map={map} isShown={isShown} hasPrices={hasPrices} closed={closedIds} />
              <ClosedSigns map={map} list={closed} selected={closure} now={tick} onSelect={(id) => (id === address.closed ? leave() : go({ panel: 'map', closed: id }))} onClose={() => leave()} />
              <TroubleSigns map={map} list={present} selected={trouble} speed={speed} now={tick} onSelect={(id) => (id === address.trouble ? leave() : go({ panel: 'map', trouble: id }))} onClose={() => leave()} />
              <RadioSigns map={map} list={warnings} selected={heard} now={tick} onSelect={(id) => (id === address.radio ? leave() : go({ panel: 'map', radio: id }))} onClose={() => leave()} />
              <Traffic map={map} isShown={isShown && !isRide} trucks={onMap} companyId={companyId} roads={roads} lit={pointed?.routeId ?? null} selected={truck?.id ?? null}
                isFollowing={followed !== null && followed === truck?.id} free={free} now={now} tick={tick} onSelect={select}
                card={truck && !isRide && (
                  <TruckCard key={truck.id} truck={truck} isMine={truck.companyId === companyId} now={tick} isFollowing={followed === truck.id}
                    onFollow={(on) => setFollowed(on ? truck.id : null)} onClose={() => leave()} />
                )} />
            </>
          )}
        </MapView>
      )}
      {city && (
        <aside className="beside details" aria-label={city.name} tabIndex={-1}>
          <button type="button" className="tool" aria-label={`Close ${city.name}`} title="Close (Escape)" onClick={() => leave()}><Icon name="close" /></button>
          <div className="scroll">
            {market.visible.has(city.id) ? (
              <div {...hold}>
                {vehicleTypes.filter((v) => fleet.some((t) => t.type === v && (canFetchIn(t, city.id) || visibleCities([t]).has(city.id)))).map((v, i) => (
                  <CityLoads key={v} city={city.id} vehicle={v} title={i === 0 ? `${city.name}: ${v} loads` : `${typeName[v]} loads`} market={market} held={held} sorting="perKm" notes={notes} fleet={fleet} onLight={setPointed} />
                ))}
              </div>
            ) : (
              <section className="market">
                <header><h3>{city.name}</h3></header>
                <SendTruck city={city.id} fleet={fleet} />
              </section>
            )}
            <CityFuel city={city.id} />
            <CityWeather almanac={almanac} city={city.id} />
            {notes?.has(city.id) && <Seen city={city.id} notes={notes} />}
          </div>
        </aside>
      )}
      {isRide && (
        <Ride truck={truck} isMine={truck.companyId === companyId} crew={crew} cities={cities} almanac={almanac} season={season} speed={speed} gameTimeAt={gameTimeAt} now={now} tick={tick} onClose={() => leave()} />
      )}
    </section>
  );
}, (a, b) => !a.isShown && !b.isShown);

/** The cities, and their places when the player looks from near by. */
function Signs({ offers, lit, ...props }: Omit<ComponentProps<typeof CitySigns>, 'near' | 'unmarked' | 'lit'> & Pick<ComponentProps<typeof PlaceSigns>, 'offers' | 'lit'>) {
  const near = useNear(props.map, props.cities);
  return (
    <>
      <CitySigns {...props} unmarked="freight not visible" lit={lit} near={near} />
      {near && <PlaceSigns map={props.map} near={near} offers={offers} lit={lit} onSelect={props.onSelect} />}
    </>
  );
}

/** A value that has not changed for a moment. */
function useSettled<T>(value: T | null, after: number): T | null {
  const [settled, setSettled] = useState<T | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), after);
    return () => clearTimeout(timer);
  }, [value, after]);
  return settled;
}
