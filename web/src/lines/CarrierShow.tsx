import { useEffect, useRef, useState } from 'react';
import { type CarrierLook, CarrierView } from '../garage';
import '../shop/shop.css';

/** A train, plane or boat in 3D on its page. Like a truck there, it is only built while the player can see it. */
export function CarrierShow({ look }: { look: CarrierLook }) {
  const box = useRef<HTMLDivElement>(null);
  const [isSeen, setIsSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((all) => setIsSeen(all.at(-1)!.isIntersecting), { rootMargin: '80px' });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="showcase carrier-show"><CarrierView look={look} isPaused={!isSeen} isInPage /></div>;
}
