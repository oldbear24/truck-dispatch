import { useEffect, useRef, useState } from 'react';
import { plural } from '../format';
import { useInstall } from './install';
import './phone.css';
import { type PushState, type Settings, getPush, isBlocked, refresh, saveSettings, sendTest, timeText, times, turnOff, turnOn, whyNot } from './push';

const reasons = {
  waiting: 'A vehicle has arrived and has no next load',
  moving: 'A vehicle has arrived and goes on by itself',
  trouble: 'A driver needs an answer, or a delivery was late or lost money',
  news: 'There is news from the people who run the game',
} as const;

/** Notifications on this device, and what the player wants to hear on all of them. */
export function PushCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const isInstallShown = useInstall() !== 'done';
  const saves = useRef<Promise<unknown>>(Promise.resolve());

  const isLoaded = state !== null;
  useEffect(() => {
    if (isLoaded) return;
    let current = true;
    getPush().then(refresh).then((s) => { if (current) setState(s); }, () => {}); // without an answer there is no card
    return () => { current = false; };
  }, [isLoaded]);

  if (!state) return null;
  const problem = whyNot();
  if (problem === 'install' && isInstallShown) return null; // that card says it

  const run = async (work: () => Promise<string | null>) => {
    if (isBusy) return;
    setIsBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(await work());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setIsBusy(false);
  };
  const on = () => run(async () => {
    if (await turnOn(state.key)) setState({ ...(await getPush()), isOn: true });
    else if (!isBlocked()) return 'Nothing has changed. The browser has to allow it too.';
    return null;
  });
  const off = () => run(async () => {
    await turnOff();
    setState({ ...state, isOn: false });
    return null;
  });
  const test = () => run(async () => {
    await sendTest();
    return 'Sent. It should be here in a few seconds.';
  });
  const change = (part: Partial<Settings>) => {
    const settings = { ...state.settings, ...part };
    setState({ ...state, settings });
    setError(null);
    // One after the other, so that the last choice wins.
    saves.current = saves.current.then(() => saveSettings(settings)).catch((e) => {
      setError(e instanceof Error ? e.message : String(e));
      setState(null); // shows what the server has
    });
  };

  return (
    <section className="card phone-card" aria-labelledby="notifications">
      <h2 id="notifications">Notifications</h2>
      {problem === 'install' && <p>On iPhones and iPads they work only when the game is on the home screen. Open the Share menu, choose “Add to Home Screen”, and open the game from there.</p>}
      {problem === 'never' && <p>This browser cannot show notifications.</p>}
      {problem === null && !state.isOn && (isBlocked()
        ? <p>This browser blocks notifications of the game. Allow them in its settings for this website, then load the page again.</p>
        : (
          <>
            <p>This device can tell you when a truck or van needs a load, also while the game is closed. You choose what you hear, and at night it stays quiet.</p>
            <div className="phone-buttons"><button type="button" className="plain" aria-disabled={isBusy} onClick={on}>Turn on notifications</button></div>
          </>
        ))}
      {problem === null && state.isOn && (
        <>
          <p>They are on for this device{state.others > 0 && ` and ${plural(state.others, 'other device')}`}{state.settings.quiet && `, but quiet from ${timeText(state.settings.quietFrom)} to ${timeText(state.settings.quietTo)}`}.</p>
          <details>
            <summary>Choose what and when</summary>
            <Choices settings={state.settings} onChange={change} />
          </details>
          <div className="phone-buttons">
            <button type="button" className="plain" aria-disabled={isBusy} onClick={test}>Send a test</button>
            <button type="button" className="quiet" aria-disabled={isBusy} onClick={off}>Turn off on this device</button>
          </div>
        </>
      )}
      {error && <p className="notice" role="alert">{error}</p>}
      <p className="phone-done" role="status">{done}</p>
    </section>
  );
}

function Choices({ settings: s, onChange }: { settings: Settings; onChange: (part: Partial<Settings>) => void }) {
  const time = (label: string, name: 'quietFrom' | 'quietTo') => (
    <label>{label} <select value={s[name]} onChange={(e) => onChange({ [name]: Number(e.target.value) })}>
      {times(s[name]).map((t) => <option key={t} value={t}>{timeText(t)}</option>)}
    </select></label>
  );
  return (
    <div className="choices">
      <fieldset>
        <legend>Tell me on all my devices when</legend>
        {(Object.keys(reasons) as (keyof typeof reasons)[]).map((k) => (
          <label key={k}><input type="checkbox" checked={s[k]} onChange={(e) => onChange({ [k]: e.target.checked })} /> {reasons[k]}</label>
        ))}
      </fieldset>
      <fieldset>
        <legend>At night</legend>
        <label><input type="checkbox" checked={s.quiet} onChange={(e) => onChange({ quiet: e.target.checked })} /> Keep quiet</label>
        {s.quiet && (
          <>
            <div className="choices-times">{time('from', 'quietFrom')} {time('to', 'quietTo')}</div>
            <label><input type="checkbox" checked={s.morning} onChange={(e) => onChange({ morning: e.target.checked })} /> Then send one short summary of what I missed</label>
          </>
        )}
      </fieldset>
    </div>
  );
}
