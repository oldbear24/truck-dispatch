import { useState } from 'react';
import type { FlatRoom } from '../address';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { about, realTime } from '../shop/words';
import '../yards/yards.css';
import { chooseWage, type OwnHome } from './api';
import './home.css';
import { flatHome } from './HomeCards';
import { reloadHome } from './useHome';
import { keptFor, waitsText, yearOf } from './words';

/** The game year and the 7 days of a bill, in days of the game. */
const billDays = 7;

/** The player chooses what the company pays them. Everything that matters stands here before the button. */
export function WagePanel({ home: { wage }, room, speed }: { home: OwnHome; room: FlatRoom; speed: number }) {
  const { run, isBusy, failure, clear } = useDecision('home-wage');
  const [wish, setWish] = useState<number | null>(null);
  const amount = wish ?? wage.amount;
  const isChanged = amount !== wage.amount;
  const { keeps, balance, lastWeek, days, step, most, waits } = wage;
  const isShort = amount > 0 && balance - amount < keeps;
  const choose = async () => {
    if (!isChanged) return;
    if (await run({ amount }, async (key) => { await chooseWage(amount, key); await reloadHome(); return true; }) !== undefined) leave(flatHome(room));
  };
  return (
    <section className="card details plot-panel wage-panel" tabIndex={-1} aria-label="Your wage">
      <header>
        <p>Your flat</p>
        <h2>Your wage</h2>
        <button type="button" className="quiet" onClick={() => leave(flatHome(room))}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <div className="plot-body" inert={isBusy}>
        <div className="wage-amount">
          <label htmlFor="wage">With every bill <b>{amount > 0 ? money(amount) : 'Nothing'}</b></label>
          <input id="wage" type="range" min={0} max={most} step={step} value={amount} aria-valuetext={amount > 0 ? money(amount) : 'No wage'} onChange={(e) => { clear(); setWish(Number(e.target.value)); }} />
        </div>
        <dl>
          <dt>In a game year</dt><dd>{money(yearOf(wage, amount))}</dd>
          <dt>Your company earned in the last {billDays} game days</dt><dd>{money(lastWeek)}</dd>
        </dl>
        {amount > 0 && amount > lastWeek && <p className="notice is-calm">That is more than your company earned in the last {billDays} game days.</p>}
        <p className="hint">The bill comes every {billDays} game days, that is about every {about(realTime(billDays, speed))} for you.</p>
        <h3>Only for your home</h3>
        <p>Your wage is private money. You buy things for your flat with it. It never goes back to the company.</p>
        <h3>The company comes first</h3>
        <p>After your wage, at least {money(keeps)} stays in the company. That is enough for everything that it has to pay in the next {days} game days, and something for fuel.</p>
        <dl>
          {keptFor(wage).map(({ name, amount: part }) => [<dt key={name}>{name}</dt>, <dd key={`${name} sum`}>{money(part)}</dd>])}
          <dt className="is-sum">Stays in the company</dt><dd className="is-sum">{money(keeps)}</dd>
          <dt>It has now</dt><dd>{money(balance)}</dd>
        </dl>
        {isShort && <p className="notice">There is not enough for this wage now. Your company would not pay it, and nobody would owe it to you.</p>}
        {!isShort && waits && wage.amount > 0 && <p className="notice is-calm">{waitsText[waits]}</p>}
        <h3>When you are away</h3>
        <p>Your wage waits for you, and the money moves only when you look in. Then you get the wages of at most 7 days. The rest stays in the company.</p>
      </div>
      <footer>
        {!isChanged ? <p className="hint">{amount > 0 ? 'You get this wage now.' : 'Move the slider to choose a wage.'}</p> : (
          <>
            <Failed failure={failure} />
            <button type="button" className="action" aria-disabled={isBusy} onClick={choose}>{isBusy ? 'One moment…' : amount > 0 ? `Pay me ${money(amount)} with every bill` : 'End my wage'}</button>
            <button type="button" className="quiet" onClick={() => { clear(); setWish(null); }}>Back to how it was</button>
          </>
        )}
      </footer>
    </section>
  );
}
