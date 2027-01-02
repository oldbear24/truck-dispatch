import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type DriverMessage, type Option, type Truck, answerMessage } from '../api';
import { Dialog } from '../Dialog';
import { money, past } from '../format';
import { signedBy } from '../cards/words';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { onVisibility } from '../Messages';
import { Trouble } from '../panels/Trouble';
import { Face } from '../people/Face';
import './mail.css';
import type { Mail } from './useMail';
import { decidedText, fineText, headline, inOrder, isWaiting, nameOfOption, optionText, radioText, strengthsOf, timeText } from './words';

interface Props {
  mail: Mail;
  fleet: Truck[];
  /** Of every company with a vehicle. */
  companyName: (id: number) => string | undefined;
  now: number;
  onClose: () => void;
}

/** Everything that the drivers have written, above any panel. */
export function MailDrawer({ mail, fleet, companyName, now, onClose }: Props) {
  const { list, error, reload, markRead, answers, onAnswered } = mail;
  const isHidden = useSyncExternalStore(onVisibility, () => document.hidden, () => false);
  /** New when the player saw them first. They are read now, but keep their mark until the drawer closes. */
  const [fresh] = useState(() => new Set<number>());
  for (const m of list ?? []) if (!m.isRead) fresh.add(m.id);
  useEffect(() => { if (!isHidden) markRead(); }, [isHidden, markRead]);
  // A short message that opened this is gone, so the browser may not find the way back.
  useEffect(() => () => {
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('.mail-button')?.focus(); });
  }, []);
  return (
    <Dialog title="Messages of your drivers" className="mail" onClose={onClose}>
      <button type="button" className="tool" aria-label="Close messages" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
      {error && <Trouble what="The list" isOld={list !== null} error={error} onRetry={reload} />}
      {!list?.length && !error && <p className="hint">No messages yet. When something happens on the road, your drivers write to you here.</p>}
      <ol>
        {list && inOrder(list, now).map((m) => (
          <li key={m.id}>
            <Item message={m} isNew={fresh.has(m.id)} chosen={answers.get(m.id)} companyName={companyName} isMine={fleet.some((t) => t.id === m.truckId)} now={now} onAnswered={onAnswered} onRefused={reload} />
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

interface ItemProps {
  message: DriverMessage;
  isNew: boolean;
  /** What the player has answered on this page. */
  chosen?: Option;
  /** Of every company with a vehicle. */
  companyName: (id: number) => string | undefined;
  /** The vehicle is still in the company. */
  isMine: boolean;
  now: number;
  onAnswered: (id: number, option: Option) => void;
  onRefused: () => void;
}

function Item({ message: m, isNew, chosen, companyName, isMine, now, onAnswered, onRefused }: ItemProps) {
  const { run, isBusy, failure } = useDecision(`message-${m.id}`);
  const result = useRef<HTMLParagraphElement>(null);
  const isOpen = isWaiting(m, now);
  const isCard = m.kind === 'postcard';
  const strengths = strengthsOf(m.kind, m.options);
  const nameOf = (o: Option) => nameOfOption(m.kind, o, companyName);
  // The button that had the focus is gone after an answer.
  useEffect(() => { if (chosen) result.current?.focus(); }, [chosen]);
  const answer = async (o: Option) => {
    if (isBusy) return;
    // The same answer twice changes nothing, so it needs no key.
    if (await run(o.id, async () => { await answerMessage(m.id, o.id, o.serviceTruck?.id); return true; })) onAnswered(m.id, o);
    else onRefused(); // it may be too late
  };
  return (
    <article className={isOpen ? 'mail-item is-open' : 'mail-item'} aria-label={headline(m)}>
      <header>
        <Face face={m.driver.face} age={m.driver.age} size={48} />
        <div>
          <h3>{isCard ? headline(m) : m.driver.name}{isNew && <> <span className="mail-new">New</span></>}</h3>
          <p>{isCard ? `${signedBy(m) ? `${signedBy(m)} with ` : ''}${m.truckName}` : <>{m.truckName}{m.near && `, near ${m.near}`}</>}. {past(m.at)}</p>
        </div>
      </header>
      <blockquote>{m.text}</blockquote>
      {isOpen && (
        <>
          {fineText(m) && <p>{fineText(m)}</p>}
          {radioText(m) && <p>{radioText(m)}</p>}
          <p className="mail-time">{timeText(m, now)}</p>
          <div className="mail-options" role="group" aria-label="Your answer">
            {m.options.map((o) => <OptionButton key={o.id} option={o} name={nameOf(o)} strength={strengths.get(o.id)} isBusy={isBusy} onClick={() => answer(o)} />)}
          </div>
        </>
      )}
      {failure && <p className="notice" role="alert"><b>{failure.title}</b> {failure.text}</p>}
      {isCard && m.place && <Link to={{ panel: 'notebook', isCards: true, card: m.place }} className="plain">Look at the postcard</Link>}
      {!isOpen && !isCard && <p ref={result} className="mail-decided" tabIndex={-1} role={chosen && 'status'}><Icon name={m.answer ? 'done' : m.kind === 'closed' ? 'closed' : 'hold'} />{decidedText(m, chosen, chosen?.serviceTruck ? nameOf(chosen) : undefined)}</p>}
      {isMine && !isCard && <Link to={{ panel: 'map', truck: m.truckId }} className="quiet">Show {m.truckName} on the map</Link>}
    </article>
  );
}

function OptionButton({ option, name, strength, isBusy, onClick }: { option: Option; name: string; /** What is best about it. */ strength?: string; isBusy: boolean; onClick: () => void }) {
  const { arrives, earns, ferry } = optionText(option);
  return (
    <button type="button" className="mail-option" aria-disabled={isBusy} onClick={onClick}>
      <b>{name}{strength && <> <small className={strength.includes(' and ') ? 'is-best' : undefined}>{strength}</small></>}</b>
      {option.price > 0 && <b className="price">{money(option.price)}</b>}
      <span>{ferry && `${ferry}. `}<span className={option.isLate ? 'is-bad' : undefined}>{arrives}.</span> <span className={option.profit < 0 ? 'is-bad' : undefined}>{earns}.</span></span>
    </button>
  );
}
