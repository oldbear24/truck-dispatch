import { useEffect, useState } from 'react';
import type { City } from '../api';
import { useCityName } from '../cities';
import { Icon } from '../desk/Icon';
import { past, perKm, plural } from '../format';
import { cargoName } from '../freight';
import { type Look, lights } from '../hooks/useLight';
import type { Notebook as Book } from '../hooks/useNotebook';
import { type NoteSorting, type Notes, loadsSeen, longNote, sortNotes } from '../notebook';
import { Trouble } from './Trouble';

interface Props {
  notebook: Book;
  cities: City[];
  /** The city that the player looks at. */
  onLight: (l: Look | null) => void;
  onOpen: (city: string) => void;
}

/** What the player's own trucks have seen. Cities that nobody has visited are only counted. */
export function Notebook({ notebook: { notes, error, reload }, cities, onLight, onOpen }: Props) {
  const cityName = useCityName();
  const [sorting, setSorting] = useState<NoteSorting>('lastVisit');
  useEffect(() => () => onLight(null), [onLight]); // a window that closes gets no more pointer events
  const left = notes ? cities.filter((c) => !notes.has(c.id)).length : 0;
  return (
    <>
      {error && <Trouble what="The notebook" isOld={notes !== null} error={error} onRetry={reload} />}
      {!notes && !error && <p className="hint" role="status">Opening the notebook…</p>}
      {notes && (
        <div className="filters">
          <p>{left > 0 ? `${plural(left, 'city', 'cities')} left to discover` : 'You have visited every city'}</p>
          {notes.size > 1 && (
            <label>
              Sort by{' '}
              <select value={sorting} onChange={(e) => setSorting(e.target.value as NoteSorting)}>
                <option value="lastVisit">last visit</option>
                <option value="averagePay">average pay</option>
                <option value="name">name</option>
              </select>
            </label>
          )}
        </div>
      )}
      {notes?.size === 0 && <p className="hint">Your notebook is empty. When a truck arrives in a city, it writes down what freight it finds there. Earlier trips are not in it.</p>}
      {notes && notes.size > 0 && (
        <>
          <p className="hint">This is what your trucks found when they arrived. By now it can be different.</p>
          <ul className="notebook">
            {sortNotes(notes.values(), sorting, cityName).map((n) => (
              <li key={n.city}>
                <button type="button" onClick={() => onOpen(n.city)} {...lights({ from: null, to: n.city, routeId: null }, onLight)}>
                  <span className="place"><b>{cityName(n.city)}</b> {n.averagePay !== null && <b><small>about</small> {perKm(n.averagePay)}</b>}</span>
                  <span><span>{plural(n.visits, 'visit')}, {loadsSeen(n)}</span> {n.bestPay !== null && <small>best {perKm(n.bestPay)}</small>}</span>
                  <span><small>{n.topCargo !== null && `Most often ${cargoName(n.topCargo).toLowerCase()}`}</small> <small>Last visit: {past(n.lastVisitAt)}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** The notes about one city, where the player decides whether to go there. */
export function Seen({ city, notes }: { city: string; notes: Notes }) {
  const name = useCityName()(city);
  const n = notes.get(city);
  return (
    <section className="seen" aria-label={`${name} in your notebook`}>
      <Icon name="notebook" />
      {n ? (
        <>
          <h3>What your trucks found in {name}</h3>
          <p>{longNote(n)}</p>
          <p className="more">
            Last visit: {past(n.lastVisitAt)}.{n.bestPay !== null && n.topCargo !== null && ` Best pay ${perKm(n.bestPay)}, most often ${cargoName(n.topCargo).toLowerCase()}.`}
          </p>
        </>
      ) : (
        <>
          <h3>Never visited</h3>
          <p className="more">Your notebook has nothing about {name} yet.</p>
        </>
      )}
    </section>
  );
}
