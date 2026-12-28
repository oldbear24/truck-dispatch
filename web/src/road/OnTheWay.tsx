import type { Leg } from '../api';
import { Icon } from '../Icon';
import { type Way, delayTexts, detourText } from './delays';
import './road.css';

interface Props extends Way {
  legs: Leg[];
  /** Game hours per real hour. */
  speed: number;
  /** The trip has ended. */
  isOver?: boolean;
}

/** Tells why a trip takes longer than its road: a stop away from it, trouble on it, or a breakdown. Most trips have none of them. */
export function OnTheWay({ speed, isOver, ...way }: Props) {
  const detour = detourText(way, speed, isOver);
  const delays = delayTexts(way, isOver);
  return (
    <>
      {detour && <p className="on-the-way"><Icon name="detour" /><span>{detour}</span></p>}
      {delays.map((text, i) => <p key={i} className="on-the-way is-trouble"><Icon name="warning" /><span>{text}</span></p>)}
    </>
  );
}
