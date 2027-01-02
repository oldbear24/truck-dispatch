import type { GreatRoad } from '../api';
import './collections.css';

const kindName: Record<GreatRoad['kind'], string> = { pass: 'Mountain pass', tunnel: 'Tunnel', bridge: 'Bridge' };
export const kindText = ({ kind }: Pick<GreatRoad, 'kind'>) => kindName[kind];

/** What is on the metal: a road over a mountain, the mouth of a tunnel, or a bridge with its ropes. */
const pictures: Record<GreatRoad['kind'], string> = {
  pass: 'M11 44 25 21l7 11 5-7 16 19zM21 27.5l4 3.5 3.5-2.5M32 44c0-5 5-4.5 5-8.5s-4-3.5-3.5-7',
  tunnel: 'M15 46v-8a17 17 0 0 1 34 0v8zM21.5 46v-8a10.5 10.5 0 0 1 21 0v8M32 46v-4M32 38.500v-3',
  bridge: 'M9 39h46M22 45V18M42 45V18M22 20 10 38M22 20l11 18M42 20 31 38M42 20l12 18M14 45h36',
};

/** A metal badge as vans carry them on their back. Without `isOwn` it is only an outline. */
export function RoadBadge({ road, isOwn = true, label }: { road: Pick<GreatRoad, 'kind' | 'country' | 'name'>; isOwn?: boolean; /** For a badge without its name beside it. */ label?: string }) {
  return (
    <svg className={`road-badge is-${road.kind}${isOwn ? '' : ' is-open'}`} viewBox="0 0 64 64" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <path className="metal" d="M32 3.5 56 11v23c0 13-10 21.500-24 26.500C18 55.500 8 47 8 34V11z" />
      <path className="edge" d="M32 7.500 52.500 14v20c0 10.500-8.500 18-20.500 22.300C20 52 11.500 44.500 11.500 34V14z" />
      <path className="line" d={pictures[road.kind]} />
      <text x="32" y="16.500" textAnchor="middle">{road.country}</text>
    </svg>
  );
}
