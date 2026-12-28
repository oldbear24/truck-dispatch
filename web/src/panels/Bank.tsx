import { useRef } from 'react';
import { type Transaction, getFinance } from '../api';
import { useNames } from '../cities';
import { exactMoney, moneyChange, past } from '../format';
import { costLines } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import { laneText } from '../names';
import { trailerName } from '../trailers/words';
import { Trouble } from './Trouble';

const kindName: Record<Transaction['kind'], string> = {
  capital: 'Start capital', freight: 'Paid freight', trip_costs: 'Trip costs', correction: 'Correction by an admin',
  vehicle: 'Vehicle bought', sale: 'Vehicle sold', lease: 'Lease payment', deposit: 'Lease deposit', decoration: 'Parts and paint', advert: 'Job advert',
  dispatcher: 'Wage of the dispatcher', cancel_fee: 'Fee for a cancelled load',
};

const aboutTrailer: Partial<Record<Transaction['kind'], string>> = { vehicle: 'Trailer bought', sale: 'Trailer sold' };

/** The bank account: what came in, what went out and what for. The live balance also tells when there is something new. */
export function Bank({ balance }: { balance: number | null }) {
  const { data, error, reload } = useLoaded(getFinance, balance);
  const known = useRef<number | null>(null);
  if (data) known.current ??= data.transactions[0]?.id ?? 0;
  const now = balance ?? data?.balance;
  return (
    <section className="panel bank" aria-label="Bank" data-panel="bank" tabIndex={-1}>
      <div className="account">
        <h2>Your account</h2>
        {now !== undefined && <p className={now < 0 ? 'total is-bad' : 'total'}>{now < 0 && <small>Overdrawn</small>}{exactMoney(now)}</p>}
        {now !== undefined && now < 0 && (
          <p className="notice">Your account is overdrawn. Paid trips are always possible, but the bank soon stops paying for empty ones.</p>
        )}
      </div>
      <div className="statement">
        <h2>Statement</h2>
        {error && <Trouble what="The statement" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Loading the statement…</p>}
        {data?.transactions.length === 0 && <p className="hint">Nothing yet. Your first paid trip appears here.</p>}
        {data && (
          <ol>
            {data.transactions.map((t) => <Line key={t.id} transaction={t} isNew={t.id > known.current!} />)}
          </ol>
        )}
        {data && data.transactions.length >= 100 && <p className="hint">Only the latest 100 transactions are shown.</p>}
      </div>
    </section>
  );
}

function Line({ transaction: t, isNew }: { transaction: Transaction; isNew: boolean }) {
  const names = useNames();
  return (
    <li className={isNew ? 'is-new' : undefined}>
      <span className="what">{t.kind === 'deposit' && t.amount > 0 ? 'Lease deposit back' : (t.trailer && aboutTrailer[t.kind]) || (kindName[t.kind] ?? 'Something new')}</span>
      <span className="amount">{moneyChange(t.amount)}</span>
      {t.from && t.to && <span className="lane">{laneText(names, { from: t.from, to: t.to })}</span>}
      {t.vehicle && <span className="lane">{t.vehicle}</span>}
      {t.trailer && <span className="lane">{trailerName[t.trailer]}</span>}
      {t.reason && <span className="lane">Reason: {t.reason}</span>}
      {t.kind === 'trip_costs' && (
        <ul>{costLines(t.parts).map((c) => <li key={c.name}>{c.name} {exactMoney(-c.cents)}</li>)}</ul>
      )}
      <span className="when">{past(t.at)}</span>
      <span className="after">Balance {exactMoney(t.balance)}</span>
    </li>
  );
}
