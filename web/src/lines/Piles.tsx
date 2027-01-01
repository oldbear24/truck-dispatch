import { useCityOfPlace, useNames } from '../cities';
import { clock, money, weight } from '../format';
import { cargoName } from '../freight';
import { Icon } from '../Icon';
import { shortPlaceName } from '../places';
import type { Line, LineOrder, LineStop } from './api';
import { paintOf } from './carrier';
import './load.css';
import { type Choice, countOf, loadsBy, type Pile } from './store';
import { type Free, type InTime, nextHasRoom, restText } from './twoTrips';
import { kindOf } from './words';

interface Props {
  stop: LineStop;
  piles: readonly Pile[];
  /** What is not there by then stays behind. */
  closesAt: number;
  choice: Choice;
  /** So many more loads have a place. */
  free: number;
  /** The orders that would be late. */
  late: readonly number[];
  kind: Line['kind'];
  /** Whether one more load of this order has room, by its weight, too. */
  hasRoom: (order: LineOrder) => boolean;
  /** What the next trip takes, if that is known. */
  next?: Free;
  /** Whether what stays here is in time with the next trip. */
  isRestInTime: (order: LineOrder) => InTime;
  onChange: (choice: Choice) => void;
  onFill: () => void;
}

/** The loads at a stop, and how many of each order go along. */
export function Piles({ stop, piles, closesAt, choice, free, late, kind, hasRoom, next, isRestInTime, onChange, onFill }: Props) {
  const restOf = (p: Pile) => p.ready.length + p.coming.length + p.waiting - countOf(p, choice, closesAt);
  const fits = next ? nextHasRoom(piles.map((p) => ({ tonnes: p.order.tonnes, rest: restOf(p) })), next) : [];
  return (
    <section className="piles" aria-label={`Loads at ${stop.name}`}>
      <div className="piles-head">
        <h3>Loads at {stop.name}</h3>
        <button type="button" className="plain" onClick={onFill}>Load as much as fits</button>
        <button type="button" className="plain" onClick={() => onChange(new Map())}>Unload all</button>
      </div>
      {piles.length === 0 && <p className="hint">Nothing is here yet. Take an order and let {kind === 'plane' ? 'vans' : 'trucks'} bring its loads.</p>}
      <ul>
        {piles.map((p, i) => {
          const chosen = countOf(p, choice, closesAt);
          // Only if nobody can change it by loading more
          const rest = restOf(p);
          const stays = chosen > 0 && rest > 0 && (chosen === loadsBy(p, closesAt).length || !hasRoom(p.order)) ? restText(kind, rest, isRestInTime(p.order), p.order.dueAt, fits[i] === false) : null;
          return <PileLine key={p.order.id} pile={p} closesAt={closesAt} chosen={chosen} free={free} isLate={late.includes(p.order.id) && chosen > 0} kind={kind} stays={stays} onChange={(n) => onChange(new Map(choice).set(p.order.id, n))} />;
        })}
      </ul>
    </section>
  );
}

function PileLine({ pile, closesAt, chosen, free, isLate, kind, stays, onChange }: { pile: Pile; /** What becomes of the loads that stay here. */ stays: { text: string; isBad: boolean } | null; kind: Line['kind']; closesAt: number; chosen: number; /** Wagons without a load. */ free: number; isLate: boolean; onChange: (n: number) => void }) {
  const { order, coming, waiting } = pile;
  const names = useNames();
  const cityOf = useCityOfPlace();
  const place = names.place(order.toPlace);
  const what = cargoName(order.cargo);
  const there = loadsBy(pile, closesAt).length;
  const most = Math.min(there, chosen + free);
  const inTime = coming.filter((c) => c.at <= closesAt);
  const tooLate = coming.filter((c) => c.at > closesAt);
  return (
    <li className={chosen > 0 ? 'is-on' : undefined}>
      <i className="box" style={{ background: paintOf(order.cargo) }} />
      <div className="pile-what">
        <b>{what}, {weight(order.tonnes)} each</b>
        <span>to {place ? `${shortPlaceName(place.name)}, ${names.city(cityOf(order.toPlace) ?? '')}` : 'the customer'}</span>
      </div>
      <div className="pile-when">
        {order.dueAt !== null && <span className={isLate ? 'is-bad' : undefined}>{isLate && <Icon name="warning" />}{isLate ? 'Too late for ' : 'Deliver by '}{clock(order.dueAt)}</span>}
        <span>The order pays {money(order.pay)}</span>
      </div>
      <div className="pile-more">
        {inTime.length > 0 && <span>{inTime.length} still on a {kind === 'plane' ? 'van' : 'truck'}, here by {clock(inTime.at(-1)!.at)}</span>}
        {tooLate.length > 0 && <span>{tooLate.length} too late for this {kindOf[kind].low}, here by {clock(tooLate.at(-1)!.at)}</span>}
        {waiting > 0 && <span>{waiting} still at the customer</span>}
        {stays && <span className={stays.isBad ? 'is-bad' : undefined}>{stays.isBad && <Icon name="warning" />}{stays.text}</span>}
      </div>
      {there > 0 ? (
        <div className="stepper" role="group" aria-label={`${what} on the ${kindOf[kind].low}`}>
          <button type="button" className="tool" aria-label={`One load of ${what} less`} aria-disabled={chosen === 0} onClick={() => { if (chosen > 0) onChange(chosen - 1); }}><Icon name="out" /></button>
          <output><b>{chosen}</b> of {there}</output>
          <button type="button" className="tool" aria-label={`One load of ${what} more`} aria-disabled={chosen >= most} onClick={() => { if (chosen < most) onChange(chosen + 1); }}><Icon name="in" /></button>
          {there > 10 && <button type="button" className="plain" aria-label={`Five loads of ${what} more`} aria-disabled={chosen >= most} onClick={() => { if (chosen < most) onChange(Math.min(most, chosen + 5)); }}>+5</button>}
          <button type="button" className="plain" aria-disabled={chosen >= most} onClick={() => { if (chosen < most) onChange(most); }}>All</button>
        </div>
      ) : <div className="stepper is-none">Not here yet</div>}
    </li>
  );
}
