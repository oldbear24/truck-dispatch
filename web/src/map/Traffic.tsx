import { type Map as MapLibre, type Marker, Popup } from 'maplibre-gl';
import { type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { RoutePoint, Truck } from '../api';
import { Cities } from '../cities';
import { isCalm } from '../desk/motion';
import type { Roads } from '../hooks/useRoads';
import { drivenAt, lineOf, positionOn, splitRoute } from '../progress';
import { TruckSign } from '../TruckSign';
import { type View, middle } from './MapView';
import { Pin } from './Pin';
import { type LngLat, drawRoads } from './style';

/** What a truck says about the load that is being dragged. */
export interface Note { text: string; canTake: boolean }

interface Props {
  map: MapLibre;
  trucks: Truck[];
  companyId: number;
  roads: Roads;
  /** The road of an offer that the player looks at. */
  lit: number | null;
  selected: number | null;
  isFollowing: boolean;
  /** Set while a load is dragged. */
  notes: ReadonlyMap<number, Note> | null;
  over: number | null;
  free: View;
  now: () => number;
  onSelect: (id: number) => void;
  /** Shown next to the selected truck. */
  card: ReactNode;
}

/** A road is drawn again this often while its truck moves. */
const redrawEvery = 1000;

/** The trucks on the map and their roads. The server sends only stage times, never positions. */
export function Traffic(props: Props) {
  const { map, trucks, companyId, selected, notes, over, onSelect } = props;
  const latest = useRef(props);
  latest.current = props;
  const cities = useContext(Cities);
  const pins = useRef(new Map<number, Marker>());

  const card = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    if (selected === null) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: 20, className: 'truck-popup' });
    popup.setDOMContent(card);
    let frame = requestAnimationFrame(function stay() {
      frame = requestAnimationFrame(stay);
      const pin = pins.current.get(selected);
      if (!pin) return;
      popup.setLngLat(map.unproject(map.project(pin.getLngLat()).add(pin.getOffset())));
      if (popup.isOpen()) return;
      popup.addTo(map);
      card.querySelector<HTMLElement>('.truck-card')?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      popup.remove();
    };
  }, [map, card, selected]);

  useEffect(() => {
    let frame = 0;
    let drawnAt = 0;
    let drawn = '';
    let lit: RoutePoint[] | undefined;
    let litAt = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const { trucks, companyId, roads, selected, now } = latest.current;
      const t = now();
      const parked = new Map<string, number>();
      for (const truck of trucks) {
        const pin = pins.current.get(truck.id);
        if (!pin) continue;
        const road = truck.trip && roads.get(truck.trip.routeId);
        if (truck.trip && road) {
          put(pin, positionOn(road, drivenAt(truck.trip.segments, t)), 0, 0);
          continue;
        }
        const city = cities.get((truck.trip ? truck.trip.from : truck.cityId) ?? '');
        if (!city) continue;
        const n = parked.get(city.id) ?? 0; // side by side above the same city
        parked.set(city.id, n + 1);
        put(pin, [city.lon, city.lat], n * 30, -26);
      }
      if (latest.current.isFollowing && selected !== null && !map.isZooming()) follow(map, pins.current.get(selected), latest.current.free);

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
      const own = trucks.filter((k) => k.companyId === companyId && k.trip && roads.has(k.trip.routeId));
      const key = `${selected} ${own.map((k) => k.trip!.id).join()}`;
      if (key === drawn && time - drawnAt < redrawEvery) return;
      drawn = key;
      drawnAt = time;
      const parts = own.map((k) => ({ id: k.id, ...splitRoute(roads.get(k.trip!.routeId)!, drivenAt(k.trip!.segments, t)) }));
      const chosen = parts.filter((p) => p.id === selected);
      drawRoads(map, 'own', parts.filter((p) => p.id !== selected).map((p) => p.ahead));
      drawRoads(map, 'behind', chosen.map((p) => p.behind));
      drawRoads(map, 'ahead', chosen.map((p) => p.ahead));
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [map, cities]);

  return (
    <>
      {trucks.map((t) => {
        const isMine = t.companyId === companyId;
        const note = isMine ? notes?.get(t.id) : undefined;
        return (
          <Pin key={t.id} map={map} at={[0, 0]} layer={isMine ? (note ? 5 : 4) : 2} onReady={(m) => { if (m) pins.current.set(t.id, m); else pins.current.delete(t.id); }}>
            <button type="button" data-truck={isMine ? t.id : undefined} aria-label={isMine ? `Truck ${t.number}` : `${t.companyName}, truck ${t.number}`} aria-pressed={t.id === selected}
              className={`truck-pin${note ? (note.canTake ? ' can-take' : ' cannot-take') : ''}${over === t.id ? ' is-over' : ''}`} onClick={() => onSelect(t.id)}>
              <TruckSign number={t.number} isForeign={!isMine} />
              {note && <span className="truck-note">{note.text}</span>}
            </button>
          </Pin>
        );
      })}
      {createPortal(props.card, card)}
    </>
  );
}

/** Keeps a truck in the middle of the free part of the map, and catches up softly. */
function follow(map: MapLibre, pin: Marker | undefined, free: View): void {
  if (!pin) return;
  const at = map.project(pin.getLngLat());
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
