import type { Heard } from '../api';
import { duration } from '../format';

/** "25 min ago" */
export const ago = (at: number, now: number) => (now - at < 30_000 ? 'just now' : `${duration(now - at)} ago`);
/** "heard 25 min ago" */
export const heardAgo = (heardAt: number, now: number) => `heard ${ago(heardAt, now)}`;

/** Who has warned. Of others, nobody knows more than that. */
export const whoWarned = ({ byOwn }: Pick<Heard, 'byOwn'>) => (byOwn ? 'One of your drivers has seen it.' : 'A driver of another company has warned on the radio.');
