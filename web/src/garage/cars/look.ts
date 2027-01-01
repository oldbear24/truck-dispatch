import type { Plate } from '../../plates/plate';

/** The small cars of the owner: a round old one, a simple modern one, and one for bad roads. */
export const carModels = ['ladybird', 'sparrow', 'badger'] as const;
export type CarModelId = (typeof carModels)[number];
export interface CarLook {
  model: CarModelId;
  main: string;
  second: string;
  plate: Plate;
  /** How dirty it is, from 0 to 1. */
  dirt?: number;
}
export const carPaint: Record<CarModelId, readonly [main: string, second: string]> = { ladybird: ['#c9402f', '#f3ead6'], sparrow: ['#2f6fb8', '#2f6fb8'], badger: ['#6b7f4e', '#e9e4d2'] };
