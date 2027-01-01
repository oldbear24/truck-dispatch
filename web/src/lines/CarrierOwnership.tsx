import { useState } from 'react';
import type { Text } from '../happenings';
import { clock, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { leave } from '../navigation';
import { amount as exact } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import type { Carrier, Line } from './api';
import { returnCarrier, sellCarrier } from './dealerApi';
import { goneCarrierText, keepsIt, sellText } from './dealerWords';
import { reloadLines } from './useLines';
import { kindOf, lowName, nameOf } from './words';

/** Whose it is, what it is worth or costs, and the way to part with it, as on the page of a truck. Nothing with an older server. */
export function CarrierOwnership({ line, carrier, balance, onSay }: { line: Line; carrier: Carrier; balance: number | null; onSay: (text: Text) => void }) {
  const [isAsking, setAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(`carrier-${carrier.id}`);
  const { lease, value } = carrier;
  if (!lease && value == null) return null;
  const { name: kind, low } = kindOf[line.kind];
  const name = nameOf(line.kind, carrier);
  // The server says what comes back, after missed payments and worn parts.
  const amount = lease ? lease.back : value ?? 0;
  const wait = keepsIt(line, carrier);
  const part = async () => {
    if (await run(lease ? 'return' : 'sell', (key) => (lease ? returnCarrier : sellCarrier)(carrier.id, key)) === undefined) return;
    setAsking(false);
    onSay(goneCarrierText(line, carrier, lease ? 'returned' : 'sold', amount));
    leave({ panel: 'freight', line: line.id });
    void reloadLines();
  };
  return (
    <section className="line-card ownership" aria-label={lease ? 'Leased' : 'Yours'}>
      <h3>{lease ? 'Leased' : 'Yours'}</h3>
      {lease ? (
        <>
          <dl className="load">
            <dt>Next payment</dt><dd>{money(lease.payment)}, {clock(lease.nextAt)}</dd>
            <dt>Your deposit</dt><dd>{money(lease.deposit)}</dd>
          </dl>
          {lease.missed > 0 && (
            <p className="notice">{lease.missed === 1
              ? `One payment could not be taken, because there was not enough money. The next time it is taken together with the new one. If that does not work either, the ${low} goes back by itself.`
              : `${lease.missed} payments in a row could not be taken, so the ${low} goes back to the dealer as soon as it stands still. The deposit pays for them.`}</p>
          )}
        </>
      ) : <dl className="load"><dt>Selling pays now</dt><dd>{money(amount)}</dd></dl>}
      {wait ? <p className="hint">{wait}</p> : <button type="button" className="plain" onClick={() => setAsking(true)}>{lease ? 'Give it back' : 'Sell it'}</button>}
      {isAsking && (
        <Confirm title={lease ? `Give ${lowName(line.kind, carrier)} back?` : `Sell ${lowName(line.kind, carrier)}?`} submit={lease ? `Give ${lowName(line.kind, carrier)} back` : `Sell for ${money(amount)}`} isBusy={isBusy} failure={failure} onSubmit={part} onClose={() => { setAsking(false); clear(); }}>
          <p>{carrier.name ? `${kind} ${carrier.number}` : name} leaves your company, with everything that you have put on it.{carrier.crew?.some((s) => s.member !== null) && ' Your people stay with you.'}</p>
          {lease
            ? <p>{lease.back === lease.deposit ? `You get the deposit of ${money(lease.deposit)} back.` : `From the deposit of ${money(lease.deposit)}, you get ${exact(lease.back)} back. Missed payments and worn parts are taken off.`} There are no more payments.</p>
            : <p>{sellText(amount)}</p>}
          <dl className="bill">
            <div><dt>{lease ? 'Deposit back' : 'You get'}</dt><dd>{exact(amount)}</dd></div>
            <div><dt>Then in the bank</dt><dd>{balance === null ? '…' : money(balance + amount)}</dd></div>
          </dl>
        </Confirm>
      )}
    </section>
  );
}
