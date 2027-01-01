import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { PanelId } from './address';
import { Icon, type IconName } from './Icon';
import { Link } from './Link';
import { Menu } from './Menu';
import { panelName } from './text';

/** A phone has room for the panels that players need all the time. */
const firstOnPhone = 5;

/** How many panels have their own switch when there is so much room for them. If not all fit, one switch opens the others. */
export const switchesIn = (room: number, width: number, panels: number): number =>
  (panels * width <= room ? panels : Math.max(1, Math.floor(room / width) - 1));

/** The balance and what stands at the right always keep their room, and the switches get the rest. */
function useSwitches(bar: RefObject<HTMLElement | null>, panels: number): number {
  const [count, setCount] = useState(panels);
  const tries = useRef(0);
  const measure = () => {
    // Only a few times for each picture. If the number does not settle, such as while a width is still moving, the next
    // drawing measures again. Without a limit, React would give up, and the whole page would be empty.
    if (tries.current === 0) requestAnimationFrame(() => { tries.current = 0; });
    if (++tries.current > 4) return;
    const el = bar.current!;
    const { paddingLeft, paddingRight, columnGap } = getComputedStyle(el);
    const boxes = [...el.querySelectorAll('.bar-after > *')].map((c) => c.getBoundingClientRect());
    const right = Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left));
    const money = el.querySelector('.balance')?.getBoundingClientRect().width ?? 0;
    const socket = 6; // the edge around all switches. Between two of them there are 2 pixels.
    const room = el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - 2 * parseFloat(columnGap) - money - right - socket;
    setCount(switchesIn(room, el.querySelector<HTMLElement>('.switch')!.offsetWidth + 2, panels));
  };
  // The bar is drawn again once a second, so a new balance is seen soon.
  useLayoutEffect(measure);
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => latest.current());
    observer.observe(bar.current!);
    return () => observer.disconnect();
  }, [bar]);
  return count;
}

interface Props {
  /** In their order. */
  panels: PanelId[];
  current: PanelId;
  /** Other names than usual. */
  names?: Partial<Record<PanelId, string>>;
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
export function Bar({ panels, current, names, news, isPhone, before, after, onSignOut }: Props) {
  const nameOf = (id: PanelId) => names?.[id] ?? panelName[id];
  const bar = useRef<HTMLElement>(null);
  const fitting = useSwitches(bar, panels.length);
  const shown = panels.slice(0, isPhone ? firstOnPhone : fitting);
  const rest = panels.slice(shown.length);
  const hidden = rest.reduce((sum, id) => sum + (news[id] ?? 0), 0);
  return (
    <header ref={bar} className="bar">
      <div className="bar-before">{before}</div>
      <nav className="switches" aria-label="Panels">
        {shown.map((id, i) => (
          <Link key={id} to={{ panel: id }} className="switch" aria-current={current === id ? 'page' : undefined}
            aria-label={named(nameOf(id), news[id])} aria-keyshortcuts={`Alt+${keyOf(i)}`} title={`${nameOf(id)} (Alt + ${keyOf(i)})`}>
            <Face icon={id} name={nameOf(id)} count={news[id]} />
          </Link>
        ))}
        {rest.length > 0 && (
          <Menu label={named('More', hidden)} className={rest.includes(current) ? 'switch is-current' : 'switch'} face={<Face icon="more" name="More" count={hidden} />}>
            {(close) => (
              <>
                {rest.map((id) => (
                  <div key={id} onClick={close}>
                    <Link to={{ panel: id }} aria-current={current === id ? 'page' : undefined} aria-label={named(nameOf(id), news[id])}>
                      <Icon name={id} /> {nameOf(id)}{news[id] ? <b className="count">{news[id]}</b> : null}
                    </Link>
                  </div>
                ))}
                {isPhone && <button type="button" onClick={onSignOut}>Sign out</button>}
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
