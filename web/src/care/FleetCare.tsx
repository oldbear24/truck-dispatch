import { useEffect, useState } from 'react';
import { type CareRule, type CareWay, type FleetCare as Fleet, getCare, getFleetCare, setCareForAll, setCareRule, type Truck } from '../api';
import { Failed } from '../Failed';
import { careParts } from '../garage/catalogue/maintenance';
import { money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import type { Lines } from '../lines/api';
import { CarrierSign } from '../lines/CarrierSign';
import { partOf } from '../lines/careWords';
import { nameOf } from '../lines/words';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { amount, Bill, missing } from '../shop/Bill';
import { Confirm } from '../shop/Confirm';
import { TruckSign, VehicleName } from '../TruckSign';
import './care.css';
import { StateMark } from './Wear';
import { leftText, perKmText, ruleCost, stateName, stateOf, wayName } from './words';

const why = { price: 'It costs more than your rule may pay.', place: 'It has not been in a city with your workshop.' } as const;

/** One rule for all vehicles, and below it only those that need the player. */
export function FleetCare({ fleet, lines = null, balance }: { fleet: readonly Truck[]; lines?: Lines | null; balance: number | null }) {
  const { data: loaded, error, reload } = useLoaded(async () => {
    const care = await getFleetCare();
    // What a rule costs is not the same for all models, so one vehicle is the example.
    const id = (care.vehicles.find((v) => v.way === 'rules') ?? care.vehicles[0])?.id;
    const cents = id === undefined ? undefined : (await getCare(id).catch(() => null))?.ways.rules;
    return { care, example: id === undefined || cents === undefined ? null : { id, cents } };
  }, fleet.map((t) => `${t.trip?.id} ${JSON.stringify(t.own?.care)}`).join());
  const data = loaded?.care ?? null;
  const example = loaded?.example;
  const waiting = data?.vehicles.filter((v) => v.due.length > 0) ?? [];
  // Trains, planes and boats have rules of their own, each on its page, but they need the player at the same place.
  const carriers = lines?.lines.flatMap((line) => line.carriers.filter((c) => c.parts).map((c) => ({ line, c }))) ?? [];
  const worn = carriers.filter(({ c }) => c.due?.length);
  const needs = waiting.length + worn.length;
  const calm = (data?.vehicles.length ?? 0) + carriers.length - needs;
  return (
    <div className="scroll fleet-care">
      <h2>Care for all vehicles</h2>
      {error && <Trouble what="The care" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Somebody walks around all vehicles…</p>}
      {data && (
        <>
          <section>
            <h3>{needs ? `${plural(needs, 'vehicle needs', 'vehicles need')} you` : 'No vehicle needs you now'}</h3>
            <ul className="care-needs">
              {waiting.map((v) => {
                const truck = fleet.find((t) => t.id === v.id);
                return truck && (
                  <li key={v.id}>
                    <TruckSign number={truck.number} type={truck.type} /><b><VehicleName vehicle={truck} /></b>
                    <Link to={{ panel: 'trucks', truck: v.id, isCare: true }} className="plain">Look after it</Link>
                    <p>{v.due.slice(0, 3).map((p) => <span key={p.part}><StateMark state={stateOf(p.percent)} />{careParts[p.part]}, {leftText(p.percent, p.kmLeft).toLowerCase()}</span>)}{v.due.length > 3 && <span>and {v.due.length - 3} more</span>}</p>
                    {v.why && <p className="hint">{why[v.why]}</p>}
                  </li>
                );
              })}
              {worn.map(({ line, c }) => (
                <li key={`carrier-${c.id}`}>
                  <CarrierSign kind={line.kind} number={c.number} /><b>{nameOf(line.kind, c)}</b>
                  <Link to={{ panel: 'trucks', line: line.id, carrier: c.id, isCare: true }} className="plain">Look after it</Link>
                  <p>{c.due!.slice(0, 3).map((p) => <span key={p}><StateMark state={p === 'check' ? 'soon' : stateOf(c.parts?.[p] ?? 100)} />{p === 'check' ? 'The check is late' : `${partOf(line.kind, p, c.model).name}, ${stateName[stateOf(c.parts?.[p] ?? 100)].toLowerCase()}`}</span>)}</p>
                </li>
              ))}
            </ul>
            {calm > 0 && <p className="hint">{plural(calm, 'vehicle is', 'vehicles are')} fine without you.</p>}
          </section>
          <Rule key={JSON.stringify(data.rule)} rule={data.rule} example={example ? { name: fleet.find((t) => t.id === example.id)?.name ?? '', cents: example.cents } : null} count={data.vehicles.filter((v) => v.way === 'rules').length} onDone={reload} />
          <section>
            <h3>Who looks after them</h3>
            <ForAll data={data} balance={balance} onDone={reload} />
            <ul className="fleet-ways">
              {data.vehicles.map((v) => { const truck = fleet.find((t) => t.id === v.id); return truck && <li key={v.id}><TruckSign number={truck.number} type={truck.type} /><Link to={{ panel: 'trucks', truck: v.id, isCare: true }}><VehicleName vehicle={truck} /></Link><span>{wayName[v.way]}</span></li>; })}
            </ul>
            {carriers.length > 0 && <ul className="fleet-ways" aria-label="Trains, planes and boats">{carriers.map(({ line, c }) => <li key={c.id}><CarrierSign kind={line.kind} number={c.number} /><Link to={{ panel: 'trucks', line: line.id, carrier: c.id, isCare: true }}>{nameOf(line.kind, c)}</Link></li>)}</ul>}
          </section>
        </>
      )}
    </div>
  );
}

/** One way for the whole fleet, for somebody who does not want to go through all vehicles. */
function ForAll({ data, balance, onDone }: { data: Fleet; balance: number | null; onDone: () => void }) {
  const [asks, setAsks] = useState<CareWay | null>(null);
  const { run, isBusy, failure, clear } = useDecision('care-all');
  const price = asks === 'all' ? data.toAll : 0;
  const others = (way: CareWay) => data.vehicles.filter((v) => v.way !== way).length;
  const send = async () => {
    if (await run([asks, price], (key) => setCareForAll(asks!, price, key)) === undefined) return;
    setAsks(null);
    onDone();
  };
  if (data.vehicles.length < 2) return null;
  return (
    <>
      <div className="buttons">
        {others('rules') > 0 && <button type="button" className="plain" onClick={() => setAsks('rules')}>My rule for all</button>}
        {others('all') > 0 && <button type="button" className="plain" onClick={() => setAsks('all')}>Everything is done for all</button>}
      </div>
      {asks && (
        <Confirm title={asks === 'rules' ? 'Use your rule for all vehicles?' : 'Let everything be done for all vehicles?'} submit={price ? `Do it for ${amount(price)}` : 'Yes, for all'} isBusy={isBusy} failure={failure} canSubmit={missing(price, balance) === 0} onSubmit={send} onClose={() => { setAsks(null); clear(); }}>
          <p>{plural(others(asks), 'vehicle changes', 'vehicles change')} from the next departure on. {asks === 'rules' ? 'Those for which everything was done begin with all parts at 80%.' : `${price ? 'A normal workshop first brings their parts to 80%. Then you' : 'You'} pay by the km again, and never have to think about it.`}</p>
          {asks === 'all' && <Bill what="It costs once" price={price} balance={balance} />}
        </Confirm>
      )}
    </>
  );
}

/** What the player can choose, always with what he has now. */
const choicesFor = (usual: number[], now: number) => [...new Set([...usual, now])].sort((a, b) => a - b);

/** The rule as one sentence with three gaps. */
export function Rule({ rule, example, count, onDone }: { rule: CareRule; /** What it costs one of the vehicles for 100 km. */ example: { name: string; cents: number } | null; count: number; onDone: () => void }) {
  const [wish, setWish] = useState(rule);
  const { run, isBusy, failure } = useDecision('care-rule');
  useEffect(() => setWish(rule), [rule]);
  const isChanged = JSON.stringify(wish) !== JSON.stringify(rule);
  const save = async () => { if (await run(wish, () => setCareRule(wish)) !== undefined) onDone(); };
  return (
    <section>
      <h3>Your rule</h3>
      <div className="rule-line">
        Replace a part when it is below
        <select aria-label="Below" value={wish.below} onChange={(e) => setWish({ ...wish, below: Number(e.target.value) })}>{choicesFor([30, 35, 40, 45, 50], rule.below).map((n) => <option key={n} value={n}>{n}%</option>)}</select>
        in
        <select aria-label="Where" value={wish.where} onChange={(e) => setWish({ ...wish, where: e.target.value as CareRule['where'] })}><option value="any">any workshop</option><option value="own">my own workshop</option></select>
        for up to
        <select aria-label="Up to" value={wish.upTo} onChange={(e) => setWish({ ...wish, upTo: Number(e.target.value) })}>{choicesFor([20_000, 50_000, 100_000, 200_000], rule.upTo).map((n) => <option key={n} value={n}>{money(n)}</option>)}</select>
        at a time.
      </div>
      {example?.name && <p>For {example.name}, that is {perKmText(ruleCost(example.cents, rule.below, wish.below))}.{wish.below > rule.below && ' Earlier means more new parts.'}</p>}
      <p className="hint">{count ? `It looks after ${plural(count, 'vehicle')} now.` : 'No vehicle uses it yet. Choose “By a rule” for one of them below.'} It never makes a load late.</p>
      <Failed failure={failure} />
      {isChanged && <div className="buttons"><button type="button" className="action" aria-disabled={isBusy} onClick={save}>{isBusy ? 'One moment…' : 'Keep this rule'}</button><button type="button" className="plain" onClick={() => setWish(rule)}>Back</button></div>}
    </section>
  );
}
