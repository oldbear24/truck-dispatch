import { type Map as MapLibre, Popup } from 'maplibre-gl';
import { type ReactNode, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import '../road/road.css';

interface Props {
  map: MapLibre;
  /** The card of another one gets the focus anew. */
  id: number;
  lon: number;
  lat: number;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** The card of something that stands at the road, beside its pin. */
export function PinCard({ map, id, lon, lat, title, onClose, children }: Props) {
  const card = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    const popup = new Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, maxWidth: 'none', offset: { top: [0, 8], bottom: [0, -44], left: [22, -20], right: [-22, -20], 'top-left': [0, 8], 'top-right': [0, 8], 'bottom-left': [0, -44], 'bottom-right': [0, -44], center: [0, 0] }, className: 'truck-popup' });
    popup.setDOMContent(card).setLngLat([lon, lat]).addTo(map);
    // The page moves the focus after each step, so the card takes it a moment later.
    const frame = requestAnimationFrame(() => card.querySelector<HTMLElement>('.trouble-card')?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      popup.remove();
    };
  }, [map, card, id, lon, lat]);
  return createPortal((
    <section className="truck-card trouble-card" aria-label={title} tabIndex={-1}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="tool" aria-label="Close card" title="Close (Escape)" onClick={onClose}><Icon name="close" /></button>
      </header>
      {children}
    </section>
  ), card);
}
