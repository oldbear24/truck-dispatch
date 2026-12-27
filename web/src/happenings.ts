// What the messages say about the player's vehicles.
import type { Order, Trip, TripReport, TripSummary, Truck } from './api';
import { isAtLoad, placeOf } from './fleet';
import { money, roundChange } from './format';
import type { Message } from './Messages';
import { type Names, loadEnds, standsAt, tripEnds } from './names';

type Text = Omit<Message, 'id'>;

/** Whether a trip that has just ended is the first one for which somebody paid the company. */
export function isFirstDelivery(trips: TripSummary[], trip: number): boolean {
  const paid = trips.filter((t) => t.cargo !== null);
  return paid.length === 1 && paid[0]!.id === trip;
}

/** A trip is over. The report is missing if it could not be loaded. */
export function arrivedText({ trip, truck, report, isFirst, isFirstEver = false }: { trip: Trip; truck: Truck; report: TripReport | null; isFirst: boolean; isFirstEver?: boolean }, names: Names): Text {
  const { id, name, type } = truck;
  const city = names.city(trip.to);
  const goal = tripEnds(names, trip).to;
  const place = names.place(placeOf(truck));
  const isPaid = trip.cargo !== null;
  return {
    truck: id, title: isFirstEver ? 'Your first delivery!' : `${name} ${isPaid ? 'delivered' : 'arrived'} ${goal.at}`, ...(isFirstEver && { isParty: true }), ...(report && { amount: roundChange(report.profit) }),
    detail: [
      isFirstEver && (place?.kind === 'customer' ? `${place.name} has his boxes, and nobody asks which Tuesday it is.` : `${name} delivered ${goal.at}.`),
      report?.late && `It was late, so the customer paid ${money(report.penalty)} less.`,
      isFirst && `First visit to ${city}. It is in your notebook now.`,
      truck.trip ? `The ${type} goes on to ${tripEnds(names, truck.trip).to.name}.`
        : `The ${type} is ready for the next load${place && !goal.at.includes(place.name) && place.kind !== 'town' ? `, at ${place.name}` : ''}.`,
    ].filter(Boolean).join(' '),
    links: [
      ...(truck.trip ? [] : [{ text: `Find ${type} loads in ${city}`, to: { panel: 'freight', from: trip.to, vehicle: type } as const }]),
      { text: 'Trip report', to: { panel: 'trips', trip: trip.id } },
    ],
  };
}

/** The server has accepted an order, for now or as the next load. */
export function orderedText(order: Order, truck: Truck, isNext: boolean, names: Names): Text {
  const { id, name } = truck;
  const links: Text['links'] = [{ text: `Show ${name}`, to: { panel: 'trucks', truck: id } }];
  if (!('freight' in order)) return { truck: id, title: `${name} drives to ${names.city(order.to)}`, detail: 'It is empty, so nobody pays for this trip.', links };
  const { freight } = order;
  const goal = loadEnds(names, freight).to.name;
  const start = isAtLoad(truck, order) ? undefined : names.place(freight.fromPlace);
  const first = start ? ` It fetches the load ${start.kind === 'town' ? standsAt(names, freight.from, start.id).at : `at ${start.name}`} first.` : '';
  if (isNext) return { truck: id, title: `${name} has a next load`, detail: `It goes on to ${goal} by itself, right after this trip.${first}`, links };
  return { truck: id, title: `${name} is off to ${goal}`, detail: `The freight pays ${money(freight.reward)} on delivery.${first}`, links };
}

export function cancelledText({ id, name, next }: Truck, names: Names): Text {
  return { truck: id, title: `${name} has no next load now`, detail: `The load to ${tripEnds(names, next!).to.name} is back on the market if its offer is still open.` };
}
