import type { AnswerId, DriverMessage, Option } from '../api';
import { reasonName } from '../fuel/closed';
import { clock, duration, money } from '../format';
import type { Message } from '../Messages';
import { brokenText, troubleName } from '../road/causes';

/** The server closes a message a moment later than its time runs out here. */
export const isWaiting = (m: Pick<DriverMessage, 'isOpen' | 'until'>, now: number) => m.isOpen && now < m.until;

/** Those that wait for an answer come first, the most urgent one on top. Then the newest. */
export const inOrder = (list: DriverMessage[], now: number): DriverMessage[] =>
  list.toSorted((a, b) => Number(isWaiting(b, now)) - Number(isWaiting(a, now)) || (isWaiting(a, now) ? a.until - b.until : b.id - a.id));

/** What the player has not been asked yet, the oldest first. A message can come first, and get its question a moment later, when there is another road. */
export const newQuestions = (list: DriverMessage[], known: ReadonlySet<number>): DriverMessage[] => list.filter((m) => m.isOpen && !known.has(m.id)).reverse();

/** "Božena has a flat tyre", "Traffic jam ahead of Božena" */
export function headline({ kind, cause, truckName, near }: Pick<DriverMessage, 'kind' | 'cause' | 'truckName' | 'near'>): string {
  switch (kind) {
    case 'too_heavy': return `${truckName} is too heavy`;
    case 'breakdown': return `${truckName} has ${brokenText(cause)}`;
    case 'postcard': return `A postcard from ${near}`;
    case 'closed': return `${reasonName(cause)} at a stop of ${truckName}`;
    default: return `${troubleName(cause)} ahead of ${truckName}`;
  }
}

export const answerName: Record<AnswerId, string> = { quick: 'Quick service truck', cheap: 'Cheap service truck', own: 'Your own service truck', neighbour: 'Help from another company', wait: 'Wait', around: 'Take another road' };
/** For a truck that is too heavy, the same answers mean another truck that takes what is too much. And nobody waits for a check that may be gone. */
const otherNames: Partial<Record<DriverMessage['kind'], Partial<Record<AnswerId, string>>>> = {
  too_heavy: { quick: 'A truck that comes soon', cheap: 'A cheaper truck, later' }, radio: { wait: 'Drive on' },
};
export const nameOfAnswer = (kind: DriverMessage['kind'], id: AnswerId) => otherNames[kind]?.[id] ?? answerName[id] ?? id;

/** The same for one option, with the name of the service truck or of the company that sends it. */
export function nameOfOption(kind: DriverMessage['kind'], { id, serviceTruck }: Pick<Option, 'id' | 'serviceTruck'>, companyName: (id: number) => string | undefined): string {
  const company = id === 'neighbour' && serviceTruck ? companyName(serviceTruck.companyId) : undefined;
  return id === 'own' && serviceTruck ? `${serviceTruck.name} from your yard` : company ? `Help from ${company}` : nameOfAnswer(kind, id);
}

/** What is best about each option: who is there first, and who costs least. Nothing when all are the same, or when nobody knows what comes. */
export function strengthsOf(kind: DriverMessage['kind'], options: readonly Option[]): Map<AnswerId, string> {
  if (kind === 'radio') return new Map();
  const best = (of: (o: Option) => number) => {
    const least = Math.min(...options.map(of));
    const list = options.filter((o) => of(o) === least);
    return new Set(list.length < options.length ? list.map((o) => o.id) : []);
  };
  const [soonest, cheapest] = [best((o) => o.arrivesAt), best((o) => o.price)];
  return new Map(options.flatMap(({ id }): [AnswerId, string][] => {
    const text = [soonest.has(id) && 'soonest', cheapest.has(id) && 'cheapest'].filter(Boolean).join(' and ');
    return text ? [[id, text.charAt(0).toUpperCase() + text.slice(1)]] : [];
  }));
}

/** What somebody should know before the answer to a warning. Null for all other messages. */
export const radioText = ({ kind }: Pick<DriverMessage, 'kind'>) => (kind === 'radio' ? 'The police may be gone before your truck gets there. Nobody knows. The numbers below do not count a fine.' : null);

/** What the police wanted. It is in the costs of the trip, so nobody pays it here. Null for all other messages. */
export const fineText = ({ fine }: Pick<DriverMessage, 'fine'>) => (fine ? `The fine is ${money(fine)}, and the numbers below count it already. Now another truck has to take what is too much. The customer still pays in full.` : null);

/** How long the player can think, and what happens without an answer. */
export function timeText({ kind, until, options }: Pick<DriverMessage, 'kind' | 'until' | 'options'>, now: number): string {
  const time = `You have ${duration(until - now)} to answer, until ${clock(until)}.`;
  if (kind === 'too_heavy') return `${time} After that, the cheaper truck comes by itself.`;
  if (kind === 'radio') return options.some((o) => o.id === 'around') ? `${time} After that, the truck drives on.` : 'There is no other road, so the truck drives on.';
  if (kind === 'breakdown') return `${time} After that, the cheap service truck comes by itself.`;
  return options.some((o) => o.id === 'around') ? `${time} After that, there is no way around it, and the truck waits.` : `There is no other road, so the truck has to wait.`;
}

/** What an answer does to the trip. */
export const optionText = ({ arrivesAt, isLate, profit, ferryAt }: Option) => ({
  /** Another answer can mean another ferry, and that is a whole day. */
  ...(ferryAt && { ferry: `It takes the ferry at ${clock(ferryAt)}` }),
  arrives: `Arrives ${clock(arrivesAt)}${isLate === null ? '' : isLate ? ', late' : ', in time'}`,
  earns: profit < 0 ? `The trip loses ${money(-profit)}` : `The trip earns ${money(profit)}`,
});

/** What was decided in the end. */
export function decidedText({ kind, cause = '', answer, hasWay }: Pick<DriverMessage, 'kind' | 'answer' | 'hasWay'> & { cause?: string }, chosen?: Option, chosenName?: string): string {
  if (kind === 'closed') return `${reasonName(cause)}. There is nothing to decide.`;
  if (answer) {
    const name = nameOfAnswer(kind, answer);
    return `Decided: ${chosenName ?? `${name.charAt(0).toLowerCase()}${name.slice(1)}`}${chosen?.price ? `, ${money(chosen.price)}` : ''}`;
  }
  if (kind === 'too_heavy') return 'Nobody answered, so the cheaper truck came';
  if (kind === 'breakdown') return 'Nobody answered, so the cheap service truck came';
  if (kind === 'radio') return hasWay ? 'Nobody answered, so the truck drives on' : 'There is no other road, so the truck drives on';
  return hasWay ? 'Nobody answered, so the truck waits there' : 'There is no other road, so the truck waits there';
}

/** For the button in the head of the page. */
export function countText(open: number, unread: number): string {
  const more = [open > 0 && `${open} ${open === 1 ? 'needs' : 'need'} an answer`, unread > 0 && `${unread} new`].filter(Boolean);
  return ['Messages of your drivers', ...more].join(', ');
}

/** The short message that appears above every panel. */
export const newMessageText = (m: DriverMessage): Omit<Message, 'id'> => ({ truck: m.truckId, title: headline(m), detail: m.text, isBad: true, links: [{ text: 'Answer', to: 'messages' }] });
