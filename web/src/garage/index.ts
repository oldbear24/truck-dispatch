/**
 * The vehicle library. Everything here is small: the models and three.js are in chunks of their own, which are loaded when
 * a vehicle is shown for the first time.
 */
export * from './catalogue/maintenance';
export * from './catalogue/parts';
export * from './catalogue/rules';
export * from './catalogue/vehicles';
export { vehiclePicture, type PictureOptions } from './view/picture';
export { VehiclePicture } from './view/VehiclePicture';
export type { Aim } from './view/camera';
export { type ChosenPart, VehicleView } from './view/VehicleView';
export { partText, vehicleText } from './view/words';

/** The simple shape for the yard and the map, see `createSmallShape`. */
export const loadSmallShapes = () => import('./models/model').then((m) => m.createSmallShape);
