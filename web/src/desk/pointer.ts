import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Point } from './windows';

interface Handlers {
  start?: () => void;
  /** Distance from the start, and where the pointer is on the page. */
  move: (by: Point, at: Point) => void;
  /** Called only if something was dragged. */
  end: (at: Point, isDropped: boolean) => void;
}

const threshold = 5;

/**
 * Follows a drag with mouse, pen or finger. It begins after a few pixels, so
 * that a click stays a click, and Escape gives it up.
 */
export function track(e: ReactPointerEvent, { start, move, end }: Handlers): void {
  if (e.button !== 0 || !e.isPrimary) return;
  const pointer = e.pointerId;
  const from = { x: e.clientX, y: e.clientY };
  let at = from;
  let state: 'waiting' | 'dragging' | 'ended' = 'waiting';

  const finish = (isDropped: boolean) => {
    if (state !== 'dragging') return;
    state = 'ended';
    document.body.classList.remove('is-dragging');
    end(at, isDropped);
  };
  const onMove = (m: PointerEvent) => {
    if (m.pointerId !== pointer || state === 'ended') return;
    at = { x: m.clientX, y: m.clientY };
    const by = { x: at.x - from.x, y: at.y - from.y };
    if (state === 'waiting') {
      if (Math.hypot(by.x, by.y) < threshold) return;
      state = 'dragging';
      document.body.classList.add('is-dragging');
      start?.();
    }
    move(by, at);
  };
  const onKey = (k: KeyboardEvent) => {
    if (k.key !== 'Escape' || state !== 'dragging') return;
    k.stopPropagation();
    finish(false);
  };
  const onRelease = (m: PointerEvent) => {
    if (m.pointerId !== pointer) return;
    listening.abort();
    if (state === 'waiting') return;
    // The browser still sends a click to the element where the drag began.
    const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, true));
    finish(m.type === 'pointerup');
  };
  const listening = new AbortController();
  const { signal } = listening;
  addEventListener('pointermove', onMove, { signal });
  addEventListener('pointerup', onRelease, { signal });
  addEventListener('pointercancel', onRelease, { signal });
  addEventListener('keydown', onKey, { capture: true, signal });
}
