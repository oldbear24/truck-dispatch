import { useNames } from '../cities';
import { money } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import './lines.css';
import { useLines } from './useLines';
import { kindOf, usualOf } from './words';

/** For somebody who looks for trains, planes and boats where the vehicles are, and has none of a kind yet: the way to the dealer. */
export function LineLinks() {
  const lines = useLines();
  const names = useNames();
  return lines?.lines.filter((l) => l.carriers.length === 0).map((line) => {
    const { name, low, icon } = kindOf[line.kind];
    return (
      <Link key={line.id} to={{ panel: 'trucks', isDealer: true, model: usualOf(line).id }} className="line-link">
        <Icon name={icon} />
        <span><b>{name}s: {names.city(line.stops[0].city)} to {names.city(line.stops[1].city)}</b><small>Get your first {low}, from {money(Math.min(...line.models.map((m) => m.price)))} on</small></span>
      </Link>
    );
  });
}
