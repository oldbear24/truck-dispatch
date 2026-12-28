import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Freight } from '../api';
import { pushAt } from './axis';

/** A finger that rests on a load for this long takes it. One that moves before scrolls the list. */
const holdFor = 350;
/** So many pixels a hand may shake. */
const shake = 8;

export interface Drag {
  load: Freight;
  /** The vehicle under the load. */
  over: number | null;
}

interface Options {
  /** Whatever scrolls while the load is near its edge. */
  scrollers: () => (HTMLElement | null)[];
  /** The load was let go over a vehicle. */
  onDrop: (load: Freight, truck: number) => void;
}

/**
 * Takes a load with the mouse or a finger and carries it to a vehicle. The rows of the vehicles have data-truck. The ghost is
 * what follows the pointer, and it moves without drawing the board again.
 */
export function useDrag(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [drag, setDrag] = useState<Drag | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const isCarrying = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []); // also when the panel is hidden

  /**
   * For the list of loads. A browser asks only listeners that were there before the touch whether it may scroll, so this one
   * is there all the time.
   */
  const area = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const hold = (e: TouchEvent) => { if (isCarrying.current && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', hold, { passive: false });
    return () => el.removeEventListener('touchmove', hold);
  }, []);

  const grab = (e: ReactPointerEvent, load: Freight) => {
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey || e.shiftKey || stop.current) return;
    const { pointerId } = e;
    const isMouse = e.pointerType === 'mouse';
    const first = { x: e.clientX, y: e.clientY };
    let at = first;
    let over: number | null = null;
    let frame = 0;

    const follow = () => {
      ghost.current?.style.setProperty('translate', `${at.x}px ${at.y}px`);
      for (const box of latest.current.scrollers()) if (box) scroll(box, at, first);
      const row = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-truck]');
      const under = row ? Number(row.dataset.truck) : null;
      if (under !== over) setDrag({ load, over: over = under });
      frame = requestAnimationFrame(follow);
    };
    const begin = () => {
      isCarrying.current = true;
      setDrag({ load, over });
      frame = requestAnimationFrame(follow);
    };
    const timer = isMouse ? undefined : window.setTimeout(begin, holdFor);
    const end = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      events.abort();
      stop.current = null;
      if (!isCarrying.current) return;
      isCarrying.current = false;
      setDrag(null);
      // The browser calls the end of a drag a click, which would open the load.
      const noClick = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
      addEventListener('click', noClick, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', noClick, true), 50);
    };
    stop.current = end;

    const events = new AbortController();
    const { signal } = events;
    addEventListener('pointermove', (m) => {
      if (m.pointerId !== pointerId) return;
      at = { x: m.clientX, y: m.clientY };
      if (isCarrying.current || Math.hypot(at.x - first.x, at.y - first.y) < shake) return;
      if (isMouse) begin();
      else end();
    }, { signal });
    addEventListener('pointerup', (u) => {
      if (u.pointerId !== pointerId) return;
      const goal = isCarrying.current ? over : null;
      end();
      if (goal !== null) latest.current.onDrop(load, goal);
    }, { signal });
    addEventListener('pointercancel', (c) => { if (c.pointerId === pointerId) end(); }, { signal });
    addEventListener('blur', end, { signal });
    // A long press opens the menu of a link on many phones.
    addEventListener('contextmenu', (c) => { if (!isMouse || isCarrying.current) c.preventDefault(); }, { signal });
    addEventListener('keydown', (k) => {
      if (k.key !== 'Escape' || !isCarrying.current) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    }, { capture: true, signal });
  };

  return { drag, ghost, area, grab };
}

/** Scrolls a box in the directions in which it can, if the pointer is near its edge. */
function scroll(box: HTMLElement, at: { x: number; y: number }, first: { x: number; y: number }) {
  const { left, right, top, bottom } = box.getBoundingClientRect();
  const isBeside = at.y >= top && at.y <= bottom;
  const isAbove = at.x >= left && at.x <= right;
  if (isBeside && isAbove && box.scrollWidth > box.clientWidth) box.scrollLeft += pushAt(at.x, left, right, at.x - first.x);
  if (isAbove && box.scrollHeight > box.clientHeight) box.scrollTop += pushAt(at.y, top, bottom, at.y - first.y);
}
