import { useState } from 'react';
import { changeTrailer, returnTrailer, sellTrailer, type Trailer, type TrailerKind, type Truck } from '../api';
import { useCityName } from '../cities';
import { clock, money, plural } from '../format';
import { Failed } from '../Failed';
import { VehiclePicture } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { OwnPlate } from '../numbers/PlatePart';
import { SmallPlate } from '../numbers/SmallPlate';
import { Confirm } from '../shop/Confirm';
import { Showcase } from '../shop/Showcase';
import { vehicleOfTrailer } from './look';
import './trailers.css';
import { hasSpecial, isFree, standInFor, useTrailers, whyKept } from './trailers';
import { aboutTrailer, keptText, titleOf, trailerName, whereText } from './words';

/** All trailers of the company, below the vehicles. Whoever has only the ones behind the trucks finds it closed. */
export function TrailerList({ fleet, chosen }: { fleet: Truck[]; chosen?: number }) {
  const cityName = useCityName();
  const trailers = useTrailers();
  if (!trailers?.length) return null;
  const isOpen = hasSpecial(trailers) || trailers.some((t) => t.truckId === null) || chosen !== undefined;
  return (
    <details className="trailer-list" open={isOpen}>
      <summary>Trailers <small>{trailers.length}</small></summary>
      <ul className="fleet">
        {trailers.toSorted((a, b) => a.number - b.number).map((t) => (
          <li key={t.id}>
            <Link to={{ panel: 'trucks', trailer: t.id }} data-choice={`trailer-${t.id}`} aria-current={t.id === chosen || undefined}>
              <VehiclePicture vehicle={vehicleOfTrailer(t, fleet)} width={64} height={42} alt="" />
              <span className="called">{titleOf(t)}</span>
              <span className="state">{whereText(t, fleet, cityName)}<SmallPlate plate={t.plate} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

interface Props {
  trailer: Trailer;
  fleet: Truck[];
  homeCity: string;
  balance: number | null;
  /** The company does not have it any more. The amount is what came in. */
  onGone: (trailer: Trailer, how: 'sold' | 'returned', amount: number, isOther: boolean) => void;
}

/** Everything about one trailer, and the way to part with it. */
export function TrailerDetails({ trailer: t, fleet, homeCity, balance, onGone }: Props) {
  const cityName = useCityName();
  const truck = fleet.find((f) => f.id === t.truckId);
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <h2>{titleOf(t)}</h2>
        <p>{whereText(t, fleet, cityName)}.</p>
        <SmallPlate plate={t.plate} />
      </div>
      <div className="plan-side"><section className="its-look" aria-label="Its look"><Showcase vehicle={vehicleOfTrailer(t, fleet)} /><OwnPlate of="trailers" id={t.id} name={titleOf(t).toLowerCase()} plate={t.plate} balance={balance} /></section></div>
      <div className="plan-facts">
        <p className="about-trailer">{aboutTrailer[t.kind]}</p>
        {truck ? <Link to={{ panel: 'trucks', truck: truck.id }} className="plain">Show {truck.name}</Link>
          : t.cityId && <><p className="hint">A truck in {cityName(t.cityId)} takes it by itself when a load needs it. A truck from another city can fetch it.</p>{isFree(t) && <TakeIt trailer={t} fleet={fleet} />}</>}
        <PartWith trailer={t} fleet={fleet} homeCity={homeCity} balance={balance} onGone={onGone} />
      </div>
    </div>
  );
}

/** Free for now: a truck in the same city changes to it at once, and one from another city can fetch it. */
function TakeIt({ trailer: t, fleet }: Pick<Props, 'trailer' | 'fleet'>) {
  const here = fleet.filter((f) => f.type === 'truck' && f.cityId === t.cityId && !(f.own?.busy && f.own.busy.until > Date.now()));
  return (
    <div className="take-it">
      {here.map((f) => <ChangeTo key={f.id} truck={f} trailer={t} text={`Put it behind ${f.name}`} />)}
      {here.length > 0 && <p className="hint">That is free, and takes the driver 30 minutes in the game.</p>}
      {fleet.some((f) => f.type === 'truck' && !here.includes(f)) && <Link to={{ panel: 'freight', isEmpty: true, city: t.cityId!, vehicle: 'truck', fetch: t.id }} className={here.length ? 'plain' : 'action'}>Fetch it with {here.length ? 'another' : 'a'} truck</Link>}
    </div>
  );
}

/** Changes the trailer of a truck at once. */
function ChangeTo({ truck, trailer, text }: { truck: Truck; trailer: Trailer; text: string }) {
  const { run, isBusy, failure } = useDecision(`change-${truck.id}`);
  return (
    <>
      <button type="button" className="plain" aria-disabled={isBusy} onClick={() => run(trailer.id, (key) => changeTrailer(truck.id, trailer.id, key))}>{isBusy ? 'One moment…' : text}</button>
      <Failed failure={failure} />
    </>
  );
}

function PartWith({ trailer: t, fleet, homeCity, balance, onGone }: Props) {
  const cityName = useCityName();
  const [isAsking, setIsAsking] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(`trailer-${t.id}`);
  const { lease, value } = t;
  const trailers = useTrailers() ?? [];
  const why = whyKept(t, trailers, homeCity);
  const other = standInFor(t, trailers, homeCity);
  // Missed payments come out of the deposit.
  const amount = lease ? Math.max(0, lease.deposit - lease.missed * lease.payment) : value ?? 0;
  const part = async () => {
    if (await run(lease ? 'return' : 'sell', (key) => (lease ? returnTrailer : sellTrailer)(t.id, key)) === undefined) return;
    setIsAsking(false);
    onGone(t, lease ? 'returned' : 'sold', amount, other !== undefined);
  };
  return (
    <section className="ownership">
      <h3>{lease ? 'Leased' : t.isInherited ? 'From your grandfather' : 'Yours'}</h3>
      {lease && (
        <dl className="load">
          <dt>Next payment</dt><dd>{money(lease.payment)}, {clock(lease.nextAt)}</dd>
          <dt>Your deposit</dt><dd>{money(lease.deposit)}</dd>
        </dl>
      )}
      {lease && lease.missed > 0 && <p className="notice">{plural(lease.missed, 'payment')} could not be taken, because there was not enough money. After two, the trailer goes back by itself as soon as it can.</p>}
      {!lease && value !== null && <dl className="load"><dt>Selling pays now</dt><dd>{money(value)}</dd></dl>}
      {why ? <p className="hint">{keptText(why, t, fleet, cityName(homeCity))}</p>
        : <button type="button" className="plain" onClick={() => setIsAsking(true)}>{lease ? 'Give it back' : 'Sell it'}</button>}
      {other && <p className="hint">Normal trailers are all alike. So one that stands in {cityName(homeCity)} goes, and {titleOf(t).toLowerCase()} stays where it is.</p>}
      {isAsking && (
        <Confirm title={other ? `${lease ? 'Give' : 'Sell'} a normal trailer${lease ? ' back' : ''}?` : lease ? `Give ${titleOf(t).toLowerCase()} back?` : `Sell ${titleOf(t).toLowerCase()}?`} submit={lease ? 'Give it back' : `Sell for ${money(amount)}`} isBusy={isBusy} failure={failure} canSubmit={why === null} onSubmit={part} onClose={() => { setIsAsking(false); clear(); }}>
          {other && <p>One of your normal trailers goes, the one in {cityName(homeCity)}. {titleOf(t)} stays with you.</p>}
          <p>{lease ? `You get the deposit of ${money(lease.deposit)} back${lease.missed > 0 ? `, less the ${plural(lease.missed, 'payment')} that you still have to pay` : ''}. There are no more payments.` : `You get ${money(amount)}. That is less than it has cost.`}{t.kind !== 'curtain' && ` Loads for a ${trailerName[t.kind].toLowerCase()} are for others then, unless you have another one.`}</p>
          <dl className="bill">
            <div><dt>{lease ? 'Deposit back' : 'You get'}</dt><dd>{money(amount)}</dd></div>
            <div><dt>Then in the bank</dt><dd>{balance === null ? '…' : money(balance + amount)}</dd></div>
          </dl>
        </Confirm>
      )}
    </section>
  );
}

/** What a truck pulls, on its own page. */
export function ItsTrailer({ truck, then }: { truck: Truck; /** After its loads, if it is another one. */ then?: TrailerKind | null }) {
  const trailers = useTrailers();
  if (truck.type !== 'truck' || truck.trailer === undefined || !trailers) return null;
  const own = trailers.find((t) => t.truckId === truck.id);
  const isBusy = truck.own?.busy != null && truck.own.busy.until > Date.now();
  const others = truck.cityId && !isBusy ? trailers.filter((t) => t.cityId === truck.cityId && isFree(t)) : [];
  return (
    <section className="trailer-part">
      <h3>Trailer</h3>
      {own ? (
        <Link to={{ panel: 'trucks', trailer: own.id }} className="its-trailer"><Icon name={own.kind} /><span><b>{titleOf(own)}</b>{own.kind === 'curtain' ? 'For most loads' : 'For special loads'}<SmallPlate plate={own.plate} /></span></Link>
      ) : <p>{truck.name} has no trailer now. It can drive empty, and it takes one by itself where a load needs one and a free one stands.</p>}
      {isBusy && <p className="hint">{truck.own!.busy!.with === 'workshop' ? `${truck.name} gets new parts` : 'The driver is changing it now,'} until {clock(truck.own!.busy!.until)}. You can already give {truck.name} an order.</p>}
      {others.map((t) => <ChangeTo key={t.id} truck={truck} trailer={t} text={`Change to ${titleOf(t).toLowerCase()}`} />)}
      {others.length > 0 && <p className="hint">A change here is free, and takes the driver 30 minutes in the game.</p>}
      {then !== undefined && <p className="hint">{then === null ? 'After its next loads, it has none.' : `After its next loads, it has a ${trailerName[then].toLowerCase()}.`}</p>}
    </section>
  );
}
