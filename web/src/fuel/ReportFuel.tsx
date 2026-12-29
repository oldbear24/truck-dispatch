import type { TripFuel } from '../api';
import { useCityName } from '../cities';
import { money } from '../format';
import './fuel.css';
import { boughtOnTheWay } from './fuel';
import { BeforeAndAfter } from './Tank';
import { litres, perLitre, placeText, upper } from './words';

/** What a finished trip has burned, and where the driver has filled up. */
export function ReportFuel({ fuel }: { fuel: TripFuel }) {
  const cityName = useCityName();
  const { burns, price, stop } = fuel;
  const bought = boughtOnTheWay(fuel);
  return (
    <section className="trip-fuel">
      <h3>Fuel</h3>
      <BeforeAndAfter fuel={fuel} isOver />
      <dl className="load">
        <dt>Burned</dt><dd>{litres(burns)}</dd>
        <dt>Average price</dt><dd>{perLitre(price)}</dd>
        {stop && (
          <>
            <dt>Filled up at</dt><dd>{upper(placeText(stop, cityName))}</dd>
            <dt>There</dt><dd>{litres(stop.litres)} for {perLitre(stop.price)}, {money(stop.litres * stop.price)}</dd>
          </>
        )}
        {bought > 0 && <><dt>Bought on the way</dt><dd>{litres(bought)}</dd></>}
      </dl>
      {bought > 0 ? <p className="hint">The tank was empty before the end, so the driver had to buy the rest on the way. That is expensive.</p>
        : stop && <p className="hint">The trip only paid for what it burned. The rest is still in the tank.</p>}
    </section>
  );
}
