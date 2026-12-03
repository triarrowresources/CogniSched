// The room you study in: the library photograph (or the chosen atmosphere) behind every page.
import { useEffect, useRef } from 'react';
import { useAtmosphere } from '../lib/atmosphere.js';

export default function Scene() {
  const atmosphere = useAtmosphere();
  const ref = useRef(null);
  useEffect(() => {                                                 // a slow parallax: the room stays, the page moves
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => ref.current?.style.setProperty('--parallax', `${-Math.min(40, window.scrollY * 0.05)}px`));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, []);
  return (
    <div ref={ref} className="scene" data-atmosphere={atmosphere} aria-hidden="true">
      <div className="scene-layer scene-photo" /><div className="scene-layer scene-grid" /><div className="scene-layer scene-wash" />
    </div>
  );
}

