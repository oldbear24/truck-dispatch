import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';

interface Props {
  label: string;
  icon: IconName;
  /** Text next to the icon. */
  text?: string;
  className?: string;
  children: (close: () => void) => ReactNode;
}

/** A button that opens a small panel with more buttons. */
export function Menu({ label, icon, text, className = '', children }: Props) {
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
    <div ref={box} className={`menu ${className}`}
      onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setIsOpen(false); }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !isOpen) return;
        e.stopPropagation();
        setIsOpen(false);
        button.current?.focus();
      }}>
      <button ref={button} type="button" className="tool" aria-label={label} title={label} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <Icon name={icon} />{text && <span>{text}</span>}
      </button>
      {isOpen && <div className="menu-panel">{children(() => setIsOpen(false))}</div>}
    </div>
  );
}
