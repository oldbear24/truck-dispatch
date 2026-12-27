import { seasonAt, seasonName } from '../almanac/calendar';
import { plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import type { FilmInfo } from './api';
import './film.css';
import { newFilm, useFilms } from './useFilms';

/** On Home, once a season is over. It goes away when the film was watched. */
export function FilmCard({ companyId, season }: { companyId: number; season: number }) {
  const film = newFilm(useFilms(season), companyId, season);
  if (!film) return null;
  const name = seasonName[seasonAt(film.season).season];
  return (
    <section className="card film-card" aria-labelledby="film">
      <h2 id="film"><Icon name="film" /> {name} is over</h2>
      <p>Your {plural(film.trips, 'trip')} in half a minute, with the best moment.</p>
      <Link to={{ panel: 'trips', film: film.season }} className="plain">Watch the film</Link>
    </section>
  );
}

/** Above the finished trips: what they add up to. A season that is not over yet has a film already. */
export function FilmLinks({ trigger, isRecords }: { trigger: unknown; isRecords: boolean }) {
  const [latest, ...older] = useFilms(trigger);
  if (!latest) return null;
  return (
    <nav className="film-links" aria-label="Films and records">
      <FilmLink film={latest} hasYear={older.length > 3} />
      {older.length > 0 && (
        <details>
          <summary>Older films</summary>
          {older.map((f) => <FilmLink key={f.season} film={f} hasYear={older.length > 3} />)}
        </details>
      )}
      <Link to={{ panel: 'trips', isRecords: true }} data-choice="records" aria-current={isRecords || undefined}><Icon name="records" /> <span>Record book</span></Link>
    </nav>
  );
}

function FilmLink({ film, hasYear }: { film: FilmInfo; hasYear: boolean }) {
  const { season, year } = seasonAt(film.season);
  return (
    <Link to={{ panel: 'trips', film: film.season }} data-choice={`film-${film.season}`}>
      <Icon name="film" /> <span>Film of {seasonName[season].toLowerCase()}{hasYear ? `, year ${year}` : ''}{film.isOver ? '' : ' so far'}</span> <small>{plural(film.trips, 'trip')}</small>
    </Link>
  );
}
