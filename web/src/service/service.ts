import type { Call, RoutePoint, ServiceJob, ServiceTruck, Truck } from '../api';
import { clock } from '../format';
import { positionOn } from '../progress';
import { brokenText } from '../road/causes';

/** What the own service trucks and all others do, and who waits for them. */
export interface Service { trucks: ServiceTruck[]; calls: Call[] }

type Times = Pick<ServiceJob, 'startsAt' | 'thereAt' | 'readyAt' | 'backAt'>;
export type JobStage = 'ready' | 'goes' | 'works' | 'returns' | 'home';

export const stageOf = ({ startsAt, thereAt, readyAt, backAt }: Times, now: number): JobStage =>
  (now < startsAt ? 'ready' : now < thereAt ? 'goes' : now < readyAt ? 'works' : now < backAt ? 'returns' : 'home');

/** The job that is not over yet. The server tells of its end a moment later. */
export const jobOf = ({ job }: Pick<ServiceTruck, 'job'>, now: number): ServiceJob | null => (job && now < job.backAt ? job : null);

/** Whether it stands in its yard. It waits there until it sets off, and it is back before the server tells of it. */
export const isAtHome = (truck: Pick<ServiceTruck, 'job'>, now: number): boolean => { const job = jobOf(truck, now); return !job || now < job.startsAt; };

/** Where a service truck is on its road, which it drives there and back. */
export function positionOf(job: Times, road: RoutePoint[], now: number): [number, number] {
  const { startsAt, thereAt, readyAt, backAt } = job;
  const share = now < readyAt ? (now - startsAt) / Math.max(1, thereAt - startsAt) : (backAt - now) / Math.max(1, backAt - readyAt);
  return positionOn(road, Math.min(1, Math.max(0, share)) * road.at(-1)![2]);
}

/** Those that still wait, the one that waits for the shortest time first. */
export const openCalls = (calls: readonly Call[], now: number): Call[] => calls.filter((c) => c.until > now).sort((a, b) => a.until - b.until || a.id - b.id);

/** What the player keeps. That is what counts, because a far one pays more and costs more. */
export const keepsOf = ({ pays, costs }: Pick<Call, 'pays' | 'costs'>) => pays - costs;

const ofYard = (trucks: readonly ServiceTruck[], yard: number) => trucks.filter((t) => t.yardId === yard && t.helpsOthers !== null);

/** The service truck that can go to a call now: the one that has helped the fewest today. */
export const freeFor = (call: Pick<Call, 'yardId'>, trucks: readonly ServiceTruck[], now: number): ServiceTruck | null =>
  ofYard(trucks, call.yardId).filter((t) => !jobOf(t, now) && t.callsLeft !== 0).sort((a, b) => (b.callsLeft ?? 0) - (a.callsLeft ?? 0) || a.id - b.id)[0] ?? null;

/** Why nobody can go there now, or null. */
export function whyNobody(call: Pick<Call, 'yardId'>, trucks: readonly ServiceTruck[], now: number): string | null {
  if (freeFor(call, trucks, now)) return null;
  const next = ofYard(trucks, call.yardId).filter((t) => t.callsLeft !== 0 && t.job).sort((a, b) => a.job!.backAt - b.job!.backAt)[0];
  return next ? `${next.name} is away, and back at ${clock(next.job!.backAt)}.` : 'No service truck can go there now.';
}

/** How many calls the player can answer now. */
export const callsToAnswer = ({ trucks, calls }: Service, now: number): number => openCalls(calls, now).filter((c) => freeFor(c, trucks, now)).length;

const vehicles: Record<string, string> = { car: 'a car', camper: 'a camper', van: 'a van', minibus: 'a minibus', truck: 'a truck', tractor: 'a tractor', motorbike: 'a motorbike' };
/** The server can know more of them than this page. */
export const strangerText = (vehicle: string | null) => vehicles[vehicle ?? ''] ?? 'somebody';

/** "Camper with a flat tyre" */
export function callTitle({ vehicle, cause }: Pick<Call, 'vehicle' | 'cause'>): string {
  const who = strangerText(vehicle).replace(/^a /, '');
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} with ${brokenText(cause)}`;
}

/** Whom a service truck helps: "Božena", "Karel of Tauern Express", "a camper" */
export function helpedText({ kind, truckId, vehicle }: Pick<ServiceJob, 'kind' | 'truckId' | 'vehicle'>, everybody: readonly Truck[], companyId: number): string {
  if (kind === 'stranger') return strangerText(vehicle);
  const truck = everybody.find((t) => t.id === truckId);
  return !truck ? 'a truck' : truck.companyId === companyId ? truck.name : `${truck.name} of ${truck.companyName}`;
}

/** What a service truck does now, in one sentence. */
export function doesText(truck: Pick<ServiceTruck, 'job'>, now: number, everybody: readonly Truck[], companyId: number): string {
  const job = jobOf(truck, now);
  if (!job) return 'Stands in the yard and has nothing to do.';
  const whom = helpedText(job, everybody, companyId);
  const where = job.near ? ` near ${job.near}` : '';
  switch (stageOf(job, now)) {
    case 'ready': return `Gets ready to help ${whom}${where}. There at ${clock(job.thereAt)}.`;
    case 'goes': return `Drives to ${whom}${where}. There at ${clock(job.thereAt)}.`;
    case 'works': return `Helps ${whom} with ${brokenText(job.cause)}${where}. Ready at ${clock(job.readyAt)}.`;
    default: return `Drives home after helping ${whom}${where}.`;
  }
}
