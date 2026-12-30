import { type ReactNode, useState } from 'react';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { useSeenAmount } from './amounts';

interface AskProps {
  about: string;
  /** What is decided, if there is more than one way. */
  decision?: unknown;
  label: string;
  title: string;
  submit: string;
  /** What it costs now. */
  price?: number;
  /** What comes back now. */
  back?: number;
  balance?: number | null;
  isQuiet?: boolean;
  /** The one thing to do here. */
  isMain?: boolean;
  action: (key: string) => Promise<unknown>;
  children: ReactNode;
}

/** A button that first says what happens. If the amount changes while the question is open, it asks once more. */
export function Ask({ about, decision = about, label, title, submit, price, back, balance = null, isQuiet, isMain, action, children }: AskProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { run, isBusy, failure, clear } = useDecision(about);
  const amount = price ?? back ?? 0;
  const { old, accept } = useSeenAmount(isOpen ? 'open' : `closed ${amount}`, amount);
  const lacks = price ? missing(price, balance) : 0;
  const go = async () => {
    if (old !== null) {
      clear();
      accept();
      return;
    }
    if (await run({ decision, ...(price !== undefined && { price }) }, action) !== undefined) setIsOpen(false);
  };
  return (
    <>
      <button type="button" className={isMain ? 'action' : isQuiet ? 'quiet' : 'plain'} onClick={() => setIsOpen(true)}>{label}</button>
      {isOpen && (
        <Confirm title={title} submit={old === null ? submit : 'I have seen it'} isBusy={isBusy} failure={old === null ? failure : null} canSubmit={old !== null || lacks === 0} onSubmit={go} onClose={() => { setIsOpen(false); clear(); }}>
          {children}
          {old !== null && <Changed old={old} now={amount} isBack={price === undefined} />}
          {lacks > 0 && <p className="notice">You need {money(Math.ceil(lacks / 100) * 100)} more.</p>}
        </Confirm>
      )}
    </>
  );
}

/** Says that an amount is another one than the player has seen. */
export const Changed = ({ old, now, isBack = false }: { old: number; now: number; isBack?: boolean }) => (
  <p className="notice" role="alert"><b>{isBack ? 'You get another amount now.' : 'This has another price now.'}</b> It is {money(now)}, and it was {money(old)}.</p>
);
