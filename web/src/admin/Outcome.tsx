import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';

interface Done { text: string; id: number }

/** Says that the last action has worked. The focus goes there, because its button may be gone. */
export function useOutcome() {
  const [done, setDone] = useState<Done | null>(null);
  const say = useCallback((text: string) => setDone((old) => ({ text, id: (old?.id ?? 0) + 1 })), []);
  const clear = useCallback(() => setDone(null), []);
  return { outcome: done && <Outcome key={done.id} text={done.text} onClose={clear} />, say, clear };
}

function Outcome({ text, onClose }: { text: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current!.closest('.scroll')!.scrollTo({ top: 0 });
    box.current!.focus();
  }, []);
  return (
    <div ref={box} className="outcome" role="status" tabIndex={-1}>
      <Icon name="done" /><p>{text}</p>
      <button type="button" className="tool" aria-label="Close message" onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}
