import { type PointerEvent, type Ref, useLayoutEffect, useRef, useState } from 'react';
import type { Freight } from '../api';
import { useCityName } from '../cities';
import { track } from '../desk/pointer';
import { money } from '../format';

/** A load under the pointer, and the truck below it. */
interface Carried { freight: Freight; over: number | null }

/** Drags a load onto a truck, on the map or in a list. Anything with data-truck can be the target. */
export function useCarry(onEnd: (freight: Freight, truckId: number | null) => void) {
  const [carried, setCarried] = useState<Carried | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const putGhost = () => { if (ghost.current) ghost.current.style.translate = `${pointer.current.x}px ${pointer.current.y}px`; };
  useLayoutEffect(putGhost, [carried]);

  const carry = (freight: Freight, e: PointerEvent) => {
    let over: number | null = null;
    track(e, {
      start: () => setCarried({ freight, over }),
      move: (_, at) => {
        pointer.current = at;
        putGhost();
        const id = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-truck]')?.dataset.truck;
        const found = id ? Number(id) : null;
        if (found === over) return;
        over = found;
        setCarried({ freight, over });
      },
      end: (_, isDropped) => {
        setCarried(null);
        onEnd(freight, isDropped ? over : null);
      },
    });
  };
  return { carried, ghost, carry };
}

interface GhostProps {
  ref: Ref<HTMLDivElement>;
  freight: Freight;
  hint: string;
}

/** What the player sees next to the pointer. */
export function Ghost({ ref, freight, hint }: GhostProps) {
  const cityName = useCityName();
  return (
    <div ref={ref} className="ghost" aria-hidden="true">
      <p><b>{cityName(freight.to)}</b> {money(freight.reward)}</p>
      <small>{hint}</small>
    </div>
  );
}
