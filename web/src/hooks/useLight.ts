import { type FocusEvent, type RefObject, useContext, useEffect } from 'react';
import type { Truck } from '../api';
import { Cities } from '../cities';
import type { Camera } from '../map/MapView';
import type { LngLat } from '../map/style';
import { lineOf } from '../progress';
import { useRoads } from './useRoads';

/** A road that the player looks at. */
export interface Look {
  /** Null for an empty trip of a truck that has set out already. */
  from: string | null;
  to: string;
  meters?: number;
  /** Null until the server has planned the road. */
  routeId: number | null;
}

/** A click also moves the focus, but then the pointer decides what is lit. */
export const byKeyboard = (e: FocusEvent) => e.target.matches(':focus-visible');

/** For a button that lights something on the map while the pointer or the keyboard is on it. */
export const lights = (look: Look, onLight: (l: Look | null) => void) => ({
  onPointerEnter: () => onLight(look),
  onPointerLeave: () => onLight(null),
  onFocus: (e: FocusEvent) => { if (byKeyboard(e)) onLight(look); },
  onBlur: () => onLight(null),
});

interface Options {
  trucks: Truck[];
  /** A load that is dragged, that the player points at, or whose plan is open. The first one counts. */
  carried: Look | null;
  pointed: Look | null;
  planned: Look | null;
  camera: RefObject<Camera | null>;
  /** Changes when another part of the map becomes free, so that the map has to fit in again. */
  layout: string;
}

/** Loads all roads on the map, lights the one that the player looks at, and moves the map to it. */
export function useLight({ trucks, carried, pointed, planned, camera, layout }: Options) {
  const cities = useContext(Cities);
  const roads = useRoads([...trucks.map((t) => t.trip?.routeId), planned?.routeId, carried?.routeId], pointed?.routeId ?? null);
  const lineFor = ({ from, to, routeId }: Look): LngLat[] => {
    const road = routeId !== null && roads.get(routeId);
    if (road) return lineOf(road);
    return [from, to].flatMap((id): LngLat[] => {
      const city = id !== null && cities.get(id);
      return city ? [[city.lon, city.lat]] : [];
    });
  };

  const isKnown = planned && (planned.routeId === null || roads.has(planned.routeId));
  useEffect(() => {
    if (!planned) camera.current?.settle();
    else if (isKnown) camera.current?.show(lineFor(planned));
  }, [planned?.from, planned?.to, planned?.routeId, isKnown, layout]);

  // The map moves only for a player who stays on an offer that is out of sight.
  useEffect(() => {
    if (!pointed) return;
    const timer = setTimeout(() => camera.current?.reveal(lineFor(pointed)), 400);
    return () => clearTimeout(timer);
  }, [pointed]);

  return { lit: carried ?? pointed ?? planned, roads };
}
