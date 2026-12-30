import type { Truck } from '../api';
import { useCityName } from '../cities';
import { clock, past } from '../format';
import { goodsText } from '../freight';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { stopLines } from '../road/stops';
import './stop.css';

/** A vehicle that stands at the road and waits for its next order. */
export function Stopped({ truck, now }: { truck: Truck; now: number }) {
  const cityName = useCityName();
  if (!truck.at) return null;
  const { stop, since, load } = truck.at;
  const [title, detail] = stopLines(stop);
  return (
    <section className="stopped">
      <p className="stop-where"><Icon name="parking" /><span><b>{title}</b><small>{detail}</small></span><span><small>since</small><b>{past(since)}</b></span></p>
      {load ? (
        <>
          <p><b>{goodsText(load.cargo, load.tonnes)}</b> for {cityName(load.to)} is still on the truck. Deliver by {load.dueAt < now ? <strong className="is-bad">{past(load.dueAt)}, that is over</strong> : clock(load.dueAt)}.</p>
          <div className="buttons">
            <Link to={{ panel: 'freight', isEmpty: true, city: load.to, truck: truck.id }} className="action">Drive on to {cityName(load.to)}</Link>
            <Link to={{ panel: 'trucks', truck: truck.id }} className="plain">Give the load up</Link>
          </div>
        </>
      ) : (
        <>
          <p>{truck.name} waits here as long as you like, and that costs nothing. The driver rests in the meantime.</p>
          <div className="buttons">
            <Link to={{ panel: 'freight', vehicle: truck.type, truck: truck.id }} className="action">Choose a load</Link>
            <Link to={{ panel: 'freight', isEmpty: true, vehicle: truck.type, truck: truck.id }} className="plain">Drive to a city</Link>
          </div>
        </>
      )}
    </section>
  );
}
