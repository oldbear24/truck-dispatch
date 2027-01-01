// The address of the page says which panel is open and what is chosen in it. So
// a reload, the back button and a link to a panel all work.
import type { VehicleType } from './api';
import type { Line } from './lines/api';
import { vehicleTypes } from './vehicles';

export const panels = ['home', 'freight', 'board', 'trucks', 'map', 'people', 'trips', 'bank', 'notebook', 'lines'] as const;
/** The panel of the server's owner is only in the bar of an admin. For everybody else there is no such address. */
export type PanelId = (typeof panels)[number] | 'admin';

export const adminParts = ['server', 'players', 'freight', 'prices', 'events', 'news', 'log'] as const;
export type AdminPart = (typeof adminParts)[number];

/** A trip on the board. */
export type BlockId = 'now' | number | `step-${string}`;

export interface Address {
  panel: PanelId;
  /** Freight: the load whose trip is planned. Board: the load that looks for a vehicle. */
  offer?: number;
  /** Freight: the cities for a trip without a load. With a city, that trip is planned. */
  isEmpty?: boolean;
  /** Map and notebook: the chosen city. Freight: where an empty trip goes. */
  city?: string;
  /** Home: one of the other yards. Without it, the one at home. Map: the yard of anybody that is shown there. */
  yard?: number;
  /** Home: the open plot of the yard, counted from 1. */
  plot?: number;
  /** Home: the yard gets another look. */
  isDecor?: boolean;
  /** The open place for decoration. */
  slot?: string;
  /** Home: all yards, and land in other cities. */
  isLand?: boolean;
  /** Home: the yards of another company. */
  visit?: number;
  /** Map: the city where the player looks for a place for a new yard. */
  landIn?: string;
  /** Map: the own yard for which the player looks for another place. */
  moves?: number;
  /** The place that is chosen for one of them. */
  site?: string;
  /** Trucks and map: the chosen truck. Freight and board: the truck that the player wants for the trip. */
  truck?: number;
  /** Board: the open trip of the truck. It is the one that runs now, or the freight of a next one. */
  block?: BlockId;
  /** Vehicles: the chosen trailer. */
  trailer?: number;
  /** Vehicles: the chosen one gets another look. */
  isLook?: boolean;
  /** Vehicles: the diary of the chosen one, also if it was sold. */
  isDiary?: boolean;
  /** Vehicles: the parts of the chosen one and their repairs, or its service book. Without a vehicle, the care for all of them. */
  isCare?: boolean;
  /** The people of a line. */
  isCrew?: boolean;
  isBook?: boolean;
  /** Vehicles: the models that can be bought or leased. */
  isDealer?: boolean;
  /** The chosen model at the dealer. */
  model?: string;
  /** Vehicles: the ads for used ones. */
  isUsed?: boolean;
  /** The open ad. */
  ad?: number;
  /** Vehicles: something from a barn, until it drives again. */
  find?: number;
  /** People: the chosen driver. */
  driver?: number;
  /** People: those who want to work here. */
  isInterview?: boolean;
  trip?: number;
  /** Trips: the season whose film runs, counted from 0. */
  film?: number;
  /** Trips: the best that this company and all others have done. */
  isRecords?: boolean;
  /** Freight and board: the trailer that the truck takes on the way. */
  fetch?: number;
  /** Freight and board: only loads from this city. */
  from?: string;
  /** Freight and board: loads for this type of vehicle. */
  vehicle?: VehicleType;
  /** Map: the chosen trouble on the road. */
  trouble?: number;
  /** Map: the border of a part of the map, by its region. */
  border?: string;
  /** Map: the chosen stop that is closed. */
  closed?: number;
  /** Map: the chosen warning from the radio. */
  radio?: number;
  /** Map: somebody who waits for a service truck. */
  call?: number;
  /** Map: the chosen service truck. */
  service?: number;
  /** Map: the chosen special place. */
  place?: string;
  /** Notebook: the postcards, and one of them. */
  isCards?: boolean;
  card?: string;
  /** Notebook and map: the roads that the company has driven. */
  isRoads?: boolean;
  /** Notebook and map: the badges of great roads. */
  isBadges?: boolean;
  /** Notebook: the album with stickers of what one has found on the way. */
  isAlbum?: boolean;
  /** Notebook: what fuel costs in all cities. */
  isFuel?: boolean;
  /** Map: the chosen truck is shown on its way in 3D. */
  isRide?: boolean;
  /** Board: the plan for the day of the chosen vehicle. */
  isPlan?: boolean;
  /** The messages of the drivers are open above the panel, whichever it is. */
  isMessages?: boolean;
  /** Lines: the way that is shown. Without it, the first one. */
  line?: Line['id'];
  /** Lines: the chosen train, boat or plane. Map: the one whose line is shown. */
  carrier?: number;
  /** Lines: the chosen one gets its loads and its next trip. */
  isLoad?: boolean;
  /** Admin: missing for the first part. */
  part?: AdminPart;
  /** Admin: the account of the chosen player. */
  player?: number;
}

const lineIds: readonly Line['id'][] = ['rail', 'air', 'river'];
const number = (text: string | null | undefined) => (text && /^\d+$/.test(text) ? Number(text) : undefined);

/** The trip on the road, a next load by its number, or an empty drive by its step. */
const blockIn = (text: string | null): BlockId | undefined => (text === 'now' ? 'now' : text && /^step-[\w-]+$/.test(text) ? (text as BlockId) : number(text));

/** Reads an address like "/freight/12?truck=3". What it does not know, it leaves out. */
export function parseAddress(text: string): Address {
  const [path = '', query] = text.split('?');
  const [name, first, second, third] = path.split('/').filter(Boolean);
  const panel = [...panels, 'admin' as const].find((p) => p === name) ?? 'home';
  const more = new URLSearchParams(query);
  const found: Address = { panel };
  if (panel === 'freight' || panel === 'board') {
    if (panel === 'freight' && first === 'empty') Object.assign(found, { isEmpty: true, city: second });
    else found.offer = number(first);
    found.truck = number(more.get('truck'));
    found.from = more.get('from') ?? undefined;
    found.fetch = number(more.get('fetch'));
    found.vehicle = vehicleTypes.find((v) => v === more.get('vehicle'));
  }
  if (panel === 'board' && found.offer === undefined && found.truck !== undefined) found.block = blockIn(more.get('block'));
  if (panel === 'board' && found.offer === undefined && found.truck !== undefined && more.has('plan')) found.isPlan = true;
  if (panel === 'trucks') {
    if (first === 'dealer') Object.assign(found, { isDealer: true, model: second });
    else if (first === 'used') Object.assign(found, { isUsed: true, ad: number(second) });
    else if (first === 'barn') found.find = number(second);
    else if (first === 'trailer') found.trailer = number(second);
    else if (first === 'care') found.isCare = true;
    else found.truck = number(first);
    if (found.truck !== undefined && second === 'look') found.isLook = true;
    if (found.truck !== undefined && second === 'diary') found.isDiary = true;
    if (found.truck !== undefined && second === 'care') found.isCare = true;
    if (found.truck !== undefined && second === 'book') found.isBook = true;
  }
  if (panel === 'people') Object.assign(found, first === 'interview' ? { isInterview: true } : { driver: number(first) });
  if (panel === 'map') Object.assign(found, { city: first, truck: first ? undefined : number(more.get('truck')), trouble: first || more.has('truck') ? undefined : number(more.get('trouble')) });
  if (panel === 'map' && found.city === undefined && found.truck === undefined && found.trouble === undefined) {
    const site = more.get('site') || undefined;
    Object.assign(found, more.get('place') ? { place: more.get('place') } : more.get('border') ? { border: more.get('border') } : more.has('closed') ? { closed: number(more.get('closed')) } : more.has('radio') ? { radio: number(more.get('radio')) }
      
      : more.has('call') ? { call: number(more.get('call')) } : more.has('service') ? { service: number(more.get('service')) }
      : more.get('land') ? { landIn: more.get('land'), site } : number(more.get('move')) !== undefined ? { moves: number(more.get('move')), site } : { yard: number(more.get('yard')) });
  }
  if (panel === 'map' && Object.values(found).filter((v) => v !== undefined).length === 1) found.carrier = number(more.get('carrier'));
  if (panel === 'map' && (found.truck !== undefined || found.carrier !== undefined) && more.has('ride')) found.isRide = true;
  if (panel === 'map' && more.has('roads')) found.isRoads = true;
  if (panel === 'map' && more.has('badges')) found.isBadges = true;
  if (panel === 'trips') Object.assign(found, first === 'film' ? { film: number(second) } : first === 'records' ? { isRecords: true } : { trip: number(first) });
  if (panel === 'notebook') Object.assign(found, first === 'fuel' ? { isFuel: true } : first === 'roads' ? { isRoads: true } : first === 'badges' ? { isBadges: true } : first === 'album' ? { isAlbum: true } : first === 'cards' ? { isCards: true, card: second } : { city: first });
  if (panel === 'home') {
    if (more.has('visit')) Object.assign(found, { visit: number(more.get('visit')) });
    else if (more.has('land')) found.isLand = true;
    else if (more.has('decor')) Object.assign(found, { isDecor: true, slot: more.get('decor') || undefined });
    else found.plot = number(more.get('plot'));
    found.yard = number(more.get('yard'));
  }
  if (panel === 'lines') Object.assign(found, { line: lineIds.find((l) => l === first), carrier: number(second), isCrew: second === 'crew' || undefined, isLoad: (number(second) !== undefined && third === 'load') || undefined, isLook: (number(second) !== undefined && third === 'look') || undefined, isCare: (number(second) !== undefined && third === 'care') || undefined, isDiary: (number(second) !== undefined && third === 'diary') || undefined, isBook: (number(second) !== undefined && third === 'book') || undefined });
  if (panel === 'admin') Object.assign(found, { part: adminParts.slice(1).find((p) => p === first), player: first === 'players' ? number(second) : undefined });
  if (more.has('messages')) found.isMessages = true;
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as unknown as Address;
}

export function formatAddress({ isCrew, panel, offer, isEmpty, city, truck, trailer, block, isLook, isDiary, isCare, isBook, isDealer, model, isUsed, ad, find, driver, isInterview, trip, film, isRecords, from, vehicle, trouble, border, closed, radio, place, isCards, card, isRoads, isBadges, isAlbum, isFuel, isRide, isPlan, isMessages, part, player, plot, yard, isDecor, slot, isLand, visit, landIn, moves, site, call, service, fetch, line, carrier, isLoad }: Address): string {
  const word = isFuel ? 'fuel' : isAlbum ? 'album' : isBadges && panel === 'notebook' ? 'badges' : isCards ? 'cards' : isRoads && panel === 'notebook' ? 'roads' : isEmpty ? 'empty' : isDealer ? 'dealer' : isUsed ? 'used' : find !== undefined ? 'barn' : isInterview ? 'interview' : film !== undefined ? 'film' : isRecords ? 'records' : trailer !== undefined ? 'trailer' : undefined;
  const first = line ?? part ?? word ?? offer ?? trip ?? driver ?? (panel === 'trucks' ? truck : undefined);
  const path = [panel === 'home' ? '' : panel, first, panel === 'lines' ? (isCrew ? 'crew' : carrier) : undefined, city, player, card, model, ad, find, film, trailer, isLook ? 'look' : isDiary ? 'diary' : isBook ? 'book' : isCare ? 'care' : isLoad ? 'load' : undefined].filter((p) => p !== undefined).join('/');
  const more = new URLSearchParams();
  if (truck !== undefined && panel !== 'trucks') more.set('truck', String(truck));
  if (carrier !== undefined && panel !== 'lines') more.set('carrier', String(carrier));
  if (visit !== undefined) more.set('visit', String(visit));
  if (yard !== undefined) more.set('yard', String(yard));
  if (plot !== undefined) more.set('plot', String(plot));
  if (slot !== undefined) more.set('decor', slot);
  if (block !== undefined) more.set('block', String(block));
  if (from !== undefined) more.set('from', from);
  if (vehicle !== undefined) more.set('vehicle', vehicle);
  if (trouble !== undefined) more.set('trouble', String(trouble));
  if (place !== undefined) more.set('place', place);
  if (border !== undefined) more.set('border', border);
  if (closed !== undefined) more.set('closed', String(closed));
  if (radio !== undefined) more.set('radio', String(radio));
  if (call !== undefined) more.set('call', String(call));
  if (service !== undefined) more.set('service', String(service));
  if (landIn !== undefined) more.set('land', landIn);
  if (moves !== undefined) more.set('move', String(moves));
  if (site !== undefined) more.set('site', site);
  if (fetch !== undefined) more.set('fetch', String(fetch));
  const query = [more.toString(), isDecor && slot === undefined && 'decor', isLand && 'land', isRide && 'ride', isPlan && 'plan', isRoads && panel === 'map' && 'roads', isBadges && panel === 'map' && 'badges', isMessages && 'messages'].filter(Boolean).join('&');
  return `/${path}${query && `?${query}`}`;
}

/** What is chosen in a panel, as one word, or null. The truck for a trip is only a detail of the plan. */
export function choiceOf({ isCrew, panel, offer, isEmpty, city, truck, trailer, block, isLook, isDiary, isCare, isBook, isDealer, model, isUsed, ad, find, driver, isInterview, trip, film, isRecords, trouble, border, closed, radio, place, isCards, card, isRoads, isBadges, isAlbum, isFuel, isRide, player, plot, yard, isDecor, slot, isLand, visit, landIn, moves, call, service, carrier, isLoad }: Address): string | null {
  if (isCrew) return 'crew';
  if (carrier !== undefined) return isRide ? `ride-carrier-${carrier}` : isLoad ? `load-${carrier}` : isLook ? `look-${carrier}` : isCare ? `care-${carrier}` : isDiary ? `diary-${carrier}` : isBook ? `book-${carrier}` : `carrier-${carrier}`;
  if (visit !== undefined) return `visit-${visit}`;
  if (isLand) return 'land';
  if (slot !== undefined) return `slot-${slot}`;
  if (isDecor) return 'decor';
  if (plot !== undefined) return `plot-${plot}`;
  if (player !== undefined) return `player-${player}`;
  if (offer !== undefined) return `offer-${offer}`;
  if (block !== undefined) return `block-${truck}-${block}`;
  if (city !== undefined) return `city-${city}`;
  if (isEmpty) return 'empty';
  if (isDealer) return model === undefined ? 'dealer' : `model-${model}`;
  if (isUsed) return ad === undefined ? 'used' : `ad-${ad}`;
  if (find !== undefined) return `find-${find}`;
  if (isInterview) return 'interview';
  if (driver !== undefined) return `driver-${driver}`;
  if (trip !== undefined) return `trip-${trip}`;
  if (film !== undefined) return `film-${film}`;
  if (isRecords) return 'records';
  if (trouble !== undefined) return `trouble-${trouble}`;
  if (border !== undefined) return `border-${border}`;
  if (closed !== undefined) return `closed-${closed}`;
  if (place !== undefined) return `place-${place}`;
  if (isRoads && panel === 'notebook') return 'roads';
  if (isBadges && panel === 'notebook') return 'badges';
  if (isAlbum) return 'album';
  if (isCards) return card === undefined ? 'cards' : `card-${card}`;
  if (radio !== undefined) return `radio-${radio}`;
  if (call !== undefined) return `call-${call}`;
  if (service !== undefined) return `service-${service}`;
  if (landIn !== undefined) return `land-${landIn}`;
  if (moves !== undefined) return `move-${moves}`;
  if (panel === 'map' && yard !== undefined) return `yard-${yard}`;
  if (isFuel) return 'fuel';
  if (trailer !== undefined) return `trailer-${trailer}`;
  if (isLook) return `look-${truck}`;
  if (isDiary) return `diary-${truck}`;
  if (isBook) return `book-${truck}`;
  if (isCare) return `care-${truck}`;
  if (isRide) return `ride-${truck}`;
  return truck !== undefined && panel !== 'freight' ? `truck-${truck}` : null;
}

/** One step back from the details: to the list that they belong to. */
export function above({ panel, yard, visit, slot, isEmpty, city, truck, isLook, isRide, isDealer, model, isUsed, ad, card, from, vehicle, part, line, carrier, isLoad, isCare, isDiary, isBook }: Address): Address {
  return { panel, ...(line && { line }), ...(panel === 'lines' && (isLoad || isLook || isCare || isDiary || isBook) && { carrier }), ...(yard !== undefined && panel === 'home' && visit === undefined && { yard }), ...(slot !== undefined && { isDecor: true }), ...(part && { part }), ...(isEmpty && city !== undefined && { isEmpty }), ...(isDealer && model !== undefined && { isDealer }), ...(isUsed && (ad === undefined ? { isDealer: true } : { isUsed })), ...(card !== undefined && { isCards: true }), ...((isLook || isRide) && { truck }), ...(from !== undefined && { from }), ...(vehicle && { vehicle }) };
}

/**
 * Whether a move adds a step for the back button. Looking through a list does
 * not, or the player would have to go back through everything in it.
 */
export function isStep(from: Address, to: Address): boolean {
  if (from.panel !== to.panel || from.part !== to.part || from.isMessages !== to.isMessages) return true;
  const here = choiceOf(from);
  const there = choiceOf(to);
  if (here === there) return false;
  return here === null || there === null || formatAddress(above({ ...from, from: undefined, vehicle: undefined })) !== formatAddress(above({ ...to, from: undefined, vehicle: undefined }));
}
