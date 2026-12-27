import { past } from '../format';

/** A moment in the middle of a sentence. */
export const when = (t: number) => past(t).replace(/^Today/, 'today');
