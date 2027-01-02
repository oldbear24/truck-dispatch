import { countText } from '../cards/words';
import { past } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { getSeen, type Sighting } from './api';
import './car.css';
import { useCar } from './useCar';
import { inAddress, sightKinds } from './words';

/** What there is to see, and when the owner was there. Asked again when the car has done something. */
export function useSights(isNeeded = true) {
  const own = useCar();
  return useLoaded(() => (own && isNeeded ? getSeen() : Promise.resolve(null)), own && isNeeded ? `seen ${own.car?.meters ?? 0} ${own.car?.trip?.id ?? 0}` : 'none', true);
}
type Sights = ReturnType<typeof useSights>;

/** The way to the list, above the cities in the notebook. Who has no car and has never had one hears nothing of it there. */
export function SeenLink({ isOpen, sights: { data } }: { isOpen: boolean; sights: Sights }) {
  const hasCar = !!useCar()?.car;
  if (!data || (!hasCar && data.every((s) => s.at === null))) return null;
  return (
    <Link to={{ panel: 'notebook', isSeen: true }} className="price-link" data-choice="seen" aria-current={isOpen || undefined}>
      <Icon name="car" /><b>Seen with your car</b><small>{countText(data.filter((s) => s.at !== null).length, data.length)}</small>
    </Link>
  );
}

/** All places in groups. What one has not seen yet leads to the map. */
export function Seen({ sights: { data, error, reload } }: { sights: Sights }) {
  const hasCar = !!useCar()?.car;
  return (
    <div className="scroll seen-list">
      <h2>Seen with your car{data && <small>{countText(data.filter((s) => s.at !== null).length, data.length)}</small>}</h2>
      <p className="hint">{hasCar ? 'You have seen a place when you drive there and stop. Driving past it is not enough.' : 'With a small car of your own, you can drive to all of these places.'}{!hasCar && <> <Link to={{ panel: 'trucks', isDealer: true, model: 'ladybird' }}>Look at the small cars</Link></>}</p>
      {error && <Trouble what="The list" isOld={data !== null} error={error} onRetry={reload} />}
      {data && sightKinds.map(({ kind, name }) => <Group key={kind} name={name} list={data.filter((s) => s.kind === kind)} hasCar={hasCar} />)}
    </div>
  );
}

function Group({ name, list, hasCar }: { name: string; list: readonly Sighting[]; hasCar: boolean }) {
  if (!list.length) return null;
  const sorted = list.toSorted((a, b) => Number(a.at === null) - Number(b.at === null) || a.name.localeCompare(b.name));
  return (
    <section>
      <h3>{name} <small>{countText(list.filter((s) => s.at !== null).length, list.length)}</small></h3>
      <ul>
        {sorted.map((s) => (
          <li key={s.id} className={s.at === null ? 'is-open' : undefined}>
            <span><b>{s.name}</b><small>{s.at === null ? 'Not seen yet' : past(s.at)}</small></span>
            {hasCar && s.at === null && <Link to={{ panel: 'map', isCar: true, to: inAddress(s) }} className="quiet">Drive there</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
