import { useState } from 'react';
import type { Truck } from '../api';
import { useCityName } from '../cities';
import { clock, past } from '../format';
import { goodsText } from '../freight';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { stopLines } from '../road/stops';
import { looksLaterText } from './later';
import { OnwardDialog, type OnwardKind } from './Onward';
import './stop.css';

export const vansText = 'Vans take loads only in the city where they stand.';

/** A vehicle that stands at the road and waits for its next order. */
export function Stopped({ truck, balance, speed, now }: { truck: Truck; balance: number | null; speed: number; now: number }) {
  const cityName = useCityName();
  const [asks, setAsks] = useState<OnwardKind | null>(null);
  if (!truck.at) return null;
  const { stop, since, load } = truck.at;
  const later = truck.own?.looksLaterUntil;
  const [title, detail] = stopLines(stop);
  return (
    <section className="stopped">
      <p className="stop-where"><Icon name="parking" /><span><b>{title}</b><small>{detail}</small></span><span><small>since</small><b>{past(since)}</b></span></p>
      {load ? (
        <>
          <p><b>{goodsText(load.cargo, load.tonnes)}</b> for {cityName(load.to)} is still on the truck. Deliver by {load.dueAt < now ? <strong className="is-bad">{past(load.dueAt)}, that is over</strong> : clock(load.dueAt)}.</p>
          <div className="buttons">
            <button type="button" className="action" onClick={() => setAsks('goOn')}>Drive on to {cityName(load.to)}</button>
            <button type="button" className="plain" onClick={() => setAsks('giveUp')}>Give the load up</button>
          </div>
          {asks && <OnwardDialog key={asks} truck={truck} kind={asks} balance={balance} onClose={() => setAsks(null)} />}
        </>
      ) : (
        <>
          <p>{truck.name} waits here as long as you like, and that costs nothing. The driver rests in the meantime.</p>
          {truck.type === 'van' && <p>{vansText}</p>}
          {later != null && later > now && <p className="hint">{looksLaterText(later, speed)}</p>}
          <div className="buttons">
            {/* A van takes only what waits where it is, and nothing waits at the road. */}
            {truck.type === 'truck' && <Link to={{ panel: 'freight', vehicle: truck.type, truck: truck.id }} className="action">Choose a load</Link>}
            <Link to={{ panel: 'freight', isEmpty: true, vehicle: truck.type, truck: truck.id }} className={truck.type === 'truck' ? 'plain' : 'action'}>Drive to a city</Link>
          </div>
        </>
      )}
    </section>
  );
}
