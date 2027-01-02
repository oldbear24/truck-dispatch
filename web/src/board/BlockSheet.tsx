import type { Trip, Truck } from '../api';
import { WearLine } from '../care/CarePart';
import { useNames } from '../cities';
import { Dialog } from '../Dialog';
import type { Planned } from '../fleet';
import { clock, duration, exactMoney, money, roadText } from '../format';
import { NextFuel } from '../fuel/FuelPart';
import { TankFact } from '../fuel/Tank';
import { mainMeters } from '../legs';
import { Link } from '../Link';
import { tripEnds } from '../names';
import { ByDispatcher } from '../panels/ByDispatcher';
import { Breakdown, Due } from '../panels/Money';
import { Approach, Ends } from '../panels/Places';
import { Tachograph } from '../panels/Tachograph';
import { CancelStep, loadOf, RestBefore } from '../plan/steps';
import { OnTheWay } from '../road/OnTheWay';
import { StopTrip } from '../stop/StopTrip';
import { loadText, truckState } from '../text';
import { HeavyFact, Swap, TrailerFact } from '../trailers/PlanParts';
import { Steps } from '../trailers/Steps';
import type { Block } from './blocks';

interface Props {
  truck: Truck;
  block: Block;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  balance: number | null;
  onCancelled: (truck: Truck, step: Planned) => void;
  onClose: () => void;
}

/** Everything about one trip on the board. A next load can be cancelled here. */
export function BlockSheet({ truck, block, speed, now, balance, onCancelled, onClose }: Props) {
  const names = useNames();
  const { from, to } = tripEnds(names, block.load);
  return (
    <Dialog title={`${truck.name}: ${from.name} to ${to.name}`} className="block-sheet" onClose={onClose}>
      <p>{block.id === 'now' ? `${truckState(truck, now, names)}.` : `Starts by itself at ${clock(block.startsAt)}.`} {loadText(block.load)}, {roadText(mainMeters(block.load.legs), !!block.load.ferries?.length)}.</p>
      {block.byDispatcher && <ByDispatcher />}
      <Swap trailer={block.id !== 'now' || now < (block.load.segments.find((s) => s.kind === 'swap')?.endsAt ?? 0) ? block.load.trailer : null} city={null} />
      <Steps quote={{ ...block.load, segments: block.load.segments ?? [] }} load={block.load.cargo === null ? null : { cargo: block.load.cargo, tonnes: block.load.tonnes ?? 0 }} />
      {!block.load.fetches && <Approach legs={block.load.legs} />}
      {block.id !== 'now' && <WearLine wear={block.load.wear} truck={truck} speed={speed} />}
      <OnTheWay {...block.load} speed={speed} />
      {block.id === 'now' ? <Running truck={truck} trip={block.load} now={now} /> : <Next truck={truck} load={block.load} />}
      {!!block.load.segments?.length && <Tachograph segments={block.load.segments} legs={block.load.legs} fuel={block.load.fuel} speed={speed} now={block.id === 'now' ? now : undefined} />}
      {block.id !== 'now' && <RestBefore key={`rest-${block.id}`} truck={truck} step={block.load} />}
      {block.id !== 'now' && <CancelStep key={block.id} truck={truck} step={block.load} onCancelled={onCancelled} />}
      <div className="buttons">
        <button type="button" className="plain" onClick={onClose}>Close</button>
        <Link to={{ panel: 'trucks', truck: truck.id }} className="plain">Show {truck.name}</Link>
        {block.id === 'now' && <Link to={{ panel: 'map', truck: truck.id }} className="plain">Show on the map</Link>}
        {block.id === 'now' && <StopTrip truck={truck} balance={balance} now={now} />}
      </div>
    </Dialog>
  );
}

function Running({ truck, trip, now }: { truck: Truck; trip: Trip; now: number }) {
  const { arrivesAt, dueAt, income, legs } = trip;
  return (
    <dl className="load">
      <Ends legs={legs} />
      <TrailerFact {...trip} />
      <HeavyFact tonnes={trip.tooHeavy} />
      <TankFact truck={truck} now={now} />
      <dt>Arrives</dt><dd>{clock(arrivesAt)}{now < arrivesAt && `, in ${duration(arrivesAt - now)}`}</dd>
      {dueAt !== null && <><dt>Deliver by</dt><dd><Due dueAt={dueAt} arrivesAt={arrivesAt} /></dd></>}
      {income !== null && <><dt>Customer pays</dt><dd>{exactMoney(income)}</dd></>}
    </dl>
  );
}

function Next({ truck, load }: { truck: Truck; load: Planned }) {
  const { arrivesAt, dueAt, reward, income, costs, profit, legs } = load;
  const freight = loadOf(load);
  return (
    <>
      <dl className="load">
        <Ends legs={legs} />
        <TrailerFact {...load} />
        <HeavyFact tonnes={load.tooHeavy} />
        <dt>Arrives</dt><dd>{clock(arrivesAt)}</dd>
        {freight && <><dt>Deliver by</dt><dd><Due dueAt={dueAt} arrivesAt={arrivesAt} /></dd></>}
      </dl>
      {income < reward && <p className="notice">It will be late, so the customer pays {money(reward - income)} less.</p>}
      {freight && <NextFuel truck={truck} load={freight} />}
      <Breakdown caption="What this trip should earn" reward={reward} penalty={reward - income} costs={costs} profit={profit} />
    </>
  );
}
