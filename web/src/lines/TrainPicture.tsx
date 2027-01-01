import { cargoName } from '../freight';
import { paintOf } from './carrier';
import type { Paint } from './look';

const [engine, wagon, high] = [92, 44, 56];

/** What a wagon carries, and whether that is still on a truck. */
export interface Wagon { cargo: string; isComing: boolean }

/** The locomotive with its wagons, seen from the side. A click takes a load off. The list below says and does the same. */
export function TrainPicture({ paint, loads, wagons, onTakeOff }: { paint: Paint; /** Of each wagon with a load, from the locomotive on. */ loads: readonly Wagon[]; wagons: number; onTakeOff?: (wagon: number) => void }) {
  const long = engine + wagons * wagon;
  return (
    <svg className="train-picture" viewBox={`0 0 ${long} ${high}`} aria-hidden="true">
      <path d={`M0 51.500H${long}`} className="rails" />
      <g>
        <path d="M4 43V25l9-12h20l3 5h42l4 4v21z" fill={paint.main} stroke="#0d141b" strokeWidth="1.500" />
        <path d="M9.500 24.500 16 16h8v8.500zM27 16h5l2.500 4.500v4H27z" fill="#bcd6ec" />
        <path d="M41 23h34M41 28h34M41 33h34" stroke="#0d141b" strokeOpacity="0.35" strokeWidth="1.500" />
        <path d="M4 36h78v3H4z" fill={paint.second} />
        <path d="M2 43h84v3H2z" fill="#0d141b" />
        {[14, 25, 60, 71].map((x) => <circle key={x} cx={x} cy="46.500" r="4.500" className="wheel" />)}
      </g>
      {Array.from({ length: wagons }, (_, i) => {
        const { cargo, isComing } = loads[i] ?? {};
        const x = engine + i * wagon;
        return (
          <g key={i} transform={`translate(${x})`} className={cargo === undefined ? 'wagon is-free' : 'wagon'} onClick={cargo !== undefined && onTakeOff ? () => onTakeOff(i) : undefined}>
            {cargo !== undefined && <title>{`${cargoName(cargo)}, wagon ${i + 1}.${isComing ? ' It is still on a truck.' : ''}${onTakeOff ? ' Click to take it off.' : ''}`}</title>}
            <path d="M-4 43.500h4" className="hook" />
            {cargo === undefined ? <rect x="2.500" y="19.500" width="37" height="21" rx="1.500" className="place" />
              : isComing ? <rect x="2" y="18" width="38" height="23" rx="1.500" fill={paintOf(cargo)} fillOpacity="0.28" stroke={paintOf(cargo)} strokeWidth="2" strokeDasharray="5 3" />
              : <><rect x="2" y="18" width="38" height="23" rx="1.500" fill={paintOf(cargo)} stroke="#0d141b" strokeWidth="1.500" /><path d="M8 21v17M14 21v17M20 21v17M26 21v17M32 21v17" stroke="#0d141b" strokeOpacity="0.28" strokeWidth="1.500" /></>}
            <path d="M0 42h42v2.500H0z" className="floor" />
            <circle cx="9" cy="47" r="4" className="wheel" /><circle cx="33" cy="47" r="4" className="wheel" />
          </g>
        );
      })}
    </svg>
  );
}
