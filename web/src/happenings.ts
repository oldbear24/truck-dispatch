// What the messages say about the player's vehicles.
import type { Driver, How, Offered, OfferedTrailer, Order, Trailer, Trip, TripReport, TripSummary, Truck } from './api';
import { endOf, isAtLoad, nextLoads, placeOf, type Planned, stepsOf } from './fleet';
import { clock, money, plural, roundChange } from './format';
import type { Message } from './Messages';
import { isWithoutDriver } from './people/crew';
import { dueNow } from './shop/words';
import { typeName } from './vehicles';
import { isGivenUp } from './legs';
import { isOutside, type Names, listText, loadEnds, standsAt, tripEnds } from './names';
import { stopText } from './road/stops';
import { endsAt } from './text';
import { calledIn, kindText, titleOf } from './trailers/words';

export type Text = Omit<Message, 'id'>;

/** Trailers have numbers of their own. Only the latest message about a vehicle is shown, and a trailer must not hide one of a truck. */
const apartFrom = (id: number) => -1 - id;

/** Whether a trip that has just ended is the first one for which somebody paid the company. */
export function isFirstDelivery(trips: TripSummary[], trip: number): boolean {
  const paid = trips.filter((t) => t.cargo !== null);
  return paid.length === 1 && paid[0]!.id === trip;
}

/** A vehicle has come to the stop where the player wanted it to wait. */
export function stoppedText({ id, name, at }: Truck, names: Names): Text {
  const { stop, load } = at!;
  return {
    truck: id, title: `${name} waits at ${stopText(stop)}`,
    detail: load ? `The load for ${names.city(load.to)} is still on board. Deliver it by ${clock(load.dueAt)}.` : 'It is free for something else.',
    links: [{ text: `Show ${name}`, to: { panel: 'trucks', truck: id } }],
  };
}

/** A trip is over. The report is missing if it could not be loaded. */
export function arrivedText({ trip, truck, report, isFirst, isFirstEver = false }: { trip: Trip; truck: Truck; report: TripReport | null; isFirst: boolean; isFirstEver?: boolean }, names: Names): Text {
  const { id, name, type } = truck;
  const city = names.city(trip.to);
  const goal = tripEnds(names, trip).to;
  const place = names.place(placeOf(truck));
  const gaveUp = isGivenUp(trip);
  const isPaid = trip.cargo !== null && !gaveUp;
  return {
    truck: id, title: isFirstEver ? 'Your first delivery!' : `${name} ${isPaid ? 'delivered' : 'arrived'} ${goal.at}`, ...(isFirstEver && { isParty: true }), ...(report && { amount: roundChange(report.profit) }),
    detail: [
      isFirstEver && (place?.kind === 'customer' ? `${place.name} has his boxes, and nobody asks which Tuesday it is.` : `${name} delivered ${goal.at}.`),
      gaveUp && `The load that you gave up is unloaded. The penalty was ${money(-trip.income!)}.`,
      report?.late && `It was late, so the customer paid ${money(report.penalty)} less.`,
      report?.costs?.fines && `It was too heavy, and the police took ${money(report.costs.fines)}.`,
      isFirst && `First visit to ${city}. It is in your notebook now.`,
      truck.trip ? `The ${type} goes on to ${tripEnds(names, truck.trip).to.name}.`
        : `The ${type} is ready for the next load${place && !goal.at.includes(place.name) && !isOutside(place) ? `, at ${place.name}` : ''}.`,
    ].filter(Boolean).join(' '),
    links: [
      ...(truck.trip ? [] : [{ text: `Find ${type} loads in ${city}`, to: { panel: 'freight', from: trip.to, vehicle: type } as const }]),
      { text: 'Trip report', to: { panel: 'trips', trip: trip.id } },
    ],
  };
}

/** The server has accepted an order, for now or as a next load. The truck is as it was before. */
export function orderedText(order: Order, truck: Truck, isNext: boolean, names: Names): Text {
  const { id, name } = truck;
  const links: Text['links'] = [{ text: `Show ${name}`, to: { panel: 'trucks', truck: id } }];
  if (order.fetch && !('freight' in order)) return { truck: id, title: `${name} fetches ${calledIn(order.fetch)}`, detail: `It drives empty to ${names.city(order.to)}, changes the trailer, and waits there.`, links };
  if (!('freight' in order)) return { truck: id, title: `${name} drives to ${names.city(order.to)}`, detail: 'It is empty, so nobody pays for this trip.', links };
  const { freight } = order;
  const goal = loadEnds(names, freight).to.name;
  const start = isAtLoad(truck, order) ? undefined : names.place(freight.fromPlace);
  const { city } = endOf(truck);
  const first = order.fetch ? ` It fetches ${calledIn(order.fetch)} in ${names.city(order.fetch.cityId!)} first.` : city !== null && city !== freight.from ? ` It drives empty from ${names.city(city)} to ${names.city(freight.from)} first.`
    : start ? ` It fetches the load ${isOutside(start) ? standsAt(names, freight.from, start.id).at : `at ${start.name}`} first.` : '';
  if (isNext) {
    return {
      truck: id, title: `${name} has ${['a next load', 'two next loads', 'three next loads'][nextLoads(truck).length] ?? 'a next load'}`,
      detail: `It goes on to ${goal} by itself, right after ${stepsOf(truck).length ? `it arrives ${endsAt(truck, names)}` : 'this trip'}.${first}`, links,
    };
  }
  return { truck: id, title: `${name} is off to ${goal}`, detail: `The freight pays ${money(freight.reward)} on delivery.${first}`, links };
}

/** @param truck As it was before. Those after the step are cancelled, too. */
export function cancelledText(truck: Truck, load: Pick<Planned, 'step' | 'freightId' | 'cancelFee'>, names: Names): Text {
  const all = stepsOf(truck);
  const at = Math.max(0, all.findIndex((s) => (s.step ? s.step === load.step : s.freightId === load.freightId)));
  const before = all.slice(0, at).filter((s) => s.kind === 'load').length;
  const goals = all.slice(at).filter((s) => s.kind === 'load').map((l) => tripEnds(names, l).to.name);
  return {
    truck: truck.id, title: `${truck.name} has ${before > 0 ? `only ${plural(before, 'next load')}` : 'no next load'} now`, ...(load.cancelFee && { amount: roundChange(-load.cancelFee) }),
    detail: `${goals.length === 0 ? 'The empty drive is out of its plan. That is free.' : goals.length > 1 ? `The loads to ${listText(goals)} are back on the market if their offers are still open.` : `The load to ${goals[0]} is back on the market if its offer is still open.`}${truck.own?.isPlanned ? ' Your dispatcher leaves this truck to you for a while.' : ''}`,
  };
}

/** What the player should do with somebody who has nothing to drive. */
const giveWork = (driver: { id: number }, fleet: Truck[]): Text['links'] =>
  [{ text: fleet.some((t) => isWithoutDriver(t)) ? 'Choose a vehicle' : 'Get another vehicle', to: fleet.some((t) => isWithoutDriver(t)) ? { panel: 'people', driver: driver.id } : { panel: 'trucks', isDealer: true } }];

export function hiredText(driver: { id: number; name: string }, fleet: Truck[]): Text {
  return { truck: 0, title: `${driver.name} works for you now`, detail: 'And already likes the dog.', links: giveWork(driver, fleet) };
}

export const dismissedText = ({ name }: Pick<Driver, 'name'>): Text => ({ truck: 0, title: `${name} has left`, detail: 'With a handshake, and a last coffee.' });

/** The server chooses who it is, and the board shows them a moment later. */
export const dispatcherText: Text = { truck: 0, title: 'You have a dispatcher now', detail: 'Switch on the trucks that they should plan, and look at the two rules.' };

/** @param how What the player has agreed to pay. */
export function newVehicleText({ id, name }: { id: number; name: string }, { type, price, lease }: Pick<Offered, 'type' | 'price' | 'lease'>, how: How): Text {
  const isLease = how === 'lease' && lease !== null;
  return {
    truck: id, title: `${name} is ${isLease ? 'here' : 'yours'}`, amount: roundChange(-dueNow({ price, lease }, how)),
    detail: `The ${type} stands in your home city. ${isLease ? 'You get the deposit back when you give it back. ' : ''}Now it needs a driver.`,
  };
}

/** @param how What the player has agreed to pay. */
export function newTrailerText(id: number, { kind, price, lease }: OfferedTrailer, how: How): Text {
  const isLease = how === 'lease' && lease !== null;
  return {
    truck: apartFrom(id), title: `Your ${kindText(kind)} is here`, amount: roundChange(-dueNow({ price, lease }, how)),
    detail: `It stands in your home city${isLease ? ', and you get the deposit back when you give it back' : ''}. The next truck that needs it there takes it by itself.`, links: [{ text: 'Show it', to: { panel: 'trucks', trailer: id } }],
  };
}

/** @param isOther Another normal one has gone instead, because all of them are alike. */
export const goneTrailerText = (t: Trailer, how: 'sold' | 'returned', amount: number, isOther = false): Text =>
  ({ truck: apartFrom(t.id), title: `${isOther ? 'A normal trailer' : titleOf(t)} is ${how === 'sold' ? 'sold' : 'back at the dealer'}`, amount: roundChange(amount), detail: 'There is more room in your yard now.' });

export function goneText({ id, name, type, number }: Truck, how: 'sold' | 'returned', amount: number): Text {
  return { truck: id, title: `${name} is ${how === 'sold' ? 'sold' : 'back at the dealer'}`, amount: roundChange(amount), detail: `${typeName[type]} ${number} has left your yard.` };
}

export const dressedText = ({ id }: Truck, name: string, price: number): Text =>
  ({ truck: id, title: `${name} looks new`, ...(price > 0 && { amount: roundChange(-price) }), detail: 'Everybody on the road can see it now.' });

export function assignedText({ id, name }: Truck, driver: Pick<Driver, 'name' | 'isOwner'> | null): Text {
  if (!driver) return { truck: id, title: `${name} has no driver now`, detail: 'It waits until you choose somebody.' };
  return { truck: id, title: `${driver.isOwner ? 'You drive' : `${driver.name} drives`} ${name} now`, detail: 'The way there by train takes a while.' };
}
