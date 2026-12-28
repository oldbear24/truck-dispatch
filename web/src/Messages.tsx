import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import type { Address } from './address';
import { Confetti } from './Confetti';
import { Icon } from './Icon';
import { Link } from './Link';
import { MailLink } from './mail/MailLink';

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
  /** Something to be happy about, once. */
  isParty?: boolean;
  /** Useful next steps. */
  links?: { text: string; to: Address | 'messages' }[];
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

export function onVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

interface SlipProps { message: Message; isHidden: boolean; onDone: (id: number) => void }

function Slip({ message: { id, title, amount, detail, isBad, isParty, links = [] }, isHidden, onDone }: SlipProps) {
  const [isHeld, setIsHeld] = useState(false);
  useEffect(() => {
    if (isHeld || isHidden) return;
    const timer = setTimeout(() => onDone(id), staysFor);
    return () => clearTimeout(timer);
  }, [id, isHeld, isHidden, onDone]);
  return (
    <div className={`slip${isBad ? ' is-trouble' : ''}${isParty ? ' is-party' : ''}`} onPointerEnter={() => setIsHeld(true)} onPointerLeave={() => setIsHeld(false)} onFocus={() => setIsHeld(true)} onBlur={() => setIsHeld(false)}>
      {isParty && <Confetti />}
      <p className="slip-title">{title}{amount && <>{isParty ? ' ' : ', '}<b className={amount.startsWith('+') ? undefined : 'is-bad'}>{amount}</b></>}</p>
      <button type="button" className="tool" aria-label="Close message" onClick={() => onDone(id)}><Icon name="close" /></button>
      <p className="slip-detail">{detail}</p>
      {links.length > 0 && (
        <div className="slip-links" onClick={() => onDone(id)}>
          {links.map((l) => (l.to === 'messages' ? <MailLink key={l.text} className="plain">{l.text}</MailLink> : <Link key={l.text} to={l.to} className="plain">{l.text}</Link>))}
        </div>
      )}
    </div>
  );
}
