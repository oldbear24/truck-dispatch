import { useEffect, useState } from 'react';
import type { Vehicle } from '../catalogue/vehicles';
import { type PictureOptions, vehiclePicture } from './picture';
import { vehicleText } from './words';

interface Props extends PictureOptions {
  vehicle: Vehicle;
  /** Size on the page in pixels. */
  width: number;
  height: number;
  /** An empty text when the name stands beside it. Otherwise the picture is described. */
  alt?: string;
}

/** A small still picture of a vehicle, for lists. */
export function VehiclePicture({ vehicle, width, height, alt, ...options }: Props) {
  const key = JSON.stringify([vehicle, width, height, options]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    vehiclePicture(vehicle, { ...options, width: width * 2, height: height * 2 }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  const text = alt ?? vehicleText(vehicle, options.trailer);
  return src ? <img src={src} width={width} height={height} alt={text} /> : <span role="img" aria-label={text} style={{ display: 'inline-block', width, height }} />;
}
