import type { Map as MapLibre } from 'maplibre-gl';
import type { Line } from '../lines/api';
import { landHome, ownLands, sizeOfLand } from '../lines/landWords';
import type { Colours } from '../lines/look';
import { go } from '../navigation';
import { YardSign } from '../yards/YardSign';
import '../yards/sites.css';
import { Pin } from './Pin';

/** The own land beside terminals, airports and ports, with the sign of a yard. It hangs below its stop, because the carriers stand there. */
export function LandSigns({ map, lines, company: { main, second } }: { map: MapLibre; lines: readonly Line[]; company: Pick<Colours, 'main' | 'second'> }) {
  return ownLands(lines).map(({ stop, land }) => {
    const isBuilding = land.growsUntil !== null || land.places.some((p) => p.site);
    const text = `Your land at ${stop.name}. ${sizeOfLand[land.size]}${isBuilding ? '. Something is built there' : ''}`;
    return (
      <Pin key={land.id} map={map} at={stop.at} layer={2}>
        <button type="button" className="yard-pin is-own is-below" data-choice={`land-${land.id}`} aria-label={text} title={text} onClick={() => go(landHome(stop.id))}><YardSign size={land.size} colours={[main, second]} isBuilding={isBuilding} /></button>
      </Pin>
    );
  });
}
