import { type ReactNode, useId, useState } from 'react';
import { type FuelAmount, type FuelChoice, getNextFuel, type NextLoad, type Quote, setFuel, type TripFuel, type Truck } from '../api';
import { useCityName, useCityOfPlace } from '../cities';
import { Failed } from '../Failed';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import './fuel.css';
import { choiceIn, type Offer, type Offers, offersFor, useFuel, useStations } from './fuel';
import { BeforeAndAfter } from './Tank';
import { extraText, isCalm, litres, perLitre, placeText, planText, savesText, upper } from './words';

interface ChoiceProps {
  fuel: TripFuel;
  /** Null while they are loaded, after the player has opened them. */
  offers: Offers | null;
  /** Null while the plan decides. */
  chosen: FuelChoice | null;
  /** The trip begins after others, so its day may have other prices. */
  startsAt?: number;
  isBusy: boolean;
  onChoose: (choice: FuelChoice | null) => void;
  onOpen?: (isOpen: boolean) => void;
  /** What went wrong with the last choice. */
  children?: ReactNode;
}

/** Where a trip fills up, in one line, and the tank before and after it. Who wants to choose opens the rest. */
function Choice({ fuel, offers, chosen, startsAt, isBusy, onChoose, onOpen, children }: ChoiceProps) {
  const cityName = useCityName();
  const name = useId();
  const { until, usual } = useFuel() ?? {};
  const { options = [], canSkip = true, suggested } = offers ?? {};
  const now = choiceIn(fuel, chosen);
  const option = options.find((o) => o.at === now.at);
  const planned = fuel.stop && (options.find((o) => o.at === fuel.stop!.at)?.[fuel.stop.amount] ?? (usual === undefined ? undefined : { saves: fuel.stop.litres * (usual - fuel.stop.price) }));
  const hasChoice = onOpen !== undefined || options.length > 0;
  /** Buying nothing is no choice, so a place where the trip needs nothing more fills the tank. */
  const isPossible = (o: Offer, amount: FuelAmount) => o[amount] === undefined || o[amount].litres > 0;
  const place = (o: Offer) => onChoose({ at: o.at, amount: isPossible(o, now.amount) ? now.amount : 'full' });
  return (
    <section className="fuel-part" aria-label="Fuel" aria-busy={isBusy}>
      <p className="fuel-line" role="status"><Icon name="fuel" /><span>{planText(fuel, planned ?? undefined, cityName)}</span></p>
      {extraText(fuel) && <p className="fuel-line is-extra"><Icon name="warning" /><span>{extraText(fuel)}</span></p>}
      {!isCalm(fuel) && <BeforeAndAfter fuel={fuel} />}
      {children}
      {hasChoice && (
        <details onToggle={(e) => onOpen?.(e.currentTarget.open)}>
          <summary>{fuel.stop ? 'Choose where to fill up' : 'Fill up on this trip'}</summary>
          {isCalm(fuel) && <BeforeAndAfter fuel={fuel} />}
          {!offers ? <p className="hint" role="status">Looking for fuel stations…</p> : <fieldset className="fuel-places">
            <legend>Where</legend>
            <Row name={name} isChecked={now.at === 'none'} isOff={!canSkip} isSuggested={suggested === null} title="Not on this trip" detail={canSkip ? 'The tank is enough.' : 'The tank is not enough for this trip.'} onChoose={() => onChoose({ at: 'none', amount: 'full' })} />
            {options.map((o) => {
              const buy = o[now.amount] ?? o.full;
              const isFull = o.full?.litres === 0;
              return (
                <Row key={o.at} name={name} isChecked={now.at === o.at} isOff={isFull} isSuggested={suggested === o.at} title={upper(placeText(o, cityName))} price={o.price}
                  detail={isFull ? 'The tank is full there.' : buy && upper(savesText(buy.saves))} isLate={o.isLate === true} onChoose={() => place(o)} />
              );
            })}
          </fieldset>}
          {option && (
            <fieldset className="fuel-amounts">
              <legend>How much</legend>
              {([['full', 'Fill it up'], ['needed', 'Only what this trip needs']] as const).map(([amount, text]) => (
                <label key={amount}>
                  <input type="radio" name={`${name}-amount`} className="sr-only" checked={now.amount === amount} disabled={!isPossible(option, amount)} onChange={() => onChoose({ at: option.at, amount })} />
                  <span>{text}</span>
                  <small>{!isPossible(option, amount) ? 'Nothing' : option[amount] && litres(option[amount].litres)}</small>
                </label>
              ))}
            </fieldset>
          )}
          {startsAt !== undefined && until !== undefined && startsAt >= until && <p className="hint">These are the prices of today. The trip starts on a later day of the game, and pays the price of that day.</p>}
          <p className="hint">{usual !== undefined && `The usual price is ${perLitre(usual)}. `}A trip only pays for the fuel that it burns. What stays in the tank is for the next one.</p>
          {chosen && <button type="button" className="quiet" aria-disabled={isBusy} onClick={(e) => {
            if (isBusy) return;
            // This button goes away, so the keyboard goes on above it.
            e.currentTarget.closest('details')?.querySelector('summary')?.focus();
            onChoose(null);
          }}>Let the driver decide again</button>}
        </details>
      )}
    </section>
  );
}

interface RowProps {
  name: string;
  isChecked: boolean;
  isOff: boolean;
  isSuggested: boolean;
  title: string;
  price?: number;
  detail?: string;
  isLate?: boolean;
  onChoose: () => void;
}

const Row = ({ name, isChecked, isOff, isSuggested, title, price, detail, isLate = false, onChoose }: RowProps) => (
  <label>
    <input type="radio" name={name} className="sr-only" checked={isChecked} disabled={isOff} onChange={onChoose} />
    <span className="fuel-place">{title}{isSuggested && <> <em>Suggested</em></>}</span>
    {price !== undefined && <b>{perLitre(price)}</b>}
    <small>{detail}{isLate && <strong className="is-bad"><Icon name="warning" />Delivery gets late</strong>}</small>
  </label>
);

interface PartProps {
  quote: Pick<Quote, 'fuel' | 'departsAt'>;
  chosen: FuelChoice | null;
  /** The plan with the last choice is not there yet. */
  isBusy: boolean;
  /** The last choice was not possible any more, and why. */
  lost: string | null;
  onChoose: (choice: FuelChoice | null) => void;
}

/** The fuel in the plan of a trip. Without an answer about it, as from an older server, there is nothing to see. */
export function FuelPart({ quote: { fuel, departsAt }, chosen, isBusy, lost, onChoose }: PartProps) {
  if (!fuel) return null;
  return (
    <Choice fuel={fuel} offers={{ options: fuel.options ?? [], canSkip: fuel.canSkip ?? true, suggested: fuel.suggested }} chosen={chosen} startsAt={departsAt} isBusy={isBusy} onChoose={onChoose}>
      {lost !== null && <p className="notice" role="alert">{lost} The plan has chosen again.</p>}
    </Choice>
  );
}

/** The same for a load that is booked. What the player chooses is sent at once. */
export function NextFuel({ truck, load }: { truck: Pick<Truck, 'id'>; load: NextLoad }) {
  const cityOfPlace = useCityOfPlace();
  const prices = useFuel();
  const stations = useStations();
  const { run, isBusy, failure } = useDecision(`fuel-of-${truck.id}-${load.freightId}`);
  /** Until the live connection has the new plan. */
  const [wanted, setWanted] = useState<{ choice: FuelChoice | null; before: string } | null>(null);
  const { fuel } = load;
  const known = JSON.stringify(fuel);
  const [isOpen, setIsOpen] = useState(false);
  // Only for somebody who looks at them, and again after the plan of this load has changed.
  const { data, error } = useLoaded(async () => (isOpen ? (await getNextFuel(truck.id, load.freightId)).fuel : null), isOpen && `${stations} ${known}`);
  if (!fuel) return null;
  const some = offersFor(fuel, cityOfPlace(load.legs[0]?.fromPlace ?? null), prices);
  // An older server does not know the question. Then the page offers what it knows itself.
  const offers = data?.options ? data : !isOpen || data || error ? some : null;
  const isWaiting = wanted?.before === known;
  const choose = async (choice: FuelChoice | null) => {
    if (await run(choice, (key) => setFuel(truck.id, load.freightId, choice, key)) !== undefined) setWanted({ choice, before: known });
  };
  return (
    <Choice fuel={fuel} offers={offers} chosen={isWaiting ? wanted.choice : fuel.chosen ? choiceIn(fuel, null) : null} startsAt={load.departsAt} isBusy={isBusy} onChoose={choose} onOpen={setIsOpen}>
      <Failed failure={failure} />
    </Choice>
  );
}
