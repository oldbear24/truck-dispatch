import { type FormEvent, useState } from 'react';
import { type Me, type World, signIn, signUp } from './api';
import { MapArea } from './MapArea';
import { Sign } from './Sign';

const noRoutes = new Map();

/** Start a company or sign in, with the world already visible behind it. */
export function Entrance({ world, onEnter }: { world: World; onEnter: (me: Me) => void }) {
  const [isNew, setIsNew] = useState(true);
  const [company, setCompany] = useState('');
  const [homeCity, setHomeCity] = useState('prague');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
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
      <div className="panel">
        <header className="masthead">
          <h1>Truck Dispatch</h1>
          <p>Run a haulage company on real roads. Trips take real hours and go on while you are away.</p>
        </header>
        <main className="screen">
          {isNew && (
            <Sign city={world.cities.find((c) => c.id === homeCity)?.name ?? 'Choose a city'}
              detail={company.trim() ? `Home of ${company.trim()}` : 'Home of your company'} />
          )}
          <form className="entrance" onSubmit={submit}>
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
            <label>
              Username
              <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false}
                {...(isNew && { minLength: 3, maxLength: 20, pattern: '[A-Za-z0-9_\\-]+', title: 'Letters, digits, hyphens and underscores' })} />
            </label>
            <label>
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                autoComplete={isNew ? 'new-password' : 'current-password'} {...(isNew && { minLength: 8 })} />
              <small>{isNew
                ? 'At least 8 characters. Keep it safe: there is no reset by email.'
                : 'Forgot it? Ask the person who runs this server for a new one.'}</small>
            </label>
            {error && <p className="notice" role="alert">{error}</p>}
            <div className="actions">
              <button type="submit" className="action" disabled={busy}>{isNew ? 'Start company' : 'Sign in'}</button>
              <button type="button" className="quiet" onClick={() => change(!isNew)}>
                {isNew ? 'I already have a company' : 'Start a new company'}
              </button>
            </div>
          </form>
        </main>
      </div>
      <MapArea cities={world.cities} trucks={[]} routes={noRoutes} companyId={null} selected={null} shownRoute={null}
        now={Date.now} onSelectTruck={() => {}} onSelectCity={setHomeCity} />
    </div>
  );
}
