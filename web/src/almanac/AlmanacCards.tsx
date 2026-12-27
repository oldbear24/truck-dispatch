import type { Almanac, Disaster, Region } from '../api';
import { useCityName } from '../cities';
import { clock } from '../format';
import { Icon } from '../Icon';
import { list } from '../phone/away';
import './almanac.css';
import { disasterIn, droughtText, forecastDay, forecastText, progressOf, regionOf, signIn, wantedText, weatherIcon, weatherText } from './almanac';
import { nextSeasonText } from './calendar';

/** The weather at home and for the next two days of the game. The other regions are one click away. */
export function WeatherCard({ almanac, homeCity }: { almanac: Almanac | null; homeCity: string }) {
  if (!almanac) return null;
  const home = regionOf(almanac, homeCity);
  const others = almanac.regions.filter((r) => r !== home);
  const wanted = wantedText(almanac);
  return (
    <section className="card weather" aria-labelledby="weather">
      <h2 id="weather">Weather</h2>
      {home && <RegionWeather region={home} />}
      <p>{wanted} {nextSeasonText(almanac)}.</p>
      {others.length > 0 && (
        <details>
          <summary>Other regions</summary>
          {others.map((r) => <RegionWeather key={r.id} region={r} />)}
        </details>
      )}
    </section>
  );
}

function RegionWeather({ region: { name, today, forecast } }: { region: Region }) {
  return (
    <div className="region">
      <Icon name={weatherIcon[today.kind]} />
      <h3>{name}</h3>
      <p className="weather-now">{weatherText(today)}</p>
      <ul>{forecast.map((f, i) => <li key={f.day}><span>{forecastDay(i)}</span> {forecastText(f)}</li>)}</ul>
    </div>
  );
}

/** What hits a region now, how far the help has come, and what the own company did. */
export function DisasterCards({ almanac }: { almanac: Almanac | null }) {
  return almanac?.events.filter((e) => e.state !== 'over').map((e) => <DisasterCard key={e.id} disaster={e} />);
}

function DisasterCard({ disaster: e }: { disaster: Disaster }) {
  const cityName = useCityName();
  const { title, text } = droughtText(e, e.cities.map(cityName));
  return (
    <section className="card disaster" aria-labelledby={`disaster-${e.id}`}>
      <h2 id={`disaster-${e.id}`}><Icon name={e.kind} /> {title}</h2>
      <p>{text}</p>
      {e.state === 'warning' ? <p className="hint">It starts at {clock(e.startsAt)}.</p> : <Help disaster={e} />}
    </section>
  );
}

function Help({ disaster: e }: { disaster: Disaster }) {
  const share = progressOf(e);
  return (
    <>
      <div className="help-bar" role="progressbar" aria-label="Help of all companies" aria-valuemin={0} aria-valuemax={e.goalTonnes} aria-valuenow={Math.min(e.tonnes, e.goalTonnes)}
        aria-valuetext={`${tonnesText(e.tonnes)} of ${tonnesText(e.goalTonnes)}`}><i style={{ transform: `scaleX(${share})` }} /></div>
      <p><b>{tonnesText(e.tonnes)}</b> of {tonnesText(e.goalTonnes)} delivered{share === 1 && ', the goal is reached'}. {e.ownTonnes > 0 ? `You brought ${tonnesText(e.ownTonnes)}.` : 'Loads with a drop count.'}</p>
      {e.helpers.length > 0 && <Helpers disaster={e} />}
    </>
  );
}

const Helpers = ({ disaster: { helpers } }: { disaster: Disaster }) => (
  <ol className="helpers" aria-label="Who helps most">{helpers.map((h) => <li key={h.company}><span>{h.company}</span> <b>{tonnesText(h.tonnes)}</b></li>)}</ol>
);

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const tonnesText = (t: number) => `${whole.format(t)} t`;

/** What a city on the map has to say about the weather, a disaster, and those who helped in the last one. */
export function CityWeather({ almanac, city }: { almanac: Almanac | null; city: string }) {
  const region = regionOf(almanac, city);
  const now = disasterIn(almanac, city);
  const over = signIn(almanac, city);
  if (!region && !now && !over) return null;
  return (
    <section className="city-weather">
      {region && <p><Icon name={weatherIcon[region.today.kind]} /> {weatherText(region.today)}</p>}
      {now && <p className="is-dry"><Icon name={now.kind} /> {droughtText(now, []).title}</p>}
      {over && <p className="thanks">Thank you, {list(over.helpers.map((h) => h.company))}, for your help in the drought.</p>}
    </section>
  );
}
