import { type FormEvent, useState } from 'react';
import { type Me, renewCode } from '../api';
import { Dialog } from '../Dialog';
import { useSwitch } from '../hooks/useSwitch';
import './account.css';
import { RecoveryCode } from './RecoveryCode';

interface Props {
  username: string;
  hasCode: boolean;
  /** Tells whether there is a new code now. */
  onClose: (isNew: boolean) => void;
}

/** A signed-in player gets a new recovery code for the password. */
function NewCode({ username, hasCode, onClose }: Props) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setCode((await renewCode(password)).recoveryCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setPassword('');
    setBusy(false);
  };
  return (
    <Dialog title={code === null ? 'New recovery code' : 'Your recovery code'} isHeld={code !== null || busy} onClose={() => onClose(false)}>
      {code !== null ? <RecoveryCode code={code} done="I have saved it" onDone={() => onClose(true)} /> : (
        <form onSubmit={submit}>
          <p>With a recovery code you can set a new password when you have forgotten yours.{hasCode && ' A new code replaces the one that you have now.'}</p>
          <div className="fields">
            <input hidden readOnly value={username} autoComplete="username" />
            <label>
              Your password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
            </label>
            {error && <p className="notice" role="alert">{error}</p>}
            <div className="buttons">
              <button type="submit" className="action" aria-disabled={busy}>Show me a code</button>
              <button type="button" className="plain" onClick={() => onClose(false)}>Not now</button>
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Suggests a recovery code to players who have none. They can put it away in this browser. */
export function CodeHint({ me, onNew }: { me: Me; onNew: () => void }) {
  const [isShown, show] = useSwitch(`truck-dispatch-code-hint-${me.company.id}`);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      {isShown && (
        <section className="card code-hint">
          <h2>Never lose your company</h2>
          <p className="hint">With a recovery code you can get back in if you forget your password. It takes a moment.</p>
          <div className="buttons">
            <button type="button" className="plain" onClick={() => setIsOpen(true)}>Create a code</button>
            <button type="button" className="quiet" onClick={(e) => {
              e.currentTarget.closest<HTMLElement>('[data-panel]')!.focus();
              show(false);
            }}>Put away</button>
          </div>
        </section>
      )}
      {isOpen && (
        <NewCode username={me.username} hasCode={false} onClose={(isNew) => {
          setIsOpen(false);
          if (!isNew) return;
          show(true); // for the day when an admin resets the account, which ends the code
          onNew();
        }} />
      )}
    </>
  );
}

export function AccountCard({ me, hasCode, onNew }: { me: Me; hasCode: boolean; onNew: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <section className="card">
        <h2>Your account</h2>
        <p className="hint">You are signed in as {me.username}. {hasCode ? 'You have a recovery code for a forgotten password.' : 'You have no recovery code yet.'}</p>
        <button type="button" className="quiet" onClick={() => setIsOpen(true)}>Create a new recovery code</button>
      </section>
      {isOpen && (
        <NewCode username={me.username} hasCode={hasCode} onClose={(isNew) => {
          setIsOpen(false);
          if (isNew) onNew();
        }} />
      )}
    </>
  );
}
