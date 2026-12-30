import { useState } from 'react';
import { getCare, type Truck, returnVehicle, sellVehicle } from '../api';
import { clock, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { isFree } from '../people/crew';
import { typeName } from '../vehicles';
import { amount as exact } from './Bill';
import { Confirm } from './Confirm';

interface Props {
  truck: Truck;
  balance: number | null;
  /** The company does not have it any more. The amount is what came in. */
  onGone: (truck: Truck, how: 'sold' | 'returned', amount: number) => void;
}

/** Whose vehicle this is, what it is worth or costs, and the way to part with it. */
export function Ownership({ truck, balance, onGone }: Props) {
  const [isAsking, setIsAsking] = useState(false);
  const { own, name, type, driver } = truck;
  const { run, isBusy, failure, clear } = useDecision(`vehicle-${truck.id}`);
  const wears = isAsking && own?.lease != null && own.care != null && own.care.way !== 'all';
  const { data: worn, error } = useLoaded(async () => (wears ? (await getCare(truck.id)).toAll : null), `${wears} ${JSON.stringify(own?.care)}`);
  if (!own) return null;
  const { lease, value, isInherited } = own;
  // Missed payments come out of the deposit, and then what the dealer has to repair. It is never more than the deposit.
  const left = lease ? Math.max(0, lease.deposit - lease.missed * lease.payment) : 0;
  const repairs = Math.min(worn ?? 0, left);
  const isCounting = wears && worn === null;
  const amount = lease ? left - repairs : value ?? 0;
  const part = async () => {
    const done = await run(lease ? 'return' : 'sell', (key) => (lease ? returnVehicle : sellVehicle)(truck.id, key));
    if (done === undefined) return;
    setIsAsking(false);
    onGone(truck, lease ? 'returned' : 'sold', amount);
  };
  // Every truck goes back with a normal trailer, any one. A server from before trailers does not ask for that.
  const lacksTrailer = type === 'truck' && truck.trailer !== undefined && truck.trailer !== 'curtain';
  const wait = isFree(truck) && lacksTrailer ? <p className="hint">A truck goes back with a normal trailer. When {name} has one again, you can {lease ? 'give it back' : 'sell it'}.</p> : <p className="hint">You can {lease ? 'give it back' : 'sell it'} when it stands still without a next load.</p>;
  return (
    <section className="ownership">
      <h3>{lease ? 'Leased' : isInherited ? 'From your grandfather' : 'Yours'}</h3>
      {isInherited && <p>{name} stays in the family. Nobody can sell this {type}.</p>}
      {lease && (
        <>
          <dl className="load">
            <dt>Next payment</dt><dd>{money(lease.payment)}, {clock(lease.nextAt)}</dd>
            <dt>Your deposit</dt><dd>{money(lease.deposit)}</dd>
          </dl>
          {lease.missed > 0 && (
            <p className="notice">{lease.missed === 1
              ? `One payment could not be taken, because there was not enough money. The next time it is taken together with the new one. If that does not work either, the ${type} goes back by itself.`
              : `${lease.missed} payments in a row could not be taken, so the ${type} goes back to the dealer as soon as it stands still. The deposit pays for them.`}</p>
          )}
        </>
      )}
      {!lease && !isInherited && value !== null && <dl className="load"><dt>Selling pays now</dt><dd>{money(value)}</dd></dl>}
      {!isInherited && (isFree(truck) && !lacksTrailer && (lease || value !== null)
        ? <button type="button" className="plain" onClick={() => setIsAsking(true)}>{lease ? 'Give it back' : 'Sell it'}</button> : wait)}
      {isAsking && (
        <Confirm title={lease ? `Give ${name} back?` : `Sell ${name}?`} submit={lease ? `Give ${name} back` : `Sell for ${money(amount)}`} isBusy={isBusy} failure={failure} canSubmit={!isCounting} onSubmit={part} onClose={() => { setIsAsking(false); clear(); }}>
          <p>{typeName[type]} {truck.number} leaves your company, with everything that you have put on it.{driver && ` ${driver.name === 'You' ? 'You stay' : `${driver.name} stays`} with you, without a vehicle.`}</p>
          {lease ? <p>You get the deposit of {money(lease.deposit)} back{lease.missed > 0 && `, less the ${plural(lease.missed, 'payment')} that you still have to pay`}{repairs > 0 && `, less ${exact(repairs)} for its worn parts`}. There are no more payments.</p>
            : <p>You get {money(amount)}. That is less than it has cost, and it gets less with every kilometre.</p>}
          {error && isCounting && <p className="notice" role="alert">{error.message}</p>}
          <dl className="bill">
            <div><dt>{lease ? 'Deposit back' : 'You get'}</dt><dd>{isCounting ? '…' : exact(amount)}</dd></div>
            <div><dt>Then in the bank</dt><dd>{balance === null || isCounting ? '…' : money(balance + amount)}</dd></div>
          </dl>
        </Confirm>
      )}
    </section>
  );
}
