import type { ReactNode } from 'react';
import type { PanelId } from '../address';
import { Icon } from '../Icon';
import { leave } from '../navigation';
import { panelName } from '../text';

interface Props {
  id: PanelId;
  list: ReactNode;
  /** What the details are about, for screen readers. */
  about: string;
  /** Whether the player has chosen something. On a phone the details then cover the list. */
  isChosen: boolean;
  /** Where the way back leads. */
  back: string;
  /** On a large screen the way back is only needed where something else stands beside the list without a choice. */
  hasOwnStart?: boolean;
  children: ReactNode;
}

/** A panel with a list on the left and the details on the right. */
export function Split({ id, list, about, isChosen, back, hasOwnStart = false, children }: Props) {
  return (
    <section className={isChosen ? 'panel split is-chosen' : 'panel split'} aria-label={panelName[id]} data-panel={id} tabIndex={-1}>
      <div className="list">{list}</div>
      <section className="details" aria-label={about} tabIndex={-1}>
        {isChosen && <Back text={back} isForPhones={!hasOwnStart} />}
        {children}
      </section>
    </section>
  );
}

function Back({ text, isForPhones }: { text: string; isForPhones: boolean }) {
  return (
    <div className={isForPhones ? 'back is-for-phones' : 'back'}>
      <button type="button" className="quiet" title="Back (Escape)" onClick={() => leave()}><Icon name="back" />{text}</button>
    </div>
  );
}
