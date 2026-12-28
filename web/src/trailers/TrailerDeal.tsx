import { type FormEvent, useState } from 'react';
import { getTrailer, type How, type OfferedTrailer, type Truck } from '../api';
import { seasonName } from '../almanac/calendar';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { money, plural } from '../format';
import { cargoName } from '../freight';
import { VehiclePicture } from '../garage';
import { useDecision } from '../hooks/useDecision';
import type { Market } from '../hooks/useMarket';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import { Bill, missing } from '../shop/Bill';
import { Showcase } from '../shop/Showcase';
import { Ways } from '../shop/Ways';
import { dueNow } from '../shop/words';
import { vehicleOfTrailer } from './look';
import './trailers.css';
import { useTrailers } from './trailers';
import { aboutTrailer, kindText, trailerName } from './words';

const looksLike = (kind: OfferedTrailer['kind'], fleet: readonly Truck[]) => vehicleOfTrailer({ kind, truckId: null, comesWith: null }, fleet);

/** The trailers in the list of the dealer. */
export function TrailerModels({ all, chosen, fleet, balance }: { all: OfferedTrailer[]; chosen?: string; fleet: Truck[]; balance: number | null }) {
  return (
    <section className="models" aria-label="Trailers">
      <h3>Trailers</h3>
      <p className="hint">Every truck comes with a normal one. The others are for loads that need them, and nobody has to have one.</p>
      <ul>
        {all.map((t) => (
          <li key={t.kind}>
            <Link to={{ panel: 'trucks', isDealer: true, model: t.kind }} data-choice={`model-${t.kind}`} aria-current={t.kind === chosen || undefined}>
              <VehiclePicture vehicle={looksLike(t.kind, fleet)} width={104} height={66} alt="" />
              <span className="called">{trailerName[t.kind]}</span>
              <span className="price">{money(t.price)}</span>
              <span className="hint">{t.lease ? `Or lease it, with ${money(dueNow(t, 'lease'))} now` : 'Only to buy'}</span>
              {missing(Math.min(t.price, t.lease ? dueNow(t, 'lease') : t.price), balance) > 0 && <span className="hint">Not enough money yet</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Props {
  offer: OfferedTrailer;
  fleet: Truck[];
  market: Market;
  homeCity: string;
  balance: number | null;
  /** Game hours per real hour. */
  speed: number;
  onNew: (id: number, offer: OfferedTrailer, how: How) => void;
}

/** What a trailer is good for, and the way to get one. */
export function TrailerDeal({ offer, fleet, market, homeCity, balance, speed, onNew }: Props) {
  const { kind, price, lease, cargo, extraFuelPercent } = offer;
  const cityName = useCityName();
  const own = useTrailers()?.filter((t) => t.kind === kind).length ?? 0;
  const [wish, setHow] = useState<How | null>(null);
  const how = wish ?? (lease && missing(price, balance) > 0 ? 'lease' : 'buy');
  if (wish === null && balance !== null) setHow(how); // afterwards nothing changes under the player's hand
  const { run, isBusy, failure, clear } = useDecision('dealer-trailer');
  const due = dueNow(offer, how);
  const lacks = missing(due, balance);
  // After a lost answer it may be paid already. The same key finds that out, and the bank says nothing about it.
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = isUnclear || (balance !== null && lacks === 0);
  const inSight = [...market.byCity.values()].flat().filter((f) => f.trailer === kind).length;
  const word = kindText(kind);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAgree) return;
    const made = await run({ kind, how }, (key) => getTrailer({ kind, how }, key));
    if (made) onNew(made.id, offer, how);
  };
  return (
    <form className="deal" onSubmit={submit}>
      <div className="scroll plan">
        <div className="plan-head">
          <h2>{trailerName[kind]} <small>New trailer</small></h2>
          <p className="about-model">{aboutTrailer[kind]}</p>
        </div>
        <div className="plan-side"><Showcase vehicle={looksLike(kind, fleet)} /></div>
        <div className="plan-facts">
          <ul className="pros">
            {kind === 'curtain' ? <li><Icon name="out" />Your trucks have one each. Another one only helps if a truck has left its own somewhere else.</li> : (
              <>
                <li className="is-good"><Icon name="done" />Its loads pay more than normal ones.</li>
                <li><Icon name="out" />There are fewer of them, and not in every city. Without such a load, the truck may have to drive empty.</li>
                <li><Icon name="out" />While a truck pulls it, normal loads have to wait. It changes back only where its normal trailer stands.</li>
                <li><Icon name="out" />Nobody needs one. Normal loads are enough for a good company.</li>
              </>
            )}
            {extraFuelPercent > 0 && <li><Icon name="out" />The cooling needs {extraFuelPercent} % more fuel.</li>}
            {own > 0 && kind !== 'curtain' && <li className="is-own"><Icon name={kind} />You have {plural(own, word)} already.</li>}
          </ul>
          {kind !== 'curtain' && <p className="hint">{inSight > 0 ? `In the cities that you see now, ${inSight === 1 ? '1 load needs' : `${inSight} loads need`} a ${word}.` : `In the cities that you see now, no load needs a ${word}.`}</p>}
          {cargo.length > 0 && (
            <table className="good-for">
              <caption>What it is for, and who sends it</caption>
              <tbody>
                {cargo.map((c) => (
                  <tr key={`${c.id}/${c.season}`}>
                    <th scope="row">{cargoName(c.id)}{c.season && <small>only in {seasonName[c.season].toLowerCase()}</small>}</th>
                    <td>{listText(c.cities.map(cityName).sort((a, b) => a.localeCompare(b)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Ways offer={offer} what="trailer" how={how} speed={speed} isBusy={isBusy} onChoose={(h) => { setHow(h); clear(); }} />
          <p className="hint">It stands in {cityName(homeCity)} at once. A truck takes it there by itself when a load needs it, and that takes 30 minutes in the game.</p>
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!isUnclear && lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.{how === 'buy' && lease && missing(dueNow(offer, 'lease'), balance) === 0 && ' But you have enough to lease it.'}</p>}
        <div className="result">
          {isUnclear ? <p><span>It is paid only once</span>{money(due)}</p> : <Bill what={how === 'buy' ? 'Price' : 'Deposit and first payment'} price={due} balance={balance} />}
          <button type="submit" className="action" aria-disabled={isBusy || !canAgree}>{isBusy ? 'One moment…' : isUnclear ? 'Try again' : `${how === 'buy' ? 'Buy' : 'Lease'} the ${word}`}</button>
        </div>
      </div>
    </form>
  );
}
