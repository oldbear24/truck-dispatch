import type { VehicleType } from './api';
import { typeName } from './vehicles';

// A truck is long, with a cab apart from its load. A van is short, in one piece, with a sloping front.
export const signShapes: Record<VehicleType, { width: number; text: number; body: string; window: string; wheels: number[] }> = {
  truck: { width: 44, text: 15, body: 'M4 3h22a2 2 0 0 1 2 2v2h5.5a2 2 0 0 1 1.7.9l4.3 6.6a2 2 0 0 1 .5 1.2V21a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', window: 'M31 10h2.7l3 4.6H31z', wheels: [9, 34] },
  van: { width: 34, text: 11.5, body: 'M6 5h13.5a3 3 0 0 1 2.2 1l5.6 6.4 2.9 1.1a2.8 2.8 0 0 1 1.8 2.6V21a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a4 4 0 0 1 4-4z', window: 'M20.5 8.2l4.2 4.8h-4.2z', wheels: [9, 25] },
};

/** A truck or a van seen from the side, with its number. The shapes differ, so that nobody has to know a colour. */
export function TruckSign({ number, type, isForeign = false }: { /** Null for a sign that stands for several. */ number: number | null; type: VehicleType; isForeign?: boolean }) {
  const { width, text, body, window, wheels } = signShapes[type];
  return (
    <svg className={`truck-sign is-${type}${isForeign ? ' is-foreign' : ''}`} viewBox={`0 0 ${width} 28`} aria-hidden="true">
      <path className="edge" d={body} />
      {wheels.map((x) => <circle key={x} className="edge" cx={x} cy="23" r="3" />)}
      <path className="body" d={body} />
      <path className="window" d={window} />
      {wheels.map((x) => <circle key={x} className="wheel" cx={x} cy="23" r="3" />)}
      <text x={text} y="18.5" textAnchor="middle">{number}</text>
    </svg>
  );
}

/** The name of a vehicle. The sign beside it shows the type, so only screen readers need the word. */
export function VehicleName({ vehicle: { type, name } }: { vehicle: { type: VehicleType; name: string } }) {
  return <><span className="sr-only">{typeName[type]} </span>{name}</>;
}
