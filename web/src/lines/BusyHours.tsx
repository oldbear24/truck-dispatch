import { useEffect, useRef, useState } from 'react';
import { clock } from '../format';
import { useNames } from '../cities';
import type { Line } from './api';
import { type BusyHour, busyText, hoursAt, isIn } from './busy';
import { getTraffic } from './traffic';
import './busy.css';

/** Others come and go all the time, so now and then it is asked again. In real milliseconds. */
const everyMs = 5 * 60_000;

/** How much of a line is taken in the next 24 hours of the game. Null until it is known, and with an older server. */
function useBusy(line: Line['id'], isThere: boolean, now: number): readonly BusyHour[] | null {
  const [busy, setBusy] = useState<readonly BusyHour[] | null>(null);
  const time = useRef(now);
  useEffect(() => { time.current = now; });
  useEffect(() => {
    if (!isThere) return;
    let isOver = false;
    const ask = () => void getTraffic(line, time.current, time.current + 1).then((t) => { if (!isOver) setBusy(t.busy); }, () => {});
    ask();
    const timer = setInterval(ask, everyMs);
    return () => { isOver = true; clearInterval(timer); };
  }, [line, isThere]);
  return busy;
}

/** In a plan: when much is going on at both stops, so that one can choose a quiet hour. */
export function BusyHours({ line, from, to, leavesAt, comesAt, hasTraffic, now }: { line: Line; from: string; to: string; leavesAt: number | undefined; comesAt: number | undefined; hasTraffic: boolean; now: number }) {
  const busy = useBusy(line.id, hasTraffic, now);
  const names = useNames();
  if (!busy) return null;
  const rows = [{ id: from, at: leavesAt, what: 'It leaves here' }, { id: to, at: comesAt, what: 'It comes here' }].flatMap((r) => {
    const stop = [...line.stops, ...(line.alternate ? [line.alternate] : [])].find((s) => s.id === r.id);
    const hours = hoursAt(busy, r.id);
    return stop && hours.length ? [{ ...r, name: names.city(stop.city), hours }] : [];
  });
  if (!rows.length) return null;
  return (
    <section className="busy-hours" aria-label="How busy it is">
      <h3>How busy it is</h3>
      <div>
        {rows.map(({ id, name, hours, at, what }) => (
          <figure key={id}>
            <figcaption><b>{name}</b> {busyText(hours)}</figcaption>
            <ol>
              {hours.map((h, i) => {
                const isIts = at !== undefined && isIn(hours, i, at);
                const text = `From ${clock(h.startsAt)}: ${Math.round(h.share * 100)}% is taken${isIts ? `. ${what}` : ''}`;
                return <li key={h.startsAt} className={isIts ? 'is-its' : undefined} title={text}><i style={{ height: `${Math.max(3, h.share * 100)}%` }} /><span className="sr-only">{text}</span></li>;
              })}
            </ol>
            <p aria-hidden="true">{[0, 8, 16].map((i) => hours[i] && <span key={i}>{clock(hours[i].startsAt)}</span>)}</p>
          </figure>
        ))}
      </div>
    </section>
  );
}
