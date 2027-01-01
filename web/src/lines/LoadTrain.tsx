import { useId, useState } from 'react';
import { sentence } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, duration, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { type Carrier, type Line, planTrip } from './api';
import './load.css';
import { hourText, isSteam, trainRisk } from './careWords';
import { CrewPart } from './CrewPart';
import { EnergyPart } from './EnergyPart';
import { GoOnPart } from './GoOnPart';
import { Piles } from './Piles';
import type { Paint } from './look';
import { type Choice, chosenLoads, countBy, countOf, fill, type Pile, pilesAt } from './store';
import { TrainPicture } from './TrainPicture';
import { useQuote } from './useQuote';
import { BusyHours } from './BusyHours';
import { hasTraffic, leavesAt, seen } from './busy';
import { LossNote } from './LossNote';
import { NextTime } from './NextTime';
import { WagonPart } from './WagonPart';
import { wagonFor } from './carrier';
import { CraneNote } from './CraneNote';
import { isRestInTime } from './twoTrips';
import { WayPart } from './WayPart';
import { lowName } from './words';

/** So many departures stand side by side. */
const shown = 4;

interface Props {
  line: Line;
  carrier: Carrier;
  /** The colour of the company. */
  paint: Paint;
  now: number;
  hourAt: (at: number) => number;
  onPlanned: () => void;
}

/** The player chooses what goes on the train and when it leaves. All numbers come from the server. */
export function LoadTrain({ line, carrier, paint, now, hourAt, onPlanned }: Props) {
  const names = useNames();
  const [at, setAt] = useState<number | null>(null);
  const [choice, setChoice] = useState<Choice>(new Map());
  /** The choice for the way. Null for the usual one. */
  const [mode, setMode] = useState<string | null>(null);
  /** Whether hired trucks go on at the goal. Null for the choice of the last time. */
  const [goOn, setGoOn] = useState<boolean | null>(null);
  /** After a refusal, the plan is worked out again, because others can have been quicker. */
  const [tries, setTries] = useState(0);
  const { run, isBusy: isSending, failure } = useDecision(`line-trip-${carrier.id}`);
  const model = line.models.find((m) => m.id === carrier.model);
  // With an own crane, it is loaded sooner, so there is more time to plan.
  const closesMs = carrier.closesMs ?? line.closesMs;
  const stop = line.stops.find((s) => s.id === carrier.stop);
  const goal = line.stops.find((s) => s.id !== carrier.stop);
  const open = line.departures.filter((d) => d - closesMs > now).slice(0, shown);
  const departsAt = at !== null && at - closesMs > now ? at : open[0];
  const piles = stop ? pilesAt(line, stop.id) : [];
  const closesAt = (departsAt ?? now) - closesMs;
  const loads = chosenLoads(piles, choice, closesAt);
  const way = { ...(mode && { mode }), ...(goOn !== null && { goOn }) };
  const { quote, error, isBusy } = useQuote(carrier.id, departsAt === undefined ? null : { loads, departsAt, ...way }, line, tries);
  if (!stop || !goal || !model) return null;

  const orderOf = new Map(piles.flatMap((p) => [...p.ready, ...p.coming.map((c) => c.id)].map((id) => [id, p.order] as const)));
  const isComing = (id: number) => piles.some((p) => p.coming.some((c) => c.id === id));
  const canPlan = quote !== null && !quote.why && !isBusy && !isSending;
  const plan = async () => {
    if (!canPlan) return;
    const wish = { loads, departsAt: quote.departsAt, ...way, ...seen(quote) };
    if (await run([wish, quote.cost], (key) => planTrip(carrier.id, wish, quote.cost, key)) !== undefined) onPlanned();
    else setTries((n) => n + 1);
  };
  const isHeavy = quote !== null && quote.tonnes > model.maxTonnes;
  return (
    <section className="load-train" aria-label={`Load ${lowName(line.kind, carrier)}`} aria-busy={isBusy}>
      <header>
        <h2>Load {lowName(line.kind, carrier)}</h2>
        <p className="hint">{names.city(stop.city)}, {stop.name} to {names.city(goal.city)}, {goal.name}. {kilometres(line.meters)}</p>
      </header>

      <Departures isSteam={isSteam(carrier.model)} line={line} hourAt={hourAt} open={open} chosen={departsAt} closesMs={closesMs} piles={piles} now={now} onChoose={setAt} />

      <BusyHours line={line} from={stop.id} to={goal.id} leavesAt={departsAt} comesAt={quote?.comesAt} hasTraffic={hasTraffic(quote)} now={now} />

      <div className="train-stand">
        <TrainPicture paint={paint} loads={loads.map((id) => ({ cargo: orderOf.get(id)!.cargo, isComing: isComing(id), kind: wagonFor(orderOf.get(id)!) }))} wagons={model.maxLoads} onTakeOff={(i) => { const pile = piles.find((p) => p.order.id === orderOf.get(loads[i]!)!.id)!; setChoice(new Map(choice).set(pile.order.id, countOf(pile, choice, closesAt) - 1)); }} />
        <div className="train-scale">
          <span><b>{loads.length}</b> of {plural(model.maxLoads, 'wagon')}</span>
          <div className={isHeavy ? 'scale is-over' : 'scale'} role="meter" aria-label="Weight" aria-valuemin={0} aria-valuemax={model.maxTonnes} aria-valuenow={Math.min(model.maxTonnes, quote?.tonnes ?? 0)} aria-valuetext={`${quote?.tonnes ?? 0} t of ${model.maxTonnes} t`}>
            <i style={{ width: `${Math.min(100, ((quote?.tonnes ?? 0) / model.maxTonnes) * 100)}%` }} />
          </div>
          <span className={isHeavy ? 'is-bad' : undefined}><b>{quote ? quote.tonnes : '…'} t</b> of {model.maxTonnes} t</span>
        </div>
      </div>

      <Piles stop={stop} piles={piles} closesAt={closesAt} choice={choice} free={model.maxLoads - loads.length} late={quote?.late ?? []} kind={line.kind} hasRoom={(o) => quote === null || (loads.length < model.maxLoads && quote.tonnes + o.tonnes + model.emptyTonnes <= model.maxTonnes)} isRestInTime={(o) => isRestInTime(o, line.trips, quote?.arrivesAt, o.dueAt)} onChange={setChoice} onFill={() => setChoice(fill(piles, model, closesAt))} />

      <WagonPart wagons={loads.length ? quote?.wagons : null} />

      <CraneNote line={line} from={carrier.stop} own={quote?.ownCrane} />

      <WayPart line={line} quote={quote} onMode={setMode} />

      <CrewPart quote={quote} seats={carrier.crew} />

      <EnergyPart line={line} energy={quote?.energy} effects={quote?.effects} />

      {trainRisk(quote?.risks) && <p className="hint">{trainRisk(quote?.risks)}</p>}

      {!!quote?.bonus && <p className="bonus">Customers pay {money(quote.bonus)} more for these loads, because {lowName(line.kind, carrier)} brings them.</p>}

      <GoOnPart line={line} quote={quote} onChange={setGoOn} />

      <footer className="train-bill">
        <dl>
          <div><dt>Leaves</dt><dd>{quote ? clock(leavesAt(quote)) : departsAt === undefined ? '…' : clock(departsAt)}</dd></div>
          <div><dt>Speed</dt><dd>{quote ? `${quote.kmh} km/h` : '…'}</dd></div>
          <div><dt>Arrives</dt><dd>{quote ? clock(quote.arrivesAt) : '…'}</dd></div>
          {quote && quote.late.length > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(quote.late.length, 'order')}</dd></div>}
        </dl>
        <div className="train-foot">
          {(quote?.why || error || failure) && <div className="train-notes">{(quote?.why || error) && <p className="notice" role="alert">{error ?? sentence(quote!.why!)}</p>}<NextTime quote={quote} onChoose={setAt} /><Failed failure={failure} /></div>}
          {quote && !quote.why && loads.length === 0 && <p className="is-empty">The train is empty, so this trip earns nothing and costs {money(quote.cost)}.</p>}
          <LossNote quote={quote} />
          {quote?.perLoad != null && <p className="each"><span>Costs for each load</span> <b>{money(quote.perLoad)}</b></p>}
          <button type="button" className={loads.length ? 'action' : 'plain'} aria-disabled={!canPlan} onClick={plan}>
          {isSending ? 'One moment…' : !quote ? 'Working it out…' : `${loads.length ? 'Plan this trip' : 'Drive empty'} for ${money(quote.cost)}`}
          </button>
        </div>
      </footer>
    </section>
  );
}

/** The next trains that one can still catch. Whoever waits for a later one can take more along. */
function Departures({ isSteam, line, hourAt, open, chosen, closesMs, piles, now, onChoose }: { /** It burns coal, which always costs the same. */ isSteam: boolean; line: Line; hourAt: (at: number) => number; open: readonly number[]; chosen: number | undefined; closesMs: number; piles: readonly Pile[]; now: number; onChoose: (at: number) => void }) {
  const name = useId();
  return (
    <fieldset className="departures">
      <legend>When does it leave?</legend>
      {open.map((d) => {
        const price = isSteam ? undefined : hourText(line, hourAt(d));
        return (
        <label key={d}>
          <input type="radio" name={name} className="sr-only" checked={d === chosen} onChange={() => onChoose(d)} />
          <b>{clock(d)}</b>
          <span>Plan it within {duration(d - closesMs - now)}</span>
          <span className="by-then"><Icon name="warehouse" />{plural(countBy(piles, d - closesMs), 'load')} here by then</span>
          {price && <span className={price.percent < 100 ? 'is-cheap' : price.percent > 100 ? 'is-dear' : undefined}>{price.text}</span>}
        </label>
        );
      })}
    </fieldset>
  );
}
