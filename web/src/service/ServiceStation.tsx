import { type FormEvent, useEffect, useState } from 'react';
import { type ServiceTruck, type Truck, setServiceTruck } from '../api';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { OwnPlate } from '../numbers/PlatePart';
import { SmallPlate } from '../numbers/SmallPlate';
import { longestName } from '../shop/vehicle';
import { CallOffer } from './CallOffer';
import './service.css';
import { type Service, callTitle, doesText, jobOf, keepsOf, openCalls } from './service';
import { ServiceSign } from './ServiceSign';

interface Props {
  yard: number;
  service: Service;
  /** Vehicles of all companies. */
  everybody: Truck[];
  companyId: number;
  speed: number;
  now: number;
  balance: number | null;
}

/** In the panel of the workshop: who waits for help, and what its service trucks do. */
export function ServiceStation({ yard, service, everybody, companyId, speed, now, balance }: Props) {
  const trucks = service.trucks.filter((t) => t.yardId === yard && t.companyId === companyId);
  const calls = openCalls(service.calls, now).filter((c) => c.yardId === yard);
  const [open, setOpen] = useState<number | null>(null);
  if (!trucks.length) return null;
  const isDone = trucks.every((t) => t.callsLeft === 0);
  const more = trucks[0]!.moreCallsAt;
  return (
    <section className="service-station" aria-label="Service">
      <h3>Calls for help</h3>
      {!calls.length && <p className="hint">{isDone ? <>{trucks[0]!.callsText}{more !== null && ` That is at ${clock(more)}, in ${duration(more - now)}.`}</> : 'Nobody waits for help now. The next call comes soon.'}</p>}
      {calls.length > 0 && (
        <ul className="calls">
          {calls.map((c) => (
            <li key={c.id}>
              <button type="button" className="call-line" aria-expanded={c.id === open} onClick={() => setOpen(c.id === open ? null : c.id)}>
                <b>{callTitle(c)}</b><b className="amount">{money(keepsOf(c))}</b>
                <span>{c.near && `Near ${c.near}, `}{c.km} km</span><span className="when">{duration(c.until - now)} left</span>
              </button>
              {c.id === open && <><CallOffer {...{ call: c, trucks, speed, now }} /><Link to={{ panel: 'map', call: c.id }} className="quiet">Show on the map</Link></>}
            </li>
          ))}
        </ul>
      )}
      <h3>{trucks.length === 1 ? 'Service truck' : 'Service trucks'}</h3>
      {trucks.map((t) => <Row key={t.id} truck={t} {...{ everybody, companyId, now, balance }} />)}
    </section>
  );
}

function Row({ truck, everybody, companyId, now, balance }: { truck: ServiceTruck } & Pick<Props, 'everybody' | 'companyId' | 'now' | 'balance'>) {
  const job = jobOf(truck, now);
  const [name, setName] = useState<string | null>(null);
  // The switch moves at once, and the live connection tells a moment later that it has worked.
  const [wish, setWish] = useState<boolean | null>(null);
  useEffect(() => setWish(null), [truck.helpsOthers]);
  const { run, isBusy, failure } = useDecision(`service-truck-${truck.id}`);
  const helps = wish ?? truck.helpsOthers ?? false;
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (name?.trim() === truck.name || await run({ name }, () => setServiceTruck(truck.id, { name: name!.trim() })) !== undefined) setName(null);
  };
  const turn = async () => {
    if (isBusy) return;
    setWish(!helps);
    if (await run({ helps: !helps }, () => setServiceTruck(truck.id, { helpsOthers: !helps })) === undefined) setWish(null);
  };
  return (
    <div className="service-row">
      <ServiceSign />
      {name === null ? <p className="service-name"><b>{truck.name}</b> <button type="button" className="quiet" onClick={() => setName(truck.name)}>Change the name</button></p> : (
        <form className="service-name" onSubmit={rename}>
          <input value={name} aria-label="Name of the service truck" required maxLength={longestName} autoComplete="off" autoFocus onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="plain" aria-disabled={isBusy}>Keep it</button>
        </form>
      )}
      <p>{doesText(truck, now, everybody, companyId)}{job && <> <span className="when">Back at {clock(job.backAt)}, in {duration(job.backAt - now)}.</span> <Link to={{ panel: 'map', service: truck.id }} className="quiet"><Icon name="map" />Show on the map</Link></>}</p>
      {truck.callsLeft !== 0 && truck.callsText && <p className="hint">{truck.callsText}</p>}
      <button type="button" role="switch" aria-checked={helps} className="plan-switch service-switch" onClick={turn}><b>Helps other companies</b><span>{helps ? 'Their drivers can ask for it. You get what they pay.' : 'Only you can send it.'}</span><i className="lever" aria-hidden="true" /></button>
      {truck.plate && <div className="row-plate"><SmallPlate plate={truck.plate} /><OwnPlate of="service-trucks" id={truck.id} name={truck.name} plate={truck.plate} balance={balance} /></div>}
      <Failed failure={failure} />
    </div>
  );
}
