import { useEffect, useRef } from 'react';
import { Secret } from '../Secret';

/** Shows a new recovery code. Nobody can read it again, so the player goes on only with a click. */
export function RecoveryCode({ code, done, onDone }: { code: string; done: string; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current!.focus();
    const hold = (e: BeforeUnloadEvent) => e.preventDefault(); // a reload would lose it
    addEventListener('beforeunload', hold);
    return () => removeEventListener('beforeunload', hold);
  }, []);
  return (
    <div ref={box} className="recovery-code" tabIndex={-1}>
      <p>If you forget your password, you need this code to set a new one. Write it down or save it, because <b>it is shown only now</b>.</p>
      <Secret name="Your recovery code" text={code} />
      <p className="hint">It works once. After that you get a new one.</p>
      <button type="button" className="action" onClick={onDone}>{done}</button>
    </div>
  );
}
