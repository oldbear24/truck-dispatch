import type { Truck } from '../api';
import { Due } from '../apps/Money';
import { Progress } from '../apps/Trucks';
import { useCityName } from '../cities';
import { Icon } from '../desk/Icon';
import { placeOf } from '../fleet';
import { clock, duration } from '../format';
import { cargoName } from '../freight';
import { loadText, truckState } from '../text';

interface Props {
  truck: Truck;
  isMine: boolean;
  now: number;
  isFollowing: boolean;
  onFollow: (on: boolean) => void;
  onFindFreight: (city: string) => void;
  onClose: () => void;
}

/** What a truck on the map is doing. Of a rival, only what is written on the truck. */
export function TruckCard({ truck, isMine, now, isFollowing, onFollow, onFindFreight, onClose }: Props) {
  const cityName = useCityName();
  const { trip, next } = truck;
  return (
    <section className="truck-card" aria-label={isMine ? `Truck ${truck.number}` : `${truck.companyName}, truck ${truck.number}`} tabIndex={-1}>
      <header>
        <h2>{isMine ? `Truck ${truck.number}` : truck.companyName}</h2>
        <button type="button" className="tool" aria-label="Close card" onClick={onClose}><Icon name="close" /></button>
      </header>
      {isMine ? (
        <>
          <p>{truckState(truck, now, cityName)}</p>
          {trip && <Progress trip={trip} now={now} />}
          <dl className="load">
            <dt>Cargo</dt><dd>{trip ? loadText(trip) : 'None'}</dd>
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
        {isMine && !next && <button type="button" className="plain" onClick={() => onFindFreight(placeOf(truck)!)}>{trip ? 'Find next load' : 'Find a load'}</button>}
      </div>
    </section>
  );
}
