import { type FormEvent, useId, useState } from 'react';
import { type How, type Offered, type OfferedTrailer, type Truck, type VehicleType, getDealer, getVehicle } from '../api';
import { Failed } from '../Failed';
import { exactMoney, money } from '../format';
import { modelOf, type VehicleId, VehiclePicture } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import type { Market } from '../hooks/useMarket';
import type { Crew } from '../hooks/usePeople';
import { Icon } from '../Icon';
import { CarrierDeal, CarrierModels, ClosedLines } from '../lines/CarrierDeal';
import { type CarrierHow, getCarrierDealer, type OfferedCarrier } from '../lines/dealerApi';
import { useLines } from '../lines/useLines';
import { useWagon, WagonDeal, WagonModels } from '../lines/WagonDeal';
import type { Text } from '../happenings';
import { wagonName } from '../lines/wagonWords';
import { isCarrierModel } from '../lines/words';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Split } from '../panels/Split';
import { Trouble } from '../panels/Trouble';
import { TrailerDeal, TrailerModels } from '../trailers/TrailerDeal';
import { trailerName } from '../trailers/words';
import { TruckSign } from '../TruckSign';
import { getAds, getCarrierAds } from '../used/api';
import { CarDeal, CarModels, isCarOffer, useCarOffer } from '../car/CarDeal';
import { carName } from '../car/words';
import { AdsLink } from '../used/AdsLink';
import { typeName, vehicleTypes } from '../vehicles';
import { Bill, missing } from './Bill';
import { Showcase } from './Showcase';
import { longestName, nextName, vehicleOf } from './vehicle';
import { Ways } from './Ways';
import { aboutModel, againstOwn, dueNow, factsOf } from './words';

interface Props {
  /** The model in the address. */
  chosen?: string;
  isPhone: boolean;
  fleet: Truck[];
  balance: number | null;
  crew: Crew;
  /** Game hours per real hour. */
  speed: number;
  market: Market;
  homeCity: string;
  /** The company has a new vehicle. */
  onNew: (vehicle: { id: number; name: string }, model: Offered, how: How) => void;
  onNewTrailer: (id: number, offer: OfferedTrailer, how: How) => void;
  onSay: (text: Text) => void;
  /** A new train, plane or boat. */
  onNewCarrier: (made: { id: number; name: string; stop: string }, model: OfferedCarrier, how: CarrierHow) => void;
}

/** Where a company gets another vehicle: the models on the left, and everything about one of them on the right. */
export function Dealer({ chosen, isPhone, fleet, balance, crew, speed, market, homeCity, onNew, onNewTrailer, onNewCarrier, onSay }: Props) {
  const { data, error, reload } = useLoaded(getDealer, undefined, true);
  // An older server has no ads, and then nobody hears of the newspaper.
  const { data: used } = useLoaded(getAds);
  const all = (data?.models ?? []).toSorted((a, b) => vehicleTypes.indexOf(a.type) - vehicleTypes.indexOf(b.type) || a.price - b.price);
  // Trains, planes and boats stand in the same list. An older server sells none here.
  const lines = useLines();
  const { data: usedCarriers } = useLoaded(async () => (lines ? getCarrierAds() : []), lines !== null);
  const { data: carriers } = useLoaded(async () => (lines ? getCarrierDealer() : null), lines !== null, true);
  const carrier = carriers?.models.find((m) => m.id === chosen);
  // They come a little later than the trucks. Until then nobody may see a truck in their place, and buy the wrong one.
  const waits = chosen !== undefined && !carriers && isCarrierModel(chosen);
  const trailer = data?.trailers?.find((t) => t.kind === chosen);
  const wagon = useWagon(chosen);
  const smallCar = useCarOffer(chosen);
  const waitsForCar = !smallCar && isCarOffer(chosen);
  const waitsForWagon = chosen?.startsWith('wagon-') && lines === null;
  const model = trailer || carrier || wagon || smallCar || waitsForCar || waitsForWagon ? undefined : all.find((m) => m.id === chosen) ?? (isPhone || waits ? undefined : all[0]);
  const list = (
    <>
      <button type="button" className="quiet way-back" onClick={() => leave({ panel: 'trucks' })}><Icon name="back" />Your vehicles</button>
      <h2>Get another vehicle</h2>
      {balance !== null && <p className="hint">You have {money(balance)} in the bank.</p>}
      {used && <AdsLink ads={[...used, ...usedCarriers ?? []]} />}
      {error && <Trouble what="The dealer" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Opening the gate of the dealer…</p>}
      {vehicleTypes.filter((type) => all.some((m) => m.type === type)).map((type) => (
        <section key={type} className="models" aria-label={`${typeName[type]}s`}>
          <h3>{typeName[type]}s</h3>
          <ul>{all.filter((m) => m.type === type).map((m) => <li key={m.id}><Line model={m} isChosen={m === model} balance={balance} /></li>)}</ul>
        </section>
      ))}
      <CarModels chosen={chosen} balance={balance} />
      {carriers && <CarrierModels models={carriers.models} chosen={chosen} balance={balance} />}
      <ClosedLines lines={lines?.closedLines} />
      <WagonModels chosen={chosen} balance={balance} />
      {!!data?.trailers?.length && <TrailerModels all={data.trailers} chosen={chosen} fleet={fleet} balance={balance} />}
    </>
  );
  return (
    <Split id="trucks" list={list} about={wagon ? wagonName[wagon[0]!.wagons.kind] : carrier ? carrier.name : smallCar ? carName[smallCar.model] : trailer ? trailerName[trailer.kind] : model ? nameOf(model.id) : 'Models'} isChosen={chosen !== undefined} back="All models">
      {carrier && carriers && lines ? <CarrierDeal key={carrier.id} models={carriers.models.filter((m) => m.id === carrier.id)} all={carriers.models} lines={lines} taken={fleet.map((t) => t.name)} balance={balance} speed={speed} onNew={onNewCarrier} />
        : wagon ? <WagonDeal key={wagon[0]!.wagons.kind} all={wagon} balance={balance} onSay={onSay} />
        : smallCar ? <CarDeal key={chosen} offer={smallCar} taken={fleet.map((t) => t.name)} balance={balance} onSay={onSay} />
        : waitsForCar ? <div className="scroll"><p className="hint">The dealer does not have this small car now. Everybody needs only one.</p></div>
        : trailer ? <TrailerDeal key={trailer.kind} offer={trailer} fleet={fleet} market={market} homeCity={homeCity} balance={balance} speed={speed} onNew={onNewTrailer} />
        : model ? <Details key={model.id} model={model} all={all} fleet={fleet} balance={balance} crew={crew} speed={speed} onNew={onNew} />
        : waits || waitsForWagon ? <div className="scroll"><p className="hint" role="status">Opening the gate of the dealer…</p></div>
        : data && chosen !== undefined && <div className="scroll"><p className="hint">The dealer does not have this model.</p></div>}
    </Split>
  );
}

const nameOf = (id: VehicleId) => modelOf(id).name;
const kindOf = ({ isUsed, type }: { isUsed: boolean; type: VehicleType }) => `${isUsed ? 'Used' : 'New'} ${type}`;

function Line({ model, isChosen, balance }: { model: Offered; isChosen: boolean; balance: number | null }) {
  const { id, price, lease } = model;
  const isInReach = missing(price, balance) === 0 || (lease !== null && missing(dueNow(model, 'lease'), balance) === 0);
  return (
    <Link to={{ panel: 'trucks', isDealer: true, model: id }} data-choice={`model-${id}`} aria-current={isChosen || undefined}>
      <VehiclePicture vehicle={{ model: id }} width={104} height={66} alt="" />
      <span className="called">{nameOf(id)}</span>
      <span className="price">{money(price)}</span>
      <span className="hint">{model.isUsed && 'Used. '}{lease ? `Or lease it, with ${money(dueNow(model, 'lease'))} now` : 'Only to buy'}</span>
      {!isInReach && <span className="hint">Not enough money yet</span>}
    </Link>
  );
}

function Details({ model, all, fleet, balance, crew, speed, onNew }: { model: Offered; all: Offered[] } & Omit<Props, 'chosen' | 'isPhone' | 'market' | 'homeCity' | 'onNewTrailer' | 'onNewCarrier' | 'onSay'>) {
  const { id, lease, price, type } = model;
  const taken = fleet.map((t) => t.name);
  // Proposed as soon as the company is known. After that nothing changes under the player's hand.
  const [wish, setHow] = useState<How | null>(null);
  const [wishedName, setName] = useState<string | null>(null);
  const how = wish ?? (lease && missing(price, balance) > 0 ? 'lease' : 'buy');
  const name = wishedName ?? nextName(taken);
  if (wish === null && balance !== null) setHow(how);
  if (wishedName === null && fleet.length > 0) setName(name);
  const { run, isBusy, failure, clear } = useDecision('dealer');
  const nameId = useId();
  const due = dueNow(model, how);
  const lacks = missing(due, balance);
  const own = fleet.find((t) => t.type === type);
  const next = own && againstOwn(model, all.find((m) => m.id === own.model), own.name);
  const free = crew.data?.drivers.filter((d) => d.vehicleId === null) ?? [];
  // After a lost answer it may be paid already. The same key finds that out, and the bank says nothing about it.
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = name.trim() !== '' && (isUnclear || (balance !== null && lacks === 0));
  const choose = (h: How) => {
    setHow(h);
    clear();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAgree) return;
    const order = { model: id, how, name: name.trim() };
    const made = await run(order, (key) => getVehicle(order, key));
    if (made) onNew({ id: made.id, name: order.name }, model, how);
  };
  return (
    <form className="deal" onSubmit={submit}>
      <div className="scroll plan">
        <div className="plan-head">
          <h2>{nameOf(id)} <small>{kindOf(model)}</small></h2>
          <p className="about-model">{aboutModel(model)}</p>
        </div>
        <div className="plan-side"><Showcase vehicle={vehicleOf({ model: id, type, name: '', look: { parts: {}, paint: {}, sign: '' } })} /></div>
        <div className="plan-facts">
          <dl className="load">
            <dt>Diesel</dt><dd>{Number(model.litresPer100Km.toFixed(1))} l for 100 km</dd>
            <dt>Upkeep</dt><dd>{exactMoney(model.upkeepPerKm * 1000)} for 1,000 km</dd>
          </dl>
          <ul className="pros">
            {next && <li className="is-own"><TruckSign number={own.number} type={own.type} />{next}</li>}
            {factsOf(model, all).map(({ isGood, text }) => <li key={text} className={isGood ? 'is-good' : undefined}><Icon name={isGood ? 'done' : 'out'} />{text}</li>)}
          </ul>
          <Ways offer={model} what="vehicle" how={how} speed={speed} isBusy={isBusy} onChoose={choose} />
          <div className="fields">
            <label htmlFor={nameId}>Its name</label>
            <div className="with-button">
              <input id={nameId} value={name} maxLength={longestName} required autoComplete="off" disabled={isBusy} onChange={(e) => { setName(e.target.value); clear(); }} />
              <button type="button" className="plain" disabled={isBusy} onClick={() => { setName(nextName(taken, name)); clear(); }}>Another idea</button>
            </div>
          </div>
          <p className="hint">
            It stands in your home city at once.{' '}
            {crew.data && (free.length > 0 ? `${free.map((d) => d.name).join(' and ')} can drive it.` : 'Nobody is free to drive it yet, so you also need a driver.')}
          </p>
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!isUnclear && lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.{how === 'buy' && lease && missing(dueNow(model, 'lease'), balance) === 0 && ' But you have enough to lease it.'}</p>}
        <div className="result">
          {isUnclear ? <p><span>It is paid only once</span>{money(due)}</p> : <Bill what={how === 'buy' ? 'Price' : 'Deposit and first payment'} price={due} balance={balance} />}
          <button type="submit" className="action" aria-disabled={isBusy || !canAgree}>{isBusy ? 'One moment…' : isUnclear ? 'Try again' : `${how === 'buy' ? 'Buy' : 'Lease'} ${name.trim() || 'it'}`}</button>
        </div>
      </div>
    </form>
  );
}
