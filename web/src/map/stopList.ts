import { getStops, type Stop } from '../api';

let list: Promise<Stop[]> | null = null;
/** All stops, which never change while the page is open. After a failure, the next one who asks tries it again. */
export const allStops = (): Promise<Stop[]> => list ??= getStops().catch((e: unknown) => { list = null; throw e; });
