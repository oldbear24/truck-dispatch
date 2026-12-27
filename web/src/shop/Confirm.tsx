import type { ReactNode } from 'react';
import type { Failure } from '../decision';
import { Dialog } from '../Dialog';
import { Failed } from '../Failed';

interface Props {
  title: string;
  /** The words on the button. */
  submit: string;
  isBusy: boolean;
  failure: Failure | null;
  canSubmit?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  /** What happens then. */
  children: ReactNode;
}

/** Asks once more before something that cannot be undone. After a failure it stays open, and says why. */
export function Confirm({ title, submit, isBusy, failure, canSubmit = true, onSubmit, onClose, children }: Props) {
  return (
    <Dialog title={title} isHeld={isBusy} onClose={onClose}>
      <form className="confirm" onSubmit={(e) => { e.preventDefault(); if (canSubmit) onSubmit(); }}>
        {children}
        <Failed failure={failure} />
        <div className="buttons">
          <button type="submit" className="action" aria-disabled={isBusy || !canSubmit}>{isBusy ? 'One moment…' : submit}</button>
          <button type="button" className="plain" disabled={isBusy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}
