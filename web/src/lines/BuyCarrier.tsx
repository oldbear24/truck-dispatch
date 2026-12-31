import { useId, useState } from 'react';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Bill, missing } from '../shop/Bill';
import { buyCarrier, type Line } from './api';
import { reloadLines } from './useLines';
import { kindOf } from './words';

/** A new locomotive, plane or boat. It stands at one of the two stops then. */
export function BuyCarrier({ line, balance }: { line: Line; balance: number | null }) {
  const names = useNames();
  const field = useId();
  const [stop, setStop] = useState(line.stops[0].id);
  const [chosen, setChosen] = useState(line.models[0]?.id);
  const { run, isBusy, failure } = useDecision(`line-buy-${line.id}`);
  const model = line.models.find((m) => m.id === chosen) ?? line.models[0];
  if (!model) return null;
  const { model: what, slot } = kindOf[line.kind];
  const lacks = missing(model.price, balance);
  const buy = async () => {
    if (isBusy || lacks > 0) return;
    if (await run([model.id, stop, model.price], (key) => buyCarrier(line.id, model.id, stop, model.price, key)) !== undefined) void reloadLines();
  };
  return (
    <section className="line-card buy-carrier" aria-label={`Buy a ${what}`}>
      <h3>Buy a {what}</h3>
      {line.models.length > 1 && <p className="line-tabs">{line.models.map((m) => <button key={m.id} type="button" className="plain" aria-pressed={m === model} onClick={() => setChosen(m.id)}>{m.name}</button>)}</p>}
      <p>It takes up to {model.maxLoads} {slot}s with one load each, and {model.maxTonnes} t together. It drives {model.fastKmh} km/h when it is empty, and {model.slowKmh} km/h when it is full. The {slot}s come with each trip.</p>
      <fieldset className="stop-choice">
        <legend>Where shall it stand?</legend>
        {line.stops.map((s) => <label key={s.id}><input type="radio" name={field} className="sr-only" checked={s.id === stop} onChange={() => setStop(s.id)} /><b>{names.city(s.city)}</b><span>{s.name}</span></label>)}
      </fieldset>
      <Bill what="It costs" price={model.price} balance={balance} />
      {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
      <Failed failure={failure} />
      <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={buy}>{isBusy ? 'One moment…' : `Buy it for ${money(model.price)}`}</button>
    </section>
  );
}
