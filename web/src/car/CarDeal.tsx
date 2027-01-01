import { type FormEvent, useId, useState } from 'react';
import { Failed } from '../Failed';
import { kilometres, clock, money, plural, roundChange } from '../format';
import { CarPicture, type CarLook, carPaint } from '../garage';
import type { Text } from '../happenings';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { inventedPlate } from '../plates/plate';
import { Bill, missing } from '../shop/Bill';
import { ColourChoice } from '../shop/ColourChoice';
import { longestName, nextName } from '../shop/vehicle';
import { buyCar, type NewCar, type OwnerCar, paintCar, type UsedCar } from './api';
import './car.css';
import { CarShow } from './CarShow';
import { lookOfCar } from './CarPage';
import { reloadCar, useCar } from './useCar';
import { aboutCar, carName, isCarModel, usedWord } from './words';

type Offer = (NewCar & { used?: undefined }) | (UsedCar & { used: true; litresPer100Km?: undefined });
const modelOf = (o: Offer): string => (o.used ? `${usedWord}${o.id}` : o.model);
const offersOf = (own: OwnerCar | null): Offer[] => (own?.offers ? [...own.offers.new, ...own.offers.used.map((u) => ({ ...u, used: true as const }))] : []);
/** Whether the address of the dealer asks for a small car, also before the offers are loaded. */
export const isCarOffer = (model: string | undefined): boolean => !!model && (isCarModel(model) || model.startsWith(usedWord));
export const useCarOffer = (model: string | undefined): Offer | undefined => offersOf(useCar()).find((o) => modelOf(o) === model);
const looksNew = (model: Offer['model']): CarLook => ({ model, main: carPaint[model][0], second: carPaint[model][1], plate: inventedPlate('CZ', 4) });

/** The small cars in the list of the dealer, for somebody who has none. */
export function CarModels({ chosen, balance }: { chosen: string | undefined; balance: number | null }) {
  const own = useCar();
  const all = offersOf(own);
  if (!all.length) return null;
  return (
    <section className="models" aria-label="Small cars">
      <h3>Small cars for yourself</h3>
      <ul>
        {all.map((o) => (
          <li key={modelOf(o)}>
            <Link to={{ panel: 'trucks', isDealer: true, model: modelOf(o) }} data-choice={`model-${modelOf(o)}`} aria-current={modelOf(o) === chosen || undefined}>
              <CarPicture car={looksNew(o.model)} width={104} height={66} alt="" />
              <span className="called">{carName[o.model]}</span>
              <span className="price">{money(o.price)}</span>
              <span className="hint">{o.used ? `Used, ${plural(o.years, 'year')}, ${kilometres(o.km * 1000)}` : 'Only to buy'}</span>
              {missing(o.price, balance) > 0 && <span className="hint">Not enough money yet</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One small car at the dealer, in the colours that the player wants. */
export function CarDeal({ offer, taken, balance, onSay }: { offer: Offer; /** The names of all own vehicles. */ taken: readonly string[]; balance: number | null; onSay: (text: Text) => void }) {
  const { model, price } = offer;
  const [name, setName] = useState(() => nextName(taken));
  const [main, setMain] = useState<string>(carPaint[model][0]);
  const [second, setSecond] = useState<string>(carPaint[model][1]);
  const { run, isBusy, failure, clear } = useDecision('dealer-car');
  const field = useId();
  const lacks = missing(price, balance);
  const isUnclear = failure?.isUnclear ?? false;
  const canAgree = isUnclear || (balance !== null && lacks === 0);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canAgree) return;
    const wish = { ...(offer.used ? { usedId: offer.id } : { model }), name: name.trim(), look: { main, second }, price };
    if (await run(wish, (key) => buyCar(wish, key)) === undefined) return;
    await reloadCar();
    leave({ panel: 'trucks', isCar: true });
    onSay({ truck: -950, title: `${wish.name} is yours`, amount: roundChange(-price), detail: 'It stands in your home city. Tap any place on the map, and you drive there.', links: [{ text: 'Drive somewhere', to: { panel: 'map', isCar: true } }] });
  };
  return (
    <form className="deal" onSubmit={submit}>
      <div className="scroll plan">
        <div className="plan-head"><h2>{carName[model]} <small>{offer.used ? 'Used small car' : 'New small car'}</small></h2><p className="about-model">{aboutCar[model]}</p></div>
        <div className="plan-side"><CarShow look={{ ...looksNew(model), main, second }} text={carName[model]} /></div>
        <div className="plan-facts">
          <dl className="load">
            {offer.used ? <><dt>Age</dt><dd>{plural(offer.years, 'year')}</dd><dt>It has driven</dt><dd>{kilometres(offer.km * 1000)}</dd><dt>It stands here until</dt><dd>{clock(offer.until)}</dd></>
              : <><dt>Fuel</dt><dd>{offer.litresPer100Km} l for 100 km</dd></>}
          </dl>
          <ul className="pros">
            <li className="is-good"><Icon name="done" />You drive it yourself, to any place on the map, and it stays there as long as you like.</li>
            <li className="is-good"><Icon name="done" />Its fuel and its upkeep are in the price of each trip. Nobody has to look after it.</li>
            <li><Icon name="out" />It takes no freight, and its small jobs pay for little more than the fuel. Nobody needs one.</li>
          </ul>
          <ColourChoice id="car-main" legend="Main colour" usual={carPaint[model][0]} colour={main} onPaint={setMain} />
          <ColourChoice id="car-second" legend="Second colour" usual={carPaint[model][1]} colour={second} onPaint={setSecond} />
          <div className="fields">
            <label htmlFor={field}>Its name</label>
            <div className="with-button">
              <input id={field} value={name} maxLength={longestName} autoComplete="off" disabled={isBusy} onChange={(e) => { setName(e.target.value); clear(); }} />
              <button type="button" className="plain" disabled={isBusy} onClick={() => { setName(nextName(taken, name)); clear(); }}>Another idea</button>
            </div>
          </div>
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        {!isUnclear && lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        <div className="result">
          {isUnclear ? <p><span>It is paid only once</span>{money(price)}</p> : <Bill what="Price" price={price} balance={balance} />}
          <button type="submit" className="action" aria-disabled={isBusy || !canAgree}>{isBusy ? 'One moment…' : isUnclear ? 'Try again' : `Buy ${name.trim() || 'it'}`}</button>
        </div>
      </div>
    </form>
  );
}

/** Other colours and another name for the own one. */
export function CarStudio({ own, balance }: { own: OwnerCar & { car: NonNullable<OwnerCar['car']> }; balance: number | null }) {
  const { car, lookPrice } = own;
  const [name, setName] = useState(car.name);
  const [look, setLook] = useState(car.look);
  const { run, isBusy, failure, clear } = useDecision('car-look');
  const isPainted = look.main !== car.look.main || look.second !== car.look.second;
  const isNew = isPainted || name.trim() !== car.name;
  const price = isPainted ? lookPrice : 0;
  const canPay = isNew && name.trim() !== '' && balance !== null && missing(price, balance) === 0;
  const pay = async () => {
    if (!canPay || await run([name.trim(), look, price], (key) => paintCar(name.trim(), look, price, key)) === undefined) return;
    await reloadCar();
    leave({ panel: 'trucks', isCar: true });
  };
  const paint = (change: Partial<typeof look>) => { setLook({ ...look, ...change }); clear(); };
  return (
    <div className="deal">
      <div className="scroll plan">
        <div className="plan-head"><button type="button" className="quiet way-back" onClick={() => leave({ panel: 'trucks', isCar: true })}><Icon name="back" />{car.name}</button><h2>Paint and rename</h2></div>
        <div className="plan-side"><CarShow look={lookOfCar({ ...car, look })} text={car.name} /></div>
        <div className="plan-facts">
          <div className="fields"><label>Its name<input value={name} maxLength={longestName} autoComplete="off" onChange={(e) => { setName(e.target.value); clear(); }} /><small>A name is free.</small></label></div>
          <p className="hint">New paint costs {money(lookPrice)}, for both colours together.</p>
          <ColourChoice id="car-main" legend="Main colour" usual={carPaint[car.model][0]} colour={look.main} onPaint={(main) => paint({ main })} />
          <ColourChoice id="car-second" legend="Second colour" usual={carPaint[car.model][1]} colour={look.second} onPaint={(second) => paint({ second })} />
        </div>
      </div>
      <div className="actions">
        <Failed failure={failure} />
        <div className="result">
          <Bill what="Price" price={price} balance={balance} />
          <button type="button" className="action" aria-disabled={isBusy || !canPay} onClick={() => void pay()}>{isBusy ? 'One moment…' : price ? `Pay ${money(price)}` : 'Keep it'}</button>
        </div>
      </div>
    </div>
  );
}
