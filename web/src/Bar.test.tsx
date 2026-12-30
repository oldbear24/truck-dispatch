import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { panels } from './address';
import { Bar, switchesIn } from './Bar';

describe('the switches in the bar', () => {
  it('are all there when they fit, and otherwise leave room for the one with the others', () => {
    expect(switchesIn(600, 60, 10)).toBe(10);
    expect(switchesIn(599, 60, 10)).toBe(8);
    expect(switchesIn(599, 60, 9)).toBe(9);
    // Never wider than the room, however narrow that is.
    for (let room = 120; room < 700; room++) {
      const shown = switchesIn(room, 60, 10);
      expect((shown === 10 ? 10 : shown + 1) * 60).toBeLessThanOrEqual(room);
    }
    expect(switchesIn(0, 60, 10)).toBe(1);
  });

  it('show five panels on a phone, and the others with the way out in one', () => {
    const bar = (isPhone: boolean) => renderToStaticMarkup(<Bar panels={[...panels, 'admin']} current="home" news={{}} isPhone={isPhone} before={null} after={null} onSignOut={() => {}} />);
    expect(bar(true).match(/<a /g)).toHaveLength(5);
    expect(bar(true)).toContain('More');
    expect(bar(false).match(/<a /g)).toHaveLength(10);
    expect(bar(false)).toContain('Sign out');
  });
});
