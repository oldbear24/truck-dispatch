import type { Truck } from '../api';
import { useCityName, usePlaceName } from '../cities';
import { cityOf, placeOf } from '../fleet';
import { clock, duration } from '../format';
import { cargoName } from '../freight';
import { Icon } from '../Icon';
import { endsOf, isFetching } from '../legs';
import { Link } from '../Link';
import { Due } from '../panels/Money';
import { Progress } from '../panels/Trucks';
import { loadText, truckState } from '../text';

interface Props {
  truck: Truck;
  isMine: boolean;
  now: number;
  isFollowing: boolean;
  onFollow: (on: boolean) => void;
  onClose: () => void;
}

/** What a truck on the map is doing. Of a rival, only what is written on the truck. */
export function TruckCard({ truck, isMine, now, isFollowing, onFollow, onClose }: Props) {
  const cityName = useCityName();
  const { trip, next } = truck;
  const placeName = usePlaceName();
  const place = placeName(placeOf(truck));
  return (
    <section className="truck-card" aria-label={isMine ? `Truck ${truck.number}` : `${truck.companyName}, truck ${truck.number}`} tabIndex={-1}>
      <header>
        <h2>{isMine ? <Link to={{ panel: 'trucks', truck: truck.id }}>Truck {truck.number}</Link> : truck.companyName}</h2>
        <button type="button" className="tool" aria-label="Close card" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
      </header>
      {isMine ? (
        <>
          <p>{truckState(truck, now, cityName)}</p>
          {trip && <Progress trip={trip} now={now} />}
          <dl className="load">
            <dt>Cargo</dt><dd>{trip ? loadText(trip) : 'None'}</dd>
            {trip && isFetching(trip, now) && <><dt>Loads at</dt><dd>{placeName(endsOf(trip.legs).from)}</dd></>}
            {place !== null && <><dt>{trip ? 'To' : 'Stands at'}</dt><dd>{place}</dd></>}
            {trip && <><dt>Arrives</dt><dd>{clock(trip.arrivesAt)}{now < trip.arrivesAt && `, in ${duration(trip.arrivesAt - now)}`}</dd></>}
            {trip?.dueAt != null && <><dt>Deliver by</dt><dd><Due dueAt={trip.dueAt} arrivesAt={trip.arrivesAt} /></dd></>}
            {next && <><dt>Next</dt><dd>{cityName(next.to)}</dd></>}
          </dl>
        </>
      ) : (
        <dl className="load">
          <dt>Truck</dt><dd>{truck.number}</dd>
          <dt>Cargo</dt><dd>{trip?.cargo ? cargoName(trip.cargo) : 'None'}</dd>
        </dl>
      )}
      <div className="card-actions">
        <button type="button" className={isMine && !isFollowing ? 'action' : 'plain'} aria-pressed={isFollowing} onClick={() => onFollow(!isFollowing)}>{isFollowing ? 'Stop following' : 'Follow'}</button>
        {isMine && !next && <Link to={{ panel: 'freight', from: cityOf(truck)! }} className="plain">{trip ? 'Find next load' : 'Find a load'}</Link>}
      </div>
    </section>
  );
}
