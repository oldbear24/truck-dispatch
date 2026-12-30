import { useState } from 'react';
import { getDealer, type PlateOf, setPlate } from '../api';
import { Dialog } from '../Dialog';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { NumberPlate } from '../plates/NumberPlate';
import type { Plate } from '../plates/plate';
import { Bill, missing } from '../shop/Bill';
import './numbers.css';
import { isOwnText, longest, plateText, shortest } from './plates';

interface Props {
  of: PlateOf;
  id: number;
  /** Such as "Božena" or "Trailer 3". */
  name: string;
  plate: Plate | null | undefined;
  balance: number | null;
}

/** The button that opens the choice of an own text. Without a plate, as from an older server, there is nothing. */
export function OwnPlate(props: Props) {
  const [isOpen, setIsOpen] = useState(false);
  if (!props.plate) return null;
  return (
    <>
      <button type="button" className="plain" onClick={() => setIsOpen(true)}>Own number plate</button>
      {isOpen && <PlateDialog {...props} plate={props.plate} onClose={() => setIsOpen(false)} />}
    </>
  );
}

/** An own text for the plate, with a picture of it while the player types. */
export function PlateDialog({ of, id, name, plate, balance, onClose }: Props & { plate: Plate; onClose: () => void }) {
  const isOwn = isOwnText(plate);
  const [text, setText] = useState(isOwn ? plate.text : '');
  const { data: prices, reload } = useLoaded(getDealer);
  const { run, isBusy, failure, clear } = useDecision(`plate-${of}-${id}`);
  const price = prices?.plate ?? null;
  const lacks = missing(price, balance);
  const isSame = text === plate.text;
  const canPay = text.length >= shortest && !isSame && price !== null && balance !== null && lacks === 0;
  const send = async (wanted: string, cost: number) => {
    if (await run({ text: wanted, price: cost }, (key) => setPlate(of, id, wanted, cost, key)) !== undefined) onClose();
    else reload(); // the price may be another one now
  };
  return (
    <Dialog title={`Number plate of ${name}`} className="plate-dialog" isHeld={isBusy} onClose={onClose}>
      <form className="confirm" onSubmit={(e) => { e.preventDefault(); if (canPay) send(text, price); }}>
        <NumberPlate plate={text ? { ...plate, text } : plate} className="large-plate" />
        <div className="fields"><label>
          Your text
          <input value={text} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={isBusy} onChange={(e) => { setText(plateText(e.target.value)); clear(); }} />
          <small>{shortest} to {longest} letters and numbers. The country stays. Everybody can read it, and no other vehicle in the game can have the same text.</small>
        </label></div>
        <Failed failure={failure} />
        {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
        <Bill what="An own text" price={price} balance={balance} />
        <div className="buttons">
          <button type="submit" className="action" aria-disabled={isBusy || !canPay}>{isBusy ? 'One moment…' : price === null ? 'Put it on' : `Put it on for ${money(price)}`}</button>
          <button type="button" className="plain" disabled={isBusy} onClick={onClose}>Cancel</button>
        </div>
        {isOwn && <p className="hint">Or go back to a usual plate. That is free, but you do not get the money back. <button type="button" className="quiet" aria-disabled={isBusy} onClick={() => send('', 0)}>Take a usual plate</button></p>}
      </form>
    </Dialog>
  );
}
