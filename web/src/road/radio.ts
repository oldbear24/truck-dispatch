import type { Heard } from '../api';
import { duration } from '../format';

/** "heard 25 min ago" */
export const heardAgo = (heardAt: number, now: number) => (now - heardAt < 60_000 ? 'heard just now' : `heard ${duration(now - heardAt)} ago`);

/** Who has warned. Of others, nobody knows more than that. */
export const whoWarned = ({ byOwn }: Pick<Heard, 'byOwn'>) => (byOwn ? 'One of your drivers has seen it.' : 'A driver of another company has warned on the radio.');
