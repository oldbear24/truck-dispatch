import { useEffect, useState } from 'react';
import { type Quote, setService, type Truck } from '../api';
import { Failed } from '../Failed';
import { duration } from '../format';
import { useDecision } from '../hooks/useDecision';
import '../board/board.css';
import './yards.css';

/** Whether a vehicle gets its service in the own workshop. Only for companies that have one. */
export function ServicePart({ truck }: { truck: Truck }) {
  const { service } = truck;
  // The switch moves at once, and the live connection tells a moment later that it has worked.
  const [wish, setWish] = useState<boolean | null>(null);
  const { run, isBusy, failure } = useDecision(`service-${truck.id}`);
  useEffect(() => setWish(null), [service?.isOn]);
  if (!service) return null;
  const isOn = wish ?? service.isOn;
  const turn = async () => {
    if (isBusy) return;
    setWish(!isOn);
    if (await run(!isOn, () => setService(truck.id, !isOn)) === undefined) setWish(null);
  };
  const text = !isOn ? `${truck.name} gets no service, and breaks down as often as others.`
    : service.kmLeft > 0 ? `The next one in ${service.kmLeft.toLocaleString('en-GB')} km.` : `It is due. ${truck.name} gets it when it leaves from a yard with a workshop.`;
  return (
    <section className="service-part">
      <h3>Service</h3>
      <button type="button" role="switch" aria-checked={isOn} className="plan-switch service-switch" onClick={turn}><b>In your workshop</b><span>{text}</span><i className="lever" aria-hidden="true" /></button>
      <Failed failure={failure} />
    </section>
  );
}

interface ChoiceProps {
  quote: Pick<Quote, 'service'>;
  truck: Pick<Truck, 'name' | 'service'>;
  /** Game time per real time. */
  speed: number;
  isIn: boolean;
  /** The player has decided it, and not the plan. */
  isChosen: boolean;
  /** The plan with the last choice is not there yet. */
  isBusy: boolean;
  onChoose: (isIn: boolean) => void;
}

/** The service in the plan of a trip. There is nothing to see while none is due, or without a workshop where the trip begins. */
export function ServiceChoice({ quote: { service }, truck, speed, isIn, isChosen, isBusy, onChoose }: ChoiceProps) {
  if (!service) return null;
  const text = isIn ? `The trip begins with it. That is ${duration((service.minutes * 60_000) / speed)} for you.`
    : isChosen || isBusy ? 'Not on this trip.'
      : truck.service?.isOn === false ? `Switched off for ${truck.name}. You can still have it on this trip.`
        : 'Left out, because the load would be late with it.';
  return (
    <button type="button" role="switch" aria-checked={isIn} aria-busy={isBusy} className="plan-switch service-switch in-plan" onClick={() => onChoose(!isIn)}>
      <b>Service in your workshop, {service.minutes} min</b><span>{text}</span><i className="lever" aria-hidden="true" />
    </button>
  );
}
