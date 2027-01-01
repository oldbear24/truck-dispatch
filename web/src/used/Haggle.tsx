import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Failed } from '../Failed';
import { money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { isCalm } from '../motion';
import { Face } from '../people/Face';
import '../people/people.css';
import { type AnyAd, keyOf, talkTo } from './api';
import { useRefused } from './useRefused';
import { lastOffer, offerOf, offersText, ownOffer, steps } from './words';

/** A short talk about the price: three offers at most, and the seller answers each of them at once. */
export function Haggle({ ad, onChanged, onRefused }: { ad: AnyAd; onChanged: (ad: AnyAd) => void; onRefused: () => void }) {
  const { seller, talk } = ad;
  const { run, isBusy, failure, clear } = useDecision(`talk-${keyOf(ad)}`);
  useRefused(failure, onRefused);
  const [own, setOwn] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const ownId = useId();
  const box = useRef<HTMLElement>(null);
  const said = talk?.lines.length ?? 0;
  const before = useRef(said);
  // What the seller has just said must be in the picture.
  useEffect(() => {
    if (before.current !== said) box.current?.scrollIntoView({ block: 'nearest', behavior: isCalm() ? 'auto' : 'smooth' });
    before.current = said;
  }, [said]);
  const say = async (offer: number | null) => {
    const next = await run([talk?.lines.length ?? 0, offer], (key) => talkTo(ad, offer, key));
    if (!next) return;
    setOwn('');
    onChanged(next);
  };
  const sayOwn = (e: FormEvent) => {
    e.preventDefault();
    if (!talk) return;
    const found = ownOffer(own, talk.price, lastOffer(talk));
    if ('why' in found) return setWhy(found.why);
    say(found.cents);
  };
  const face = <Face face={seller.face} age={seller.age ?? 45} size={56} isGlad={talk?.state === 'agreed'} />;
  if (!talk) {
    return (
      <section ref={box} className="haggle">
        <h3>The price</h3>
        <div className="invite">
          {face}
          <p>You can make {seller.name} three offers. Only the seller knows how low the price can go. A very low offer can end the talk.</p>
          <button type="button" className="plain" aria-disabled={isBusy} onClick={() => say(null)}>{isBusy ? 'One moment…' : 'Talk about the price'}</button>
        </div>
        <Failed failure={failure} />
      </section>
    );
  }
  const isOpen = talk.state === 'open' && talk.offersLeft > 0;
  return (
    <section ref={box} className="haggle">
      <h3>{seller.name} <small>{offersText(talk)}</small></h3>
      <ol aria-live="polite">
        {talk.lines.map(({ offer, answer, words }, i) => (
          <li key={i} className={answer ?? undefined}>
            {offer !== null && <p className="mine"><span className="sr-only">You: </span>{money(offer)}?</p>}
            <div className="theirs">{i === talk.lines.length - 1 ? face : <span />}<p><span className="sr-only">{seller.name}: </span>{words}</p></div>
          </li>
        ))}
      </ol>
      {isOpen && (
        <>
          <div className="offers" role="group" aria-label="Your offer">
            {steps.map(({ id, name, share }) => {
              const offer = offerOf(talk.price, lastOffer(talk), share);
              return <button key={id} type="button" className="plain" aria-disabled={isBusy} onClick={() => say(offer)}><span>{name}</span><b>{money(offer)}</b></button>;
            })}
          </div>
          <form className="own-offer fields" onSubmit={sayOwn}>
            <label htmlFor={ownId}>Your own amount</label>
            <div className="with-button">
              <input id={ownId} value={own} inputMode="numeric" autoComplete="off" placeholder="€" disabled={isBusy} onChange={(e) => { setOwn(e.target.value); setWhy(null); clear(); }} />
              <button type="submit" className="plain" aria-disabled={isBusy || own.trim() === ''}>Offer it</button>
            </div>
            {why && <p className="notice" role="alert">{why}</p>}
          </form>
        </>
      )}
      {talk.state === 'agreed' && <p className="hint">The price is fixed for you. But the ad is still there for all others, so do not wait too long.</p>}
      {talk.state === 'over' && <p className="hint">{seller.name} takes no more offers from you. You can still pay the {money(talk.price)} from the ad.</p>}
      {talk.state === 'open' && talk.offersLeft === 0 && <p className="hint">That was the last offer. You can take it for {money(talk.price)}, or leave it.</p>}
      <Failed failure={failure} />
    </section>
  );
}
