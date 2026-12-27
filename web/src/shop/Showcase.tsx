import { useEffect, useRef, useState } from 'react';
import { type Vehicle, VehicleView } from '../garage';

/** A vehicle in 3D in the middle of a page. It is only built while the player can see it. */
export function Showcase({ vehicle }: { vehicle: Vehicle }) {
  const box = useRef<HTMLDivElement>(null);
  const [isSeen, setIsSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((all) => setIsSeen(all.at(-1)!.isIntersecting), { rootMargin: '80px' });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="showcase"><VehicleView vehicle={vehicle} isPaused={!isSeen} isInPage /></div>;
}
