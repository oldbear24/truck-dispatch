// How long somebody waits for the land of a ride. Nearly always it is there after some seconds. If something is broken, the page helps itself
// once, and then it says so. Nobody looks at a bar that never moves.

export interface Wait { /** In milliseconds, and only while somebody could see it. */ waited: number; hasRenewed: boolean; /** Helping itself did not work either. */ isLost: boolean }
export const noWait: Wait = { waited: 0, hasRenewed: false, isLost: false };
export const patience = 45_000;
/** A page that slept, such as one on a locked phone, has not waited all that time. */
const mostAtOnce = 1000;

/** `renews` says that the land has to begin again now. */
export function waitOn(wait: Wait, passed: number, isHidden: boolean): Wait & { renews: boolean } {
  if (wait.isLost || isHidden) return { ...wait, renews: false };
  const waited = wait.waited + Math.min(mostAtOnce, Math.max(0, passed));
  if (waited < patience) return { ...wait, waited, renews: false };
  return wait.hasRenewed ? { waited, hasRenewed: true, isLost: true, renews: false } : { waited: 0, hasRenewed: true, isLost: false, renews: true };
}
