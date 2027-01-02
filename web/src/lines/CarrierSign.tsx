import type { Line } from './api';

// Side views in the style of the signs of trucks and vans: a locomotive with its long body, a plane with its fin, and a boat with its bridge behind. A ship is higher, and carries its containers on deck.
const shapes: Record<Line['kind'], { text: [x: number, y: number]; small?: boolean; body: string; window: string; wheels: number[] }> = {
  train: { text: [17, 17.5], body: 'M4 4h29a6 6 0 0 1 5.2 3l3.3 6a4 4 0 0 1 .5 2v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', window: 'M31.5 8h2.2a3 3 0 0 1 2.5 1.5l2.4 4.3h-7.1z', wheels: [9, 16, 28, 35] },
  plane: { text: [21, 19.5], small: true, body: 'M2.6 2h4.2a2 2 0 0 1 1.7 1l3.6 6.5H31c6 0 11 3.4 11 6.6 0 2.6-3.6 4.9-8 4.9H11.5a7 7 0 0 1-6.3-4L1.4 4a1.4 1.4 0 0 1 1.2-2z', window: 'M33.2 12.2c2.6.2 4.6 1.2 5.8 2.8h-5.8z', wheels: [15, 33] },
  boat: { text: [27, 21], small: true, body: 'M3 11.5h5.5V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6.5h22.3a1.4 1.4 0 0 1 1.2 2.1l-4.6 7.9a5 5 0 0 1-4.3 2.5H9.4a5 5 0 0 1-4.7-3.3L1.7 13.3A1.4 1.4 0 0 1 3 11.5z', window: 'M10.8 5.6h5.4v3.2h-5.4z', wheels: [] },
  ship: { text: [24, 21.5], small: true, body: 'M3 12.5h2V3.600a1.400 1.400 0 0 1 1.400-1.400h5.600a1.400 1.400 0 0 1 1.400 1.400v8.900h2V6.500h20.600v6h5.200a1.400 1.400 0 0 1 1.200 2.100l-4.300 8a4.500 4.500 0 0 1-4 2.400H8.800a4.500 4.500 0 0 1-4.300-3L1.700 14.300A1.400 1.400 0 0 1 3 12.500z', window: 'M7 4.800h4.400v2.600H7z', wheels: [] },
};

/** A train, a plane or a boat with its number, in lists together with trucks. */
export function CarrierSign({ kind, number }: { kind: Line['kind']; number: number }) {
  const { text: [x, y], small, body, window, wheels } = shapes[kind];
  return (
    <svg className={`truck-sign is-${kind}`} viewBox="0 0 44 28" aria-hidden="true">
      <path className="edge" d={body} />
      {wheels.map((cx) => <circle key={cx} className="edge" cx={cx} cy="23" r="3" />)}
      <path className="body" d={body} />
      <path className="window" d={window} />
      {wheels.map((cx) => <circle key={cx} className="wheel" cx={cx} cy="23" r="3" />)}
      <text x={x} y={y} textAnchor="middle" style={small ? { fontSize: 12 } : undefined}>{number}</text>
    </svg>
  );
}
