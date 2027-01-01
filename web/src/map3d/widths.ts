import type { WayKind } from './tile';

/** Metres from edge to edge. */
export const widthOf: Record<WayKind, number> = { motorway: 11.5, trunk: 10, primary: 9.5, secondary: 8.5, tertiary: 7.5, street: 6, ramp: 6, track: 3, path: 3, raceway: 14, runway: 45, taxiway: 21, rail: 4.6, tram: 3.4, river: 14, stream: 3 };
