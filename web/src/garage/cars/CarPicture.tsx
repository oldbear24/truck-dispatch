import { useEffect, useState } from 'react';
import { carPicture, type PictureOptions } from '../view/picture';
import { VehicleView } from '../view/VehicleView';
import type { CarLook } from './look';

/** The small car in 3D, which the player can turn. It fills its parent, as a `VehicleView` does. */
export const CarView = ({ look, text, ...more }: { look: CarLook; /** For those who cannot see it. */ text: string; isPaused?: boolean; isInPage?: boolean }) =>
  <VehicleView vehicle={{ model: 'flea' }} carrier={{ look, parts: [], text }} {...more} />;

/** A small still picture of it, for lists. */
export function CarPicture({ car, width, height, alt, ...options }: { car: CarLook; width: number; height: number; alt: string } & Omit<PictureOptions, 'trailer'>) {
  const key = JSON.stringify([car, width, height, options]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    carPicture(car, { ...options, width: width * 2, height: height * 2 }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  return src ? <img src={src} width={width} height={height} alt={alt} /> : <span role="img" aria-label={alt} style={{ display: 'inline-block', width, height }} />;
}
