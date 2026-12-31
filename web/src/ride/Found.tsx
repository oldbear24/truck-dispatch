import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { about } from '../collections/stickers';
import { StickerPicture } from '../collections/StickerPicture';
import type { Sticker } from './finds';

/** Something that the player has tapped, in points of the ride. `isNew` is not known until the server has answered. */
export interface Tapped { sticker: Sticker; x: number; y: number; isNew: boolean; id: number }

/** A finger that moves farther than this many points, or stays longer than this many milliseconds, does not tap. */
const [still, short] = [9, 600];

/** Tells where somebody taps. Dragging and pinching do nothing here. */
export function useTap(tap: (x: number, y: number) => void) {
  const start = useRef<{ id: number; x: number; y: number; at: number } | null>(null);
  return {
    onPointerDownCapture: (e: PointerEvent<HTMLElement>) => { start.current = start.current || e.button > 0 ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp }; },
    onPointerCancelCapture: () => { start.current = null; },
    onPointerUpCapture: (e: PointerEvent<HTMLElement>) => {
      const from = start.current;
      start.current = null;
      if (!from || from.id !== e.pointerId || e.timeStamp - from.at > short || Math.hypot(e.clientX - from.x, e.clientY - from.y) > still) return;
      const { left, top } = e.currentTarget.getBoundingClientRect();
      tap(e.clientX - left, e.clientY - top);
    },
  };
}

/** A small word at the thing. A new one flies to the album as a sticker. */
export function FoundWord({ found: { sticker, x, y, isNew, id }, width, onGone }: { found: Tapped; width: number; onGone: (id: number) => void }) {
  const [isLeaving, leave] = useState(false);
  useEffect(() => {
    const timers = [setTimeout(() => leave(true), isNew ? 1500 : 1300), setTimeout(() => onGone(id), isNew ? 2300 : 1600)];
    return () => timers.forEach(clearTimeout);
  }, [isNew]);
  const left = Math.min(width - 88, Math.max(88, x));
  return (
    <p className={`ride-find${isNew ? ' is-new' : ''}${isLeaving ? ' is-leaving' : ''}`} style={{ left, top: Math.max(130, y) }} role="status">
      {isNew && <StickerPicture sticker={sticker} isOwn />}
      <b>{about[sticker].name}</b>
      {isNew && <small>New in your album</small>}
    </p>
  );
}
