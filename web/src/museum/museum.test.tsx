import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { museum } from '../dev/fakeUsed';
import { MuseumPart } from './Museum';
import { earnsOf, standName, ticketOf, withExhibit } from './words';

describe('the museum', () => {
  it('adds up what a visitor pays, and an empty one is free', () => {
    expect(ticketOf(museum, [3, null, 4])).toBe(500);
    expect(ticketOf(museum, [null, null, null])).toBe(0);
    expect(earnsOf(museum)).toBe(500 * museum.visitors * museum.billDays);
    const page = renderToStaticMarkup(<MuseumPart yard={1} museum={museum} onChanged={() => {}} />);
    expect(page).toContain('€5.00');
    expect(page).toContain('For Murmel');
    expect(renderToStaticMarkup(<MuseumPart yard={1} museum={{ ...museum, stands: [null] }} onChanged={() => {}} />)).toContain('Nobody pays to see empty stands');
  });

  it('never shows a vehicle twice', () => {
    expect(withExhibit([3, null, 4], 1, 2)).toEqual([3, 2, 4]);
    expect(withExhibit([3, null, 4], 1, 4)).toEqual([3, 4, null]);
    expect(withExhibit([3, 2, 4], 0, 4)).toEqual([4, 2, 3]);
    expect(withExhibit([3, 2, 4], 1, null)).toEqual([3, null, 4]);
  });

  it('has a name for each stand', () => {
    for (const count of [1, 3, 6]) expect(new Set(Array.from({ length: count }, (_, i) => standName(i, count))).size).toBe(count);
  });
});
