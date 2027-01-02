import { useNames } from '../cities';
import { money } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import './lines.css';
import { useLines } from './useLines';
import { kindOf, laneOf, usualOf } from './words';

/** For somebody who looks for trains, planes and boats where the vehicles are, and has none of a kind yet: the way to the dealer. */
export function LineLinks() {
  const lines = useLines();
  const names = useNames();
  return (['train', 'plane', 'boat'] as const).map((kind) => {
    const all = lines?.lines.filter((l) => l.kind === kind) ?? [];
    if (!all.length || all.some((l) => l.carriers.length > 0)) return null;
    const { name, low, icon } = kindOf[kind];
    return (
      <Link key={kind} to={{ panel: 'trucks', isDealer: true, model: usualOf(all[0]!).id }} className="line-link">
        <Icon name={icon} />
        <span><b>{name}s: {all.map((l) => laneOf(l, names)).join(', ')}</b><small>Get your first {low}, from {money(Math.min(...all.flatMap((l) => l.models.map((m) => m.price))))} on</small></span>
      </Link>
    );
  });
}
