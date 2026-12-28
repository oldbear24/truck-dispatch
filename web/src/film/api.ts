import { type Detour, type Leg, type RoutePoint, type Segment, type TrailerKind, type TripSummary, type VehicleType, request } from '../api';

/** Mirrors film.go. A season of which there is a film, because trips have ended in it. */
export interface FilmInfo {
  /** Since the world began, counted from 0. */
  season: number;
  trips: number;
  /** If not, more trips may come. */
  isOver: boolean;
}

export interface FilmTrip extends TripSummary {
  legs: Leg[];
  segments: Segment[];
  detours?: Detour[];
  /** No vehicle of the company had been in that city before. */
  isFirstVisit: boolean;
}

export interface FilmVehicle { type: VehicleType; name: string; at: number }

export interface Film extends FilmInfo {
  /** In the order of their arrival. */
  shown: FilmTrip[];
  /** With fewer points than on the map. */
  roads: Record<string, RoutePoint[]>;
  /** Those that joined the company in the season. */
  vehicles: FilmVehicle[];
  /** Without those that came with a truck. Missing on a server from before trailers. */
  trailers?: { kind: TrailerKind; at: number }[];
}

/** The latest first. */
export const getFilms = () => request<FilmInfo[]>('/api/films');
export const getFilm = (season: number) => request<Film>(`/api/films/${season}`);
