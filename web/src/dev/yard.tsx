// Only for development: the yard alone, with example data from the address. Open it with `npm run dev` at
// /src/dev/yard.html?size=medium&fill=full&hour=14&season=winter&snow=0.8&trucks=9&plot=1&look=wall:wall-hedge,large-1:fountain&growth=2
import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RestoreStep } from '../garage/catalogue/barn';
import type { VehicleId } from '../garage/catalogue/vehicles';
import '../styles.css';
import type { DecorSlot, YardLook } from '../yard/decor/catalogue';
import type { Season } from '../yard/outside';
import { inventedPlate } from '../plates/plate';
import { plans, type YardSize } from '../yard/plan';
import { type BuildingKind, type BuildingLevel, buildingKinds, type PlotView, type SiteStep } from '../yard/plots';
import type { YardVehicle } from '../yard/vehicle';
import { YardView } from '../yard/YardView';

const query = new URLSearchParams(location.search);
const number = (name: string, otherwise = 0) => Number(query.get(name) ?? otherwise);
const size = (query.get('size') ?? 'small') as YardSize;
const free: PlotView = { kind: null, level: 0, site: null };
let names: (string | null)[] = ['Helper', 'Wrench'].slice(0, number('helpers', 2));
/** With guests=murmel,,bozena, somebody stands in the museum. */
const guests = (query.get('guests') ?? 'bozena,murmel,pelikan,flea,longhaul,heavy').split(',').map((model) => (model ? { model: model as VehicleId, plate: inventedPlate('CZ', 3) } : null));
const built = (kind: BuildingKind, level: number): PlotView => ({ kind, level: level as BuildingLevel, site: null, ...(kind === 'workshop' && { helpers: names }), ...(kind === 'museum' && { guests }) });
const site = (kind: BuildingKind, step: number, level = 1, old = 0): PlotView => ({ ...(kind === 'museum' && { guests }), kind, level: old as BuildingLevel, site: { level: level as BuildingLevel, step: step as SiteStep } });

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

const lookFrom = (text: string): YardLook => Object.fromEntries(text.split(',').filter(Boolean).map((pair) => pair.split(':')));
const models: VehicleId[] = ['bozena', 'regional', 'longhaul', 'heavy'];
/** With finds=murmel--,pelikan-body.paint, there are trucks from a barn, too: what is done on them, nothing, or -- for the blanket. */
const finds = (query.get('finds') ?? '').split(',').filter(Boolean).map((text, i) => {
  const [model, done = '', covered] = text.split('-') as [VehicleId, string?, string?];
  const barn = { ...(covered !== undefined && { isCovered: true }), done: done.split('.').filter(Boolean) as RestoreStep[] };
  return { id: 200 + i, number: 20 + i, isHome: true, name: model, vehicle: { model, ...(done !== 'all' && { barn }) } };
});
const fit = query.has('fit') ? Object.fromEntries(['body', 'brakes', 'tyres-1', 'tyres-2'].map((part) => [part, number('fit')])) : undefined;
/** With feast=10000,,1000000 the first and the third truck have a badge since today, and with vanfeast=50000 the first van. */
const feasts = (query.get('feast') ?? '').split(',');
const trucks: YardVehicle[] = [
  ...Array.from({ length: number('trucks', 2) }, (_, i) => ({ id: i + 1, number: i + 1, isHome: true, vehicle: { model: models[i % 4]!, plate: inventedPlate(query.get('country') ?? 'CZ', i), sign: 'Novák Trans', ...(fit && { condition: fit, dirt: 0.5 }), ...(i % 3 === 1 && { paint: { main: '#2f6db4' } }) }, ...(feasts[i] && { feast: Number(feasts[i]) }) })),
  ...Array.from({ length: number('vans', 1) }, (_, i) => ({ id: 100 + i, number: 100 + i, isHome: true, kind: 'van' as const, ...(!i && query.has('vanfeast') && { feast: number('vanfeast') }) })),
];
trucks.push(...finds);
const trailers = Array.from({ length: number('trailers', 1) }, (_, i) => ({ id: i + 1, number: i + 1, vehicle: { model: (['reefer', 'curtain', 'tipper'] as const)[i % 3]! } }));

function Example() {
  const [plot, setPlot] = useState(query.has('plot') ? number('plot') : null);
  const [plots, setPlots] = useState(() => plotsOf(query.get('fill') ?? 'new'));
  const [now, setNow] = useState(0);
  const [look, setLook] = useState(() => lookFrom(query.get('look') ?? ''));
  const [slot, setSlot] = useState<DecorSlot | null>((query.get('slot') as DecorSlot | null) || null);
  const [party, setParty] = useState<number | null>(null);
  Object.assign(window, { setLook: (text: string) => setLook(lookFrom(text)), setSlot, setParty, setNow, setPlot, setFill: (fill: string) => setPlots(plotsOf(fill)), setHelpers: (list: (string | null)[]) => { names = list; setPlots(plotsOf(query.get('fill') ?? 'new')); } });
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <YardView gameTime={number('hour', 14) * 3_600_000 + now} trucks={trucks} trailers={trailers} yard={size} plots={plots} openPlot={plot} onSelectPlot={(i) => setPlot(i === plot ? null : i)}
        look={look} dogAway={query.get('dogaway')} party={party} growth={query.has('growth') ? (number('growth') as SiteStep) : null} company={{ name: query.get('name') ?? 'Novák Trans', colours: ['#5fa23f', '#f3e6c3'] }}
        {...(query.has('slot') && { onSelectSlot: setSlot, openSlot: slot })}
        onSelectTruck={() => {}} onSelectTrailer={() => {}} isChristmas={query.has('christmas')}
        outside={{ season: (query.get('season') ?? 'summer') as Season, snow: number('snow'), snowfall: number('snowfall'), rain: number('rain'), fog: number('fog') }} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Example />);
