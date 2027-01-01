import { useId, useState } from 'react';
import { sentence } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { Icon } from '../Icon';
import { type BoatQuote, type Carrier, type Line, type LineWater, planTrip } from './api';
import { BoatPicture } from './BoatPicture';
import './load.css';
import { CrewPart } from './CrewPart';
import { EnergyPart } from './EnergyPart';
import { GoOnPart } from './GoOnPart';
import { Piles } from './Piles';
import type { Paint } from './look';
import { type Choice, chosenLoads, countBy, fill, type Pile, pilesAt } from './store';
import { useQuote } from './useQuote';
import { BusyHours } from './BusyHours';
import { hasTraffic, leavesAt, seen } from './busy';
import { LossNote } from './LossNote';
import { NextTime } from './NextTime';
import { CraneNote } from './CraneNote';
import { isRestInTime } from './twoTrips';
import { WayPart } from './WayPart';
import { becauseText, changeText, lastToLeave, levelName, mostOn, needs, riverTexts, sureText } from './waterWords';
import { lowName } from './words';

interface Props {
  line: Line;
  carrier: Carrier;
  paint: Paint;
  now: number;
  onPlanned: () => void;
}

/** The plan for a boat: each load lets it lie deeper, and the river decides how deep it may. All numbers come from the server. */
export function BoatPlan({ line, carrier, paint, now, onPlanned }: Props) {
  const names = useNames();
  const [choice, setChoice] = useState<Choice>(new Map());
  /** Counted from today. */
  const [day, setDay] = useState(0);
  /** In litres. Null for the least. */
  const [fuel, setFuel] = useState<number | null>(null);
  const [atAnchor, setAtAnchor] = useState(false);
  /** The choice for the way. Null for the usual one. */
  const [mode, setMode] = useState<string | null>(null);
  /** Whether hired trucks go on at the goal. Null for the choice of the last time. */
  const [goOn, setGoOn] = useState<boolean | null>(null);
  /** After a refusal, the plan is worked out again, because others can have been quicker. */
  const [tries, setTries] = useState(0);
  /** A free time that the server has offered, instead of the beginning of a day. */
  const [at, setAt] = useState<number | null>(null);
  const { run, isBusy: isSending, failure } = useDecision(`line-trip-${carrier.id}`);
  const model = line.models.find((m) => m.id === carrier.model);
  // With an own crane, it is loaded sooner, so there is more time to plan.
  const closesMs = carrier.closesMs ?? line.closesMs;
  const stop = line.stops.find((s) => s.id === carrier.stop);
  const goal = line.stops.find((s) => s.id !== carrier.stop);
  const { water } = line;
  const days = water ? [water.today, ...water.next] : [];
  const startsAt = days[day]?.startsAt;
  // A little after the day has begun, so that it is surely the water of that day. In whole minutes, so the plan is not asked for again with each second.
  const departsAt = at !== null && at - closesMs > now ? at : day > 0 && startsAt !== undefined ? Math.ceil(Math.max(startsAt, now + closesMs) / 60_000 + 1) * 60_000 : null;
  const piles = stop ? pilesAt(line, stop.id) : [];
  const closesAt = departsAt === null ? Infinity : departsAt - closesMs;
  const loads = chosenLoads(piles, choice, closesAt);
  const wish = { loads, departsAt, ...(mode && { mode }), ...(goOn !== null && { goOn }), ...(line.energy && { fuel }), ...(carrier.crew && { atAnchor }) };
  // The player sees both ways through the night side by side. Each has its own question, so no answer ever stands at the other one.
  const sails = useQuote<BoatQuote>(carrier.id, goal ? { ...wish, ...(carrier.crew && { atAnchor: false }) } : null, line, tries);
  const sleeps = useQuote<BoatQuote>(carrier.id, goal && carrier.crew ? { ...wish, atAnchor: true } : null, line, tries);
  const { quote, error, isBusy } = atAnchor ? sleeps : sails;
  if (!stop || !goal || !model?.water || !water) return null;

  const orderOf = new Map(piles.flatMap((p) => [...p.ready, ...p.coming.map((c) => c.id)].map((id) => [id, p.order] as const)));
  const onBoard = loads.map((id) => ({ cargo: orderOf.get(id)!.cargo, isComing: piles.some((p) => p.coming.some((c) => c.id === id)) }));
  const start = quote?.water?.start ?? days[day]!;
  const tonnes = Math.round(loads.reduce((sum, id) => sum + orderOf.get(id)!.tonnes, 0) * 10) / 10;
  const most = mostOn(start, model.id);
  const isDeep = tonnes > most;
  const canPlan = quote !== null && !quote.why && !isBusy && !isSending;
  const plan = async () => {
    if (!canPlan) return;
    const order = { ...wish, ...seen(quote) };
    if (await run([order, quote.cost], (key) => planTrip(carrier.id, order, quote.cost, key)) !== undefined) onPlanned();
    else setTries((n) => n + 1);
  };
  const fillTo = (maxTonnes: number) => setChoice(fill(piles, { maxLoads: model.maxLoads, maxTonnes, emptyTonnes: 0 }, closesAt));
  const safe = quote?.water?.safeTonnes;
  return (
    <section className="load-train boat-plan" aria-label={`Load ${lowName(line.kind, carrier)}`} aria-busy={isBusy}>
      <header>
        <h2>Load {lowName(line.kind, carrier)}</h2>
        <p className="hint">{names.city(stop.city)}, {stop.name} to {names.city(goal.city)}, {goal.name}. {kilometres(line.meters)}, {line.stops[0] === stop ? 'with the current' : 'against the current'}</p>
      </header>

      <Days water={water} model={model.id} chosen={day} piles={piles} closesMs={closesMs} now={now} onChoose={(d) => { setDay(d); setAt(null); }} />

      <BusyHours line={line} from={stop.id} to={goal.id} leavesAt={quote ? leavesAt(quote) : undefined} comesAt={quote?.comesAt} hasTraffic={hasTraffic(quote)} now={now} />

      <div className="flight-heart">
        <div className="train-stand">
          <BoatPicture paint={paint} loads={onBoard} places={model.maxLoads} needsCm={quote?.water?.needsCm ?? needs(tonnes, model.water)} levelCm={start.cm} />
          <div className="train-scale">
            <span><b>{loads.length}</b> {loads.length === 1 ? 'load' : 'loads'}</span>
            <div className={isDeep ? 'scale is-over' : 'scale'} role="meter" aria-label="Weight" aria-valuemin={0} aria-valuemax={most} aria-valuenow={Math.min(most, tonnes)} aria-valuetext={`${tonnes} t of ${most} t`}>
              <i style={{ width: `${Math.min(100, (tonnes / most) * 100)}%` }} />
            </div>
            <span className={isDeep ? 'is-bad' : undefined}><b>{tonnes.toLocaleString('en-GB')} t</b> of {most.toLocaleString('en-GB')} t</span>
          </div>
          <div className="fuel-choices">
            <button type="button" className="plain" onClick={() => fillTo(most)}>As much as the water carries</button>
            {safe !== undefined && safe < most && <button type="button" className="plain" onClick={() => fillTo(safe)}>Only {safe.toLocaleString('en-GB')} t, always safe</button>}
          </div>
        </div>
        <div className="sky river-words" aria-live="polite">
          <h3>On the way</h3>
          {!!water.keelCm && <p>{water.keelCm} cm stay free below the keel, and that is in all numbers here.</p>}
          {quote?.water && <p><Link to={{ panel: 'map', water: line.id, carrier: carrier.id, needs: quote.water.needsCm }}>Show the river on the map</Link></p>}
          {quote && riverTexts(quote.risks, water, quote.water, tonnes).map((r) => <p key={r.text} className={r.isBad ? 'is-bad' : undefined}>{r.text}</p>)}
        </div>
      </div>

      <Piles stop={stop} piles={piles} closesAt={closesAt} choice={choice} free={model.maxLoads - loads.length} late={quote?.late ?? []} kind={line.kind} hasRoom={(o) => loads.length < model.maxLoads && tonnes + o.tonnes <= most} next={{ loads: model.maxLoads, tonnes: most }} isRestInTime={(o) => isRestInTime(o, line.trips, quote?.arrivesAt, o.dueAt, atAnchor)} onChange={setChoice} onFill={() => fillTo(most)} />

      <CraneNote line={line} from={carrier.stop} own={quote?.ownCrane} />

      <WayPart line={line} quote={quote} onMode={setMode} />

      <CrewPart quote={quote} seats={carrier.crew} night={{ atAnchor, other: (atAnchor ? sails : sleeps).quote, onChange: setAtAnchor }} />

      <EnergyPart line={line} energy={quote?.energy} effects={quote?.effects} fuel={fuel} onFuel={setFuel} />

      {!!quote?.bonus && <p className="bonus">Customers pay {money(quote.bonus)} more for these loads, because {lowName(line.kind, carrier)} brings them.</p>}

      <GoOnPart line={line} quote={quote} onChange={setGoOn} />

      <footer className="train-bill">
        <dl>
          <div><dt>Leaves</dt><dd>{quote ? clock(leavesAt(quote)) : '…'}</dd></div>
          <div><dt>Arrives</dt><dd>{quote ? clock(quote.arrivesAt) : '…'}</dd></div>
          {quote && quote.late.length > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(quote.late.length, 'order')}</dd></div>}
        </dl>
        <div className="train-foot">
          {(quote?.why || error || failure) && <div className="train-notes">{(quote?.why || error) && <p className="notice" role="alert">{error ?? sentence(quote!.why!)}</p>}<NextTime quote={quote} onChoose={setAt} /><Failed failure={failure} /></div>}
          {quote && !quote.why && loads.length === 0 && <p className="is-empty">Nothing is on board, so this trip earns nothing and costs {money(quote.cost)}.</p>}
          <LossNote quote={quote} />
          {quote?.perLoad != null && <p className="each"><span>Costs for each load</span> <b>{money(quote.perLoad)}</b></p>}
          <button type="button" className={loads.length ? 'action' : 'plain'} aria-disabled={!canPlan} onClick={plan}>{isSending ? 'One moment…' : !quote ? 'Working it out…' : `${loads.length ? 'Start this trip' : 'Go empty'}, ${money(quote.cost)}`}</button>
        </div>
      </footer>
    </section>
  );
}

/** The river today and on the next days, beside each other: leave now with less, or wait for more water? */
function Days({ water, model, chosen, piles, closesMs, now, onChoose }: { water: LineWater; model: string; chosen: number; piles: readonly Pile[]; closesMs: number; now: number; onChoose: (day: number) => void }) {
  const name = useId();
  const all = [water.today, ...water.next];
  const highest = Math.max(...all.map((w) => w.cm));
  const last = lastToLeave(water, now);
  return (
    <fieldset className="departures water-days">
      <legend>The water of the river. When does it leave?</legend>
      {all.map((w, i) => {
        const canLeave = i === 0 || (w.startsAt !== undefined && w.startsAt < last);
        return (
          <label key={w.day} className={`is-${w.level}${canLeave ? '' : ' is-off'}`}>
            <input type="radio" name={name} className="sr-only" checked={chosen === i} disabled={!canLeave} onChange={() => onChoose(i)} />
            <i className="level"><i style={{ height: `${(w.cm / highest) * 100}%` }} /></i>
            <span>{i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `In ${i} game days`}{i > 0 && w.startsAt !== undefined && `, from ${clock(w.startsAt)}`}</span>
            <b>{mostOn(w, model).toLocaleString('en-GB')} t</b>
            <span>{levelName[w.level]}, {w.cm} cm{i > 0 && `, ${changeText(w.cm, water.today.cm)}`}</span>
            <small>{[becauseText(w), sureText(w)].filter(Boolean).join(' ')}</small>
            {canLeave && <span className="by-then"><Icon name="warehouse" />{i === 0 ? `${plural(countBy(piles, Infinity), 'load')} here or on the way` : `${plural(countBy(piles, w.startsAt! - closesMs), 'load')} here by then`}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}
