import type { Map as MapLibre } from 'maplibre-gl';
import type { City, Freight } from '../api';
import { usePostcards } from '../cards/postcards';
import { plural } from '../format';
import { Icon } from '../Icon';
import { byLoads, loadsByPlace } from '../places';
import { landOf, usePlaced } from './land';
import type { Look } from './look';
import { type Near, sidesOf } from './near';
import { Pin } from './Pin';

/** From here on, a special place does not cover the sign of a town that is some hundred metres away. */
const apartFrom = 13;

interface Props {
  map: MapLibre;
  near: Near;
  /** Only of the cities that the player can see. About the others nothing is known but their places. */
  offers: ReadonlyMap<string, Freight[]>;
  lit: Look | null;
  onSelect: (city: string) => void;
}

/** The places of the cities in sight: what kind they are, and how many loads start there. */
export function PlaceSigns({ near, offers, ...rest }: Props) {
  return near.cities.map((c) => <CityPlaces key={c.id} city={c} zoom={near.zoom} offers={offers.get(c.id)} {...rest} />);
}

function CityPlaces({ map, city, zoom, offers, lit, onSelect }: Pick<Props, 'map' | 'lit' | 'onSelect'> & { city: City; zoom: number; offers?: Freight[] }) {
  const { places: sights } = usePostcards();
  usePlaced(map);
  const loads = loadsByPlace(offers ?? []);
  const sides = sidesOf(byLoads(city.places, loads), loads, zoom);
  const land = landOf(map);
  return city.places.map(({ id, name, kind, lon, lat }) => {
    const count = loads.get(id);
    const side = sides.get(id);
    const isCovered = zoom < apartFrom && sights.some((s) => Math.hypot((s.lon - lon) * 0.65, s.lat - lat) < 0.01);
    const isLit = lit !== null && (lit.fromPlace === id || lit.toPlace === id);
    const state = offers ? (count ? plural(count, 'offer') : 'no offers') : 'freight not visible';
    return (
      <Pin key={id} map={map} at={(land?.isSeen && land.spotAt(id)) || [lon, lat]} layer={count ? 3 : 2}>
        <button type="button" className={`place-pin is-${(!isCovered && side) || 'nameless'}${offers ? '' : ' is-unseen'}${isLit ? ' is-lit' : ''}`} aria-label={`${name} in ${city.name}, ${state}`} onClick={() => onSelect(city.id)}>
          <span className="place-sign"><Icon name={kind} /></span>
          <span className="name">{name}</span>
          {count && <b>{count}</b>}
        </button>
      </Pin>
    );
  });
}
