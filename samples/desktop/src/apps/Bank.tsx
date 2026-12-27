import { useState } from 'react';
import { exactMoney, gameClock, moneyChange } from '../game/format';
import { costName } from '../game/freight';
import type { Cost, Transaction } from '../game/types';
import { cityName } from '../game/world';

const kindName: Record<Transaction['kind'], string> = { capital: 'Start capital', freight: 'Paid freight', trip_costs: 'Trip costs' };

/** The bank account: what came in, what went out and what for. */
export function Bank({ balance, transactions }: { balance: number; transactions: Transaction[] }) {
  const [known] = useState(() => transactions[0]?.id ?? 0);
  return (
    <>
      <p className={balance < 0 ? 'total is-bad' : 'total'}>{exactMoney(balance)}</p>
      <h3>Statement</h3>
      <ol className="statement">
        {transactions.map((t) => (
          <li key={t.id} className={t.id > known ? 'is-new' : undefined}>
            <span className="what">{kindName[t.kind]}</span>
            <span className="amount">{moneyChange(t.amount)}</span>
            {t.from && t.to && <span className="lane">{cityName(t.from)} to {cityName(t.to)}</span>}
            {t.kind === 'trip_costs' && (
              <ul>{(Object.keys(costName) as Cost[]).map((c) => <li key={c}>{costName[c]} {exactMoney(-(t.parts[c] ?? 0))}</li>)}</ul>
            )}
            <span className="when">{gameClock(t.at)}</span>
            <span className="after">Balance {exactMoney(t.balance)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}
