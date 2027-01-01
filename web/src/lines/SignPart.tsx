import { useState } from 'react';
import { Dialog } from '../Dialog';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import '../numbers/numbers.css';
import { Bill, missing } from '../shop/Bill';
import { type Carrier, type Line, signCarrier } from './api';
import { reloadLines } from './useLines';
import { nameOf } from './words';

/** What stands on it: "299 204", "OK-NVT". */
export const Sign = ({ text }: { text: string }) => <span className="carrier-sign">{text}</span>;

/** The button for an own registration. A boat cannot have one, as in reality. */
export function OwnSign({ line, carrier, balance }: { line: Line; carrier: Carrier; balance: number | null }) {
  const [isOpen, setIsOpen] = useState(false);
  if (!carrier.sign || !line.looks?.sign) return null;
  return (
    <>
      <button type="button" className="plain" onClick={() => setIsOpen(true)}>Own registration</button>
      {isOpen && <SignDialog line={line} carrier={carrier} sign={carrier.sign} rule={line.looks.sign} balance={balance} onClose={() => setIsOpen(false)} />}
    </>
  );
}

type Rule = NonNullable<NonNullable<Line['looks']>['sign']>;
/** Only what may stand there, in capital letters. */
export const signText = (text: string, { of, letters }: Pick<Rule, 'of' | 'letters'>): string => text.toUpperCase().replace(of === 'letters' ? /[^A-Z]/g : /[^0-9]/g, '').slice(0, letters);

function SignDialog({ line, carrier, sign, rule, balance, onClose }: { line: Line; carrier: Carrier; sign: string; rule: Rule; balance: number | null; onClose: () => void }) {
  const start = sign.slice(0, -rule.letters);
  const [text, setText] = useState(carrier.isOwnSign ? sign.slice(-rule.letters) : '');
  const { run, isBusy, failure, clear } = useDecision(`sign-of-${carrier.id}`);
  const lacks = missing(rule.price, balance);
  const canPay = text.length === rule.letters && start + text !== sign && balance !== null && lacks === 0;
  const what = `${rule.letters} ${rule.of}`;
  const send = async (wanted: string, price: number) => {
    if (isBusy) return;
    if (await run([wanted, price], (key) => signCarrier(carrier.id, wanted, price, key)) !== undefined) { void reloadLines(); onClose(); }
  };
  return (
    <Dialog title={`Registration of ${nameOf(line.kind, carrier)}`} className="plate-dialog" isHeld={isBusy} onClose={onClose}>
      <form className="confirm" onSubmit={(e) => { e.preventDefault(); if (canPay) void send(text, rule.price); }}>
        <p className="large-sign"><Sign text={start + text.padEnd(rule.letters, '·')} /></p>
        <div className="fields"><label>
          Your {what}
          <input value={text} autoFocus autoComplete="off" autoCapitalize="characters" inputMode={rule.of === 'digits' ? 'numeric' : undefined} spellCheck={false} disabled={isBusy} onChange={(e) => { setText(signText(e.target.value, rule)); clear(); }} />
          <small>The beginning stays.</small>
        </label></div>
        <Failed failure={failure} />
        {lacks > 0 && <p className="notice">There is not enough money in the bank for that.</p>}
        <Bill what="An own registration" price={rule.price} balance={balance} />
        <div className="buttons">
          <button type="submit" className="action" aria-disabled={isBusy || !canPay}>{isBusy ? 'One moment…' : `Put it on for ${money(rule.price)}`}</button>
          <button type="button" className="plain" disabled={isBusy} onClick={onClose}>Cancel</button>
        </div>
        {carrier.isOwnSign && <p className="hint">Or go back to the usual one. That is free, but you do not get the money back. <button type="button" className="quiet" aria-disabled={isBusy} onClick={() => send('', 0)}>Take the usual one</button></p>}
      </form>
    </Dialog>
  );
}
