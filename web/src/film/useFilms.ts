import { useLoaded } from '../hooks/useLoaded';
import { read, write } from '../storage';
import { type FilmInfo, getFilms } from './api';

const key = (companyId: number) => `truck-dispatch-film-${companyId}`;

/** The film of a season that is over is news until somebody has watched it on this device. */
export const rememberSeen = (companyId: number, season: number) => write(key(companyId), String(Math.max(season, lastSeen(companyId))));

const lastSeen = (companyId: number) => Number(read(key(companyId)) ?? -1);

/** All films, the latest first. The trigger changes when there may be another one. Without an answer there are just none. */
export const useFilms = (trigger: unknown): FilmInfo[] => useLoaded(getFilms, trigger).data ?? [];

/** The film of the season that has just ended, as long as nobody has watched it. */
export const newFilm = (films: FilmInfo[], companyId: number, seasonNow: number) =>
  films.find((f) => f.isOver && f.season === seasonNow - 1 && f.season > lastSeen(companyId));
