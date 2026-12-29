import { useState } from 'react';
import { plural } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Trouble } from '../panels/Trouble';
import { ActionDialog } from './ActionDialog';
import { type Price, changePrices, getPrices } from './api';
import { useOutcome } from './Outcome';
import { changesOf, fromField, inField, inOrder, nameOf, priceText, priceWith, unitOf } from './prices';

/** The prices of the game. Several can change at once, after a last look at them. */
export function ChangePrices() {
  const { data, error, reload } = useLoaded(getPrices);
  const { outcome, say, clear } = useOutcome();
  /** Only the fields that somebody has touched. */
  const [fields, setFields] = useState<Record<string, string>>({});
  const write = (name: string, text: string) => setFields((old) => ({ ...old, [name]: text }));
  const [isAsking, setIsAsking] = useState(false);
  const changes = changesOf(data ?? [], fields);
  const count = Object.keys(changes).length;
  const isWrong = data?.some((p) => fields[p.name] !== undefined && fromField(p, fields[p.name]!) === null);
  const goalOf = (p: Price) => changes[p.name] ?? p.default;
  return (
    <div className="scroll">
      {outcome}
      <h2>Prices</h2>
      <p className="promise">Trips on the road and booked loads keep the prices that they started with. Only for fuel, a booked load pays the price of the day when it starts.</p>
      {error && <Trouble what="The prices" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading the prices…</p>}
      {data && (
        <form onSubmit={(e) => { e.preventDefault(); if (count > 0 && !isWrong) { clear(); setIsAsking(true); } }}>
          <ul className="rows prices">
            {inOrder(data).map((p) => {
              const text = fields[p.name] ?? inField(p, p.value);
              const value = fromField(p, text);
              return (
                <li key={p.name} className={p.name in changes ? 'is-changed' : undefined}>
                  <div>
                    <h3>{nameOf(p.name)}{p.name in changes && <span className="tag">Changed</span>}</h3>
                    <p className="hint">{priceText[p.name]?.about}</p>
                    <p>Now <b>{priceWith(p.unit, p.value)}</b>{p.value === p.default ? ', as usual' : `, usually ${priceWith(p.unit, p.default)}`}</p>
                  </div>
                  <div className="fields">
                    <label>
                      <span className="sr-only">{nameOf(p.name)}, </span>New value in {unitOf(p.unit)}
                      <input value={text} onChange={(e) => write(p.name, e.target.value)} inputMode="decimal" autoComplete="off" aria-invalid={value === null} />
                      <small className={value === null ? 'is-bad' : undefined}>{value === null && 'Not possible. '}From {inField(p, p.min)} to {inField(p, p.max)}</small>
                    </label>
                    {value !== p.default && <button type="button" className="quiet" onClick={() => write(p.name, inField(p, p.default))}>Back to the usual value<span className="sr-only"> for {nameOf(p.name)}</span></button>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="buttons price-buttons">
            <button type="submit" className="action" disabled={count === 0 || isWrong}>{count === 0 ? 'Nothing to change' : `Change ${plural(count, 'price')}`}</button>
            {Object.keys(fields).length > 0 && <button type="button" className="plain" onClick={() => setFields({})}>Discard</button>}
          </div>
        </form>
      )}
      {isAsking && data && (
        <ActionDialog title={`Change ${plural(count, 'price')}`} submit={`Change ${plural(count, 'price')}`} reason="optional" reasonHint="Only for the log." onClose={() => setIsAsking(false)}
          action={async ({ reason }) => {
            await changePrices(changes, reason);
            reload();
            setFields({});
            setIsAsking(false);
            say(`${plural(count, 'price')} changed for all companies.`);
          }}
          effect={() => (
            <>
              <ul>{data.filter((p) => p.name in changes).map((p) => <li key={p.name}><b>{nameOf(p.name)}</b>: {priceWith(p.unit, p.value)} → <b>{priceWith(p.unit, goalOf(p))}</b></li>)}</ul>
              <p>This is for all companies, from now on. Players see it when they plan the next trip{'freightPay' in changes && ', and in the pay of new loads'}. Trips on the road and booked loads keep their prices.{data.some((p) => p.name in changes && p.name.startsWith('fuel')) && ' Only for fuel, booked loads pay the new price, too.'}</p>
              <p>The game does not tell anybody. If players should know why, write some news.</p>
            </>
          )} />
      )}
    </div>
  );
}
