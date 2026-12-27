import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { Menu } from './Menu';
import { fly, slide } from './motion';
import { track } from './pointer';
import type { Act } from './useDesk';
import { type Area, type Edges, type Point, type Side, type Win, focus, frameOf, move, resize, snap, snapAt } from './windows';

/** How much of a phone's screen a sheet covers. The map stays visible above it. */
export const sheetShare = 0.6;
const sheetHeight = `${sheetShare * 100}%`;

const handles: Edges[] = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];
const arrows: Record<string, Point> = {
  ArrowLeft: { x: -24, y: 0 }, ArrowRight: { x: 24, y: 0 }, ArrowUp: { x: 0, y: -24 }, ArrowDown: { x: 0, y: 24 },
};

interface Props {
  win: Win;
  /** Null shows the window as a sheet at the bottom, for phones. */
  area: Area | null;
  title: string;
  icon: IconName;
  /** Position in the stack. */
  layer: number;
  isFront: boolean;
  /** Changes when the player opens this window. It then takes the keyboard focus. */
  call: object | null;
  /** Where the window grows out of. */
  home: (id: string) => Element | null;
  /** A window without a place in the dock can only be closed. */
  canMinimise: boolean;
  act: Act;
  onHide: (id: string, how: 'close' | 'minimise') => void;
  /** Shows the half that the window would fill if it were dropped now. */
  onSnapHint: (side: Side | null) => void;
  children: ReactNode;
}

export function Window({ win, area, title, icon, layer, isFront, call, home, canMinimise, act, onHide, onSnapHint, children }: Props) {
  const { id } = win;
  const el = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const [isFull, setIsFull] = useState(false);
  const [hasKeys, setHasKeys] = useState(false);
  const isPhone = !area;
  const isOpen = win.state === 'open' && (isFront || !isPhone);

  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (!call) return;
    if (!wasOpen.current) {
      if (isPhone) slide(el.current!, 'in');
      else fly(el.current!, home(id), 'in');
    }
    el.current!.focus({ preventScroll: true });
  }, [call, home, id, isPhone]);
  useEffect(() => { wasOpen.current = isOpen; }, [isOpen, call]);

  const drag = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button, .menu-panel')) return;
    if (!area) return swipe(e);
    const from = frameOf(win, area);
    // A window that filled half the screen gets smaller, but stays under the pointer.
    const held = win.side ? Math.min(e.clientX - from.x, win.rect.width - 80) : e.clientX - from.x;
    const down = e.clientX;
    const surface = el.current!.parentElement!.getBoundingClientRect();
    const inside = (p: Point) => ({ x: p.x - surface.x, y: p.y - surface.y });
    track(e, {
      move: (by, at) => {
        act((d, a) => move(d, id, { x: down - held + by.x, y: from.y + by.y }, a));
        onSnapHint(snapAt(inside(at), area));
      },
      end: (at, isDropped) => {
        onSnapHint(null);
        const side = snapAt(inside(at), area);
        if (!isDropped) act((d) => d.map((w) => (w.id === id ? win : w)));
        else if (side) act((d) => snap(d, id, side));
      },
    });
  };

  const swipe = (e: PointerEvent<HTMLElement>) => track(e, {
    move: (by) => { el.current!.style.translate = `0 ${isFull ? Math.max(0, by.y) : by.y}px`; },
    end: ({ y }, isDropped) => {
      el.current!.style.translate = '';
      const by = y - e.clientY;
      if (!isDropped || Math.abs(by) < 48) return;
      if (by < 0) setIsFull(true);
      else if (isFull) setIsFull(false);
      else onHide(id, 'close');
    },
  });

  const stretch = (e: PointerEvent, edges: Edges) => {
    if (!area) return;
    const from = frameOf(win, area);
    track(e, {
      move: (by) => act((d, a) => resize(d, id, edges, from, by, a)),
      end: (_, isDropped) => { if (!isDropped) act((d) => d.map((w) => (w.id === id ? win : w))); },
    });
  };

  const onKeys = (e: KeyboardEvent) => {
    if (!hasKeys || !area || e.target !== bar.current) return;
    const by = arrows[e.key];
    if (by) {
      const from = frameOf(win, area);
      act((d, a) => (e.shiftKey ? resize(d, id, 'se', from, by, a) : move(d, id, { x: from.x + by.x, y: from.y + by.y }, a)));
    } else if (e.key === 'Enter' || e.key === 'Escape') bar.current!.querySelector('button')?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => { if (hasKeys) bar.current?.focus(); }, [hasKeys]);

  const frame = area && frameOf(win, area);
  const kind = !isPhone ? (win.side ? ' is-snapped' : '') : isFull ? ' is-sheet is-full' : ' is-sheet';
  return (
    <section ref={el} className={`window${kind}${isFront ? ' is-front' : ''}`} hidden={!isOpen} role="dialog" aria-labelledby={`${id}-title`} tabIndex={-1} data-window={id}
      style={{ zIndex: layer, ...(frame ? { translate: `${frame.x}px ${frame.y}px`, width: frame.width, height: frame.height } : { height: isFull ? '100%' : sheetHeight }) }}
      onPointerDownCapture={() => act((d) => focus(d, id))} onFocusCapture={() => act((d) => focus(d, id))}>
      <header ref={bar} className="titlebar" tabIndex={hasKeys ? -1 : undefined} onPointerDown={drag} onKeyDown={onKeys} onBlur={(e) => { if (e.target === bar.current) setHasKeys(false); }}
        {...(hasKeys && { role: 'group', 'aria-label': `Move ${title}. Arrow keys move it, Shift and arrow keys change its size, Enter ends.` })}>
        <Icon name={icon} />
        <h2 id={`${id}-title`}>{title}</h2>
        {hasKeys && <p className="key-hint">Arrows move, Shift + arrows resize, Enter ends</p>}
        {area ? (
          <Menu label={`Place ${title}`} icon="place">
            {(done) => (
              <>
                <button type="button" onClick={() => { act((d) => snap(d, id, 'left')); done(); }}>Left half</button>
                <button type="button" onClick={() => { act((d) => snap(d, id, 'right')); done(); }}>Right half</button>
                {win.side && <button type="button" onClick={() => { act((d) => snap(d, id, null)); done(); }}>Back to its own size</button>}
                <button type="button" onClick={() => { done(); setHasKeys(true); }}>Move with arrow keys</button>
              </>
            )}
          </Menu>
        ) : (
          <button type="button" className="tool" aria-label={isFull ? 'Show half' : 'Show full screen'} onClick={() => setIsFull(!isFull)}>
            <Icon name={isFull ? 'shrink' : 'grow'} />
          </button>
        )}
        {area && canMinimise && (
          <button type="button" className="tool" aria-label={`Minimise ${title}`} title="Minimise" onClick={() => onHide(id, 'minimise')}>
            <Icon name="minimise" />
          </button>
        )}
        <button type="button" className="tool" aria-label={`Close ${title}`} title="Close (Escape)" onClick={() => onHide(id, 'close')}><Icon name="close" /></button>
      </header>
      <div className="window-body">{children}</div>
      {area && handles.map((h) => <div key={h} className={`edge edge-${h}`} onPointerDown={(e) => stretch(e, h)} />)}
    </section>
  );
}
