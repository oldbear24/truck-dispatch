import type { TripFuel, Truck } from '../api';
import { useCityName } from '../cities';
import { Icon } from '../Icon';
import './fuel.css';
import { tankAt, useFuel } from './fuel';
import { levelText, litres, perLitre, refuelText } from './words';

/** A tank as a bar with quarters, like the gauge in a cab. The words beside it say the same. */
export function Gauge({ label, litres: inside, tank, text = litres }: { label: string; litres: number; tank: number; /** For a tank that is not counted in litres. */ text?: (amount: number) => string }) {
  const share = tank > 0 ? Math.min(1, Math.max(0, inside / tank)) : 0;
  return (
    <div className="gauge">
      <span>{label}</span>
      <span className="gauge-bar" aria-hidden="true"><i style={{ transform: `scaleX(${share})` }} /></span>
      <b>{text(Math.max(0, inside))}</b>
    </div>
  );
}

/** The tank before a trip and after it. */
export const BeforeAndAfter = ({ fuel: { start, end, tank }, isOver = false }: { fuel: Pick<TripFuel, 'start' | 'end' | 'tank'>; isOver?: boolean }) => (
  <div className="gauges" role="group" aria-label={`Tank of ${litres(tank)}`}>
    <Gauge label={isOver ? 'Start' : 'Before'} litres={start} tank={tank} />
    <Gauge label={isOver ? 'End' : 'After'} litres={end} tank={tank} />
  </div>
);

/** What is in the tank of a vehicle now, and where it fills up on its trip. */
export function TankPart({ truck, now }: { truck: Truck; now: number }) {
  const cityName = useCityName();
  const usual = useFuel()?.usual;
  const inside = tankAt(truck, now);
  if (!inside) return null;
  const stop = truck.trip?.fuel?.stop;
  const price = !truck.trip && truck.fuel && truck.fuel.litres > 0 ? truck.fuel.price : null;
  return (
    <section className="tank-part">
      <h3>Tank</h3>
      <Gauge label="Now" {...inside} />
      <p className="hint">A full tank is {litres(inside.tank)}.{price !== null && ` The fuel in it has cost ${perLitre(price)}${usual ? `, ${levelText(price, usual)}` : ''}.`}</p>
      {stop && <p className="fuel-line"><Icon name="fuel" /><span>{refuelText(stop, truck.trip!.segments.find((s) => s.kind === 'refuel'), now, cityName)}</span></p>}
    </section>
  );
}

/** One line for the facts of a vehicle. */
export function TankFact({ truck, now }: { truck: Pick<Truck, 'trip' | 'fuel'>; now: number }) {
  const inside = tankAt(truck, now);
  return inside && <><dt>Tank</dt><dd>{litres(inside.litres)} of {litres(inside.tank)}</dd></>;
}
