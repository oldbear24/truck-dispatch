import type { Postcard, Segment } from '../api';
import { toward } from '../ferry/words';
import { clock, duration } from '../format';
import { type CarLook, type CarModelId, carModels, carPaint } from '../garage/cars/look';
import { stageAt } from '../progress';
import type { Car, CarColours, CarJob, CarTrip, JobKind, SightKind } from './api';

export const carName: Record<CarModelId, string> = { ladybird: 'Ladybird', sparrow: 'Sparrow', badger: 'Badger' };
/** What one sees at once. All three drive equally fast. */
export const aboutCar: Record<CarModelId, string> = {
  ladybird: 'Round, old and cheerful. It costs the least, and it needs the least fuel.',
  sparrow: 'A small, simple car that wants to be no more than that. It needs little upkeep.',
  badger: 'High above the road, with a rack on its roof. It needs the most fuel of the three.',
};
export const isCarModel = (id: string): id is CarModelId => (carModels as readonly string[]).includes(id);
/** The car as it was when somebody stopped there. A server that forgets its colours gets the usual ones of the model. */
export function carOnCard({ model, look, plate }: Postcard['van']): CarLook {
  const id = model as CarModelId;
  const { main = carPaint[id][0], second = carPaint[id][1] } = look as Partial<CarColours>;
  return { model: id, main, second, plate: plate! };
}
/** In the address of the dealer, a used one has its number behind this. */
export const usedWord = 'small-car-';

/** "near Louny", or "at Malešice industrial area" */
export const atPlace = (name: string): string => (name.startsWith('near ') ? name : `at ${name}`);
/** Where it goes: "to Louny", or "to a place near Louny" */
export const toPlace = (name: string): string => (name.startsWith('near ') ? `to a place ${name}` : `to ${name}`);

/** What it does now, in a few words. */
export function carState({ at, trip }: Pick<Car, 'at' | 'trip'>, now: number): string {
  if (!trip) return at ? `Stands ${atPlace(at.name)}` : 'Parks';
  const stage = trip.segments[stageAt(trip.segments, now)];
  if (stage && now < stage.endsAt && stage.kind === 'harbour') return `Waits in the port for ${toward(trip.legs[stage.leg]?.sea)}, which leaves at ${clock(stage.endsAt)}`;
  if (stage && now < stage.endsAt && stage.kind === 'ferry') return `At sea on ${toward(trip.legs[stage.leg]?.sea)}, which lands at ${clock(stage.endsAt)}`;
  if (stage && now < stage.endsAt && stage.kind !== 'drive') return `You have a break until ${clock(stage.endsAt)}`;
  return `${trip.isBack ? 'Drives back' : 'Drives'} ${toPlace(trip.to.name)}`;
}
/** The breaks of a trip, which one sees before one drives. */
export const breaksOf = ({ segments }: Pick<CarTrip, 'segments'>) => segments.filter((s) => s.kind !== 'drive' && s.kind !== 'harbour' && s.kind !== 'ferry' && s.endsAt > s.startsAt);

/** Such as "2 min near Kladno" */
export const breakText = ({ startsAt, endsAt, stop }: Segment): string => `${duration(endsAt - startsAt)}${stop ? ` ${stop.name ? `at ${stop.name}` : `near ${stop.near}`}` : ''}`;

const jobs: Record<JobKind, { name: string; what: string }> = {
  papers: { name: 'Bring papers', what: 'Fetch some papers, and bring them to a customer.' },
  part: { name: 'Bring a spare part', what: 'Fetch a spare part, and bring it to somebody who waits for it.' },
  driver: { name: 'Bring a driver', what: 'A new driver of a customer waits at the station, and wants to get to work.' },
  truck: { name: 'Look at a used vehicle', what: 'You find out there what a mechanic would find, and you do not pay for it.' },
  land: { name: 'Look at a place for a yard', what: 'Afterwards you know more about it, and you can buy a yard in this city.' },
};
export const jobName = ({ kind }: Pick<CarJob, 'kind'>): string => jobs[kind]?.name ?? 'A small job';
export const jobText = ({ kind }: Pick<CarJob, 'kind'>): string => jobs[kind]?.what ?? '';
/** Where one has to go for it now. */
export const nextOf = ({ state, from, to }: Pick<CarJob, 'state' | 'from' | 'to'>) => (from && state !== 'toGoal' ? from : to);
/** How the last one has ended. */
export function endText(job: Pick<CarJob, 'kind' | 'state'>): string {
  if (job.state === 'gone') return job.kind === 'truck' ? 'Somebody else has bought the vehicle, or its ad has ended.' : 'It was too late for it.';
  return job.kind === 'truck' ? 'You have looked at the vehicle. What you have found stands in its ad.' : job.kind === 'land' ? 'You have looked at the place.' : 'It is done, and you got your money.';
}

/** In the order of the list. */
export const sightKinds: readonly { kind: SightKind; name: string }[] = [
  { kind: 'castle', name: 'Castles' }, { kind: 'lake', name: 'Lakes' }, { kind: 'mountain', name: 'Mountains' }, { kind: 'racetrack', name: 'Race tracks' }, { kind: 'city', name: 'Cities' }, { kind: 'special', name: 'Special places' },
];
/** A place on the map, as it stands in an address. */
export const inAddress = ({ lon, lat }: { lon: number; lat: number }): string => `${lon.toFixed(5)},${lat.toFixed(5)}`;
export function fromAddress(text: string | undefined): [number, number] | undefined {
  const [lon, lat] = text?.split(',').map(Number) ?? [];
  return lon !== undefined && lat !== undefined && Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : undefined;
}
