import { careParts } from '../garage/catalogue/maintenance';
import type { PartCare } from '../api';
import { Icon } from '../Icon';
import { limit, leftText, type PartState, stateName, stateOf } from './words';
import './care.css';

/** A shape for each state, because not everybody sees the colours: a dot, a half dot, and a triangle. */
export const StateMark = ({ state }: { state: PartState }) => (
  <svg className={`state-mark is-${state}`} viewBox="0 0 20 20" aria-hidden="true">
    {state === 'good' && <circle cx="10" cy="10" r="6" />}
    {state === 'soon' && <><circle className="ring" cx="10" cy="10" r="7" /><path d="M10 3a7 7 0 0 1 0 14z" /></>}
    {state === 'worn' && <path d="M10 2l8.5 15.5h-17z" />}
  </svg>
);

/** How much is left of a part. The line stands where it begins to matter. */
export const WearBar = ({ percent }: { percent: number }) => (
  <span className={`wear-bar is-${stateOf(percent)}`} aria-hidden="true"><i style={{ width: `${Math.max(3, percent)}%` }} /><b style={{ left: `${limit}%` }} /></span>
);

/** One part in a list. */
export function PartLine({ care: { part, percent, kmLeft }, isChosen, isPlanned, onChoose }: { care: PartCare; isChosen: boolean; /** It gets a new one before the next trip. */ isPlanned: boolean; onChoose: () => void }) {
  const state = stateOf(percent);
  return (
    <li>
      <button type="button" className={`part-line is-${state}`} aria-pressed={isChosen} onClick={onChoose}>
        <StateMark state={state} />
        <span className="part-name">{careParts[part]}</span>
        <span className="part-state">{isPlanned ? <><Icon name="wrench" />On the list</> : <><b>{stateName[state]}</b><small>{leftText(percent, kmLeft)}</small></>}</span>
        <WearBar percent={percent} />
        <span className="sr-only">{Math.round(percent)} percent</span>
      </button>
    </li>
  );
}
