import { type Map as MapLibre, Popup } from 'maplibre-gl';
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { Trouble } from '../api';
import { clock, duration } from '../format';
import { Icon } from '../Icon';
import { troubleName } from '../road/causes';
import '../road/road.css';
import { Pin } from './Pin';

interface Props {
  map: MapLibre;
  list: Trouble[];
  selected: Trouble | undefined;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  onSelect: (id: number) => void;
  onClose: () => void;
}

/** What is on the roads now. Every player sees the same. */
export function TroubleSigns({ map, list, selected, speed, now, onSelect, onClose }: Props) {
  const card = useMemo(() => document.createElement('div'), []);
  const [id, lon, lat] = [selected?.id, selected?.lon, selected?.lat];
  useEffect(() => {
    if (id === undefined) return;
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: { top: [0, 8], bottom: [0, -44], left: [22, -20], right: [-22, -20], 'top-left': [0, 8], 'top-right': [0, 8], 'bottom-left': [0, -44], 'bottom-right': [0, -44], center: [0, 0] }, className: 'truck-popup' });
    popup.setDOMContent(card).setLngLat([lon!, lat!]).addTo(map);
    // The page moves the focus after each step, so the card takes it a moment later.
    const frame = requestAnimationFrame(() => card.querySelector<HTMLElement>('.trouble-card')?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      popup.remove();
    };
  }, [map, card, id, lon, lat]);
  return (
    <>
      {list.map((t) => {
        const text = `${troubleName(t.kind)}${t.near ? ` near ${t.near}` : ''}`;
        return (
          <Pin key={t.id} map={map} at={[t.lon, t.lat]} layer={2}>
            <button type="button" className="trouble-pin" data-choice={`trouble-${t.id}`} aria-label={text} title={text} aria-pressed={t.id === id} onClick={() => onSelect(t.id)}><TroubleSign /></button>
          </Pin>
        );
      })}
      {selected && createPortal((
        <section className="truck-card trouble-card" aria-label={troubleName(selected.kind)} tabIndex={-1}>
          <header>
            <h2>{troubleName(selected.kind)}</h2>
            <button type="button" className="tool" aria-label="Close card" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
          </header>
          {selected.near && <p>On the road near {selected.near}</p>}
          <dl className="load">
            <dt>Until</dt><dd>{clock(selected.endsAt)}, in {duration(selected.endsAt - now)}</dd>
            <dt>Each vehicle waits</dt><dd>{duration((selected.delayMinutes * 60_000) / speed)}</dd>
          </dl>
          <p className="hint">That is {duration(selected.delayMinutes * 60_000)} in the game.</p>
        </section>
      ), card)}
    </>
  );
}

/** A warning sign as on a real road. */
export const TroubleSign = () => (
  <svg className="trouble-sign" viewBox="0 0 32 29" aria-hidden="true">
    <path className="plate" d="M16 3.5 29 26H3z" />
    <path className="mark" d="M16 11v7M16 22v.01" />
  </svg>
);
