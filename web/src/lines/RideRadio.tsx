import { useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { read, write } from '../storage';
import { heardNow, type OnAir, radioOf } from './radio';
import './ride.css';

/** Whether one wants to hear the radio of the lines. It stays so for every ride. */
export function useRadio(): [isOn: boolean, toggle: () => void] {
  const [isOn, setIsOn] = useState(() => read('ride-radio') !== 'off');
  return [isOn, () => { write('ride-radio', isOn ? 'off' : 'on'); setIsOn(!isOn); }];
}

/** What the tower, the signal box or the lock says just now, and the answer. Above the bar of the ride, and only for some seconds. */
export function RideRadio({ on, now }: { on: OnAir; now: number }) {
  // The parts only change when something has happened, and not with every second.
  const key = JSON.stringify([on.seed, on.me, on.goal, on.parts.map((p) => [p.startsAt, p.phase, p.stay?.kind, p.before]), on.hold, on.emergency]);
  const all = useMemo(() => radioOf(on), [key]);
  const heard = heardNow(all, now);
  // The list itself stays, so that a screen reader knows it, and reads only what is new.
  return (
    <ul className="ride-radio" aria-label="Radio" aria-live="polite" aria-relevant="additions">
      {heard.map((s) => <li key={`${s.at} ${s.from}`} className={s.isCrew ? 'is-crew' : undefined}><b><Icon name="radio" />{s.from}</b><span>{s.text}</span></li>)}
    </ul>
  );
}
