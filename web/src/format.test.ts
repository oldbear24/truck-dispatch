import { expect, it } from 'vitest';
import { exactMoney, money, moneyChange } from './format';

it('writes whole euros for reading at a glance', () => {
  expect([104_000, 1_000_050, 0, -29_250, -40].map(money)).toEqual(['€1,040', '€10,001', '€0', '−€293', '€0']);
});

it('writes cents where numbers add up', () => {
  expect([104_000, 160.4, -29_250].map(exactMoney)).toEqual(['€1,040.00', '€1.60', '−€292.50']);
});

it('marks gains and losses by sign', () => {
  expect([104_000, -29_250, 0].map(moneyChange)).toEqual(['+€1,040.00', '−€292.50', '€0.00']);
});
