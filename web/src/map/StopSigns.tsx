import { type GeoJSONSource, type Map as MapLibre, type MapLayerMouseEvent, Popup } from 'maplibre-gl';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Stop, StopKind } from '../api';
import { useFuel } from '../fuel/fuel';
import { levelText, perLitre } from '../fuel/words';
import { paths } from '../Icon';
import { stopLines } from '../road/stops';
import '../road/road.css';
import { allStops } from './stopList';

const layer = 'stops';
/** From here on there are few enough of them in sight. A little earlier they are loaded. */
const from = 9;
const loadFrom = 8.5;
/** From here on, there is room for the prices. The map looks at the picture of a sign only at full numbers. */
const pricesFrom = 10;
/** Where there is no room for all signs, the first ones stay. */
const kinds: StopKind[] = ['services', 'rest_area', 'parking', 'fuel', 'port'];

/** In pixels of the page. */
const size = 20;
/** The width of a price beside the sign. */
const tag = 31;
/** A station this much below the usual price is worth a look. */
const cheap = 0.97;

/** The sign of a stop as a picture, because the map draws thousands of them by itself. The price of a cheap station is dark on white, and has an arrow. */
function pictureOf(kind: StopKind, price?: number, isCheap = false): ImageData {
  const ratio = 2;
  const canvas = document.createElement('canvas');
  const width = price === undefined ? size : size + tag + (isCheap ? 9 : 0);
  canvas.width = width * ratio;
  canvas.height = size * ratio;
  const ctx = canvas.getContext('2d')!;
  const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  ctx.scale(ratio, ratio);
  if (price !== undefined) {
    ctx.beginPath();
    ctx.roundRect(size - 6, 2, width - size + 5, size - 4, 4);
    ctx.fillStyle = isCheap ? '#fff' : color('--asphalt');
    ctx.strokeStyle = isCheap ? '#fff' : color('--worn');
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isCheap ? color('--sign-deep') : color('--headlight');
    ctx.font = `700 13px ${color('--plate')}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(`${isCheap ? '▾' : ''}${(price / 100).toFixed(2)}`, size + 2, size / 2 + 0.5);
  }
  ctx.beginPath();
  ctx.roundRect(1, 1, size - 2, size - 2, 4);
  ctx.fillStyle = color('--sign-deep');
  ctx.strokeStyle = color('--empty');
  ctx.lineWidth = 1.25;
  ctx.fill();
  ctx.stroke();
  // The symbols are 24 pixels wide.
  const scale = 14 / 24;
  ctx.translate(3, 3);
  ctx.scale(scale, scale);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(paths[kind]));
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function addLayer(map: MapLibre): void {
  if (map.getLayer(layer)) return;
  for (const kind of kinds) map.addImage(`stop-${kind}`, pictureOf(kind), { pixelRatio: 2 });
  map.addSource(layer, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: layer, type: 'symbol', source: layer, minzoom: from,
    layout: { 'icon-image': ['step', ['zoom'], ['get', 'plain'], pricesFrom, ['get', 'sign']], 'icon-anchor': 'left', 'icon-offset': [-size / 2, 0], 'icon-size': ['interpolate', ['linear'], ['zoom'], from, 0.75, 12, 1, 15, 1.2], 'symbol-sort-key': ['get', 'rank'] },
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], from, 0, from + 0.3, 1] },
  });
}

/** The name of the picture with a price. Each one is drawn when the map needs it first, and stations with the same price share it. */
function priceSign(map: MapLibre, kind: StopKind, price: number, isCheap: boolean): string {
  const name = `stop-${kind}-${price}${isCheap ? '-cheap' : ''}`;
  if (!map.hasImage(name)) map.addImage(name, pictureOf(kind, price, isCheap), { pixelRatio: 2 });
  return name;
}

interface Props {
  map: MapLibre;
  isShown: boolean;
  hasPrices: boolean;
  /** Those that are closed have their own signs. */
  closed: ReadonlySet<string>;
}

/** The places where trucks can stop, when the player looks from near by. The signs of cities, trucks and loads are above them. */
export function StopSigns({ map, isShown, hasPrices, closed }: Props) {
  const fuel = useFuel();
  const [stops, setStops] = useState<Stop[] | null>(null);
  const [pointed, setPointed] = useState<Stop | null>(null);

  useEffect(() => {
    if (!isShown || stops) return;
    let isGone = false;
    let isLoading = false;
    const look = () => {
      if (isLoading || map.getZoom() < loadFrom) return;
      isLoading = true;
      // After a failure, the next move of the map tries it again.
      allStops().then((list) => { if (!isGone) setStops(list); }, () => {}).finally(() => { isLoading = false; });
    };
    map.on('moveend', look);
    look();
    return () => {
      isGone = true;
      map.off('moveend', look);
    };
  }, [map, isShown, stops]);

  useEffect(() => {
    if (!stops) return;
    addLayer(map);
    map.getSource<GeoJSONSource>(layer)?.setData({
      type: 'FeatureCollection',
      features: stops.filter((s) => kinds.includes(s.kind) && !closed.has(s.id)).map((s) => {
        const price = hasPrices ? fuel?.stations[s.id] : undefined;
        const plain = `stop-${s.kind}`;
        // Of the same kind, the cheapest one stays.
        const properties = { id: s.id, plain, sign: price === undefined ? plain : priceSign(map, s.kind, price, price <= fuel!.usual * cheap), rank: kinds.indexOf(s.kind) + (price ?? 0) / 1000 };
        return { type: 'Feature', properties, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } };
      }),
    });
  }, [map, stops, fuel, hasPrices, closed]);

  useEffect(() => {
    if (!stops) return;
    const byId = new Map(stops.map((s) => [s.id, s]));
    const point = (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'help';
      setPointed(byId.get(e.features?.[0]?.properties.id) ?? null);
    };
    const away = () => {
      map.getCanvas().style.cursor = '';
      setPointed(null);
    };
    // A finger has no way to point, so a tap beside the sign closes the name.
    const tap = (e: { point: [number, number] | { x: number; y: number } }) => {
      if (!map.queryRenderedFeatures(e.point as [number, number], { layers: [layer] }).length) away();
    };
    const zoom = () => { if (map.getZoom() < from) away(); };
    map.on('mousemove', layer, point);
    map.on('click', layer, point);
    map.on('mouseleave', layer, away);
    map.on('click', tap);
    map.on('zoomend', zoom);
    return () => {
      map.off('mousemove', layer, point);
      map.off('click', layer, point);
      map.off('mouseleave', layer, away);
      map.off('click', tap);
      map.off('zoomend', zoom);
    };
  }, [map, stops]);

  const card = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    if (!pointed || !isShown) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: 14, className: 'stop-popup' });
    popup.setDOMContent(card).setLngLat([pointed.lon, pointed.lat]).addTo(map);
    return () => { popup.remove(); };
  }, [map, card, pointed, isShown]);
  if (!pointed) return null;
  const [title, detail] = stopLines(pointed);
  const price = fuel?.stations[pointed.id];
  return createPortal(<p className="stop-card"><b>{title}</b>{detail && <span>{detail}</span>}{price !== undefined && <span><strong>{perLitre(price)}</strong>, {levelText(price, fuel!.usual)}</span>}</p>, card);
}
