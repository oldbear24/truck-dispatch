import { type BookEntry, getBook, type Truck } from '../api';
import { useCityName } from '../cities';
import { careParts } from '../garage/catalogue/maintenance';
import { exactMoney, past } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { amount } from '../shop/Bill';
import './care.css';
import { kmText } from './words';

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
          {data.total > 0 && <dl className="book-sum">
            <div><dt>All repairs</dt><dd>{amount(data.total)}</dd></div>
            {data.per100Km !== null && <div><dt>Each 100 km</dt><dd>{exactMoney(data.per100Km)}</dd></div>}
          </dl>}
          {truck.own?.care?.way !== 'all' && !truck.own?.isInherited && <p className="hint">{data.isComplete ? data.kmToBonus ? `The book is complete so far. After ${kmText(data.kmToBonus)} more, that is worth a little more at a sale.` : 'The book is complete. That is worth a little more at a sale.' : 'Some parts were driven for too long, and a buyer sees that.'}</p>}
          {data.isOld && <p className="hint">{truck.name} had another life before you. Nobody has written down what was done then.</p>}
          <ol>
            {data.entries.map((e) => (
              <li key={e.id} className="book-page">
                {e.shop === null || e.city === null ? (
                  <><b>The book begins</b><b /><small>All parts at 80%, at {kmText(e.meters / 1000)}. You look after it since then.</small></>
                ) : (
                  <>
                    <b>{e.by === 'change' ? 'Everything back to 80%' : e.items.map((i) => `${careParts[i.part]}${i.quality === 'cheap' ? ' (cheap)' : ''}`).join(', ')}</b><b>{amount(e.price)}</b>
                    <small>{e.shop === 'own' ? 'Your workshop' : 'Workshop'} in {cityName(e.city)}, at {kmText(e.meters / 1000)}. {by[e.by]}.</small>
                  </>
                )}
                <small>{past(e.at)}</small>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
