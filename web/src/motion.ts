/** True when the player's system asks for less movement. */
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
