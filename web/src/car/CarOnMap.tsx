import type { Map as MapLibre, MapMouseEvent } from 'maplibre-gl';
import { useEffect, useMemo, useRef } from 'react';
import { useRoads } from '../hooks/useRoads';
import { Icon } from '../Icon';
import type { Camera } from '../map/MapView';
import { Pin } from '../map/Pin';
import { drawRoads, type LngLat } from '../map/style';
import { positionAt, roadIdsOf } from '../progress';
import type { Car, CarQuote, Sighting } from './api';
import './car.css';
import { carState } from './words';

interface Props {
  map: MapLibre;
  camera: Camera | null;
  car: Car;
  isShown: boolean;
  /** The player chooses where it drives. Then a tap on the map is that place. */
  isChoosing: boolean;
  /** The place that is chosen, and the way there as soon as it is known. */
  to: LngLat | undefined;
  quote: CarQuote | null;
  sights: readonly Sighting[] | null;
  now: () => number;
  /** The same once a second. */
  tick: number;
  onOpen: () => void;
  onPick: (at: LngLat) => void;
}

/** The small car on the map, the road that it drives or would drive, and what there is to see. */
export function CarOnMap({ map, camera, car, isShown, isChoosing, to, quote, sights, now, tick, onOpen, onPick }: Props) {
  const { trip } = car;
  const roads = useRoads(isShown ? [...(trip ? roadIdsOf(trip) : []), ...(quote && isChoosing ? roadIdsOf(quote) : [])] : []);
  const pin = useRef<{ setLngLat: (at: LngLat) => unknown } | null>(null);
  const at: LngLat | undefined = trip ? positionAt(trip, roads, tick) : car.at ? [car.at.lon, car.at.lat] : undefined;
  const latest = useRef({ onPick });
  latest.current = { onPick };

  // It moves with every picture, as the trucks do.
  const isReady = at !== undefined;
  useEffect(() => {
    if (!isShown || !trip || !isReady) return;
    let frame = requestAnimationFrame(function move() {
      frame = requestAnimationFrame(move);
      const place = positionAt(trip, roads, now());
      if (place) pin.current?.setLngLat(place);
    });
    return () => cancelAnimationFrame(frame);
  }, [isShown, trip, isReady, roads, now]);

  // Its road is only there while one looks at the car.
  const wanted = quote && !trip ? quote.legs.map((l) => roads.get(l.routeId)) : trip ? trip.legs.map((l) => roads.get(l.routeId)) : [];
  const known = wanted.filter((r) => r !== undefined);
  const road = isShown && isChoosing ? known.map((r) => r.map(([lon, lat]): LngLat => [lon, lat])) : [];
  const roadKey = road.length ? `${quote?.id ?? ''} ${trip?.id ?? ''} ${road.map((r) => r.length).join()}` : '';
  useEffect(() => {
    drawRoads(map, 'car', road);
    return () => drawRoads(map, 'car', []);
  }, [map, roadKey]);
  useEffect(() => {
    if (!camera || !isChoosing) return;
    if (road.length) camera.showAll(road.flat());
    else if (to) camera.reveal([to, ...(at ? [at] : [])]);
    else if (at) camera.goTo(at);
  }, [camera, isChoosing, roadKey, to?.join(), isReady]);

  // The map also hears of a tap on a sign, which lies over it. That one is for the sign only.
  useEffect(() => {
    if (!isShown || !isChoosing || trip) return;
    const pick = (e: MapMouseEvent) => { if (e.originalEvent.target === map.getCanvas()) latest.current.onPick([e.lngLat.lng, e.lngLat.lat]); };
    map.on('click', pick);
    map.getCanvas().style.cursor = 'crosshair';
    return () => { map.off('click', pick); map.getCanvas().style.cursor = ''; };
  }, [map, isShown, isChoosing, trip === null]);

  const open = useMemo(() => (isShown && isChoosing && !trip ? sights?.filter((s) => s.at === null) ?? [] : []), [sights, isShown, isChoosing, trip === null]);
  const text = `${car.name}, your own car. ${carState(car, tick)}`;
  return (
    <>
      {at && (
        <Pin map={map} at={at} layer={6} onReady={(m) => { pin.current = m; }}>
          <button type="button" className="car-pin" style={{ '--paint': car.look.main } as React.CSSProperties} aria-label={text} title={text} aria-pressed={isChoosing} onClick={onOpen}><Icon name="car" /></button>
        </Pin>
      )}
      {open.map((s) => (
        <Pin key={s.id} map={map} at={[s.lon, s.lat]} layer={4}>
          <button type="button" className="sight-dot" aria-label={`${s.name}, not seen yet`} title={s.name} onClick={() => onPick([s.lon, s.lat])} />
        </Pin>
      ))}
      {to && isChoosing && !trip && <Pin map={map} at={to} layer={5}><span className="car-goal"><Icon name="special" /></span></Pin>}
    </>
  );
}
