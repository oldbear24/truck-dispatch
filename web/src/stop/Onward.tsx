import { useState } from 'react';
import { getOnward, sendOnward, type Truck } from '../api';
import { useCityName } from '../cities';
import { Dialog } from '../Dialog';
import { Failed } from '../Failed';
import { clock, duration, kilometres, money } from '../format';
import { metersAhead } from '../legs';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { listText, tripEnds } from '../names';
import { useNames } from '../cities';
import { nextLoads } from '../fleet';
import { Due } from '../panels/Money';
import { Bill, missing } from '../shop/Bill';
import './stop.css';

export type OnwardKind = 'goOn' | 'giveUp';

/** What happens with the load of a vehicle that waits at the road: when it arrives, or what it costs to give the load up. */
export function OnwardDialog({ truck, kind, balance, onClose }: { truck: Truck; kind: OnwardKind; balance: number | null; onClose: () => void }) {
  const cityName = useCityName();
  const names = useNames();
  const load = truck.at!.load!;
  const { data: plan, error, reload } = useLoaded(() => getOnward(truck.id, kind));
  const { run, isBusy, failure } = useDecision(`onward-${truck.id}`);
  // The live connection can be faster than the answer, and then the vehicle does not stand here any more.
  const [stop] = useState(truck.at!.stop.id);
  const isUp = kind === 'giveUp';
  const price = plan ? plan.price ?? 0 : null;
  const lacks = isUp ? missing(price, balance) : 0;
  const next = nextLoads(truck);
  const send = async () => {
    if (!plan || isBusy || lacks > 0) return;
    if (await run([kind, price], (key) => sendOnward(truck.id, kind, price ?? 0, stop, key)) !== undefined) onClose();
    else reload();
  };
  return (
    <Dialog title={isUp ? 'Give the load up?' : `Drive on to ${cityName(load.to)}?`} className="stop-dialog" isHeld={isBusy} onClose={onClose}>
      {!plan && !error && <p className="hint" role="status">Planning the road…</p>}
      {error && <p className="notice" role="alert">{error.message}</p>}
      {plan && (
        <>
          <p className="stop-where">
            <Icon name={isUp ? 'warehouse' : 'freight'} />
            <span><b>{cityName(plan.to)}</b><small>{kilometres(metersAhead(plan, truck.at?.since ?? 0) || plan.meters)}</small></span>
            <span><b>{clock(plan.arrivesAt)}</b><small>in {duration(plan.arrivesAt - Date.now())}</small></span>
          </p>
          {isUp ? (
            <>
              <p>{truck.name} takes the load to {cityName(plan.to)} and unloads it there. The customer pays nothing. This is final.</p>
              {next.length > 0 && <p className="hint">{next.length === 1 ? 'The next load' : 'The next loads'} to {listText(next.map((l) => tripEnds(names, l).to.name))} {next.length === 1 ? 'goes' : 'go'} back to the market.</p>}
              <Bill what="It costs" price={price} balance={balance} />
              {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
            </>
          ) : (
            <dl className="load">
              <dt>Deliver by</dt><dd><Due dueAt={load.dueAt} arrivesAt={plan.arrivesAt} /></dd>
              <dt>Customer pays</dt><dd>{money(plan.income)}</dd>
            </dl>
          )}
        </>
      )}
      <Failed failure={failure} />
      <div className="buttons">
        {plan && <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={send}>{isBusy ? 'One moment…' : isUp ? `Give it up${price ? ` for ${money(price)}` : ''}` : 'Drive on'}</button>}
        <button type="button" className="plain" disabled={isBusy} onClick={onClose}>Not now</button>
      </div>
    </Dialog>
  );
}
