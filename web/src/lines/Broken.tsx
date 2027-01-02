import { Failed } from '../Failed';
import { clock, duration, kilometres, money } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Icon } from '../Icon';
import { type Carrier, chooseWay, type Emergency, type Line } from './api';
import { partOf } from './careWords';
import { reloadLines } from './useLines';
import { choiceText, emergencyTitle, isFire } from './words';

/** Something has happened on the way, and the player chooses what to do. */
export function Broken({ line, carrier, emergency, now }: { line: Line; carrier: Carrier; emergency: Emergency; now: number }) {
  const { run, isBusy, failure } = useDecision(`line-choice-${carrier.id}-${emergency.at}`);
  const choose = async (id: string, price: number) => {
    if (await run([id, price], (key) => chooseWay(carrier.id, id, price, key)) !== undefined) void reloadLines();
  };
  const safe = emergency.choices.find((c) => c.id === emergency.safe);
  return (
    <section className="broken" aria-label="A decision">
      <h3 role="alert"><Icon name="warning" />{emergencyTitle(line.kind, carrier, emergency)}</h3>
      <p>{isFire(emergency) ? 'Nobody is hurt, and it still flies with the other engine.' : emergency.kind === 'illPerson' ? 'It is nothing that a doctor cannot help with, but there is none on board.' : emergency.kind === 'looseLoad' ? 'Nobody is hurt. Nothing has gone over board yet.' : `It stands on its way, ${kilometres(emergency.meters)} from ${line.stops[0].name}.`}{emergency.part && ` ${partOf(line.kind, emergency.part, carrier.model).name}: that is what has failed.`} All loads are safe. What shall it do?</p>
      <div className="help-ways">
        {emergency.choices.map((c) => (
          <button key={c.id} type="button" aria-disabled={isBusy} onClick={() => { if (!isBusy) void choose(c.id, c.price); }}>
            <b>{choiceText(c, line)}</b>
            <span>{!isFire(emergency) ? `It goes on in ${duration(c.lasts)}` : c.arrivesAt ? `It is there at ${clock(c.arrivesAt)}` : c.id === 'goOn' ? 'It flies slower' : 'It is repaired there'}</span>
            <strong>{c.price ? money(c.price) : 'Free'}</strong>
          </button>
        ))}
      </div>
      <Failed failure={failure} />
      {safe && <p className="hint">You have {duration(emergency.decideUntil - now)} to decide, until {clock(emergency.decideUntil)}. Without an answer, {safe.id === 'wait' ? `it waits for the repair${safe.price ? `, and that costs ${money(safe.price)}` : ''}` : `it does this: ${choiceText(safe, line)}${safe.price ? `, ${money(safe.price)}` : ''}`}.</p>}
    </section>
  );
}
