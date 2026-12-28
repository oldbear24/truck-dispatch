import type { ReactNode } from 'react';
import type { PanelId } from './address';
import { Icon, type IconName } from './Icon';
import { Link } from './Link';
import { Menu } from './Menu';
import { panelName } from './text';

/** A phone has room for the panels that players need all the time. */
const firstOnPhone = 5;

interface Props {
  /** In their order. */
  panels: PanelId[];
  current: PanelId;
  /** How many new things each panel has. */
  news: Record<string, number>;
  isPhone: boolean;
  before: ReactNode;
  after: ReactNode;
  onSignOut: () => void;
}

/** The tenth panel has the 0, as on the keyboard. The server's owner is the only one who has so many. */
const keyOf = (i: number) => (i + 1) % 10;

/** The switches of the dashboard. The one of the open panel is pressed, and its lamp is on. */
export function Bar({ panels, current, news, isPhone, before, after, onSignOut }: Props) {
  const shown = isPhone ? panels.slice(0, firstOnPhone) : panels;
  const rest = panels.slice(shown.length);
  const hidden = rest.reduce((sum, id) => sum + (news[id] ?? 0), 0);
  return (
    <header className="bar">
      <div className="bar-before">{before}</div>
      <nav className="switches" aria-label="Panels">
        {shown.map((id, i) => (
          <Link key={id} to={{ panel: id }} className="switch" aria-current={current === id ? 'page' : undefined}
            aria-label={named(panelName[id], news[id])} aria-keyshortcuts={`Alt+${keyOf(i)}`} title={`${panelName[id]} (Alt + ${keyOf(i)})`}>
            <Face icon={id} name={panelName[id]} count={news[id]} />
          </Link>
        ))}
        {rest.length > 0 && (
          <Menu label={named('More', hidden)} className={rest.includes(current) ? 'switch is-current' : 'switch'} face={<Face icon="more" name="More" count={hidden} />}>
            {(close) => (
              <>
                {rest.map((id) => (
                  <div key={id} onClick={close}>
                    <Link to={{ panel: id }} aria-current={current === id ? 'page' : undefined} aria-label={named(panelName[id], news[id])}>
                      <Icon name={id} /> {panelName[id]}{news[id] ? <b className="count">{news[id]}</b> : null}
                    </Link>
                  </div>
                ))}
                <button type="button" onClick={onSignOut}>Sign out</button>
              </>
            )}
          </Menu>
        )}
      </nav>
      <div className="bar-after">
        {after}
        {!isPhone && <button type="button" className="plain" onClick={onSignOut}>Sign out</button>}
      </div>
    </header>
  );
}

const named = (name: string, count = 0) => (count > 0 ? `${name}, ${count} new` : name);

function Face({ icon, name, count = 0 }: { icon: IconName; name: string; count?: number }) {
  return (
    <>
      <Icon name={icon} />
      <span>{name}</span>
      <i className="lamp" />
      {count > 0 && <b key={count} className="count">{count > 9 ? '9+' : count}</b>}
    </>
  );
}
