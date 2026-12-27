/** True when the player's system asks for less movement. */
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Shrinks something into another place on the screen, or lets it grow out of there. */
export function fly(el: HTMLElement, place: Element | null | undefined, way: 'in' | 'out'): Promise<unknown> {
  if (isCalm() || !place) return Promise.resolve();
  const a = el.getBoundingClientRect();
  const b = place.getBoundingClientRect();
  const x = b.x + b.width / 2 - (a.x + a.width / 2);
  const y = b.y + b.height / 2 - (a.y + a.height / 2);
  const small = { transform: `translate(${x * 0.6}px, ${y * 0.6}px) scale(0.4)`, opacity: 0 };
  const large = { transform: 'none', opacity: 1 };
  const frames = way === 'in' ? [small, large] : [large, small];
  return el.animate(frames, { duration: way === 'in' ? 200 : 160, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }).finished.catch(() => undefined);
}

/** Moves a sheet in from below the screen, or out again. */
export function slide(el: HTMLElement, way: 'in' | 'out'): Promise<unknown> {
  if (isCalm()) return Promise.resolve();
  const frames = [{ transform: 'translateY(100%)' }, { transform: 'none' }];
  return el.animate(way === 'in' ? frames : frames.reverse(), { duration: 200, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }).finished.catch(() => undefined);
}
