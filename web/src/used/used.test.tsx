import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import { ads, answerTo, findingsOf } from '../dev/fakeUsed';
import { sellers } from '../dev/sellers';
import { AdPage } from './AdPage';
import type { Ad } from './api';
import { columnsFor, lastOffer, offerOf, ownOffer, partsOf, repairsOf, steps, vehicleIn } from './words';

const page = (ad: Ad, balance = 10_000_000) => renderToStaticMarkup(<AdPage ad={ad} balance={balance} speed={4} taken={[]} onChanged={() => {}} onBought={() => {}} />);
const [first] = ads as [Ad];

describe('an ad', () => {
  it('says nothing about hidden parts before the check, and everything afterwards', () => {
    const before = page(first);
    expect(before).toContain('What nobody has told you');
    expect(before).toContain('The dealer would give you');
    expect(before).not.toContain('bad');
    expect(vehicleIn(first).condition).toEqual({ body: first.body });
    const findings = findingsOf(first.id);
    const after = page({ ...first, check: { ...first.check, findings } });
    expect(after).toContain('What the mechanic has found');
    expect(after).toContain('24% <small>bad</small>');
    // What the seller has left out stands on top, with its big price.
    expect(partsOf(findings)[0]).toMatchObject({ part: 'gearbox', defect: 'Worn out by the mountains.', price: 310_000 });
    expect(before).not.toContain('mountains');
    expect(JSON.stringify(ads)).not.toContain('mountains');
    expect(after).toContain('Worn out by the mountains.');
    const { list, price } = repairsOf(findings);
    expect(price).toBe(list.reduce((sum, r) => sum + r.price, 0));
    expect(list.every(({ percent }) => percent < 60)).toBe(true);
  });

  it('says so when there is no hidden defect', () => {
    const honest = ads.find((ad) => ad.seller.name === 'Radim')!;
    const findings = findingsOf(honest.id);
    expect(findings.repairs.every(({ defect }) => defect === null)).toBe(true);
    expect(page({ ...honest, check: { ...honest.check, findings } })).toContain('No big repair. It really is fine.');
    expect(page(honest)).not.toContain('No big repair');
    for (const { mechanic } of sellers) expect(mechanic.words.split(' ').length).toBeLessThanOrEqual(8);
  });

  it('can only be bought with enough money', () => {
    expect(page(first, first.price)).not.toContain('more.');
    expect(page(first, first.price - 10_000)).toContain('You need €100 more.');
  });
});

it('has room for one ad and for many, and one place for the newspaper itself', () => {
  expect([0, 1, 2, 3, 5, 6, 8].map(columnsFor)).toEqual([2, 2, 3, 3, 3, 4, 4]);
});

describe('the talk about the price', () => {
  it('proposes offers that come only from the two numbers that both know', () => {
    for (const { id: _, ...ad } of ads) {
      const offers = steps.map(({ share }) => offerOf(ad.price, null, share));
      expect(offers).toEqual(offers.toSorted((a, b) => b - a));
      expect(offers[0]).toBeLessThan(ad.price);
      // Two sellers who want the same get the same proposals.
      expect(steps.map(({ share }) => offerOf(ad.price, null, share))).toEqual(offers);
    }
    // After an offer, nobody goes back below it.
    for (const { share } of steps) {
      expect(offerOf(2_000_000, 1_700_000, share)).toBeGreaterThan(1_700_000);
      expect(offerOf(2_000_000, 1_700_000, share)).toBeLessThan(2_000_000);
    }
  });

  it('takes an own amount only between the last offer and the price', () => {
    expect(ownOffer('18 500', 2_000_000, null)).toEqual({ cents: 1_850_000 });
    expect(ownOffer('€18,500', 2_000_000, 1_700_000)).toEqual({ cents: 1_850_000 });
    for (const text of ['', 'much', '-5', '0', '20000', '17000']) expect(ownOffer(text, 2_000_000, 1_700_000)).toHaveProperty('why');
  });

  it('ends after three offers, and shows what is possible then', () => {
    let ad: Ad = { ...first, talk: answerTo(first, null) };
    expect(page(ad)).toContain('3 more offers');
    for (let i = 0; i < 3 && ad.talk!.state === 'open'; i++) ad = { ...ad, talk: answerTo(ad, offerOf(ad.talk!.price, lastOffer(ad.talk!), 0.85)) };
    expect(page(ad)).not.toContain('Your own amount');
    const over = { ...first, talk: answerTo({ ...first, talk: answerTo(first, null) }, 100) };
    expect(over.talk.state).toBe('over');
    expect(page(over)).toContain('takes no more offers from you');
    const deal = { ...first, talk: answerTo({ ...first, talk: answerTo(first, null) }, first.price - 5000) };
    expect(page(deal)).toContain('You have agreed on');
  });
});

it('has addresses for the newspaper and each ad', () => {
  for (const text of ['/trucks/used', '/trucks/used/4']) expect(formatAddress(parseAddress(text))).toBe(text);
});
