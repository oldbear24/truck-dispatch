import { UsedCarrierPicture, UsedPicture } from '../garage';
import { type AnyAd, isCarrierAd } from './api';
import { carrierInAd, vehicleIn } from './words';

/** The photo that the seller has taken. */
export const AdPhoto = ({ ad, ...size }: { ad: AnyAd; width: number; height: number; alt?: string }) =>
  (isCarrierAd(ad) ? <UsedCarrierPicture carrier={carrierInAd(ad)} ad={ad.id} {...size} /> : <UsedPicture vehicle={vehicleIn(ad)} ad={ad.id} {...size} />);
