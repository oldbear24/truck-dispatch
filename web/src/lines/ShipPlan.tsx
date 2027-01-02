import { useId, useState } from 'react';
import { weatherIcon } from '../almanac/almanac';
import { sentence } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { type Carrier, type Line, planTrip, type ShipQuote } from './api';
import { BusyHours } from './BusyHours';
import { hasTraffic, leavesAt, seen } from './busy';
import { CraneNote } from './CraneNote';
import { CrewPart } from './CrewPart';
import { EnergyPart } from './EnergyPart';
import { GoOnPart } from './GoOnPart';
import './load.css';
import type { Paint } from './look';
import { LossNote } from './LossNote';
import { NextTime } from './NextTime';
import { Piles } from './Piles';
import type { SeaLine, Storm } from './seaApi';
import { highest, iceText, inStormOrder, isStormFor, metres, optionText, seaName, seaRisks, seaText, skyOf, stormName, stormText, windText } from './seaWords';
import './ship.css';
import { ShipPicture } from './ShipPicture';
import { type Choice, chosenLoads, countBy, fill, type Pile, pilesAt } from './store';
import { isRestInTime } from './twoTrips';
import { useQuote } from './useQuote';
import { WayPart } from './WayPart';
import { lowName } from './words';

interface Props { line: Line; carrier: Carrier; paint: Paint; now: number; onPlanned: () => void }

/** The plan for a ship: when it leaves, and what it does when a storm is on its way. All numbers come from the server. */
export function ShipPlan({ line, carrier, paint, now, onPlanned }: Props) {
  const names = useNames();
  const [choice, setChoice] = useState<Choice>(new Map());
  /** Counted from today. */
  const [day, setDay] = useState(0);
  /** In litres. Null for the least. */
  const [fuel, setFuel] = useState<number | null>(null);
  /** The choice for the speed. Null for the usual one. */
  const [mode, setMode] = useState<string | null>(null);
  /** What it does in a storm. Null for what the server does without an answer. */
  const [storm, setStorm] = useState<Storm | null>(null);
  const [goOn, setGoOn] = useState<boolean | null>(null);
  /** After a refusal, the plan is worked out again, because others can have been quicker. */
  const [tries, setTries] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const { run, isBusy: isSending, failure } = useDecision(`line-trip-${carrier.id}`);
  const model = line.models.find((m) => m.id === carrier.model);
  const closesMs = carrier.closesMs ?? line.closesMs;
  const stop = line.stops.find((s) => s.id === carrier.stop);
  const goal = line.stops.find((s) => s.id !== carrier.stop);
  const { sea } = line;
  const days = sea ? [sea.today, ...sea.next] : [];
  const startsAt = days[day]?.startsAt;
  // A little after the day has begun, and in whole minutes, as for a boat.
  const departsAt = at !== null && at - closesMs > now ? at : day > 0 && startsAt !== undefined ? Math.ceil(Math.max(startsAt, now + closesMs) / 60_000 + 1) * 60_000 : null;
  const piles = stop ? pilesAt(line, stop.id) : [];
  const closesAt = departsAt === null ? Infinity : departsAt - closesMs;
  const loads = chosenLoads(piles, choice, closesAt);
  const wish = { loads, departsAt, ...(mode && { mode }), ...(storm && { storm }), ...(goOn !== null && { goOn }), ...(line.energy && { fuel }) };
  const { quote, error, isBusy } = useQuote<ShipQuote>(carrier.id, goal ? wish : null, line, tries);
  if (!stop || !goal || !model || !sea) return null;

  const orderOf = new Map(piles.flatMap((p) => [...p.ready, ...p.coming.map((c) => c.id)].map((id) => [id, p.order] as const)));
  const onBoard = loads.map((id) => ({ cargo: orderOf.get(id)!.cargo, isComing: piles.some((p) => p.coming.some((c) => c.id === id)) }));
  const tonnes = Math.round(loads.reduce((sum, id) => sum + orderOf.get(id)!.tonnes, 0) * 10) / 10;
  const most = model.maxTonnes;
  const canPlan = quote !== null && !quote.why && !isBusy && !isSending;
  const plan = async () => {
    if (!canPlan) return;
    const order = { ...wish, ...seen(quote) };
    if (await run([order, quote.cost], (key) => planTrip(carrier.id, order, quote.cost, key)) !== undefined) onPlanned();
    else setTries((n) => n + 1);
  };
  const fillAll = () => setChoice(fill(piles, { maxLoads: model.maxLoads, maxTonnes: most, emptyTonnes: 0 }, closesAt));
  const ice = iceText(quote?.sea?.ice);
  return (
    <section className="load-train boat-plan ship-plan" aria-label={`Load ${lowName(line.kind, carrier)}`} aria-busy={isBusy}>
      <header>
        <h2>Load {lowName(line.kind, carrier)}</h2>
        <p className="hint">{names.city(stop.city)}, {stop.name} to {names.city(goal.city)}, {goal.name}. {kilometres(quote?.sea?.meters ?? line.meters)}{quote?.sea?.way === 'sheltered' && ', behind the islands'}</p>
      </header>

      <SeaDays sea={sea} mostWaves={model.sea?.mostWaves} chosen={day} piles={piles} closesMs={closesMs} onChoose={(d) => { setDay(d); setAt(null); }} />

      {quote?.sea?.isStorm && quote.sea.options.length > 0 && (
        <fieldset className="nights storm-ways">
          <legend>What does it do in the storm?</legend>
          <p className="hint">{stormText(quote.sea)}</p>
          {inStormOrder(quote.sea.options).map((o) => (
            <label key={o.id} className={o.why ? 'is-off' : undefined}>
              <input type="radio" name={`storm-${carrier.id}`} className="sr-only" checked={quote.sea!.storm === o.id} disabled={o.why !== null} onChange={() => setStorm(o.id)} />
              <b>{stormName(o.id)}, {money(o.cost)}</b>
              <small>{o.why ? sentence(o.why) : optionText(o)}</small>
            </label>
          ))}
        </fieldset>
      )}

      <BusyHours line={line} from={stop.id} to={goal.id} leavesAt={quote ? leavesAt(quote) : undefined} comesAt={quote?.comesAt} hasTraffic={hasTraffic(quote)} now={now} />

      <div className="flight-heart">
        <div className="train-stand">
          <ShipPicture paint={paint} loads={onBoard} places={model.maxLoads} waves={quote?.sea?.waves ?? highest(days[day]!)?.waves ?? 0} />
          <div className="train-scale">
            <span><b>{loads.length}</b> {loads.length === 1 ? 'load' : 'loads'}</span>
            <div className="scale" role="meter" aria-label="Places" aria-valuemin={0} aria-valuemax={model.maxLoads} aria-valuenow={loads.length} aria-valuetext={`${loads.length} of ${model.maxLoads} places`}>
              <i style={{ width: `${Math.min(100, (loads.length / model.maxLoads) * 100)}%` }} />
            </div>
            <span className={tonnes > most ? 'is-bad' : undefined}><b>{tonnes.toLocaleString('en-GB')} t</b> of {most.toLocaleString('en-GB')} t</span>
          </div>
          <div className="fuel-choices">
            <button type="button" className="plain" onClick={fillAll}>As much as it can carry</button>
          </div>
        </div>
        <div className="sky river-words" aria-live="polite">
          <h3>On the way</h3>
          {quote?.sea && <p>{quote.sea.waves > 0 ? `${seaText(quote.sea.waves)} on its way, up to ${metres(quote.sea.waves)}.` : 'The sea is calm on its way.'}{quote.sea.pilot > 0 && ` The pilot behind the islands costs ${money(quote.sea.pilot)}, and that is in the price.`}</p>}
          {ice && <p>{ice}</p>}
          {seaRisks(quote?.risks).map((r) => <p key={r.text} className={r.isBad ? 'is-bad' : undefined}>{r.text}</p>)}
        </div>
      </div>

      <Piles stop={stop} piles={piles} closesAt={closesAt} choice={choice} free={model.maxLoads - loads.length} late={quote?.late ?? []} kind={line.kind} hasRoom={(o) => loads.length < model.maxLoads && tonnes + o.tonnes <= most} next={{ loads: model.maxLoads, tonnes: most }} isRestInTime={(o) => isRestInTime(o, line.trips, quote?.arrivesAt, o.dueAt)} onChange={setChoice} onFill={fillAll} />

      <CraneNote line={line} from={carrier.stop} own={quote?.ownCrane} />

      <WayPart line={line} quote={quote} onMode={setMode} />

      <CrewPart quote={quote} seats={carrier.crew} />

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

/** The sea today and on the next two days, beside each other: leave now, or wait for a better day? */
function SeaDays({ sea, mostWaves, chosen, piles, closesMs, onChoose }: { sea: SeaLine; mostWaves: number | undefined; chosen: number; piles: readonly Pile[]; closesMs: number; onChoose: (day: number) => void }) {
  const name = useId();
  return (
    <fieldset className="departures sea-days">
      <legend>The sea. When does it leave?</legend>
      {[sea.today, ...sea.next].map((d, i) => {
        const worst = highest(d);
        const isStorm = mostWaves !== undefined && worst !== undefined && isStormFor(worst.waves, mostWaves);
        return (
          <label key={d.day} className={isStorm ? 'is-storm' : undefined}>
            <input type="radio" name={name} className="sr-only" checked={chosen === i} onChange={() => onChoose(i)} />
            <span>{i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `In ${i} game days`}{i > 0 && `, from ${clock(d.startsAt)}`}</span>
            <b>{worst ? <><Icon name={weatherIcon[isStorm ? 'storm' : skyOf(worst.sky)]} />{metres(worst.waves)}</> : '…'}</b>
            {worst && <span>{isStorm ? 'A storm for your ship' : seaText(worst.waves)}, {seaName(worst.id)}</span>}
            {worst && <small>Wind of {worst.windKmh} km/h {windText(worst.windFrom)}.{d.sure === 'now' ? '' : d.sure === 'tomorrow' ? ' This is right on 9 of 10 days.' : ' This is right on 6 of 10 days.'}</small>}
            <span className="by-then"><Icon name="warehouse" />{i === 0 ? `${plural(countBy(piles, Infinity), 'load')} here or on the way` : `${plural(countBy(piles, d.startsAt - closesMs), 'load')} here by then`}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
