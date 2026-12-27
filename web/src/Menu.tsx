import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  label: string;
  className?: string;
  /** What the button shows. */
  face: ReactNode;
  children: (close: () => void) => ReactNode;
}

/** A button that opens a small panel with more choices. */
export function Menu({ label, className, face, children }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setIsOpen(false); };
    addEventListener('pointerdown', onDown, true);
    return () => removeEventListener('pointerdown', onDown, true);
  }, [isOpen]);

  return (
    <div ref={box} className="menu"
      onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setIsOpen(false); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !isOpen) return;
        e.stopPropagation();
        setIsOpen(false);
        button.current?.focus();
      }}>
      <button ref={button} type="button" className={className} aria-label={label} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>{face}</button>
      {isOpen && <div className="menu-panel">{children(() => setIsOpen(false))}</div>}
    </div>
  );
}
