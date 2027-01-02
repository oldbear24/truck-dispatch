import { useContext } from 'react';
import { Cities } from '../cities';
import { countryOf } from '../country';
import type { Line } from './api';

/** Why a train cannot go anywhere else: its rails have another width than those of the others. */
export function Gauge({ line: { gaugeMm, stops } }: { line: Pick<Line, 'gaugeMm' | 'stops'> }) {
  const country = useContext(Cities).get(stops[0].city)?.country;
  if (!gaugeMm) return null;
  const where = country ? countryOf(country).name : 'this country';
  return <p className="hint">The rails in {where} are wider, so this train stays in {where}.</p>;
}
