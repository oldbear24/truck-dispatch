import { type Axis, widthOf, xOf } from '../board/axis';
import { type Part, roomFor } from '../board/blocks';
import { clock, plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import type { Carrier, CarrierTrip, Line } from './api';
import { CarrierSign } from './CarrierSign';
import { doingOf } from './doing';
import { comesAt } from './phase';
import { isOpenQuestion, nameOf, stopName } from './words';

/** When a train, a plane or a boat is free again. The board has to reach at least until then. */
export const freeAt = ({ trip, busyUntil }: Carrier): number => Math.max(trip?.arrivesAt ?? 0, busyUntil ?? 0);

/** The stages of its trip in the colours of the board: on the way, where it stands still, and while its loads come off. */
export function stagesOf({ parts, departsAt, arrivesAt, loads }: Pick<CarrierTrip, 'parts' | 'departsAt' | 'arrivesAt' | 'loads'>): Part[] {
  const all: Part[] = [];
  const add = (look: Part['look'], startsAt: number, endsAt: number) => {
    if (endsAt <= startsAt) return;
    const last = all.at(-1);
    if (last?.look === look && last.endsAt >= startsAt) last.endsAt = endsAt;
    else all.push({ look, startsAt, endsAt });
  };
  const moves = loads.length ? 'drive' : 'empty';
  const end = Math.min(comesAt(parts), parts.at(-1)?.endsAt ?? departsAt);
  for (const p of parts) if (p.startsAt < end) add(p.stay || p.fromMeters === p.toMeters ? 'break' : moves, p.startsAt, p.endsAt);
  if (!parts.length) add(moves, departsAt, arrivesAt);
  else add('work', end, arrivesAt);
  return all;
}

/** The row of a train, a plane or a boat on the board. Its trips are planned on its own page. */
export function BoardRow({ line, carrier, axis, now }: { line: Line; carrier: Carrier; axis: Axis; now: number }) {
  const { trip } = carrier;
  const name = nameOf(line.kind, carrier);
  const { when, isBad, cargo, next, state } = doingOf(line, carrier, now);
  const from = trip ? Math.max(axis.start, trip.departsAt) : 0;
  const width = trip ? widthOf(axis, trip.arrivesAt - from) : 0;
  const room = roomFor(width);
  const isStuck = isOpenQuestion(trip?.emergency);
  const look = ['block', trip && now >= trip.departsAt ? 'is-running' : 'is-next', isStuck && 'is-stuck', trip && trip.departsAt < axis.start && 'is-cut'].filter(Boolean).join(' ');
  const captain = carrier.crew?.find((s) => s.member !== null);
  const text = trip && `${name}: ${state}, ${cargo}, there at ${clock(trip.arrivesAt)}`;
  return (
    <li className="row">
      <div className="row-head">
        <CarrierSign kind={line.kind} number={carrier.number} />
        <Link to={{ panel: 'trucks', carrier: carrier.id }} className="called">{name}</Link>
        <span className={isBad ? 'who is-bad' : 'who'}>{isBad ? when : captain ? 'Own crew' : 'Hired crew'}</span>
      </div>
      <div className="track" style={{ width: xOf(axis, axis.end) }}>
        {trip && trip.arrivesAt > from && (
          <ol>
            <li>
              <Link to={{ panel: 'trucks', carrier: carrier.id }} className={look} style={{ left: xOf(axis, from), width }} aria-label={text!} title={text!}>
                <span className="block-in">
                  {room !== 'none' && <span className="block-text"><b>{stopName(line, trip.endsAt ?? trip.to)}</b>{room === 'all' && <span>{isStuck ? <strong><Icon name="warning" />Needs you</strong> : trip.loads.length ? plural(trip.loads.length, 'load') : 'Empty'}</span>}</span>}
                  <span className="parts">
                    {stagesOf(trip).filter((p) => p.endsAt > from).map((p) => <i key={p.startsAt} className={`part is-${p.look}`} style={{ left: widthOf(axis, Math.max(0, p.startsAt - from)), width: widthOf(axis, p.endsAt - Math.max(from, p.startsAt)) }} />)}
                  </span>
                </span>
              </Link>
            </li>
          </ol>
        )}
        <p className="free" style={{ left: xOf(axis, Math.max(axis.start, now, freeAt(carrier))) }}>
          <span>{next ? <Link to={next.to} className="plan-day">{next.text}</Link> : trip ? `Free from ${clock(trip.arrivesAt)}` : state}</span>
        </p>
      </div>
    </li>
  );
}
