import { type CSSProperties, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import type { Address } from '../address';
import type { Dispatcher, Draft, Freight, Truck } from '../api';
import { useNames } from '../cities';
import { canFetchFor, canTake, emptyFrom, endOf, fitOf, trailerAfter } from '../fleet';
import { ferries } from '../ferry/ferries';
import { clock, duration, plural } from '../format';
import { useSize } from '../hooks/useSize';
import { Icon } from '../Icon';
import { type Lines } from '../lines/api';
import { BoardRow, freeAt } from '../lines/BoardRow';
import { Link } from '../Link';
import { tripEnds } from '../names';
import { isWithoutDriver } from '../people/crew';
import { fitText, troubleOf } from '../text';
import { PullsMark } from '../trailers/Tags';
import { hasSpecial, useTrailers } from '../trailers/trailers';
import { TruckSign, VehicleName } from '../TruckSign';
import { type Axis, axisFor, marksOf, timeAt, widthOf, xOf } from './axis';
import { type Block, blocksOf, restsOf, roomFor } from './blocks';
import { breakdownName, troubleName } from '../road/causes';
import { blockText, freeText, planState } from './words';

interface Props {
  fleet: Truck[];
  /** Own trains, planes and boats. They stand below the trucks, and take no loads from the market. */
  lines?: Lines | null;
  /** What the player thinks about for each vehicle. */
  drafts: ReadonlyMap<number, Draft>;
  now: number;
  /** The width of an hour in pixels. */
  perHour: number;
  address: Address;
  /** Null while nobody has the job, and until the server has told it. */
  person: Dispatcher['person'];
  /** The load that looks for a vehicle. */
  picked: Freight | null;
  /** The vehicle under the load that is dragged. */
  over: number | null;
  onPick: (truck: Truck) => void;
  /** The box that scrolls sideways. */
  ref: Ref<HTMLDivElement>;
}

/** Around the word "Now" there is no room for an hour, in pixels. */
const nowWidth = 40;

/** One row for each vehicle, with everything that is planned, on one time axis. */
export function Timeline({ fleet, lines = null, drafts, now, perHour, address, person, picked, over, onPick, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => box.current!);
  const width = useSize(box)?.width;
  const own = lines?.lines.flatMap((line) => line.carriers.map((carrier) => ({ line, carrier }))) ?? [];
  const axis = axisFor([...fleet.map((t) => Math.max(endOf(t).at, drafts.get(t.id)?.sum.endsAt ?? 0)), ...own.map((c) => freeAt(c.carrier))], now, perHour);
  useSteady(box, axis);
  const marks = useMemo(() => marksOf(axis), [axis.start, axis.end, axis.perHour]);

  // Whoever comes from a vehicle wants to see its row.
  const { truck: chosen, offer } = address;
  useEffect(() => {
    if (chosen !== undefined && offer === undefined) box.current?.querySelector(`[data-truck="${chosen}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [chosen, offer]);

  return (
    <div className={picked ? 'timeline is-picking' : 'timeline'} ref={box} style={{ '--seen': width ? `${width}px` : undefined } as CSSProperties}>
      <div className="timeline-all">
        <div className="hours" aria-hidden="true">
          <span className="row-head" />
          <div className="track" style={{ width: xOf(axis, axis.end) }}>
            {marks.filter((m) => Math.abs(widthOf(axis, m.at - now) + 20) > nowWidth).map((m) => <span key={m.at} className={m.isDay ? 'is-day' : undefined} style={{ left: xOf(axis, m.at) }}>{m.text}</span>)}
            <b style={{ left: xOf(axis, now) }}>Now</b>
          </div>
        </div>
        <div className="hour-lines" aria-hidden="true">
          {marks.map((m) => <i key={m.at} className={m.isDay ? 'is-day' : undefined} style={{ left: xOf(axis, m.at) }} />)}
          <i className="is-now" style={{ left: xOf(axis, now) }} />
        </div>
        <ul aria-label="Your vehicles and their plans">
          {fleet.map((t) => (
            <Row key={t.id} truck={t} draft={drafts.get(t.id)} now={now} axis={axis} person={person} picked={picked} isOver={over === t.id} isChosen={offer === undefined && chosen === t.id} block={chosen === t.id ? address.block : undefined} onPick={onPick} />
          ))}
          {!picked && own.map(({ line, carrier }) => <BoardRow key={`c${carrier.id}`} line={line} carrier={carrier} axis={axis} now={now} />)}
        </ul>
      </div>
    </div>
  );
}

/** Keeps the same moment at the left edge when the axis starts later or gets another scale. */
function useSteady(box: { current: HTMLDivElement | null }, axis: Axis) {
  const last = useRef(axis);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = axis;
    const el = box.current;
    if (!el || (before.start === axis.start && before.perHour === axis.perHour) || el.scrollLeft === 0) return;
    el.scrollLeft = Math.max(0, xOf(axis, timeAt(before, el.scrollLeft)));
  }, [axis.start, axis.perHour]);
}

interface RowProps extends Pick<Props, 'now' | 'person' | 'picked' | 'onPick'> {
  truck: Truck;
  draft: Draft | undefined;
  axis: Axis;
  isOver: boolean;
  isChosen: boolean;
  /** The trip whose details are open. */
  block: Address['block'];
}

function Row({ truck, draft, now, axis, person, picked, isOver, isChosen, block, onPick }: RowProps) {
  const names = useNames();
  const free = freeText(truck, names, now);
  const drafted = (draft?.steps ?? []).flatMap((s, n) => (s.plan ? [{ n, plan: s.plan, isLate: (s.time?.spareMs ?? 0) < 0 }] : []));
  const plan = planState(truck, person, now);
  const trailers = useTrailers();
  const after = trailerAfter(truck);
  // With normal trailers only, all rows would say the same.
  const pulls = truck.trailer !== undefined && truck.type === 'truck' && (hasSpecial(trailers) || truck.trailer !== 'curtain');
  const fit = picked && fitOf(truck, { freight: picked }, trailers);
  const isFit = fit !== null && (canTake(fit) || canFetchFor(fit));
  const isEmptyFirst = fit !== null && (emptyFrom(fit) !== null || canFetchFor(fit));
  const fits = fit && picked && fitText(fit, truck, { freight: picked }, names);
  const look = ['row', isChosen && 'is-chosen', fit && (isFit ? 'is-fit' : 'is-unfit'), isOver && 'is-over'].filter(Boolean).join(' ');
  return (
    // The whole row takes the load. For the keyboard there is a button in it, and its click comes here, too.
    <li className={look} data-truck={truck.id} onClick={isFit ? () => onPick(truck) : undefined}>
      <div className="row-head">
        <TruckSign number={truck.number} type={truck.type} />
        {!fit ? <Link to={{ panel: 'trucks', truck: truck.id }} className="called"><VehicleName vehicle={truck} /></Link>
          : isFit ? <button type="button" className="called take" aria-label={`Give the load to ${truck.name}. ${fits}.`}>{truck.name}</button>
            : <span className="called"><VehicleName vehicle={truck} /></span>}
        <span className={isWithoutDriver(truck) ? 'who is-bad' : 'who'}>{truck.driver?.name ?? 'No driver'}</span>
        {pulls && <PullsMark kind={truck.trailer!} then={after === truck.trailer ? undefined : after} />}
        {plan && <span className={plan.isBad ? 'plan-state is-bad' : 'plan-state'} title={plan.text}><Icon name="dispatcher" /><span aria-hidden="true">{plan.short}</span><span className="sr-only">Dispatcher: {plan.text}</span></span>}
      </div>
      <div className="track" style={{ width: xOf(axis, axis.end) }} inert={fit !== null}>
        {restsOf(truck, now).map((r) => <span key={r.startsAt} className="rest-gap" title={`Rests until ${clock(r.endsAt)}`} style={{ left: xOf(axis, Math.max(axis.start, r.startsAt)), width: widthOf(axis, r.endsAt - Math.max(axis.start, r.startsAt)) }} />)}
        <ol>
          {blocksOf(truck).map((b) => <BlockLink key={b.id} truck={truck} block={b} axis={axis} now={now} isOpen={b.id === block} />)}
        </ol>
        {drafted.map(({ n, plan: p, isLate }) => <span key={n} className={isLate ? 'block is-draft is-late' : 'block is-draft'} style={{ left: xOf(axis, p.departsAt), width: widthOf(axis, p.arrivesAt - p.departsAt) }} title={`Only a draft: to ${tripEnds(names, p).to.name}, ${clock(p.departsAt)} to ${clock(p.arrivesAt)}`} />)}
        <p className={free.isBad ? 'free is-bad' : 'free'} style={{ left: xOf(axis, Math.max(axis.start, free.at, draft?.sum.endsAt && drafted.length ? draft.sum.endsAt : 0)) }}>
          <span>{drafted.length === 0 && free.text}{truck.steps && <Link to={{ panel: 'board', truck: truck.id, isPlan: true }} className="plan-day" data-choice={`plan-${truck.id}`} aria-label={`Plan the day of ${truck.name}${draft?.steps.length ? `, a draft with ${plural(draft.steps.length, 'step')}` : ''}`}><Icon name="plan" />{draft?.steps.length ? `Draft: ${plural(draft.steps.length, 'step')}` : 'Plan the day'}</Link>}</span>
        </p>
      </div>
      {fit && <p className="fit"><span>{isFit ? <Icon name={isEmptyFirst ? 'out' : 'done'} /> : <Icon name="close" />}{fits}</span></p>}
    </li>
  );
}

function BlockLink({ truck, block, axis, now, isOpen }: { truck: Truck; block: Block; axis: Axis; now: number; isOpen: boolean }) {
  const names = useNames();
  const { id, load, startsAt, endsAt, parts, lateBy, byDispatcher, delays, refuel } = block;
  const trouble = id === 'now' ? troubleOf(truck, now) : null;
  // What was driven before the board begins is out of sight.
  const from = Math.max(axis.start, startsAt);
  if (endsAt <= from) return null;
  const width = widthOf(axis, endsAt - from);
  const room = roomFor(width);
  const look = ['block', id === 'now' ? 'is-running' : 'is-next', lateBy > 0 && 'is-late', trouble && 'is-stuck', startsAt < axis.start && 'is-cut'].filter(Boolean).join(' ');
  return (
    <li>
      <Link to={{ panel: 'board', truck: truck.id, block: id }} className={look} style={{ left: xOf(axis, from), width }} data-choice={`block-${truck.id}-${id}`} aria-label={blockText(block, names)} title={blockText(block, names)} aria-current={isOpen || undefined}>
        <span className="block-in">
          {room !== 'none' && (
            <span className="block-text">
              <b>{tripEnds(names, load).to.name}</b>
              {room === 'all' && <span>{trouble ? <strong><Icon name="warning" />{trouble.kind === 'repair' ? breakdownName(trouble.cause) : troubleName(trouble.cause)}</strong> : lateBy > 0 ? <strong><Icon name="warning" />{duration(lateBy)} late</strong> : clock(endsAt)}</span>}
            </span>
          )}
          {room !== 'all' && (lateBy > 0 || trouble) && <Icon name="warning" />}
          {!trouble && delays.length > 0 && room !== 'none' && <Icon name="hold" />}
          {refuel && room === 'all' && <Icon name="fuel" />}
          {byDispatcher && room !== 'none' && <Icon name="dispatcher" />}
          <span className="parts">
            {parts.filter((p) => p.endsAt > from).map((p) => (
              <i key={p.startsAt} className={`part is-${p.look}`} style={{ left: widthOf(axis, Math.max(0, p.startsAt - from)), width: widthOf(axis, p.endsAt - Math.max(from, p.startsAt)) }} />
            ))}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** What the strips in the blocks mean. */
export const Legend = () => (
  <ul className="legend" aria-label="What the colours mean">
    <li><i className="part is-drive" />With a load</li>
    <li><i className="part is-empty" />Empty</li>
    <li><i className="part is-work" />Loading, filling up, service</li>
    <li><i className="part is-break" />Break</li>
    <li><i className="part is-rest" />Daily rest</li>
    {ferries().length > 0 && <li><i className="part is-sea" />At sea</li>}
    <li><i className="part is-trouble" />Trouble</li>
  </ul>
);
