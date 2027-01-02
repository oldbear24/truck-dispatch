import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import type { WeatherKind } from '../api';
import { AtSea } from '../ferry/AtSea';
import { type Ferry, knowFerries } from '../ferry/ferries';
import { type CarrierModelId, plainLook } from '../garage/carriers/look';
import { trailerLike } from '../garage/catalogue/trailers';
import type { Line } from '../lines/api';
import { type ShipNow, ShipSea } from '../lines/ShipSea';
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
// An own ship: ?ship=sea_1&does=drive (or slowInStorm, seaStorm, inIce, icebreaker, behindBreaker, broken)&waves=1.6&wind=290&loads=60&inside
function OwnShip({ model }: { model: CarrierModelId }) {
  const does = query.get('does') ?? 'drive';
  const stands = does === 'seaStorm' || does === 'icebreaker';
  const day = { day: 1, startsAt: 0, sure: 'now' as const, waters: [{ id: 'middle', sky: kind, windKmh: 40, windFrom: number('wind', 290), waves: number('waves', 1.6) }] };
  const line = { id: 'sea-1', kind: 'ship', meters: 1_000_000, points: [[11, 54], [25, 60]], stops: [], sea: { today: day, next: [], waters: [{ id: 'middle', from: 0, to: 1_000_000 }], sheltered: { meters: 1_000_000, points: [], waters: [] } } } as unknown as Line;
  const parts = [{ startsAt: start, endsAt: start + 3_600_000, fromMeters: 400_000, toMeters: stands ? 400_000 : 500_000, phase: does, ...(stands && { stay: { kind: does, where: 'Gotland' } }) }];
  const loads = Array.from({ length: number('loads', 60) }, (_, i) => ['#b3402f', '#7d8488', '#c99a2e', '#4d7a9c', '#3f7d6a'][i % 5]!);
  const ship: ShipNow = {
    line, parts, isBack: false, isSheltered: false, look: { ...plainLook.ship, model, loads }, loads: loads.map(() => ({ cargo: '', isComing: false })), places: 90, emergency: does === 'broken' ? { kind: 'shipEngine', at: start, goesOnAt: null } : null,
    airAt: () => ({ hour: number('hour', 14), day: number('day', 9), outside: { season: (query.get('season') ?? 'summer') as 'summer', kind, lat: number('lat', 57) } }),
  };
  return <ShipSea ship={ship} tick={Date.now()} isInside={query.has('inside')} onReady={() => {}} />;
}
const own = query.get('ship') as CarrierModelId | null;
createRoot(document.getElementById('root')!).render(
  own ? <div style={{ position: 'fixed', inset: 0 }}><OwnShip model={own} /></div> : <div style={{ position: 'fixed', inset: 0 }}>
    <AtSea stage={{ kind: 'ferry', leg: 0, startsAt: start, endsAt: start + 27_900_000, driveFrom: 0, driveTo: 1 }} sea={{ ferry: 'f', from: number('from', 0) as 0 | 1, atMs: 0 }} vehicle={vehicle} trailer={trailerLike('curtain', vehicle)}
      name="Božena" state="At sea on the ferry to Helsinki, which lands at 21:45, then to Tampere" now={Date.now()} hour={number('hour', 14)} day={number('day', 9)} course={number('course', 50)}
      outside={{ season: (query.get('season') ?? 'summer') as 'summer', kind, lat: number('lat', 57), ...(kind === 'rain' && { rain: 0.7 }), ...(kind === 'storm' && { rain: 0.9 }), ...(kind === 'snow' && { snowfall: 0.6, snow: 0.7 }), ...(kind === 'fog' && { fog: 0.7 }) }} onClose={() => {}} />
  </div>,
);
