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
  useEffect(() => {
    const marker = new Marker({ element: el }).setLngLat(start.current.at).addTo(map);
    start.current.onReady?.(marker);
    return () => {
      start.current.onReady?.(null);
      marker.remove();
    };
  }, [map, el]);
  useEffect(() => { el.style.zIndex = String(layer); }, [el, layer]);
  return createPortal(children, el);
}
