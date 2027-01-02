import type { Map as MapLibre } from 'maplibre-gl';
import type { Line } from '../lines/api';
import { landHome, ownLands, sizeOfLand } from '../lines/landWords';
import type { Colours } from '../lines/look';
import { go } from '../navigation';
import { YardSign } from '../yards/YardSign';
import '../yards/sites.css';
import { landOf, usePlaced } from './land';
import { useView } from './near';
import { Pin } from './Pin';

/** As with a yard. */
const placeFrom = 9;

/** The own land beside terminals, airports and ports, with the sign of a yard. From far away, it hangs below its stop, because the carriers stand there. */
export function LandSigns({ map, lines, company: { main, second } }: { map: MapLibre; lines: readonly Line[]; company: Pick<Colours, 'main' | 'second'> }) {
  const { zoom } = useView(map);
  usePlaced(map);
  const ground = landOf(map);
  return ownLands(lines).map(({ line, stop, land }) => {
    const isBuilding = land.growsUntil !== null || land.places.some((p) => p.site);
    const text = `Your land at ${stop.name}. ${sizeOfLand[land.size]}${isBuilding ? '. Something is built there' : ''}`;
    // The land finds free ground near its stop, and from near by, the sign stands on it.
    const at = zoom >= placeFrom && ground?.isSeen ? ground.landAt(String(land.id)) : null;
    return (
      <Pin key={land.id} map={map} at={at ?? stop.at} layer={2}>
        <button type="button" className={`yard-pin is-own${at ? '' : ' is-below'}`} data-choice={`land-${land.id}`} aria-label={text} title={text} onClick={() => go(landHome(stop.id, line.id))}><YardSign size={land.size} colours={[main, second]} isBuilding={isBuilding} /></button>
      </Pin>
    );
  });
}
