import { money } from '../format';
import { Icon } from '../Icon';
import type { WagonsOnTrip } from './api';
import './crew.css';
import { wagonsText } from './wagonWords';
import { kindOf } from './words';

/** In the plan of a train and on its page: which wagons go along, and which of them are own ones. Nobody has to choose them. */
export function WagonPart({ wagons }: { wagons: readonly WagonsOnTrip[] | null | undefined }) {
  if (!wagons?.length) return null;
  const { takes, own } = wagonsText(wagons, money);
  return (
    <section className="energy-part" aria-label="Wagons">
      <h3><Icon name={kindOf.train.icon} />Wagons</h3>
      <p>{takes} {own}</p>
    </section>
  );
}
