import { buildCar, createCar } from './cars/build';
import type { CarLook } from './cars/look';
import { buildCarrier, createCarrier } from './carriers/build';
import type { CarrierLook } from './carriers/look';

// What stands in the view and in the pictures instead of a truck: a train, a plane, a boat, or the small car of the owner.
export type OwnLook = CarrierLook | CarLook;
const isCarrier = (look: OwnLook): look is CarrierLook => 'kind' in look;
export const createOwn = (look: OwnLook) => (isCarrier(look) ? createCarrier(look) : createCar(look));
export const buildOwn = (look: OwnLook) => (isCarrier(look) ? buildCarrier(look, true) : buildCar(look, true));
