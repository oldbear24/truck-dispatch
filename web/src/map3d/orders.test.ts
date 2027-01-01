import { describe, expect, it } from 'vitest';
import { Orders, type Task } from './orders';

const made = (workers: number) => {
  const sent: string[][] = Array.from({ length: workers }, () => []);
  return { sent, orders: new Orders<Task>(workers, (worker, { key }) => sent[worker]!.push(key)) };
};
const at = (key: string, x = 0, y = 0): Task => ({ key, x, y });

describe('the orders for the land', () => {
  it('give each worker two at a time', () => {
    const { orders, sent } = made(3);
    for (const key of ['a', 'b']) { expect(orders.hasRoom(at(key))).toBe(true); orders.tell(at(key)); }
    expect(orders.hasRoom(at('c'))).toBe(false);
    // Another tile has another worker, and that one is free.
    expect(orders.hasRoom(at('d', 1))).toBe(true);
    orders.done('a');
    expect(orders.hasRoom(at('c'))).toBe(true);
    expect(sent).toEqual([['a', 'b'], [], []]);
  });
  it('always send a tile to the same worker', () => {
    const { orders, sent } = made(3);
    for (const key of ['a', 'b', 'c', 'd']) { orders.tell(at(key, 7, 5)); orders.done(key); }
    expect(sent.filter((list) => list.length)).toEqual([['a', 'b', 'c', 'd']]);
  });
  it('keep land for later back until its worker has nothing else to do', () => {
    const { orders, sent } = made(1);
    orders.tell(at('now'));
    for (const key of ['later 1', 'later 2', 'later 3']) orders.tellLater(at(key));
    orders.fill();
    expect(sent[0]).toEqual(['now']);
    expect(orders.size).toBe(1);
    orders.done('now');
    // What one sees now comes first, also if the other land has waited for longer.
    orders.tell(at('new'));
    orders.fill();
    expect(sent[0]).toEqual(['now', 'new']);
    orders.done('new');
    orders.fill();
    expect(sent[0]).toEqual(['now', 'new', 'later 1']);
    expect(orders.hasRoom(at('urgent'))).toBe(true);
  });
  it('give land for later to all workers that are free, and lose none of it', () => {
    const { orders, sent } = made(2);
    for (let i = 0; i < 7; i++) orders.tellLater(at(`${i}`, i));
    orders.fill();
    expect(sent.map((list) => list.length)).toEqual([1, 1]);
    for (let round = 0; round < 7; round++) { for (let i = 0; i < 7; i++) orders.done(`${i}`); orders.fill(); }
    expect(sent.flat().sort()).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(orders.size).toBe(0);
    expect(orders.hasSpare).toBe(false);
  });
  it('send the next wish at once with each answer', () => {
    const { orders, sent } = made(1);
    orders.want(['a', 'b', 'c', 'd'].map((key) => at(key)), 9);
    expect(sent[0]).toEqual(['a', 'b']);
    orders.done('a');
    orders.done('b');
    expect(sent[0]).toEqual(['a', 'b', 'c', 'd']);
  });
  it('forget what was wanted at a place that one has left', () => {
    const { orders, sent } = made(1);
    orders.want(['old 1', 'old 2', 'old 3', 'old 4'].map((key) => at(key)), 9);
    orders.want(['new 1', 'new 2'].map((key) => at(key)), 9);
    for (const key of ['old 1', 'old 2', 'new 1', 'new 2']) orders.done(key);
    expect(sent[0]).toEqual(['old 1', 'old 2', 'new 1', 'new 2']);
    expect(orders.size).toBe(0);
  });
  it('have only few open while the camera moves, and ask for nothing twice', () => {
    const { orders, sent } = made(3);
    const list = ['a', 'b', 'c', 'd'].map((key, i) => at(key, i));
    orders.want(list, 2);
    orders.want(list, 2);
    expect(sent.flat().sort()).toEqual(['a', 'b']);
  });
  it('do not count an answer twice, and none that nobody has asked for', () => {
    const { orders } = made(1);
    orders.tell(at('a'));
    for (const key of ['a', 'a', 'x']) orders.done(key);
    orders.tell(at('b'));
    orders.tell(at('c'));
    expect(orders.hasRoom(at('d'))).toBe(false);
  });
});
