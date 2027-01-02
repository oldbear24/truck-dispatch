import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { levelAfter, recallLevel, rememberLevel } from '../../garage/view/device';
import { useSize } from '../../hooks/useSize';
import { isCalm } from '../../motion';
import { seaKey } from '../seaLevel';
import type { SeaLook, SeaPicture, SeaScene } from './SeaScene';

interface Props {
  picture: SeaPicture;
  level: 'full' | 'light';
  /** Real seconds since the ship has left. */
  since: () => number;
  /** It is too slow, or the browser cannot do it. */
  onLevel: (level: 'light' | 'still') => void;
  onReady: () => void;
}

const steps: Record<string, (look: SeaLook) => SeaLook> = {
  ArrowLeft: (l) => ({ ...l, around: l.around + 8 }), ArrowRight: (l) => ({ ...l, around: l.around - 8 }), ArrowUp: (l) => ({ ...l, above: l.above + 5 }), ArrowDown: (l) => ({ ...l, above: l.above - 5 }),
  '+': (l) => ({ ...l, far: l.far / 1.2 }), '=': (l) => ({ ...l, far: l.far / 1.2 }), '-': (l) => ({ ...l, far: l.far * 1.2 }),
};

/** The ship on the open sea in 3D. One goes round it with the mouse, a finger or the arrow keys, and comes near to the own vehicle with the wheel. */
export function SeaView({ picture, level, since, onLevel, onReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const size = useSize(host);
  const scene = useRef<{ made: SeaScene; limit: (look: SeaLook) => SeaLook } | null>(null);
  const look = useRef<SeaLook | null>(null);
  const [isThere, setIsThere] = useState(false);
  /** Without movement, a new picture comes only when something has changed. */
  const isNew = useRef(true);
  const latest = useRef({ picture, since, onLevel, onReady });
  latest.current = { picture, since, onLevel, onReady };

  useEffect(() => {
    let isGone = false;
    let made: SeaScene | null = null;
    const giveUp = (why: unknown) => { if (isGone) return; console.warn('The sea is shown as a drawing.', why); latest.current.onLevel('still'); };
    import('./SeaScene').then(async ({ SeaScene, firstLook, limitLook }) => {
      // The names on the ship have the font of the page.
      await document.fonts.load('700 20px "Sofia Sans Semi Condensed Variable"', 'Až').catch(() => {});
      if (isGone) return;
      made = new SeaScene(level === 'light', () => giveUp('the graphics card has dropped the picture'));
      made.load(latest.current.picture);
      made.paint(latest.current.picture);
      host.current!.append(made.canvas);
      look.current ??= firstLook;
      scene.current = { made, limit: limitLook };
      setIsThere(true);
    }).catch(giveUp);
    return () => { isGone = true; scene.current = null; setIsThere(false); made?.dispose(); };
  }, [level]);

  const who = JSON.stringify([picture.vehicle, picture.trailer, picture.crossing, picture.line]);
  const known = useRef(who);
  useEffect(() => {
    if (!isThere || known.current === who) return;
    known.current = who;
    scene.current?.made.load(latest.current.picture);
    scene.current?.made.paint(latest.current.picture);
    isNew.current = true;
  }, [isThere, who]);
  // The sky changes slowly, so four minutes of the game are one step.
  const sky = JSON.stringify([picture.outside, Math.round(picture.hour * 15), picture.day, Math.round(picture.course / 3)]);
  useEffect(() => { if (isThere) { scene.current?.made.paint(latest.current.picture); isNew.current = true; } }, [isThere, sky]);

  useEffect(() => {
    if (!isThere || !size?.width || !size.height) return;
    const { made } = scene.current!;
    made.resize(size);
    isNew.current = true;
    const calm = isCalm();
    const begin = latest.current.since();
    // What was measured on an earlier crossing still holds.
    if (recallLevel(Date.now(), seaKey) !== level) {
      const next = levelAfter(level, made.measure(look.current!, begin));
      rememberLevel(next, seaKey);
      if (next !== level) { latest.current.onLevel(next as 'light' | 'still'); return; }
    }
    latest.current.onReady();
    let frame = requestAnimationFrame(function go() {
      frame = requestAnimationFrame(go);
      if (document.hidden || (calm && !isNew.current)) return;
      isNew.current = false;
      made.draw(look.current!, calm ? begin : latest.current.since());
    });
    return () => cancelAnimationFrame(frame);
  }, [isThere, size, level]);

  const move = (change: (look: SeaLook) => SeaLook) => { if (look.current && scene.current) { look.current = scene.current.limit(change(look.current)); isNew.current = true; } };
  useEffect(() => {
    const el = host.current!;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); move((l) => ({ ...l, far: l.far * Math.exp(e.deltaY * (e.deltaMode ? 0.04 : 0.0012)) })); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  // One finger or the mouse goes round her, and two fingers come nearer.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const onMove = (e: PointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const [other] = [...fingers.current].filter(([id]) => id !== e.pointerId).map(([, at]) => at);
    const now = { x: e.clientX, y: e.clientY };
    fingers.current.set(e.pointerId, now);
    if (other) { const far = (p: { x: number; y: number }) => Math.max(10, Math.hypot(p.x - other.x, p.y - other.y)); return move((l) => ({ ...l, far: (l.far * far(before)) / far(now) })); }
    move((l) => ({ ...l, around: l.around + (now.x - before.x) * 0.25, above: l.above + (now.y - before.y) * 0.16 }));
  };
  const onUp = (e: PointerEvent) => { fingers.current.delete(e.pointerId); };
  const onKey = (e: KeyboardEvent) => { const step = steps[e.key]; if (step && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); move(step); } };
  return (
    <div ref={host} className="sea-view" role="group" tabIndex={0} aria-label="The ship at sea. The arrow keys go round it, and plus and minus come nearer and go away."
      onPointerDown={(e) => { if (e.button === 0) { fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey} />
  );
}
