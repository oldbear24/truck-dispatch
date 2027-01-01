import { useEffect, useState } from 'react';
import { kmText, rankOf } from './feast';
import type { Free, Outline, Size, Spot } from './framing';
import { sheet } from './frontView';
import { css, type Light, type Rgb } from './light';
import { natureOf, type Season, type Weather } from './outside';
import type { Places } from './places';
import { type Bed, type Kind, type Measures, plans, sizes } from './plan';
import type { PlotView } from './plots';
import { stillPlot, StillPlots } from './StillPlots';
import { type Model, type Models, sizeOf } from './vehicle';

// The yard as a flat drawing, for devices without 3D. One unit is a metre, and y = 0 is the foot of the wall.

interface Props { free: Free; size: Size; light: Light; places: Places; models: Models; bed: Bed; season?: Season | undefined; isChristmas?: boolean; weather?: Weather; plots?: readonly PlotView[]; marked?: number | null; colours?: readonly [string, string]; wall?: string | undefined; hasKennel?: boolean; hasDog?: boolean; /** Nothing better will come, so the vehicles are drawn at once. */ isFinal?: boolean }

/** The drawing shows only the places that every yard has. */
const { parking } = plans.small;
/** Width of the yard that has to be visible. */
const wide = 36;
/** How far the lines between the places reach towards the viewer, and where the vehicles stand on them. */
const front = 7.5;
const foot = 5.2;
/** What is near the viewer is a little larger than the wall. */
const larger = 1.15;
/** The rows of places: the middle of the first one, the width of each, and where and how large their vehicles are. Trailers stand at the wall. */
const rows: Record<Kind, { x: number; step: number; count: number; foot: number; size: number }> = {
  truck: { x: -11.6, step: 5.2, count: 4, foot, size: larger }, van: { x: 9.7, step: 3.9, count: 2, foot, size: larger }, trailer: { x: 7.75, step: 2.8, count: 4, foot: 0.6, size: 0.92 },
};
/** The dog and his kennel are between the two rows. */
const dogX = 6.85;
/** Everything is larger the nearer it is. */
const near = (y: number) => 1 + y / 28;
const lineX = (kind: Kind, i: number, y: number) => (rows[kind].x + i * rows[kind].step) * near(y);
const rowOf = (place: number) => rows[parking[place]!.kind];
/** Where the wheels in a place touch the ground. */
const standAt = (place: number): Spot => {
  const { kind } = parking[place]!;
  return [lineX(kind, place - parking.findIndex((p) => p.kind === kind), rows[kind].foot), rows[kind].foot];
};
const houses = Array.from({ length: 24 }, (_, i) => ({ i, x: (i - 12) * 8.5 + ((i * 3) % 4) * 0.4, width: 7.4 + ((i * 3) % 4) * 0.4, floors: 2 + (i % 2) }));
const fronts = ['#e8d3b0', '#d9a58b', '#c9d3c0', '#e6e0d4', '#c98f74', '#b9c8d6', '#ecd9a8'];
const roofs = ['#a5523c', '#8c4a3a', '#6b5a55', '#b0603f'];

const noPlots: readonly PlotView[] = [];
const plainColours = ['#ffb81c', '#f4f6f7'] as const;
/** The border: its colour, its foot and its top. */
const borders: Record<string, readonly [string, string, string]> = {
  'wall-brick': ['#b0644a', '#8b4a38', '#cfc6b8'], 'wall-wood': ['#b98149', '#8a5c34', '#aa7440'], 'wall-steel': ['#3d4853', '#b9c0c4', '#2f3943'], 'wall-hedge': ['#5b8a4b', '#4a7c4d', '#6f9a55'],
};
const dry: Weather = { snow: 0, snowfall: 0, rain: 0, fog: 0 };
const bulbs = ['#ff4d3d', '#ffc23d', '#4fc26b', '#4a9dff', '#ff8ad0'];
const white = '#e6edf6';
const { leaves } = natureOf('autumn');
/** Numbers from 0 to 1 that look random and are the same every time. */
const spread = (i: number, step: number) => (i * step) % 1;

/** Pixels per metre, and where the foot of the wall is on the screen. */
export function placing({ left, top, right, bottom }: Free) {
  const scale = Math.max(9, Math.min((right - left) / wide, (bottom - top) / 25, 44));
  return { scale, x: (left + right) / 2, y: top + (bottom - top) * 0.6 };
}

const box = (x: number, floor: number, half: number, high: number): Outline => (
  { outline: [[x - half, floor - high], [x + half, floor - high], [x + half, floor], [x - half, floor]], name: [x, floor - high] }
);

export function stillOutline(free: Free, place: number, { y: high, z: half }: Measures = sizes[parking[place]!.kind]): Outline {
  const { scale, x, y } = placing(free);
  const [[at, floor], { size }] = [standAt(place), rowOf(place)];
  // With mirrors on both sides, and a bit of the roof
  return box(x + at * scale, y + floor * scale, (half + 0.2) * size * scale, (high + 0.3) * size * scale);
}

export function stillDog(free: Free, bed: Bed): Outline {
  const { scale, x, y } = placing(free);
  const floor = bed === 'kennel' ? 3.1 : foot + 0.6;
  const half = Math.max(18, 1.2 * scale);
  return box(x + dogX * near(foot) * scale, y + floor * scale + 4, half, 2 * half);
}

/** A plot with what stands on it. */
export function stillField(free: Free, i: number, plot: PlotView): Outline {
  const { scale, x, y } = placing(free);
  return stillPlot(scale, x, y, i, plot);
}

/** Below the row that it counts, or above the trailers. */
export function stillSign(free: Free, kind: Kind): Spot {
  const { scale, x, y } = placing(free);
  const at = kind === 'trailer' ? -5.2 : front + 1.2;
  return [x + lineX(kind, (rows[kind].count - 1) / 2, kind === 'trailer' ? 0 : front) * scale, y + at * scale];
}

export function Still({ free, size, light, places, models, bed, season, isChristmas = false, weather = dry, plots = noPlots, marked = null, colours = plainColours, wall = 'wall-brick', hasDog = true, hasKennel = hasDog, isFinal = false }: Props) {
  const { scale, x, y } = placing(free);
  const { snow, snowfall, rain, fog } = weather;
  const drawn = useFronts([...places.keys()].map((id) => models.get(id)!), snow, isFinal);
  const [red, green, blue] = brightness([1, 1, 1], light);
  const lit = (colour: string) => shade(colour, light);
  /** A surface that looks up, with the snow or the rain on it. */
  const open = (colour: string) => shade(snowy(colour, snow, rain), light);
  const lamp = light.lamps;
  const border = borders[wall] ?? borders['wall-brick']!;
  const standing = (isShown: (kind: Kind) => boolean) => [...places].filter(([, place]) => isShown(parking[place]!.kind)).map(([id, place]) => {
    const model = models.get(id)!;
    const picture = drawn.get(keyOf(model));
    return (
      <g key={id} transform={`translate(${standAt(place).join(' ')}) scale(${rowOf(place).size})`}>
        <Shadow width={sizeOf(model).z + 0.5} />
        {picture && <image href={picture} x={-sheet.width / 2} y={sheet.below - sheet.height} width={sheet.width} height={sheet.height} filter="url(#yard-light)" />}
        {model.feast && <Feast km={model.feast} half={sizeOf(model).z + 0.45} high={sizeOf(model).y} colour={colours[0]} lit={lit} />}
      </g>
    );
  });
  const [far, low] = [size.width / scale + 40, size.height / scale + 40];
  return (
    <svg className="yard-still" width={size.width} height={size.height} aria-hidden="true">
      <g transform={`translate(${x} ${y}) scale(${scale})`}>
        {houses.map(({ i, x: hx, width, floors }) => {
          const h = floors * 2.6 + 1.6;
          return (
            <g key={i} transform={`translate(${hx} -0.5)`}>
              <path d={`M-0.3 ${-h}L1.4 ${-h - 2.6}H${width - 1.4}L${width + 0.3} ${-h}Z`} fill={open(roofs[i % roofs.length]!)} />
              <rect y={-h} width={width} height={h} fill={lit(fronts[i % fronts.length]!)} />
              {Array.from({ length: floors * 3 }, (_, k) => (
                <rect key={k} x={0.9 + (k % 3) * (width - 1.2) / 3} y={-h + 0.8 + Math.floor(k / 3) * 2.6} width={1.1} height={1.45}
                  fill={(i * 5 + k * 3) % 5 < 2 ? blend(lit('#33475a'), '#ffb45a', lamp * 0.9) : lit('#33475a')} />
              ))}
            </g>
          );
        })}
        <rect x={-far} width={far * 2} height={low} fill={open('#5d666f')} />
        <rect x={-far} y={-2.1} width={far * 2} height={2.1} fill={lit(border[0])} />
        <rect x={-far} y={-0.45} width={far * 2} height={0.45} fill={lit(border[1])} />
        <rect x={-far} y={-2.3} width={far * 2} height={0.25} fill={open(border[2])} />
        {season && <Trees season={season} far={far} open={open} lit={lit} />}
        <StillPlots plots={plots} marked={marked} lit={lit} open={open} lamp={lamp} colours={colours} />
        {(['truck', 'van'] as const).flatMap((kind) => Array.from({ length: rows[kind].count + 1 }, (_, i) => {
          const [back, close] = [lineX(kind, i - 0.5, 0.7), lineX(kind, i - 0.5, front)];
          return <path key={kind + i} d={`M${back - 0.08} 0.7H${back + 0.08}L${close + 0.12} ${front}H${close - 0.12}Z`} fill={lit('#f4f6f7')} opacity={1 - 0.7 * snow} />;
        }))}
        {season === 'autumn' && Array.from({ length: 46 }, (_, i) => (
          <ellipse key={i} cx={(spread(i, 0.7549) - 0.5) * 44} cy={0.4 + spread(i, 0.5698) ** 2 * 9} rx={0.16} ry={0.08} fill={lit(leaves[i % leaves.length]!)} />
        ))}
        {rain > 0 && [[-9, 1.6, 2.2], [2.2, 8.4, 3], [15, 7.6, 1.8], [-15.5, 7.9, 2]].map(([cx, cy, rx]) => (
          <ellipse key={cx} cx={cx} cy={cy} rx={rx! * (0.5 + rain / 2)} ry={0.28} fill={css(light.horizon)} opacity={0.25 + 0.2 * rain} />
        ))}
        {standing((kind) => kind === 'trailer')}
        {[-17, 10].map((at) => (
          <g key={at} transform={`translate(${at} 1)`}>
            <rect x={-0.1} y={-8} width={0.2} height={8} fill={lit('#77828b')} />
            <rect x={-0.1} y={-8} width={1.9} height={0.16} fill={lit('#77828b')} />
            <rect x={1} y={-7.9} width={1.1} height={0.2} fill={blend(lit('#fff6df'), '#ffe3ad', lamp)} />
            <circle cx={1.55} cy={-7.7} r={3} fill="url(#yard-glow)" opacity={lamp * 0.8} />
            <ellipse cx={1.55} cy={0.6} rx={7} ry={2} fill="url(#yard-glow)" opacity={lamp * 0.5} />
          </g>
        ))}
        {hasKennel && <Kennel lit={lit} open={open} />}
        {standing((kind) => kind !== 'trailer')}
        {hasDog && <Dog bed={bed} lit={lit} />}
        {isChristmas && Array.from({ length: Math.ceil(far * 2 / 0.9) }, (_, i) => (
          <circle key={i} cx={-far + i * 0.9} cy={-2.2 + 0.18 * Math.sin((i % 6) / 6 * Math.PI)} r={0.13} fill={blend(lit(bulbs[i % 5]!), bulbs[i % 5]!, lamp)} />
        ))}
      </g>
      {fog > 0 && <rect width={size.width} height={size.height} fill={css(light.horizon)} opacity={fog * 0.45} />}
      {rain > 0 && (
        <path d={Array.from({ length: Math.round(220 * rain) }, (_, i) => `M${(spread(i, 0.7549) * size.width).toFixed()} ${(spread(i, 0.5698) * size.height).toFixed()}l-3 15`).join('')}
          stroke={css(light.horizon, [1, 1, 1], 0.3)} opacity={0.5} />
      )}
      {snowfall > 0 && Array.from({ length: Math.round(180 * snowfall) }, (_, i) => (
        <circle key={i} cx={spread(i, 0.7549) * size.width} cy={spread(i, 0.5698) * size.height} r={1.3 + (i % 3) * 0.6} fill={css(light.horizon, [1, 1, 1], 0.8)} />
      ))}
      <filter id="yard-light" colorInterpolationFilters="sRGB"><feColorMatrix values={`${red} 0 0 0 0 0 ${green} 0 0 0 0 0 ${blue} 0 0 0 0 0 1 0`} /></filter>
      <radialGradient id="yard-glow">
        <stop offset="0" stopColor="#ffc879" />
        <stop offset="1" stopColor="#ffc879" stopOpacity="0" />
      </radialGradient>
    </svg>
  );
}

type Lit = (colour: string) => string;

type Look = Pick<Model, 'vehicle' | 'trailer'>;
const keyOf = ({ vehicle, trailer }: Look) => JSON.stringify({ vehicle, trailer });
/** The 3D yard has most often started by then. */
const patience = 2500;
const known = new Map<string, Promise<string>>();

/** The pictures of some vehicles from the front, as soon as they are drawn. */
function useFronts(vehicles: Look[], snow: number, isFinal: boolean): ReadonlyMap<string, string> {
  const [fronts, setFronts] = useState<ReadonlyMap<string, string>>(new Map());
  const step = Math.round(snow * 4) / 4; // not a new picture for each flake
  const keys = vehicles.map(keyOf).join('\n');
  useEffect(() => {
    let isGone = false;
    const timer = setTimeout(async () => {
      const { drawFront } = await import('./front');
      for (const key of new Set(keys.split('\n').filter(Boolean))) {
        const name = `${step} ${key}`;
        if (!known.has(name)) known.set(name, drawFront(JSON.parse(key) as Look, step));
        const picture = await known.get(name)!;
        if (isGone) return;
        setFronts((old) => new Map(old).set(key, picture));
      }
    }, isFinal ? 0 : patience);
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, [keys, step, isFinal]);
  return fronts;
}

/** Trees behind the wall, which show the season. */
function Trees({ season, far, open, lit }: { season: Season; far: number; open: Lit; lit: Lit }) {
  const { leaves, blossoms, isBare } = natureOf(season);
  return Array.from({ length: Math.floor(far / 8.5) }, (_, i) => i - Math.floor(far / 17)).map((i) => {
    const colours = blossoms.length && i % 2 ? blossoms : leaves;
    return (
      <g key={i} transform={`translate(${i * 17 + 7.9} -2.2)`} stroke={lit('#7a5a3f')} strokeWidth={0.22} fill="none">
        <path d={isBare ? 'M0 0V-3.6M0 -1L-1.2 -2.5M0 -1.4L1.2 -2.9M0 -2.2L-0.8 -3.5M-0.6 -1.75L-1.4 -1.9M0.6 -2.1L1.4 -2.2' : 'M0 0V-1.5'} />
        {!isBare && <g fill={open(colours[Math.abs(i) % colours.length]!)} stroke="none"><circle cy={-2.1} r={1.5} /><circle cx={0.3} cy={-3.3} r={1} /></g>}
      </g>
    );
  });
}

/** The banner, the pennants and the cake in front of a vehicle that has got a badge. */
function Feast({ km, half, high, colour, lit }: { km: number; half: number; high: number; colour: string; lit: Lit }) {
  const isLargest = rankOf(km) === 5;
  const [paper, pennants] = [isLargest ? '#f5b92e' : '#fbf6e8', isLargest ? ['#f5b92e', '#ffffff', colour] : [colour, '#ffffff', '#e5484d', '#ffb81c']];
  const count = Math.round(half * 5);
  const floors = [1, 1, 2, 2, 3, 4][rankOf(km)]!;
  return (
    <g transform="translate(0 0.45)">
      {[-half, half].map((x) => <g key={x}><rect x={x - 0.04} y={-high - 0.75} width={0.08} height={high + 0.75} fill={lit('#e9edf0')} /><circle cx={x} cy={-high - 0.8} r={rankOf(km) > 1 ? 0.24 : 0.1} fill={lit(isLargest ? '#f5b92e' : '#e5484d')} /></g>)}
      <rect x={-half + 0.1} y={-high - 0.7} width={2 * half - 0.2} height={0.6} fill={lit(paper)} stroke={lit(isLargest ? '#ffffff' : colour)} strokeWidth={0.06} />
      <text y={-high - 0.24} textAnchor="middle" fontSize={0.46} fontWeight={700} textLength={half * 1.6} lengthAdjust="spacingAndGlyphs" fill={lit(isLargest ? '#5a2a0c' : '#26313d')}>{kmText(km)}</text>
      {Array.from({ length: count }, (_, i) => {
        const t = (i + 0.5) / count;
        const [x, y, w] = [(t * 2 - 1) * half, -high - 0.02 + 0.9 * t * (1 - t), half / count];
        return <path key={i} d={`M${x - w * 0.85} ${y}H${x + w * 0.85}L${x} ${y + 0.3}Z`} fill={lit(pennants[i % pennants.length]!)} />;
      })}
      <rect x={-0.8} y={-0.8} width={1.6} height={0.8} fill={lit('#ffffff')} />
      <rect x={-0.8} y={-0.42} width={1.6} height={0.07} fill={lit(colour)} />
      {Array.from({ length: floors }, (_, i) => <rect key={i} x={-0.13 - 0.1 * (floors - i)} y={-1 - i * 0.2} width={0.26 + 0.2 * (floors - i)} height={0.2} rx={0.03} fill={lit(isLargest ? (i % 2 ? '#f7c9d3' : '#ffffff') : i % 2 ? '#f7c9d3' : '#7a4a2e')} />)}
      <rect x={-0.02} y={-0.95 - floors * 0.2} width={0.04} height={0.15} fill={lit('#e5484d')} />
      <circle cy={-1 - floors * 0.2} r={0.05} fill="#ffd257" />
    </g>
  );
}

const Shadow = ({ width }: { width: number }) => <ellipse cy={0.05} rx={width} ry={0.35} fill="#0c1118" opacity={0.3} />;

const Kennel = ({ lit, open }: { lit: Lit; open: Lit }) => (
  <g transform={`translate(${dogX * near(foot)} 2.9) scale(1.1)`}>
    <rect x={-1} y={-1.35} width={2} height={1.35} fill={lit('#c08a52')} />
    <path d="M-0.62 0V-0.75A0.62 0.62 0 0 1 0.62 -0.75V0Z" fill={lit('#3a2718')} />
    <path d="M-1.25 -1.25L0 -2.25L1.25 -1.25V-1.05L0 -2L-1.25 -1.05Z" fill={open('#b8402f')} />
    <path d="M-1 -1.24L0 -2.02L1 -1.24Z" fill={lit('#c08a52')} />
  </g>
);

/** Asleep: from the side on his blanket, or with his head out of the kennel. */
function Dog({ bed, lit }: { bed: Bed; lit: Lit }) {
  const [coat, cream, brown, nose] = [lit('#d08a45'), lit('#fbf1de'), lit('#5a3420'), lit('#1d1a1a')];
  if (bed === 'kennel') {
    return (
      <g transform={`translate(${dogX * near(foot)} 3) scale(1.1)`}>
        <ellipse cy={-0.42} rx={0.36} ry={0.32} fill={coat} />
        {[-0.24, 0.24].map((at) => <ellipse key={at} cx={at} cy={-0.02} rx={0.15} ry={0.1} fill={cream} />)}
        {[-0.34, 0.34].map((at) => <ellipse key={at} cx={at} cy={-0.4} rx={0.11} ry={0.26} fill={brown} />)}
        <ellipse cy={-0.26} rx={0.2} ry={0.16} fill={cream} />
        <ellipse cy={-0.32} rx={0.08} ry={0.06} fill={nose} />
      </g>
    );
  }
  return (
    <g transform={`translate(${dogX * near(foot)} ${foot + 0.6}) scale(1.02)`}>
      <ellipse cy={0.02} rx={1.35} ry={0.26} fill={lit('#35608f')} />
      <path d="M-0.8 -0.2Q-1.15 -0.05 -1.2 -0.3" fill="none" stroke={cream} strokeWidth={0.15} strokeLinecap="round" />
      <path d="M-0.95 0Q-1 -0.62 -0.4 -0.62H0.2Q0.6 -0.6 0.6 0Z" fill={coat} />
      <ellipse cx={0.72} cy={-0.06} rx={0.36} ry={0.09} fill={cream} />
      <ellipse cx={0.62} cy={-0.38} rx={0.31} ry={0.27} fill={coat} />
      <ellipse cx={0.94} cy={-0.25} rx={0.2} ry={0.13} fill={cream} />
      <ellipse cx={1.12} cy={-0.3} rx={0.06} ry={0.05} fill={nose} />
      <ellipse cx={0.5} cy={-0.3} rx={0.12} ry={0.24} fill={brown} />
      <path d="M0.68 -0.42H0.82" stroke={nose} strokeWidth={0.05} strokeLinecap="round" />
      <path d="M0.27 -0.56L0.36 -0.12" stroke={lit('#d6322a')} strokeWidth={0.1} />
    </g>
  );
}

const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;

const mixHex = (a: string, b: string, t: number) => {
  const [from, to] = [parse(a), parse(b)];
  return `#${from.map((v, i) => Math.round((v + (to[i]! - v) * t) * 255).toString(16).padStart(2, '0')).join('')}`;
};

/** A surface that looks up, with the snow or the rain on it. */
export const snowy = (colour: string, snow: number, rain: number) => mixHex(mixHex(colour, '#1c242c', rain * 0.35), white, snow * 0.9);

/** The colour of a surface in this light, with a warm part from the lamps at night. */
export const shade = (hex: string, light: Light) => css(brightness(parse(hex), light));

function brightness(colour: Rgb, { sun, sunPower, above, softPower, lamps }: Light): Rgb {
  const warm = [0.24, 0.18, 0.11];
  return colour.map((c, i) => Math.min(1, c * (sun[i]! * sunPower * 0.18 + above[i]! * softPower * 0.36 + lamps * warm[i]!))) as Rgb;
}

const blend = (colour: string, other: string, t: number) => `color-mix(in srgb, ${other} ${Math.round(t * 100)}%, ${colour})`;
