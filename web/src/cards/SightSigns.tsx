import type { Map as MapLibre } from 'maplibre-gl';
import type { SpecialPlace } from '../api';
import { seasonName, type Season } from '../almanac/calendar';
import { useCityName } from '../cities';
import { clock, duration } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { useView } from '../map/near';
import { Pin } from '../map/Pin';
import { PinCard } from '../map/PinCard';
import './cards.css';
import { usePostcards } from './postcards';

/** From here on, there is room for the names. */
const nameFrom = 8;
/** Further out, some of them stand close together, so they are smaller. */
const largeFrom = 6.5;

interface Props { map: MapLibre; selected: SpecialPlace | undefined; now: number; onSelect: (id: string) => void; onClose: () => void }

/** The special places for vans, like small pictures on the map. */
export function SightSigns({ map, selected, now, onSelect, onClose }: Props) {
  const { zoom } = useView(map);
  const { places, data } = usePostcards();
  return (
    <>
      {places.map((p) => {
        const [isVisited, isOpen, isClosed] = [data?.cards, data?.open, data?.closed].map((list) => list?.some((one: { place: string }) => one.place === p.id) === true);
        const text = [`${p.name}, a special place for vans`, isVisited && 'visited', isOpen && 'there is a load', isClosed && 'closed in winter'].filter(Boolean).join(', ');
        return (
          <Pin key={p.id} map={map} at={[p.lon, p.lat]} layer={p === selected || zoom >= nameFrom ? 4 : 1}>
            <button type="button" className={`sight-pin${zoom < largeFrom ? ' is-small' : ''}${isVisited ? ' is-visited' : ''}${isClosed ? ' is-closed' : ''}`} data-choice={`place-${p.id}`} aria-label={text} title={text} aria-pressed={p === selected} onClick={() => onSelect(p.id)}>
              <span><Icon name="special" />{isOpen && <i />}</span>
              {zoom >= nameFrom && <b>{p.name}</b>}
            </button>
          </Pin>
        );
      })}
      {selected && <PinCard map={map} id={places.indexOf(selected)} lon={selected.lon} lat={selected.lat} title={selected.name} onClose={onClose}><About place={selected} now={now} /></PinCard>}
    </>
  );
}

export function About({ place: p, now }: { place: SpecialPlace; now: number }) {
  const { data, dateOf } = usePostcards();
  const city = useCityName()(p.city);
  const card = data?.cards.find((c) => c.place === p.id);
  const open = data?.open.find((o) => o.place === p.id && o.until > now);
  const closed = data?.closed.find((c) => c.place === p.id && c.until > now);
  const closedIn = p.closedIn.map((s) => seasonName[s as Season].toLowerCase()).join(' and ');
  return (
    <>
      <p>A special place near {city}, only for vans</p>
      <dl className="load">
        {open && <><dt>The load</dt><dd>{p.load}</dd><dt>Offered until</dt><dd>{clock(open.until)}, for {duration(open.until - now)}</dd></>}
        {closed && <><dt>Closed in {closedIn}</dt><dd>Opens in {duration(closed.until - now)}</dd></>}
        {card && <><dt>First visit</dt><dd>{dateOf(card.at)}</dd></>}
      </dl>
      {data && !open && !closed && <p className="hint">There is no load for it that you can see now. One comes now and then, among the van loads in {city}.{closedIn && ` It is closed in ${closedIn}.`}</p>}
      {open && <Link to={{ panel: 'freight', from: p.city, vehicle: 'van' }} className="plain">Van loads in {city}</Link>}
      {card && <Link to={{ panel: 'notebook', isCards: true, card: p.id }} className={open ? 'quiet' : 'plain'}>Look at the postcard</Link>}
    </>
  );
}
