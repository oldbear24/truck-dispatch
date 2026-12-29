// Only for development: the yard alone, with example data from the address. Open it with `npm run dev` at
// /src/dev/yard.html?size=medium&fill=full&hour=14&season=winter&snow=0.8&trucks=9&plot=1
import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { VehicleId } from '../garage/catalogue/vehicles';
import '../styles.css';
import type { Season } from '../yard/outside';
import { plans, type YardSize } from '../yard/plan';
import { type BuildingKind, type BuildingLevel, buildingKinds, type PlotView, type SiteStep } from '../yard/plots';
import { YardView } from '../yard/YardView';

const query = new URLSearchParams(location.search);
const number = (name: string, otherwise = 0) => Number(query.get(name) ?? otherwise);
const size = (query.get('size') ?? 'small') as YardSize;
const free: PlotView = { kind: null, level: 0, site: null };
const built = (kind: BuildingKind, level: number): PlotView => ({ kind, level: level as BuildingLevel, site: null });
const site = (kind: BuildingKind, step: number, level = 1, old = 0): PlotView => ({ kind, level: old as BuildingLevel, site: { level: level as BuildingLevel, step: step as SiteStep } });

/** `fill` is new, full, growing, or a list such as "workshop2,,office0-3-2": from level 0 to 3, step 2. */
function plotsOf(fill: string): PlotView[] {
  const { plots } = plans[size];
  const order: BuildingKind[] = ['warehouse', 'workshop', 'office', 'warehouse', 'fuel', 'wash', 'warehouse', 'warehouse', 'warehouse', 'warehouse'];
  if (fill === 'new') return plots.map(() => free);
  if (fill === 'full') return plots.map((_, i) => built(order[i]!, size === 'small' ? 2 : i > 5 ? 2 : 3));
  if (fill === 'growing') return plots.map((_, i) => (i === 0 ? built('warehouse', 1) : i === 1 ? site('workshop', 2) : i === 3 ? built('office', 2) : i === 4 ? built('fuel', 1) : free));
  const list = fill.split(',');
  return plots.map((_, i) => {
    const [, kind, old, level, step] = /^([a-z]+)(\d)(?:-(\d)-(\d))?$/.exec(list[i] ?? '') ?? [];
    if (!kind || !buildingKinds.includes(kind as BuildingKind)) return free;
    return level ? site(kind as BuildingKind, Number(step), Number(level), Number(old)) : built(kind as BuildingKind, Number(old));
  });
}

const models: VehicleId[] = ['bozena', 'regional', 'longhaul', 'heavy'];
const trucks = [
  ...Array.from({ length: number('trucks', 2) }, (_, i) => ({ id: i + 1, number: i + 1, isHome: true, vehicle: { model: models[i % 4]!, ...(i % 3 === 1 && { paint: { main: '#2f6db4' } }) } })),
  ...Array.from({ length: number('vans', 1) }, (_, i) => ({ id: 100 + i, number: 100 + i, isHome: true, kind: 'van' as const })),
];
const trailers = Array.from({ length: number('trailers', 1) }, (_, i) => ({ id: i + 1, number: i + 1, vehicle: { model: (['reefer', 'curtain', 'tipper'] as const)[i % 3]! } }));

function Example() {
  const [plot, setPlot] = useState(query.has('plot') ? number('plot') : null);
  const [plots, setPlots] = useState(() => plotsOf(query.get('fill') ?? 'new'));
  const [now, setNow] = useState(0);
  Object.assign(window, { setNow, setPlot, setFill: (fill: string) => setPlots(plotsOf(fill)) });
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <YardView gameTime={number('hour', 14) * 3_600_000 + now} trucks={trucks} trailers={trailers} yard={size} plots={plots} openPlot={plot} onSelectPlot={(i) => setPlot(i === plot ? null : i)}
        onSelectTruck={() => {}} onSelectTrailer={() => {}} isChristmas={query.has('christmas')}
        outside={{ season: (query.get('season') ?? 'summer') as Season, snow: number('snow'), snowfall: number('snowfall'), rain: number('rain'), fog: number('fog') }} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Example />);
