import { useRef } from 'react';
import { useSize } from '../hooks/useSize';
import type { Free, Outline } from '../yard/framing';
import { css, hourOf } from '../yard/light';
import { lightFor, type Outside, outsideText, weatherOf } from '../yard/outside';
import type { YardSize } from '../yard/plan';
import type { BuildingKind, BuildingLevel, PlotView, SiteStep } from '../yard/plots';
import { placing, shade, snowy } from '../yard/Still';
import { Sign, Site, stillPlot, StillPlots } from '../yard/StillPlots';
import { ground, PlotMark } from '../yard/YardView';
import type { Line } from './api';
import { landBuilding, spotName } from './landWords';
import '../yard/yard.css';

/** A place as one sees it, with how far its building site is. */
export interface SpotView { place: string; kind: string | null; level: 0 | BuildingLevel; site: { level: BuildingLevel; step: SiteStep } | null }
export interface Standing { id: number; name: string; main: string; second: string; isInside: boolean }
interface Props {
  kind: Line['kind'];
  size: YardSize;
  spots: readonly SpotView[];
  openSpot: string | null;
  onSelect: (place: string) => void;
  /** The own carriers that stand at this stop. */
  standing: readonly Standing[];
  onCarrier: (id: number) => void;
  colours: readonly [string, string];
  gameTime: number;
  outside?: Outside;
  free?: Free;
}

// One unit is a metre, as in the drawing of a yard, and y = 0 is the foot of the buildings behind. In front of them are the works and the
// crane, and then the track, the apron or the water.
const front = 6;
const edge = 7.8;
const at = { works: { x: -8.6, half: 8.2, high: 6.4 }, crane: { x: 9.2, half: 7.4, high: 5.8 } } as const;
/** Where the wheels or the water are below the edge, and how large a carrier is drawn. */
const stands: Record<Line['kind'], { below: number; size: number; step: number }> = { train: { below: 2.1, size: 0.82, step: 14 }, plane: { below: 4.6, size: 1.05, step: 19 }, boat: { below: 2.6, size: 1, step: 30 } };
type FrontKind = keyof typeof at;
const isFront = (place: string): place is FrontKind => place in at;
/** What stands on a plot looks like its brother in a yard. */
const alike: Record<string, BuildingKind> = { store: 'warehouse', office: 'office', tank: 'fuel' };
const viewOf = ({ kind, level, site }: SpotView): PlotView => ({ kind: kind ? alike[kind] ?? 'warehouse' : null, level, site });
type Lit = (colour: string) => string;

/** The land of a line as a flat drawing. It takes the place of the yard while the land is open. */
export function LandPicture({ kind, size, spots, openSpot, onSelect, standing, onCarrier, colours, gameTime, outside, free }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const measured = useSize(box);
  const light = lightFor(hourOf(gameTime), outside);
  const { snow, rain } = weatherOf(outside);
  const lit: Lit = (colour) => shade(colour, light);
  const open: Lit = (colour) => shade(snowy(colour, snow, rain), light);
  const plots = spots.filter((s) => !isFront(s.place));
  const area = free ?? (measured ? { left: 0, top: 0, right: measured.width, bottom: measured.height } : null);
  const marked = plots.findIndex((s) => s.place === openSpot);
  const { scale, x, y } = area ? placing(area) : { scale: 1, x: 0, y: 0 };
  const outlineOf = (s: SpotView): Outline => {
    if (!isFront(s.place)) return stillPlot(scale, x, y, plots.indexOf(s), viewOf(s));
    const { x: cx, half, high } = at[s.place];
    const [px, py, w, h] = [x + cx * scale, y + front * scale, half * scale, (s.kind ? high : 3) * scale];
    return { outline: [[px - w, py - h], [px + w, py - h], [px + w, py], [px - w, py]], name: [px, py - h] };
  };
  const outdoors = standing.filter((c) => !c.isInside);
  const stand = stands[kind];
  const carrierX = (i: number) => (kind === 'boat' ? 2 : at.crane.x) - i * stand.step;
  const textOf = (s: SpotView) => {
    const name = s.kind && landBuilding(kind, s.kind);
    return [spotName(kind, s.place), name ?? 'free', name && s.level > 0 && `level ${s.level}`, s.site && (s.level ? `building level ${s.site.level}` : 'building site')].filter(Boolean).filter((t, i, all) => all.indexOf(t) === i).join(', ');
  };
  return (
    <div ref={box} className={`yard is-still land-view is-${size}`} style={{ background: ground(light) }}>
      {measured && area && (
        <svg className="yard-still" width={measured.width} height={measured.height} aria-hidden="true">
          <g transform={`translate(${x} ${y}) scale(${scale})`}>
            <Behind kind={kind} lit={lit} open={open} lamp={light.lamps} />
            <rect x={-400} y={0} width={800} height={400} fill={open('#8b9296')} />
            <path d={`M-400 ${front - 2.6}H400`} stroke={lit('#9da4a8')} strokeWidth={0.12} />
            <StillPlots plots={plots.map(viewOf)} marked={marked < 0 ? null : marked} lit={lit} open={open} lamp={light.lamps} colours={colours}
              draw={(i) => plots[i]!.kind === 'tank' && <Tank kind={kind} level={plots[i]!.level || 1} lit={lit} open={open} colour={colours[0]} />} />
            <Way kind={kind} lit={lit} open={open} horizon={css(light.horizon)} />
            {spots.filter((s) => isFront(s.place)).map((s) => {
              const { x: cx, half } = at[s.place as FrontKind];
              return (
                <g key={s.place} transform={`translate(${cx} ${front})`}>
                  {s.place === openSpot && <rect x={-half} y={-0.05} width={half * 2} height={0.4} fill="#ffb81c" />}
                  {!s.kind && <Sign lit={lit} open={open} />}
                  {s.level > 0 && (s.place === 'works' ? <Works kind={kind} level={s.level as BuildingLevel} isBusy={standing.some((c) => c.isInside)} lit={lit} open={open} lamp={light.lamps} colour={colours[0]} /> : <Crane kind={kind} level={s.level as BuildingLevel} lit={lit} colour={colours[0]} />)}
                  {s.site && <Site plot={{ kind: 'warehouse', level: s.level, site: { ...s.site, level: 1 } }} lit={lit} lamp={light.lamps} />}
                </g>
              );
            })}
            {outdoors.map((c, i) => <g key={c.id} transform={`translate(${carrierX(i)} ${edge + stand.below}) scale(${stand.size})`}><Body kind={kind} {...c} lit={lit} /></g>)}
          </g>
        </svg>
      )}
      <p className="sr-only">{standing.map((c) => `${c.name} ${c.isInside ? 'stands in your own works' : 'stands here'}.`).join(' ')} {outsideText(outside, false)}</p>
      {area && measured && spots.map((s) => <PlotMark key={s.place} text={textOf(s)} near={isFront(s.place) ? 2 : 1} isOpen={s.place === openSpot} onSelect={() => onSelect(s.place)} {...outlineOf(s)} />)}
      {area && measured && outdoors.map((c, i) => {
        const [px, py, w, h] = [x + carrierX(i) * scale, y + (edge + stand.below) * scale, (kind === 'boat' ? 13 : 7.5) * stand.size * scale, (kind === 'plane' ? 5 : 3.6) * stand.size * scale];
        return px + w < area.left ? null : <PlotMark key={c.id} text={c.name} near={3} isOpen={false} onSelect={() => onCarrier(c.id)} outline={[[px - w, py - h], [px + w, py - h], [px + w, py], [px - w, py]]} name={[px, py - h]} />;
      })}
    </div>
  );
}

/** What one sees far behind the land: stacks of containers, or the terminal of the airport with its tower. */
function Behind({ kind, lit, open, lamp }: { kind: Line['kind']; lit: Lit; open: Lit; lamp: number }) {
  const glow = (c: string) => `color-mix(in srgb, #ffb45a ${Math.round(lamp * 70)}%, ${lit(c)})`;
  if (kind === 'plane') {
    return (
      <>
        <rect x={-400} y={-4.600} width={800} height={4.600} fill={lit('#c3ccd2')} />
        <rect x={-400} y={-5} width={800} height={0.5} fill={open('#8f9aa2')} />
        {Array.from({ length: 40 }, (_, i) => <rect key={i} x={-90 + i * 4.500} y={-3.800} width={3.700} height={1.9} fill={(i * 7) % 4 ? glow('#6d8ba0') : lit('#6d8ba0')} />)}
        <path d="M-17.500 -4.600L-17 -13H-14.500L-14 -4.600Z" fill={lit('#dfe4e7')} />
        <path d="M-19 -15.500H-12.500L-13.300 -13H-18.200Z" fill={glow('#4f6f86')} />
        <rect x={-19} y={-16} width={6.500} height={0.5} fill={open('#8f9aa2')} />
      </>
    );
  }
  const colours = ['#b5342f', '#2f6fb0', '#d9902f', '#4b8f5a', '#8a939a', '#e0d6c4'];
  return Array.from({ length: 24 }, (_, i) => Array.from({ length: 1 + ((i * 5) % 3) }, (_, k) => (
    <g key={`${i} ${k}`} transform={`translate(${-84 + i * 7} ${-2.300 - k * 2.300})`}>
      <rect width={6.400} height={2.250} fill={lit(colours[(i * 3 + k * 5) % colours.length]!)} />
      <path d="M1 0.2V2M2.200 0.2V2M3.400 0.2V2M4.600 0.2V2M5.600 0.2V2" stroke={lit('#1b2229')} strokeWidth={0.1} opacity={0.3} />
    </g>
  )));
}

/** What keeps energy: a house with transformers for the current of trains, and round tanks for planes and boats. */
function Tank({ kind, level, lit, open, colour }: { kind: Line['kind']; level: number; lit: Lit; open: Lit; colour: string }) {
  if (kind === 'train') {
    return (
      <>
        <rect x={-4.600} y={-3.600} width={4} height={3.600} fill={lit('#e6e1d6')} />
        <rect x={-4.800} y={-3.900} width={4.400} height={0.45} fill={open('#57636e')} />
        <rect x={-3.300} y={-2.300} width={1.400} height={2.300} fill={lit('#39424c')} />
        <path d="M-2.500 -3.400L-3 -2.700H-2.400L-2.800 -2.100" stroke={lit('#e5a81c')} strokeWidth={0.16} fill="none" />
        {Array.from({ length: level }, (_, i) => (
          <g key={i} transform={`translate(${1 + i * 1.900} 0)`}>
            <rect x={-0.700} y={-2} width={1.400} height={1.800} fill={lit('#7f8b94')} />
            <path d="M-0.400 -1.800V-0.400M0 -1.800V-0.400M0.400 -1.800V-0.400" stroke={lit('#57636e')} strokeWidth={0.12} />
            <path d="M-0.350 -2V-2.900M0.350 -2V-2.900" stroke={lit('#8a4f3a')} strokeWidth={0.22} />
          </g>
        ))}
        <path d="M-0.600 -4.600H5.400M5.200 0V-5M-0.300 -5V-3.900" stroke={lit('#8f9aa2')} strokeWidth={0.14} />
      </>
    );
  }
  const wide = 9.600 / level;
  return Array.from({ length: level }, (_, i) => {
    const [x, w, h] = [-4.800 + i * wide, wide - 0.5, 3 + level * 0.5];
    return (
      <g key={i}>
        <rect x={x} y={-h} width={w} height={h} fill={lit('#eef1f2')} />
        <ellipse cx={x + w / 2} cy={-h} rx={w / 2} ry={0.45} fill={open('#c9d0d6')} />
        <rect x={x} y={-h * 0.6} width={w} height={0.5} fill={lit(colour)} />
        <path d={`M${x + w - 0.5} 0V${-h}M${x + w - 0.1} 0V${-h}`} stroke={lit('#8f9aa2')} strokeWidth={0.08} />
      </g>
    );
  });
}

/** Where the carriers come to: rails, an apron, or a quay with its water. */
function Way({ kind, lit, open, horizon }: { kind: Line['kind']; lit: Lit; open: Lit; horizon: string }) {
  if (kind === 'boat') {
    return (
      <>
        <rect x={-400} y={edge} width={800} height={400} fill={lit('#3f6f86')} />
        {Array.from({ length: 26 }, (_, i) => <rect key={i} x={-60 + ((i * 29) % 120)} y={edge + 2 + ((i * 7) % 13)} width={3 + (i % 3) * 1.5} height={0.12} fill={horizon} opacity={0.35} />)}
        <rect x={-400} y={edge - 0.5} width={800} height={1.1} fill={lit('#77808a')} />
        {Array.from({ length: 17 }, (_, i) => <rect key={i} x={-64 + i * 8} y={edge - 1} width={0.5} height={0.6} fill={lit('#2f3943')} />)}
      </>
    );
  }
  if (kind === 'plane') {
    return (
      <>
        <rect x={-400} y={edge - 0.4} width={800} height={400} fill={open('#9aa1a5')} />
        {Array.from({ length: 18 }, (_, i) => <rect key={i} x={-72 + i * 8} y={edge - 0.4} width={0.08} height={40} fill={lit('#858c90')} />)}
        <path d={`M-400 ${edge + 6.2}H400`} stroke={lit('#f0b822')} strokeWidth={0.3} />
      </>
    );
  }
  return [0, 4.6].map((below) => (
    <g key={below} transform={`translate(0 ${edge + below})`}>
      <rect x={-400} y={0.3} width={800} height={2.6} fill={open('#8a7f74')} />
      {Array.from({ length: 76 }, (_, i) => <rect key={i} x={-90 + i * 2.4} y={1.1} width={0.7} height={1.3} fill={lit('#5f5348')} />)}
      <path d="M-400 1.5H400M-400 2.1H400" stroke={lit('#cfd5d9')} strokeWidth={0.16} />
    </g>
  ));
}

/** A locomotive, a plane or a boat from the side, in its own colours. */
function Body({ kind, main, second, lit }: { kind: Line['kind']; main: string; second: string; lit: Lit }) {
  const dark = lit('#223445');
  if (kind === 'train') {
    return (
      <>
        {[-5, -3, 3, 5].map((x) => <circle key={x} cx={x} cy={-0.55} r={0.55} fill={lit('#2a3036')} />)}
        <path d="M-7.3 -0.8V-2.6L-6.2 -4H6.200L7.3 -2.6V-0.8Z" fill={lit(main)} />
        <rect x={-7.3} y={-1.5} width={14.6} height={0.45} fill={lit(second)} />
        <path d="M-6.800 -2.5L-6 -3.6H-4.800V-2.5ZM6.800 -2.5L6 -3.6H4.800V-2.5Z" fill={dark} />
        <path d="M-3 -4L-2 -5.1H-0.5M-0.9 -5.1H-3" stroke={lit('#c94a3a')} strokeWidth={0.14} fill="none" />
      </>
    );
  }
  if (kind === 'plane') {
    return (
      <>
        {[-4.2, 4.800].map((x) => <circle key={x} cx={x} cy={-0.45} r={0.45} fill={lit('#2a3036')} />)}
        <path d="M-8 -5.600H-6.200L-4.2 -3.1H4.500C6.800 -3.1 8 -2.2 8 -1.700S6.600 -0.800 4.500 -0.800H-4.500C-6.500 -0.9 -7 -2.2 -8 -5.600Z" fill={lit(second)} />
        <path d="M-8 -5.600H-6.200L-4.2 -3.1H-6.900Z" fill={lit(main)} />
        <rect x={-4.600} y={-2.3} width={11.600} height={0.35} fill={lit(main)} />
        <path d="M5.400 -2.900C6.400 -2.800 7.1 -2.5 7.500 -2.2H5.400Z" fill={dark} />
        <ellipse cx={0.8} cy={-1} rx={1.5} ry={0.5} fill={lit('#c9d0d6')} />
      </>
    );
  }
  return (
    <>
      <path d="M-13 -1.800H12.5L11 0.6H-12Z" fill={lit(main)} />
      <rect x={-13} y={-1.900} width={25.5} height={0.35} fill={lit(second)} />
      <rect x={-12.2} y={-4} width={4} height={2.2} fill={lit('#f4f6f7')} />
      <rect x={-11.9} y={-3.700} width={3.4} height={0.8} fill={dark} />
      <rect x={-7} y={-2.500} width={17} height={0.7} fill={lit('#8f9aa2')} />
    </>
  );
}

/** One hall for each level, with its gate open while somebody is inside. */
function Works({ kind, level, isBusy, lit, open, lamp, colour }: { kind: Line['kind']; level: BuildingLevel; isBusy: boolean; lit: Lit; open: Lit; lamp: number; colour: string }) {
  const [half, high] = [5.2 + level, 4.1 + level * 0.5];
  const glow = (c: string) => `color-mix(in srgb, #ffb45a ${Math.round(lamp * 75)}%, ${lit(c)})`;
  const teeth = level + 2;
  const wide = (half * 2) / teeth;
  return (
    <>
      {kind === 'train' ? Array.from({ length: teeth }, (_, i) => <path key={i} d={`M${-half + i * wide} ${-high}V${-high - 1.500}L${-half + (i + 1) * wide} ${-high}Z`} fill={open('#57636e')} />)
        : <path d={`M${-half} ${-high + 0.1}Q0 ${-high - (kind === 'plane' ? 3.2 : 1.800)} ${half} ${-high + 0.1}Z`} fill={open('#57636e')} />}
      <rect x={-half} y={-high} width={half * 2} height={high} fill={lit('#e6e1d6')} />
      <rect x={-half} y={-high} width={half * 2} height={0.55} fill={lit(colour)} />
      <rect x={-half + 1} y={-3.6} width={half * 2 - 2} height={3.6} fill={isBusy ? '#ffdca0' : glow('#39424c')} />
      {!isBusy && Array.from({ length: 5 }, (_, i) => <rect key={i} x={-half + 1} y={-3.3 + i * 0.7} width={half * 2 - 2} height={0.08} fill={lit('#57636e')} />)}
      {isBusy && <path d={`M-3 0V-2.4H1.500L3 -1.3V0Z`} fill={lit(colour)} />}
      {kind === 'boat' && <path d={`M${-half + 1} 0H${half - 1}L${half - 0.3} 1.600H${-half + 0.3}Z`} fill={open('#6f777d')} />}
    </>
  );
}

/** What loads: a gantry over the track, a lifter for the door of a plane, or a crane with its arm over the water. */
function Crane({ kind, level, lit, colour }: { kind: Line['kind']; level: BuildingLevel; lit: Lit; colour: string }) {
  const steel = lit('#ffc22e');
  if (kind === 'plane') {
    return Array.from({ length: level }, (_, i) => (
      <g key={i} transform={`translate(${-4.800 + i * 4.800} 0)`}>
        {[-1.3, 1.3].map((x) => <circle key={x} cx={x} cy={-0.4} r={0.4} fill={lit('#2a3036')} />)}
        <rect x={-2} y={-1.1} width={4} height={0.6} fill={lit(colour)} />
        <path d="M-1.600 -1.1L1.600 -2.9M1.600 -1.1L-1.600 -2.9" stroke={lit('#57636e')} strokeWidth={0.22} />
        <rect x={-2.1} y={-3.2} width={4.2} height={0.35} fill={steel} />
        <rect x={-1.3} y={-4.6} width={2.6} height={1.4} fill={lit('#c9d0d6')} />
      </g>
    ));
  }
  const high = 5 + level * 0.6;
  const legs = kind === 'boat' ? [-2.400, 1.800] : [-6, 6];
  return (
    <>
      {legs.map((x) => <path key={x} d={`M${x - 0.9} 1.400L${x} ${-high}L${x + 0.9} 1.400`} stroke={steel} strokeWidth={0.4} fill="none" />)}
      {kind === 'boat' ? <path d={`M-4.500 ${-high}H7.400M1.800 ${-high}V${-high - 1.800}L7.400 ${-high}M1.800 ${-high - 1.800}L-4.500 ${-high}`} stroke={steel} strokeWidth={0.34} fill="none" />
        : <rect x={-7} y={-high - 0.4} width={14} height={0.8} fill={steel} />}
      {(kind === 'boat' ? [5.800] : level > 2 ? [-3, 3] : [1]).map((x) => (
        <g key={x}>
          <rect x={x - 0.8} y={-high + 0.3} width={1.600} height={0.6} fill={lit(colour)} />
          <path d={`M${x - 0.5} ${-high + 0.9}V${-high + 2}M${x + 0.5} ${-high + 0.9}V${-high + 2}`} stroke={lit('#39424c')} strokeWidth={0.1} />
          <rect x={x - 1.700} y={-high + 2} width={3.4} height={1.2} fill={lit('#3b7fcb')} />
        </g>
      ))}
    </>
  );
}
