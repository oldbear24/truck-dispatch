import type { Free, Size, Spot } from './framing';
import { css, type Light, type Rgb } from './light';
import type { Places } from './places';
import { placeCount } from './plan';

// The yard as a flat drawing, for devices without 3D. One unit is a metre, and y = 0 is the foot of the wall.

interface Props { free: Free; size: Size; light: Light; places: Places }

const step = 5.2;
/** How far the lines between the places reach towards the viewer, and where the trucks stand on them. */
const front = 7.5;
const foot = 5.2;
const truck = { width: 3, height: 4.6 };
/** Everything is larger the nearer it is. */
const near = (y: number) => 1 + y / 28;
const placeX = (place: number, y: number) => (place - (placeCount - 1) / 2) * step * near(y);
const houses = Array.from({ length: 24 }, (_, i) => ({ i, x: (i - 12) * 8.5 + ((i * 3) % 4) * 0.4, width: 7.4 + ((i * 3) % 4) * 0.4, floors: 2 + (i % 2) }));
const fronts = ['#e8d3b0', '#d9a58b', '#c9d3c0', '#e6e0d4', '#c98f74', '#b9c8d6', '#ecd9a8'];
const roofs = ['#a5523c', '#8c4a3a', '#6b5a55', '#b0603f'];

/** Pixels per metre, and where the foot of the wall is on the screen. */
function placing({ left, top, right, bottom }: Free) {
  const scale = Math.max(9, Math.min((right - left) / 32, (bottom - top) / 25, 44));
  return { scale, x: (left + right) / 2, y: top + (bottom - top) * 0.6 };
}

export function stillOutline(free: Free, place: number): { outline: Spot[]; name: Spot } {
  const { scale, x, y } = placing(free);
  const [cx, floor] = [x + placeX(place, foot) * scale, y + foot * scale];
  const [w, h] = [(truck.width / 2) * scale, truck.height * scale];
  return { outline: [[cx - w, floor - h], [cx + w, floor - h], [cx + w, floor], [cx - w, floor]], name: [cx, floor - h] };
}

export function Still({ free, size, light, places }: Props) {
  const { scale, x, y } = placing(free);
  const lit = (colour: string) => shade(colour, light);
  const lamp = light.lamps;
  const [wide, low] = [size.width / scale + 40, size.height / scale + 40];
  return (
    <svg className="yard-still" width={size.width} height={size.height} aria-hidden="true">
      <g transform={`translate(${x} ${y}) scale(${scale})`}>
        {houses.map(({ i, x: hx, width, floors }) => {
          const h = floors * 2.6 + 1.6;
          return (
            <g key={i} transform={`translate(${hx} -0.5)`}>
              <path d={`M-0.3 ${-h}L1.4 ${-h - 2.6}H${width - 1.4}L${width + 0.3} ${-h}Z`} fill={lit(roofs[i % roofs.length]!)} />
              <rect y={-h} width={width} height={h} fill={lit(fronts[i % fronts.length]!)} />
              {Array.from({ length: floors * 3 }, (_, k) => (
                <rect key={k} x={0.9 + (k % 3) * (width - 1.2) / 3} y={-h + 0.8 + Math.floor(k / 3) * 2.6} width={1.1} height={1.45}
                  fill={(i * 5 + k * 3) % 5 < 2 ? blend(lit('#33475a'), '#ffb45a', lamp * 0.9) : lit('#33475a')} />
              ))}
            </g>
          );
        })}
        <rect x={-wide} width={wide * 2} height={low} fill={lit('#5d666f')} />
        <rect x={-wide} y={-2.1} width={wide * 2} height={2.1} fill={lit('#b0644a')} />
        <rect x={-wide} y={-0.45} width={wide * 2} height={0.45} fill={lit('#8b4a38')} />
        <rect x={-wide} y={-2.3} width={wide * 2} height={0.25} fill={lit('#cfc6b8')} />
        {Array.from({ length: placeCount + 1 }, (_, i) => {
          const [far, close] = [placeX(i - 0.5, 0.7), placeX(i - 0.5, front)];
          return <path key={i} d={`M${far - 0.08} 0.7H${far + 0.08}L${close + 0.12} ${front}H${close - 0.12}Z`} fill={lit('#f4f6f7')} />;
        })}
        {[-14.5, 12].map((at) => (
          <g key={at} transform={`translate(${at} 1)`}>
            <rect x={-0.1} y={-8} width={0.2} height={8} fill={lit('#77828b')} />
            <rect x={-0.1} y={-8} width={1.9} height={0.16} fill={lit('#77828b')} />
            <rect x={1} y={-7.9} width={1.1} height={0.2} fill={blend(lit('#fff6df'), '#ffe3ad', lamp)} />
            <circle cx={1.55} cy={-7.7} r={3} fill="url(#yard-glow)" opacity={lamp * 0.8} />
            <ellipse cx={1.55} cy={0.6} rx={7} ry={2} fill="url(#yard-glow)" opacity={lamp * 0.5} />
          </g>
        ))}
        {[...places].map(([id, place]) => <Truck key={id} x={placeX(place, foot)} lit={lit} />)}
      </g>
      <radialGradient id="yard-glow">
        <stop offset="0" stopColor="#ffc879" />
        <stop offset="1" stopColor="#ffc879" stopOpacity="0" />
      </radialGradient>
    </svg>
  );
}

/** A truck from the front. */
function Truck({ x, lit }: { x: number; lit: (colour: string) => string }) {
  const [paint, dark, glass] = [lit('#ffab1a'), lit('#2a3037'), lit('#1b2a39')];
  return (
    <g transform={`translate(${x} ${foot}) scale(1.15)`}>
      <ellipse cy={0.05} rx={1.9} ry={0.35} fill="#0c1118" opacity={0.3} />
      {[-1.15, 0.75].map((at) => <rect key={at} x={at} y={-0.8} width={0.4} height={0.8} rx={0.1} fill={dark} />)}
      <rect x={-1.28} y={-4} width={2.56} height={3.2} rx={0.1} fill={lit('#dfe4e8')} />
      <path d="M-1.23 -0.75L-1.2 -3.2L-1.02 -3.78H1.02L1.2 -3.2L1.23 -0.75Z" fill={paint} />
      <path d="M-1.1 -2L-1.02 -3.05H1.02L1.1 -2Z" fill={glass} />
      <rect x={-0.95} y={-1.8} width={1.9} height={0.55} rx={0.06} fill={dark} />
      <rect x={-1.25} y={-0.85} width={2.5} height={0.45} rx={0.1} fill={dark} />
      {[-1.08, 0.68].map((at) => <rect key={at} x={at} y={-1.1} width={0.4} height={0.24} rx={0.05} fill={lit('#f4f8fb')} />)}
      {[-1.55, 1.33].map((at) => <rect key={at} x={at} y={-3.1} width={0.22} height={0.62} rx={0.05} fill={dark} />)}
    </g>
  );
}

const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;

/** The colour of a surface in this light, with a warm part from the lamps at night. */
function shade(hex: string, { sun, sunPower, above, softPower, lamps }: Light): string {
  const warm = [0.24, 0.18, 0.11];
  return css(parse(hex).map((c, i) => Math.min(1, c * (sun[i]! * sunPower * 0.18 + above[i]! * softPower * 0.36 + lamps * warm[i]!))) as Rgb);
}

const blend = (colour: string, other: string, t: number) => `color-mix(in srgb, ${other} ${Math.round(t * 100)}%, ${colour})`;
