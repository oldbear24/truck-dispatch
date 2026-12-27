import { type RefObject, useLayoutEffect, useState } from 'react';

/** The size of an element, or null until it has been measured. While it is hidden it has none, and the last one stays. */
export function useSize(el: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const box = el.current!;
    const measure = () => { if (box.clientWidth > 0) setSize({ width: box.clientWidth, height: box.clientHeight }); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [el]);
  return size;
}
