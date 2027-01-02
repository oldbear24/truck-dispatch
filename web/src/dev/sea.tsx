import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import type { WeatherKind } from '../api';
import { AtSea } from '../ferry/AtSea';
import { type Ferry, knowFerries } from '../ferry/ferries';
import { trailerLike } from '../garage/catalogue/trailers';
import type { Vehicle } from '../garage/catalogue/vehicles';

// Only for looking at the ride on board: ?hour=14&kind=clear&season=summer&lat=57&course=50&since=100, and &flat for the drawing
const query = new URLSearchParams(location.search);
const number = (name: string, usual: number) => Number(query.get(name) ?? usual);
knowFerries([{ id: 'f', name: 'Travemünde – Helsinki', ports: [], sails: [], way: [], meters: 1 } as unknown as Ferry]);
const vehicle: Vehicle = { model: (query.get('model') ?? 'bozena') as 'bozena', name: 'Božena', paint: {} };
const start = Date.now() - number('since', 100) * 1000;
const level = query.has('flat') ? 'still' : query.get('level') ?? 'full';
localStorage.setItem('truck-dispatch-sea-3d-level', JSON.stringify({ level, at: Date.now() }));
const kind = (query.get('kind') ?? 'clear') as WeatherKind;
createRoot(document.getElementById('root')!).render(
  <div style={{ position: 'fixed', inset: 0 }}>
    <AtSea stage={{ kind: 'ferry', leg: 0, startsAt: start, endsAt: start + 27_900_000, driveFrom: 0, driveTo: 1 }} sea={{ ferry: 'f', from: number('from', 0) as 0 | 1, atMs: 0 }} vehicle={vehicle} trailer={trailerLike('curtain', vehicle)}
      name="Božena" state="At sea on the ferry to Helsinki, which lands at 21:45, then to Tampere" now={Date.now()} hour={number('hour', 14)} day={number('day', 9)} course={number('course', 50)}
      outside={{ season: (query.get('season') ?? 'summer') as 'summer', kind, lat: number('lat', 57), ...(kind === 'rain' && { rain: 0.7 }), ...(kind === 'storm' && { rain: 0.9 }), ...(kind === 'snow' && { snowfall: 0.6, snow: 0.7 }), ...(kind === 'fog' && { fog: 0.7 }) }} onClose={() => {}} />
  </div>,
);
