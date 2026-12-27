import type { Free, Outline, Size, Spot } from './framing';
import { css, type Light, type Rgb } from './light';
import { natureOf, type Season, type Weather } from './outside';
import type { Places } from './places';
import { type Bed, type Kind, parking } from './plan';
import type { Models, VehicleLook } from './vehicle';

// The yard as a flat drawing, for devices without 3D. One unit is a metre, and y = 0 is the foot of the wall.

interface Props { free: Free; size: Size; light: Light; places: Places; models: Models; bed: Bed; season?: Season | undefined; isChristmas?: boolean; weather?: Weather }

/** Width of the yard that has to be visible. */
const wide = 36;
/** How far the lines between the places reach towards the viewer, and where the vehicles stand on them. */
const front = 7.5;
const foot = 5.2;
/** The rows of places: the middle of the first one, and the width of each. */
const rows: Record<Kind, { x: number; step: number; count: number }> = { truck: { x: -11.6, step: 5.2, count: 4 }, van: { x: 9.7, step: 3.9, count: 2 } };
const shapes: Record<Kind, { width: number; height: number }> = { truck: { width: 3, height: 4.6 }, van: { width: 2.4, height: 2.9 } };
/** The dog and his kennel are between the two rows. */
const dogX = 6.85;
/** Everything is larger the nearer it is. */
const near = (y: number) => 1 + y / 28;
const lineX = (kind: Kind, i: number, y: number) => (rows[kind].x + i * rows[kind].step) * near(y);
const placeX = (place: number, y: number) => lineX(parking[place]!.kind, parking[place]!.kind === 'truck' ? place : place - rows.truck.count, y);
const houses = Array.from({ length: 24 }, (_, i) => ({ i, x: (i - 12) * 8.5 + ((i * 3) % 4) * 0.4, width: 7.4 + ((i * 3) % 4) * 0.4, floors: 2 + (i % 2) }));
const fronts = ['#e8d3b0', '#d9a58b', '#c9d3c0', '#e6e0d4', '#c98f74', '#b9c8d6', '#ecd9a8'];
const roofs = ['#a5523c', '#8c4a3a', '#6b5a55', '#b0603f'];

const dry: Weather = { snow: 0, snowfall: 0, rain: 0, fog: 0 };
const bulbs = ['#ff4d3d', '#ffc23d', '#4fc26b', '#4a9dff', '#ff8ad0'];
const white = '#e6edf6';
const { leaves } = natureOf('autumn');
/** Numbers from 0 to 1 that look random and are the same every time. */
const spread = (i: number, step: number) => (i * step) % 1;

/** Pixels per metre, and where the foot of the wall is on the screen. */
function placing({ left, top, right, bottom }: Free) {
  const scale = Math.max(9, Math.min((right - left) / wide, (bottom - top) / 25, 44));
  return { scale, x: (left + right) / 2, y: top + (bottom - top) * 0.6 };
}

const box = (x: number, floor: number, half: number, high: number): Outline => (
  { outline: [[x - half, floor - high], [x + half, floor - high], [x + half, floor], [x - half, floor]], name: [x, floor - high] }
);

export function stillOutline(free: Free, place: number): Outline {
  const { scale, x, y } = placing(free);
  const { width, height } = shapes[parking[place]!.kind];
  return box(x + placeX(place, foot) * scale, y + foot * scale, (width / 2) * scale, height * scale);
}

export function stillDog(free: Free, bed: Bed): Outline {
  const { scale, x, y } = placing(free);
  const floor = bed === 'kennel' ? 3.1 : foot + 0.6;
  const half = Math.max(18, 1.2 * scale);
  return box(x + dogX * near(foot) * scale, y + floor * scale + 4, half, 2 * half);
}

/** Below the row of the vehicles that it counts. */
export function stillSign(free: Free, kind: Kind): Spot {
  const { scale, x, y } = placing(free);
  return [x + lineX(kind, (rows[kind].count - 1) / 2, front) * scale, y + (front + 1.2) * scale];
}

export function Still({ free, size, light, places, models, bed, season, isChristmas = false, weather = dry }: Props) {
  const { scale, x, y } = placing(free);
  const { snow, snowfall, rain, fog } = weather;
  const lit = (colour: string) => shade(colour, light);
  /** A surface that looks up, with the snow or the rain on it. */
  const open = (colour: string) => shade(mixHex(mixHex(colour, '#1c242c', rain * 0.35), white, snow * 0.9), light);
  const lamp = light.lamps;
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
        <rect x={-far} y={-2.1} width={far * 2} height={2.1} fill={lit('#b0644a')} />
        <rect x={-far} y={-0.45} width={far * 2} height={0.45} fill={lit('#8b4a38')} />
        <rect x={-far} y={-2.3} width={far * 2} height={0.25} fill={open('#cfc6b8')} />
        {season && <Trees season={season} far={far} open={open} lit={lit} />}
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
        {[-17, 10].map((at) => (
          <g key={at} transform={`translate(${at} 1)`}>
            <rect x={-0.1} y={-8} width={0.2} height={8} fill={lit('#77828b')} />
            <rect x={-0.1} y={-8} width={1.9} height={0.16} fill={lit('#77828b')} />
            <rect x={1} y={-7.9} width={1.1} height={0.2} fill={blend(lit('#fff6df'), '#ffe3ad', lamp)} />
            <circle cx={1.55} cy={-7.7} r={3} fill="url(#yard-glow)" opacity={lamp * 0.8} />
            <ellipse cx={1.55} cy={0.6} rx={7} ry={2} fill="url(#yard-glow)" opacity={lamp * 0.5} />
          </g>
        ))}
        <Kennel lit={lit} open={open} />
        {[...places].map(([id, place]) => {
          const { kind, look } = models.get(id)!;
          const Vehicle = kind === 'van' ? Van : Truck;
          return <Vehicle key={id} x={placeX(place, foot)} look={look} lit={lit} snow={snow} />;
        })}
        <Dog bed={bed} lit={lit} />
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
      <radialGradient id="yard-glow">
        <stop offset="0" stopColor="#ffc879" />
        <stop offset="1" stopColor="#ffc879" stopOpacity="0" />
      </radialGradient>
    </svg>
  );
}

type Lit = (colour: string) => string;
interface DrawnVehicle { x: number; look: VehicleLook; lit: Lit; snow: number }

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

const Shadow = ({ width }: { width: number }) => <ellipse cy={0.05} rx={width} ry={0.35} fill="#0c1118" opacity={0.3} />;

/** A truck from the front. Behind an old one with its small cab, more of the trailer shows. */
function Truck({ x, look, lit, snow }: DrawnVehicle) {
  const [paint, trim, dark, glass, lamp] = [lit(look.paint), lit(look.trim), lit('#2a3037'), lit('#1b2a39'), lit('#f4f8fb')];
  const isSmall = look.cab === 'small';
  const isRound = look.headlights === 'round';
  return (
    <g transform={`translate(${x} ${foot}) scale(1.15)`}>
      <Shadow width={1.9} />
      {[-1.15, 0.75].map((at) => <rect key={at} x={at} y={-0.8} width={0.4} height={0.8} rx={0.1} fill={dark} />)}
      <rect x={-1.28} y={-4} width={2.56} height={3.2} rx={0.1} fill={lit('#dfe4e8')} />
      {isSmall && <rect x={-1.16} y={-3.88} width={2.32} height={2} fill={blend(paint, '#0c1118', 0.2)} />}
      <g transform={isSmall ? 'translate(0 -0.75) scale(1 0.82) translate(0 0.75)' : undefined}>
        <path d="M-1.23 -0.75L-1.2 -3.2L-1.02 -3.78H1.02L1.2 -3.2L1.23 -0.75Z" fill={paint} />
        {isSmall && <path d="M-1.17 -3.3L-1.02 -3.78H1.02L1.17 -3.3Z" fill={trim} />}
        <path d="M-1.1 -2L-1.02 -3.05H1.02L1.1 -2Z" fill={glass} />
      </g>
      {isSmall && <rect x={-1.22} y={-1.76} width={2.44} height={0.16} fill={trim} />}
      <rect x={-0.65} y={-1.56} width={1.3} height={0.6} rx={0.06} fill={isRound ? trim : dark} />
      {isRound ? [-1.4, -1.25, -1.1].map((at) => <rect key={at} x={-0.55} y={at - 0.04} width={1.1} height={0.08} fill={dark} />)
        : <rect x={-0.95} y={-1.8} width={1.9} height={0.55} rx={0.06} fill={dark} />}
      <rect x={-1.25} y={-0.85} width={2.5} height={0.45} rx={0.1} fill={dark} />
      {[-0.92, 0.92].map((at) => (isRound
        ? <circle key={at} cx={at} cy={-1.25} r={0.2} fill={lamp} stroke={trim} strokeWidth={0.07} />
        : <rect key={at} x={at - 0.2} y={-1.1} width={0.4} height={0.24} rx={0.05} fill={lamp} />))}
      {look.wear > 0.4 && <path d="M0.7 -0.85L0.76 -0.98L0.95 -0.93L1.22 -1.02V-0.85ZM-1.23 -0.85V-0.96L-1.05 -0.9Z" fill={lit('#7a4526')} />}
      {snow > 0 && <path d={`M-1.3 -3.95Q-1.3 ${-4.05 - 0.2 * snow} -1 ${-4.05 - 0.2 * snow}H1Q1.3 ${-4.05 - 0.2 * snow} 1.3 -3.95Z`} fill={lit(white)} />}
      {[-1.55, 1.33].map((at) => <rect key={at} x={at} y={isSmall ? -2.8 : -3.1} width={0.22} height={0.62} rx={0.05} fill={dark} />)}
    </g>
  );
}

/** A van from the front, with its friendly face. */
function Van({ x, look, lit, snow }: DrawnVehicle) {
  const [paint, trim, dark, chrome] = [lit(look.paint), lit(look.trim), lit('#2a3037'), lit('#dfe5ea')];
  return (
    <g transform={`translate(${x} ${foot}) scale(1.15)`}>
      <Shadow width={1.35} />
      {[-0.86, 0.58].map((at) => <rect key={at} x={at} y={-0.55} width={0.28} height={0.55} rx={0.08} fill={dark} />)}
      <rect x={-0.42} y={-2.36} width={0.6} height={0.24} rx={0.05} fill={lit('#8a4b34')} />
      <rect x={-0.62} y={-2.14} width={1.24} height={0.07} fill={lit('#a3703f')} />
      <path d="M-0.94 -1.2L-0.82 -1.86Q-0.76 -2.08 -0.5 -2.08H0.5Q0.76 -2.08 0.82 -1.86L0.94 -1.2Z" fill={trim} />
      <path d="M-0.76 -1.26L-0.66 -1.82H0.66L0.76 -1.26Z" fill={lit('#1b2a39')} />
      <rect x={-0.03} y={-1.82} width={0.06} height={0.56} fill={trim} />
      <path d="M-0.94 -1.2H0.94L0.97 -0.7Q0.97 -0.4 0.8 -0.4H-0.8Q-0.97 -0.4 -0.97 -0.7Z" fill={paint} />
      <rect x={-0.95} y={-1.24} width={1.9} height={0.07} fill={chrome} />
      {[-0.62, 0.62].map((at) => <circle key={at} cx={at} cy={-0.86} r={0.19} fill={lit('#fffbe9')} stroke={chrome} strokeWidth={0.07} />)}
      <path d="M-0.28 -0.76Q0 -0.6 0.28 -0.76" fill="none" stroke={dark} strokeWidth={0.06} strokeLinecap="round" />
      <rect x={-0.98} y={-0.48} width={1.96} height={0.14} rx={0.05} fill={chrome} transform="rotate(2)" />
      {snow > 0 && <path d={`M-0.72 -2.02Q-0.7 ${-2.12 - 0.16 * snow} 0 ${-2.14 - 0.16 * snow}Q0.7 ${-2.12 - 0.16 * snow} 0.72 -2.02Z`} fill={lit(white)} />}
      {[-1.12, 0.98].map((at) => <circle key={at} cx={at + 0.07} cy={-1.46} r={0.1} fill={dark} />)}
    </g>
  );
}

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

/** The colour of a surface in this light, with a warm part from the lamps at night. */
function shade(hex: string, { sun, sunPower, above, softPower, lamps }: Light): string {
  const warm = [0.24, 0.18, 0.11];
  return css(parse(hex).map((c, i) => Math.min(1, c * (sun[i]! * sunPower * 0.18 + above[i]! * softPower * 0.36 + lamps * warm[i]!))) as Rgb);
}

const blend = (colour: string, other: string, t: number) => `color-mix(in srgb, ${other} ${Math.round(t * 100)}%, ${colour})`;
