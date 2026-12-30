import { money, plural } from '../format';
import { Link } from '../Link';
import type { Ad } from './api';
import './used.css';
import { newspaper } from './words';

/** The way from the dealer to the ads. It looks like the newspaper that lies on the counter. */
export function AdsLink({ ads }: { ads: readonly Pick<Ad, 'price'>[] }) {
  return (
    <Link to={{ panel: 'trucks', isUsed: true }} className="to-ads" data-choice="used">
      <b>{newspaper}</b>
      <span>{ads.length === 0 ? 'No used trucks today' : `${plural(ads.length, 'used vehicle')}, from ${money(Math.min(...ads.map((ad) => ad.price)))}`}</span>
      <span>Cheaper than new, but look twice.</span>
    </Link>
  );
}
