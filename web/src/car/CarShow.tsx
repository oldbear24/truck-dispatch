import { useEffect, useRef, useState } from 'react';
import { type CarLook, CarView } from '../garage';
import '../shop/shop.css';

/** The small car in 3D on a page. It is only built while the player can see it, as a truck there. */
export function CarShow({ look, text }: { look: CarLook; text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [isSeen, setIsSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((all) => setIsSeen(all.at(-1)!.isIntersecting), { rootMargin: '80px' });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="showcase"><CarView look={look} text={text} isPaused={!isSeen} isInPage /></div>;
}
