import { useState } from 'react';
import { orderFuel, type Yard, type YardFuel } from '../api';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { litres, perLitre } from '../fuel/words';
import './yards.css';

/** The steps of the slider end somewhere below a full tank, so its right end means all that fits. */
export const wishOf = (value: number, room: number, step: number) => (value > room - step ? room : value);

/** The tank of the own fuel station, and an order for more. Nobody pays before a truck burns it. */
export const Station = ({ yard, fuel, now }: { yard: Yard; fuel: YardFuel; now: number }) => (
  <TankStation about={`fuel-${yard.id}`} tank={{ amount: fuel.litres, size: fuel.tank, price: fuel.price, room: fuel.room, ordered: fuel.ordered && { ...fuel.ordered, amount: fuel.ordered.litres }, offer: fuel.offer }} now={now}
    text={litres} perText={perLitre} costs={(n) => n * fuel.offer.price} what="fuel" order={(amount, price, key) => orderFuel(yard.id, amount, price, key)} />
);

interface TankProps {
  about: string;
  tank: { amount: number; size: number; price: number; room: number; ordered: { amount: number; price: number; arrivesAt: number } | null; offer: { price: number; until: number } };
  now: number;
  /** Such as "5,000 l". */
  text: (amount: number) => string;
  /** Such as "€1.42/l". */
  perText: (cents: number) => string;
  /** What an amount costs today. */
  costs: (amount: number) => number;
  /** In "each trip pays for the fuel that it burns". */
  what: 'fuel' | 'current'; // nobody has a tank for current
  order: (amount: number, price: number, key: string) => Promise<unknown>;
}
/** A tank of any kind: for trucks in a yard, and for trains, planes and boats on their land. */
export function TankStation({ about, tank, now, text, perText, costs, what, order: send }: TankProps) {
  const { size, ordered, offer, room } = tank;
  const [wish, setWish] = useState<number | null>(null);
  const amount = Math.min(wish ?? room, room);
  const { run, isBusy, failure } = useDecision(about);
  const order = async () => {
    if (amount > 0 && await run({ amount, price: offer.price }, (key) => send(amount, offer.price, key)) !== undefined) setWish(null);
  };
  const step = size / 50;
  return (
    <section className="station">
      <h3>{what === 'current' ? 'Kept here' : 'In the tank'}</h3>
      <p className="station-tank"><b>{text(tank.amount)}</b> of {text(size)}{tank.amount > 0 && <>, for {perText(tank.price)}</>}</p>
      <span className="station-bar" role="img" aria-label={`${Math.round((tank.amount / size) * 100)}% full`}><i style={{ width: `${(tank.amount / size) * 100}%` }} />{ordered && <i className="is-coming" style={{ width: `${(ordered.amount / size) * 100}%` }} />}</span>
      {ordered && <p>{text(ordered.amount)} for {perText(ordered.price)} arrive at {clock(ordered.arrivesAt)}, in {duration(ordered.arrivesAt - now)}.</p>}
      {!ordered && room >= step && (
        <>
          <label className="station-order"><span>Order {text(amount)}</span><input type="range" min={step} max={room} step={step} value={amount} onChange={(e) => setWish(wishOf(Number(e.target.value), room, step))} /></label>
          <p className="hint">{perText(offer.price)} until {clock(offer.until)}. You pay nothing now: each trip pays for the {what} that it {what === 'fuel' ? 'burns' : 'uses'}, together {money(costs(amount))}.</p>
          <Failed failure={failure} />
          <button type="button" className="plain" aria-disabled={isBusy} onClick={order}>{isBusy ? 'One moment…' : `Order ${text(amount)}`}</button>
        </>
      )}
      {!ordered && room < step && <p className="hint">The tank is full.</p>}
    </section>
  );
}
