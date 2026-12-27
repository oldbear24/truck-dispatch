import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { type Desk, inFront } from './windows';

export interface App {
  id: string;
  name: string;
  icon: IconName;
  /** Shown in grey, because it does not exist yet. */
  isLater?: boolean;
}

interface Props {
  apps: App[];
  desk: Desk;
  /** How many new things each app has. */
  news: Record<string, number>;
  onChoose: (id: string) => void;
  before: ReactNode;
  after: ReactNode;
}

/** The switches of the dashboard. The lamp under a switch shows whether its window is open. */
export function Dock({ apps, desk, news, onChoose, before, after }: Props) {
  const front = inFront(desk)?.id;
  return (
    <footer className="dock">
      <div className="dock-before">{before}</div>
      <nav className="switches" aria-label="Apps">
        {apps.map(({ id, name, icon, isLater }, i) => {
          if (isLater) {
            return (
              <button key={id} type="button" className="switch" aria-disabled="true" aria-label={`${name}, comes later`}>
                <Icon name={icon} />
                <span>{name}</span>
                <span className="note" aria-hidden="true">Comes later</span>
              </button>
            );
          }
          const state = desk.find((w) => w.id === id)?.state ?? 'closed';
          const count = news[id] ?? 0;
          const status = [count > 0 && `${count} new`, state !== 'closed' && state].filter(Boolean).join(', ');
          return (
            <button key={id} type="button" className={`switch is-${state}${front === id ? ' is-front' : ''}`} data-app={id} title={`${name} (Alt + ${i + 1})`}
              aria-label={status ? `${name}, ${status}` : name} onClick={() => onChoose(id)}>
              <Icon name={icon} />
              <span>{name}</span>
              <i className="lamp" />
              {count > 0 && <b key={count} className="count">{count > 9 ? '9+' : count}</b>}
            </button>
          );
        })}
      </nav>
      <div className="dock-after">{after}</div>
    </footer>
  );
}
