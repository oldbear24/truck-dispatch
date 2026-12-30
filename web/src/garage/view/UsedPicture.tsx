import { useEffect, useState } from 'react';
import type { Vehicle } from '../catalogue/vehicles';
import { usedPicture } from './picture';
import { vehicleText } from './words';

interface Props {
  vehicle: Vehicle;
  /** The number of the ad. It decides where the photo was taken, and how badly. */
  ad: number;
  /** Size on the page in pixels. */
  width: number;
  height: number;
  /** An empty text when everything stands beside it. Otherwise the photo is described. */
  alt?: string;
}

/** The photo in the ad of a used truck. */
export function UsedPicture({ vehicle, ad, width, height, alt }: Props) {
  const key = JSON.stringify([vehicle, ad, width, height]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    setSrc(undefined);
    usedPicture(vehicle, ad, { width: width * 2, height: height * 2 }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  const { condition: _, ...outside } = vehicle;
  const text = alt ?? `A photo of the seller. ${vehicleText(outside)}`;
  return src ? <img src={src} width={width} height={height} alt={text} /> : <span role="img" aria-label={text} style={{ display: 'inline-block', width, height, background: '#3a4149' }} />;
}
