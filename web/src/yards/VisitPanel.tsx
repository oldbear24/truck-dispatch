import type { PublicYard, Truck } from '../api';
import { useCityName } from '../cities';
import { plural } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { listText } from '../names';
import { leave } from '../navigation';
import { SmallPlate } from '../numbers/SmallPlate';
import { TruckSign, VehicleName } from '../TruckSign';
import { buildingNames } from '../yard/plots';
import { sizeNames } from './words';
import './yards.css';

/** Another company shows its yard. There are no numbers that belong only to its owner. */
export function VisitPanel({ name, yards, yard, vehicles, onYard }: { name: string; yards: PublicYard[]; yard: PublicYard; vehicles: readonly Truck[]; onYard: (id: number) => void }) {
  const cityName = useCityName();
  const there = yard.plots.filter((p) => p.kind);
  return (
    <section className="card details plot-panel" tabIndex={-1} aria-label={`The yard of ${name}`}>
      <header>
        <p>You visit</p>
        <h2>{name}</h2>
        <button type="button" className="quiet" onClick={() => leave({ panel: 'home' })}><Icon name="close" /><span className="sr-only">Back to your yard</span></button>
      </header>
      <div className="plot-body">
        {yards.length > 1 && (
          <div className="plot-look" role="group" aria-label="Yards">
            {yards.map((y) => <button key={y.id} type="button" aria-pressed={y.id === yard.id} onClick={() => onYard(y.id)}>{cityName(y.city)}</button>)}
          </div>
        )}
        <p>{sizeNames[yard.size]} in {cityName(yard.city)}. {vehicles.length ? `${plural(vehicles.length, 'vehicle')} ${vehicles.length === 1 ? 'is' : 'are'} at home.` : 'All vehicles are away.'}{yard.growth && ' It is getting larger now.'}</p>
        {yard.site && <p><Link to={{ panel: 'map', yard: yard.id }} className="place-link" aria-label={`${yard.site.name}, show on the map`}><Icon name="map" />{yard.site.name}</Link></p>}
        {there.length > 0 ? (
          <ul className="plot-facts">
            {there.map(({ plot, kind, level, site, guests }) => <li key={plot}>{buildingNames[kind!]}{level > 0 && `, level ${level}`}{site && (level ? `, level ${site.level} is being built` : ' is being built')}{guests?.some(Boolean) && `. There you see ${listText(guests.flatMap((g) => g?.name ?? []))}`}</li>)}
          </ul>
        ) : <p>Nothing is built here yet.</p>}
        {vehicles.length > 0 && (
          <ul className="visit-vehicles" aria-label="Vehicles at home">
            {vehicles.map((t) => <li key={t.id}><TruckSign number={t.number} type={t.type} isForeign /><VehicleName vehicle={t} /><SmallPlate plate={t.plate} /></li>)}
          </ul>
        )}
      </div>
    </section>
  );
}
