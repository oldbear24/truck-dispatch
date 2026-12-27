import { useEffect, useState } from 'react';
import { isMapReady } from './api';
import { MapView, type MapViewProps } from './MapView';

/** The map, or a note while the server is still preparing it. */
export function MapArea(props: MapViewProps) {
  const ready = useMapReady();
  if (ready) return <MapView {...props} />;
  return (
    <p className="map map-waiting" role="status">
      {ready === false && 'The server is still preparing the map. It appears here as soon as it is ready.'}
    </p>
  );
}

/** Undefined until the first answer, then checks again until the map exists. */
function useMapReady(): boolean | undefined {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    let timer: number | undefined;
    let current = true;
    const check = async () => {
      const ok = await isMapReady();
      if (!current) return;
      setReady(ok);
      if (!ok) timer = window.setTimeout(check, 10_000);
    };
    check();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, []);
  return ready;
}
