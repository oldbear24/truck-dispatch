import { useState } from 'react';
import type { Text } from '../happenings';
import { Failed } from '../Failed';
import { clock, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { leave } from '../navigation';
import { amount as exact } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import type { Carrier, CarrierDebt, Line } from './api';
import { payMissed, payOff, returnCarrier, sellCarrier } from './dealerApi';
import { goneCarrierText, keepsIt, lateText, sellText, shortText } from './dealerWords';
import { reloadLines } from './useLines';
import { kindOf, lowName, nameOf } from './words';

/** Whose it is, what it is worth or costs, and the way to part with it, as on the page of a truck. Nothing with an older server. */
export function CarrierOwnership({ line, carrier, balance, onSay }: { line: Line; carrier: Carrier; balance: number | null; onSay: (text: Text) => void }) {
  const [isAsking, setAsking] = useState(false);
  const [isPaying, setPaying] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(`carrier-${carrier.id}`);
  const { lease, value, debt } = carrier;
  if (!lease && value == null) return null;
  const { name: kind, low } = kindOf[line.kind];
  const name = nameOf(line.kind, carrier);
  // The server says what comes back, after missed payments and worn parts.
  // The dealer first takes what is still open.
  const amount = lease ? lease.back : debt ? debt.back : value ?? 0;
  const wait = debt && debt.short > 0 ? shortText(debt.short) : keepsIt(line, carrier);
  const part = async () => {
    if (await run(lease ? 'return' : 'sell', (key) => (lease ? returnCarrier : sellCarrier)(carrier.id, key)) === undefined) return;
    setAsking(false);
    onSay(goneCarrierText(line, carrier, lease ? 'returned' : 'sold', amount));
    leave({ panel: 'freight', line: line.id });
    void reloadLines();
  };
  const pay = async () => {
    if (!debt || (balance !== null && balance < debt.sum)) return;
    if (await run(['pay off', debt.sum], (key) => payOff(carrier.id, debt.sum, key)) === undefined) return;
    setPaying(false);
    void reloadLines();
  };
  const catchUp = async ({ open }: CarrierDebt) => {
    if (isBusy || balance === null || balance < open) return;
    if (await run(['pay missed', open], (key) => payMissed(carrier.id, open, key)) !== undefined) void reloadLines();
  };
  return (
    <section className="ownership" aria-label={lease ? 'Leased' : 'Yours'}>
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
      ) : (
        <>
          <dl className="load">
            {debt && <><dt>Still to pay</dt><dd>{exact(debt.sum)}, in {plural(debt.left, 'payment')}</dd><dt>Next payment</dt><dd>{exact(debt.payment)}, {clock(debt.nextAt)}</dd></>}
            <dt>Selling pays now</dt><dd>{money(amount)}{debt && <small> after what is still to pay</small>}</dd>
          </dl>
          {debt && debt.missed > 0 && <p className={debt.waits ? 'notice' : 'hint'}>{lateText(debt)}{balance !== null && balance < debt.open && ` You need ${money(Math.ceil((debt.open - balance) / 100) * 100)} more for it.`}</p>}
          {!isPaying && !isAsking && <Failed failure={failure} />}
        </>
      )}
      {wait && <p className="hint">{wait}</p>}
      <div className="own-ways">
        {debt && debt.missed > 0 && <button type="button" className={debt.waits ? 'action' : 'plain'} aria-disabled={isBusy || balance === null || balance < debt.open} onClick={() => void catchUp(debt)}>Pay what is late, {exact(debt.open)}</button>}
        {debt && <button type="button" className="plain" onClick={() => setPaying(true)}>Pay the rest now</button>}
        {!wait && <button type="button" className="plain" onClick={() => setAsking(true)}>{lease ? 'Give it back' : 'Sell it'}</button>}
      </div>
      {isPaying && debt && (
        <Confirm title={`Pay the rest of ${lowName(line.kind, carrier)}?`} submit={`Pay ${exact(debt.sum)}`} isBusy={isBusy} failure={failure} canSubmit={balance !== null && balance >= debt.sum} onSubmit={pay} onClose={() => { setPaying(false); clear(); }}>
          <p>Then there are no more payments, and you pay no fee for the time that is left.</p>
          {balance !== null && balance < debt.sum && <p className="notice">You need {money(Math.ceil((debt.sum - balance) / 100) * 100)} more.</p>}
          <dl className="bill">
            <div><dt>Still to pay</dt><dd>{exact(debt.sum)}</dd></div>
            <div><dt>Left in the bank</dt><dd>{balance === null ? '…' : money(Math.max(0, balance - debt.sum))}</dd></div>
          </dl>
        </Confirm>
      )}
      {isAsking && (
        <Confirm title={lease ? `Give ${lowName(line.kind, carrier)} back?` : `Sell ${lowName(line.kind, carrier)}?`} submit={lease ? `Give ${lowName(line.kind, carrier)} back` : `Sell for ${money(amount)}`} isBusy={isBusy} failure={failure} onSubmit={part} onClose={() => { setAsking(false); clear(); }}>
          <p>{carrier.name ? `${kind} ${carrier.number}` : name} leaves your company, with everything that you have put on it.{carrier.crew?.some((s) => s.member !== null) && ' Your people stay with you.'}</p>
          {lease
            ? <p>{lease.back === lease.deposit ? `You get the deposit of ${money(lease.deposit)} back.` : `From the deposit of ${money(lease.deposit)}, you get ${exact(lease.back)} back. Missed payments and worn parts are taken off.`} There are no more payments.</p>
            : <p>{sellText(amount)}</p>}
          <dl className="bill">
            {debt && <><div><dt>The dealer pays</dt><dd>{exact(value ?? 0)}</dd></div><div><dt>Still to pay</dt><dd>−{exact(debt.sum)}</dd></div></>}
            <div><dt>{lease ? 'Deposit back' : 'You get'}</dt><dd>{exact(amount)}</dd></div>
            <div><dt>Then in the bank</dt><dd>{balance === null ? '…' : money(balance + amount)}</dd></div>
          </dl>
        </Confirm>
      )}
    </section>
  );
}
