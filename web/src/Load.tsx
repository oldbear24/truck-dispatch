import { cargoName } from './freight';
import { clock, duration, exactMoney, money } from './format';

interface Props {
  cargo: string;
  tonnes: number;
  /** Omit where a full breakdown follows. */
  reward?: number;
  /** The reward, less the penalty for a late delivery. */
  income?: number;
  dueAt: number;
  arrivesAt: number;
}

/** What is on the trailer, and whether it gets there in time. */
export function Load({ cargo, tonnes, reward, income = reward, dueAt, arrivesAt }: Props) {
  const spare = dueAt - arrivesAt;
  return (
    <dl className="load">
      <dt>Cargo</dt>
      <dd>{cargoName(cargo)}, {tonnes} t</dd>
      {reward !== undefined && income !== undefined && (
        <>
          <dt>Pay</dt>
          <dd>{income < reward ? `${exactMoney(income)} after ${exactMoney(reward - income)} late penalty` : money(reward)}</dd>
        </>
      )}
      <dt>Deliver by</dt>
      <dd>
        {clock(dueAt)},{' '}
        {spare < 0 ? <strong className="is-bad">{duration(-spare)} late</strong> : `${duration(spare)} to spare`}
      </dd>
    </dl>
  );
}
