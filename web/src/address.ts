// The address of the page says which panel is open and what is chosen in it. So
// a reload, the back button and a link to a panel all work.
import type { VehicleType } from './api';
import type { Line } from './lines/api';
import { kindOfLine, lineOfWord as lineIn, wordOfLine } from './lines/lineId';
import { type Role, roles } from './lines/roles';
import { vehicleTypes } from './vehicles';

export const panels = ['home', 'freight', 'board', 'trucks', 'map', 'people', 'trips', 'bank', 'notebook'] as const;
/** The panel of the server's owner is only in the bar of an admin. For everybody else there is no such address. */
export type PanelId = (typeof panels)[number] | 'admin';

export const adminParts = ['server', 'players', 'freight', 'prices', 'events', 'news', 'log'] as const;
export type AdminPart = (typeof adminParts)[number];

export const flatRooms = ['living', 'bedroom'] as const;
export type FlatRoom = (typeof flatRooms)[number];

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
  /** Home: the own land at this terminal, airport or port, instead of a yard. */
  stop?: string;
  /** The open place for a building there, such as 'crane' or '1'. */
  spot?: string;
  /** Home: the yard gets another look. */
  isDecor?: boolean;
  /** The open place for decoration. */
  slot?: string;
  /** Home: all yards, and land in other cities. */
  isLand?: boolean;
  /** Home: the own flat, and the room that one sees, instead of a yard. Map: its house. */
  flat?: FlatRoom;
  /** What the company pays its owner. */
  isWage?: boolean;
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
  /** People: somebody who works on a train, a plane or a boat. */
  member?: number;
  /** People: those who want to work here. */
  isInterview?: boolean;
  /** The kind of work that the player looks somebody for. Without it, the drivers of trucks and vans. */
  job?: Role;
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
  /** Map: a ferry at sea, as "travemuende-helsinki.0.29876543". */
  ship?: string;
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
  /** Freight: the orders of trains, planes or boats instead of truck loads. Home: which line the land at `stop` is for. Beside a carrier, it is only for the word in the address. */
  line?: Line['id'];
  /** Freight: the chosen one of these orders. */
  order?: number;
  /** Vehicles and map: the chosen train, plane or boat. Its number is enough. */
  carrier?: number;
  /** Vehicles and map: the small car of the owner. On the map, one chooses where it drives. */
  isCar?: boolean;
  /** Map: the place where it shall drive, as "14.42,50.09". */
  to?: string;
  /** Notebook: what the owner has seen with it. */
  isSeen?: boolean;
  /** Map: a train, plane or boat of others, as "rail-2.passenger-0-0-9". */
  other?: string;
  /** Map: the list of all of them. */
  isOthers?: boolean;
  /** Map: the river of this line in colours, for the boat in `carrier`. `needs` is the water that it needs with the loads of a plan, in centimetres. */
  water?: Line['id'];
  needs?: number;
  /** Vehicles: it gets its loads and its next trip. */
  isLoad?: boolean;
  /** Admin: missing for the first part. */
  part?: AdminPart;
  /** Admin: the account of the chosen player. */
  player?: number;
}

// In an address, a line has the name of what goes there, such as "/trucks/train-3" and "/freight/boat", and "/freight/boat2" for the second one.
/** The lines of the carriers that the page knows, so that an address with only the number gets the right word. The word is for the reader, and the page goes by the number. */
let known: ReadonlyMap<number, Line['id']> = new Map();
export const knowCarriers = (lines: ReadonlyMap<number, Line['id']>): void => { known = lines; };

/** What one can do with a vehicle, behind its name in the address. */
const doingWith = (word: string | undefined): Partial<Address> => (word === 'look' ? { isLook: true } : word === 'diary' ? { isDiary: true } : word === 'care' ? { isCare: true } : word === 'book' ? { isBook: true } : word === 'load' ? { isLoad: true } : {});

/** Until 1 January 2027, trains, planes and boats had a place of their own. Whoever still has such an address gets to where they are now. */
function movedFrom(path: string): string {
  const [lines, first, second, ...rest] = path.split('/').filter(Boolean);
  if (lines !== 'lines') return path;
  const word = wordOfLine(first && kindOfLine(first) ? first : 'rail');
  if (second === 'crew') return '/people';
  return number(second) === undefined ? `/freight/${word}` : ['/trucks', `${word}-${second}`, ...rest].join('/');
}
const number = (text: string | null | undefined) => (text && /^\d+$/.test(text) ? Number(text) : undefined);

/** The trip on the road, a next load by its number, or an empty drive by its step. */
const blockIn = (text: string | null): BlockId | undefined => (text === 'now' ? 'now' : text && /^step-[\w-]+$/.test(text) ? (text as BlockId) : number(text));

/** Reads an address like "/freight/12?truck=3". What it does not know, it leaves out. */
export function parseAddress(text: string): Address {
  const [asked = '', query] = text.split('?');
  const path = movedFrom(asked);
  const [name, first, second] = path.split('/').filter(Boolean);
  const panel = [...panels, 'admin' as const].find((p) => p === name) ?? 'home';
  const more = new URLSearchParams(query);
  const found: Address = { panel };
  if (panel === 'freight' || panel === 'board') {
    if (panel === 'freight' && first === 'empty') Object.assign(found, { isEmpty: true, city: second });
    else if (panel === 'freight' && lineIn(first)) Object.assign(found, { line: lineIn(first), order: number(second) });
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
    else if (first === 'used') {
      // Trains, planes and boats have numbers of their own, so their word belongs to it: /trucks/used/train-5
      const [, word, id] = /^([a-z]+\d*)-(\d+)$/.exec(second ?? '') ?? [];
      Object.assign(found, { isUsed: true, ...(lineIn(word) ? { line: lineIn(word), ad: number(id) } : { ad: number(second) }) });
    }
    else if (first === 'barn') {
      const [, word, id] = /^([a-z]+\d*)-(\d+)$/.exec(second ?? '') ?? [];
      Object.assign(found, lineIn(word) ? { line: lineIn(word), find: number(id) } : { find: number(second) });
    }
    else if (first === 'trailer') found.trailer = number(second);
    else if (first === 'care') found.isCare = true;
    else if (first === 'car') Object.assign(found, { isCar: true, isLook: second === 'look' || undefined });
    else {
      const [, word, id] = /^([a-z]+\d*)-(\d+)$/.exec(first ?? '') ?? [];
      const line = lineIn(word);
      if (line) Object.assign(found, { line, carrier: Number(id), ...doingWith(second) });
      else found.truck = number(first);
      // A truck is not loaded here, but from the freight.
      if (found.truck !== undefined && second !== 'load') Object.assign(found, doingWith(second));
    }
  }
  if (panel === 'people') Object.assign(found, first === 'interview' ? { isInterview: true, job: roles.find((r) => r === second) } : { driver: number(first), member: number(/^crew-(\d+)$/.exec(first ?? '')?.[1]) });
  if (panel === 'map') Object.assign(found, { city: first, truck: first ? undefined : number(more.get('truck')), trouble: first || more.has('truck') ? undefined : number(more.get('trouble')) });
  if (panel === 'map' && found.city === undefined && found.truck === undefined && found.trouble === undefined) {
    const site = more.get('site') || undefined;
    Object.assign(found, more.get('place') ? { place: more.get('place') } : more.get('border') ? { border: more.get('border') } : more.has('closed') ? { closed: number(more.get('closed')) } : more.has('radio') ? { radio: number(more.get('radio')) }
      
      : more.has('call') ? { call: number(more.get('call')) } : more.has('service') ? { service: number(more.get('service')) }
      : more.get('land') ? { landIn: more.get('land'), site } : number(more.get('move')) !== undefined ? { moves: number(more.get('move')), site } : { yard: number(more.get('yard')) });
  }
  if (panel === 'map' && Object.values(found).filter((v) => v !== undefined).length === 1) Object.assign(found, more.has('others') ? { isOthers: true } : more.get('water') ? { water: more.get('water'), carrier: number(more.get('carrier')), needs: number(more.get('needs')) } : more.get('ship') ? { ship: more.get('ship') } : more.get('other') ? { other: more.get('other') } : { carrier: number(more.get('carrier')) });
  if (panel === 'map' && (found.truck !== undefined || found.carrier !== undefined || found.other !== undefined) && more.has('ride')) found.isRide = true;
  if (panel === 'map' && more.has('car')) Object.assign(found, { isCar: true, to: /^-?[\d.]+,-?[\d.]+$/.test(more.get('to') ?? '') ? more.get('to') : undefined });
  if (panel === 'map' && more.has('flat') && Object.values(found).filter((v) => v !== undefined).length === 1) found.flat = 'living';
  if (panel === 'map' && more.has('roads')) found.isRoads = true;
  if (panel === 'map' && more.has('badges')) found.isBadges = true;
  if (panel === 'trips') Object.assign(found, first === 'film' ? { film: number(second) } : first === 'records' ? { isRecords: true } : { trip: number(first) });
  if (panel === 'notebook') Object.assign(found, first === 'fuel' ? { isFuel: true } : first === 'roads' ? { isRoads: true } : first === 'badges' ? { isBadges: true } : first === 'album' ? { isAlbum: true } : first === 'seen' ? { isSeen: true } : first === 'cards' ? { isCards: true, card: second } : { city: first });
  if (panel === 'home') {
    if (more.has('visit')) Object.assign(found, { visit: number(more.get('visit')) });
    else if (more.has('land')) found.isLand = true;
    else if (more.has('decor')) Object.assign(found, { isDecor: true, slot: more.get('decor') || undefined });
    else found.plot = number(more.get('plot'));
    if (more.get('stop') && found.visit === undefined) Object.assign(found, { stop: more.get('stop'), line: kindOfLine(more.get('line') ?? '') && more.get('line')!, spot: found.isDecor ? undefined : more.get('spot') || undefined, plot: undefined });
    else found.yard = number(more.get('yard'));
    if (more.has('flat') && found.visit === undefined) Object.assign(found, { flat: flatRooms.find((r) => r === more.get('flat')) ?? 'living', isWage: !found.isDecor && more.has('wage') ? true : undefined, plot: undefined, yard: undefined, stop: undefined, spot: undefined, isLand: undefined });
  }
  if (panel === 'admin') Object.assign(found, { part: adminParts.slice(1).find((p) => p === first), player: first === 'players' ? number(second) : undefined });
  if (more.has('messages')) found.isMessages = true;
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as unknown as Address;
}

export function formatAddress({ panel, offer, isEmpty, city, truck, trailer, block, isLook, isDiary, isCare, isBook, isDealer, model, isUsed, ad, find, driver, isInterview, trip, film, isRecords, from, vehicle, trouble, border, closed, radio, place, isCards, card, isRoads, isBadges, isAlbum, isFuel, isRide, isPlan, isMessages, part, player, plot, yard, isDecor, slot, isLand, visit, landIn, moves, site, call, service, fetch, line, order, carrier, isLoad, member, job, stop, spot, isCar, to, isSeen, other, isOthers, water, needs, flat, isWage, ship }: Address): string {
  const own = panel === 'trucks' && carrier !== undefined ? `${wordOfLine(line ?? known.get(carrier) ?? 'rail')}-${carrier}` : panel === 'freight' && line ? wordOfLine(line) : member !== undefined ? `crew-${member}` : undefined;
  const word = isSeen ? 'seen' : isCar && panel === 'trucks' ? 'car' : isFuel ? 'fuel' : isAlbum ? 'album' : isBadges && panel === 'notebook' ? 'badges' : isCards ? 'cards' : isRoads && panel === 'notebook' ? 'roads' : isEmpty ? 'empty' : isDealer ? 'dealer' : isUsed ? 'used' : find !== undefined ? 'barn' : isInterview ? 'interview' : film !== undefined ? 'film' : isRecords ? 'records' : trailer !== undefined ? 'trailer' : undefined;
  const first = own ?? part ?? word ?? offer ?? trip ?? driver ?? (panel === 'trucks' ? truck : undefined);
  const path = [panel === 'home' ? '' : panel, first, order, job, city, player, card, model, isUsed && line && ad !== undefined ? `${wordOfLine(line)}-${ad}` : ad, line && find !== undefined ? `${wordOfLine(line)}-${find}` : find, film, trailer, isLook ? 'look' : isDiary ? 'diary' : isBook ? 'book' : isCare ? 'care' : isLoad ? 'load' : undefined].filter((p) => p !== undefined).join('/');
  const more = new URLSearchParams();
  if (truck !== undefined && panel !== 'trucks') more.set('truck', String(truck));
  if (water !== undefined) more.set('water', water);
  if (carrier !== undefined && panel === 'map') more.set('carrier', String(carrier));
  if (needs !== undefined) more.set('needs', String(needs));
  if (visit !== undefined) more.set('visit', String(visit));
  if (yard !== undefined) more.set('yard', String(yard));
  if (plot !== undefined) more.set('plot', String(plot));
  if (stop !== undefined) more.set('stop', stop);
  if (stop !== undefined && line !== undefined && panel === 'home') more.set('line', line);
  if (spot !== undefined) more.set('spot', spot);
  if (flat !== undefined && flat !== 'living') more.set('flat', flat);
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
  if (to !== undefined) more.set('to', to);
  if (other !== undefined) more.set('other', other);
  if (ship !== undefined) more.set('ship', ship);
  const query = [flat === 'living' && 'flat', isCar && panel === 'map' && 'car', more.toString().replaceAll('%2C', ','), isDecor && slot === undefined && 'decor', isWage && 'wage', isLand && 'land', isOthers && 'others', isRide && 'ride', isPlan && 'plan', isRoads && panel === 'map' && 'roads', isBadges && panel === 'map' && 'badges', isMessages && 'messages'].filter(Boolean).join('&');
  return `/${path}${query && `?${query}`}`;
}

/** What is chosen in a panel, as one word, or null. The truck for a trip is only a detail of the plan. */
export function choiceOf({ panel, offer, isEmpty, city, truck, trailer, block, isLook, isDiary, isCare, isBook, isDealer, model, isUsed, ad, find, driver, isInterview, trip, film, isRecords, trouble, border, closed, radio, place, isCards, card, isRoads, isBadges, isAlbum, isFuel, isRide, player, plot, yard, isDecor, slot, isLand, visit, landIn, moves, call, service, line, order, carrier, isLoad, member, job, spot, isCar, isSeen, other, isOthers, water, isWage, flat, ship }: Address): string | null {
  if (isCar) return isLook ? 'look-car' : 'car';
  if (isSeen) return 'seen';
  if (other !== undefined) return isRide ? `ride-other-${other}` : `other-${other}`;
  if (isOthers) return 'others';
  if (ship !== undefined) return `ship-${ship}`;
  if (water !== undefined) return `water-${water}`;
  if (order !== undefined) return `order-${order}`;
  if (member !== undefined) return `member-${member}`;
  if (carrier !== undefined) return isRide ? `ride-carrier-${carrier}` : isLoad ? `load-${carrier}` : isLook ? `look-${carrier}` : isCare ? `care-${carrier}` : isDiary ? `diary-${carrier}` : isBook ? `book-${carrier}` : `carrier-${carrier}`;
  if (visit !== undefined) return `visit-${visit}`;
  if (isLand) return 'land';
  if (slot !== undefined) return `slot-${slot}`;
  if (isDecor) return 'decor';
  if (isWage) return 'wage';
  if (plot !== undefined) return `plot-${plot}`;
  if (spot !== undefined) return `spot-${spot}`;
  if (player !== undefined) return `player-${player}`;
  if (offer !== undefined) return `offer-${offer}`;
  if (block !== undefined) return `block-${truck}-${block}`;
  if (city !== undefined) return `city-${city}`;
  if (isEmpty) return 'empty';
  if (isDealer) return model === undefined ? 'dealer' : `model-${model}`;
  if (isUsed) return ad === undefined ? 'used' : line ? `ad-${wordOfLine(line)}-${ad}` : `ad-${ad}`;
  if (find !== undefined) return line ? `find-${wordOfLine(line)}-${find}` : `find-${find}`;
  if (isInterview) return job === undefined ? 'interview' : `interview-${job}`;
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
  if (panel === 'map' && flat) return 'flat';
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
export function above({ panel, yard, visit, slot, isEmpty, city, truck, isLook, isRide, isDealer, model, isUsed, ad, card, from, vehicle, part, line, carrier, isLoad, isCare, isDiary, isBook, stop, isCar, flat }: Address): Address {
  const keepsCarrier = panel === 'trucks' && carrier !== undefined && (isLoad || isLook || isCare || isDiary || isBook);
  return { panel, ...(isCar && panel === 'trucks' && isLook && { isCar }), ...(line && (panel === 'freight' || keepsCarrier) && { line }), ...(keepsCarrier && { carrier }), ...(yard !== undefined && panel === 'home' && visit === undefined && { yard }), ...(stop !== undefined && { stop, ...(line && panel === 'home' && { line }) }), ...(flat && panel === 'home' && { flat }), ...(slot !== undefined && { isDecor: true }), ...(part && { part }), ...(isEmpty && city !== undefined && { isEmpty }), ...(isDealer && model !== undefined && { isDealer }), ...(isUsed && (ad === undefined ? { isDealer: true } : { isUsed })), ...(card !== undefined && { isCards: true }), ...((isLook || isRide) && truck !== undefined && { truck }), ...(from !== undefined && { from }), ...(vehicle && { vehicle }) };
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
