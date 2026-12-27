import { type CSSProperties, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { calendarAt, dayText, seasonAt, seasonName } from '../almanac/calendar';
import type { City, World } from '../api';
import { Cities, useNames } from '../cities';
import { kilometres, plural, roundChange } from '../format';
import { useKeys } from '../hooks/useKeys';
import { useLoaded } from '../hooks/useLoaded';
import { useSize } from '../hooks/useSize';
import { Icon } from '../Icon';
import type { LngLat } from '../map/style';
import { isCalm } from '../motion';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { gameTime } from '../progress';
import { type Film, getFilm } from './api';
import { type Edge, type Size, cameraOf, lensOf, mapView } from './camera';
import './film.css';
import { Painter } from './painter';
import { type Script, captionTime, earnedAt, realAt, scriptOf, totalsOf } from './script';
import { useBackground } from './useBackground';
import { rememberSeen } from './useFilms';

interface Props {
  season: number;
  world: World;
  company: { id: number; name: string; homeCity: string };
  isPhone: boolean;
}

/** A season of the company as a film of half a minute. */
export function FilmScreen(props: Props) {
  const { season, company } = props;
  const { data, error, reload } = useLoaded(() => getFilm(season), season, true);
  useEffect(() => { if (data?.isOver) rememberSeen(company.id, season); }, [data, company.id, season]);
  return (
    <section className="panel film" aria-label="Film" data-panel="trips" tabIndex={-1}>
      <div className="details film-details" tabIndex={-1}>
        {data ? <Player key={season} film={data} {...props} /> : (
          <div className="film-wait">
            {error ? <Trouble what="The film" isOld={false} error={error} onRetry={reload} /> : <p className="hint" role="status">The film is being developed…</p>}
            <button type="button" className="plain" onClick={() => leave()}>All trips</button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Between these times something is there. It comes and goes softly. */
const softly = (t: number, from: number, until: number, takes = 300) => Math.max(0, Math.min(1, (t - from) / takes, (until - t) / takes));

function Player({ film, world, company, isPhone }: Props & { film: Film }) {
  const cities = useContext(Cities);
  const names = useNames();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useSize(box);
  const map = useBackground(box, world.cities);
  const [script, look, painter] = useMemo(() => {
    const script = scriptOf(film, company.homeCity, names, roundChange);
    return [script, cameraOf(film, script, world.cities.map((c: City): LngLat => [c.lon, c.lat])), new Painter(film, script, cities)] as const;
  }, [film, company.homeCity, names, world.cities, cities]);
  const { t, isPlaying, toggle, seek } = usePlayback(script);

  useKeys((e) => {
    if (e.key !== ' ' || (e.target as Element).closest('a, button, input, summary')) return;
    e.preventDefault();
    toggle();
  });

  const end = softly(t, script.until + 300, Infinity, 500);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!size || !ctx) return;
    const edge = edgeAt(end, size, isPhone);
    const lens = lensOf(look(t), size, edge);
    if (map) {
      map.jumpTo(mapView(lens, size));
      map.redraw(); // now, or the trucks would run ahead of their roads
    }
    painter.paint(ctx, t, lens, size, edge, canvas.current!.width / size.width);
  }, [t, end, size, map, look, painter, isPhone]);

  const day = calendarAt(world, gameTime(world, realAt(script, t)));
  const { season, year } = seasonAt(film.season);
  const earned = earnedAt(script, t);
  const caption = script.captions.find((c) => t >= c.at && t < c.at + captionTime);
  const title = t < script.from + 200 ? Math.min(1, (script.from + 200 - t) / 300) : 0;
  const ratio = Math.min(2, devicePixelRatio);
  return (
    <div className="film-stage">
      <div ref={box} className="film-map" />
      <canvas ref={canvas} className="film-canvas" width={size ? Math.round(size.width * ratio) : 0} height={size ? Math.round(size.height * ratio) : 0}
        role="img" aria-label={`${plural(film.trips, 'trip')} on the map, in ${seasonName[season].toLowerCase()} of year ${year}`} onClick={toggle} />
      <div className="film-head" style={{ opacity: Math.min(1 - title, 1 - end) }} aria-hidden={title === 1 || end === 1}>
        <p className="film-day">{dayText(day)}</p>
        <p className={earned < 0 ? 'film-money is-bad' : 'film-money'}>{roundChange(earned)}</p>
      </div>
      {title > 0 && (
        <div className="film-title sign" style={{ opacity: title }}>
          <h2>{seasonName[season]}</h2>
          <p className="distance">Year {year}</p>
          <p className="detail">{company.name}</p>
        </div>
      )}
      {caption && <p className="film-caption" style={{ opacity: softly(t, caption.at, caption.at + captionTime, 200) }}>{caption.text}</p>}
      {end > 0 && <Credits film={film} script={script} style={{ opacity: end }} onAgain={() => seek(0, true)} />}
      <div className="film-controls">
        <button type="button" className="tool" aria-label={isPlaying ? 'Pause' : 'Play'} title={isPlaying ? 'Pause' : 'Play'} onClick={toggle}><Icon name={isPlaying ? 'pause' : 'play'} /></button>
        <input type="range" aria-label="Position in the film" aria-valuetext={dayText(day)} min={0} max={script.length} step={100} value={t}
          style={{ '--done': `${(t / script.length) * 100}%` } as CSSProperties} onChange={(e) => seek(Number(e.target.value))} />
        <button type="button" className="plain" onClick={() => leave()}>Close</button>
      </div>
    </div>
  );
}

/** The part of the picture for the roads. At the end the numbers need some room. */
function edgeAt(end: number, { width, height }: Size, isPhone: boolean): Edge {
  const plain: Edge = isPhone ? { top: 96, right: 44, bottom: 110, left: 44 } : { top: 100, right: 90, bottom: 130, left: 90 };
  const last: Edge = isPhone ? { ...plain, top: 48, bottom: Math.min(height * 0.62, 425) } : { ...plain, right: Math.min(width * 0.5, 480) };
  const mix = (side: keyof Edge) => plain[side] + (last[side] - plain[side]) * end * end * (3 - 2 * end);
  return { top: mix('top'), right: mix('right'), bottom: mix('bottom'), left: mix('left') };
}

/** Who wants less movement gets the last picture, and can still start the film. */
function usePlayback({ length }: Script) {
  const [t, setT] = useState(() => (isCalm() ? length : 0));
  const [isPlaying, setIsPlaying] = useState(() => !isCalm());
  const at = useRef(t);
  const seek = useCallback((to: number, plays?: boolean) => {
    at.current = to;
    setT(to);
    if (plays !== undefined) setIsPlaying(plays);
  }, []);
  useEffect(() => {
    if (!isPlaying) return;
    let before: number | undefined;
    let frame = requestAnimationFrame(function run(time) {
      // A tab in the background gets no frames. Afterwards the film goes on where it was.
      const next = Math.min(length, at.current + Math.min(100, time - (before ?? time)));
      before = time;
      seek(next, next < length ? undefined : false);
      if (next < length) frame = requestAnimationFrame(run);
    });
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, length, seek]);
  const toggle = () => {
    if (isPlaying) setIsPlaying(false);
    else seek(at.current >= length ? 0 : at.current, true);
  };
  return { t, isPlaying, toggle, seek };
}

/** The numbers of the season, like the distances on a motorway sign. */
function Credits({ film, script, style, onAgain }: { film: Film; script: Script; style: CSSProperties; onAgain: () => void }) {
  const sum = totalsOf(film);
  const { season } = seasonAt(film.season);
  const lines: [name: string, value: string][] = [
    ['Trips', String(sum.trips)], ['Driven', kilometres(sum.meters)], ['Delivered', tonnes(sum.tonnes)], ['Cities', String(sum.cities)],
    ...(sum.loads > 0 ? [['On time', sum.onTime === sum.loads ? 'every load' : `${sum.onTime} of ${sum.loads}`] as [string, string]] : []),
  ];
  return (
    <section className="film-credits" style={style} aria-labelledby="credits">
      <h2 id="credits">Your {seasonName[season].toLowerCase()}{film.isOver ? '' : ' so far'}</h2>
      <p className={sum.cents < 0 ? 'total is-bad' : 'total'}><small>Earned on the road</small>{roundChange(sum.cents)}</p>
      <dl>{lines.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {script.star && <p className="film-star"><Icon name="star" /> <span><b>{script.star.title}</b> {script.star.detail}</span></p>}
      <button type="button" className="plain" onClick={onAgain}>Watch again</button>
    </section>
  );
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const tonnes = (t: number) => (t > 0 && t < 10 ? `${t.toFixed(1)} t` : `${whole.format(t)} t`);
