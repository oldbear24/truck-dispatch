import { type CSSProperties, useRef } from 'react';
import type { Truck } from '../api';
import { useNames } from '../cities';
import { axisFor, hour, marksOf, widthOf, xOf } from '../board/axis';
import { type Part, partsOf, roomFor } from '../board/blocks';
import { stepsOf } from '../fleet';
import { clock, duration } from '../format';
import { useSize } from '../hooks/useSize';
import { Icon } from '../Icon';
import { tripEnds } from '../names';
import { planGoal } from './words';
import type { Item } from './useDraft';

/** One piece of the line: a trip, or time in which the truck stands still by plan. */
interface Piece { id: string; look: 'now' | 'booked' | 'draft' | 'rest'; /** The number of its step, or null for the trip on the road. */ n: number | null; name: string; startsAt: number; endsAt: number; parts: Part[]; lateBy: number }

/** Everything that the truck has to do, one after the other. */
export function piecesOf(truck: Truck, items: readonly Item[], names: ReturnType<typeof useNames>, now: number): Piece[] {
  const pieces: Piece[] = [];
  const { trip } = truck;
  let free = now;
  if (trip) {
    pieces.push({ id: 'now', look: 'now', n: null, name: tripEnds(names, trip).to.name, startsAt: trip.departedAt, endsAt: trip.arrivesAt, parts: partsOf(trip.segments, trip.legs, trip.departedAt, trip.arrivesAt), lateBy: trip.dueAt === null ? 0 : Math.max(0, trip.arrivesAt - trip.dueAt) });
    free = trip.arrivesAt;
  }
  const rest = (id: string, n: number | null, until: number) => { if (until > free) pieces.push({ id, look: 'rest', n, name: 'Rest', startsAt: free, endsAt: until, parts: [], lateBy: 0 }); };
  const booked = stepsOf(truck);
  booked.forEach((s, i) => {
    if (s.restsUntil) rest(`rest-${i}`, null, Math.min(s.restsUntil, s.departsAt));
    pieces.push({ id: `booked-${i}`, look: 'booked', n: i + 1, name: tripEnds(names, s).to.name, startsAt: s.departsAt, endsAt: s.arrivesAt, parts: partsOf(s.segments, s.legs, s.departsAt, s.arrivesAt), lateBy: s.kind === 'load' ? Math.max(0, s.arrivesAt - s.dueAt) : 0 });
    free = s.arrivesAt;
  });
  items.forEach(({ key, step, view }, i) => {
    const n = booked.length + i + 1;
    if (step.kind === 'rest') return rest(String(key), n, step.until);
    const plan = view?.plan;
    if (!plan) return;
    pieces.push({ id: String(key), look: 'draft', n, name: planGoal(names, plan).name, startsAt: plan.departsAt, endsAt: plan.arrivesAt, parts: partsOf(plan.segments, plan.legs, plan.departsAt, plan.arrivesAt), lateBy: Math.max(0, -(view.time?.spareMs ?? 0)) });
    free = plan.arrivesAt;
  });
  return pieces;
}

/** How wide an hour is, so that all trips fit into the picture. A rest may run out of it, or it would push everything else together. */
export function fitTo(pieces: readonly Pick<Piece, 'look' | 'endsAt'>[], start: number, width: number): number {
  const ends = pieces.filter((p) => p.look !== 'rest').map((p) => p.endsAt);
  const hours = (Math.max(start + 4 * hour, ...ends) - start) / hour + 0.75;
  return Math.max(28, Math.min(260, (width - 2) / hours));
}

/** So many times as wide as what fits. */
export const closer = [0.6, 1, 1.6, 2.6, 4.2] as const;

/** The line of the day. It is a picture of the list below it, so a screen reader reads only the list. */
export function PlanLine({ truck, items, now, zoom }: { truck: Truck; items: readonly Item[]; now: number; /** A place in `closer`. */ zoom: number }) {
  const names = useNames();
  const box = useRef<HTMLDivElement>(null);
  const width = useSize(box)?.width;
  const pieces = piecesOf(truck, items, names, now);
  const { start, end } = axisFor(pieces.map((p) => p.endsAt), now, 1);
  const axis = { start, end, perHour: fitTo(pieces, start, width ?? 900) * closer[zoom]! };
  return (
    <div className="timeline plan-line" ref={box} style={{ '--head': '0px', '--seen': width ? `${width}px` : undefined } as CSSProperties} aria-hidden="true">
      <div className="timeline-all">
        <div className="hours"><div className="track" style={{ width: xOf(axis, axis.end) }}>
          {marksOf(axis).filter((m) => Math.abs(widthOf(axis, m.at - now) + 20) > 40).map((m) => <span key={m.at} className={m.isDay ? 'is-day' : undefined} style={{ left: xOf(axis, m.at) }}>{m.text}</span>)}
          <b style={{ left: xOf(axis, now) }}>Now</b>
        </div></div>
        <div className="hour-lines">
          {marksOf(axis).map((m) => <i key={m.at} className={m.isDay ? 'is-day' : undefined} style={{ left: xOf(axis, m.at) }} />)}
          <i className="is-now" style={{ left: xOf(axis, now) }} />
        </div>
        <div className="row"><div className="track" style={{ width: xOf(axis, axis.end) }}>{pieces.map((p) => {
          const from = Math.max(axis.start, p.startsAt);
          if (p.endsAt <= from) return null;
          const wide = widthOf(axis, p.endsAt - from);
          const room = roomFor(wide);
          const look = ['block', p.look === 'now' ? 'is-running' : p.look === 'rest' ? 'is-rest' : p.look === 'draft' ? 'is-draft' : 'is-next', p.lateBy > 0 && 'is-late', p.startsAt < axis.start && 'is-cut', wide < 28 && 'is-thin'].filter(Boolean).join(' ');
          return (
            <div key={p.id} className={look} style={{ left: xOf(axis, from), width: wide }}>
              {/* The number connects the line with the list, so a narrow one has it, too. */}
              {p.n !== null && <em>{p.n}</em>}
              <span className="block-in">
                {room !== 'none' && <span className="block-text"><b>{p.name}</b>{room === 'all' && <span>{p.lateBy > 0 ? <strong><Icon name="warning" />{duration(p.lateBy)} late</strong> : clock(p.endsAt)}</span>}</span>}
                {room !== 'all' && p.lateBy > 0 && <Icon name="warning" />}
                {p.parts.length > 0 && <span className="parts">{p.parts.filter((q) => q.endsAt > from).map((q) => <i key={q.startsAt} className={`part is-${q.look}`} style={{ left: widthOf(axis, Math.max(0, q.startsAt - from)), width: widthOf(axis, q.endsAt - Math.max(from, q.startsAt)) }} />)}</span>}
              </span>
            </div>
          );
        })}</div></div>
      </div>
    </div>
  );
}
