import { plural } from '../format';
import type { FailedEvent, ServerState } from './api';

/** Something that needs the attention of the admin. */
export interface Problem { title: string; text: string }

export const eventName: Record<string, string> = {
  segment_end: 'Next stages of trips', market_tick: 'New freight for cities', welcome: 'First loads for new companies', new_day: 'Weather and events of the next game day', lease_due: 'Lease payments',
};

/** What goes wrong when an event fails. */
export function failureText({ kind, about }: FailedEvent, cityName: (id: string) => string): string {
  switch (kind) {
    case 'segment_end': return `A vehicle cannot go on with trip ${about?.tripId ?? 'unknown'}`;
    case 'market_tick': return `${about?.city === undefined ? 'A city' : cityName(about.city)} gets no new freight`;
    case 'welcome': return 'A new company has no first loads yet';
    case 'new_day': return 'The new game day has no weather and no events yet';
    case 'lease_due': return 'A lease payment cannot be taken';
    default: return `An event of the kind "${kind}" fails`;
  }
}

/** Everything that is not as it should be, in plain words. Without an entry, all is well. */
export function problemsOf({ router, failedEvents, waitingEvents }: ServerState): Problem[] {
  const list: Problem[] = [];
  if (!router.answers) {
    list.push({
      title: 'The routing engine does not answer',
      text: 'Trips on roads that the game knows already still work. For other roads, players get an error. Check whether the service "valhalla" is running. After an update it can need a while.',
    });
  }
  if (router.hasOldMap) {
    list.push({
      title: 'The old map is still running',
      text: `${router.notOpen?.length ? `Nobody can drive to ${listOf(router.notOpen)} yet, because these cities are not on it. ` : ''}Everything else works. Open the Compose file of the server, write the newest map from the release notes at "mapdata" and at "valhalla", and check the variable MAP_REGION, if there is one. Then deploy again. The cities open some minutes after the new map is there.`,
    });
  }
  if (failedEvents.length > 0) {
    const isMany = failedEvents.length >= 50;
    list.push({
      title: `${isMany ? 'At least ' : ''}${plural(failedEvents.length, 'event')} failed`,
      text: `The server tries again by itself. If ${failedEvents.length === 1 ? 'it is' : 'they are'} still here after a few minutes, somebody has to look at the details below.`,
    });
  }
  // What failed is late as well, and stands above already.
  const late = waitingEvents.reduce((sum, w) => sum + w.overdue, 0);
  if (late > 0 && failedEvents.length === 0) {
    list.push({
      title: `${plural(late, 'event')} should have happened already`,
      text: 'After a pause the server catches up by itself. If the number does not go down, restart the server.',
    });
  }
  return list;
}

const listOf = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** "12.3 MB" */
export function size(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb < 1000 ? `${mb.toFixed(mb < 10 ? 1 : 0)} MB` : `${(mb / 1000).toFixed(1)} GB`;
}
