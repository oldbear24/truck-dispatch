import { type Cost, type Transaction, getFinance } from './api';
import { exactMoney, moneyChange, past } from './format';
import { costName } from './freight';
import { useLoaded } from './useLoaded';

const kindName: Record<Transaction['kind'], string> = {
  capital: 'Start capital',
  freight: 'Paid freight',
  trip_costs: 'Trip costs',
};

interface Props {
  /** From the live connection. A change means there is something new. */
  balance: number | null;
  cityName: (id: string | null) => string;
  onClose: () => void;
}

/** The bank account: what came in, what went out and what for. */
export function Finance({ balance, cityName, onClose }: Props) {
  const { data, error, reload } = useLoaded(getFinance, balance);
  const now = balance ?? data?.balance;
  return (
    <section aria-labelledby="finance">
      <div className="heading">
        <h2 id="finance">Bank account</h2>
        <button type="button" className="quiet" onClick={onClose}>Back to trucks</button>
      </div>
      {now !== undefined && <p className={now < 0 ? 'total is-bad' : 'total'}>{exactMoney(now)}</p>}
      {now !== undefined && now < 0 && (
        <p className="notice">Your account is overdrawn. Paid trips are always possible, but the bank soon stops paying for empty ones.</p>
      )}

      <h3>Statement</h3>
      {error && (
        <div className="notice" role="alert">
          <p>{data ? 'This statement may be out of date.' : 'The statement could not be loaded.'} {error.message}</p>
          <button type="button" className="quiet" onClick={reload}>Try again</button>
        </div>
      )}
      {!data && !error && <p className="waiting" role="status">Loading the statement…</p>}
      {data?.transactions.length === 0 && <p className="waiting">Nothing yet. Your first paid trip appears here.</p>}
      {data && data.transactions.length > 0 && (
        <ol className="statement">
          {data.transactions.map((t) => <Line key={t.id} transaction={t} cityName={cityName} />)}
        </ol>
      )}
      {data && data.transactions.length >= 100 && <p className="caption">Only the latest 100 transactions are shown.</p>}
    </section>
  );
}

function Line({ transaction: t, cityName }: { transaction: Transaction; cityName: Props['cityName'] }) {
  return (
    <li>
      <span className="what">{kindName[t.kind]}</span>
      <span className="amount">{moneyChange(t.amount)}</span>
      {t.from && t.to && <span className="lane">{cityName(t.from)} to {cityName(t.to)}</span>}
      {t.kind === 'trip_costs' && (
        <ul>
          {(Object.keys(costName) as Cost[]).map((c) => <li key={c}>{costName[c]} {exactMoney(-(t.parts[c] ?? 0))}</li>)}
        </ul>
      )}
      <span className="when">{past(t.at)}</span>
      <span className="after">Balance {exactMoney(t.balance)}</span>
    </li>
  );
}
