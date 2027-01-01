import { useId, useState } from 'react';
import { useNames } from '../cities';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { Bill, missing } from '../shop/Bill';
import { buyCarrier, type Line } from './api';
import { BoatPicture } from './BoatPicture';
import type { Paint } from './look';
import { PlanePicture } from './PlanePicture';
import { TrainPicture } from './TrainPicture';
import { reloadLines } from './useLines';
import { mostOn } from './waterWords';
import { bringerOf, hasDealer, kindOf, usualOf } from './words';

/** A new locomotive, plane or boat. It stands at one of the two stops then. */
export function BuyCarrier({ line, balance, paint, isFirst = false, onClose }: { line: Line; balance: number | null; paint: Paint; /** The company has none yet, so this is what the page is about. */ isFirst?: boolean; onClose?: () => void }) {
  const names = useNames();
  const field = useId();
  const [stop, setStop] = useState(line.stops[0].id);
  const usual = line.models.length ? usualOf(line) : undefined;
  const { run, isBusy, failure } = useDecision(`line-buy-${line.id}`);
  const model = usual;
  if (!model) return null;
  const { model: what, slot } = kindOf[line.kind];
  const lacks = missing(model.price, balance);
  const buy = async () => {
    if (isBusy || lacks > 0) return;
    if (await run([model.id, stop, model.price], (key) => buyCarrier(line.id, model.id, stop, model.price, key)) !== undefined) void reloadLines();
    onClose?.();
  };
  return (
    <section className={isFirst ? 'line-card buy-carrier is-first' : 'line-card buy-carrier'} aria-label={`Buy a ${what}`}>
      <h3>{isFirst ? `Buy your first ${what}` : `Buy another ${what}`}</h3>
      {isFirst && line.kind === 'train' && <TrainPicture paint={paint} loads={[]} wagons={model.maxLoads} />}
      {isFirst && model.water && line.water && <BoatPicture paint={paint} loads={[]} places={model.maxLoads} needsCm={model.water.emptyCm} levelCm={line.water.today.cm} />}
      {isFirst && line.kind === 'plane' && <PlanePicture paint={paint} loads={[]} places={model.maxLoads} tank={1} />}
      <p>{isFirst && `Your own ${what} brings freight from ${names.city(line.stops[0].city)} to ${names.city(line.stops[1].city)} and back. `}{model.water
        ? `It takes up to ${model.maxLoads} loads, much more than a train, but it is slow. The river decides how much it can carry: today ${line.water ? mostOn(line.water.today, model.id).toLocaleString('en-GB') : '…'} t.`
        : model.air
        ? `It takes up to ${model.maxLoads} light loads. Loads and fuel together can have ${Math.round((model.maxTonnes - model.air.emptyTonnes) * 10) / 10} t. It flies ${model.fastKmh} km/h, but fog and storms can keep it from landing.`
        : `It takes up to ${model.maxLoads} ${slot}s with one load each, and ${model.maxTonnes} t together. It drives ${model.fastKmh} km/h when it is empty, and ${model.slowKmh} km/h when it is full. The ${slot}s come with each trip.`}</p>
      {hasDealer(line) ? <ToDealer line={line} /> : (<>
      <fieldset className="stop-choice">
        <legend>Where shall it stand?</legend>
        {line.stops.map((s) => <label key={s.id}><input type="radio" name={field} className="sr-only" checked={s.id === stop} onChange={() => setStop(s.id)} /><b>{names.city(s.city)}</b><span>{s.name}</span></label>)}
      </fieldset>
      <Bill what="It costs" price={model.price} balance={balance} />
      {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
      <Failed failure={failure} />
      <div className="buttons">
        <button type="button" className="action" aria-disabled={isBusy || lacks > 0} onClick={buy}>{isBusy ? 'One moment…' : `Buy it for ${money(model.price)}`}</button>
        {onClose && <button type="button" className="quiet" onClick={onClose}>Not now</button>}
      </div>
      </>)}
      {isFirst && <p className="hint">Then take an order below, and let {bringerOf(line)}s bring its loads to the {kindOf[line.kind].stop}.</p>}
    </section>
  );
}

/** The way to all models, with the cheapest price. */
function ToDealer({ line }: { line: Line }) {
  const { model: what } = kindOf[line.kind];
  return (
    <>
      <p>The dealer has {line.models.length} of them, from {money(Math.min(...line.models.map((m) => m.price)))} on. You can also lease one.</p>
      <div className="buttons"><Link to={{ panel: 'trucks', isDealer: true, model: usualOf(line).id }} className="action" data-choice="dealer">Choose your {what} at the dealer</Link></div>
    </>
  );
}
