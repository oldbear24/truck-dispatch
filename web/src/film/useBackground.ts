import { Map as MapLibre } from 'maplibre-gl';
import { type RefObject, useEffect, useState } from 'react';
import type { City } from '../api';
import { useMapReady } from '../map/MapView';
import { styleFor } from '../map/style';

/** The map behind a film. Nobody can move it. Until it is there, or without one, the film runs on plain land. */
export function useBackground(box: RefObject<HTMLElement | null>, cities: City[]): MapLibre | null {
  const hasTiles = useMapReady();
  const [map, setMap] = useState<MapLibre | null>(null);
  useEffect(() => {
    if (!hasTiles) return;
    const m = new MapLibre({ container: box.current!, style: styleFor(true, cities), interactive: false, attributionControl: { compact: true }, fadeDuration: 0 });
    m.once('style.load', () => setMap(m));
    return () => {
      setMap(null);
      m.remove();
    };
  }, [box, cities, hasTiles]);
  return map;
}
