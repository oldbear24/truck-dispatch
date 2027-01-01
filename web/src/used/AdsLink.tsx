import { money, plural } from '../format';
import { Link } from '../Link';
import type { AnyAd } from './api';
import './used.css';
import { newspaper } from './words';

/** The way from the dealer to the ads. It looks like the newspaper that lies on the counter. */
export function AdsLink({ ads }: { ads: readonly Pick<AnyAd, 'price'>[] }) {
  return (
    <Link to={{ panel: 'trucks', isUsed: true }} className="to-ads" data-choice="used">
      <b>{newspaper}</b>
      <span>{ads.length === 0 ? 'No ads today' : `${plural(ads.length, 'used vehicle')}, from ${money(Math.min(...ads.map((ad) => ad.price)))}`}</span>
      <span>Cheaper than new, but look twice.</span>
    </Link>
  );
}
