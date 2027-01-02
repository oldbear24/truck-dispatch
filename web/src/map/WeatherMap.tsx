import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import { useEffect, useId, useMemo, useState } from 'react';
import { degrees, weatherIcon, weatherName } from '../almanac/almanac';
import type { Almanac, City } from '../api';
import { Icon } from '../Icon';
import { Pin } from './Pin';
import { type Day, dayName, days, type HeightId, heights, middleOf, spotsOf, tints, weatherOn, windOn, windWords } from './mapWeather';
import './mapWeather.css';

const [areas, winds] = ['weather-areas', 'weather-winds'];
const nothing = { type: 'FeatureCollection' as const, features: [] };

/** An arrow that points up. Its colour says how strong the wind is. */
function arrow(colour: string): ImageData {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [40, 64];
  const ctx = canvas.getContext('2d')!;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const [style, width] of [['rgb(10 16 23 / 0.75)', 13], [colour, 6.5]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(20, 56); ctx.lineTo(20, 9); ctx.moveTo(8, 22); ctx.lineTo(20, 9); ctx.lineTo(32, 22);
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
/** In km/h: up to here it is light, then fresh, and then strong. */
const steps = [30, 65] as const;
const arrows = { light: '#b9c9d8', fresh: '#ffca54', strong: '#ff8f75' } as const;
const strengthOf = (kmh: number): keyof typeof arrows => (kmh < steps[0] ? 'light' : kmh < steps[1] ? 'fresh' : 'strong');

function addLayers(map: MapLibre): void {
  if (map.getSource(areas)) return;
  for (const [id, colour] of Object.entries(arrows)) if (!map.hasImage(`wind-${id}`)) map.addImage(`wind-${id}`, arrow(colour), { pixelRatio: 2 });
  map.addSource(areas, { type: 'geojson', data: nothing });
  map.addSource(winds, { type: 'geojson', data: nothing });
  // Over the land and its water, and below all roads and names. The map without the large file has no water, and only names.
  // Each step of the zoom makes the map twice as large, and so the areas.
  const all = map.getStyle().layers;
  const water = all.findIndex((l) => l.id === 'water');
  const below = (water < 0 ? all.find((l) => l.type === 'symbol') : all[water + 1])?.id;
  map.addLayer({ id: areas, type: 'circle', source: areas, paint: {
    'circle-color': ['get', 'tint'], 'circle-blur': 0.85, 'circle-pitch-alignment': 'map',
    'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 3, 9, 10, 1152],
    'circle-opacity': ['interpolate', ['linear'], ['zoom'], 7.5, 0.34, 9.5, 0],
  } }, below);
  map.addLayer({ id: winds, type: 'symbol', source: winds, layout: {
    'icon-image': ['concat', 'wind-', ['get', 'strength']], 'icon-rotate': ['get', 'to'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': ['step', ['zoom'], false, 6, true], 'icon-ignore-placement': true,
    'icon-size': ['interpolate', ['linear'], ['zoom'], 4, ['*', 0.5, ['get', 'size']], 7, ['*', 1, ['get', 'size']], 10, ['*', 1.5, ['get', 'size']]],
    'icon-padding': 1,
  } });
}

interface Props { map: MapLibre; almanac: Almanac; cities: readonly City[]; hour: number; /** The number of today. */ today: number }

/** The weather over the whole map: coloured areas, a sign for each region, and where the wind blows to. */
export function WeatherMap({ map, almanac, cities, hour, today }: Props) {
  const field = useId();
  const [day, setDay] = useState<Day>(0);
  const [height, setHeight] = useState<HeightId>('ground');
  // The almanac comes again each minute, but the regions stay where they are.
  const key = almanac.regions.map((r) => `${r.id} ${r.cities.length}`).join();
  const spots = useMemo(() => spotsOf(cities, almanac.regions), [cities, key]);
  // The sky changes slowly in a day, so each full hour is enough.
  const whole = Math.floor(hour);
  const weather = useMemo(() => weatherOn(almanac, day, whole, today), [almanac, day, whole, today]);
  useEffect(() => {
    addLayers(map);
    return () => { if (!map.style) return; for (const id of [winds, areas]) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); } };
  }, [map]);
  useEffect(() => {
    const point = (at: [number, number], properties: object) => ({ type: 'Feature' as const, properties, geometry: { type: 'Point' as const, coordinates: at } });
    map.getSource<GeoJSONSource>(areas)?.setData({ type: 'FeatureCollection', features: spots.flatMap(({ at, region }) => { const tint = tints[weather.get(region)?.kind ?? 'clear']; return tint ? [point(at, { tint })] : []; }) });
    map.getSource<GeoJSONSource>(winds)?.setData({ type: 'FeatureCollection', features: spots.flatMap(({ at, region }) => {
      const on = weather.get(region);
      if (!on) return [];
      const wind = windOn(on, height);
      return wind.kmh < 3 ? [] : [point(at, { to: (wind.from + 180) % 360, strength: strengthOf(wind.kmh), size: 0.78 + 0.42 * Math.min(1, wind.kmh / 90) })];
    }) });
  }, [map, spots, weather, height]);
  const choice = <T extends string | number>(title: string, list: readonly { id: T; name: string }[], now: T, set: (id: T) => void) => (
    <fieldset>
      <legend className="sr-only">{title}</legend>
      {list.map((o) => <label key={o.id}><input type="radio" className="sr-only" name={`${field}-${title}`} checked={o.id === now} onChange={() => set(o.id)} /><span>{o.name}</span></label>)}
    </fieldset>
  );
  return (
    <>
      {almanac.regions.map((r) => {
        const [at, on] = [middleOf(r, cities), weather.get(r.id)];
        if (!at || !on) return null;
        const text = `${r.name}: ${weatherName[on.kind]}, ${degrees(on.temperature)}, ${windWords(windOn(on, height))}`;
        return <Pin key={r.id} map={map} at={at} layer={2}><span className={`weather-pin is-${on.kind}`} role="img" aria-label={text} title={text}><Icon name={weatherIcon[on.kind]} />{degrees(on.temperature)}</span></Pin>;
      })}
      <section className="weather-bar" aria-label="Weather on the map">
        {choice('Day', days.map((d) => ({ id: d, name: dayName(d) })), day, setDay)}
        {choice('Height of the wind', heights, height, setHeight)}
        <p className="weather-key"><span className="is-light">under {steps[0]}</span><span className="is-fresh">{steps[0]} to {steps[1]}</span><span className="is-strong">over {steps[1]} km/h</span></p>
      </section>
    </>
  );
}
