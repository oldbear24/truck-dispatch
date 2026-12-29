// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { PMTiles } from 'pmtiles';
import type { RoutePoint } from '../api';
import { type Path, zoom } from './path';
import { decode, type Land } from './tiles';

// Only for tests: real roads with the real map. Neither is in the repository, because the map has 470 MB. RIDE_MAP is the map file, and
// RIDE_ROUTES a list of roads as the server gives them, see scripts/ride-routes.py.

const map = process.env.RIDE_MAP ?? 'D:/developement/truck-dispatch/data/tiles/region.pmtiles';
const routes = process.env.RIDE_ROUTES ?? 'D:/developement/truck-dispatch-temp/ride-roads/routes.json';
export const hasRealRoads = existsSync(map) && existsSync(routes);

export interface RealRoute { name: string; km: number; points: RoutePoint[]; /** Where the route planner goes around one, with the number of the exit. */ roundabouts: [lon: number, lat: number, exit: number, points: number][] }
export const realRoutes = (): RealRoute[] => JSON.parse(readFileSync(routes, 'utf8')) as RealRoute[];

let tiles: PMTiles | null = null;
function open(): PMTiles {
  const file = openSync(map, 'r');
  return new PMTiles({
    getKey: () => map,
    getBytes: async (offset: number, length: number) => {
      const bytes = Buffer.alloc(length);
      readSync(file, bytes, 0, length, offset);
      return { data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + length) as ArrayBuffer };
    },
  });
}

/** The land of a tile, as the worker of the ride loads it. */
export const landOf = (path: Path) => async (x: number, y: number): Promise<Land> => {
  const tile = await (tiles ??= open()).getZxy(zoom, x, y);
  return tile ? decode(tile.data, x, y, path.frame) : { areas: [], lines: [], towns: [] };
};
