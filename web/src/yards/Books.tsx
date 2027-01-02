import type { Yard } from '../api';
import { useCityName } from '../cities';
import { clock, money, roundChange } from '../format';
import type { OwnLand } from '../lines/landWords';
import './yards.css';

/** What the buildings of all yards bring and cost. They are booked together. */
export function BooksPart({ yards, lands = [], billDays }: { yards: Yard[]; /** Beside terminals, airports and ports. They are on the same bill. */ lands?: readonly OwnLand[]; billDays: number }) {
  const cityName = useCityName();
  const own = [
    ...yards.filter((y) => y.plots.some((p) => p.level > 0)).map((y) => ({ key: `yard-${y.id}`, name: cityName(y.city), isAsleep: y.isAsleep, books: y.books })),
    ...lands.filter(({ land }) => land.places.some((p) => p.level > 0)).map(({ land, stop }) => ({ key: `land-${land.id}`, name: stop.name, isAsleep: land.isAsleep, books: land.books })),
  ];
  if (!own.length) return null;
  const sum = (what: 'earns' | 'costs') => own.reduce((all, y) => all + y.books[what], 0);
  const isAsleep = own.some((y) => y.isAsleep);
  return (
    <section className="land">
      <h3>Every {billDays} game days</h3>
      {isAsleep && <Asleep />}
      <table className="books">
        <thead><tr><th scope="col">{lands.length ? 'Yard or land' : 'Yard'}</th><th scope="col">Brings</th><th scope="col">Costs</th><th scope="col">Left</th></tr></thead>
        <tbody>
          {own.map(({ key, name, books: { earns, costs } }) => <tr key={key}><th scope="row">{name}</th><td>{money(earns)}</td><td>{money(costs)}</td><td>{roundChange(earns - costs)}</td></tr>)}
          {own.length > 1 && <tr className="is-sum"><th scope="row">All</th><td>{money(sum('earns'))}</td><td>{money(sum('costs'))}</td><td>{roundChange(sum('earns') - sum('costs'))}</td></tr>}
        </tbody>
      </table>
      {!isAsleep && <p className="hint">The next bill comes at {clock(own[0]!.books.nextAt)}. What your own trucks save, such as cheap fuel, is not in it.</p>}
    </section>
  );
}

export const Asleep = () => <p className="notice">There was not enough money for the last bill, so your buildings sleep. They do nothing and cost nothing. They wake up by themselves when you have enough money again.</p>;
