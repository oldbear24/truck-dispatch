import type { ReactNode } from 'react';
import type { How, Offered } from '../api';
import { money } from '../format';
import { about, gameYear, leaseText, realTime } from './words';

interface Props {
  offer: Pick<Offered, 'price' | 'lease' | 'valueAfterYear'>;
  what: 'vehicle' | 'trailer';
  how: How | 'half';
  /** Game hours per real hour. */
  speed: number;
  isBusy: boolean;
  onChoose: (how: How) => void;
  /** One more way, which only some things have. */
  children?: ReactNode;
}

/** To buy or to lease, with everything that follows from it. */
export function Ways({ offer, what, how, speed, isBusy, onChoose, children }: Props) {
  const { price, lease, valueAfterYear } = offer;
  return (
    <>
      <fieldset className="ways" disabled={isBusy}>
        <legend>How do you want to pay?</legend>
        <label>
          <input type="radio" name="how" checked={how === 'buy'} onChange={() => onChoose('buy')} />
          <span><b>Buy it for {money(price)}</b>It is yours. {valueAfterYear === undefined ? 'You can sell it later, for less than you paid.' : `After a game year, in ${about(realTime(gameYear, speed))}, selling it still pays about ${money(valueAfterYear)}.`}</span>
        </label>
        {lease && (
          <label>
            <input type="radio" name="how" checked={how === 'lease'} onChange={() => onChoose('lease')} />
            <span><b>Lease it for {money(lease.payment)} every {lease.everyDays} game days</b>
              That is every {about(realTime(lease.everyDays, speed))} of real time. The deposit of {money(lease.deposit)} comes back when you give the {what} back.</span>
          </label>
        )}
        {children}
      </fieldset>
      {how === 'lease' && <p className="hint">{leaseText(offer, speed, what)}</p>}
    </>
  );
}
