/** Why an action did not work, and whether it can have happened anyway. */
export interface Failure { title: string; text: string }

export function failureOf(message: string): Failure {
  if (message === 'This request key was used for something else.') {
    return { title: 'Done already.', text: 'The first try has worked after all, so nothing was done again. Look at the result before you do more.' };
  }
  if (/^The server (cannot be reached|answered)/.test(message)) {
    return { title: 'No clear answer.', text: `${message} Maybe it has worked, maybe not. You can safely send the same again, because it never happens twice.` };
  }
  return { title: 'Not done.', text: message };
}
