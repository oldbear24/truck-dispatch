import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Applicant, City, People } from '../api';
import { Cities } from '../cities';
import { Interview } from './Interview';

const applicant = (id: number, name: string, age: number, words: string): Applicant => ({ id, name, age, face: id, homeCity: 'brno', wagePerHour: 1250, words });
const waiting = [applicant(1, 'Marta', 52, 'I never hurry.'), applicant(2, 'Radek', 24, 'I learn fast!'), applicant(3, 'Helga', 41, 'I go anywhere.')];
const people = (o: Partial<People> = {}): People => ({ drivers: [], advert: { price: 20_000, canPlace: true, why: null }, applicants: waiting, applicantsUntil: null, ...o });
const page = (p: People, balance: number, now = waiting, vehicles = 2) => renderToStaticMarkup(
  <Cities value={new Map([['brno', { id: 'brno', name: 'Brno' } as City]])}>
    <Interview people={p} waiting={now} vehicles={vehicles} balance={balance} speed={4} onReload={() => {}} onHired={() => {}} />
  </Cities>,
);
const textOf = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the job interview', () => {
  const text = textOf(page(people(), 100_000));

  it('shows who is there, in their own words', () => {
    for (const { name, words } of waiting) {
      expect(text).toContain(name);
      expect(text).toContain(words);
    }
  });

  it('says once for all that nobody tells everything, and has no number besides the age and the wage', () => {
    expect(text.match(/not everything/g)).toHaveLength(1);
    expect(text.match(/\d+(\.\d+)?/g)).toEqual(['52', '12.50', '24', '12.50', '41', '12.50']);
  });

  it('hires nobody when there is no room for one more', () => {
    expect(textOf(page(people({ drivers: [{}, {}, {}] as People['drivers'] }), 100_000))).toContain('more drivers than vehicles');
  });
});

describe('the job advert', () => {
  it('shows its price and what is left', () => {
    const text = textOf(page(people(), 100_000, []));
    expect(text).toMatch(/Job advert €200 Left in the bank €800/);
    expect(text).not.toContain('You need');
  });

  it('says why it is not possible', () => {
    expect(textOf(page(people(), 5_000, []))).toMatch(/You need €150 more\. .*In the bank now €50/);
    const full = people({ advert: { price: 20_000, canPlace: false, why: 'you have more drivers than vehicles already' } });
    expect(textOf(page(full, 100_000, []))).toContain('You have more drivers than vehicles already.');
  });
});
