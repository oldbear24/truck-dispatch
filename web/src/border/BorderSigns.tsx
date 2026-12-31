import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import { useEffect } from 'react';
import type { Border } from '../api';
import { Icon } from '../Icon';
import { useView } from '../map/near';
import { Pin } from '../map/Pin';
import { PinCard } from '../map/PinCard';
import { Missing, Welcome } from './BorderCard';
import { isClosed, postsOf, useBorders } from './borders';
import './border.css';

/** Further out than this, one barrier is enough. */
const moreFrom = 6;

interface Props { map: MapLibre; /** Its region, for the open card. */ selected: string | undefined; onSelect: (region: string) => void; onClose: () => void }

/** A closed border is a red and white line with barriers. After the opening, a sign stands there for ever. */
export function BorderSigns({ map, selected, onSelect, onClose }: Props) {
  const borders = useBorders();
  const { zoom } = useView(map);
  const lines = borders.filter(isClosed).map((b) => b.line);
  useEffect(() => { drawLines(map, lines); }, [map, JSON.stringify(lines)]);
  return borders.map((b, i) => {
    const posts = postsOf(b.line);
    if (!posts || (!isClosed(b) && !b.sign)) return null;
    const isShut = isClosed(b);
    const text = isShut ? `The closed border to ${b.name}` : `The sign at the border to ${b.name}`;
    return [
      ...(isShut && zoom >= moreFrom ? posts.others.map((at) => <Pin key={`${b.region} ${at}`} map={map} at={at} layer={2}><span className="border-pin" aria-hidden="true"><span><Icon name="border" /></span></span></Pin>) : []),
      <Pin key={b.region} map={map} at={posts.middle} layer={4}>
        <button type="button" className={`border-pin${isShut ? '' : ' is-open'}`} data-choice={`border-${b.region}`} aria-label={text} title={text} aria-pressed={selected === b.region} onClick={() => onSelect(b.region)}><span><Icon name={isShut ? 'border' : 'welcome'} /></span></button>
      </Pin>,
      selected === b.region && (
        <PinCard key={`${b.region} card`} map={map} id={i} lon={posts.middle[0]} lat={posts.middle[1]} title={b.sign ? b.sign.title : `The border to ${b.name}`} onClose={onClose}>
          {b.sign ? <Welcome sign={b.sign} /> : b.state === 'building' ? <Missing border={b} /> : <p>The barrier is still down.</p>}
        </PinCard>
      ),
    ];
  });
}

const name = 'border';
function drawLines(map: MapLibre, lines: Border['line'][]): void {
  const data = { type: 'FeatureCollection' as const, features: lines.map((coordinates) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } })) };
  const source = map.getSource<GeoJSONSource>(name);
  if (source) return void source.setData(data);
  if (!lines.length) return;
  map.addSource(name, { type: 'geojson', data });
  const width = ['interpolate', ['linear'], ['zoom'], 4, 2, 7, 3.5, 11, 6] as never;
  map.addLayer({ id: `${name}-white`, type: 'line', source: name, layout: { 'line-join': 'round' }, paint: { 'line-color': '#e9e4da', 'line-width': width, 'line-opacity': 0.9 } });
  map.addLayer({ id: `${name}-red`, type: 'line', source: name, layout: { 'line-join': 'round' }, paint: { 'line-color': '#c8372d', 'line-width': width, 'line-dasharray': [2.5, 2.5] } });
}
