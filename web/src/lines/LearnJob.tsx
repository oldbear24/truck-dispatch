import { useState } from 'react';
import { type Driver, sentence } from '../api';
import { money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { leave } from '../navigation';
import { Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import type { Lines } from './api';
import { type Crew, learnRole } from './crewApi';
import { linesOfRole, roleName, withArticle } from './crewWords';
import './crew.css';
import { reloadCrew } from './useCrew';
import { lowName, nameOf } from './words';

/** On the page of a driver: the jobs on trains and boats that one can learn. The player and the first helper always stay with the trucks. */
export function LearnJob({ driver, lines, crew, balance, onDone }: { driver: Driver; lines: Lines; crew: Crew; balance: number | null; onDone: () => void }) {
  const jobs = crew.school.flatMap((s) => { const own = linesOfRole(lines.lines, s.role).filter((l) => l.carriers.length); return own[0] ? [{ ...s, kind: own[0].kind, carriers: own.flatMap((l) => l.carriers) }] : []; });
  const [asks, setAsks] = useState<{ role: string; on: number } | null>(null);
  const { run, isBusy, failure, clear } = useDecision('crew-school');
  if (!driver.canLeave || driver.isOwner || !jobs.length) return null;
  const job = jobs.find((j) => j.role === asks?.role);
  const carrier = job?.carriers.find((c) => c.id === asks?.on) ?? job?.carriers[0];
  const priceOf = (j: (typeof jobs)[number]) => (j.licensed?.includes(driver.id) ? 0 : j.price);
  const price = job ? priceOf(job) : 0;
  const send = async () => {
    if (!job || !carrier || await run([driver.id, job.role, carrier.id, price], (key) => learnRole(driver.id, job.role, carrier.id, price, key)) === undefined) return;
    setAsks(null);
    await reloadCrew();
    leave({ panel: 'people' });
    onDone();
  };
  return (
    <section>
      <h3>Learn another job</h3>
      <ul className="crew-jobs">
        {jobs.map((j) => (
          <li key={j.role}>
            <span><b>{roleName[j.role]}</b><small>{j.why ? sentence(j.why) : `${plural(j.trips, 'trip')} beside the others, for half of the wage`}</small></span>
            <button type="button" className="plain" aria-disabled={j.why !== null} onClick={() => { if (j.why === null) setAsks({ role: j.role, on: j.carriers[0]!.id }); }}>{priceOf(j) ? `Teach, ${money(priceOf(j))}` : 'Go back to this job, free'}</button>
          </li>
        ))}
      </ul>
      {job && carrier && (
        <Confirm title={`Make ${driver.name} ${withArticle(job.role)}?`} submit={price ? `Pay ${money(price)}` : 'Yes, go'} isBusy={isBusy} failure={failure} canSubmit={missing(price, balance) === 0 && balance !== null} onSubmit={send} onClose={() => { setAsks(null); clear(); }}>
          {job.carriers.length > 1 && <label className="learns-on">Learns on <select value={carrier.id} onChange={(e) => setAsks({ role: job.role, on: Number(e.target.value) })}>{job.carriers.map((c) => <option key={c.id} value={c.id}>{nameOf(job.kind, c)}</option>)}</select></label>}
          {price > 0
            ? <p>{driver.name} leaves the trucks and learns on {lowName(job.kind, carrier)}. After {plural(job.trips, 'trip')}, {driver.name} is {withArticle(job.role)}, and can go back to the trucks at any time. The truck needs somebody else then.</p>
            : <p>The lessons of {driver.name} are paid already, so this costs nothing. {driver.name} leaves the trucks for {lowName(job.kind, carrier)}, and can come back at any time.</p>}
          {price > 0 && <Bill what="The lessons cost" price={price} balance={balance} />}
        </Confirm>
      )}
    </section>
  );
}
