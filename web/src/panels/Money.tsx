import type { Costs } from '../api';
import { clock, duration, exactMoney } from '../format';
import { costLines } from '../freight';

export const resultName = (profit: number) => (profit < 0 ? 'Loss' : 'Profit');

/** Some customers do not mind when. Then the date is years away. */
export const isAnytime = (dueAt: number, from: number) => dueAt - from > 30 * 24 * 3_600_000;

/** The deadline, and whether the truck keeps it. */
export function Due({ dueAt, arrivesAt }: { dueAt: number; arrivesAt: number }) {
  if (isAnytime(dueAt, arrivesAt)) return <>No hurry</>;
  const spare = dueAt - arrivesAt;
  return <>{clock(dueAt)}, {spare < 0 ? <strong className="is-bad">{duration(-spare)} late</strong> : `${duration(spare)} to spare`}</>;
}

interface Props {
  caption: string;
  /** Null for an empty trip. */
  reward: number | null;
  penalty: number;
  /** For a load that the player has given up. */
  gaveUp?: number;
  costs: Costs;
  profit: number;
}

/** Everything a trip earns and costs. The lines add up to the last one. */
export function Breakdown({ caption, reward, penalty, gaveUp, costs, profit }: Props) {
  return (
    <table className="breakdown">
      <caption>{caption}</caption>
      <tbody>
        {reward !== null && <tr><th scope="row">Freight</th><td>{exactMoney(reward)}</td></tr>}
        {reward !== null && penalty > 0 && (
          <tr className="is-bad"><th scope="row">Late penalty, {Math.round((penalty / reward) * 100)} %</th><td>{exactMoney(-penalty)}</td></tr>
        )}
        {!!gaveUp && <tr className="is-bad"><th scope="row">Penalty for the load</th><td>{exactMoney(-gaveUp)}</td></tr>}
        {costLines(costs).map((c) => <tr key={c.name}><th scope="row">{c.name}</th><td>{exactMoney(-c.cents)}</td></tr>)}
      </tbody>
      <tfoot>
        <tr className={profit < 0 ? 'is-bad' : undefined}>
          <th scope="row">{resultName(profit)}</th>
          <td>{exactMoney(profit)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
