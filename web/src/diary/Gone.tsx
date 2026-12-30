import { useState } from 'react';
import { getGoneTrucks } from '../api';
import { kilometres } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Link } from '../Link';
import { TruckSign, VehicleName } from '../TruckSign';
import './diary.css';
import { said } from './words';

/** Below the vehicles: those that were sold or given back. Their diaries stay. It is loaded when somebody opens it. */
export function GoneVehicles({ chosen, count }: { chosen?: number; /** Changes when one goes. */ count: number }) {
  const [isOpen, setIsOpen] = useState(chosen !== undefined);
  const { data, error } = useLoaded(async () => (isOpen ? await getGoneTrucks() : null), `${isOpen} ${count}`);
  return (
    <details className="trailer-list" open={isOpen} onToggle={(e) => setIsOpen(e.currentTarget.open)}>
      <summary>Vehicles that you had</summary>
      {error && !data && <p className="hint" role="alert">{error.message}</p>}
      {data?.length === 0 && <p className="hint">None. All of your vehicles are still here.</p>}
      {data && data.length > 0 && (
        <ul className="fleet is-gone">
          {data.map((t) => (
            <li key={t.id}>
              <Link to={{ panel: 'trucks', truck: t.id, isDiary: true }} data-choice={`diary-${t.id}`} aria-current={t.id === chosen || undefined}>
                <TruckSign number={t.number} type={t.type} isForeign />
                <span className="called"><VehicleName vehicle={t} /></span>
                <span className="state">{kilometres(t.meters)}, until {said(t.goneAt!)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
