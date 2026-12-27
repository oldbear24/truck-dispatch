import type { FocusEvent } from 'react';

/** A road or a city that the player points at. */
export interface Look {
  /** Null to look at a city only. */
  from: string | null;
  to: string;
  fromPlace?: string;
  toPlace?: string;
  meters?: number;
  /** Null until the server has planned the road. */
  routeId: string | null;
}

/** A click also moves the focus, but then the pointer decides. */
export const byKeyboard = (e: FocusEvent) => e.target.matches(':focus-visible');

/** For something that lights a road on the map while the pointer or the keyboard is on it. */
export const lights = (look: Look, onLight: (l: Look | null) => void) => ({
  onPointerEnter: () => onLight(look),
  onPointerLeave: () => onLight(null),
  onFocus: (e: FocusEvent) => { if (byKeyboard(e)) onLight(look); },
  onBlur: () => onLight(null),
});
