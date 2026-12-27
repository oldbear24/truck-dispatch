import { type Map as MapLibre, Marker } from 'maplibre-gl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LngLat } from './style';

interface Props {
  map: MapLibre;
  at: LngLat;
  layer: number;
  /** For pins that move. */
  onReady?: (m: Marker | null) => void;
  children: ReactNode;
}

/** Puts React content at a place on the map. */
export function Pin({ map, at, layer, onReady, children }: Props) {
  const [el] = useState(() => document.createElement('div'));
  const start = useRef({ at, onReady });
  const marker = useRef<Marker | null>(null);
  useEffect(() => {
    const m = new Marker({ element: el }).setLngLat(start.current.at).addTo(map);
    marker.current = m;
    start.current.onReady?.(m);
    return () => {
      marker.current = null;
      start.current.onReady?.(null);
      m.remove();
    };
  }, [map, el]);
  const [lon, lat] = at;
  useEffect(() => { marker.current?.setLngLat([lon, lat]); }, [lon, lat]);
  useEffect(() => { el.style.zIndex = String(layer); }, [el, layer]);
  return createPortal(children, el);
}
