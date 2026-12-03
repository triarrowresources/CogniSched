// FR9: thin React wrapper around Chart.js (loaded on demand so the first page stays fast).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Atelier palette: navy ink, harbour blue, sky, lamp amber for warnings, alarm red.
export const PALETTE = { forest: '#164466', leaf: '#107cae', light: '#8cc4e2', amber: '#d3955c', red: '#c2412d', sky: '#7fa3bd', grid: '#e6ecf1', text: '#5a7183' };

// Below this width (a phone card) a chart can lay itself out differently.
const NARROW = 420;

// `config` is a Chart.js config, or a function ({ narrow }) => config for charts that need a phone layout.
export default function ChartCanvas({ config, height = 240, narrowHeight, label }) {
  const box = useRef(null);
  const canvas = useRef(null);
  const chart = useRef(null);
  const [failed, setFailed] = useState(false);
  const [narrow, setNarrow] = useState(null);                       // null until the card has been measured
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const check = () => setNarrow(el.clientWidth < NARROW);
    check();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const adaptive = typeof config === 'function';
  const layout = adaptive ? narrow : narrow !== null;               // plain configs draw once, adaptive ones redraw when the card crosses NARROW
  useEffect(() => {
    if (narrow === null) return undefined;
    const resolved = adaptive ? config({ narrow }) : config;
    let cancelled = false;
    import('chart.js/auto').then(({ default: Chart }) => {
      if (cancelled || !canvas.current) return;
      Chart.defaults.font.family = '"Helvetica Neue", Helvetica, Arial, sans-serif';
      Chart.defaults.color = PALETTE.text;
      chart.current?.destroy();
      chart.current = new Chart(canvas.current, {
        ...resolved,
        options: { responsive: true, maintainAspectRatio: false, animation: { duration: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 900, easing: 'easeOutQuart' }, ...resolved.options,
          plugins: { legend: { labels: { boxWidth: 12, usePointStyle: true } }, ...(resolved.options?.plugins || {}) } },
      });
    }).catch(() => setFailed(true));
    return () => { cancelled = true; chart.current?.destroy(); chart.current = null; };
  }, [config, layout]);
  if (failed) return <p className="text-xs text-muted">Charts could not load.</p>;
  return <div ref={box} style={{ height: narrow && narrowHeight ? narrowHeight : height }} className="relative"><canvas ref={canvas} role="img" aria-label={label} /></div>;
}
