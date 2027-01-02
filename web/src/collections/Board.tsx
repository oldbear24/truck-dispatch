import type { GreatRoad, Truck } from '../api';
import { countText } from '../cards/words';
import { countryOf } from '../country';
import { past } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import './collections.css';
import { isOnlyForVans, type useGreatRoads } from './greatRoads';
import { kindText, RoadBadge } from './RoadBadge';

type Won = ReturnType<typeof useGreatRoads>;

/** The way to the board, above the list of the cities. */
export function BoardLink({ isOpen, roads, won: { data } }: { isOpen: boolean; roads: readonly GreatRoad[]; won: Won }) {
  if (!roads.length) return null;
  return (
    <Link to={{ panel: 'notebook', isBadges: true }} className="price-link" data-choice="badges" aria-current={isOpen || undefined}>
      <Icon name="badge" /><b>Great roads</b>{data && <small>{countText(data.length, roads.length)}</small>}
    </Link>
  );
}

/** All passes, tunnels and bridges for which there is a badge. The own ones shine. */
export function Board({ roads, won: { data, error, reload }, fleet }: { roads: readonly GreatRoad[]; won: Won; fleet: readonly Truck[] }) {
  const isOwn = ({ id }: GreatRoad) => data?.some((w) => w.id === id) === true;
  // The own ones come first, and the rest stays in its order.
  const sorted = [...roads].sort((a, b) => Number(isOwn(b)) - Number(isOwn(a)));
  return (
    <div className="scroll badge-board">
      <h2>Great roads{data && <small>{countText(data.length, roads.length)}</small>}</h2>
      <p className="hint">Mountain passes, long tunnels and large bridges. When one of your vehicles drives over one for the first time, it brings a badge home. It comes some seconds after the arrival.</p>
      <Link to={{ panel: 'map', isBadges: true }} className="quiet">Show all of them on the map</Link>
      {error && <Trouble what="The board" isOld={data !== null} error={error} onRetry={reload} />}
      {data && (
        <ul>
          {sorted.map((road) => {
            const one = data.find((w) => w.id === road.id);
            const isHere = fleet.some((t) => t.id === one?.truck.id);
            return (
              <li key={road.id} className={one ? undefined : 'is-open'}>
                <RoadBadge road={road} isOwn={one !== undefined} />
                <div>
                  <b>{road.name}</b>
                  <span>{kindText(road)} in {countryOf(road.country).name}, {road.fact}</span>
                  {one
                    ? <small>{one.byCar ? <Link to={{ panel: 'trucks', isCar: true }}>{one.truck.name}</Link> : isHere ? <Link to={{ panel: 'trucks', truck: one.truck.id, isDiary: true }}>{one.truck.name}</Link> : one.truck.name}{one.driver && ` with ${one.driver === 'You' ? 'you' : one.driver}`}, {past(one.at)}</small>
                    : <small>{isOnlyForVans(road.id) ? 'Only a van gets there' : 'Not yet'}</small>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
