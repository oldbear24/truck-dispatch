import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { useAction } from './useAction';

interface Props {
  title: string;
  /** The words on the button. */
  submit: string;
  isDangerous?: boolean;
  /** The username of the admin, if the action needs the password again. */
  confirmAs?: string;
  reason: 'needed' | 'optional';
  /** Who reads the reason. */
  reasonHint: string;
  /** What happens, and what the player sees of it. */
  effect: (reason: string) => ReactNode;
  /** Closes the dialog if it worked, and throws if it did not. */
  action: (o: { adminPassword: string; reason: string; key: string }) => Promise<void>;
  onClose: () => void;
  /** More fields. */
  children?: ReactNode;
}

/** One action of an admin: the fields, what will happen, and the password if it is needed. */
export function ActionDialog({ title, submit, isDangerous = false, confirmAs, reason: need, reasonHint, effect, action, onClose, children }: Props) {
  const [reason, setReason] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const password = useRef<HTMLInputElement>(null);
  const { run, isBusy, error } = useAction();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      try {
        await action({ adminPassword, reason, key });
      } catch (e) {
        if (e instanceof Error && e.message === 'The password is wrong.') {
          setAdminPassword('');
          password.current?.focus();
        }
        throw e;
      }
    });
  };
  return (
    <Dialog title={title} isDangerous={isDangerous} isHeld={isBusy} onClose={onClose}>
      <form className="fields" onSubmit={onSubmit}>
        {children}
        <label>
          {need === 'needed' ? 'Reason' : 'Reason (optional)'}
          <input value={reason} onChange={(e) => setReason(e.target.value)} required={need === 'needed'} minLength={need === 'needed' ? 3 : undefined} maxLength={200} autoComplete="off" />
          <small>{reasonHint}</small>
        </label>
        <div className="effect">{effect(reason)}</div>
        {confirmAs !== undefined && (
          <>
            <input hidden readOnly value={confirmAs} autoComplete="username" />
            <label>
              Your own password
              <input ref={password} type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} required autoComplete="current-password" />
              <small>So that nobody else can do this on your computer.</small>
            </label>
          </>
        )}
        {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
        <div className="buttons">
          <SubmitButton isDangerous={isDangerous} isBusy={isBusy}>{submit}</SubmitButton>
          <button type="button" className="plain" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

export function SubmitButton({ isDangerous = false, isBusy, children }: { isDangerous?: boolean; isBusy: boolean; children: ReactNode }) {
  return (
    <button type="submit" className={isDangerous ? 'danger' : 'action'} aria-disabled={isBusy}>
      {isDangerous && <Icon name="warning" />}{isBusy ? 'One moment…' : children}
    </button>
  );
}
