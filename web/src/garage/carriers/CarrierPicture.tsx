import { useEffect, useState } from 'react';
import { carrierPicture, type PictureOptions } from '../view/picture';
import type { CarrierLook } from './look';

interface Props extends Omit<PictureOptions, 'trailer'> {
  /** Called so because `look` is the direction of the camera here, as for a vehicle. */
  carrier: CarrierLook;
  /** Size on the page in pixels. */
  width: number;
  height: number;
  /** An empty text when the name stands beside it. */
  alt: string;
}

/** A small still picture of a locomotive, a plane or a boat, for lists. */
export function CarrierPicture({ carrier: given, width, height, alt, ...options }: Props) {
  // A train would be too long for a small picture, so there is only its locomotive.
  const carrier = given.kind === 'train' ? { ...given, loads: [] } : given;
  const key = JSON.stringify([carrier, width, height, options]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    carrierPicture(carrier, { ...options, width: width * 2, height: height * 2 }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  return src ? <img src={src} width={width} height={height} alt={alt} /> : <span role="img" aria-label={alt} style={{ display: 'inline-block', width, height }} />;
}
