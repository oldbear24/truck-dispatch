import type { AddProtocolAction } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { openFile } from '../ride/mapFile';

// The tiles of the flat map. MapLibre asks for each of them only once, and its library for the file keeps a failed beginning of it for ever.
// So after a moment without the server, the map stayed empty, or had holes, until somebody loaded the page again.

/** After a failure, it asks again after so many milliseconds, and then always after the last ones. */
export const pauses: readonly number[] = [1000, 2000, 4000, 8000];

/** Ends early when nobody needs the tile any more. */
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); };
  const timer = setTimeout(end, ms);
  signal.addEventListener('abort', end);
});

/** Asks until there is an answer, or until the map does not want it any more. `open` begins with the file from nothing. */
export function patient(open: () => AddProtocolAction): AddProtocolAction {
  let file: AddProtocolAction | null = null;
  return async (params, abort) => {
    for (let i = 0; ; i++) {
      const mine = file ??= open();
      try {
        return await mine(params, abort);
      } catch (e) {
        if (file === mine) file = null;
        if (abort.signal.aborted) throw e;
        await pause(pauses[Math.min(i, pauses.length - 1)]!, abort.signal);
        if (abort.signal.aborted) throw e;
      }
    }
  };
}

/** For a file at this address. */
export const patientTiles = (url: string): AddProtocolAction => patient(() => {
  const protocol = new Protocol();
  protocol.add(openFile(url));
  return protocol.tile as AddProtocolAction;
});
