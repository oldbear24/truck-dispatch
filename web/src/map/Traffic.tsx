import '../stop/stop.css';
import { type LngLatLike, type Map as MapLibre, type Marker, Popup } from 'maplibre-gl';
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { City, Place, RoutePoint, Segment, Trip, Truck } from '../api';
import { Icon } from '../Icon';
import { Cities, Places } from '../cities';
import { isCalm } from '../motion';
import { brokenText, waitsText } from '../road/causes';
import { troubleOf } from '../text';
import { leavesOf, pulledAt } from '../ride/company';
import { vehicleOf } from '../shop/vehicle';
import { useTrailers } from '../trailers/trailers';
import { type Roads, lineOf, positionAt, splitRoute, splitTrip, stageAt } from '../progress';
import { TruckSign } from '../TruckSign';
import { typeName } from '../vehicles';
import { type View, middle } from './MapView';
import { landOf, type OnLand } from './land';
import { isNear } from './near';
import { groupText, type Level, levelAt, shiftOf, standsOf } from './rows';
import { stayOf } from './spotOf';
import { Pin } from './Pin';
import { type LngLat, drawRoads } from './style';

interface Props {
  map: MapLibre;
  /** Nothing is drawn while the map is not shown. */
  isShown: boolean;
  trucks: Truck[];
  companyId: number;
  roads: Roads;
  /** The road of an offer that the player looks at. */
  lit: string | null;
  selected: number | null;
  isFollowing: boolean;
  free: View;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onSelect: (id: number) => void;
  /** Shown next to the selected truck. */
  card: ReactNode;
}

/** Where a parked truck stands on the map: its city, or its place from near by. The shift is in pixels, so that it does not cover the sign. */
export function standOf({ cityId, placeId, trip, at }: Truck, row: number, isNear: boolean, cities: ReadonlyMap<string, City>, places: ReadonlyMap<string, Place>) {
  if (at) return { at: [at.stop.lon, at.stop.lat] as LngLat, shift: [0, 0] as [x: number, y: number] };
  // While the road of a trip is not loaded, the truck stays where it was.
  const place = isNear ? places.get((trip ? trip.legs[0]?.fromPlace : placeId) ?? '') : undefined;
  const spot = place ?? cities.get((trip ? trip.from : cityId) ?? '');
  return spot && { at: [spot.lon, spot.lat] as LngLat, shift: [shiftOf(row, true), place ? -31 : -26] as [x: number, y: number] };
}

/**
 * On the road, a truck covers its position. While it loads, unloads or gets a service, it stands below the sign of the place, because parked trucks stand above it.
 * Those that rest at the same stop stand in a row, and the map counts them.
 */
function shiftAt(trip: Trip, now: number, isNear: boolean, resting: Map<string, number>): [x: number, y: number] {
  const { kind, stop, leg, endsAt }: Partial<Segment> = trip.segments[stageAt(trip.segments, now)] ?? {};
  // On board, all of them stand above the sign of their ship.
  if (kind === 'ferry') { const [x] = rowAt(`ship ${trip.legs[leg!]?.sea?.ferry} ${trip.legs[leg!]?.sea?.from} ${Math.round(endsAt! / 600_000)}`, resting, isNear); return [x, -30]; }
  if (stop && (kind === 'break' || kind === 'harbour' || kind === 'rest' || kind === 'park' || kind === 'refuel')) return rowAt(stop.id, resting, isNear);
  return isNear && (kind === 'load' || kind === 'unload' || kind === 'refuel' || kind === 'service' || kind === 'workshop') ? [0, 31] : [0, 0];
}

function rowAt(stop: string, resting: Map<string, number>, isNear: boolean): [x: number, y: number] {
  const row = resting.get(stop) ?? 0;
  resting.set(stop, row + 1);
  return [shiftOf(row, isNear), 0];
}

/** One that stands in a city, and is only counted in the sign of another one there. */
const isInside = ({ id, cityId, trip, at }: Truck, stands: ReturnType<typeof standsOf>): boolean => cityId !== null && !trip && !at && !stands.has(id);

/** Changes only when the map comes near or goes far away, and not with each step between. */
function useLevel(map: MapLibre): Level {
  const [level, setLevel] = useState(() => levelAt(map.getZoom()));
  useEffect(() => {
    const look = () => setLevel(levelAt(map.getZoom()));
    look();
    map.on('zoom', look);
    return () => { map.off('zoom', look); };
  }, [map]);
  return level;
}

/** What a model of a vehicle depends on. */
const lookOf = ({ model, look, name, trailer, plate, trip }: Truck, stage: number) => JSON.stringify([model, look, name, trailer, plate, trip?.id, stage]);

/** So long after a card has opened, the map makes room for it. */
const settles = 1500;
/** From here on in 3D, there is room between the signs of vehicles that stand side by side. */
const signsApart = 16.6;
/** A road is drawn again this often while its truck moves. */
const redrawEvery = 1000;

/** The trucks on the map and their roads. The server sends only stage times, never positions. */
export function Traffic(props: Props) {
  const { map, isShown, trucks, companyId, selected, tick, onSelect } = props;
  const level = useLevel(map);
  const stands = useMemo(() => standsOf(trucks, companyId, level, selected), [trucks, companyId, level, selected]);
  const trailers = useTrailers();
  const latest = useRef({ ...props, stands, trailers });
  latest.current = { ...props, stands, trailers };
  const [cities, places] = [useContext(Cities), useContext(Places)];
  const pins = useRef(new Map<number, Marker>());

  const card = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    if (selected === null || !isShown) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: 20, className: 'truck-popup' });
    popup.setDOMContent(card);
    let opened = 0;
    let frame = requestAnimationFrame(function stay(time) {
      frame = requestAnimationFrame(stay);
      const pin = pins.current.get(selected);
      if (!pin) return;
      popup.setLngLat(map.unproject(map.project(pin.getLngLat()).add(pin.getOffset())));
      if (popup.isOpen()) {
        // The map may still go to its first place when the card opens.
        if (time < opened + settles && !map.isMoving()) makeRoom(map, card, latest.current.free);
        return;
      }
      opened = time;
      popup.addTo(map);
      card.querySelector<HTMLElement>('.truck-card')?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      popup.remove();
    };
  }, [map, card, selected, isShown]);

  useEffect(() => {
    if (!isShown) return;
    let frame = 0;
    let drawnAt = 0;
    let drawn = '';
    let lit: RoutePoint[] | undefined;
    let litAt = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const { trucks, companyId, roads, stands, trailers, selected, now } = latest.current;
      const land = landOf(map);
      const onLand: OnLand[] = [];
      const t = now();
      const isClose = isNear(map);
      const resting = new Map<string, number>();
      for (const truck of trucks) {
        const pin = pins.current.get(truck.id);
        // Another sign shows this one, too, so it has no place of its own.
        if (!pin || isInside(truck, stands)) continue;
        const onRoad = truck.trip && positionAt(truck.trip, roads, t);
        const stand = truck.at ? { at: [truck.at.stop.lon, truck.at.stop.lat] as LngLat, shift: rowAt(truck.at.stop.id, resting, isClose) } : onRoad ? { at: onRoad, shift: shiftAt(truck.trip!, t, isClose, resting) } : standOf(truck, stands.get(truck.id)?.row ?? 0, isClose, cities, places);
        // In 3D one sees the vehicle itself, so its sign stands above it.
        const isDriving = onRoad && stand?.shift[0] === 0 && stand.shift[1] === 0;
        // At a ramp, on a parking place or in a yard, its sign is there too. From further away, the signs stand in a row.
        const isHome = land?.isSeen === true && land.isAtHome(truck.id);
        const stay = land?.isSeen && !isHome ? stayOf(truck, t) : null;
        const parked = land?.isSeen && map.getZoom() > signsApart ? land.standAt(truck.id) : null;
        const hall = land?.isSeen ? (isHome ? land.homeOf(truck.id) : stay ? land.spotAt(stay.spot) : null) : null;
        if (parked) put(pin, parked, 0, -30);
        else if (hall && stand) put(pin, hall, ...stand.shift);
        else if (stand) put(pin, stand.at, stand.shift[0], stand.shift[1] - (land?.isSeen && isDriving ? 30 : 0));
        const place = onRoad ?? stand?.at;
        // On a ship one sees only the ship.
        const isOnBoard = truck.trip?.segments[stageAt(truck.trip.segments, t)]?.kind === 'ferry';
        if (land?.isSeen && place && !isOnBoard && (onRoad || (hall && !isHome)) && map.getZoom() > 14.5) {
          const isMine = truck.companyId === companyId;
          const vehicle = () => vehicleOf(truck);
          const behind = () => pulledAt(truck, vehicle(), leavesOf(truck, trailers, isMine), t);
          onLand.push({ id: truck.id, at: (later) => (onRoad && positionAt(truck.trip!, roads, t + later)) || place, isMine, vehicle, trailer: behind, look: lookOf(truck, truck.trip ? stageAt(truck.trip.segments, t) : -1), stay });
        }
      }
      land?.show(onLand);
      if (latest.current.isFollowing && selected !== null && !map.isZooming()) follow(map, pins.current.get(selected)?.getLngLat(), latest.current.free);

      // The line runs from the start to the destination, to show the direction.
      const road = latest.current.lit === null ? undefined : roads.get(latest.current.lit);
      if (road !== lit) {
        lit = road;
        litAt = time;
        if (!road) drawRoads(map, 'lit', []);
      }
      if (road && time - litAt < 500) {
        const share = isCalm() ? 1 : Math.min(1, (time - litAt) / 320);
        drawRoads(map, 'lit', [share === 1 ? lineOf(road) : splitRoute(road, road.at(-1)![2] * share).behind]);
      }

      // Only the player's own trucks show where they go.
      const own = trucks.filter((k) => k.companyId === companyId && k.trip?.legs.every((l) => roads.has(l.routeId)));
      const key = `${selected} ${own.map((k) => k.trip!.id).join()}`;
      if (key === drawn && time - drawnAt < redrawEvery) return;
      drawn = key;
      drawnAt = time;
      const parts = own.flatMap((k) => splitTrip(k.trip!, roads, t)?.map((p) => ({ id: k.id, ...p })) ?? []);
      const chosen = parts.filter((p) => p.id === selected);
      drawRoads(map, 'own', parts.filter((p) => p.id !== selected).flatMap((p) => (p.ahead ? [p.ahead] : [])));
      drawRoads(map, 'behind', chosen.flatMap((p) => (p.behind ? [p.behind] : [])));
      drawRoads(map, 'ahead', chosen.flatMap((p) => (p.ahead ? [p.ahead] : [])));
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [map, cities, places, isShown]);

  return (
    <>
      {trucks.map((t) => {
        const isMine = t.companyId === companyId;
        if (isInside(t, stands)) return null;
        const group = t.trip || t.at ? undefined : stands.get(t.id)?.group;
        const stuck = troubleOf(t, tick);
        const why = stuck ? `, ${stuck.kind === 'repair' ? `has ${brokenText(stuck.cause)}` : `waits ${waitsText(stuck.cause)}`}` : '';
        // From far away, signs lie on each other. No sign of a line covers the own ones, and nothing covers one in trouble or the chosen one.
        return (
          <Pin key={t.id} map={map} at={[0, 0]} layer={group && isMine ? 6 : level !== 'near' && (stuck || t.id === selected) ? 7 : isMine ? 4 : 2} onReady={(m) => { if (m) pins.current.set(t.id, m); else pins.current.delete(t.id); }}>
            {group ? (
              // From near by, everybody in it has a sign of their own again.
              <button type="button" className="truck-pin" aria-label={groupText(group, isMine)} title={groupText(group, isMine)} onClick={() => lookInto(map, cities.get(t.cityId!))}>
                <TruckSign number={null} type={group.every((g) => g.type === 'van') ? 'van' : 'truck'} isForeign={!isMine} />
                <b className="how-many">{group.length}</b>
              </button>
            ) : <button type="button" data-choice={`truck-${t.id}`} aria-label={(isMine ? `${typeName[t.type]} ${t.name}` : `${t.companyName}, ${t.type} ${t.name}`) + why} title={(isMine ? t.name : `${t.name}, ${t.companyName}`) + why} aria-pressed={t.id === selected}
              className="truck-pin" onClick={() => onSelect(t.id)}>
              <TruckSign number={t.number} type={t.type} isForeign={!isMine} />
              {stuck && <span className={`stuck is-${stuck.kind}`}><Icon name={stuck.kind === 'repair' ? 'warning' : 'hold'} /></span>}
              {t.at && isMine && <span className="parked-at-road">P</span>}
            </button>}
          </Pin>
        );
      })}
      {createPortal(props.card, card)}
    </>
  );
}

/** Goes so near to a city that one sees its places, and everybody who stands there. */
function lookInto(map: MapLibre, city: City | undefined): void {
  if (city) map.easeTo({ center: [city.lon, city.lat], zoom: 9.4, duration: 700, animate: !isCalm() });
}

/** Moves the map a little when a card has opened beyond the free part, because all of its buttons have to be in reach. */
function makeRoom(map: MapLibre, card: HTMLElement, free: View): void {
  const [{ top: from }, { top, bottom }] = [map.getContainer().getBoundingClientRect(), card.getBoundingClientRect()];
  const below = bottom - from - (free.bottom - 10);
  const above = free.top + 10 - (top - from);
  // When it is too high for the map, its beginning counts.
  const by = above > 0 ? -above : below > 0 ? Math.min(below, -above) : 0;
  if (by) map.panBy([0, by], { animate: !isCalm() });
}

/** Keeps a truck in the middle of the free part of the map, and catches up softly. */
/** Moves the map a little with each picture, until a place is in the middle of what is free of it. */
export function follow(map: MapLibre, place: LngLatLike | undefined, free: View): void {
  if (!place) return;
  const at = map.project(place);
  const goal = middle(free);
  const step = isCalm() ? 1 : 0.12;
  const { clientWidth, clientHeight } = map.getContainer();
  map.setCenter(map.unproject([clientWidth / 2 + (at.x - goal.x) * step, clientHeight / 2 + (at.y - goal.y) * step]));
}

function put(pin: Marker, at: LngLat, x: number, y: number): void {
  const old = pin.getOffset();
  if (old.x !== x || old.y !== y) pin.setOffset([x, y]);
  pin.setLngLat(at);
}
