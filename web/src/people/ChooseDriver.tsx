import { useState } from 'react';
import { type Driver, setDriver, type Truck } from '../api';
import { useCityName } from '../cities';
import { exactMoney } from '../format';
import { useDecision } from '../hooks/useDecision';
import type { Crew } from '../hooks/usePeople';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { Confirm } from '../shop/Confirm';
import { about, realTime } from '../shop/words';
import { Face } from './Face';
import { type Choice, driversFor } from './crew';

interface Props {
  truck: Truck;
  fleet: Truck[];
  crew: Crew;
  speed: number;
  onDone: (driver: Driver | null) => void;
  onClose: () => void;
}

/** The hours in the train, as in the rules of the server. */
const train = [2, 8] as const;
export const trainText = (speed: number) => `${about(realTime(train[0] / 24, speed))} to ${about(realTime(train[1] / 24, speed))}`;

function choiceText(choice: Choice): string {
  switch (choice.kind) {
    case 'here': return 'In this vehicle now';
    case 'free': return 'Free';
    case 'leaves': return `Would leave ${choice.other.name}, and nobody drives that one then`;
    case 'busy': return `Busy with ${choice.other.name}`;
  }
}

/** Who drives a vehicle that stands still. */
export function ChooseDriver({ truck, fleet, crew, speed, onDone, onClose }: Props) {
  const cityName = useCityName();
  const now = truck.driver?.id ?? null;
  const [wish, setChosen] = useState<number | null | undefined>(now ?? undefined);
  const { run, isBusy, failure, clear } = useDecision(`driver-of-${truck.id}`);
  const drivers = crew.data ? driversFor(truck, crew.data.drivers, fleet) : [];
  // Nobody has to choose between one.
  const free = drivers.filter((d) => d.choice.kind === 'free');
  const chosen = wish === undefined && free.length === 1 ? free[0]!.driver.id : wish;
  const person = drivers.find((d) => d.driver.id === chosen)?.driver ?? null;
  const submit = async () => {
    if (await run(chosen, () => setDriver(truck.id, chosen ?? null)) !== undefined) onDone(person);
  };
  const pick = (id: number | null) => {
    setChosen(id);
    clear();
  };
  return (
    <Confirm title={`Who drives ${truck.name}?`} submit={chosen === null ? 'Leave it without a driver' : 'Agree'} isBusy={isBusy} failure={failure} canSubmit={chosen !== undefined && chosen !== now} onSubmit={submit} onClose={onClose}>
      {crew.error && <Trouble what="The list of drivers" isOld={crew.data !== null} error={crew.error} onRetry={crew.reload} />}
      {!crew.data && !crew.error && <p className="hint" role="status">Asking around…</p>}
      <fieldset className="choose-driver" disabled={isBusy}>
        <legend className="sr-only">Drivers</legend>
        {drivers.map(({ driver, choice }) => (
          <label key={driver.id} className={choice.kind === 'busy' ? 'is-busy' : undefined}>
            <input type="radio" name="driver" className="sr-only" checked={chosen === driver.id} disabled={choice.kind === 'busy'} onChange={() => pick(driver.id)} />
            <Face face={driver.face} age={driver.age} size={48} />
            <span><b>{driver.name}</b>{choiceText(choice)}<small>From {cityName(driver.homeCity)}, {exactMoney(driver.wagePerHour)} per hour</small></span>
          </label>
        ))}
        {now !== null && (
          <label>
            <input type="radio" name="driver" className="sr-only" checked={chosen === null} onChange={() => pick(null)} />
            <span className="nobody" aria-hidden="true" />
            <span><b>Nobody</b>It waits in the city until you choose somebody</span>
          </label>
        )}
      </fieldset>
      <p className="hint">Somebody new comes by train, which takes {trainText(speed)}. Until then {truck.name} has to wait.</p>
      <p className="hint" onClick={onClose}><Link to={{ panel: 'people', isInterview: true }}>Look for another driver</Link></p>
    </Confirm>
  );
}
