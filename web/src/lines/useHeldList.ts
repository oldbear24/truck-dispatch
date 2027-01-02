import { type FocusEvent, useEffect, useRef, useState } from 'react';
import { byKeyboard } from '../map/look';

/** A list that stands still while the player points at it, as the loads for trucks do. */
export function useHeldList<T>(list: readonly T[]) {
  const [isHeld, setIsHeld] = useState(false);
  const held = useRef(list);
  if (!isHeld) held.current = list;
  useEffect(() => () => setIsHeld(false), []);
  return [held.current, {
    onPointerEnter: () => setIsHeld(true), onPointerLeave: () => setIsHeld(false),
    onFocus: (e: FocusEvent) => setIsHeld(byKeyboard(e)), onBlur: () => setIsHeld(false),
  }] as const;
}
