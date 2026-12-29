import { useContext, useState } from 'react';
import type { FuelPrices, Truck } from '../api';
import { Cities } from '../cities';
import { countryOf } from '../country';
import { endOf } from '../fleet';
import { clock } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import './fuel.css';
import { byCountry, type CityPrice, type PriceSorting, sortPrices, useFuel } from './fuel';
import { changeText, levelText, perLitre } from './words';

/** Up or down since yesterday. The arrow says it without the colour. */
function Change({ cents }: { cents: number }) {
  const { sign, short, long } = changeText(cents);
  return <span className={`price-change is-${cents > 0 ? 'up' : cents < 0 ? 'down' : 'same'}`}><span aria-hidden="true">{sign} {short}</span><span className="sr-only">{long}</span></span>;
}

function useCityPrices(): { prices: FuelPrices | null; list: CityPrice[] } {
  const prices = useFuel();
  const cities = useContext(Cities);
  const list = Object.entries(prices?.cities ?? {}).flatMap(([id, { price, before }]) => {
    const city = cities.get(id);
    return city ? [{ id, name: city.name, country: city.country, price, change: price - before }] : [];
  });
  return { prices, list };
}

/** The way to the prices, with the cheapest city. */
export function PricesLink({ isOpen }: { isOpen: boolean }) {
  const { list } = useCityPrices();
  const [best] = sortPrices(list, 'price');
  if (!best) return null;
  return (
    <Link to={{ panel: 'notebook', isFuel: true }} className="price-link" data-choice="fuel" aria-current={isOpen || undefined}>
      <Icon name="fuel" /><b>Fuel prices today</b><small>{best.name} {perLitre(best.price)}</small>
    </Link>
  );
}

/** What fuel costs in all cities, so that one can plan where to fill up. */
export function Prices({ fleet }: { fleet: Truck[] }) {
  const { prices, list } = useCityPrices();
  const [sorting, setSorting] = useState<PriceSorting>('price');
  if (!prices) return <div className="scroll"><p className="hint" role="status">Nobody has told the fuel prices yet.</p></div>;
  const here = (city: string) => fleet.filter((t) => endOf(t).city === city);
  const standsText = (t: Truck) => `${t.name} ${t.trip ? 'arrives' : 'is'} here`;
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <div className="sign">
          <h2>Fuel prices today</h2>
          <p className="detail">New prices come at {clock(prices.until)}, at midnight in the game</p>
        </div>
      </div>
      <div className="plan-facts price-facts">
        <div className="filters">
          <label>
            Sort by{' '}
            <select value={sorting} onChange={(e) => setSorting(e.target.value as PriceSorting)}>
              <option value="price">price</option>
              <option value="change">change</option>
              <option value="name">name</option>
            </select>
          </label>
        </div>
        <table className="price-table">
          <caption className="sr-only">The station of each city</caption>
          <thead><tr><th scope="col">City</th><th scope="col">Since yesterday</th><th scope="col">Per litre</th></tr></thead>
          <tbody>
            {sortPrices(list, sorting).map((c) => (
              <tr key={c.id}>
                <th scope="row"><Link to={{ panel: 'map', city: c.id }}>{c.name}</Link><abbr title={countryOf(c.country).name}>{countryOf(c.country).sign}</abbr>{here(c.id).length > 0 && <small>{listText(here(c.id).map(standsText))}</small>}</th>
                <td><Change cents={c.change} /></td>
                <td><b>{perLitre(c.price)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="plan-side">
        <h3>On average</h3>
        <table className="price-table">
          <caption className="sr-only">Average of the cities in each country</caption>
          <thead><tr><th scope="col">Country</th><th scope="col">Since yesterday</th><th scope="col">Per litre</th></tr></thead>
          <tbody>{byCountry(list).map((c) => <tr key={c.country}><th scope="row">{countryOf(c.country).name}</th><td><Change cents={c.change} /></td><td><b>{perLitre(c.price)}</b></td></tr>)}</tbody>
        </table>
        <p className="hint">The usual price is {perLitre(prices.usual)}. Each fuel station at the road has its own price. You see it on the map from near by, and when you plan a trip.</p>
      </div>
    </div>
  );
}

/** The price of a city on its card. */
export function CityFuel({ city }: { city: string }) {
  const prices = useFuel();
  const here = prices?.cities[city];
  if (!here) return null;
  return (
    <section className="city-fuel" aria-label="Fuel">
      <p><Icon name="fuel" /><span><b>{perLitre(here.price)}</b>, {levelText(here.price, prices!.usual)}</span><Change cents={here.price - here.before} /></p>
      <Link to={{ panel: 'notebook', isFuel: true }} className="quiet">Compare all cities</Link>
    </section>
  );
}
