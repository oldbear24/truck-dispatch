import { useCityName } from '../cities';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Trouble } from '../panels/Trouble';
import { type Best, type RecordId, type RecordLine, about, getRecords, whenText } from './records';
import './records.css';

/** The best of the own company next to the best of all. The trigger changes when a trip may have ended. */
export function RecordBook({ trigger }: { trigger: unknown }) {
  const { data, error, reload } = useLoaded(getRecords, trigger);
  return (
    <div className="scroll records">
      <h2>Record book</h2>
      {error && <Trouble what="The record book" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Opening the record book…</p>}
      {data?.map((r) => <Line key={r.id} record={r} />)}
    </div>
  );
}

function Line({ record: { id, own, world } }: { record: RecordLine }) {
  const { title, how } = about[id];
  const isHolder = world?.isOwn === true;
  return (
    <section className={isHolder ? 'record is-held' : 'record'} aria-labelledby={`record-${id}`}>
      <h3 id={`record-${id}`}>{title}</h3>
      <p className="hint">{how}</p>
      <dl>
        <dt>You</dt>
        <dd>{own ? <Entry id={id} best={own} /> : <span className="none">Nothing yet</span>}</dd>
        <dt>All companies</dt>
        <dd>{isHolder ? <b className="held"><Icon name="star" /> You hold this record</b> : world ? <Entry id={id} best={world} hasName /> : <span className="none">Nobody yet</span>}</dd>
      </dl>
    </section>
  );
}

function Entry({ id, best, hasName = false }: { id: RecordId; best: Best; hasName?: boolean }) {
  const cityName = useCityName();
  return (
    <>
      <b>{about[id].value(best.value)}</b>
      <small>{hasName && <span className="by">{best.company}</span>}{best.from !== null && best.to !== null && <span>{best.from === best.to ? `In and around ${cityName(best.to)}` : `${cityName(best.from)} to ${cityName(best.to)}`}</span>}<span>{whenText(id, best.day)}</span></small>
    </>
  );
}
