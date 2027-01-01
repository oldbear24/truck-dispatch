import { Icon } from '../Icon';
import type { Effects, EnergyQuote, Line } from './api';
import { effectTexts, energyAmount, energyName, energyText } from './careWords';

/** What a trip burns and what that costs. Who has a tank can choose how much is in it. */
export function EnergyPart({ line, energy, effects, fuel, onFuel }: { line: Line; energy: EnergyQuote | undefined; effects: Effects | undefined; /** Null for the least. */ fuel?: number | null; onFuel?: (fuel: number | null) => void }) {
  if (!energy) return null;
  const { unit, least, most, amount } = energy;
  const worn = effects ? effectTexts(effects, line.kind, unit === 'kg' && line.kind === 'train' ? 'rail_old' : undefined) : [];
  return (
    <section className="energy-part" aria-label={energyName(unit, line.kind)}>
      <h3><Icon name="fuel" />{energyName(unit, line.kind)}</h3>
      <p>{energyText(energy, line.kind)}</p>
      {onFuel && most > least && (
        <>
          <label>In the tank when it leaves <b>{energyAmount(amount, unit)}</b><input type="range" min={least} max={most} step={10} value={amount} aria-valuetext={energyAmount(amount, unit)} onChange={(e) => { const n = Number(e.target.value); onFuel(n <= least ? null : n); }} /></label>
          <div className="fuel-choices">
            <button type="button" className="plain" aria-pressed={fuel === null} onClick={() => onFuel(null)}>Least</button>
            <button type="button" className="plain" aria-pressed={amount === most} onClick={() => onFuel(most)}>Full tank</button>
          </div>
        </>
      )}
      {worn.length > 0 && <p className="is-bad">Worn parts: {worn.join(' ')}</p>}
    </section>
  );
}
