import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fly, slide } from './motion';
import { type Area, type Desk, type Size, close, inFront, minimise, minimiseOthers, open, restore } from './windows';

export type Act = (change: (desk: Desk, area: Area) => Desk) => void;

interface Options {
  /** Where the windows are remembered. */
  key: string;
  /** Every window that can exist, with the size that it opens in. */
  sizes: Record<string, Size>;
  /** What a player sees first, or again. */
  start: (stored: Desk | null, area: Area) => Desk;
  /** On a phone there is room for one window at a time. */
  isPhone: boolean;
  /** Where a window comes from, and where the keyboard focus goes when it is gone. */
  home: (id: string) => HTMLElement | null;
}

/** Keeps the windows in one place and remembers them in this browser. */
export function useDesk(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const surface = useRef<HTMLDivElement>(null);
  const size = useRef<Area>({ width: 0, height: 0 });
  /** Null until the surface has been measured. */
  const [area, setArea] = useState<Area | null>(null);
  const [desk, setDesk] = useState<Desk>([]);
  /** The window that was opened last. A new object for every time. */
  const [call, setCall] = useState<{ id: string } | null>(null);

  useLayoutEffect(() => {
    const el = surface.current!;
    const measure = () => {
      const isFirst = size.current.width === 0;
      size.current = { width: el.clientWidth, height: el.clientHeight };
      if (isFirst) {
        const { key, sizes, start, isPhone } = latest.current;
        const first = start(restore(read(key), Object.keys(sizes)), size.current);
        setDesk(isPhone ? minimiseOthers(first, inFront(first)?.id) : first);
      }
      setArea(size.current);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!area) return;
    const timer = setTimeout(() => write(latest.current.key, JSON.stringify(desk)), 200);
    return () => clearTimeout(timer);
  }, [area, desk]);

  const act = useCallback<Act>((change) => setDesk((d) => change(d, size.current)), []);

  /** Opens a window or brings it to the front, and gives it the keyboard focus. */
  const show = useCallback((id: string) => {
    const { sizes, isPhone } = latest.current;
    setCall({ id });
    act((d, a) => {
      const next = open(d, id, sizes[id]!, a);
      return isPhone ? minimiseOthers(next, id) : next;
    });
  }, [act]);

  const hide = useCallback(async (id: string, how: 'close' | 'minimise') => {
    const el = surface.current?.querySelector<HTMLElement>(`[data-window="${id}"]`);
    const { isPhone, home } = latest.current;
    if (el) await (isPhone ? slide(el, 'out') : fly(el, how === 'close' ? el : home(id), 'out'));
    const hadFocus = el?.contains(document.activeElement);
    act((d) => (how === 'close' ? close(d, id) : minimise(d, id)));
    if (hadFocus) home(id)?.focus({ preventScroll: true });
  }, [act]);

  return { surface, area, desk, call, act, show, hide };
}

// Storage can be switched off in the browser. The windows then start fresh.
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The next start shows the windows of a new player. */
export function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch { /* nothing was remembered */ }
}

function write(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch { /* nothing is remembered */ }
}
