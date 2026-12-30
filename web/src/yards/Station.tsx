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
export function Station({ yard, fuel, now }: { yard: Yard; fuel: YardFuel; now: number }) {
  const { tank, ordered, offer } = fuel;
  const { room } = fuel;
  const [wish, setWish] = useState<number | null>(null);
  const amount = Math.min(wish ?? room, room);
  const { run, isBusy, failure } = useDecision(`fuel-${yard.id}`);
  const order = async () => {
    if (amount > 0 && await run({ amount, price: offer.price }, (key) => orderFuel(yard.id, amount, offer.price, key)) !== undefined) setWish(null);
  };
  const step = tank / 50;
  return (
    <section className="station">
      <h3>In the tank</h3>
      <p className="station-tank"><b>{litres(fuel.litres)}</b> of {litres(tank)}{fuel.litres > 0 && <>, for {perLitre(fuel.price)}</>}</p>
      <span className="station-bar" role="img" aria-label={`${Math.round((fuel.litres / tank) * 100)}% full`}><i style={{ width: `${(fuel.litres / tank) * 100}%` }} />{ordered && <i className="is-coming" style={{ width: `${(ordered.litres / tank) * 100}%` }} />}</span>
      {ordered && <p>{litres(ordered.litres)} for {perLitre(ordered.price)} arrive at {clock(ordered.arrivesAt)}, in {duration(ordered.arrivesAt - now)}.</p>}
      {!ordered && room >= step && (
        <>
          <label className="station-order"><span>Order {litres(amount)}</span><input type="range" min={step} max={room} step={step} value={amount} onChange={(e) => setWish(wishOf(Number(e.target.value), room, step))} /></label>
          <p className="hint">{perLitre(offer.price)} until {clock(offer.until)}. You pay nothing now: each trip pays for the fuel that it burns, together {money(amount * offer.price)}.</p>
          <Failed failure={failure} />
          <button type="button" className="plain" aria-disabled={isBusy} onClick={order}>{isBusy ? 'One moment…' : `Order ${litres(amount)}`}</button>
        </>
      )}
      {!ordered && room < step && <p className="hint">The tank is full.</p>}
    </section>
  );
}
