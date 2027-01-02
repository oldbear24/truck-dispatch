import { landBuilding } from '../lines/landWords';
import { useRef } from 'react';
import { type Transaction, getFinance } from '../api';
import { useNames } from '../cities';
import { exactMoney, moneyChange, past, plural } from '../format';
import { cargoName, costLines } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import type { Role } from '../lines/crewApi';
import { lowRole, roleName } from '../lines/crewWords';
import { kindOfLine, type LineKind } from '../lines/lineId';
import { laneText } from '../names';
import { trailerName } from '../trailers/words';
import { Trouble } from './Trouble';

export const kindName: Record<Transaction['kind'], string> = {
  capital: 'Start capital', freight: 'Paid freight', trip_costs: 'Trip costs', correction: 'Correction by an admin',
  vehicle: 'Vehicle bought', sale: 'Vehicle sold', lease: 'Lease payment', deposit: 'Lease deposit', decoration: 'Parts and paint', advert: 'Job advert', school: 'Lessons for a new job',
  dispatcher: 'Wage of the dispatcher', cancel_fee: 'Fee for a cancelled load', land: 'Land for a yard', building: 'Building in the yard', yard: 'Bill for your buildings',
  service_job: 'Work of your service truck', plate: 'Own number plate', penalty: 'Penalty for a load that you gave up', repair: 'New parts', inspection: 'Mechanic for a used vehicle', barn: 'Old truck from a barn',
  // Without knowing whether it is about a train or a plane, see lineKinds.
  carrier: 'Train or plane bought', wagons: 'Wagons for your trains', small_work: 'Small job with your car', own_wage: 'Your own wage', home: 'Things for your flat', line_payment: 'Payment for your train or plane', line_trip: 'Trip of your train or plane', line_trip_back: 'Trip cancelled', line_emergency: 'Something happened on the way', hired_truck: 'Hired trucks or vans', line_order: 'Order for your train or plane', line_fee: 'Order given back',
};

const aboutTrailer: Partial<Record<Transaction['kind'], string>> = { vehicle: 'Trailer bought', sale: 'Trailer sold' };

/** The parts of a line about yards and service trucks, in words. */
const partName: Record<string, string> = { yard_income: 'Your buildings brought', yard: 'They cost', service_income: 'Paid for the help', service: 'The drive cost' };

const lineKinds: Record<LineKind, Partial<Record<Transaction['kind'], string>>> = {
  train: { carrier: 'Locomotive', line_payment: 'Payment for the train', line_trip: 'Train trip', line_trip_back: 'Train trip cancelled', line_emergency: 'Repair or help for the train', hired_truck: 'Hired trucks', line_order: 'Train order', line_fee: 'Train order given back' },
  plane: { carrier: 'Plane', line_payment: 'Payment for the plane', line_trip: 'Flight', line_trip_back: 'Flight cancelled', line_emergency: 'Emergency of the plane', hired_truck: 'Hired vans', line_order: 'Express order', line_fee: 'Express order given back' },
  boat: { carrier: 'Boat', line_payment: 'Payment for the boat', line_trip: 'Boat trip', line_trip_back: 'Boat trip cancelled', line_emergency: 'Help for the boat', hired_truck: 'Hired trucks', line_order: 'Boat order', line_fee: 'Boat order given back' },
  ship: { carrier: 'Ship', line_payment: 'Payment for the ship', line_trip: 'Ship trip', line_trip_back: 'Ship trip cancelled', line_emergency: 'Help for the ship', hired_truck: 'Hired trucks', line_order: 'Ship order', line_fee: 'Ship order given back' },
};
/** What happened on the way. The server only has a word for it. */
const helpName: Record<string, string> = {
  wait: 'Repaired on the way', hire: 'Another locomotive',
  back: 'Engine fire, it flew back', brno: 'Engine fire, it landed in Brno', elsewhere: 'Engine fire, it landed at another airport', goOn: 'Engine fire, it went on', fog: 'It could not land at its goal because of fog', storm: 'It could not land at its goal because of a thunderstorm', snow: 'It could not wait for the snow plough at its goal', broken: 'A broken plane stood on the runway of its goal',
  secure: 'Containers tied down', slowly: 'Went on slowly', helicopter: 'A helicopter for somebody ill', port: 'To a port with somebody ill',
  repair: 'Repaired at anchor', tug: 'A tug', shallow: 'A second boat in low water',
};
/** Train or plane? An older server does not say it, but sometimes one can see it. */
const lineOf = ({ line, kind, what }: Pick<Transaction, 'kind' | 'line' | 'what'>): keyof typeof lineKinds | undefined =>
  (line ? kindOfLine(line) : kind === 'line_emergency' && what ? (what === 'wait' || what === 'hire' ? 'train' : what === 'repair' || what === 'tug' || what === 'shallow' ? 'boat' : 'plane') : kind === 'carrier' && what ? (what.startsWith('Air') ? 'plane' : what.startsWith('River') ? 'boat' : 'train') : undefined);

const landWords: Record<string, string> = { Crane: 'crane', Works: 'works', 'Goods shed': 'store', 'Energy store': 'tank', Office: 'office' };
/** More about a line, in words. An order comes as "10 x building_material", and lessons as "Jana: engineDriver". */
export function whatText({ kind, what, land, line }: Pick<Transaction, 'kind' | 'what' | 'land' | 'line'>): string | null | undefined {
  // The server has one word for a crane, and the page has another one for each kind of line.
  const beside = land && line ? kindOfLine(line) : undefined;
  const built = beside && /^(.+), level (\d)$/.exec(what ?? '');
  if (built && landWords[built[1]!]) return `${landBuilding(beside, landWords[built[1]!]!)}, level ${built[2]}`;
  if (kind === 'line_emergency') return what === 'repair' && line && kindOfLine(line) === 'ship' ? 'Repaired at sea' : helpName[what ?? ''] ?? what;
  const pupil = kind === 'school' ? /^(.+): (\w+)$/.exec(what ?? '') : null;
  if (pupil) return `${pupil[1]}, ${pupil[2]! in roleName ? lowRole(pupil[2] as Role) : pupil[2]}`;
  const order = kind === 'line_order' || kind === 'line_fee' ? /^(\d+) x (\w+)$/.exec(what ?? '') : null;
  if (order) return `${cargoName(order[2]!)}, ${plural(Number(order[1]), 'load')}`;
  return what === '1 loads' ? '1 load' : what;
}

/** What a line is about. Money that comes back has another name than what was paid. */
export function lineName(transaction: Pick<Transaction, 'kind' | 'amount' | 'trailer' | 'yard'> & Partial<Pick<Transaction, 'line' | 'what' | 'parts' | 'land'>>): string {
  const { kind, amount, trailer, yard } = transaction;
  const line = lineOf(transaction);
  const own = line && lineKinds[line][kind];
  if (own) return own;
  // Money for the lines is about a train, a plane or a boat, and not about a truck.
  if (kind === 'barn' && transaction.parts?.lines) return 'Great find';
  if (kind === 'sale' && / wagons?$/.test(transaction.what ?? '')) return 'Wagons sold';
  if (kind === 'deposit' && amount > 0) return 'Lease deposit back';
  if (transaction.land && kind === 'land') return amount > 0 ? 'Money back for land' : 'Land for your trains, planes and boats';
  if (transaction.land && kind === 'building' && amount <= 0) return 'Building on your land';
  if (transaction.land && kind === 'decoration') return 'Decoration of your land';
  if (amount > 0 && kind === 'land') return 'Money back for a yard';
  if (amount > 0 && kind === 'building') return 'Money back for a building';
  if (amount > 0 && kind === 'repair') return 'Money back for new parts';
  if (kind === 'decoration' && yard) return 'Decoration of the yard';
  return (trailer && aboutTrailer[kind]) || (kindName[kind] ?? 'Something new');
}

/** The bank account: what came in, what went out and what for. The live balance also tells when there is something new. */
export function Bank({ balance }: { balance: number | null }) {
  const { data, error, reload } = useLoaded(getFinance, balance);
  const known = useRef<number | null>(null);
  if (data) known.current ??= data.transactions[0]?.id ?? 0;
  const now = balance ?? data?.balance;
  return (
    <section className="panel bank" aria-label="Bank" data-panel="bank" tabIndex={-1}>
      <div className="account">
        <h2>Your account</h2>
        {now !== undefined && <p className={now < 0 ? 'total is-bad' : 'total'}>{now < 0 && <small>Overdrawn</small>}{exactMoney(now)}</p>}
        {now !== undefined && now < 0 && (
          <p className="notice">Your account is overdrawn. Paid trips are always possible, but the bank soon stops paying for empty ones.</p>
        )}
      </div>
      <div className="statement">
        <h2>Statement</h2>
        {error && <Trouble what="The statement" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Loading the statement…</p>}
        {data?.transactions.length === 0 && <p className="hint">Nothing yet. Your first paid trip appears here.</p>}
        {data && (
          <ol>
            {data.transactions.map((t) => <Line key={t.id} transaction={t} isNew={t.id > known.current!} />)}
          </ol>
        )}
        {data && data.transactions.length >= 100 && <p className="hint">Only the latest 100 transactions are shown.</p>}
      </div>
    </section>
  );
}

function Line({ transaction: t, isNew }: { transaction: Transaction; isNew: boolean }) {
  const names = useNames();
  return (
    <li className={isNew ? 'is-new' : undefined}>
      <span className="what">{lineName(t)}</span>
      <span className="amount">{moneyChange(t.amount)}</span>
      {t.from && t.to && <span className="lane">{laneText(names, { from: t.from, to: t.to })}</span>}
      {t.vehicle && <span className="lane">{t.vehicle}</span>}
      {t.trailer && <span className="lane">{trailerName[t.trailer]}</span>}
      {(t.yard || t.land || t.what) && <span className="lane">{[whatText(t), t.land, t.yard && names.city(t.yard)].filter(Boolean).join(', ')}</span>}
      {t.reason && <span className="lane">Reason: {t.reason}</span>}
      {t.kind === 'trip_costs' && (
        <ul>{costLines(t.parts).map((c) => <li key={c.name}>{c.name} {exactMoney(-c.cents)}</li>)}</ul>
      )}
      {t.kind === 'deposit' && !!t.parts.upkeep && <ul><li>The dealer took {exactMoney(-t.parts.upkeep)} for worn parts</li></ul>}
      {(t.kind === 'yard' || t.kind === 'service_job') && <ul>{Object.entries(partName).filter(([part]) => t.parts[part]).map(([part, name]) => <li key={part}>{name} {exactMoney(Math.abs(t.parts[part]!))}</li>)}</ul>}
      <span className="when">{past(t.at)}</span>
      <span className="after">Balance {exactMoney(t.balance)}</span>
    </li>
  );
}
