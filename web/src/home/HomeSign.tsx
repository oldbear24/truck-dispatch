import type { Map as MapLibre } from 'maplibre-gl';
import { Icon } from '../Icon';
import { useView } from '../map/near';
import { Pin } from '../map/Pin';
import { go } from '../navigation';
import { flatHome } from './HomeCards';
import '../yards/sites.css';
import './home.css';

/** From here on, one sees single streets. Further out, the sign would only cover its city. */
const shownFrom = 11;

/** The house with the own flat. Only the player sees it. */
export function HomeSign({ map, at: { name, lon, lat }, isChosen }: { map: MapLibre; at: { name: string; lon: number; lat: number }; isChosen: boolean }) {
  const { zoom } = useView(map);
  if (zoom < shownFrom && !isChosen) return null;
  return (
    <Pin map={map} at={[lon, lat]} layer={isChosen ? 4 : 2}>
      <button type="button" className={`home-pin${isChosen ? ' is-chosen' : ''}`} data-choice="flat" aria-label={`Your flat, ${name}`} title={`Your flat, ${name}`} onClick={() => go(flatHome())}>
        <Icon name="home" />{isChosen && <span>Your flat, {name}</span>}
      </button>
    </Pin>
  );
}
