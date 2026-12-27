import { type CSSProperties, type FormEvent, useMemo, useRef, useState } from 'react';
import { type Me, type World, signIn, signUp } from './api';
import { useCityName } from './cities';
import { Icon } from './desk/Icon';
import { GameClock } from './GameClock';
import { useClock } from './hooks/useClock';
import { useMedia } from './hooks/useMedia';
import { useSize } from './hooks/useSize';
import { type CityMark, CitySigns } from './map/CitySigns';
import { MapView, type View } from './map/MapView';

/** How much of the screen the form covers: its width on a desktop, a share of the height on a phone. See .entrance. */
const formWidth = 424;
const formShare = 0.66;

/** Start a company or sign in, with the world already visible behind it. */
export function Entrance({ world, onEnter }: { world: World; onEnter: (me: Me) => void }) {
  const cityName = useCityName();
  const isPhone = useMedia('(max-width: 45rem)');
  const surface = useRef<HTMLElement>(null);
  const area = useSize(surface);
  const { tick } = useClock(world.now);
  const about = <p className="about">Run a haulage company on real roads. Trips take real hours and go on while you are away.</p>;
  const [isNew, setIsNew] = useState(true);
  const [company, setCompany] = useState('');
  const [homeCity, setHomeCity] = useState('prague');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const free: View | null = area && { left: isPhone ? 0 : formWidth, top: 0, right: area.width, bottom: area.height * (isPhone ? 1 - formShare : 1) };
  const marks = useMemo(() => new Map(world.cities.map((c): [string, CityMark] => [c.id, { label: 'choose as home city' }])), [world]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onEnter(isNew ? await signUp({ username, password, company, homeCity }) : await signIn(username, password));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const change = (toNew: boolean) => {
    setIsNew(toNew);
    setError(null);
  };

  return (
    <div className="layout">
      <main ref={surface} className="desktop"
        style={free ? ({ '--free-left': `${free.left}px`, '--free-right': '0px', '--free-bottom': `${area!.height - free.bottom}px` } as CSSProperties) : undefined}>
        <section className="window entrance is-front" aria-labelledby="entrance">
          <header className="titlebar">
            <Icon name="trucks" />
            <h2 id="entrance">{isNew ? 'Start a company' : 'Sign in'}</h2>
          </header>
          <div className="window-body">
            {isPhone && about}
            {isNew && (
              <div className="sign">
                <h3>{cityName(homeCity)}</h3>
                <p className="detail">{company.trim() ? `Home of ${company.trim()}` : 'Home of your company'}</p>
              </div>
            )}
            <form onSubmit={submit}>
              {isNew && (
                <>
                  <label>
                    Company name
                    <input value={company} onChange={(e) => setCompany(e.target.value)} required minLength={3} maxLength={40} autoComplete="organization" />
                  </label>
                  <label>
                    Home city
                    <select value={homeCity} onChange={(e) => setHomeCity(e.target.value)}>
                      {world.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <small>Your first truck starts here. You can also choose on the map.</small>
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
                    autoComplete={isNew ? 'new-password' : 'current-password'} aria-describedby="password-hint" {...(isNew && { minLength: 8 })} />
                </label>
                <small id="password-hint">{isNew
                  ? 'At least 8 characters. Keep it safe: there is no reset by email.'
                  : 'Forgot it? Ask the person who runs this server for a new one.'}</small>
              </div>
              <div className="actions">
                {error && <p className="notice" role="alert">{error}</p>}
                <button type="submit" className="action" aria-disabled={busy}>{isNew ? 'Start company' : 'Sign in'}</button>
                <button type="button" className="quiet" onClick={() => change(!isNew)}>{isNew ? 'I already have a company' : 'Start a new company'}</button>
              </div>
            </form>
          </div>
        </section>
        {free && (
          <MapView cities={world.cities} free={free} className="is-choice">
            {(map) => <CitySigns map={map} cities={world.cities} marks={marks} unmarked="" lit={isNew ? { from: null, to: homeCity } : null} onSelect={setHomeCity} />}
          </MapView>
        )}
      </main>
      <footer className="dock">
        <div className="dock-before">
          <h1 className="brand">Truck Dispatch</h1>
          {!isPhone && about}
        </div>
        <div className="dock-after"><GameClock world={world} now={tick} /></div>
      </footer>
    </div>
  );
}
