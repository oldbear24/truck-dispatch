import { type BookEntry, getBook, type Truck } from '../api';
import { useCityName } from '../cities';
import { careParts } from '../garage/catalogue/maintenance';
import { exactMoney, money, past } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import './care.css';
import { kmText, perKmText } from './words';

const by: Record<BookEntry['by'], string> = { you: 'You wanted it', rule: 'By your rule', change: 'When everything was done for you again' };

/** Every repair of a vehicle, the latest first. */
export function Book({ truck }: { truck: Truck }) {
  const cityName = useCityName();
  const { data, error, reload } = useLoaded(() => getBook(truck.id), `${truck.id} ${truck.trip?.id}`);
  return (
    <div className="scroll care">
      <Link to={{ panel: 'trucks', truck: truck.id, isCare: true }} className="quiet diary-back"><Icon name="back" />Care for {truck.name}</Link>
      <h2>The service book of {truck.name}</h2>
      {error && <Trouble what="The service book" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Looking for the service book…</p>}
      {data?.entries.length === 0 && <p>No stamp yet. {truck.own?.care?.way === 'all' ? 'Everything is done for you with each trip, so there is nothing to write down.' : 'The first repair is the first page.'}</p>}
      {data && data.entries.length > 0 && (
        <>
          <dl className="book-sum">
            <div><dt>All repairs</dt><dd>{money(data.total)}</dd></div>
            <div><dt>Each 100 km</dt><dd>{exactMoney(data.per100Km)}</dd></div>
          </dl>
          {data.isOld && <p className="notice">Its repairs cost {perKmText(data.per100Km)} by now. A new vehicle would need less.</p>}
          <p className="hint">{data.isComplete ? 'The book is complete. That is worth a little more at a sale.' : 'Some parts were driven for too long, and a buyer sees that.'}</p>
          <ol>
            {data.entries.map((e) => (
              <li key={e.id} className="book-page">
                <b>{e.items.map((i) => `${careParts[i.part]}${i.quality === 'cheap' ? ' (cheap)' : ''}`).join(', ')}</b><b>{money(e.price)}</b>
                <small>{e.shop === 'own' ? 'Your workshop' : 'Workshop'} in {cityName(e.city)}, at {kmText(e.meters / 1000)}. {by[e.by]}.</small><small>{past(e.at)}</small>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
