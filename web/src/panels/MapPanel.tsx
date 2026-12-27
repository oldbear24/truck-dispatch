import { type ComponentProps, type CSSProperties, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Address } from '../address';
import type { City, Truck } from '../api';
import { Cities, Places } from '../cities';
import { rowsOf, trucksOnMap } from '../fleet';
import { plural } from '../format';
import type { Market } from '../hooks/useMarket';
import { useRoads } from '../hooks/useRoads';
import { useSize } from '../hooks/useSize';
import { useSwitch } from '../hooks/useSwitch';
import { Icon } from '../Icon';
import { type CityMark, CitySigns } from '../map/CitySigns';
import type { Look } from '../map/look';
import { type Camera, MapView, type View } from '../map/MapView';
import { useNear } from '../map/near';
import { PlaceSigns } from '../map/PlaceSigns';
import type { LngLat } from '../map/style';
import { Traffic, standOf } from '../map/Traffic';
import { TruckCard } from '../map/TruckCard';
import { go, leave } from '../navigation';
import type { Notes } from '../notebook';
import { lineOf, positionAt } from '../progress';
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
  market: Market;
  notes: Notes | null;
  isPhone: boolean;
  now: () => number;
  /** The same once a second, for texts. */
  tick: number;
}

/** What stands beside the map covers this much of it: a part of the width, or of the height on a phone. See .beside. */
const besideWidth = 400;
const besideShare = 0.6;

/** The mouse can run over a long list. Only where it stays, the road is loaded and the map moves. */
const settlesIn = { road: 150, camera: 400 };

/** The map with all trucks. It is kept while other panels are open, so that it opens at once and where it was, but it does nothing until then. */
export const MapPanel = memo(function MapPanel({ isShown, address, cities, trucks, fleet, companyId, market, notes, isPhone, now, tick }: Props) {
  const [byId, places] = [useContext(Cities), useContext(Places)];
  const panel = useRef<HTMLElement>(null);
  const size = useSize(panel);
  const [camera, setCamera] = useState<Camera | null>(null);
  const city = isShown && address.city !== undefined ? byId.get(address.city) : undefined;

  const [hasRivals, showRivals] = useSwitch(`truck-dispatch-rivals-${companyId}`);
  const onMap = useMemo(() => trucksOnMap(trucks, companyId, hasRivals), [trucks, companyId, hasRivals]);
  const truck = isShown ? onMap.find((t) => t.id === address.truck) : undefined;
  const [followed, setFollowed] = useState<number | null>(null);
  const toggleRivals = () => {
    if (hasRivals && truck && truck.companyId !== companyId) leave();
    showRivals(!hasRivals);
  };

  // The road of a load that the player points at in the list beside the map
  const [pointed, setPointed] = useState<Look | null>(null);
  useEffect(() => () => setPointed(null), [city]); // a list that closes gets no more pointer events
  const settled = useSettled(pointed, settlesIn.road);
  const roads = useRoads(isShown ? [...onMap.flatMap((t) => t.trip?.legs.map((l) => l.routeId) ?? []), settled?.routeId] : []);
  const stays = useSettled(pointed, settlesIn.camera);
  useEffect(() => {
    if (!stays) return;
    const road = stays.routeId !== null && roads.get(stays.routeId);
    camera?.reveal(road ? lineOf(road) : placesOf([stays.from, stays.to]));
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
    const isNear = camera.isNear();
    const parked = standOf(truck, rowsOf(onMap, companyId, isNear).get(truck.id) ?? 0, isNear, byId, places);
    if (onRoad) camera.goTo(onRoad);
    else if (parked) camera.goTo(parked.at, parked.shift);
  }, [camera, truck?.id, isPlaced]);
  const select = (id: number) => {
    // On a phone the truck moves to the middle, because its card needs the room.
    if (!isPhone) seen.current = id;
    go({ panel: 'map', truck: id });
  };

  const free = useMemo((): View => ({
    left: city && !isPhone ? besideWidth : 0, top: 0, right: size?.width ?? 0, bottom: (size?.height ?? 0) * (city && isPhone ? 1 - besideShare : 1),
  }), [size, city, isPhone]);
  const marks = useMemo(() => new Map([...market.visible].map((c): [string, CityMark] => {
    const offers = market.byCity.get(c)?.length;
    return [c, offers ? { offers, label: plural(offers, 'offer') } : { label: 'one of your trucks is here or on its way' }];
  })), [market.visible, market.byCity]);
  const [held, hold] = useHeld(market.byCity);

  return (
    <section ref={panel} className={isShown ? 'panel map-panel' : 'panel map-panel is-resting'} aria-label="Map" data-panel="map" tabIndex={-1}
      style={{ '--free-left': `${free.left}px`, '--free-bottom': `${(size?.height ?? 0) - free.bottom}px` } as CSSProperties}>
      {size && (
        <MapView ref={setCamera} cities={cities} free={free} className={pointed ? 'has-lit-road' : ''} onMoved={() => setFollowed(null)}
          tools={(
            <button type="button" className="tool map-switch" aria-label="Trucks of other companies" aria-pressed={hasRivals}
              title={`Trucks of other companies: ${hasRivals ? 'shown' : 'hidden'}`} onClick={toggleRivals}><Icon name={hasRivals ? 'trucks' : 'noRivals'} /></button>
          )}>
          {(map) => (
            <>
              <Signs map={map} cities={cities} marks={marks} offers={market.byCity} lit={pointed} chosen={city?.id} onSelect={(id) => go({ panel: 'map', city: id })} />
              <Traffic map={map} isShown={isShown} trucks={onMap} companyId={companyId} roads={roads} lit={pointed?.routeId ?? null} selected={truck?.id ?? null}
                isFollowing={followed !== null && followed === truck?.id} free={free} now={now} onSelect={select}
                card={truck && (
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
              <div {...hold}><CityLoads city={city.id} market={market} held={held} sorting="perKm" notes={notes} fleet={fleet} onLight={setPointed} /></div>
            ) : (
              <section className="market">
                <header><h3>{city.name}</h3></header>
                <SendTruck city={city.id} fleet={fleet} />
              </section>
            )}
            {notes?.has(city.id) && <Seen city={city.id} notes={notes} />}
          </div>
        </aside>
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
