import { newKey, Unclear } from './api';

/** After this long without a new try, the player has seen the result, and the same wish is a new decision. */
const keepFor = 10 * 60_000;

/**
 * One key for each decision. When an answer got lost, the same decision is sent with the same key, so the server does not
 * do it twice, also when the player has looked at something else in between. Another decision gets another key.
 */
export class Keys {
  private readonly open = new Map<string, Map<string, { key: string; at: number }>>();

  /** @param about What is decided, such as "vehicle-12". @param decision Everything that is sent. */
  keyFor(about: string, decision: unknown, now = Date.now()): string {
    const text = JSON.stringify(decision) ?? '';
    const mine = this.open.get(about) ?? new Map<string, { key: string; at: number }>();
    this.open.set(about, mine);
    const known = mine.get(text);
    const key = known && now - known.at < keepFor ? known.key : newKey();
    mine.set(text, { key, at: now });
    return key;
  }

  /** It has worked. The same decision again is a new one, also if an earlier answer about this never came. */
  done(about: string): void {
    this.open.delete(about);
  }

  clear(): void {
    this.open.clear();
  }
}

/** The keys of one plan, as long as it is open: one for each choice in it. Going back to an earlier choice also goes back to its key. */
export class ChoiceKeys {
  private readonly known = new Map<string, string>();

  /** @param choice What the player can still change in the plan. Undefined while the plan decides. */
  keyFor(choice: unknown): string {
    const text = JSON.stringify(choice) ?? '';
    const key = this.known.get(text) ?? newKey();
    this.known.set(text, key);
    return key;
  }
}

/** Why something did not happen, or that nobody knows. */
export interface Failure { title: string; text: string; isUnclear: boolean }

export function failureOf(e: unknown): Failure {
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof Unclear) {
    return { title: 'No clear answer.', isUnclear: true, text: `${text} Maybe it has worked, maybe not. You can safely press the button again, because nothing happens twice.` };
  }
  if (/^This request key was used/.test(text)) {
    return { title: 'Done already.', isUnclear: false, text: 'The first try has worked after all, so nothing was done again. Reload the page to see the result.' };
  }
  return { title: 'Not done.', isUnclear: false, text };
}
