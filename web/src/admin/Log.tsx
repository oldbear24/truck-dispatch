import { useMemo, useState } from 'react';
import type { World } from '../api';
import { useCityName } from '../cities';
import { past } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Trouble } from '../panels/Trouble';
import { type LogEntry, getLog, getPrices, logPage, placesOf } from './api';
import { type Names, lineOf, merge } from './logText';
import { useAction } from './useAction';

/** Everything that admins did, the newest first. Nobody can change it, not even here. */
export function Log({ world }: { world: World }) {
  const cityName = useCityName();
  const { data, error, reload } = useLoaded(getLog);
  // Only for the units of the prices. The log can be read without them.
  const { data: prices } = useLoaded(getPrices, undefined, true);
  const [older, setOlder] = useState<LogEntry[]>([]);
  const [isAll, setIsAll] = useState(false);
  const { run, isBusy, error: failure } = useAction();
  const entries = useMemo(() => merge(data ?? [], older), [data, older]);
  const names = useMemo((): Names => {
    const places = new Map(world.cities.flatMap((c) => placesOf(world, c.id).map((p) => [p.id, p.name])));
    return { city: cityName, place: (id) => places.get(id) ?? id, units: Object.fromEntries((prices ?? []).map((p) => [p.name, p.unit])) };
  }, [world, cityName, prices]);
  const more = () => run(async () => {
    const page = await getLog(entries.at(-1)!.id);
    setOlder((old) => merge(old, page));
    setIsAll(page.length < logPage);
  });
  return (
    <div className="scroll">
      <h2>What admins did</h2>
      <p className="hint">Nobody can change or delete anything here.</p>
      {error && <Trouble what="The log" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading the log…</p>}
      {data && entries.length === 0 && <p className="hint">Nothing yet. Every action of an admin appears here.</p>}
      <ol className="rows log">{entries.map((e) => <Entry key={e.id} entry={e} names={names} />)}</ol>
      {failure && <p className="notice" role="alert">{failure.text}</p>}
      {entries.length >= logPage && !isAll && <button type="button" className="plain" aria-disabled={isBusy} onClick={more}>{isBusy ? 'One moment…' : 'Show older ones'}</button>}
    </div>
  );
}

function Entry({ entry, names }: { entry: LogEntry; names: Names }) {
  const [isOpen, setIsOpen] = useState(false);
  const { what, more, spoilers } = lineOf(entry, names);
  return (
    <li>
      <time dateTime={new Date(entry.at).toISOString()}>{past(entry.at)}</time>
      <div>
        <p>{what}</p>
        {more.map((m) => <p key={m} className="hint">{m}</p>)}
        {entry.reason && <p className="hint">Reason: {entry.reason}</p>}
        {spoilers.length > 0 && (isOpen ? spoilers.map((s) => <p key={s} className="hint">{s}</p>)
          : <button type="button" className="quiet hidden-part" onClick={() => setIsOpen(true)}><Icon name="warning" />Show the rest. It tells you something that other players don't know.</button>)}
      </div>
    </li>
  );
}
