// App frame: the study scene, a floating glass masthead (desktop), a floating tab bar (phones),
// the breadcrumb trail, the footer, a "session running" pill and the ✦ study assistant.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../lib/appContext.js';
import { ATMOSPHERES, setAtmosphere, useAtmosphere } from '../lib/atmosphere.js';
import { fmtDuration } from '../lib/time.js';
import { useLiveSeconds } from '../lib/useLiveSeconds.js';
import Assistant from '../assistant/Assistant.jsx';
import { MORE, NAV } from '../lib/nav.js';
import CommandPalette from './CommandPalette.jsx';
import Scene from './Scene.jsx';
import Icon from './Icon.jsx';
import { ArrowIcon } from './ui.jsx';

const TRAIL = { today: 'Workspace', tasks: 'Tasks', focus: 'Focus studio', planner: 'Planner', insights: 'Insights',
  progress: 'Progress', wrapped: 'Study Wrapped', settings: 'Settings' };

export function Wordmark({ compact = false }) {
  return (
    <span className="flex items-center gap-2.5 min-[360px]:gap-3">
      <img src="/brand-mark.svg" alt="" className="size-8 rounded-[9px] ring-1 ring-white/15 min-[360px]:size-9" />
      <span className="leading-none">
        <span className="block text-[17px] font-bold tracking-[-.04em] text-white min-[360px]:text-[19px]">COGNI<span className="font-light">SCHED</span></span>
        {!compact && <span className="mt-1.5 hidden text-[8.5px] font-semibold tracking-[.34em] text-sky-300/90 sm:block">STUDY WITH INTENTION</span>}
      </span>
    </span>
  );
}

function AtmosphereMenu({ onPick }) {
  const current = useAtmosphere();
  return (
    <div role="menu" aria-label="Study atmosphere" className="menu-pop glass-strong absolute top-[calc(100%+14px)] right-0 w-72 max-w-full rounded-xl p-2 text-white shadow-2xl">
      <p className="px-3 pt-2 pb-2 text-[10px] font-bold tracking-[.2em] text-sky-300">STUDY ATMOSPHERE</p>
      {ATMOSPHERES.map(a => (
        <button key={a.id} type="button" role="menuitemradio" aria-checked={current === a.id} onClick={() => { setAtmosphere(a.id); onPick(); }}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-white/10 ${current === a.id ? 'bg-white/10' : ''}`}>
          <span className={`atmo-swatch atmo-${a.id} size-10 shrink-0 rounded-md ring-1 ring-white/20`} />
          <span className="min-w-0 flex-1"><span className="block text-sm">{a.name}</span><span className="block text-[11px] text-white/55">{a.note}</span></span>
          {current === a.id && <span className="text-sky-300" aria-hidden="true">✓</span>}
        </button>
      ))}
    </div>
  );
}

function MoreMenu({ page, includeMain = false }) {
  const items = includeMain ? [...NAV.map(n => ({ ...n, note: '' })), ...MORE] : MORE;
  return (
    <div role="menu" className="menu-pop glass-strong absolute top-[calc(100%+14px)] right-0 w-64 max-w-full rounded-xl p-2 text-white shadow-2xl">
      {items.map(item => (
        <a key={item.id} role="menuitem" href={`#/${item.id}`} aria-current={page === item.id ? 'page' : undefined}
          className={`btn-arrow flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-white/10 ${page === item.id ? 'bg-white/10' : ''}`}>
          <Icon name={item.id} className="size-[18px] text-sky-300" />
          <span className="min-w-0 flex-1"><span className="block text-sm">{item.label}</span>{item.note && <span className="block text-[11px] text-white/55">{item.note}</span>}</span>
          <ArrowIcon className="size-3.5 text-white/50" />
        </a>
      ))}
    </div>
  );
}

function Masthead({ page, onSearch }) {
  const { navigate, active } = useApp();
  const [condensed, setCondensed] = useState(false);
  const [menu, setMenu] = useState(null);                           // 'more' | 'atmosphere' | 'phone'
  const navRef = useRef(null);
  const [indicator, setIndicator] = useState(null);
  const activeKey = NAV.some(n => n.id === page) ? page : 'more';

  useEffect(() => {
    const onScroll = () => setCondensed(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {                                           // the highlight slides to the page you picked
    const measure = () => {
      const nav = navRef.current;
      const el = nav?.querySelector(`[data-nav="${activeKey}"]`);
      if (el) setIndicator({ x: el.getBoundingClientRect().left - nav.getBoundingClientRect().left, w: el.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeKey]);
  useEffect(() => setMenu(null), [page]);
  useEffect(() => {
    if (!menu) return undefined;
    const close = event => { if (!event.target.closest?.('[data-menu]')) setMenu(null); };
    const key = event => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [menu]);
  const toggle = name => setMenu(m => (m === name ? null : name));
  const iconButton = 'grid size-9 place-items-center min-[360px]:size-10 rounded-[9px] text-white/80 transition-colors hover:bg-white/10 hover:text-white';

  return (
    <header className="chrome safe-top fixed inset-x-3 top-3 z-40 sm:inset-x-5 sm:top-4 lg:inset-x-8">
      <div className={`masthead mx-auto flex max-w-[1400px] items-center justify-between gap-2 rounded-[14px] px-2.5 min-[360px]:gap-4 min-[360px]:px-3 sm:px-5 ${condensed ? 'is-condensed py-2' : 'py-2.5 lg:py-3.5'}`}>
        <button type="button" onClick={() => navigate('today')} aria-label="CogniSched, go to Today" className="min-w-0 rounded-lg text-left"><Wordmark compact={condensed} /></button>

        <nav ref={navRef} aria-label="Main" className="relative hidden items-center gap-0.5 lg:flex">
          {indicator && <span className="nav-indicator" style={{ width: indicator.w, transform: `translateX(${indicator.x}px)` }} />}
          {NAV.map(item => (
            <a key={item.id} data-nav={item.id} href={`#/${item.id}`} aria-current={page === item.id ? 'page' : undefined}
              className={`relative z-10 rounded-[9px] px-3.5 py-2.5 text-[13px] font-semibold transition-colors ${page === item.id ? 'text-white' : 'text-white/70 hover:text-white'}`}>{item.label}</a>
          ))}
          <div className="relative" data-menu>
            <button type="button" data-nav="more" aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => toggle('more')}
              className={`relative z-10 flex items-center gap-1 rounded-[9px] px-3.5 py-2.5 text-[13px] font-semibold transition-colors ${activeKey === 'more' ? 'text-white' : 'text-white/70 hover:text-white'}`}>
              More <Icon name="chevron" className={`size-3.5 transition-transform duration-300 ${menu === 'more' ? 'rotate-180' : ''}`} />
            </button>
            {menu === 'more' && <MoreMenu page={page} />}
          </div>
        </nav>

        <div className="flex shrink-0 items-center gap-0.5 min-[360px]:gap-1 sm:gap-2">
          <button type="button" className={iconButton} onClick={onSearch} aria-label="Search (Ctrl K)" title="Search · Ctrl K"><Icon name="search" className="size-[19px]" /></button>
          {/* On phones these menus hang from the header's right edge (not their button), so they stay on screen. */}
          <div className="sm:relative" data-menu>
            <button type="button" className={iconButton} aria-label="Choose study atmosphere" aria-haspopup="menu" aria-expanded={menu === 'atmosphere'} onClick={() => toggle('atmosphere')}><Icon name="sun" className="size-[19px]" /></button>
            {menu === 'atmosphere' && <AtmosphereMenu onPick={() => setMenu(null)} />}
          </div>
          <div className="sm:relative lg:hidden" data-menu>
            <button type="button" className={iconButton} aria-label="More pages" aria-haspopup="menu" aria-expanded={menu === 'phone'} onClick={() => toggle('phone')}><Icon name="more" className="size-[19px]" /></button>
            {menu === 'phone' && <MoreMenu page={page} />}
          </div>
          <button type="button" onClick={() => navigate('focus')}
            className="btn-arrow ml-1 hidden items-center gap-3 rounded-md bg-white px-4 py-2.5 text-[13px] font-semibold text-navy-900 shadow-[0_12px_28px_-16px_rgba(0,0,0,.8)] transition-colors hover:bg-sky-100 sm:flex">
            {active ? 'Back to focus' : 'Start focus'}<ArrowIcon direction="up-right" className="size-4" />
          </button>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="chrome-bottom chrome relative mt-24 border-t border-white/10 bg-navy-950/70">
      <div className="mx-auto max-w-[1400px] px-5 pt-12 pb-32 sm:px-8 md:pb-12">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-2xl font-bold tracking-[-.04em] text-white">COGNI<span className="font-light">SCHED</span></p>
            <p className="mt-2 text-xs tracking-wide text-white/55">Thoughtful planning. Intentional progress.</p>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-white/65">
            <a href="#/wrapped" className="hover:text-white">Study Wrapped</a>
            <a href="#/progress" className="hover:text-white">Progress</a>
            <a href="#/settings" className="hover:text-white">Settings</a>
            <span className="flex items-center gap-1.5 text-white/45"><Icon name="lock" className="size-3.5" />Your data stays in your account</span>
          </div>
        </div>
        <p className="mt-10 border-t border-white/10 pt-6 text-[10px] tracking-[.34em] text-white/35">PLAN · FOCUS · REFLECT</p>
      </div>
    </footer>
  );
}

export default function Shell({ page, children }) {
  const { user, navigate, active } = useApp();
  const seconds = useLiveSeconds(active);
  const [searching, setSearching] = useState(false);

  useEffect(() => {                                                 // Ctrl/⌘ K opens search from anywhere
    const onKey = event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearching(true); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); setSearching(false); }, [page]);

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only z-50 bg-white p-3 text-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      <Scene />
      <Masthead page={page} onSearch={() => setSearching(true)} />

      <div className="mx-auto max-w-[1400px] px-4 pt-24 sm:px-6 lg:px-8 lg:pt-32">
        <div className="chrome mb-8 hidden items-center justify-between text-xs text-white/60 md:flex">
          <span><a href="#/today" className="transition-colors hover:text-white">CogniSched</a><span className="mx-2.5 text-white/30">/</span><span className="text-white">{TRAIL[page]}</span></span>
          <span className="flex items-center gap-5">
            <span className="flex items-center gap-1.5"><Icon name="lock" className="size-3.5" />Private study space</span>
            <a href="#/wrapped" className="btn-arrow flex items-center gap-1.5 transition-colors hover:text-white">Weekly review<ArrowIcon className="size-3.5" /></a>
            <a href="#/settings" aria-label="Your settings" title={user.display_name}
              className="grid size-8 place-items-center rounded-full border border-white/30 text-[11px] font-semibold text-white transition-colors hover:border-white/60 hover:bg-white/10">{user.display_name.slice(0, 1).toUpperCase()}</a>
          </span>
        </div>
        <main id="main" className="pb-6 text-[#e8f1f7]">{children}</main>
      </div>
      <Footer />

      {active && page !== 'focus' && (
        <button type="button" onClick={() => navigate('focus')}
          className="chrome-bottom glass-strong toast-in fixed right-[5.25rem] bottom-[calc(6.625rem_+_var(--tabbar-inset))] z-40 flex items-center gap-2.5 rounded-full px-4 py-2.5 text-xs text-white shadow-2xl transition-transform hover:-translate-y-0.5 md:right-[6rem] md:bottom-[2.125rem]">
          {active.state === 'active' ? <span className="live-dot" /> : <span className="size-2 rounded-full bg-lamp" />}
          {active.state === 'active' ? 'Focusing' : 'Paused'} · <span className="tabular">{fmtDuration(seconds)}</span> · Open
        </button>
      )}

      <nav className="chrome-bottom glass-strong safe-bottom fixed inset-x-3 bottom-3 z-40 grid grid-cols-5 rounded-2xl px-1 pt-1.5 shadow-2xl md:hidden" aria-label="Main">
        {NAV.map(item => (
          <a key={item.id} href={`#/${item.id}`} aria-current={page === item.id ? 'page' : undefined}
            className={`flex flex-col items-center gap-0.5 rounded-xl py-1 text-[10px] transition-colors ${page === item.id ? 'font-semibold text-white' : 'text-white/55'}`}>
            <span className={`grid h-7 w-12 place-items-center rounded-full transition-colors duration-300 ${page === item.id ? 'bg-white/15 text-sky-200' : ''}`}><Icon name={item.id} /></span>{item.label}
          </a>
        ))}
      </nav>
      {searching && <CommandPalette onClose={() => setSearching(false)} />}
      <Assistant />
    </div>
  );
}
