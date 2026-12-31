import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useRef, useState } from 'react';

/** Pixels to the right and down, and how many times as far away. */
type Turn = (right: number, down: number, times: number) => void;

export const turnText = 'Drag to turn the view. Pinch, scroll, or press + and − to change the distance.';

const keys: Record<string, [right: number, down: number, times: number]> = { ArrowLeft: [-24, 0, 1], ArrowRight: [24, 0, 1], ArrowUp: [0, 24, 1], ArrowDown: [0, -24, 1], '+': [0, 0, 0.87], '=': [0, 0, 0.87], '-': [0, 0, 1.15] };

/** Turns the view from above with a finger, two fingers, the mouse or the keys. */
export function useTurning(turn: Turn, isOn: boolean, host: RefObject<HTMLElement | null>) {
  const [hasTurned, setTurned] = useState(false);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const latest = useRef(turn);
  latest.current = (...by) => { setTurned(true); turn(...by); };

  // React listens to the wheel without a way to keep the page where it is.
  useEffect(() => {
    const box = host.current;
    fingers.current.clear();
    if (!isOn || !box) return;
    const roll = (e: WheelEvent) => {
      e.preventDefault();
      latest.current(0, 0, Math.exp(Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * 0.0014));
    };
    box.addEventListener('wheel', roll, { passive: false });
    return () => box.removeEventListener('wheel', roll);
  }, [isOn]);

  const drop = (e: PointerEvent) => { fingers.current.delete(e.pointerId); };
  const apart = () => { const [a, b] = [...fingers.current.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  return {
    hasTurned,
    hands: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.button > 0 || fingers.current.size > 1) return;
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: PointerEvent) => {
        const old = fingers.current.get(e.pointerId);
        if (!old) return;
        const [before, share] = [apart(), 1 / fingers.current.size];
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const now = apart();
        latest.current((e.clientX - old.x) * share, (e.clientY - old.y) * share, before > 10 && now > 10 ? before / now : 1);
      },
      onPointerUp: drop, onPointerCancel: drop,
      onKeyDown: (e: KeyboardEvent) => {
        const by = keys[e.key];
        if (!by || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        latest.current(...by);
      },
    },
  };
}
