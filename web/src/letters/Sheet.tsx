import type { Freight, Letter } from '../api';
import { Dialog } from '../Dialog';
import { go } from '../navigation';
import { firstLetter, partsOf } from './letters';

/** An open letter. It lies above everything, because the player has just opened it. */
export function Sheet({ letter, training, onClose }: { letter: Letter; training?: Freight; onClose: () => void }) {
  return (
    <Dialog title={letter.title} className="letter" onClose={onClose}>
      <div className="paper" tabIndex={0} role="document" aria-label={letter.title}>
        {partsOf(letter.text).map(({ kind, text }, i) => <p key={i} className={`is-${kind}`}>{text}</p>)}
        {letter.id === firstLetter && <Key />}
      </div>
      <div className="buttons">
        {letter.id === firstLetter && training && (
          <button type="button" className="action" onClick={() => {
            onClose();
            go({ panel: 'freight', offer: training.id, vehicle: training.vehicle });
          }}>Bring the boxes to Mr. Novák</button>
        )}
        <button type="button" className="plain" onClick={onClose}>Put the letter away</button>
      </div>
    </Dialog>
  );
}

/** It was in the envelope of the first letter. */
const Key = () => (
  <svg className="key" viewBox="0 0 64 28" aria-hidden="true"><path d="M14 4a10 10 0 1 0 8.7 15H44l3-3 3 3 3-3 3 3 4-5-4-4H22.7A10 10 0 0 0 14 4zM11 10.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z" /></svg>
);
