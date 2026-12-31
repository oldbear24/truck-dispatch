import { Failed } from '../Failed';
import { clock, duration, kilometres, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { type Carrier, chooseWay, type Emergency, type Line } from './api';
import { reloadLines } from './useLines';
import { choiceName, kindOf } from './words';

/** Something has happened on the way, and the player chooses what to do. */
export function Broken({ line, carrier, emergency, now }: { line: Line; carrier: Carrier; emergency: Emergency; now: number }) {
  const { run, isBusy, failure } = useDecision(`line-choice-${carrier.id}-${emergency.at}`);
  const choose = async (id: string, price: number) => {
    if (await run([id, price], (key) => chooseWay(carrier.id, id, price, key)) !== undefined) void reloadLines();
  };
  const safe = emergency.choices.find((c) => c.id === emergency.safe);
  return (
    <section className="broken" aria-label="A decision">
      <h3 role="alert"><Icon name="warning" />{kindOf[line.kind].name} {carrier.number} has broken down</h3>
      <p>It stands on its way, {kilometres(emergency.meters)} from {line.stops[0].name}. All loads are safe. What shall it do?</p>
      <div className="ways">
        {emergency.choices.map((c) => (
          <button key={c.id} type="button" aria-disabled={isBusy} onClick={() => { if (!isBusy) void choose(c.id, c.price); }}>
            <b>{choiceName[c.id] ?? c.id}</b>
            <span>It goes on in {duration(c.lasts)}</span>
            <strong>{c.price ? money(c.price) : 'Free'}</strong>
          </button>
        ))}
      </div>
      <Failed failure={failure} />
      {safe && <p className="hint">You have {duration(emergency.decideUntil - now)} to decide, until {clock(emergency.decideUntil)}. Without an answer, it waits for the repair{safe.price ? `, and that costs ${money(safe.price)}` : ''}.</p>}
    </section>
  );
}
