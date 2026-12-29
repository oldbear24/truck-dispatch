import { useEffect, useState } from 'react';
import { setService, type Truck } from '../api';
import { Failed } from '../Failed';
import { useDecision } from '../hooks/useDecision';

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
    <section>
      <h3>Service</h3>
      <button type="button" role="switch" aria-checked={isOn} className="plan-switch service-switch" onClick={turn}><b>In your workshop</b><span>{text}</span><i className="lever" aria-hidden="true" /></button>
      <Failed failure={failure} />
    </section>
  );
}
