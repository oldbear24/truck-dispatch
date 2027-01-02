/**
 * The vehicle library. Everything here is small: the models and three.js are in chunks of their own, which are loaded when
 * a vehicle is shown for the first time.
 */
export * from './catalogue/maintenance';
export * from './catalogue/parts';
export * from './catalogue/rules';
export * from './catalogue/trailers';
export * from './catalogue/vehicles';
export { blanketPicture, carrierPicture, coverPicture, usedPicture, vehiclePicture, type PictureOptions } from './view/picture';
export { UsedPicture } from './view/UsedPicture';
export { UsedCarrierPicture } from './carriers/UsedCarrierPicture';
export { VehiclePicture } from './view/VehiclePicture';
export { type Aim, start as firstLookAt } from './view/camera';
export { type ChosenPart, VehicleView } from './view/VehicleView';
export { partText, vehicleText } from './view/words';
export { CarrierPicture } from './carriers/CarrierPicture';
export { CarPicture, CarView } from './cars/CarPicture';
export { type CarLook, type CarModelId, carModels, carPaint } from './cars/look';
export { CarrierView } from './carriers/CarrierView';
export { findSteps, oldModel } from './carriers/found';
export type { WagonKind } from './carriers/wagons';
export { type CarrierKind, type CarrierLook, carrierParts, plainLook } from './carriers/look';
