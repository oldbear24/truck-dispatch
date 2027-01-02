import './boat.css';
import './ship.css';
import { paintOf } from './carrier';
import type { Paint } from './look';
import type { Wagon } from './TrainPicture';

/** The places for containers on deck: so many on top of each other. */
const rows = 6;
const [left, wide, deck, tall] = [156, 430, 96, 13];

/** The ship at sea, seen from the side, with the waves that it will meet. */
export function ShipPicture({ paint, loads, places, waves }: { paint: Paint; loads: readonly Wagon[]; places: number; /** In metres. */ waves: number }) {
  const columns = Math.ceil(places / rows);
  const x = wide / columns;
  const high = Math.min(16, 2 + waves * 3.2);
  const sea = 158;
  return (
    <svg className="boat-picture ship-picture" viewBox="0 0 680 194" aria-hidden="true">
      <path d={`M66 ${deck}V34h58v${deck - 34}z`} fill="#eef1f4" stroke="#0d141b" strokeWidth="1.500" />
      <path d="M60 34h70v10H60z" fill="#bcd6ec" stroke="#0d141b" />
      <path d="M74 54h42M74 66h42M74 78h42" stroke="#8fa3b5" strokeWidth="3" strokeDasharray="5 4" />
      <path d="M78 34V16h18v18" fill={paint.second} stroke="#0d141b" />
      {loads.slice(0, places).map((l, i) => {
        // The first ones stand in the middle, and the others beside them, so that the ship lies level.
        const [layer, place] = [Math.floor(i / columns), i % columns];
        const column = Math.floor(columns / 2) + (place % 2 ? (place + 1) / 2 : -place / 2);
        return <rect key={i} x={left + ((column + columns) % columns) * x + 0.6} y={deck - (layer + 1) * tall + 0.6} width={x - 1.2} height={tall - 1.2} rx="1" fill={paintOf(l.cargo)} fillOpacity={l.isComing ? 0.3 : 1} stroke={l.isComing ? paintOf(l.cargo) : '#0d141b'} strokeDasharray={l.isComing ? '3 2' : undefined} strokeWidth="0.800" />;
      })}
      <path d={`M28 ${deck}h566l10-14h42l-30 74c-5 13-14 20-26 20H60c-14 0-24-8-27-22z`} fill={paint.main} stroke="#0d141b" strokeWidth="1.500" />
      <path d={`M28 ${deck}h566l10-14h42l-4 10q-12 14-40 14H30z`} fill={paint.second} stroke="#0d141b" />
      <path d={`M0 ${sea}${`q17 -${high} 34 0t34 0`.repeat(10)}V194H0z`} className="river-front sea-front" />
      <path d={`M0 ${sea}${`q17 -${high} 34 0t34 0`.repeat(10)}`} className="waves" />
    </svg>
  );
}
