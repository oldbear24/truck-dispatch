import { describe, expect, it, vi } from 'vitest';
import { beds } from '../plan';
import { plans } from '../plan';
import { Dog } from './dog';

function setup() {
  const onRest = vi.fn();
  const dog = new Dog(onRest);
  /** Lets time pass, as the scene does. Returns the seconds in which he moved. */
  const wait = (seconds: number, isSafe = true) => {
    let moving = 0;
    for (let t = 0; t < seconds; t += 0.05) {
      dog.start(isSafe);
      if (dog.isMoving) moving += 0.05;
      dog.move(0.05);
    }
    return moving;
  };
  return { dog, onRest, wait };
}

describe('the dog', () => {
  it('sleeps until he is asked for something', () => {
    const { dog, wait } = setup();
    expect(wait(100)).toBe(0);
    expect(dog.mesh.position.x).toBe(beds.blanket.x);
  });

  it('lifts his head for a moment and puts it down again', () => {
    const { dog, wait } = setup();
    expect(dog.pause).toBeGreaterThan(30);
    dog.stir();
    expect(wait(5)).toBeLessThan(0.6);
    expect(dog.pause).toBeLessThan(10);
    dog.stir();
    expect(wait(5)).toBeLessThan(0.6);
    expect(dog.pause).toBeGreaterThan(30);
  });

  it('waits until nobody drives before he walks to a vehicle, but wags his tail at once', () => {
    const { dog, wait, onRest } = setup();
    dog.wish({ do: 'greet', at: plans.small.parking[1]! });
    expect(wait(3, false)).toBe(0);
    dog.wish({ do: 'wag' });
    expect(wait(3, false)).toBeGreaterThan(1);
    expect(onRest).not.toHaveBeenCalled();
    wait(1);
    expect(dog.isWalking).toBe(true);
    expect(onRest).toHaveBeenLastCalledWith(null);
    wait(20);
    expect(dog.isMoving).toBe(false);
    expect(onRest).toHaveBeenLastCalledWith('blanket');
  });

  it('walks to another bed only once', () => {
    const { dog, wait } = setup();
    expect(dog.setBed('kennel', true)).toBe(true);
    expect(dog.setBed('kennel', true)).toBe(false);
    wait(0.5);
    expect(dog.setBed('kennel', true)).toBe(false);
    wait(8);
    expect(dog.mesh.position.z).toBeCloseTo(beds.kennel.z, 5);
    expect(dog.setBed('kennel', true)).toBe(false);
  });

  it('is in the other bed at once when nothing may move', () => {
    const { dog, onRest } = setup();
    expect(dog.setBed('kennel', false)).toBe(true);
    expect(dog.isMoving).toBe(false);
    expect(dog.mesh.position.z).toBe(beds.kennel.z);
    expect(onRest).toHaveBeenLastCalledWith('kennel');
  });

  it('sleeps where he should be after the yard was paused', () => {
    const { dog, wait, onRest } = setup();
    dog.setBed('kennel', true);
    wait(1);
    dog.wish({ do: 'greet', at: plans.small.parking[0]! });
    dog.settle();
    expect(wait(10)).toBe(0);
    expect(onRest).toHaveBeenLastCalledWith('kennel');
    expect(dog.mesh.position.x).toBe(beds.kennel.x);
  });
});
