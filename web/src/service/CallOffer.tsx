import { type Call, type ServiceTruck, takeCall } from '../api';
import { Failed } from '../Failed';
import { clock, duration, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import './service.css';
import { freeFor, keepsOf, whyNobody } from './service';

interface Props {
  call: Call;
  trucks: ServiceTruck[];
  /** Game hours for each real one. */
  speed: number;
  now: number;
  /** A service truck is on its way. */
  onSent?: (truck: ServiceTruck) => void;
}

/** What a call brings and how long it takes, and the button that sends a service truck. */
export function CallOffer({ call, trucks, speed, now, onSent }: Props) {
  const { run, isBusy, failure } = useDecision(`call-${call.id}`);
  const free = freeFor(call, trucks, now);
  const work = (call.workMinutes * 60_000) / speed;
  const there = now + call.takes;
  const send = async () => {
    if (free && await run(free.id, (key) => takeCall(call.id, free.id, key)) !== undefined) onSent?.(free);
  };
  return (
    <div className="call-offer">
      <dl className="load">
        <dt>There at</dt><dd>{clock(there)}, {call.km} km</dd>
        <dt>Work</dt><dd>{duration(work)}</dd>
        <dt>Back at</dt><dd>{clock(there + work + (call.driveMinutes * 60_000) / speed)}</dd>
        <dt>Waits until</dt><dd>{clock(call.until)}, {duration(call.until - now)} left</dd>
      </dl>
      <p className="call-sum"><span>Pays {money(call.pays)}, and the drive costs {money(call.costs)}.</span> <b>You keep {money(keepsOf(call))}</b></p>
      <Failed failure={failure} />
      {free ? <button type="button" className="action" aria-disabled={isBusy} onClick={send}>{isBusy ? 'One moment…' : `Send ${free.name}`}</button> : <p className="notice is-calm">{whyNobody(call, trucks, now)}</p>}
    </div>
  );
}
