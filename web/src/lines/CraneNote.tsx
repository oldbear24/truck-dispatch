import { Icon } from '../Icon';
import type { Line } from './api';
import './crew.css';
import { craneText } from './landWords';

/** In the plans and on the page of a trip: that it is loaded or unloaded at the own crane. */
export function CraneNote({ line, from, own }: { line: Line; from: string | null; own: { from: boolean; to: boolean } | undefined }) {
  const text = craneText(line, from, own);
  return text ? <section className="energy-part" aria-label="Your own crane"><h3><Icon name="crane" />Your own crane</h3><p>{text}</p></section> : null;
}
