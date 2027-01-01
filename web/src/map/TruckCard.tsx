import type { Truck } from '../api';
import { useNames, usePlaceName } from '../cities';
import { cityOf, placeOf, stepsOf } from '../fleet';
import { clock, duration } from '../format';
import { cargoName } from '../freight';
import { TankFact } from '../fuel/Tank';
import { Icon } from '../Icon';
import { endsOf, isFetching } from '../legs';
import { Link } from '../Link';
import { SmallPlate } from '../numbers/SmallPlate';
import { Due } from '../panels/Money';
import { Progress } from '../panels/Trucks';
import { canRideAlong } from '../ride/company';
import { StopTrip } from '../stop/StopTrip';
import { goalsText, loadText, truckState } from '../text';
import { trailerName } from '../trailers/words';
import { typeName } from '../vehicles';

interface Props {
  truck: Truck;
  isMine: boolean;
  now: number;
  balance: number | null;
  isFollowing: boolean;
  onFollow: (on: boolean) => void;
  onClose: () => void;
}

/** What a truck on the map is doing. Of a rival, only what is written on the truck. */
export function TruckCard({ truck, isMine, now, balance, isFollowing, onFollow, onClose }: Props) {
  const names = useNames();
  const { trip, type, name, number } = truck;
  // The plan can begin with an empty drive, and that is no load.
  const hasPlan = stepsOf(truck).length > 0;
  const placeName = usePlaceName();
  const place = placeName(placeOf(truck));
  // A normal trailer is nothing to talk about.
  const special = truck.trailer && truck.trailer !== 'curtain' ? trailerName[truck.trailer] : truck.trailer === null && type === 'truck' ? 'None' : null;
  return (
    <section className="truck-card" aria-label={isMine ? `${typeName[type]} ${name}` : `${truck.companyName}, ${type} ${name}`} tabIndex={-1}>
      <header>
        <h2>{isMine ? <><Link to={{ panel: 'trucks', truck: truck.id }}>{name}</Link> <small>{typeName[type]} {number}</small></> : truck.companyName}</h2>
        <button type="button" className="tool" aria-label="Close card" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
      </header>
      <SmallPlate plate={truck.plate} />
      {isMine ? (
        <>
          <p>{truckState(truck, now, names)}</p>
          {trip && <Progress trip={trip} now={now} />}
          <dl className="load">
            <dt>Cargo</dt><dd>{trip ? loadText(trip) : truck.at?.load ? loadText(truck.at.load) : 'None'}</dd>
            {trip && isFetching(trip, now) && <><dt>Loads at</dt><dd>{placeName(endsOf(trip.legs).from)}</dd></>}
            {special && <><dt>Trailer</dt><dd>{special}</dd></>}
            {place !== null && <><dt>{trip ? 'To' : 'Stands at'}</dt><dd>{place}</dd></>}
            {trip && <><dt>Arrives</dt><dd>{clock(trip.arrivesAt)}{now < trip.arrivesAt && `, in ${duration(trip.arrivesAt - now)}`}</dd></>}
            {trip?.dueAt != null && <><dt>Deliver by</dt><dd><Due dueAt={trip.dueAt} arrivesAt={trip.arrivesAt} /></dd></>}
            <TankFact truck={truck} now={now} />
            {hasPlan && <><dt>Next</dt><dd>{goalsText(truck, names)}</dd></>}
          </dl>
        </>
      ) : (
        <dl className="load">
          <dt>{typeName[type]}</dt><dd>{name}</dd>
          {special && <><dt>Trailer</dt><dd>{special}</dd></>}
          <dt>Cargo</dt><dd>{trip?.cargo ? cargoName(trip.cargo) : 'None'}</dd>
        </dl>
      )}
      <div className="card-actions">
        {(canRideAlong(truck, now) || truck.at?.routeId) && <Link to={{ panel: 'map', truck: truck.id, isRide: true }} className="plain ride-link">Ride along</Link>}
        <button type="button" className={isMine && !isFollowing ? 'action' : 'plain'} aria-pressed={isFollowing} onClick={() => onFollow(!isFollowing)}>{isFollowing ? 'Stop following' : 'Follow'}</button>
        {!isMine && <Link to={{ panel: 'home', visit: truck.companyId }} className="plain">Visit the yard</Link>}
        {isMine && <StopTrip truck={truck} balance={balance} now={now} />}
        {isMine && truck.at && <Link to={{ panel: 'trucks', truck: truck.id }} className="action">Give it something to do</Link>}
        {isMine && !hasPlan && !truck.at && <Link to={{ panel: 'freight', from: cityOf(truck)!, vehicle: type }} className="plain">{trip ? 'Find next load' : 'Find a load'}</Link>}
      </div>
    </section>
  );
}
