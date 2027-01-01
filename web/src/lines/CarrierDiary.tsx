import '../care/care.css';
import '../diary/diary.css';
import { useNames } from '../cities';
import { said } from '../diary/words';
import { kilometres, money, past, plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { type Carrier, getLineCare, getLineLife, type Line, type LineCare } from './api';
import { CarrierNumbers, Memories, LatestTrips } from './CarrierLife';
import { CarrierShow } from './CarrierShow';
import { workName } from './careWords';
import { type Colours, firstLook } from './look';
import { Sign } from './SignPart';
import { kindOf, nameOf, stopName } from './words';

const small = (line: Line, carrier: Carrier) => (carrier.name ? ` ${kindOf[line.kind].name} ${carrier.number}` : '');

/** Everything that a train, a plane or a boat has seen, as each truck has it. */
export function CarrierDiary({ line, carrier, company }: { line: Line; carrier: Carrier; company: Colours }) {
  const names = useNames();
  const name = nameOf(line.kind, carrier);
  const { data, error, reload } = useLoaded(() => getLineLife(carrier.id), `${carrier.id} ${carrier.trip?.id} ${carrier.last?.at} ${line.orders.filter((o) => o.state === 'done').length}`);
  return (
    <div className="carrier-page diary">
      <Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id }} className="quiet with-icon"><Icon name="back" />{name}</Link>
      <header className="carrier-title">
        <h2>The diary of {name}<small>{small(line, carrier)}</small></h2>
        {carrier.sign && <Sign text={carrier.sign} />}
      </header>
      {error && <Trouble what="The diary" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Looking for the diary…</p>}
      {data && (
        <>
          <p>With you since {said(data.since)}.{data.before && ` Before you, it had ${kilometres(data.before.meters)} in ${plural(data.before.years, 'year')}. Together, that is ${kilometres(data.before.meters + data.meters)}.`}</p>
          <div className="carrier-top">
            <CarrierShow look={firstLook(line, carrier, company, { cityName: names.city, isToday: true })} />
            <CarrierNumbers line={line} life={data} />
          </div>
          <div className="carrier-facts">
            <Memories line={line} life={data} />
            <LatestTrips line={line} trips={data.latest} />
          </div>
        </>
      )}
    </div>
  );
}

const by: Record<LineCare['book'][number]['by'], string> = { you: 'You decided it', rule: 'By your rule', emergency: 'After an emergency', before: 'Before you' };

/** Each repair, check and washing, the newest first. */
export function CarrierBook({ line, carrier }: { line: Line; carrier: Carrier }) {
  const name = nameOf(line.kind, carrier);
  const { data, error, reload } = useLoaded(() => getLineCare(carrier.id), `${carrier.id} ${carrier.trip?.id} ${JSON.stringify(carrier.parts)}`);
  // How each part was when it was bought is not a repair.
  const pages = data?.book.filter((e) => e.by !== 'before') ?? [];
  return (
    <div className="carrier-page care">
      <Link to={{ panel: 'trucks', line: line.id, carrier: carrier.id, isCare: true }} className="quiet with-icon"><Icon name="back" />Care for {name}</Link>
      <h2>The service book of {name}</h2>
      {error && <Trouble what="The service book" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Looking for the service book…</p>}
      {data && pages.length === 0 && <p>No stamp yet. The first repair is the first page.</p>}
      {data && pages.length < data.book.length && <p className="hint">{name} had another life before you. Nobody has written down what was done then.</p>}
      <ol>
        {pages.map((e) => (
          <li key={`${e.at}-${e.what}`} className="book-page">
            <b>{workName(line.kind, e.what, carrier.model)}{e.quality === 'cheap' && ' (cheap)'}</b><b>{money(e.price)}</b>
            <small>{[e.stop && stopName(line, e.stop), e.was !== null && `the old one had ${Math.round(e.was)}%`, by[e.by]].filter(Boolean).join(', ')}.</small>
            <small>{past(e.at)}</small>
          </li>
        ))}
      </ol>
    </div>
  );
}
