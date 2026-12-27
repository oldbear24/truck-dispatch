import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from './desk/Icon';

export interface Message {
  id: number;
  /** Id of the truck. Only the latest message about a truck is shown. */
  truck: number;
  title: string;
  /** Money that came in or went out. */
  amount?: string;
  detail: ReactNode;
  /** Something went wrong. */
  isBad?: boolean;
  /** Useful next steps. */
  actions?: { text: string; run: () => void }[];
}

const staysFor = 9000;

/** Short messages about what just happened. They leave on their own, but not while nobody is looking. */
export function Messages({ list, onDone }: { list: Message[]; onDone: (id: number) => void }) {
  const isHidden = useSyncExternalStore(onVisibility, () => document.hidden);
  return (
    <div className="messages" role="status">
      {list.map((m) => <Slip key={m.id} message={m} isHidden={isHidden} onDone={onDone} />)}
    </div>
  );
}

function onVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

interface SlipProps { message: Message; isHidden: boolean; onDone: (id: number) => void }

function Slip({ message: { id, title, amount, detail, isBad, actions = [] }, isHidden, onDone }: SlipProps) {
  const [isHeld, setIsHeld] = useState(false);
  useEffect(() => {
    if (isHeld || isHidden) return;
    const timer = setTimeout(() => onDone(id), staysFor);
    return () => clearTimeout(timer);
  }, [id, isHeld, isHidden, onDone]);
  return (
    <div className={isBad ? 'slip is-trouble' : 'slip'} onPointerEnter={() => setIsHeld(true)} onPointerLeave={() => setIsHeld(false)} onFocus={() => setIsHeld(true)} onBlur={() => setIsHeld(false)}>
      <p className="slip-title">{title}{amount && <>, <b className={amount.startsWith('+') ? undefined : 'is-bad'}>{amount}</b></>}</p>
      <button type="button" className="tool" aria-label="Close message" onClick={() => onDone(id)}><Icon name="close" /></button>
      <p className="slip-detail">{detail}</p>
      {actions.length > 0 && (
        <div className="slip-actions">
          {actions.map((a) => <button key={a.text} type="button" className="plain" onClick={() => { a.run(); onDone(id); }}>{a.text}</button>)}
        </div>
      )}
    </div>
  );
}
