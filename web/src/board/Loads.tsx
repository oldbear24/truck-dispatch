import type { PointerEvent, ReactNode, Ref } from 'react';
import type { Address } from '../address';
import type { Freight, Truck, VehicleType } from '../api';
import { useCityName, useNames } from '../cities';
import { clock, kilometres, money, perKm, plural } from '../format';
import { goodsText, payPerKm, sortFreight } from '../freight';
import type { Market } from '../hooks/useMarket';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { loadEnds } from '../names';
import { go } from '../navigation';
import { TypeSwitch, useHeld } from '../panels/Freight';
import { isAnytime } from '../panels/Money';
import { Trouble } from '../panels/Trouble';
import { LoadTags, OtherLoads } from '../trailers/Tags';
import { isForOthers, useTrailers } from '../trailers/trailers';

interface Props {
  address: Address;
  market: Market;
  fleet: Truck[];
  /** Only loads for this type. */
  vehicle: VehicleType;
  ref: Ref<HTMLDivElement>;
  /** A pointer goes down on a load, and may carry it to a vehicle. */
  onGrab: (e: PointerEvent, load: Freight) => void;
}

/** The loads that the player can see, city by city. A click chooses one, and then a vehicle for it. */
export function Loads({ address, market, fleet, vehicle, ref, onGrab }: Props) {
  const cityName = useCityName();
  const [held, hold] = useHeld(market.byCity);
  const visible = [...market.visible];
  const from = visible.find((c) => c === address.from);
  const ofType = (list: Freight[] | undefined) => list?.filter((f) => f.vehicle === vehicle) ?? [];
  const isLoading = !market.error && visible.some((c) => !market.byCity.has(c));
  const groups = (from ? [from] : visible).map((city) => ({ city, loads: ofType(held.get(city) ?? market.byCity.get(city)) })).filter((g) => g.loads.length > 0);
  return (
    <div className="dispatch-loads" ref={ref}>
      <h2>Loads</h2>
      <TypeSwitch market={market} fleet={fleet} chosen={vehicle} onChoose={(v) => go({ panel: 'board', from, vehicle: v })} />
      {visible.length > 1 && (
        <div className="filters">
          <label>
            From{' '}
            <select value={from ?? ''} onChange={(e) => go({ panel: 'board', offer: address.offer, vehicle: address.vehicle, from: e.target.value || undefined })}>
              <option value="">all my cities</option>
              {visible.map((c) => <option key={c} value={c}>{cityName(c)}</option>)}
            </select>
          </label>
          <span className="hint">The best pay per km comes first.</span>
        </div>
      )}
      {market.error && <Trouble what="The freight" isOld={market.byCity.size > 0} error={market.error} onRetry={market.reload} />}
      <div {...hold}>
        {groups.map(({ city, loads }) => (
          <section key={city} className="market" aria-label={`Loads from ${cityName(city)}`}>
            <header><h3>{cityName(city)}</h3></header>
            <CityList loads={loads} city={city} market={market} address={address} from={from} vehicle={vehicle} onGrab={onGrab} />
          </section>
        ))}
      </div>
      {groups.length === 0 && (isLoading || fleet.length === 0 ? <p className="hint" role="status">Looking for freight…</p> : !market.error && (
        <Nothing>No {vehicle} loads {from ? `in ${cityName(from)}` : 'in your cities'} at the moment. New ones come all day.</Nothing>
      ))}
    </div>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => (
  <div className="empty">
    <p>{children}</p>
    <Link to={{ panel: 'freight' }} className="plain">Drive empty to another city</Link>
  </div>
);

function CityList({ loads, city, market, address, from, vehicle, onGrab }: { loads: Freight[]; city: string; from?: string } & Pick<Props, 'market' | 'address' | 'vehicle' | 'onGrab'>) {
  const names = useNames();
  const trailers = useTrailers();
  const sorted = sortFreight(loads, 'perKm', (f) => loadEnds(names, f).to.name);
  const others = sorted.filter((f) => isForOthers(f, trailers));
  const own = sorted.filter((f) => !others.includes(f));
  const lines = (list: Freight[]) => (
    <ul className="board is-loose" aria-label={plural(list.length, `${vehicle} load`)}>
      {list.map((f) => {
        const isGone = market.byCity.get(city)?.every((o) => o.id !== f.id) ?? false;
        const content = (
          <>
            <span className="place">{loadEnds(names, f).to.name}</span>
            <span className="far">{kilometres(f.meters)}</span>
            <span className="pay">{money(f.reward)}</span>
            <span className="cargo">{isGone ? 'No longer available' : goodsText(f.cargo, f.tonnes)}{f.event && <span className="aid"><Icon name={f.event} />Drought</span>}{!isGone && <LoadTags load={f} />}</span>
            <span className="rate">{!f.training && perKm(payPerKm(f))}</span>
            <span className="known">{isAnytime(f.dueAt, Date.now()) ? 'No hurry' : `Deliver by ${clock(f.dueAt)}`}</span>
          </>
        );
        return (
          <li key={f.id}>
            {isGone ? <span className="is-gone">{content}</span> : (
              <Link to={{ panel: 'board', offer: f.id, from, vehicle: address.vehicle }} data-choice={`offer-${f.id}`} aria-current={f.id === address.offer || undefined} onPointerDown={(e) => onGrab(e, f)}>{content}</Link>
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      {own.length > 0 && lines(own)}
      <OtherLoads kinds={others.map((f) => f.trailer!)} count={others.length} isOpen={others.some((f) => f.id === address.offer)}>{lines(others)}</OtherLoads>
    </>
  );
}
