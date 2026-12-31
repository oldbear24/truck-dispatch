import { describe, expect, it, vi } from 'vitest';
import { type Draft, DraftFails, type DraftStep, type DraftStepView, Outdated, Refused, Unclear } from '../api';
import { DraftDesk, type DraftServer } from './desk';

const load = (freightId: number): DraftStep => ({ kind: 'load', freightId });
const view = (step: DraftStep, state: DraftStepView['state'] = 'ok') => ({ ...step, state, why: state === 'ok' ? null : 'no', plan: state === 'gone' ? null : { income: 100 * ('freightId' in step ? step.freightId : 0) }, time: null }) as unknown as DraftStepView;
const draftOf = (version: number, steps: DraftStepView[]) => ({ truckId: 7, version, steps, why: null, booked: 0, room: 3 }) as unknown as Draft;
/** Everything that was asked and has no answer yet. */
const later = <T,>() => { let ok!: (v: T) => void, no!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { ok = a; no = b; }); return { promise, ok, no }; };
const settle = () => new Promise((r) => setTimeout(r));

/** A server that keeps one draft, as the real one does: it refuses an old version, and books all or nothing. */
function world(steps: DraftStep[] = [], states: Record<number, DraftStepView['state']> = {}) {
  let [version, stored] = [1, steps];
  const seen = () => draftOf(version, stored.map((s) => view(s, s.kind === 'load' ? states[s.freightId] : 'ok')));
  const other = (to: DraftStep[]) => { version++; stored = to; };
  const server = {
    get: vi.fn(async () => seen()),
    save: vi.fn(async (_: number, v: number, to: readonly DraftStep[]) => {
      if (v !== version) throw new Outdated('This draft was changed on another page, look at it again.');
      other([...to]);
      return seen();
    }),
    book: vi.fn(async (d: Draft, _key: string): Promise<unknown> => {
      if (d.version !== version) throw new Outdated('This draft was changed on another page, look at it again.');
      if (seen().steps.some((s) => s.state !== 'ok')) throw new DraftFails('Nothing was booked, because of step 1: this freight is no longer available.', seen());
      other([]);
      return {};
    }),
  };
  const heard: number[] = [];
  const desk = new DraftDesk(7, (d) => heard.push(d.version), server as DraftServer);
  const ids = () => desk.now().items.map(({ step }) => (step.kind === 'load' ? step.freightId : step.kind));
  return { desk, server, heard, ids, other, states, stored: () => stored };
}

describe('the draft on the page', () => {
  it('sends every change with the version that it has seen last', async () => {
    const { desk, server, ids, heard } = world([load(1)]);
    await desk.load();
    desk.add([load(2)]);
    expect(ids()).toEqual([1, 2]);
    expect(desk.now().isBusy).toBe(true);
    await settle();
    desk.add([load(3)]);
    await settle();
    expect(server.save.mock.calls.map(([, v, s]) => [v, s.length])).toEqual([[1, 2], [2, 3]]);
    expect(desk.now()).toMatchObject({ isBusy: false, note: null, error: null, draft: { version: 3 } });
    expect(heard).toEqual([1, 2, 3]);
  });

  it('sends only the last state while an answer is on its way, one after the other', async () => {
    const { desk, server, ids } = world();
    await desk.load();
    const answer = later<void>();
    const save = server.save.getMockImplementation()!;
    server.save.mockImplementationOnce(async (...a) => { await answer.promise; return save(...a); });
    desk.add([load(1)]);
    desk.add([load(2)]);
    desk.move(desk.now().items[1]!.key, 0);
    expect(server.save).toHaveBeenCalledTimes(1);
    answer.ok();
    await settle();
    // The first answer was for one step, and never took the others back.
    expect(server.save.mock.calls.map(([, v, s]) => [v, s.map((x) => 'freightId' in x && x.freightId)])).toEqual([[1, [1]], [2, [2, 1]]]);
    expect(ids()).toEqual([2, 1]);
  });

  it('keeps the key of a step that moves, and moves nothing that is not there', async () => {
    const { desk, ids } = world([load(1), load(2), load(3)]);
    await desk.load();
    const [first, , third] = desk.now().items.map((i) => i.key);
    desk.move(first!, 2);
    await settle();
    expect(ids()).toEqual([2, 3, 1]);
    expect(desk.now().items[2]!.key).toBe(first);
    desk.move(-1, 0);
    await settle();
    expect(ids()).toEqual([2, 3, 1]);
    desk.remove(third!);
    desk.replace(first!, { kind: 'drive', to: 'kiel' });
    await settle();
    expect(ids()).toEqual([2, 'drive']);
  });

  it('shows what another page has made of it, and says so', async () => {
    const { desk, ids, other, stored } = world([load(1)]);
    await desk.load();
    other([load(8), load(9)]);
    desk.add([load(2)]);
    await settle();
    expect(ids()).toEqual([8, 9]);
    expect(desk.now()).toMatchObject({ isBusy: false, note: 'This draft was changed on another page, look at it again.' });
    // The next change starts from the new version, so it works, and the message goes.
    desk.add([load(2)]);
    expect(desk.now().note).toBeNull();
    await settle();
    expect(stored()).toEqual([expect.objectContaining(load(8)), expect.objectContaining(load(9)), load(2)]);
  });

  it('takes no change of the player back with an answer that comes too late', async () => {
    const { desk, server, ids } = world([load(1)]);
    await desk.load();
    const old = later<Draft>();
    server.get.mockReturnValueOnce(old.promise);
    const loading = desk.load();
    desk.add([load(2)]);
    await settle();
    old.ok(draftOf(1, [view(load(1))]));
    await loading;
    expect(ids()).toEqual([1, 2]);
  });

  it('is read again when the live connection knows a newer one, but not after an own change', async () => {
    const { desk, server, ids, other } = world([load(1)]);
    await desk.load();
    desk.add([load(2)]);
    desk.heard(2);
    await settle();
    desk.heard(2);
    expect(server.get).toHaveBeenCalledTimes(1);
    other([load(9)]);
    desk.heard(3);
    await settle();
    expect(ids()).toEqual([9]);
  });

  it('says what it could not do without the server, and shows the last draft', async () => {
    const { desk, server } = world([load(1)]);
    await desk.load();
    server.get.mockRejectedValueOnce(new Unclear('The server cannot be reached.'));
    await desk.load();
    expect(desk.now()).toMatchObject({ error: { message: 'The server cannot be reached.' }, draft: { version: 1 } });
    await desk.load();
    expect(desk.now().error).toBeNull();
  });
});

describe('booking a draft', () => {
  it('leaves an empty one behind', async () => {
    const { desk, ids } = world([load(1)]);
    await desk.load();
    expect(await desk.book()).toBe(true);
    expect(ids()).toEqual([]);
    expect(desk.now()).toMatchObject({ isBooking: false, note: null, draft: { version: 2 } });
  });

  it('shows the new draft from the answer if a load is gone, and takes it out with one click', async () => {
    const { desk, server, states, ids } = world([load(1), load(2), load(3)]);
    await desk.load();
    [states[1], states[3]] = ['gone', 'tooMany'];
    expect(await desk.book()).toBe(false);
    expect(desk.now().note).toMatch(/because of step 1/);
    expect(desk.now().items.map((i) => i.view?.state)).toEqual(['gone', 'ok', 'tooMany']);
    expect(server.get).toHaveBeenCalledTimes(1);
    desk.clean();
    expect(desk.now().note).toBeNull();
    // Nobody books numbers that he has not seen.
    expect(await desk.book()).toBe(false);
    expect(server.book).toHaveBeenCalledTimes(1);
    await settle();
    expect(ids()).toEqual([2]);
    expect(await desk.book()).toBe(true);
  });

  it('gets the draft again if another page has changed it', async () => {
    const { desk, ids, other, stored } = world([load(1)]);
    await desk.load();
    other([load(5)]);
    expect(await desk.book()).toBe(false);
    expect(ids()).toEqual([5]);
    expect(stored()).toEqual([load(5)]);
    expect(desk.now().note).toMatch(/another page/);
  });

  it('uses the same key when an answer was lost, and a new one after a refusal', async () => {
    const { desk, server, states } = world([load(1)]);
    await desk.load();
    server.book.mockRejectedValueOnce(new Unclear('No answer.'));
    expect(await desk.book()).toBe(false);
    states[1] = 'gone';
    await desk.book();
    states[1] = 'ok';
    await desk.book();
    const [a, b, c] = server.book.mock.calls.map(([, key]) => key);
    expect(a).toBe(b);
    expect(c).not.toBe(b);
  });

  it('happens once, and nothing can be changed meanwhile', async () => {
    const { desk, server, ids } = world([load(1)]);
    await desk.load();
    const answer = later<unknown>();
    server.book.mockReturnValueOnce(answer.promise);
    const first = desk.book();
    expect(await desk.book()).toBe(false);
    desk.add([load(2)]);
    expect(ids()).toEqual([1]);
    answer.no(new Refused('No.'));
    expect(await first).toBe(false);
    expect([server.book.mock.calls.length, server.save.mock.calls.length]).toEqual([1, 0]);
    expect(desk.now()).toMatchObject({ isBooking: false, note: 'No.' });
  });

  it('is not undone by a slow answer from before', async () => {
    const { desk, server, ids } = world([load(1)]);
    await desk.load();
    const old = later<Draft>();
    server.get.mockReturnValueOnce(old.promise);
    const loading = desk.load();
    await desk.book();
    old.ok(draftOf(1, [view(load(1))]));
    await loading;
    expect(ids()).toEqual([]);
  });
});
