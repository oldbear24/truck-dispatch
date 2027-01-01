import { useEffect, useState } from 'react';
import type { Postcard } from '../api';
import type { CarColours } from '../car/api';
import { isCarModel } from '../car/words';
import { postcardPicture } from '../garage/view/picture';
import { vehicleOf } from '../shop/vehicle';

interface Props { card: Postcard; /** In points, twice as many as on the page. */ width: number; alt: string }

/** The van as it was then, in front of the place, or the small car of the owner. */
export function PostcardPicture({ card: { place, van }, width, alt }: Props) {
  const vehicle = isCarModel(van.model) ? { car: { model: van.model, ...(van.look as unknown as CarColours), plate: van.plate! } } : vehicleOf({ model: van.model as Parameters<typeof vehicleOf>[0]['model'], type: 'van', look: van.look, name: '', plate: van.plate });
  const height = Math.round(width / 1.5);
  const key = JSON.stringify([place, vehicle, width]);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let isGone = false;
    setSrc(undefined);
    postcardPicture(vehicle, place, { width, height }).then((url) => { if (!isGone) setSrc(url); }, () => {});
    return () => { isGone = true; };
  }, [key]);
  return src ? <img src={src} width={width} height={height} alt={alt} /> : <span role="img" aria-label={alt} className="no-picture" />;
}
