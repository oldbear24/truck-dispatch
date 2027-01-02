import { type CSSProperties, useId, useState } from 'react';
import { weatherIcon } from '../almanac/almanac';
import { sentence, type WeatherKind } from '../api';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { clock, kilometres, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { type Carrier, type FlightQuote, type Line, type Outlook, planTrip } from './api';
import { paintOf } from './carrier';
import { atGoal, flyBackText, landsOf, needsToWait, outlookText, riskTexts, runwayRisks, troubleAtGoal, waitChoices } from './flightWords';
import './load.css';
import { CrewPart } from './CrewPart';
import { EnergyPart } from './EnergyPart';
import { GoOnPart } from './GoOnPart';
import { Piles } from './Piles';
import type { Paint } from './look';
import { PlanePicture } from './PlanePicture';
import { type Choice, chosenLoads, countBy, countOf, fill, pilesAt, strandedAt } from './store';
import { useQuote } from './useQuote';
import { BusyHours } from './BusyHours';
import { hasTraffic, leavesAt, seen } from './busy';
import { LossNote } from './LossNote';
import { NextTime } from './NextTime';
import { ClosedRunways } from './ClosedRunways';
import { CraneNote } from './CraneNote';
import { isRestInTime } from './twoTrips';
import { WayPart } from './WayPart';
import { lowName } from './words';

interface Props {
  line: Line;
  carrier: Carrier;
  paint: Paint;
  now: number;
  onPlanned: () => void;
}

const tonnes = (kg: number) => `${(kg / 1000).toLocaleString('en-GB', { maximumFractionDigits: 2 })} t`;

/** The plan for a flight: loads and fuel share what the plane can lift, and the weather says how much fuel is wise. All numbers come from the server. */
export function FlightPlan({ line, carrier, paint, now, onPlanned }: Props) {
  const names = useNames();
  const field = useId();
  const [choice, setChoice] = useState<Choice>(new Map());
  /** Null for the least fuel. */
  const [fuelKg, setFuelKg] = useState<number | null>(null);
  /** Null for "as soon as it is loaded". */
  const [at, setAt] = useState<number | null>(null);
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
  /** After bad weather or a fire, it stands at the other airport, and can fly to both stops from there. */
  const isAlternate = carrier.stop !== null && carrier.stop === line.alternate?.id;
  const [to, setTo] = useState<string | null>(null);
  const stop = isAlternate ? line.alternate! : line.stops.find((s) => s.id === carrier.stop);
  /** Where most of the loads there want to go. */
  const first = isAlternate ? line.stops.toSorted((a, b) => countBy(strandedAt(line, carrier.stop!, b.id), 0) - countBy(strandedAt(line, carrier.stop!, a.id), 0))[0] : undefined;
  const goal = isAlternate ? line.stops.find((s) => s.id === to) ?? first : line.stops.find((s) => s.id !== carrier.stop);
  const piles = !stop || !goal ? [] : isAlternate ? strandedAt(line, stop.id, goal.id) : pilesAt(line, stop.id);
  const closesAt = at === null ? Infinity : at - closesMs;
  const loads = chosenLoads(piles, choice, closesAt);
  const wish = { loads, departsAt: at, fuelKg, ...(mode && { mode }), ...(goOn !== null && { goOn }), ...(isAlternate && goal && { to: goal.id }) };
  const { quote, error, isBusy } = useQuote<FlightQuote>(carrier.id, goal ? wish : null, line, tries);
  // Fuel that the weather does not ask for is only dear. The price of it is the difference to the same flight with the least fuel.
  const isTooMuch = quote !== null && !quote.energy && !needsToWait(quote) && quote.fuel.kg > quote.fuel.leastKg;
  const thrifty = useQuote<FlightQuote>(carrier.id, goal && isTooMuch ? { ...wish, fuelKg: null } : null, line);
  const wasted = isTooMuch && thrifty.quote && !thrifty.isBusy && !isBusy ? quote.cost - thrifty.quote.cost : 0;
  if (!stop || !goal || !model?.air) return null;

  const orderOf = new Map(piles.flatMap((p) => [...p.ready, ...p.coming.map((c) => c.id)].map((id) => [id, p.order] as const)));
  const onBoard = loads.map((id) => ({ cargo: orderOf.get(id)!.cargo, tonnes: orderOf.get(id)!.tonnes, isComing: piles.some((p) => p.coming.some((c) => c.id === id)) }));
  const canPlan = quote !== null && !quote.why && !isBusy && !isSending;
  const plan = async () => {
    if (!canPlan) return;
    const order = { ...wish, ...seen(quote) };
    if (await run([order, quote.cost], (key) => planTrip(carrier.id, order, quote.cost, key)) !== undefined) onPlanned();
    else setTries((n) => n + 1);
  };
  const kg = fuelKg ?? quote?.fuel.leastKg ?? 0;
  const freightKg = Math.round(onBoard.reduce((sum, l) => sum + l.tonnes * 1000, 0));
  /** What is left for loads and fuel together. */
  const lifts = quote ? Math.round((quote.weight.most - model.air.emptyTonnes) * 1000) : 0;
  const tooHeavy = Math.max(0, freightKg + kg - lifts);
  /** So much fuel as the loads leave room for, if that is enough to fly. */
  const fits = quote && lifts - freightKg >= quote.fuel.leastKg ? Math.floor((lifts - freightKg) / 10) * 10 : null;
  const last = piles.findLast((p) => countOf(p, choice, closesAt) > 0);
  // Another airport, or its start if that one is closed
  const otherStop = (quote?.elsewhere && line.stops.find((s) => s.id === quote.elsewhere)) || line.alternate;
  const cities = { start: names.city(stop.city), goal: names.city(goal.city), other: otherStop ? names.city(otherStop.city) : 'another city' };
  const back = quote && flyBackText(quote, line.alternate?.id, cities, line.alternate ? names.city(line.alternate.city) : '');
  const trouble = quote && troubleAtGoal(quote);
  const lands = quote ? landsOf(...atGoal(quote)) : 100;
  return (
    <section className="load-train flight-plan" aria-label={`Flight plan for ${lowName(line.kind, carrier)}`} aria-busy={isBusy}>
      <header>
        <h2>Flight plan for {lowName(line.kind, carrier)}</h2>
        <p className="hint">{stop.name} to {goal.name}{!isAlternate && `, ${kilometres(line.meters)}`}</p>
      </header>

      {isAlternate && (
        <fieldset className="stop-choice">
          <legend>Where shall it fly?</legend>
          {line.stops.map((s) => <label key={s.id}><input type="radio" name={field} className="sr-only" checked={s.id === goal.id} onChange={() => { setTo(s.id); setChoice(new Map()); }} /><b>{names.city(s.city)}</b><span>{plural(countBy(strandedAt(line, stop.id, s.id), 0), 'load')} here for it</span></label>)}
        </fieldset>
      )}

      <ClosedRunways line={line} list={quote?.closedRunways} now={now} />

      <TakeOff at={at} soon={at === null ? quote?.departsAt : undefined} now={now} onChange={setAt} />

      <BusyHours line={line} from={stop.id} to={goal.id} leavesAt={quote ? leavesAt(quote) : undefined} comesAt={quote?.comesAt} hasTraffic={hasTraffic(quote)} now={now} />

      <div className="flight-heart">
        <div className="train-stand">
          <PlanePicture paint={paint} loads={onBoard} places={model.maxLoads} tank={kg / model.air.tankKg} />
          {quote && <Lift lifts={lifts} loads={onBoard} kg={kg} leastKg={quote.fuel.leastKg} tankKg={model.air.tankKg} onFuel={setFuelKg} />}
          {quote && tooHeavy > 0 && (
            <div className="fuel-choices too-heavy">
              {fits !== null && <button type="button" className="action" onClick={() => setFuelKg(fits === quote.fuel.leastKg ? null : fits)}>Less fuel, only {fits.toLocaleString('en-GB')} kg</button>}
              {last && <button type="button" className="plain" onClick={() => setChoice(new Map(choice).set(last.order.id, countOf(last, choice, closesAt) - 1))}>Take one load off</button>}
            </div>
          )}
          {quote && (
            <div className="fuel-choices" role="group" aria-label="Fuel for waiting">
              <button type="button" className="plain" aria-pressed={kg === quote.fuel.leastKg} onClick={() => setFuelKg(null)}>Least fuel</button>
              {waitChoices(quote.fuel, model.air.tankKg).map((m) => {
                const more = Math.round(quote.fuel.leastKg + m * quote.fuel.kgPerMinute);
                return <button key={m} type="button" className="plain" aria-pressed={kg === more} onClick={() => setFuelKg(more)}>Can wait {m} min</button>;
              })}
            </div>
          )}
        </div>
        {quote && (
          <div className="sky">
            <div className="outlooks">
              <Weather city={cities.start} when="at the take-off" outlook={quote.weather.start} />
              <Weather city={cities.goal} when="at the landing" outlook={quote.weather.goal} isBad={trouble !== null && trouble.chance >= 50} />
            </div>
            {quote && needsToWait(quote) && (
              <div className="lands" role="img" aria-label={`It lands in ${cities.goal} in ${lands} of 100 flights`}>
                <div><i style={{ width: `${lands}%` }} /></div>
                <span><b>{lands}</b> of 100 land in {cities.goal}</span><span><b>{100 - lands}</b> in {cities.other}</span>
              </div>
            )}
            <div aria-live="polite">{back && <p>{back}</p>}{wasted > 0 && <p className="is-bad">You pay {money(wasted)} for fuel that it {runwayRisks(quote).length ? 'hardly ever needs' : 'does not need'}.</p>}{riskTexts(quote, cities).map((r) => <p key={r.text} className={r.isBad ? 'is-bad' : undefined}>{r.text}</p>)}</div>
          </div>
        )}
      </div>

      <Piles stop={stop} piles={piles} closesAt={closesAt} choice={choice} free={model.maxLoads - loads.length} late={quote?.late ?? []} kind={line.kind} hasRoom={(o) => loads.length < model.maxLoads && freightKg + kg + o.tonnes * 1000 <= lifts} isRestInTime={(o) => isRestInTime(o, line.trips, quote?.arrivesAt, o.dueAt)} onChange={setChoice}
        onFill={() => setChoice(fill(piles, { maxLoads: model.maxLoads, maxTonnes: (lifts - kg) / 1000, emptyTonnes: 0 }, closesAt))} />

      <CraneNote line={line} from={carrier.stop} own={quote?.ownCrane} />

      <WayPart line={line} quote={quote} onMode={setMode} />

      <CrewPart quote={quote} seats={carrier.crew} />

      <EnergyPart line={line} energy={quote?.energy} effects={quote?.effects} />

      {!!quote?.bonus && <p className="bonus">Customers pay {money(quote.bonus)} more for these loads, because {lowName(line.kind, carrier)} brings them.</p>}

      <GoOnPart line={line} quote={quote} onChange={setGoOn} />

      <footer className="train-bill">
        <dl>
          <div><dt>Takes off</dt><dd>{quote ? clock(leavesAt(quote)) : '…'}</dd></div>
          <div><dt>Is there</dt><dd>{quote ? clock(quote.arrivesAt) : '…'}</dd></div>
          {quote && quote.late.length > 0 && <div><dt>Late</dt><dd className="is-bad">{plural(quote.late.length, 'order')}</dd></div>}
        </dl>
        <div className="train-foot">
          {(quote?.why || error || failure) && <div className="train-notes">{(quote?.why || error) && <p className="notice" role="alert">{error ?? sentence(quote!.why!)}</p>}<NextTime quote={quote} onChoose={setAt} /><Failed failure={failure} /></div>}
          {quote && !quote.why && loads.length === 0 && <p className="is-empty">Nothing is on board, so this flight earns nothing and costs {money(quote.cost)}.</p>}
          <LossNote quote={quote} />
          {quote?.perLoad != null && <p className="each"><span>Costs for each load</span> <b>{money(quote.perLoad)}</b></p>}
          <button type="button" className={loads.length ? 'action' : 'plain'} aria-disabled={!canPlan} onClick={plan}>{isSending ? 'One moment…' : !quote ? 'Working it out…' : `${loads.length ? 'Ready for take-off' : 'Fly empty'}, ${money(quote.cost)}`}</button>
        </div>
      </footer>
    </section>
  );
}

/** One bar for everything that the plane can lift: the loads from the left and the fuel from the right. The edge of the fuel can be moved. */
function Lift({ lifts, loads, kg, leastKg, tankKg, onFuel }: { lifts: number; loads: readonly { cargo: string; tonnes: number; isComing: boolean }[]; kg: number; leastKg: number; tankKg: number; onFuel: (kg: number | null) => void }) {
  const freight = loads.reduce((sum, l) => sum + l.tonnes * 1000, 0);
  const free = Math.round(lifts - freight - kg);
  const share = (n: number) => `${(n / lifts) * 100}%`;
  let before = 0;
  return (
    <div className={free < 0 ? 'lift is-over' : 'lift'}>
      <div className="lift-words">
        <span><b>{tonnes(freight)}</b> loads</span>
        <span className={free < 0 ? 'is-bad' : undefined}>{free < 0 ? <><b>{tonnes(-free)}</b> too heavy</> : <><b>{tonnes(free)}</b> still free</>}</span>
        <span><b>{kg.toLocaleString('en-GB')} kg</b> fuel</span>
      </div>
      <div className="lift-bar">
        {loads.map((l, i) => { const left = before; before += l.tonnes * 1000; return <i key={i} className={l.isComing ? 'is-coming' : undefined} style={{ left: share(left), width: share(l.tonnes * 1000), '--cargo': paintOf(l.cargo) } as CSSProperties} />; })}
        <i className="is-fuel" style={{ width: share(kg) }}><i style={{ width: `${(leastKg / Math.max(1, kg)) * 100}%` }} /></i>
        <input type="range" dir="rtl" aria-label="Fuel in kg" min={0} max={lifts} step={10} value={kg} aria-valuetext={`${kg} kg`} onChange={(e) => { const n = Math.max(leastKg, Math.min(tankKg, Number(e.target.value))); onFuel(n === leastKg ? null : n); }} />
      </div>
      <p className="hint">Loads and fuel share {tonnes(lifts)}. The dark part of the fuel is the least: the way, and the reserve for another airport.</p>
    </div>
  );
}

function Weather({ city, when, outlook, isBad = false }: { city: string; when: string; outlook: Outlook; isBad?: boolean }) {
  const { name, sure } = outlookText(outlook);
  return (
    <div className={isBad ? 'outlook is-bad' : 'outlook'}>
      <Icon name={weatherIcon[outlook.kind as WeatherKind] ?? 'clouds'} />
      <div><b>{name}</b><span>{city}, {when}</span><small>{sure}</small></div>
    </div>
  );
}

const two = (n: number) => String(n).padStart(2, '0');
const toField = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };

/** A plane has no fixed times: it leaves as soon as it is loaded, or when the player says. */
function TakeOff({ at, soon, now, onChange }: { at: number | null; soon: number | undefined; now: number; onChange: (at: number | null) => void }) {
  const name = useId();
  return (
    <fieldset className="departures take-off">
      <legend>When does it take off?</legend>
      <label><input type="radio" name={name} className="sr-only" checked={at === null} onChange={() => onChange(null)} /><b>As soon as it is loaded</b><span>{soon === undefined ? 'After the last load is there' : `At ${clock(soon)}`}</span></label>
      <label>
        <input type="radio" name={name} className="sr-only" checked={at !== null} onChange={() => onChange(Math.ceil((now + 60 * 60_000) / (15 * 60_000)) * 15 * 60_000)} /><b>At another time</b>
        {at === null ? <span>For better weather, or for more loads</span> : <input type="datetime-local" aria-label="Time of the take-off" value={toField(at)} onChange={(e) => { const t = new Date(e.target.value).getTime(); if (!Number.isNaN(t)) onChange(t); }} />}
      </label>
    </fieldset>
  );
}
