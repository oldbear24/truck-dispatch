import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Cb, CbLine } from './api';
import { CbLines, Choices } from './CbRadio';
import { answerFor, linesAt, listeningIn, mostFor, pauseUntil, staysFor, waitOf } from './lines';
import { thankedText } from './Thanked';

const now = 1_000_000;
const line = (id: string, at: number, kind: CbLine['from']['kind'] = 'driver'): CbLine => ({ id, at, from: { kind, name: `Name ${id}`, plate: null }, text: `Text ${id}` });
const cb: Cb = { lines: [], nextAt: now + 30_000, say: [{ id: 'thanks', text: 'Thank you, colleague!', canSay: true }, { id: 'jam', text: 'Careful, traffic jam behind me!', canSay: false }], sayAt: null, thanked: 0 };

describe('the lines of the CB radio', () => {
  const ids = (lines: CbLine[], at = now, hasPlayers = true, count = 3) => linesAt(lines, at, { hasPlayers, count }).map((l) => l.id);

  it('are never more than three, and the newest stay', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => line(id, now - 5000 + i * 1000));
    expect([ids(five), ids(five, now, true, 2)]).toEqual([['c', 'd', 'e'], ['d', 'e']]);
    expect([mostFor(false, false), mostFor(false, true), mostFor(true, false), mostFor(true, true)]).toEqual([3, 3, 2, 1]);
  });

  it('come when they are said, and go after a while', () => {
    const answer = line('later', now + 4000);
    expect([ids([answer]), ids([answer], now + 4000), ids([answer], now + 4000 + staysFor)]).toEqual([[], ['later'], []]);
  });

  it('leave out other players if one does not want to read them, and never the own words', () => {
    expect(ids([line('a', now, 'company'), line('b', now, 'own'), line('c', now)], now, false)).toEqual(['b', 'c']);
  });

  it('of another vehicle are not shown', () => {
    expect([answerFor({ vehicle: 1, cb }, 1), answerFor({ vehicle: 1, cb }, 2), answerFor(null, 1)]).toEqual([cb, null, null]);
  });

  it('are read by a screen reader without an alarm', () => {
    const html = renderToStaticMarkup(<CbLines lines={[line('a', now)]} />);
    expect(html).toMatch(/role="log" aria-live="polite".*Name a.*Text a/s);
  });
});

describe('listening and talking', () => {
  it('begins without a noise, and remembers what the player wants', () => {
    expect([null, 'on', 'quiet', 'off', 'loud'].map(listeningIn)).toEqual(['quiet', 'on', 'quiet', 'off', 'quiet']);
  });

  it('asks when the server has said it, but not all the time and not never', () => {
    expect([pauseUntil(now + 25_000, now), pauseUntil(now - 9_000, now), pauseUntil(now + 9_000_000, now), pauseUntil(null, now)]).toEqual([25_000, 5_000, 60_000, null]);
  });

  it('is possible once in a minute', () => {
    expect([waitOf(null, now), waitOf(now - 1, now), waitOf(now + 12_100, now)]).toEqual([0, 0, 13]);
  });

  const html = (more: Partial<Cb>, listening: 'quiet' | 'off' = 'quiet') => renderToStaticMarkup(<Choices cb={{ ...cb, ...more }} listening={listening} onListen={() => {}} hasPlayers onPlayers={() => {}} tick={now} onSay={async () => {}} onSaid={() => {}} />);
  it('shows a warning that is not true here, but nobody can press it', () => {
    expect(html({})).toMatch(/really there.*aria-disabled="false">Thank you, colleague!.*aria-disabled="true">Careful, traffic jam behind me!/s);
    expect(html({ sayAt: now + 40_000 })).toMatch(/talk again in 40 s.*aria-disabled="true">Thank you, colleague!/s);
  });

  it('has only the switch when it is off', () => {
    expect(html({}, 'off')).not.toMatch(/Thank you|other players/);
    expect(html({}, 'off')).toMatch(/On.*Quiet.*Off/s);
  });

  it('counts the thanks in the notebook', () => expect([thankedText(1), thankedText(12)]).toEqual(['On the CB radio, drivers have thanked you for 1 warning.', 'On the CB radio, drivers have thanked you for 12 warnings.']));
});
