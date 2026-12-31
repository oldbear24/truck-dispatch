import { useId, useState } from 'react';
import { sentence } from '../api';
import { useCityOfPlace, useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural, weight } from '../format';
import { cargoName } from '../freight';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { shortPlaceName } from '../places';
import { type Carrier, type Line, planTrip } from './api';
import { paintOf } from './carrier';
import './load.css';
import { type Choice, chosenLoads, countBy, fill, loadsBy, type Pile, pilesAt } from './store';
import { TrainPicture } from './TrainPicture';
import { useQuote } from './useQuote';

/** So many departures stand side by side. */
const shown = 4;

interface Props {
  line: Line;
  carrier: Carrier;
  /** The colour of the company. */
  paint: string;
  now: number;
  onPlanned: () => void;
}

/** The player chooses what goes on the train and when it leaves. All numbers come from the server. */
export function LoadTrain({ line, carrier, paint, now, onPlanned }: Props) {
  const names = useNames();
  const [at, setAt] = useState<number | null>(null);
  const [choice, setChoice] = useState<Choice>(new Map());
  const { run, isBusy: isSending, failure } = useDecision(`line-trip-${carrier.id}`);
  const model = line.models.find((m) => m.id === carrier.model);
  const stop = line.stops.find((s) => s.id === carrier.stop);
  const goal = line.stops.find((s) => s.id !== carrier.stop);
  const open = line.departures.filter((d) => d - line.closesMs > now).slice(0, shown);
  const departsAt = open.find((d) => d === at) ?? open[0];
  const piles = stop ? pilesAt(line, stop.id) : [];
  const closesAt = (departsAt ?? now) - line.closesMs;
  const loads = chosenLoads(piles, choice, closesAt);
  const { quote, error, isBusy } = useQuote(carrier.id, loads, departsAt, line);
  if (!stop || !goal || !model) return null;

  const orderOf = new Map(piles.flatMap((p) => [...p.ready, ...p.coming.map((c) => c.id)].map((id) => [id, p.order] as const)));
  const isComing = (id: number) => piles.some((p) => p.coming.some((c) => c.id === id));
  const set = (order: number, n: number) => setChoice(new Map(choice).set(order, n));
  const count = (p: Pile) => Math.min(loadsBy(p, closesAt).length, choice.get(p.order.id) ?? 0);
  const canPlan = quote !== null && !quote.why && !isBusy && !isSending;
  const plan = async () => {
    if (!canPlan) return;
    if (await run([loads, quote.departsAt, quote.cost], (key) => planTrip(carrier.id, loads, quote.departsAt, quote.cost, key)) !== undefined) onPlanned();
  };
  const isHeavy = quote !== null && quote.tonnes > model.maxTonnes;
  return (
    <section className="load-train" aria-label={`Load train ${carrier.number}`} aria-busy={isBusy}>
      <header>
        <h2>Load train {carrier.number}</h2>
        <p className="hint">{names.city(stop.city)}, {stop.name} to {names.city(goal.city)}, {goal.name}. {kilometres(line.meters)}</p>
      </header>

      <Departures open={open} chosen={departsAt} closesMs={line.closesMs} piles={piles} now={now} onChoose={setAt} />

      <div className="train-stand">
        <TrainPicture paint={paint} loads={loads.map((id) => ({ cargo: orderOf.get(id)!.cargo, isComing: isComing(id) }))} wagons={model.maxLoads} onTakeOff={(i) => { const pile = piles.find((p) => p.order.id === orderOf.get(loads[i]!)!.id)!; set(pile.order.id, count(pile) - 1); }} />
        <div className="train-scale">
          <span><b>{loads.length}</b> of {plural(model.maxLoads, 'wagon')}</span>
          <div className={isHeavy ? 'scale is-over' : 'scale'} role="meter" aria-label="Weight" aria-valuemin={0} aria-valuemax={model.maxTonnes} aria-valuenow={Math.min(model.maxTonnes, quote?.tonnes ?? 0)} aria-valuetext={`${quote?.tonnes ?? 0} t of ${model.maxTonnes} t`}>
            <i style={{ width: `${Math.min(100, ((quote?.tonnes ?? 0) / model.maxTonnes) * 100)}%` }} />
          </div>
          <span className={isHeavy ? 'is-bad' : undefined}><b>{quote ? quote.tonnes : '…'} t</b> of {model.maxTonnes} t</span>
        </div>
      </div>

      <section className="piles" aria-label={`Loads at ${stop.name}`}>
        <div className="piles-head">
          <h3>Loads at {stop.name}</h3>
          <button type="button" className="plain" onClick={() => setChoice(fill(piles, model.maxLoads, closesAt))}>Load as much as fits</button>
          <button type="button" className="plain" onClick={() => setChoice(new Map())}>Unload all</button>
        </div>
        {piles.length === 0 && <p className="hint">Nothing is here yet. Take an order and let trucks bring its loads.</p>}
        <ul>
          {piles.map((p) => <PileLine key={p.order.id} pile={p} closesAt={closesAt} chosen={count(p)} free={model.maxLoads - loads.length} isLate={quote?.late.includes(p.order.id) === true && count(p) > 0} onChange={(n) => set(p.order.id, n)} />)}
        </ul>
      </section>

      <footer className="train-bill">
        <dl>
          <div><dt>Leaves</dt><dd>{departsAt === undefined ? '…' : clock(departsAt)}</dd></div>
          <div><dt>Speed</dt><dd>{quote ? `${quote.kmh} km/h` : '…'}</dd></div>
          <div><dt>Arrives</dt><dd>{quote ? clock(quote.arrivesAt) : '…'}</dd></div>
          {quote && quote.late.length > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(quote.late.length, 'order')}</dd></div>}
        </dl>
        <div className="train-foot">
          {(quote?.why || error || failure) && <div className="train-notes">{(quote?.why || error) && <p className="notice" role="alert">{error ?? sentence(quote!.why!)}</p>}<Failed failure={failure} /></div>}
          {quote?.perLoad != null && <p className="each"><span>Costs for each load</span> <b>{money(quote.perLoad)}</b></p>}
          <button type="button" className="action" aria-disabled={!canPlan} onClick={plan}>
          {isSending ? 'One moment…' : !quote ? 'Working it out…' : `${loads.length ? 'Plan this trip' : 'Plan it empty'} for ${money(quote.cost)}`}
          </button>
        </div>
      </footer>
    </section>
  );
}

/** The next trains that one can still catch. Whoever waits for a later one can take more along. */
function Departures({ open, chosen, closesMs, piles, now, onChoose }: { open: readonly number[]; chosen: number | undefined; closesMs: number; piles: readonly Pile[]; now: number; onChoose: (at: number) => void }) {
  const name = useId();
  return (
    <fieldset className="departures">
      <legend>When does it leave?</legend>
      {open.map((d) => (
        <label key={d}>
          <input type="radio" name={name} className="sr-only" checked={d === chosen} onChange={() => onChoose(d)} />
          <b>{clock(d)}</b>
          <span>Plan it within {duration(d - closesMs - now)}</span>
          <span className="by-then"><Icon name="warehouse" />{plural(countBy(piles, d - closesMs), 'load')} here by then</span>
        </label>
      ))}
    </fieldset>
  );
}

function PileLine({ pile, closesAt, chosen, free, isLate, onChange }: { pile: Pile; closesAt: number; chosen: number; /** Wagons without a load. */ free: number; isLate: boolean; onChange: (n: number) => void }) {
  const { order, coming, waiting } = pile;
  const names = useNames();
  const cityOf = useCityOfPlace();
  const place = names.place(order.toPlace);
  const what = cargoName(order.cargo);
  const there = loadsBy(pile, closesAt).length;
  const most = Math.min(there, chosen + free);
  const inTime = coming.filter((c) => c.at <= closesAt);
  const tooLate = coming.filter((c) => c.at > closesAt);
  return (
    <li className={chosen > 0 ? 'is-on' : undefined}>
      <i className="box" style={{ background: paintOf(order.cargo) }} />
      <div className="pile-what">
        <b>{what}, {weight(order.tonnes)} each</b>
        <span>to {place ? `${shortPlaceName(place.name)}, ${names.city(cityOf(order.toPlace) ?? '')}` : 'the customer'}</span>
      </div>
      <div className="pile-when">
        {order.dueAt !== null && <span className={isLate ? 'is-bad' : undefined}>{isLate && <Icon name="warning" />}{isLate ? 'Too late for ' : 'Deliver by '}{clock(order.dueAt)}</span>}
        <span>The order pays {money(order.pay)}</span>
      </div>
      <div className="pile-more">
        {inTime.length > 0 && <span>{inTime.length} still on a truck, here by {clock(inTime.at(-1)!.at)}</span>}
        {tooLate.length > 0 && <span>{tooLate.length} too late for this train, here by {clock(tooLate.at(-1)!.at)}</span>}
        {waiting > 0 && <span>{waiting} still at the customer</span>}
      </div>
      {there > 0 ? (
        <div className="stepper" role="group" aria-label={`${what} on the train`}>
          <button type="button" className="tool" aria-label={`One load of ${what} less`} aria-disabled={chosen === 0} onClick={() => { if (chosen > 0) onChange(chosen - 1); }}><Icon name="out" /></button>
          <output><b>{chosen}</b> of {there}</output>
          <button type="button" className="tool" aria-label={`One load of ${what} more`} aria-disabled={chosen >= most} onClick={() => { if (chosen < most) onChange(chosen + 1); }}><Icon name="in" /></button>
          <button type="button" className="plain" aria-disabled={chosen >= most} onClick={() => { if (chosen < most) onChange(most); }}>All</button>
        </div>
      ) : <div className="stepper is-none">Not here yet</div>}
    </li>
  );
}
