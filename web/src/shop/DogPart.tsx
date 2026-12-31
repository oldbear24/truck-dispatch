import { useState } from 'react';
import { sendDog, type Truck } from '../api';
import { dogName } from '../yard/places';

/** Colleague gets into a vehicle at home, and comes back from anywhere. For all other vehicles there is nothing to say. */
export function DogPart({ truck: { id, name, hasDog, trip, cityId, driver }, fleet, homeCity }: { truck: Truck; fleet: Truck[]; homeCity: string }) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canGetIn = !trip && cityId === homeCity && driver !== null && !fleet.some((t) => t.hasDog);
  if (hasDog === undefined || !(hasDog || canGetIn)) return null;
  const send = async (truckId: number) => {
    if (isBusy) return;
    setIsBusy(true);
    setError(null);
    await sendDog(truckId).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    setIsBusy(false);
  };
  return (
    <section className="dog-part">
      <h3>{dogName}</h3>
      <p>{hasDog ? `${dogName} rides along with ${name}. He jumps out when ${name} comes home.` : `${dogName} would like to see something else than the yard.`}</p>
      {error && <p className="notice" role="alert">{error}</p>}
      <button type="button" className="plain" aria-disabled={isBusy} onClick={() => send(hasDog ? 0 : id)}>{hasDog ? 'Let him come home' : `Take ${dogName} along`}</button>
    </section>
  );
}
