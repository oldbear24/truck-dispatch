import { type FormEvent, useState } from 'react';
import { type Me, recover } from '../api';

interface Props {
  username: string;
  onUsername: (name: string) => void;
  onDone: (me: Me, code: string) => void;
  onBack: () => void;
}

/** Sets a new password with the recovery code. */
export function Recover({ username, onUsername, onDone, onBack }: Props) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { recoveryCode, ...me } = await recover({ username, code, password });
      onDone(me, recoveryCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <label>
        Username
        <input value={username} onChange={(e) => onUsername(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false} />
      </label>
      <label>
        Recovery code
        <input value={code} onChange={(e) => setCode(e.target.value)} required maxLength={100} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="code-hint" />
        <small id="code-hint">You got it when you started your company. Small letters and missing hyphens are fine.</small>
      </label>
      <label>
        New password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" aria-describedby="new-password-hint" />
        <small id="new-password-hint">At least 8 characters. All other devices are signed out.</small>
      </label>
      <p className="about">No code? Ask the person who runs this server for a new password.</p>
      <div className="actions">
        {error && <p className="notice" role="alert">{error}</p>}
        <button type="submit" className="action" aria-disabled={busy}>Set the new password</button>
        <button type="button" className="quiet" onClick={onBack}>Back to sign in</button>
      </div>
    </form>
  );
}
