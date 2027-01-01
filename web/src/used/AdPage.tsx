import { useEffect, useId, useState } from 'react';
import { useCityName } from '../cities';
import { Failed } from '../Failed';
import { duration, kilometres, money } from '../format';
import { conditionText } from '../garage';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { NumberPlate } from '../plates/NumberPlate';
import { Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { trainText } from '../people/ChooseDriver';
import '../shop/shop.css';
import { longestName, nextName } from '../shop/vehicle';
import { useLines } from '../lines/useLines';
import { Sign } from '../lines/SignPart';
import { AdPhoto } from './AdPhoto';
import { type AnyAd, buyUsed, checkAd, isCarrierAd, keyOf } from './api';
import { Haggle } from './Haggle';
import './used.css';
import { useRefused } from './useRefused';
import { hasGone, hiddenParts, modelName, outsideText, partName, partsOf, repairsOf, standsAt, untilText, yearsText } from './words';

interface Props {
  ad: AnyAd;
  balance: number | null;
  speed: number;
  taken: string[];
  onChanged: () => void;
  onBought: (vehicle: { id: number; name: string }) => void;
}

/** One ad: what the seller says, what a mechanic finds, and a talk about the price. */
export function AdPage({ ad: known, balance, speed, taken, onChanged, onBought }: Props) {
  const cityName = useCityName();
  // An answer of the server is newer than the list.
  const [latest, setLatest] = useState<AnyAd | null>(null);
  useEffect(() => setLatest(null), [known]); // the next list knows it, too
  const ad = latest ?? known;
  const { city, seller, headline, text, talk, check, until, newPrice, plate, type } = ad;
  const lines = useLines();
  const name = modelName(ad, lines);
  const stop = standsAt(ad, lines);
  const [isBuying, setIsBuying] = useState(false);
  const price = talk?.price ?? ad.price;
  const lacks = missing(price, balance);
  const isDeal = talk?.state === 'agreed';
  const change = (next: AnyAd) => {
    setLatest(next);
    onChanged();
  };
  return (
    <section className="panel used" aria-label={`${headline}, ${name}`} data-panel="trucks" tabIndex={-1}>
      <div className="back"><button type="button" className="quiet" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />All ads</button></div>
      <div className="scroll one-ad">
        <article className="cutting">
          <AdPhoto ad={ad} width={600} height={400} />
          <h2>{headline}</h2>
          <p>{text}</p>
          <p className="from">{seller.name}, {cityName(city)}</p>
        </article>
        <div className="about-ad">
          <header>
            <h2>{name} <small>Used {type}</small></h2>
            {plate && <NumberPlate plate={plate} className="plate" />}
            {isCarrierAd(ad) && <Sign text={ad.sign} />}
          </header>
          <dl className="load">
            <dt>{hasGone(ad)}</dt><dd>{kilometres(ad.meters)}</dd>
            <dt>Age</dt><dd>{yearsText(ad.years)}</dd>
            <dt>From outside</dt><dd>{outsideText(ad)}</dd>
            <dt>Stands in</dt><dd>{isCarrierAd(ad) ? stop ?? cityName(city) : `${cityName(city)}, without a driver`}</dd>
            <dt>The ad stays</dt><dd>{untilText(until)}</dd>
            {newPrice !== null && <><dt>A new one costs</dt><dd>{money(newPrice)}</dd></>}
          </dl>
          <p className="dealer-pays">The dealer would give you {money(ad.dealerPays)} for it, if nothing is wrong.</p>
          {check.findings ? <Found ad={ad} price={price} newPrice={newPrice} speed={speed} /> : <Unknown ad={ad} cityText={cityName(city)} balance={balance} onChecked={change} onRefused={onChanged} />}
        </div>
        <Haggle ad={ad} onChanged={change} onRefused={onChanged} />
      </div>
      <div className="actions">
        {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        <div className="result">
          <Bill what={isDeal ? 'You have agreed on' : 'The seller wants'} price={price} balance={balance} />
          <button type="button" className="action" aria-disabled={lacks > 0 || balance === null} onClick={() => { if (lacks === 0 && balance !== null) setIsBuying(true); }}>Buy it</button>
        </div>
      </div>
      {isBuying && <Buy ad={ad} price={price} balance={balance} speed={speed} taken={taken} onClose={() => setIsBuying(false)} onBought={onBought} onRefused={onChanged} />}
    </section>
  );
}

/** The parts that nobody has looked at, with the two ways to go on. */
function Unknown({ ad, cityText, balance, onChecked, onRefused }: { ad: AnyAd; cityText: string; balance: number | null; onChecked: (ad: AnyAd) => void; onRefused: () => void }) {
  const { run, isBusy, failure } = useDecision(`check-${keyOf(ad)}`);
  useRefused(failure, onRefused);
  const { price } = ad.check;
  const lacks = missing(price, balance);
  const send = async () => {
    if (lacks > 0 || balance === null) return;
    const next = await run(['check', price], (key) => checkAd(ad, price, key));
    if (next) onChecked(next);
  };
  return (
    <section className="unknown">
      <h3>What nobody has told you</h3>
      <ul>{hiddenParts(ad).map((part) => <li key={part}><span aria-hidden="true">?</span>{part}</li>)}</ul>
      <div className="two-ways">
        <div>
          <b>Send a mechanic</b>
          <p>Somebody in {cityText} looks at every part and tells only you. The seller pours the coffee.</p>
          <button type="button" className="plain" aria-disabled={isBusy || lacks > 0 || balance === null} onClick={send}>{isBusy ? 'One moment…' : `Check it for ${money(price)}`}</button>
        </div>
        <div>
          <b>Trust the seller</b>
          <p>What the ad says is true, but not everything. You see the rest when it is yours.</p>
        </div>
      </div>
      <Failed failure={failure} />
    </section>
  );
}

function Found({ ad, price, newPrice, speed }: { ad: AnyAd; price: number; newPrice: number | null; speed: number }) {
  const findings = ad.check.findings!;
  const repairs = repairsOf(findings);
  return (
    <section className="found">
      <h3>What the mechanic has found</h3>
      {findings.words && <p className="all-well">{findings.words}</p>}
      <ul>
        {partsOf(findings, (part) => partName(ad, part)).map(({ part, name, percent, price: repair, defect }) => (
          <li key={part} className={percent < 30 ? 'is-low' : percent < 60 ? 'is-worn' : undefined}>
            <span>{name}</span>
            <span className="track" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
            <span className="percent">{Math.round(percent)}% <small>{conditionText(percent)}</small></span>
            <span className="cost">{repair !== null && money(repair)}</span>
            {defect && <span className="defect"><b>{defect}</b> The seller has not told you. The first repair is a big one, but only once.</span>}
          </li>
        ))}
      </ul>
      {repairs.list.length === 0 ? <p>Nothing has to be repaired soon.</p> : (
        <dl className="load">
          <dt>To make the worn parts new</dt><dd>{money(repairs.price)}</dd>
          <dt>{isCarrierAd(ad) ? 'Time for the work' : 'Time in the workshop'}</dt><dd>{duration((repairs.minutes * 60_000) / speed)}</dd>
          <dt>Together with its price</dt><dd>{money(price + repairs.price)}{newPrice !== null && <small> A new one costs {money(newPrice)}.</small>}</dd>
        </dl>
      )}
      <p className="hint">You do not have to repair anything at once. Only you can see this list.</p>
    </section>
  );
}

function Buy({ ad, price, balance, speed, taken, onClose, onBought, onRefused }: { ad: AnyAd; price: number; balance: number | null; speed: number; onClose: () => void; onRefused: () => void } & Pick<Props, 'taken' | 'onBought'>) {
  const cityName = useCityName();
  const [name, setName] = useState(() => nextName(taken));
  const { run, isBusy, failure } = useDecision(`buy-used-${keyOf(ad)}`);
  useRefused(failure, onRefused);
  const lines = useLines();
  const isCarrier = isCarrierAd(ad);
  const nameId = useId();
  const send = async () => {
    const wished = name.trim();
    const made = await run([price, wished], (key) => buyUsed(ad, price, wished, key));
    if (made) onBought({ id: made.id, name: wished });
  };
  return (
    <Confirm title={`Buy the ${modelName(ad, lines)}?`} submit={`Buy it for ${money(price)}`} isBusy={isBusy} failure={failure} canSubmit={isCarrier || name.trim() !== ''} onSubmit={send} onClose={onClose}>
      <p>{ad.check.findings ? 'You know what is worn, and it stays like that until you repair it.' : 'Nobody has checked it for you. After you have paid, there is no way back.'}</p>
      <p>{isCarrier ? `It stands at ${standsAt(ad, lines) ?? cityName(ad.city)} then. Hired people drive it by themselves, so it needs no driver from you.` : `It stands in ${cityName(ad.city)} then, without a driver. One of yours can come by train, which takes ${trainText(speed)}.`} Until you have paid, somebody else can be quicker, also when you have a deal.</p>
      <p>Nobody looks after it until you choose who does. You can do that right after you have paid.</p>
      <div className="fields"><label htmlFor={nameId}>Its name</label><input id={nameId} value={name} maxLength={longestName} autoComplete="off" disabled={isBusy} onChange={(e) => setName(e.target.value)} /></div>
      <Bill what="Price" price={price} balance={balance} />
    </Confirm>
  );
}
