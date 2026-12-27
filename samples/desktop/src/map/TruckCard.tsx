import { Progress } from '../apps/Trucks';
import { Icon } from '../desk/Icon';
import { clock, duration } from '../game/format';
import { loadText, truckState } from '../game/text';
import type { Truck } from '../game/types';
import { cityName } from '../game/world';

interface Props {
  truck: Truck;
  isMine: boolean;
  now: number;
  isFollowing: boolean;
  onFollow: (on: boolean) => void;
  onFindFreight: (city: string) => void;
  onClose: () => void;
}

/** What a truck on the map is doing. */
export function TruckCard({ truck, isMine, now, isFollowing, onFollow, onFindFreight, onClose }: Props) {
  const { trip } = truck;
  const place = truck.cityId ?? trip!.to;
  return (
    <section className="truck-card" aria-label={isMine ? `Truck ${truck.number}` : truck.companyName} tabIndex={-1}>
      <header>
        <h2>{isMine ? `Truck ${truck.number}` : truck.companyName}</h2>
        <button type="button" className="tool" aria-label="Close card" onClick={onClose}><Icon name="close" /></button>
      </header>
      <p>{truckState(truck, now)}</p>
      {trip && <Progress trip={trip} now={now} />}
      <dl className="load">
        <dt>Cargo</dt>
        <dd>{trip ? loadText(trip.freight) : 'None'}</dd>
        {trip && <><dt>Arrives</dt><dd>{clock(trip.arrivesAt)}, in {duration(trip.arrivesAt - now)}</dd></>}
        {truck.next && <><dt>Next</dt><dd>{cityName(truck.next.to)}</dd></>}
      </dl>
      <div className="card-actions">
        <button type="button" className={isMine && !isFollowing ? 'action' : 'plain'} aria-pressed={isFollowing} onClick={() => onFollow(!isFollowing)}>{isFollowing ? 'Stop following' : 'Follow'}</button>
        {isMine && !truck.next && <button type="button" className="plain" onClick={() => onFindFreight(place)}>{trip ? 'Find next load' : 'Find a load'}</button>}
      </div>
    </section>
  );
}
