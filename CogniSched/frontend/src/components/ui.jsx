// Shared building blocks, so every page looks like one product ("The Study Atelier").
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

// How many page dialogs are open, so a nudge never pops up on top of another dialog.
let openModals = 0;
const modalListeners = new Set();
const emitModals = () => modalListeners.forEach(listener => listener());
export function useOpenModals() {
  return useSyncExternalStore(listener => { modalListeners.add(listener); return () => modalListeners.delete(listener); }, () => openModals);
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const STATUS = {
  PLANNED: { label: 'Planned', tone: 'leaf' },
  IN_PROGRESS: { label: 'In progress', tone: 'forest' },
  COMPLETED: { label: 'Completed', tone: 'muted' },
  REVIEWED: { label: 'Reviewed', tone: 'muted' },
  OVERDUE: { label: 'Overdue', tone: 'amber' },
  RESCHEDULED: { label: 'Rescheduled', tone: 'sky' },
  AT_RISK: { label: 'At risk', tone: 'red' },
};
const TONES = {
  leaf: 'bg-sky-100 text-sky-600 border-sky-200',
  forest: 'bg-navy-700 text-white border-navy-700',
  muted: 'bg-[#f0f3f6] text-[#6f8191] border-line',
  amber: 'bg-[#fbf1dd] text-[#8a611a] border-[#f0dfba]',
  lamp: 'bg-[#fbf1e6] text-[#93582a] border-[#f1dcc6]',
  sky: 'bg-[#e8f1f5] text-[#3d6b80] border-[#d3e5ee]',
  red: 'bg-[#fbe9e4] text-[#a3382a] border-[#f3cfc6]',
};

export function Badge({ tone = 'leaf', children, className = '' }) {
  return <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONES[tone] || TONES.leaf} ${className}`}>{children}</span>;
}

export function StatusBadge({ status }) {
  const meta = STATUS[status] || { label: status, tone: 'muted' };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function ArrowIcon({ className = 'size-4', direction = 'right' }) {
  const d = direction === 'up-right' ? 'M7 17 17 7M8 7h9v9' : 'M5 12h14M13 6l6 6-6 6';
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}><path d={d} /></svg>;
}

// A sheet of paper on the desk. `interactive` lifts it slightly under the pointer.
export function Card({ title, eyebrow, action, children, className = '', interactive = false, ...rest }) {
  return (
    <section className={`rounded-[14px] border border-white/70 bg-paper p-5 text-ink shadow-[0_24px_60px_-34px_rgba(2,12,22,.85)] sm:p-7 ${interactive ? 'lift' : ''} ${className}`} {...rest}>
      {(title || eyebrow || action) && (
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {eyebrow && <p className="text-[10px] font-bold tracking-[.2em] text-sky-600 uppercase">{eyebrow}</p>}
            {title && <h2 className="mt-2 text-[21px] leading-snug font-normal tracking-[-.02em] text-ink">{title}</h2>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const BUTTONS = {
  primary: 'bg-sky-500 text-white border-sky-500 hover:bg-sky-600 hover:border-sky-600 shadow-[0_12px_26px_-16px_rgba(16,124,174,.95)]',
  secondary: 'bg-sky-100 text-navy-700 border-sky-200 hover:bg-sky-200',
  ghost: 'bg-white text-navy-700 border-line hover:bg-sky-100 hover:border-sky-200',
  light: 'bg-white text-navy-900 border-white hover:bg-sky-100 shadow-[0_14px_30px_-18px_rgba(0,0,0,.8)]',
  danger: 'bg-white text-[#a3382a] hover:bg-[#fbe9e4] border-[#f3cfc6]',
  alarm: 'bg-alarm text-white hover:bg-[#a3382a] border-alarm',
  onDark: 'bg-white/[.06] text-white border-white/30 hover:bg-white/[.14] hover:border-white/50',
};

export function Button({ variant = 'primary', size = 'md', arrow = false, className = '', children, ...props }) {
  const sizes = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2.5 text-sm', lg: 'px-5 py-3 text-[15px]' };
  return (
    <button type="button" className={`inline-flex items-center justify-center gap-2 rounded-md border font-medium transition-[background-color,border-color,color,transform,box-shadow] duration-200 active:scale-[.98] ${arrow ? 'btn-arrow' : ''} ${BUTTONS[variant]} ${sizes[size]} ${className}`} {...props}>
      {children}{arrow && <ArrowIcon />}
    </button>
  );
}

export const inputClass = 'mt-1.5 w-full rounded-lg border border-[#d5dee6] bg-white px-3 py-2.5 text-base text-ink placeholder:text-[#98a8b6] transition-[border-color,box-shadow] duration-200 focus:border-sky-400 focus:ring-4 focus:ring-sky-100 focus-visible:outline-none sm:text-sm';

export function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block text-xs font-medium text-[#4d6577] ${className}`}>
      {label}
      {children}
      {hint && <span className="mt-1 block text-[11px] font-normal leading-5 text-muted">{hint}</span>}
    </label>
  );
}

// Numbers count up once when they first appear; screen readers get the final value straight away.
export function CountUp({ value, duration = 900 }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0));
  const from = useRef(0);
  useEffect(() => {
    if (typeof value !== 'number' || reducedMotion()) { setShown(value); return undefined; }
    let frame; const start = performance.now(); const begin = from.current;
    const step = now => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      const current = begin + (value - begin) * eased;
      setShown(Number.isInteger(value) ? Math.round(current) : current.toFixed(1));
      if (t < 1) frame = requestAnimationFrame(step); else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  if (typeof value !== 'number') return value ?? '—';
  return <><span aria-hidden="true">{shown}</span><span className="sr-only">{value}</span></>;
}

export function Stat({ label, value, detail }) {
  return (
    <div className="rounded-[14px] border border-white/70 bg-paper p-4 text-ink shadow-[0_18px_40px_-30px_rgba(2,12,22,.8)] sm:p-5">
      <p className="text-[10px] font-bold tracking-[.18em] text-muted uppercase">{label}</p>
      <strong className="mt-2 block text-[28px] leading-none font-light tracking-tight text-navy-700 tabular"><CountUp value={value ?? '—'} /></strong>
      {detail && <p className="mt-2 text-[11px] leading-5 text-[#7f909e]">{detail}</p>}
    </div>
  );
}

// Glass band of key figures on the dark scene, divided by hairlines.
export function StatBand({ items }) {
  return (
    <div className="glass grid grid-cols-2 overflow-hidden rounded-[14px] lg:grid-cols-4">
      {items.map((item, i) => (
        <div key={item.label} className={`relative px-5 py-5 sm:px-7 sm:py-7 ${i % 2 ? 'border-l border-white/10' : ''} ${i >= 2 ? 'border-t border-white/10 lg:border-t-0' : ''} ${i === 2 ? 'lg:border-l' : ''}`}>
          <p className="text-[10px] font-bold tracking-[.2em] text-sky-300 uppercase">{item.label}</p>
          <p className="mt-3 flex items-baseline gap-2 text-white"><span className="text-[34px] leading-none font-light tracking-tight tabular sm:text-[42px]"><CountUp value={item.value} /></span>{item.unit && <span className="text-xs text-white/60">{item.unit}</span>}</p>
          {item.detail && <p className="mt-2 text-[11px] leading-5 text-white/55">{item.detail}</p>}
        </div>
      ))}
    </div>
  );
}

// Page heading on the scene: where you are in the study cycle, an editorial title, the page's actions.
export function PageIntro({ index, title, accent, accentBreak = false, subtitle, actions }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5 pt-1">
      <div className="min-w-0 max-w-3xl">
        {index && <p className="page-index">{index}</p>}
        <h1 className="display mt-4 text-[2.35rem] text-white sm:text-[3.3rem]">
          {title}{accent && <>{accentBreak ? <br /> : ' '}<em className="text-sky-200">{accent}</em></>}
        </h1>
        {subtitle && <p className="mt-4 max-w-xl text-sm leading-6 text-white/70">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Loading({ label, rows = 3 }) {
  return (
    <div role="status" className="space-y-4 pt-2">
      <p className="text-xs tracking-wide text-white/60">{label}</p>
      <div className="skeleton h-28" />
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">{Array.from({ length: rows - 1 }, (_, i) => <div key={i} className="skeleton h-56" />)}</div>
    </div>
  );
}

export function Empty({ children, action }) {
  return <div className="rounded-xl border border-dashed border-sky-200 bg-sky-100/40 p-6 text-center text-sm leading-7 text-muted">{children}{action && <div className="mt-4">{action}</div>}</div>;
}

export function Difficulty({ value }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`Difficulty ${value} of 5`} title={`Difficulty ${value}/5`}>
      {[1, 2, 3, 4, 5].map(n => <span key={n} className={`h-1.5 w-3 rounded-full ${n <= value ? (value >= 4 ? 'bg-lamp' : 'bg-sky-500') : 'bg-line'}`} />)}
    </span>
  );
}

export function Modal({ title, onClose, children, wide = false, counted = true }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!counted) return undefined;
    openModals += 1; emitModals();
    return () => { openModals -= 1; emitModals(); };
  }, [counted]);
  useEffect(() => {
    const previous = document.activeElement;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();   // keep an autofocused field focused
    const onKey = event => { if (event.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-navy-950/55 p-0 backdrop-blur-[6px] sm:items-center sm:p-6" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose?.()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className={`dialog-in max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-[18px] border border-white/60 bg-paper p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink shadow-[0_40px_90px_-30px_rgba(0,0,0,.65)] outline-none sm:rounded-[16px] sm:p-8 ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <div className="mb-5 flex items-start justify-between gap-4">
          <h2 className="text-xl font-normal tracking-[-.02em]">{title}</h2>
          {onClose && <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-lg leading-none text-muted transition-colors hover:border-sky-200 hover:bg-sky-100 hover:text-navy-700">×</button>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-2 ${disabled ? 'opacity-50' : ''}`}>
      <span className="text-sm text-ink">{label}{hint && <span className="mt-0.5 block text-[11px] leading-5 text-muted">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors duration-300 ${checked ? 'border-sky-500 bg-sky-500' : 'border-line bg-[#e4eaf0]'}`}>
        <span className={`absolute top-0.5 size-[18px] rounded-full bg-white shadow transition-all duration-300 ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </label>
  );
}

export function Scale({ value, onChange, labels, name }) {
  return (
    <div role="radiogroup" aria-label={name} className="mt-2 grid grid-cols-5 gap-1.5">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(n)}
          className={`rounded-lg border px-0.5 py-2 text-center text-[11px] leading-4 hyphens-auto transition-colors duration-200 sm:px-1 sm:text-xs ${value === n ? 'border-navy-700 bg-navy-700 text-white' : 'border-line bg-white text-navy-700 hover:border-sky-200 hover:bg-sky-100'}`}>
          <span className="editorial block text-lg">{String(n).padStart(2, '0')}</span>{labels?.[n - 1]}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, tone = 'leaf', dark = false }) {
  const color = tone === 'red' ? 'bg-alarm' : tone === 'amber' ? 'bg-lamp' : dark ? 'bg-sky-300' : 'bg-sky-500';
  return <div className={`h-1.5 w-full overflow-hidden rounded-full ${dark ? 'bg-white/15' : 'bg-line'}`}><div className={`grow-x h-full rounded-full transition-[width] duration-700 ${color}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>;
}
