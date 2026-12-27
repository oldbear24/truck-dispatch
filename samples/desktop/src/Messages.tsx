import { useEffect, useState } from 'react';
import { Icon } from './desk/Icon';

export interface Message {
  id: number;
  /** Number of the truck. Only the latest message about a truck is shown. */
  truck: number;
  title: string;
  /** Money that came in or went out. */
  amount?: string;
  detail: string;
  /** A useful next step. */
  action?: { text: string; run: () => void };
}

const staysFor = 9000;

/** Short messages about what just happened. They leave on their own. */
export function Messages({ list, onDone }: { list: Message[]; onDone: (id: number) => void }) {
  return (
    <div className="messages" role="status">
      {list.map((m) => <Slip key={m.id} message={m} onDone={onDone} />)}
    </div>
  );
}

function Slip({ message: { id, title, amount, detail, action }, onDone }: { message: Message; onDone: (id: number) => void }) {
  const [isHeld, setIsHeld] = useState(false);
  useEffect(() => {
    if (isHeld) return;
    const timer = setTimeout(() => onDone(id), staysFor);
    return () => clearTimeout(timer);
  }, [id, isHeld, onDone]);
  return (
    <div className="slip" onPointerEnter={() => setIsHeld(true)} onPointerLeave={() => setIsHeld(false)} onFocus={() => setIsHeld(true)} onBlur={() => setIsHeld(false)}>
      <p className="slip-title">{title}{amount && <>, <b className={amount.startsWith('+') ? undefined : 'is-bad'}>{amount}</b></>}</p>
      <button type="button" className="tool" aria-label="Close message" onClick={() => onDone(id)}><Icon name="close" /></button>
      <p className="slip-detail">{detail}</p>
      {action && <button type="button" className="plain" onClick={() => { action.run(); onDone(id); }}>{action.text}</button>}
    </div>
  );
}
