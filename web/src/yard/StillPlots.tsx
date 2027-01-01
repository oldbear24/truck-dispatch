import type { ReactNode } from 'react';
import { modelOf } from '../garage/catalogue/vehicles';
import type { Outline } from './framing';
import type { Company } from './models/decor';
import { baysOf, type BuildingKind, heightOf, type PlotView } from './plots';

// What stands on the plots, in the flat drawing. One unit is a metre, and y = 0 is the foot of the wall.

/** From the right to the left, as in the yard. More than three are only seen on a wide screen. */
const step = 12;
const wide = 10.4;
const plotX = (i: number) => 12 - i * step;
/** Tall buildings are a little lower here, because there is not much sky. */
const tall = (high: number) => (high < 6 ? high : 6 + (high - 6) * 0.55);
const highOf = ({ kind, level, site }: PlotView): number => (!kind ? 2.6 : tall(Math.max(level ? heightOf(kind, level) : 0, site ? heightOf(kind, site.level) * [0.2, 0.55, 1][site.step - 1]! : 0)));

export function stillPlot(scale: number, x: number, y: number, i: number, plot: PlotView): Outline {
  const [at, half, high] = [x + plotX(i) * scale, (wide / 2) * scale, Math.max(2.6, highOf(plot)) * scale];
  return { outline: [[at - half, y - high], [at + half, y - high], [at + half, y], [at - half, y]], name: [at, y - high] };
}

type Lit = (colour: string) => string;
const paints: Record<BuildingKind, { wall: string; band: string; roof: string }> = {
  workshop: { wall: '#f0e8d8', band: '#e8683a', roof: '#57636e' }, warehouse: { wall: '#d6e2ec', band: '#3b7fcb', roof: '#87929b' },
  office: { wall: '#f4f6f7', band: '#2f9f86', roof: '#87929b' }, fuel: { wall: '#f4f6f7', band: '#d6403a', roof: '#87929b' }, wash: { wall: '#d9ecf2', band: '#2bb3cf', roof: '#dfe5ea' }, museum: { wall: '#f3ece0', band: '#8c3a5e', roof: '#cfe3ec' },
};

/** @param open A surface that looks up, with the snow on it. `lamp` is how much the lamps are on, from 0 to 1. */
export function StillPlots({ plots, marked, lit, open, lamp, colours, draw }: { /** Something else than the usual building, by the number of the plot. */ draw?: (i: number) => ReactNode; plots: readonly PlotView[]; marked: number | null; lit: Lit; open: Lit; lamp: number; colours: Company['colours'] }) {
  return plots.map((plot, i) => (
    <g key={i} transform={`translate(${plotX(i)} 0)`}>
      {i === marked && <rect x={-wide / 2 - 0.4} y={-0.1} width={wide + 0.8} height={0.35} fill="#ffb81c" />}
      {!plot.kind ? <Sign lit={lit} open={open} /> : (
        <>
          {plot.level > 0 && plot.kind === 'museum' && <Museum level={plot.level as 1 | 2 | 3} guests={plot.site?.step === 3 ? [] : plot.guests ?? []} lit={lit} open={open} lamp={lamp} />}
          {plot.level > 0 && plot.kind !== 'museum' && (draw?.(i) || <Building kind={plot.kind} high={tall(heightOf(plot.kind, plot.level as 1 | 2 | 3))} level={plot.level} lit={lit} open={open} lamp={lamp} />)}
          {plot.site && <Site plot={plot} lit={lit} lamp={lamp} />}
          {baysOf(plot).map(({ turn }) => <g key={turn} transform={turn === 180 ? 'translate(2.6 -0.05)' : 'translate(-2.5 0.12)'}><ServiceTruck lit={lit} colours={colours} /></g>)}
        </>
      )}
    </g>
  ));
}

/** From the side, with its boom and its beacon. It looks to the left, like the vehicles in the yard. */
function ServiceTruck({ lit, colours: [main, second] }: { lit: Lit; colours: Company['colours'] }) {
  return (
    <g transform="scale(0.72)">
      <path d="M-3.2 -0.6H3.3V-1H-3.2Z" fill={lit('#3a4149')} />
      <path d="M-3.35 -0.62V-1.6L-3 -2.6Q-2.95 -2.75 -2.75 -2.75H-1.5V-0.62Z" fill={lit(main)} />
      <path d="M-3.08 -1.65L-2.82 -2.5H-2V-1.65Z" fill={lit('#223445')} />
      <rect x={-3.4} y={-1.25} width={1.9} height={0.5} fill={lit(second)} />
      <rect x={-1.4} y={-2.5} width={1.9} height={1.7} fill={lit(main)} />
      <rect x={-1.4} y={-2.35} width={1.9} height={0.22} fill={lit(second)} />
      {[-1.28, -0.4].map((x) => <rect key={x} x={x} y={-2} width={0.78} height={0.95} fill={lit('#c9d0d6')} />)}
      <rect x={0.5} y={-1.35} width={2.8} height={0.4} fill={lit(main)} />
      <path d="M0.9 -1.5L3.3 -2.9L3.4 -2.7L1.1 -1.3ZM3.3 -2.8V-1.9" fill={lit(second)} stroke={lit(second)} strokeWidth={0.08} />
      <rect x={-2.7} y={-2.95} width={0.8} height={0.2} rx={0.08} fill={lit('#ff9620')} />
      {[-2.1, 1.7].map((x) => <g key={x}><circle cx={x} cy={-0.55} r={0.55} fill={lit('#1b1f23')} /><circle cx={x} cy={-0.55} r={0.28} fill={lit('#c3c9cd')} /></g>)}
    </g>
  );
}

export function Sign({ lit, open }: { lit: Lit; open: Lit }) {
  return (
    <>
      <rect x={-wide / 2} y={-0.25} width={wide} height={0.25} fill={open('#7a9858')} />
      <path d="M-0.8 0V-1M0.8 0V-1" stroke={lit('#a8763f')} strokeWidth={0.15} />
      <rect x={-1.3} y={-2.6} width={2.6} height={1.7} rx={0.1} fill={lit('#1660bf')} stroke={lit('#f4f6f7')} strokeWidth={0.12} />
      <path d="M0 -2.2V-1.3M-0.45 -1.75H0.45" stroke={lit('#ffffff')} strokeWidth={0.22} />
    </>
  );
}

function Building({ kind, high, level, lit, open, lamp }: { kind: BuildingKind; high: number; level: number; lit: Lit; open: Lit; lamp: number }) {
  const { wall, band, roof } = paints[kind];
  const half = (level === 1 ? 7.4 : wide) / 2;
  const glow = (colour: string) => `color-mix(in srgb, #ffb45a ${Math.round(lamp * 80)}%, ${lit(colour)})`;
  const isOpen = kind === 'fuel' || kind === 'wash';
  if (isOpen) {
    return (
      <>
        <rect x={-half + 0.4} y={-high * 0.62} width={half * 2 - 0.8} height={high * 0.62} fill={lit('#8d979f')} opacity={0.55} />
        {[-half + 0.3, 0, half - 0.3].map((x) => <rect key={x} x={x - 0.17} y={-high + 0.7} width={0.34} height={high - 0.7} fill={lit(wall)} />)}
        <rect x={-half} y={-high} width={half * 2} height={0.9} rx={0.1} fill={lit(band)} />
        <rect x={-half} y={-high - 0.12} width={half * 2} height={0.16} fill={open(roof)} />
        <rect x={-half + 0.5} y={-high + 0.85} width={half * 2 - 1} height={0.12} fill={glow('#fff6df')} />
        {kind === 'fuel' ? [-1.6, 1.6].slice(0, level === 1 ? 1 : 2).map((x) => <rect key={x} x={x - 0.4} y={-1.7} width={0.8} height={1.7} fill={lit('#d6403a')} />)
          : [-2.2, 2.2].map((x) => <rect key={x} x={x - 0.45} y={-high + 1.1} width={0.9} height={high - 1.1} fill={lit('#2bb3cf')} />)}
      </>
    );
  }
  const floors = kind === 'office' ? Math.max(1, Math.round(high / 2.6)) : 0;
  const doors = kind === 'office' ? 0 : level;
  return (
    <>
      <rect x={-half} y={-high} width={half * 2} height={high} fill={lit(wall)} />
      <rect x={-half} y={-0.5} width={half * 2} height={0.5} fill={lit('#7e8a94')} />
      <rect x={-half - 0.1} y={-high} width={half * 2 + 0.2} height={0.55} fill={lit(band)} />
      <rect x={-half - 0.1} y={-high - 0.14} width={half * 2 + 0.2} height={0.18} fill={open(roof)} />
      {Array.from({ length: doors }, (_, i) => {
        const [w, at] = [Math.min(2.6, (half * 2 - 1) / doors - 0.5), ((i + 0.5) / doors - 0.5) * (half * 2 - 0.6)];
        return <rect key={i} x={at - w / 2} y={-3} width={w} height={3} fill={i % 2 ? glow('#39424c') : lit('#c8d2d9')} stroke={lit('#39424c')} strokeWidth={0.14} />;
      })}
      {Array.from({ length: floors * 5 }, (_, i) => (
        <rect key={i} x={-half + 0.7 + (i % 5) * ((half * 2 - 1) / 5)} y={-high + 0.95 + Math.floor(i / 5) * ((high - 0.9) / floors)} width={(half * 2) / 5 - 0.7} height={1.1} fill={(i * 7) % 5 < 3 ? glow('#2c4257') : lit('#2c4257')} />
      ))}
    </>
  );
}

/** Halls of glass, through which one sees from the front who stands in them. */
function Museum({ level, guests, lit, open, lamp }: { level: 1 | 2 | 3; guests: NonNullable<PlotView['guests']>; lit: Lit; open: Lit; lamp: number }) {
  const { wall, band, roof } = paints.museum;
  const glow = (colour: string) => `color-mix(in srgb, #ffcf8f ${Math.round(lamp * 55)}%, ${lit(colour)})`;
  const [half, top] = [(level === 1 ? 7.4 : wide) / 2, tall(heightOf('museum', level))];
  // The hall under the glass: its foot, and the line of its roof
  const [foot, high] = level === 3 ? [3.7, top - 1.9] : [0, level === 2 ? 4.3 : 4.6];
  // It is light around them, also at night.
  const shine: Lit = (colour) => `color-mix(in srgb, ${colour} ${Math.round(lamp * 70)}%, ${lit(colour)})`;
  const vault = level === 2 ? `M${-half} 0V${-high}H${half}V0Z` : `M${-half} ${-foot}V${-foot - (high - foot) * 0.45}Q${-half} ${-high} 0 ${-high}T${half} ${-foot - (high - foot) * 0.45}V${-foot}Z`;
  const places = level === 1 ? [0] : [-1, 0, 1].map((k) => k * (half * 0.64));
  return (
    <>
      {level === 3 && <rect x={-half} y={-foot} width={half * 2} height={foot} fill={glow(wall)} />}
      <path d={vault} fill={glow(roof)} />
      {guests.slice(0, [1, 3, 6][level - 1]).map((guest, i) => guest && <Guest key={i} at={[places[i % places.length]!, i > 2 ? -foot - 0.1 : -0.15]} vehicle={guest} lit={shine} />)}
      <path d={vault} fill="#dff1f8" opacity={0.16} />
      <path d={vault} stroke={open('#eef1f3')} strokeWidth={0.2} fill="none" />
      {[-0.5, 0, 0.5].map((part) => <path key={part} d={`M${half * part} ${-foot}V${-high + (level === 2 ? 0 : 0.5 * Math.abs(part))}`} stroke={open('#eef1f3')} strokeWidth={0.08} />)}
      {level === 2 && <rect x={-half - 0.15} y={-high - 0.3} width={half * 2 + 0.3} height={0.7} fill={lit(band)} />}
      {level === 3 && <rect x={-half - 0.15} y={-foot - 0.1} width={half * 2 + 0.3} height={0.7} fill={lit(band)} />}
      {level === 3 && [-half + 0.25, -half * 0.33, half * 0.33, half - 0.25].map((x) => <rect key={x} x={x - 0.16} y={-foot + 0.6} width={0.32} height={foot - 0.6} fill={lit('#d6a33c')} />)}
      <rect x={-half} y={-0.16} width={half * 2} height={0.16} fill={lit('#c3bdb0')} />
      <g transform={`translate(0 ${-high - 0.65})`} stroke={lit('#d6a33c')} strokeWidth={0.2} fill="none"><circle r={0.6} /><path d="M0 0V-0.6M0 0L0.52 0.3M0 0L-0.52 0.3" /></g>
    </>
  );
}

/** A truck or a van from the front, in its own colours. */
function Guest({ at: [x, y], vehicle, lit }: { at: [number, number]; vehicle: NonNullable<NonNullable<PlotView['guests']>[number]>; lit: Lit }) {
  const { main, second } = { ...modelOf(vehicle.model).paint, ...vehicle.paint };
  const high = modelOf(vehicle.model).kind === 'van' ? 2.0 : 2.5;
  return (
    <g transform={`translate(${x} ${y})`}>
      {[-0.95, 0.62].map((left) => <rect key={left} x={left} y={-0.55} width={0.33} height={0.55} fill={lit('#1b1f23')} />)}
      <rect x={-1.05} y={-high} width={2.1} height={high - 0.35} rx={0.35} fill={lit(main)} />
      <rect x={-0.86} y={-high + 0.35} width={1.72} height={high * 0.3} rx={0.12} fill={lit('#223445')} />
      <rect x={-1.05} y={-0.62} width={2.1} height={0.3} rx={0.1} fill={lit(second)} />
      {[-0.7, 0.7].map((z) => <circle key={z} cx={z} cy={-0.92} r={0.17} fill={lit('#fff6df')} />)}
    </g>
  );
}

/** Raw walls up to where they are now, with a scaffold and a crane. */
export function Site({ plot: { kind, level, site }, lit, lamp }: { plot: PlotView; lit: Lit; lamp: number }) {
  const high = highOf({ kind, level: 0, site });
  const top = tall(heightOf(kind!, site!.level)) + 2.4;
  const half = wide / 2;
  return (
    <>
      {!level && (site!.step === 1 ? <path d={`M${-half} 0Q${-half + 1.6} -1.6 ${-half + 3.4} -0.5T${half - 1} -0.3V0Z`} fill={lit('#9c7549')} /> : <rect x={-half + 0.6} y={-high} width={half * 2 - 1.2} height={high} fill={lit('#b5aa9a')} />)}
      <path d={`M${-half + 0.4} 0V${-Math.max(2, high)}M${-half + 2.4} 0V${-Math.max(2, high)}M${-half + 4.4} 0V${-Math.max(2, high)}M${-half + 0.2} -1.9H${-half + 4.6}${high > 4.2 ? `M${-half + 0.2} -3.9H${-half + 4.6}` : ''}`} stroke={lit('#c99a5b')} strokeWidth={0.13} fill="none" />
      <path d={`M${half} 0V${-top}M${half + 1.4} ${-top + 0.5}H${-half + 2}M${half} ${-top - 0.8}L${-half + 3} ${-top + 0.4}M${-1.2} ${-top + 0.5}V${-top + 1.9}`} stroke={lit('#ffc22e')} strokeWidth={0.22} fill="none" />
      <rect x={-1.9} y={-top + 1.9} width={1.4} height={0.35} fill={lit('#8fa3b1')} />
      {Array.from({ length: 4 }, (_, i) => <rect key={i} x={half - 1.3 - i * 1.5} y={-0.95} width={1.3} height={0.28} fill={lit(i % 2 ? '#f4f6f7' : '#d8402f')} />)}
      <circle cx={half} cy={-top - 0.9} r={0.18} fill={`color-mix(in srgb, #ff3a22 ${Math.round(40 + lamp * 60)}%, ${lit('#a03020')})`} />
    </>
  );
}
