import { useEffect, useState } from 'react';
import { usedCarrierPicture } from '../view/picture';
import type { CarrierLook } from './look';

const words = { train: 'A locomotive on a siding', plane: 'A plane on a small airfield', boat: 'A boat on the river', ship: 'A ship at the quay' } as const;

/** The photo in the ad of a used train, plane or boat. The number of the ad decides how badly it was taken. */
export function UsedCarrierPicture({ carrier, ad, width, height, alt }: { carrier: CarrierLook; ad: number; width: number; height: number; /** An empty text when everything stands beside it. */ alt?: string }) {
  const key = JSON.stringify([carrier, ad, width, height]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    setSrc(undefined);
    usedCarrierPicture(carrier, ad, { width: width * 2, height: height * 2 }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  const text = alt ?? `A photo of the seller. ${words[carrier.kind]}.`;
  return src ? <img src={src} width={width} height={height} alt={text} /> : <span role="img" aria-label={text} style={{ display: 'inline-block', width, height, background: '#3a4149' }} />;
}
