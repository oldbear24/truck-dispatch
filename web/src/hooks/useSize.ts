import { type RefObject, useLayoutEffect, useState } from 'react';

/** The size of an element, or null until it has been measured. */
export function useSize(el: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => setSize({ width: el.current!.clientWidth, height: el.current!.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el.current!);
    return () => observer.disconnect();
  }, [el]);
  return size;
}
