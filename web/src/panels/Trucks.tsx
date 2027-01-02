import { type ComponentProps, Fragment, useContext, useState } from 'react';
import { type Address, choiceOf } from '../address';
import type { Driver, GreatRoad, How, Offered, OfferedTrailer, Trailer, Trip, Truck, Yard } from '../api';
import { Cities, useCityName, useNames, usePlaceName } from '../cities';
import { useRoads } from '../hooks/useRoads';
import { roadIdsOf } from '../progress';
import { hasRide } from '../ride/company';
import { WarmRide } from '../ride/Ride';
import { endOf, nextLoads, placeOf, type Planned, stepsOf, trailerAfter, waitsForStep } from '../fleet';
import { clock, duration, exactMoney, roadText, money } from '../format';
import { NextFuel } from '../fuel/FuelPart';
import { ServicePart } from '../yards/ServicePart';
import { TankPart } from '../fuel/Tank';
import type { Market } from '../hooks/useMarket';
import type { Crew } from '../hooks/usePeople';
import { Icon } from '../Icon';
import type { Text } from '../happenings';
import type { Lines } from '../lines/api';
import { CarrierDetails } from '../lines/CarrierDetails';
import { CarrierBook, CarrierDiary } from '../lines/CarrierDiary';
import { CarrierPanel, isWhole } from '../lines/CarrierPanel';
import { CarrierListRow as CarrierRow } from '../lines/CarrierRow';
import { LineLinks } from '../lines/LineLinks';
import type { Colours } from '../lines/look';
import { carrierIn, kindOf, laneOf, nameOf } from '../lines/words';
import { Link } from '../Link';
import { RoadMap } from '../map/RoadMap';
import { isFetching, isGivenUp, mainMeters } from '../legs';
import { tripEnds } from '../names';
import { ChooseDriver } from '../people/ChooseDriver';
import { Face } from '../people/Face';
import { isFree, isWithoutDriver } from '../people/crew';
import { Dealer } from '../shop/Dealer';
import { OnTheWay } from '../road/OnTheWay';
import { type Draft, empty, shownIn } from '../shop/draft';
import { Ownership } from '../shop/Ownership';
import '../shop/shop.css';
import { Showcase } from '../shop/Showcase';
import { DogPart } from '../shop/DogPart';
import { Studio } from '../shop/Studio';
import { isSame, vehicleOf } from '../shop/vehicle';
import { endsAt, findText, goalsText, loadText, standsText, truckState, whenReady } from '../text';
import { HeavyFact, Swap, TrailerFact } from '../trailers/PlanParts';
import { WagonList } from '../lines/WagonDeal';
import { ItsTrailer, TrailerDetails, TrailerList } from '../trailers/TrailerList';
import { useTrailers } from '../trailers/trailers';
import { titleOf } from '../trailers/words';
import { OwnPlate } from '../numbers/PlatePart';
import { SmallPlate } from '../numbers/SmallPlate';
import { stopText } from '../road/stops';
import { Book } from '../care/Book';
import { BarnFind, BarnList } from '../barn/BarnFind';
import type { Finds } from '../barn/useFinds';
import { museumOf } from '../museum/words';
import { isCarrierFind, keyOf } from '../barn/api';
import { Ads } from '../used/Ads';
import { CarePage } from '../care/CarePage';
import { CareShort, WearLine } from '../care/CarePart';
import { FleetCare } from '../care/FleetCare';
import { CarStudio } from '../car/CarDeal';
import { CarPage, CarRow } from '../car/CarPage';
import { useCar } from '../car/useCar';
import { Diary } from '../diary/Diary';
import { Flag } from '../diary/Flag';
import { GoneVehicles } from '../diary/Gone';
import { Steps } from '../trailers/Steps';
import { Stopped } from '../stop/Stopped';
import { marketText } from '../stop/later';
import { StopTrip } from '../stop/StopTrip';
import { TruckSign, VehicleName } from '../TruckSign';
import { typeName, vehicleTypes } from '../vehicles';
import { ByDispatcher } from './ByDispatcher';
import { CancelStep, loadOf, RestBefore } from '../plan/steps';
import { Due, resultName } from './Money';
import { Approach, Ends } from './Places';
import { Split } from './Split';
import { Far } from '../ferry/Far';
import { Tachograph } from './Tachograph';

export function Progress({ trip, now }: { trip: Trip; now: number }) {
  const done = Math.min(1, Math.max(0, (now - trip.departedAt) / (trip.arrivesAt - trip.departedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${done})` }} /></span>;
}

interface Props {
  /** Also those that stand in a museum. */
  fleet: Truck[];
  greatRoads?: readonly GreatRoad[];
  /** Null until they are loaded. */
  yards: Yard[] | null;
  finds: Finds;
  market: Market;
  /** The truck in it is the chosen one. A large screen shows the first one until the player chooses. */
  address: Address;
  isPhone: boolean;
  balance: number | null;
  crew: Crew;
  speed: number;
  now: number;
  homeCity: string;
  onNewTrailer: (id: number, offer: OfferedTrailer, how: How) => void;
  onNewCarrier: ComponentProps<typeof Dealer>['onNewCarrier'];
  /** The own trains, planes and boats. Null with a server that has none. */
  lines: Lines | null;
  /** The name and the colours of the company, for what nobody has painted yet. */
  company: Colours;
  /** The hour of the game day at a moment, from 0 to 24. */
  hourAt: (at: number) => number;
  onSay: (text: Text) => void;
  onTrailerGone: (trailer: Trailer, how: 'sold' | 'returned', amount: number, isOther: boolean) => void;
  onCancelled: (truck: Truck, step: Planned) => void;
  onNew: (vehicle: { id: number; name: string }, model: Offered, how: How) => void;
  /** Somebody has sold the company a used one. Its page says what comes next. */
  onUsed: (vehicle: { id: number; name: string }) => void;
  onUsedCarrier: ComponentProps<typeof Ads>['onBoughtCarrier'];
  onGone: (truck: Truck, how: 'sold' | 'returned', amount: number) => void;
  onDressed: (truck: Truck, name: string, price: number) => void;
  onDriver: (truck: Truck, driver: Driver | null) => void;
}

/** The company's trucks and vans, and what the chosen one is doing. From here the player also gets to the dealer and to the workshop. */
export function Trucks(props: Props) {
  const ownCar = useCar();
  const { fleet, address, isPhone, balance, crew, speed, market, homeCity, finds, onNew, onNewTrailer, onDressed } = props;
  // What the player tries on a vehicle stays until it is paid or the page is loaded again.
  const [drafts, setDrafts] = useState<ReadonlyMap<number, Draft>>(new Map());
  const setDraft = (id: number, draft: Draft) => setDrafts((old) => new Map(old).set(id, draft));
  const [newest, setNewest] = useState<number | null>(null);
  /** Just bought from an ad, so nobody looks after it yet. */
  const [bought, setBought] = useState<number | null>(null);
  if (address.isDealer) {
    return <Dealer chosen={address.model} isPhone={isPhone} fleet={fleet} balance={balance} crew={crew} speed={speed} market={market} homeCity={homeCity} onNewCarrier={props.onNewCarrier} onSay={props.onSay} onNewTrailer={onNewTrailer} onNew={(vehicle, model, how) => { setNewest(vehicle.id); onNew(vehicle, model, how); }} />;
  }
  if (address.isUsed) {
    return <Ads chosen={address.ad} line={address.line} onBoughtCarrier={props.onUsedCarrier} balance={balance} speed={speed} now={props.now} taken={fleet.map((t) => t.name)} onBought={(vehicle) => { setNewest(vehicle.id); setBought(vehicle.id); props.onUsed(vehicle); }} />;
  }
  const dressed = address.isLook && fleet.find((t) => t.id === address.truck);
  if (dressed) {
    return (
      <Studio key={dressed.id} truck={dressed} balance={balance} draft={drafts.get(dressed.id) ?? empty} onDraft={(d) => setDraft(dressed.id, d)}
        onDone={(name, price) => { setDraft(dressed.id, empty); onDressed(dressed, name, price); }} />
    );
  }
  const own = carrierIn(props.lines, address.carrier);
  if (own && isWhole(address, own.carrier)) return <CarrierPanel address={address} {...own} company={props.company} balance={balance} now={props.now} hourAt={props.hourAt} />;
  const cared = address.isCare && fleet.find((t) => t.id === address.truck);
  if (address.find !== undefined) {
    const find = [...finds.list ?? [], ...finds.carriers].find((f) => f.id === address.find && (isCarrierFind(f) ? f.line : undefined) === address.line);
    if (find) return <BarnFind key={keyOf(find)} find={find} balance={balance} speed={speed} now={props.now} onChanged={finds.onChanged} />;
    return <section className="panel" aria-label="From a barn" data-panel="trucks" tabIndex={-1}><div className="scroll"><p className="hint" role="status">{finds.list ? 'This is not there any more. The farmer has not waited, or it drives again.' : 'Looking for the key of the barn…'}</p><Link to={{ panel: 'trucks' }} className="plain">Your vehicles</Link></div></section>;
  }
  if (cared) return <CarePage key={cared.id} truck={cared} balance={balance} speed={speed} isNew={cared.id === bought} />;
  if (address.isCar && address.isLook && ownCar?.car) return <section className="panel" aria-label="Paint your car" data-panel="trucks" tabIndex={-1}><CarStudio key={ownCar.car.id} own={{ ...ownCar, car: ownCar.car }} balance={balance} /></section>;
  if (address.isCare && address.truck !== undefined && address.truck === newest) return <section className="panel" aria-label="Care" data-panel="trucks" tabIndex={-1}><div className="scroll"><p className="hint" role="status">Somebody hands you the keys…</p></div></section>;
  return <Fleet {...props} drafts={drafts} newest={newest} />;
}

/** @param newest The vehicle that the company has just got. The live connection may need a moment to know it. */
function Fleet({ fleet, lines, company, onSay, greatRoads, finds, market, address, isPhone, now, drafts, newest, homeCity, onTrailerGone, ...rest }: Props & { drafts: ReadonlyMap<number, Draft>; newest: number | null }) {
  const names = useNames();
  const { truck: chosen, trailer: chosenTrailer } = address;
  const trailer = useTrailers()?.find((t) => t.id === chosenTrailer);
  const own = carrierIn(lines, address.carrier);
  const ownCar = useCar();
  const truck = address.isCar || chosenTrailer !== undefined || address.carrier !== undefined ? undefined : fleet.find((t) => t.id === chosen) ?? (isPhone ? undefined : fleet[0]);
  const kinds = lines?.lines.filter((l) => l.carriers.length > 0) ?? [];
  const needing = fleet.filter((t) => (t.own?.care?.due.length ?? 0) > 0).length + kinds.reduce((sum, l) => sum + l.carriers.filter((c) => c.due?.length).length, 0);
  // Headings only help when there is something else than trucks and vans.
  const groups = kinds.length || ownCar?.car ? vehicleTypes.map((type) => ({ name: `${typeName[type]}s`, trucks: fleet.filter((t) => t.type === type) })).filter((g) => g.trucks.length > 0) : [{ name: null, trucks: fleet }];
  const list = (
    <>
      {groups.map(({ name, trucks }) => (
        <Fragment key={name}>
          {name && <h3 className="fleet-kind">{name}</h3>}
          <ul className="fleet">
            {trucks.map((t) => (
            <li key={t.id}>
              <Link to={{ panel: 'trucks', truck: t.id }} data-choice={`truck-${t.id}`} aria-current={(t === truck && !address.isCare) || undefined}>
                <TruckSign number={t.number} type={t.type} />
                <span className="called"><VehicleName vehicle={t} /></span>
                <span className={isWithoutDriver(t) && !t.trip ? 'when is-bad' : 'when'}>{whenReady(t, now)}</span>
                <span className="state">{truckState(t, now, names)}</span>
                <span className="cargo">{t.trip ? loadText(t.trip) : standsText(t, names)}{t.trip && stepsOf(t).length > 0 && `, then to ${goalsText(t, names)}`}</span>
                {t.trip && <Progress trip={t.trip} now={now} />}
              </Link>
            </li>
            ))}
          </ul>
        </Fragment>
      ))}
      {ownCar?.car && <><h3 className="fleet-kind">Your own car</h3><ul className="fleet"><CarRow car={ownCar.car} now={now} isChosen={address.isCar} /></ul></>}
      {kinds.map((line) => (
        <Fragment key={line.id}>
          <h3 className="fleet-kind">{kindOf[line.kind].name}s{kinds.some((l) => l !== line && l.kind === line.kind) && <small>{laneOf(line, names)}</small>}</h3>
          <ul className="fleet">{line.carriers.map((c) => <CarrierRow key={c.id} line={line} carrier={c} now={now} isChosen={c.id === address.carrier} />)}</ul>
        </Fragment>
      ))}
      {(fleet.some((t) => t.own?.care) || kinds.some((l) => l.carriers.some((c) => c.parts))) && <Link to={{ panel: 'trucks', isCare: true }} className="care-all" data-choice="care-all" aria-current={address.isCare || undefined}><Icon name="wrench" />Care for all vehicles{needing > 0 && <b>{needing}</b>}</Link>}
      <BarnList finds={[...finds.list ?? [], ...finds.carriers]} chosen={address.find === undefined ? null : choiceOf(address)} />
      <WagonList />
      <TrailerList fleet={fleet} chosen={chosenTrailer} />
      {fleet.length > 0 && <GoneVehicles count={fleet.length} chosen={address.isDiary && !fleet.some((t) => t.id === chosen) ? chosen : undefined} />}
      <Link to={{ panel: 'trucks', isDealer: true }} className="plain with-icon get-another" data-choice="dealer"><Icon name="in" />Get another vehicle</Link>
      <LineLinks />
    </>
  );
  return (
    <Split id="trucks" list={list} about={address.isCar ? ownCar?.car?.name ?? 'Your own car' : address.isDiary ? 'Diary' : trailer ? titleOf(trailer) : own ? nameOf(own.line.kind, own.carrier) : truck ? truck.name : 'Vehicle'} isChosen={address.isCar === true || chosen !== undefined || address.carrier !== undefined || chosenTrailer !== undefined || address.isCare === true} back="All vehicles">
      {address.isCar ? (ownCar?.car ? <CarPage key={ownCar.car.id} own={{ ...ownCar, car: ownCar.car }} balance={rest.balance} now={now} onSay={onSay} /> : <div className="scroll"><p className="hint" role="status">{ownCar ? 'You have no small car of your own.' : 'Looking for it…'}</p></div>)
        : address.carrier !== undefined ? (
        !own ? <div className="scroll"><p className="hint" role="status">{lines ? 'This one does not belong to your company.' : 'Looking for it…'}</p></div>
          : address.isDiary && own.carrier.look ? <div className="scroll"><CarrierDiary key={own.carrier.id} {...own} company={company} /></div>
          : address.isBook && own.carrier.parts ? <div className="scroll"><CarrierBook key={own.carrier.id} {...own} /></div>
          : <CarrierDetails key={own.carrier.id} {...own} company={company} balance={rest.balance} now={now} onSay={onSay} />
      )
        : address.isCare ? <FleetCare fleet={fleet} lines={lines} balance={rest.balance} />
        : address.isBook && truck ? <Book key={truck.id} truck={truck} />
        : address.isDiary && chosen !== undefined ? <Diary key={chosen} id={chosen} truck={fleet.find((t) => t.id === chosen)} greatRoads={greatRoads} />
        : trailer ? <TrailerDetails key={trailer.id} trailer={trailer} fleet={fleet} homeCity={homeCity} balance={rest.balance} onGone={onTrailerGone} />
        : chosenTrailer !== undefined ? <div className="scroll"><p className="hint" role="status">{fleet.length === 0 ? 'Looking for this trailer…' : 'This trailer is not here. Maybe it needs a moment to roll through the gate.'}</p></div>
        : truck ? <Details key={truck.id} homeCity={homeCity} truck={truck} offers={market.usable.get(endOf(truck).city ?? '')?.filter((f) => f.vehicle === truck.type).length ?? 0} fleet={fleet} now={now} draft={drafts.get(truck.id) ?? empty} {...rest} />
        : fleet.length > 0 && <div className="scroll"><p className="hint" role="status">{chosen === newest ? 'Your new vehicle drives through the gate…' : 'This vehicle does not belong to your company.'}</p></div>}
    </Split>
  );
}

type DetailsProps = { truck: Truck; offers: number; draft: Draft } & Pick<Props, 'homeCity' | 'fleet' | 'yards' | 'speed' | 'now' | 'balance' | 'crew' | 'onCancelled' | 'onGone' | 'onDriver'>;

function Details({ truck, homeCity, fleet, yards, offers, draft, speed, now, balance, crew, onCancelled, onGone, onDriver }: DetailsProps) {
  const cityName = useCityName();
  const names = useNames();
  const { trip, number, type } = truck;
  const loads = nextLoads(truck);
  const steps = stepsOf(truck);
  const waits = waitsForStep(truck);
  const placeName = usePlaceName();
  const city = endOf(truck).city ?? undefined;
  const find = city === undefined ? '' : findText(offers, type, cityName(city));
  const goal = names.place(placeOf(truck))?.kind === 'special' ? null : placeName(placeOf(truck));
  const vehicle = vehicleOf(truck);
  const isUnpaid = !isSame(shownIn(draft, vehicle), vehicle);
  const look = (
    <section className="its-look" aria-label="Its look">
      <Showcase vehicle={vehicle} />
      <Link to={{ panel: 'trucks', truck: truck.id, isLook: true }} className="plain" data-choice={`look-${truck.id}`}>Decorate and rename</Link>
      <Link to={{ panel: 'trucks', truck: truck.id, isDiary: true }} className="plain" data-choice={`diary-${truck.id}`}>Read its diary</Link>
      <OwnPlate of="vehicles" id={truck.id} name={truck.name} plate={truck.plate} balance={balance} />
      {isUnpaid && <p className="hint">Your last ideas are still in the workshop.</p>}
      {truck.shinesUntil != null && truck.shinesUntil > now && <p className="hint">Fresh from your truck wash. It shines until {clock(truck.shinesUntil)}.</p>}
    </section>
  );
  if (truck.isShown) {
    const at = museumOf(yards, truck.id);
    return (
      <div className="scroll plan">
        <div className="plan-head">
          <header className="truck-head">
            <TruckSign number={number} type={type} />
            <div>
              <h2>{truck.name} <small>{typeName[type]} {number}</small></h2>
              <p>{truckState(truck, now, names)}</p>
              <span className="plate-and-flags"><SmallPlate plate={truck.plate} /></span>
            </div>
          </header>
        </div>
        <div className="plan-side">{look}</div>
        <div className="plan-facts">
          <p className="on-show">{truck.name} does not drive any more, and visitors pay to see it. It costs nothing, and its driver is free for another vehicle.</p>
          <p className="hint">To let it drive again or to sell it, take it out of the museum first.</p>
          {at && <Link to={{ panel: 'home', ...(!at.yard.isHome && { yard: at.yard.id }), plot: at.plot }} className="action">Go to the museum</Link>}
        </div>
      </div>
    );
  }
  const driver = <DriverPart truck={truck} fleet={fleet} crew={crew} speed={speed} now={now} onDriver={onDriver} />;
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <header className="truck-head">
          <TruckSign number={number} type={type} />
          <div>
            <h2>{truck.name} <small>{typeName[type]} {number}</small></h2>
            <p>{truckState(truck, now, names)}{!trip && !waits && goal !== null && `, at ${goal}`}</p>
            <span className="plate-and-flags"><SmallPlate plate={truck.plate} />{truck.flags?.map((c) => <Flag key={c} country={c} />)}</span>
          </div>
          <div className="ways-out">
            <Link to={{ panel: 'board', truck: truck.id }} className="plain">Show on the board</Link>
            {truck.steps && <Link to={{ panel: 'board', truck: truck.id, isPlan: true }} className="plain">Plan the day</Link>}
            <Link to={{ panel: 'map', truck: truck.id }} className="plain">Show on the map</Link>
            {hasRide(truck, now) && <><Link to={{ panel: 'map', truck: truck.id, isRide: true }} className="plain">Ride along</Link><WarmFromHere truck={truck} speed={speed} now={now} /></>}
            <StopTrip truck={truck} balance={balance} now={now} />
          </div>
        </header>
        <Stopped truck={truck} balance={balance} now={now} />
        {!trip && !truck.at && !waits && !isWithoutDriver(truck) && <Link to={{ panel: 'freight', from: city, vehicle: type }} className="action">{find}</Link>}
      </div>
      {!trip && <div className="plan-side">{look}</div>}
      <div className="plan-facts">
        {trip && <Running trip={trip} speed={speed} now={now} />}
        {steps.map((s, i) => <Next key={s.step ?? s.freightId} truck={truck} load={s} speed={speed} isFirst={i === 0} onCancelled={onCancelled} />)}
        {trip && !trip.stopsAt && loads.length < 2 && (
          <section className="next">
            <h3>{loads.length > 0 ? 'After that' : 'Next'}: nothing yet</h3>
            <p>{truck.name} waits {endsAt(truck, names)} then. With {loads.length > 0 ? 'one more' : 'a next'} load it goes on by itself.</p>
            {(loads.length > 0 || trip.opensMarket !== false) && <Link to={{ panel: 'freight', from: city, vehicle: type }} className="plain">{find}</Link>}
          </section>
        )}
        <TankPart truck={truck} now={now} />
        <CareShort truck={truck} />
        <ServicePart truck={truck} />
        <ItsTrailer truck={truck} then={trailerAfter(truck) === truck.trailer ? undefined : trailerAfter(truck)} />
        {driver}
        <DogPart truck={truck} fleet={fleet} homeCity={homeCity} />
        <Ownership truck={truck} balance={balance} onGone={onGone} />
      </div>
      {trip && (
        <div className="plan-side">
          <RoadMap from={trip.from} fromStop={trip.fromStop} to={trip.to} legs={trip.legs} plan={trip} truck={{ number, type, trip, now }} />
          <Tachograph segments={trip.segments} legs={trip.legs} fuel={trip.fuel} speed={speed} now={now} />
          {look}
        </div>
      )}
    </div>
  );
}

/** The road map on this page loads the same roads, so the land for riding along can be begun before the click. */
function WarmFromHere({ truck, speed, now }: Pick<DetailsProps, 'truck' | 'speed' | 'now'>) {
  const roads = useRoads(truck.trip ? roadIdsOf(truck.trip) : []);
  const cities = [...useContext(Cities).values()];
  return <WarmRide truck={truck} isMine roads={roads} cities={cities} speed={speed} now={() => now} />;
}

/** Who sits in the vehicle, and the way to change that. */
function DriverPart({ truck, fleet, crew, speed, now, onDriver }: Pick<DetailsProps, 'truck' | 'fleet' | 'crew' | 'speed' | 'now' | 'onDriver'>) {
  const [isOpen, setIsOpen] = useState(false);
  const { driver, name, trip } = truck;
  const person = crew.data?.drivers.find((d) => d.id === driver?.id);
  const isWaiting = driver !== null && driver.readyAt > now; // also when the truck has its order already
  return (
    <section className="driver-part">
      <h3>Driver</h3>
      {driver ? (
        <Link to={{ panel: 'people', driver: driver.id }} className="its-driver">
          {person && <Face face={person.face} age={person.age} size={52} />}
          <span><b>{driver.name}</b>{isWaiting ? `Can start at ${clock(driver.readyAt)}, in ${duration(driver.readyAt - now)}` : trip ? 'On the road' : 'Ready to go'}</span>
        </Link>
      ) : <p>Nobody drives {name} yet, so it has to wait.</p>}
      {isFree(truck) ? <button type="button" className={driver ? 'plain' : 'action'} onClick={() => setIsOpen(true)}>{driver ? 'Change driver' : 'Choose a driver'}</button>
        : <p className="hint">You can change the driver when {name} stands still without a next load.</p>}
      {isOpen && <ChooseDriver truck={truck} fleet={fleet} crew={crew} speed={speed} onClose={() => setIsOpen(false)} onDone={(d) => { setIsOpen(false); crew.reload(); onDriver(truck, d); }} />}
    </section>
  );
}

const cargoOf = ({ cargo, tonnes }: Trip) => (cargo === null ? null : { cargo, tonnes: tonnes ?? 0 });

/** What the running trip pays, and whether it is in time. */
function Running({ trip, speed, now }: { trip: Trip; speed: number; now: number }) {
  const cityName = useCityName();
  const ends = tripEnds(useNames(), trip);
  const { reward, income, dueAt, arrivesAt } = trip;
  const market = marketText(trip, now);
  return (
    <section className="running">
      <div className="sign">
        <h3>{isGivenUp(trip) ? cityName(trip.to) : ends.to.name}</h3>
        <Far meters={isGivenUp(trip) ? trip.legs.at(-1)!.meters : mainMeters(trip.legs)} hasFerry={!!trip.ferries?.length} />
        <p className="detail">from {trip.fromStop ? stopText(trip.fromStop) : ends.from.name}, {trip.cargo === null ? 'without a load' : loadText(trip)}</p>
      </div>
      <Progress trip={trip} now={now} />
      {trip.byDispatcher && <ByDispatcher />}
      <Swap trailer={now < (trip.segments.find((s) => s.kind === 'swap')?.endsAt ?? 0) ? trip.trailer : null} city={trip.from} />
      <Steps quote={trip} load={cargoOf(trip)} />
      {!trip.fetches && isFetching(trip, now) && <Approach legs={trip.legs}>The load waits there.</Approach>}
      <OnTheWay {...trip} speed={speed} />
      {market && <p className="hint">{market}</p>}
      {dueAt !== null && dueAt < arrivesAt && reward !== null && income !== null && (
        <p className="is-bad">Will be late, so the customer pays {money(reward - income)} less.</p>
      )}
      <dl className="load">
        <Ends legs={trip.legs} />
        <TrailerFact {...trip} />
        <HeavyFact tonnes={trip.tooHeavy} />
        <dt>Arrives</dt><dd>{clock(arrivesAt)}{now < arrivesAt && `, in ${duration(arrivesAt - now)}`}</dd>
        {isGivenUp(trip) && <><dt>Penalty at the end</dt><dd className="is-bad">{exactMoney(-income!)}</dd></>}
        {income !== null && dueAt !== null && (
          <>
            <dt>Deliver by</dt><dd><Due dueAt={dueAt} arrivesAt={arrivesAt} /></dd>
            <dt>Customer pays</dt><dd>{exactMoney(income)}</dd>
          </>
        )}
      </dl>
      {income === null && <p className="hint">Nobody pays for a trip without a load.</p>}
    </section>
  );
}

function Next({ truck, load, speed, isFirst, onCancelled }: { truck: Truck; load: Planned; speed: number; isFirst: boolean } & Pick<Props, 'onCancelled'>) {
  const { from, to } = tripEnds(useNames(), load);
  const freight = loadOf(load);
  return (
    <section className="next" aria-label={freight ? `Next load to ${to.name}` : `Then empty to ${to.name}`}>
      <h3>{isFirst ? 'Next' : 'After that'}: {from.name} to {to.name}</h3>
      {load.byDispatcher && <ByDispatcher />}
      <p>{loadText(load)}, {roadText(mainMeters(load.legs), !!load.ferries?.length)}</p>
      <Swap trailer={load.trailer} city={null} />
      <Steps quote={{ ...load, segments: load.segments ?? [] }} load={freight} />
      {!load.fetches && <Approach legs={load.legs} />}
      <WearLine wear={load.wear} truck={truck} speed={speed} />
      <OnTheWay {...load} speed={speed} />
      <dl className="load">
        <Ends legs={load.legs} />
        <TrailerFact {...load} />
        <HeavyFact tonnes={load.tooHeavy} />
        <dt>Leaves by itself</dt><dd>{clock(load.departsAt)}</dd>
        <dt>Arrives</dt><dd>{clock(load.arrivesAt)}</dd>
        {freight && <><dt>Deliver by</dt><dd><Due dueAt={load.dueAt} arrivesAt={load.arrivesAt} /></dd></>}
        <dt>Expected {resultName(load.profit).toLowerCase()}</dt><dd className={load.profit < 0 ? 'is-bad' : undefined}>{money(load.profit)}</dd>
      </dl>
      {freight && <NextFuel truck={truck} load={freight} />}
      <RestBefore truck={truck} step={load} />
      <CancelStep truck={truck} step={load} onCancelled={onCancelled} />
    </section>
  );
}
