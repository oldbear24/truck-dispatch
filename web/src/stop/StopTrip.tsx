import { useState } from 'react';
import { getStopPlan, keepDriving, type StopChoice, stopTrip, type Truck } from '../api';
import { useCityName, useNames } from '../cities';
import { Dialog } from '../Dialog';
import { Failed } from '../Failed';
import { clock, duration, kilometres, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { listText, tripEnds } from '../names';
import { nextLoads } from '../fleet';
import { isGivenUp } from '../legs';
import { stopLines } from '../road/stops';
import { feeText } from '../plan/fees';
import { Bill, missing } from '../shop/Bill';
import { stopsEarlyText } from './later';
import './stop.css';

interface Props { truck: Truck; balance: number | null; now: number }

/** Whether there is something to stop: the truck is on its way, and has not been told to stop already. */
const canAsk = ({ trip, own }: Truck, now: number) => own !== null && trip !== null && now < trip.arrivesAt && !trip.stopsAt && !isGivenUp(trip);

/** The button on a card of a vehicle, and the question before anything happens. */
export function StopTrip(props: Props) {
  const [isOpen, setIsOpen] = useState(false);
  if (props.truck.trip?.stopsAt?.choice === 'later' && props.truck.own) return <KeepDriving truck={props.truck} />;
  if (!canAsk(props.truck, props.now)) return null;
  return (
    <>
      <button type="button" className="plain" onClick={() => setIsOpen(true)}>Stop this trip</button>
      {isOpen && <StopDialog {...props} onClose={() => setIsOpen(false)} />}
    </>
  );
}

/** Somebody who only wanted to wait with the load can still change that. */
function KeepDriving({ truck }: { truck: Truck }) {
  const { run, isBusy, failure } = useDecision(`stop-${truck.id}`);
  const { stopsAt } = truck.trip!;
  return (
    <>
      <button type="button" className="plain" aria-disabled={isBusy} onClick={() => run(['driveOn', truck.trip!.id, stopsAt!.at], (key) => keepDriving(truck.id, stopsAt!, key))}>{isBusy ? 'One moment…' : 'Do not stop'}</button>
      <Failed failure={failure} />
    </>
  );
}

/** Where the truck stops and when, what happens to its loads, and what it costs. */
export function StopDialog({ truck, balance, now, onClose }: Props & { onClose: () => void }) {
  const cityName = useCityName();
  const { data: plan, error, reload } = useLoaded(() => getStopPlan(truck.id), truck.trip?.segments);
  const { run, isBusy, failure } = useDecision(`stop-${truck.id}`);
  const [id, setId] = useState<StopChoice['id'] | null>(null);
  const { name } = truck;
  const choices = plan?.choices ?? [];
  const chosen = choices.find((c) => c.id === id) ?? choices[0];
  const lacks = missing(chosen?.price ?? null, balance);
  // The load that it was going to fetch is the first one, and it is not among the next ones.
  const fee = chosen && feeText(chosen, (id) => cityName(nextLoads(truck).find((l) => l.freightId === id)?.to ?? truck.trip!.to));
  // Whoever gives the load up does not stop at the road, but where the load goes then.
  const goal = !plan || !chosen ? null : chosen.id === 'giveUp' ? { icon: 'warehouse' as const, name: cityName(chosen.giveUpCity!), detail: `${kilometres(chosen.giveUpMeters!)} from here`, at: chosen.arrivesAt! }
    : { icon: 'parking' as const, name: plan.stop ? stopLines(plan.stop)[0] : cityName(plan.city!), detail: plan.stop && stopLines(plan.stop)[1], at: plan.stopsAt ?? now };
  const send = async () => {
    if (!chosen || isBusy) return;
    if (await run([chosen.id, plan!.stop?.id, plan!.city, chosen.price], (key) => stopTrip(truck.id, chosen.id, plan!, chosen.price, key)) !== undefined) onClose();
    else reload(); // it may have driven past the stop by now
  };
  return (
    <Dialog title={`Stop ${name}?`} className="stop-dialog" isHeld={isBusy} onClose={onClose}>
      {!plan && !error && <p className="hint" role="status">Looking for the next place to stop…</p>}
      {error && <p className="notice" role="alert">{error.message}</p>}
      {plan?.why && <p>{plan.why}{plan.freeAt != null && plan.freeAt > now && ` It is free at ${clock(plan.freeAt)}, in ${duration(plan.freeAt - now)}.`}</p>}
      {chosen && goal && (
        <>
          <p className="stop-where">
            <Icon name={goal.icon} />
            <span><b>{goal.name}</b>{goal.detail && <small>{goal.detail}</small>}</span>
            <span>{goal.at > now ? <><b>{clock(goal.at)}</b><small>in {duration(goal.at - now)}</small></> : <b>Now</b>}</span>
          </p>
          {choices.some((c) => c.id !== 'stop') ? (
            <fieldset className="stop-choices">
              <legend>What happens to the load</legend>
              {choices.map((c) => <Choice key={c.id} choice={c} truck={truck} isChecked={c === chosen} onChoose={() => setId(c.id)} />)}
            </fieldset>
          ) : <p>{chosen.parts.load ? `The load to ${cityName(truck.trip!.to)} goes back to the market, for ${money(chosen.parts.load)}.` : `${name} ends its trip there. You pay only for the km that it has driven.`} {chosen.parts.load ? name : 'It'} waits there as long as you like, and that costs nothing. This is final.</p>}
          {plan!.looksLater && <p className="hint">{stopsEarlyText(plan!.looksLater, now)}</p>}
          <NextLoads truck={truck} chosen={chosen} />
          {fee && <p className="hint">{fee}</p>}
          <Bill what="It costs" price={chosen.price} balance={balance} />
          {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
        </>
      )}
      <Failed failure={failure} />
      <div className="buttons">
        {chosen && <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={() => { if (lacks === 0) send(); }}>{isBusy ? 'One moment…' : `${chosen.id === 'giveUp' ? 'Give the load up' : 'Stop there'}${chosen.price ? ` for ${money(chosen.price)}` : ''}`}</button>}
        <button type="button" className={chosen ? 'plain' : 'action'} disabled={isBusy} onClick={onClose}>Keep driving</button>
      </div>
    </Dialog>
  );
}

function Choice({ choice: { id, price, giveUpCity }, truck: { name, trip }, isChecked, onChoose }: { choice: StopChoice; truck: Truck; isChecked: boolean; onChoose: () => void }) {
  const cityName = useCityName();
  return (
    <label>
      <input type="radio" name="stop-choice" className="sr-only" checked={isChecked} onChange={onChoose} />
      <b>{id === 'later' ? 'Drive on later' : 'Give the load up'}</b>
      <b>{price ? money(price) : 'Free'}</b>
      <small>{id === 'later'
        ? `It stays on the truck. You still have to deliver it by ${clock(trip!.dueAt!)}. You can change your mind until it is there.`
        : `${name} ${giveUpCity === trip!.to ? `still unloads it in ${cityName(giveUpCity)}, because that is the nearest city` : `takes it to ${cityName(giveUpCity!)} instead and unloads it there`}. The customer pays nothing. This is final.`}</small>
    </label>
  );
}

/** What is booked after this trip goes back, or it only begins later. */
function NextLoads({ truck, chosen }: { truck: Truck; chosen: StopChoice }) {
  const names = useNames();
  const loads = nextLoads(truck);
  if (!loads.length) return null;
  const what = `${loads.length === 1 ? 'The next load' : 'The next loads'} to ${listText(loads.map((l) => tripEnds(names, l).to.name))}`;
  return <p className="hint">{what} {chosen.id === 'later' ? `${loads.length === 1 ? 'stays and starts' : 'stay and start'} later.` : `${loads.length === 1 ? 'goes' : 'go'} back to the market${chosen.parts.next ? `, for ${money(chosen.parts.next)}` : ''}.`}</p>;
}
