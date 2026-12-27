import { clock, plural } from '../game/format';
import { loadText, truckState } from '../game/text';
import type { Trip, Truck } from '../game/types';
import { cityName } from '../game/world';
import type { Note } from '../map/MapView';
import { TruckSign } from '../TruckSign';

export function Progress({ trip, now }: { trip: Trip; now: number }) {
  const done = Math.min(1, Math.max(0, (now - trip.departedAt) / (trip.arrivesAt - trip.departedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${done})` }} /></span>;
}

interface Props {
  trucks: Truck[];
  /** Offers by city. */
  offers: ReadonlyMap<string, number>;
  selected: number | null;
  now: number;
  /** Set while a load is dragged. */
  notes: ReadonlyMap<number, Note> | null;
  over: number | null;
  onSelect: (id: number) => void;
  onFindFreight: (city: string) => void;
}

export function Trucks({ trucks, offers, selected, now, notes, over, onSelect, onFindFreight }: Props) {
  return (
    <ul className="fleet">
      {trucks.map((t) => {
        const note = notes?.get(t.id);
        const place = t.cityId ?? t.trip!.to;
        const count = offers.get(place) ?? 0;
        return (
          <li key={t.id} data-truck={t.id} className={`${note ? (note.canTake ? 'can-take' : 'cannot-take') : ''}${over === t.id ? ' is-over' : ''}`}>
            <button type="button" className="truck" aria-pressed={t.id === selected} aria-label={`Truck ${t.number}, show on the map`} aria-describedby={`truck-${t.id}`} onClick={() => onSelect(t.id)}>
              <TruckSign number={t.number} />
              <span className="state" id={`truck-${t.id}`}>{truckState(t, now)}</span>
              <span className="when">{t.trip ? clock(t.trip.arrivesAt) : 'Ready'}</span>
              <span className="cargo">{t.trip ? loadText(t.trip.freight) : 'No load'}</span>
              {t.trip && <Progress trip={t.trip} now={now} />}
            </button>
            {note ? <p className="fit">{note.text}</p> : t.next ? (
              <p className="fit">Next: {loadText(t.next).toLowerCase()} to {cityName(t.next.to)}</p>
            ) : (
              <button type="button" className="quiet" onClick={() => onFindFreight(place)}>
                {count ? `${plural(count, 'offer')} in ${cityName(place)}` : `No offers in ${cityName(place)}`}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
