import { paintOf } from './carrier';
import './flight.css';
import type { Paint } from './look';
import type { Wagon } from './TrainPicture';

/** The plane from the side: its hold with the loads, and the tank in the wing, as full as it is. */
export function PlanePicture({ paint, loads, places, tank, isFlying = false }: { paint: Paint; loads: readonly Wagon[]; places: number; /** 0 to 1 */ tank: number; isFlying?: boolean }) {
  const wide = 150 / places;
  return (
    <svg className="plane-picture" viewBox="0 8 320 100" aria-hidden="true">
      <path d="M44 52 20 14h18l34 30z" fill={paint.second} stroke="#0d141b" strokeWidth="1.500" />
      <path d="M30 56c0-8 12-13 30-14l170-2c34 0 62 8 72 24 2 4 0 8-5 9-20 6-50 7-80 7H92c-34 0-62-12-62-24z" fill={paint.main} stroke="#0d141b" strokeWidth="1.500" />
      <path d="M262 44c14 3 27 9 34 17l-26 1c-5 0-8-3-8-7z" fill="#bcd6ec" stroke="#0d141b" strokeWidth="1.500" />
      <path d="M34 62h264c2 3 1 9-2 10-20 7-50 8-79 8H92c-30 0-52-9-58-18z" fill={paint.second} />
      <rect x="92" y="46" width="154" height="25" rx="3" fill="#17212c" stroke="#0d141b" strokeWidth="1.500" />
      {Array.from({ length: places }, (_, i) => {
        const load = loads[i];
        const x = 94 + i * wide;
        return load === undefined ? <rect key={i} x={x + 1} y="49" width={wide - 2} height="19" rx="1.500" fill="none" stroke="#5d7186" strokeDasharray="2.500 2.500" />
          : <rect key={i} x={x + 1} y="49" width={wide - 2} height="19" rx="1.500" fill={paintOf(load.cargo)} fillOpacity={load.isComing ? 0.3 : 1} stroke={load.isComing ? paintOf(load.cargo) : '#0d141b'} strokeDasharray={load.isComing ? '3 2' : undefined} />;
      })}
      {/* The wing with the tank, and its engine */}
      <path d="M128 76h86l-20 16h-88z" fill="#17212c" stroke="#0d141b" strokeWidth="1.500" />
      <clipPath id="plane-tank"><path d="M130 77.500h80l-17 13h-83z" /></clipPath>
      <rect x="110" y="77" width={102 * Math.max(0, Math.min(1, tank))} height="14" fill="#ffb81c" clipPath="url(#plane-tank)" />
      <rect x="196" y="74" width="34" height="13" rx="6" fill={paint.second} stroke="#0d141b" strokeWidth="1.500" />
      <ellipse cx="233" cy="80.500" rx="2.500" ry="15" fill="#9fb1c3" opacity="0.75" />
      {!isFlying && [108, 262].map((x) => <g key={x}><path d={`M${x} 80v14`} stroke="#5d7186" strokeWidth="3" /><circle cx={x} cy="97" r="5.500" fill="#0d141b" stroke="#5d7186" strokeWidth="2" /></g>)}
      {!isFlying && <path d="M6 103h308" stroke="#5d7186" strokeWidth="1.500" />}
    </svg>
  );
}
