import { type CSSProperties, type FormEvent, useMemo, useRef, useState } from 'react';
import { Recover } from './account/Recover';
import { RecoveryCode } from './account/RecoveryCode';
import { type Me, type World, signIn, signUp } from './api';
import { isNotOpen, notOpenText, useCityName } from './cities';
import { calendarAt } from './almanac/calendar';
import { GameClock } from './GameClock';
import { useClock } from './hooks/useClock';
import { useMedia } from './hooks/useMedia';
import { useSize } from './hooks/useSize';
import { type CityMark, CitySigns } from './map/CitySigns';
import { MapView, type View } from './map/MapView';
import { go } from './navigation';
import { gameTime } from './progress';

/** How much of the screen the form covers: its width on a desktop, a share of the height on a phone. See .entrance. */
const formWidth = 424;
const formShare = 0.66;

type Mode = 'new' | 'signIn' | 'recover';
const titles: Record<Mode, string> = { new: 'Start a company', signIn: 'Sign in', recover: 'Set a new password' };

interface Props {
  world: World;
  /** Somebody has just left the game, or the server has ended the session. */
  left: 'signedOut' | 'ended' | null;
  onEnter: (me: Me) => void;
}

/** Start a company or sign in, with the world already visible behind it. */
export function Entrance({ world, left, onEnter }: Props) {
  const cityName = useCityName();
  const isPhone = useMedia('(max-width: 45rem)');
  const surface = useRef<HTMLElement>(null);
  const area = useSize(surface);
  const { tick } = useClock(world.now);
  const about = <p className="about">Run your own truck company on real roads. Trips take real hours and go on while you are away.</p>;
  const [mode, setMode] = useState<Mode>(left ? 'signIn' : 'new');
  const isNew = mode === 'new';
  /** Signed in already, but the recovery code is still on the screen. */
  const [entered, setEntered] = useState<{ me: Me; code: string } | null>(null);
  const [company, setCompany] = useState('');
  const [homeCity, setHomeCity] = useState(() => (isNotOpen(world.cities.find((c) => c.id === 'prague')) ? world.cities.find((c) => !isNotOpen(c))?.id : undefined) ?? 'prague');
  /** A city that somebody has tried, but that is not open yet. */
  const [tried, setTried] = useState<string | null>(null);
  const choose = (id: string) => {
    const isOff = isNotOpen(world.cities.find((c) => c.id === id));
    setTried(isOff ? id : null);
    if (!isOff) setHomeCity(id);
  };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(left === 'ended' ? 'You have been signed out. Sign in again to go on.' : null);
  const [busy, setBusy] = useState(false);
  const free: View | null = area && { left: isPhone ? 0 : formWidth, top: 0, right: area.width, bottom: area.height * (isPhone ? 1 - formShare : 1) };
  const marks = useMemo(() => new Map(world.cities.filter((c) => !isNotOpen(c)).map((c): [string, CityMark] => [c.id, { label: 'choose as home city' }])), [world]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (isNew) {
        const { recoveryCode, ...me } = await signUp({ username, password, company, homeCity });
        go({ panel: 'home' });
        setEntered({ me, code: recoveryCode });
      } else onEnter(await signIn(username, password));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const change = (to: Mode) => {
    setMode(to);
    setPassword('');
    setError(null);
  };

  return (
    <div className="layout">
      <header className="bar is-entrance">
        <div className="bar-before">
          <h1 className="brand">Truck Dispatch</h1>
          {!isPhone && about}
        </div>
        <div className="bar-after"><GameClock time={gameTime(world, tick)} day={calendarAt(world, gameTime(world, tick))} /></div>
      </header>
      <main ref={surface} className="stage"
        style={free ? ({ '--free-left': `${free.left}px`, '--free-bottom': `${area!.height - free.bottom}px` } as CSSProperties) : undefined}>
        <section className="entrance" aria-labelledby="entrance">
          <h2 id="entrance">{entered ? 'Your recovery code' : titles[mode]}</h2>
          {entered && <RecoveryCode code={entered.code} done="I have saved it, open my company" onDone={() => onEnter(entered.me)} />}
          {!entered && isPhone && isNew && about}
          {!entered && isNew && (
            <div className="sign">
              <h3>{cityName(homeCity)}</h3>
              <p className="detail">{company.trim() ? `Home of ${company.trim()}` : 'Home of your company'}</p>
            </div>
          )}
          {!entered && mode === 'recover' && (
            <Recover username={username} onUsername={setUsername} onDone={(me, code) => setEntered({ me, code })} onBack={() => change('signIn')} />
          )}
          {!entered && mode !== 'recover' && <form onSubmit={submit}>
            {isNew && (
              <>
                <label>
                  Company name
                  <input value={company} onChange={(e) => setCompany(e.target.value)} required minLength={3} maxLength={40} autoComplete="organization" />
                </label>
                <label>
                  Home city
                  <select value={homeCity} onChange={(e) => choose(e.target.value)}>
                    <HomeCities cities={world.cities} />
                  </select>
                  <small>Your truck and your van start here. You can also choose on the map.</small>
                  {tried !== null && <small className="is-bad" role="alert">{notOpenText([cityName(tried)])} Choose another one.</small>}
                </label>
              </>
            )}
            <div className={isNew ? 'pair' : 'pair is-stacked'}>
              <label>
                Username
                <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false}
                  {...(isNew && { minLength: 3, maxLength: 20, pattern: '[A-Za-z0-9_\\-]+', title: 'Letters, digits, hyphens and underscores' })} />
              </label>
              <label>
                Password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                  autoComplete={isNew ? 'new-password' : 'current-password'} {...(isNew && { minLength: 8, 'aria-describedby': 'password-hint' })} />
              </label>
              {isNew && <small id="password-hint">At least 8 characters. You get a recovery code in case you forget it.</small>}
            </div>
            {!isNew && <button type="button" className="quiet to-recovery" onClick={() => change('recover')}>Forgot your password?</button>}
            <div className="actions">
              {error && <p className="notice" role="alert">{error}{error.startsWith('This account is locked') && ' Your vehicles still finish their trips. If you think this is a mistake, ask the person who runs this server.'}</p>}
              <button type="submit" className="action" aria-disabled={busy}>{isNew ? 'Start company' : 'Sign in'}</button>
              <button type="button" className="quiet" onClick={() => change(isNew ? 'signIn' : 'new')}>{isNew ? 'I already have a company' : 'Start a new company'}</button>
            </div>
          </form>}
        </section>
        {free && (
          <MapView cities={world.cities} free={free} className="is-choice">
            {(map) => <CitySigns map={map} cities={world.cities} marks={marks} unmarked="" lit={isNew && !entered ? { from: null, to: homeCity } : null} onSelect={choose} />}
          </MapView>
        )}
      </main>
    </div>
  );
}

export const HomeCities = ({ cities }: Pick<World, 'cities'>) => cities.map((c) => <option key={c.id} value={c.id} disabled={isNotOpen(c)}>{`${c.name}${isNotOpen(c) ? ', not open yet' : ''}`}</option>);
