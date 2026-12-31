import type { Truck } from '../api';
import { countryOf } from '../country';
import { kilometres } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { percent, useRoadMap } from './roadMap';
import './roads.css';

/** The way to the page about the own roads, above the list of the cities. */
export function RoadsLink({ isOpen, roads: { data } }: { isOpen: boolean; roads: ReturnType<typeof useRoadMap> }) {
  return (
    <Link to={{ panel: 'notebook', isRoads: true }} className="price-link" data-choice="roads" aria-current={isOpen || undefined}>
      <Icon name="roads" /><b>Your roads</b>{data && <small>{percent(data.percent.all)}</small>}
    </Link>
  );
}

/** How much of all roads of the game the company has driven. */
export function Roads({ roads: { data, error, reload }, fleet }: { roads: ReturnType<typeof useRoadMap>; fleet: Truck[] }) {
  return (
    <div className="scroll own-roads">
      <h2>Your roads</h2>
      {error && <Trouble what="Your road map" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Looking at the map…</p>}
      {data && (
        <>
          <p className="all"><b>{percent(data.percent.all)}</b> of all roads of the game, {kilometres(data.meters)}</p>
          <ul>
            {data.percent.countries.map(({ country, percent: share }) => (
              <li key={country}>
                <span>{countryOf(country).name}</span><b>{percent(share)}</b>
                <i aria-hidden="true">{share > 0 && <i style={{ width: `${share}%` }} />}</i>
              </li>
            ))}
          </ul>
          <p className="hint">Every road that {fleet.length === 1 ? 'your vehicle has' : 'your vehicles have'} driven counts once, as soon as the trip is over.</p>
          <Link to={{ panel: 'map', isRoads: true }} className="plain">Show your roads on the map</Link>
        </>
      )}
    </div>
  );
}
