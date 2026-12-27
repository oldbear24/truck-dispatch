import type { City, Freight } from './api';
import { duration, exactMoney, kilometres, money } from './format';
import { cargoName, payPerKm, type Sorting, sortFreight, type Waiting } from './freight';

const perKm = (cents: number) => `${exactMoney(cents)}/km`;

interface OffersProps {
  offers: Freight[];
  cityName: (id: string) => string;
  onTake: (f: Freight) => void;
}

/** The motorway distance board, with what each trip pays. */
export function Offers({ offers, cityName, onTake }: OffersProps) {
  return (
    <ul className="board offers">
      {offers.map((f) => (
        <li key={f.id}>
          <button type="button" onClick={() => onTake(f)}>
            <span className="place">{cityName(f.to)}</span>
            <span className="far">{kilometres(f.meters)}</span>
            <span className="pay">{money(f.reward)}</span>
            <span className="cargo">{cargoName(f.cargo)}, {f.tonnes} t</span>
            <span className="rate">{perKm(payPerKm(f))}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface MarketProps extends Omit<OffersProps, 'offers'> {
  /** Null until the first answer. */
  offers: Freight[] | null;
  error: string | null;
  city: string;
  /** Game hours per real hour. */
  speed: number;
  sorting: Sorting;
  onSort: (by: Sorting) => void;
  onRetry: () => void;
  onEmpty: () => void;
}

/** Freight that waits where the truck is. */
export function Market({ offers, error, city, speed, sorting, onSort, onRetry, onEmpty, cityName, onTake }: MarketProps) {
  return (
    <section aria-labelledby="market">
      <div className="heading">
        <h2 id="market">Freight in {city}</h2>
        {offers && offers.length > 1 && (
          <label>
            Sort by{' '}
            <select value={sorting} onChange={(e) => onSort(e.target.value as Sorting)}>
              <option value="perKm">Pay per km</option>
              <option value="pay">Pay</option>
              <option value="distance">Distance</option>
              <option value="destination">Destination</option>
            </select>
          </label>
        )}
      </div>
      {error && (
        <div className="notice" role="alert">
          <p>{offers ? 'This list may be out of date.' : 'The freight could not be loaded.'} {error}</p>
          <button type="button" className="quiet" onClick={onRetry}>Try again</button>
        </div>
      )}
      {!offers && !error && <p className="waiting" role="status">Looking for freight…</p>}
      {offers?.length === 0 && (
        <p className="waiting">
          Nothing waits here right now. New offers come about every {duration(3_600_000 / speed)}, or drive empty to a city that has some.
        </p>
      )}
      {offers && offers.length > 0 && <Offers offers={sortFreight(offers, sorting, cityName)} cityName={cityName} onTake={onTake} />}
      <button type="button" className="quiet" onClick={onEmpty}>Drive empty to another city</button>
    </section>
  );
}

interface EmptyTripsProps {
  from: string;
  cities: City[];
  /** Null while unknown. */
  waiting: Map<string, Waiting> | null;
  onChoose: (city: string) => void;
  onBack: () => void;
}

/** The second choice: drive without pay to where better freight waits. */
export function EmptyTrips({ from, cities, waiting, onChoose, onBack }: EmptyTripsProps) {
  return (
    <section aria-labelledby="empty-trips">
      <h2 id="empty-trips">Drive empty from {from}</h2>
      <p className="waiting">You pay for the trip yourself. Each city shows its offers and the best pay per km.</p>
      <ul className="board places">
        {cities.map((c) => {
          const there = waiting?.get(c.id);
          return (
            <li key={c.id}>
              <button type="button" onClick={() => onChoose(c.id)}>
                <span className="place">{c.name}</span>
                <abbr title={c.country === 'CZ' ? 'Czechia' : 'Germany'}>{c.country === 'CZ' ? 'CZ' : 'D'}</abbr>
                <span className="far">{there ? offerCount(there.count) : waiting && 'No offers'}</span>
                <span className="rate">{there && perKm(there.best)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" className="quiet" onClick={onBack}>Back to freight in {from}</button>
    </section>
  );
}

export const offerCount = (n: number) => (n === 1 ? '1 offer' : `${n} offers`);
