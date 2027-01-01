import './boat.css';
import { paintOf } from './carrier';
import type { Paint } from './look';
import type { Wagon } from './TrainPicture';

/** Pixels for a centimetre of water, where the river bed lies, and how high the hull is. */
const [cm, bed, high] = [0.26, 178, 90];
/** The hold, which one can look into. */
const [left, wide, tall, rows] = [92, 452, 66, 4];

/**
 * The boat in the river, seen from the side. Each load lets it lie deeper, and below it is only as much water as there is on that day.
 * @param needsCm How deep it lies. @param levelCm The water.
 */
export function BoatPicture({ paint, loads, places, needsCm, levelCm }: { paint: Paint; loads: readonly Wagon[]; places: number; needsCm: number; levelCm: number }) {
  const water = bed - levelCm * cm;
  const keel = water + needsCm * cm;
  const rim = keel - high;
  const columns = Math.ceil(places / rows);
  const [x, y] = [(wide - 6) / columns, (tall - 6) / rows];
  const isStuck = needsCm > levelCm;
  const below = Math.min(keel, bed);
  return (
    <svg className={isStuck ? 'boat-picture is-stuck' : 'boat-picture'} viewBox="0 0 680 194" aria-hidden="true">
      <rect width="680" height={bed - water} y={water} className="river" />
      <path d={`M30 ${rim}V${rim - 26}h44v26z`} fill="#e9eef3" stroke="#0d141b" strokeWidth="1.500" />
      <path d={`M36 ${rim - 20}h32v10H36zM44 ${rim - 26}v-10h7v10`} fill="#bcd6ec" stroke="#0d141b" />
      <path d={`M16 ${rim}h592l34-10-26 76c-6 16-14 24-28 24H54c-16 0-26-8-30-24z`} fill={paint.main} stroke="#0d141b" strokeWidth="1.500" />
      <path d={`M16 ${rim}h592l34-10-3 9q-10 9-31 9H18z`} fill={paint.second} stroke="#0d141b" />
      <rect width="680" height={bed - water} y={water} className="river-front" />
      <rect x={left} y={rim + 10} width={wide} height={tall} rx="4" fill="#17212c" stroke="#0d141b" strokeWidth="1.500" />
      {loads.slice(0, places).map((l, i) => {
        const [column, row] = [Math.floor(i / rows), i % rows];
        return <rect key={i} x={left + 3 + column * x + 0.75} y={rim + 10 + tall - 3 - (row + 1) * y + 0.75} width={x - 1.5} height={y - 1.5} rx="1.500" fill={paintOf(l.cargo)} fillOpacity={l.isComing ? 0.3 : 1} stroke={l.isComing ? paintOf(l.cargo) : '#0d141b'} strokeDasharray={l.isComing ? '3 2' : undefined} />;
      })}
      <path d={`M0 ${water}${'q10 -4 20 0t20 0'.repeat(17)}`} className="waves" />
      <path d={`M0 ${bed}q40 -3 90 0t120 -1 130 1 120 -2 110 2 110 -1V194H0z`} className="bed" />
      <g className="under">
        <path d={`M654 ${below}V${bed}M646 ${below}h16M646 ${bed}h16`} />
        <text x="672" y={Math.min(below - 8, 166)} textAnchor="end">{isStuck ? `${needsCm - levelCm} cm too deep` : `${levelCm - needsCm} cm of water below`}</text>
      </g>
    </svg>
  );
}
