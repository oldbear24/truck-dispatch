import { useState } from 'react';
import './phone.css';
import { useUpdate } from './useUpdate';

/** Offers a new version of the game, which a page that stays open would never get. */
export function UpdateOffer({ isOnline }: { isOnline: boolean }) {
  const isNew = useUpdate(isOnline);
  const [isLater, setIsLater] = useState(false);
  if (!isNew || isLater) return null;
  return (
    <div className="slip update">
      <p className="slip-title">There is a new version</p>
      <p className="slip-detail">Load the game again to get it. Your vehicles do not stop for it.</p>
      <div className="slip-links">
        <button type="button" className="action" onClick={() => location.reload()}>Load it now</button>
        <button type="button" className="plain" onClick={() => setIsLater(true)}>Later</button>
      </div>
    </div>
  );
}
