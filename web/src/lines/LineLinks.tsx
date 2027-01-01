import { useNames } from '../cities';
import { money, plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import './lines.css';
import { useLines } from './useLines';
import { kindOf } from './words';

/** The way to the own trains for somebody who looks for them where the vehicles are. Nothing where the server has none. */
export function LineLinks() {
  const lines = useLines();
  const names = useNames();
  return lines?.lines.map((line) => {
    const { name, low } = kindOf[line.kind];
    const own = line.carriers.length;
    const price = Math.min(...line.models.map((m) => m.price));
    return (
      <Link key={line.id} to={{ panel: 'lines', line: line.id }} className="line-link">
        <Icon name={line.kind === 'plane' ? 'plane' : 'rail'} />
        <span><b>{name}s: {names.city(line.stops[0].city)} to {names.city(line.stops[1].city)}</b><small>{own > 0 ? `You have ${plural(own, low)}` : `Buy your first ${low} for ${money(price)}`}</small></span>
      </Link>
    );
  });
}
