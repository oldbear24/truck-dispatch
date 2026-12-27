import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';
import './dialog.css';

interface Props {
  title: string;
  /** What it does cannot be undone, or hurts a player. */
  isDangerous?: boolean;
  /** Closing it now would lose something, so only its own button does. */
  isHeld?: boolean;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/** A question in front of everything else. */
export function Dialog({ title, isDangerous = false, isHeld = false, className = '', onClose, children }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const isUp = useRef(false);
  const name = useId();
  // A layout effect, because the browser gives the focus back only while the dialog is still in the page.
  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    isUp.current = true;
    return () => {
      isUp.current = false;
      dialog.close();
    };
  }, []);
  return (
    <dialog ref={box} className={`dialog${isDangerous ? ' is-dangerous' : ''} ${className}`} aria-labelledby={name}
      onKeyDown={(e) => e.stopPropagation()} // the shortcuts of the page would leave it
      onCancel={(e) => {
        if (e.target !== box.current) return;
        e.preventDefault();
        if (!isHeld) onClose();
      }}
      onClose={() => {
        if (!isUp.current || box.current!.open) return;
        // Browsers let nobody hold a dialog against a second Escape.
        if (isHeld) box.current!.showModal();
        else onClose();
      }}>
      <h2 id={name}>{title}</h2>
      {children}
    </dialog>
  );
}
