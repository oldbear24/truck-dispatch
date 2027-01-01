import { useEffect, useRef, useState } from 'react';
import { Failed } from '../Failed';
import { useDecision } from '../hooks/useDecision';
import { useSwitch } from '../hooks/useSwitch';
import { Icon } from '../Icon';
import { Menu } from '../Menu';
import { SmallPlate } from '../numbers/SmallPlate';
import { read, write } from '../storage';
import type { Cb, CbLine, SayId } from './api';
import './cb.css';
import { crackle } from './crackle';
import { type Listening, linesAt, listeningIn, most, waitOf } from './lines';
import { useCb } from './useCb';

interface Props {
  vehicle: number;
  companyId: number;
  /** The number of the live connection. */
  news: number;
  now: () => number;
  /** The same once a second. */
  tick: number;
  isPhone: boolean;
  /** It lies on "Ride along" and not on the map. */
  isRide: boolean;
}

/** What drivers say on the road near an own vehicle, and the way to answer them. */
export function CbRadio({ vehicle, companyId, news, now, tick, isPhone, isRide }: Props) {
  const key = `truck-dispatch-cb-${companyId}`;
  const [listening, setListening] = useState<Listening>(() => listeningIn(read(key)));
  const [hasPlayers, showPlayers] = useSwitch(`truck-dispatch-cb-players-${companyId}`);
  const { cb, say } = useCb({ vehicle, isOn: listening !== 'off', news, now });
  const lines = linesAt(cb?.lines ?? [], tick, { hasPlayers, count: isPhone ? most.phone : most.large });
  const last = lines.at(-1);
  const heard = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!last || last.id === heard.current) return; // a line that only goes away is silent
    heard.current = last.id;
    if (listening === 'on' && last.from.kind !== 'own') crackle();
  }, [last?.id, listening]);
  const listen = (next: Listening) => {
    write(key, next);
    setListening(next);
    if (next === 'on') crackle(); // so one hears what it means
  };
  return (
    <section className={isRide ? 'cb is-ride' : 'cb'} aria-label="CB radio">
      <Menu label={`CB radio: ${names[listening].toLowerCase()}`} className="cb-button" face={<><Icon name={listening === 'off' ? 'noCb' : 'cb'} /><span>CB radio</span></>}>
        {(close) => <Choices cb={cb} listening={listening} onListen={listen} hasPlayers={hasPlayers} onPlayers={showPlayers} tick={tick} onSay={say} onSaid={close} />}
      </Menu>
      <CbLines lines={lines} />
    </section>
  );
}

/** A log and no alarm: a screen reader reads a new line when it has nothing else to say, and only that line. */
export const CbLines = ({ lines }: { lines: readonly CbLine[] }) => (
  <ol className="cb-lines" role="log" aria-live="polite" aria-relevant="additions" aria-label="What drivers say">
    {lines.map((l) => (
      <li key={l.id} className={`is-${l.from.kind}`}>
        <span className="cb-from"><b>{l.from.name}</b><SmallPlate plate={l.from.plate} /></span>
        <span className="sr-only">: </span>
        <span>{l.text}</span>
      </li>
    ))}
  </ol>
);

const names: Record<Listening, string> = { on: 'On', quiet: 'Quiet', off: 'Off' };
const about: Record<Listening, string> = { on: 'With a soft crackle', quiet: 'Only the words', off: 'Nobody talks' };

interface ChoicesProps {
  cb: Cb | null;
  listening: Listening;
  onListen: (next: Listening) => void;
  hasPlayers: boolean;
  onPlayers: (on: boolean) => void;
  tick: number;
  onSay: (id: SayId, key: string) => Promise<unknown>;
  onSaid: () => void;
}

/** How one listens, and the sentences of the player. */
export function Choices({ cb, listening, onListen, hasPlayers, onPlayers, tick, onSay, onSaid }: ChoicesProps) {
  const { run, isBusy, failure } = useDecision('cb');
  const wait = waitOf(cb?.sayAt ?? null, tick);
  const send = async (id: SayId, canSay: boolean) => {
    if (!canSay || isBusy || wait > 0) return;
    if (await run(id, (key) => onSay(id, key)) !== undefined) onSaid();
  };
  const isUntrue = cb?.say.some((s) => !s.canSay) ?? false;
  return (
    <>
      <fieldset className="cb-listen">
        <legend className="sr-only">Listen</legend>
        {(['on', 'quiet', 'off'] as const).map((l) => (
          <label key={l}>
            <input type="radio" name="cb-listen" className="sr-only" checked={listening === l} onChange={() => onListen(l)} />
            <b>{names[l]}</b><small>{about[l]}</small>
          </label>
        ))}
      </fieldset>
      {listening !== 'off' && (
        <>
          <label className="cb-players"><input type="checkbox" checked={hasPlayers} onChange={(e) => onPlayers(e.target.checked)} />Sentences of other players</label>
          {cb && cb.say.length > 0 && (
            <div className="cb-say" role="group" aria-label="Say something">
              <h3>Say something</h3>
              <p className="hint">{wait > 0 ? `You can talk again in ${wait} s.` : isUntrue ? 'You can only warn of something that is really there.' : 'Everybody within 40 km hears it.'}</p>
              {cb.say.map((s) => <button key={s.id} type="button" className="plain" aria-disabled={!s.canSay || wait > 0 || isBusy} onClick={() => send(s.id, s.canSay)}>{s.text}</button>)}
            </div>
          )}
          <Failed failure={failure} />
        </>
      )}
    </>
  );
}
