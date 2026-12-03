import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, bootstrap, setAuthLostHandler, setCsrfToken } from './api.js';
import NudgeModal from './components/NudgeModal.jsx';
import Shell from './components/Shell.jsx';
import { notify } from './focus/alarm.js';
import AuthPage from './pages/AuthPage.jsx';
import FocusPage from './pages/FocusPage.jsx';
import InsightsPage from './pages/InsightsPage.jsx';
import PlannerPage from './pages/PlannerPage.jsx';
import ProgressPage from './pages/ProgressPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import TasksPage from './pages/TasksPage.jsx';
import TodayPage from './pages/TodayPage.jsx';
import WrappedPage from './pages/WrappedPage.jsx';
import { AppContext } from './lib/appContext.js';
import { fmtDateTime, fmtTime } from './lib/time.js';
import { useOpenModals } from './components/ui.jsx';

const PAGES = { today: TodayPage, tasks: TasksPage, planner: PlannerPage, focus: FocusPage, insights: InsightsPage, settings: SettingsPage,
  progress: ProgressPage, wrapped: WrappedPage };
const SYSTEM_TIMER_MS = 60000;

function readRoute() {
  const [path, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
  return { page: PAGES[path] ? path : 'today', params: Object.fromEntries(new URLSearchParams(query)) };
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState('');
  const [route, setRoute] = useState(readRoute);
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [active, setActive] = useState(null);
  const [nudges, setNudges] = useState([]);
  const activeRef = useRef(null);
  activeRef.current = active;
  const openModals = useOpenModals();

  const toast = useCallback((message, tone = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts(list => [...list.slice(-3), { id, message, tone }]);
    setTimeout(() => setToasts(list => list.filter(item => item.id !== id)), tone === 'error' ? 7000 : 4500);
  }, []);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  const navigate = useCallback(path => { window.location.hash = `#/${path}`; }, []);

  useEffect(() => {
    const onHash = () => { setRoute(readRoute()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    setAuthLostHandler(() => { setUser(null); setActive(null); });
    bootstrap().then(result => setUser(result.user)).catch(error => setFatal(error.message)).finally(() => setReady(true));
  }, []);

  // The Chapter 3 "System Timer": ask the server to reschedule overdue tasks every minute while the app is open.
  useEffect(() => {
    if (!user) return undefined;
    let stopped = false;
    const tick = async () => {
      if (document.hidden || stopped) return;
      try {
        const result = await api('/api/planner/run', { method: 'POST' });
        for (const event of result.events) {
          toast(event.support || (event.outcome === 'RESCHEDULED'
            ? `“${event.title}” was missed, so it moved to ${fmtDateTime(event.new_start, user.timezone)}.`
            : `“${event.title}” is at risk: ${event.reason}`), event.outcome === 'RESCHEDULED' ? 'info' : 'error');
        }
        for (const cheer of result.cheers || []) toast(`👏 ${cheer.from}: ${cheer.message}`);
        if (result.nudges?.length) {
          const focusing = activeRef.current;
          if (focusing) {                                            // never interrupt a focus session with a pop-up
            for (const item of result.nudges) {
              if (item.task.task_id !== focusing.task_id) toast(`Coming up: “${item.task.title}” at ${fmtTime(item.task.planned_start_time, user.timezone)}. No rush, finish this session first.`);
            }
          } else {
            setNudges(list => [...list, ...result.nudges]);
            if (document.hidden) notify('CogniSched', result.nudges[0].support.message);
          }
        }
        if (result.events.length || result.new_alerts.length) refresh();
      } catch { /* offline: try again next minute */ }
    };
    tick();
    const handle = setInterval(tick, SYSTEM_TIMER_MS);
    const onVisible = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; clearInterval(handle); document.removeEventListener('visibilitychange', onVisible); };
  }, [user?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user) return;
    api('/api/sessions/active').then(result => setActive(result.session)).catch(() => {});
  }, [user?.user_id, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = useCallback((result) => { setCsrfToken(result.csrfToken); setUser(result.user); navigate('today'); }, [navigate]);
  const signOut = useCallback(async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* already signed out */ }
    setUser(null); setActive(null); setVersion(0);
  }, []);

  const value = useMemo(() => ({ user, setUser, toast, version, refresh, navigate, route, active, setActive, signOut }),
    [user, toast, version, refresh, navigate, route, active, signOut]);
  // One nudge at a time, only when no session is running and no other dialog is open; stale ones are skipped.
  const nudge = active || openModals > 0 ? null
    : nudges.find(item => Date.parse(item.task.planned_start_time) + 30 * 60000 > Date.now());

  if (!ready) return (
    <main role="status" className="grid min-h-screen place-items-center bg-navy-900 text-sm text-white/70">
      <span className="flex flex-col items-center gap-4"><img src="/brand-mark.svg" alt="" className="size-12 animate-pulse rounded-xl" />Loading CogniSched…</span>
    </main>
  );
  if (fatal) return (
    <main className="grid min-h-screen place-items-center bg-navy-900 p-8 text-center text-white">
      <div className="max-w-md">
        <img src="/brand-mark.svg" alt="" className="mx-auto size-12 rounded-xl" />
        <h1 className="mt-5 text-2xl font-medium tracking-tight">CogniSched can't reach its server</h1>
        <p className="mt-3 text-sm leading-7 text-white/70">{fatal}</p>
        <button type="button" className="mt-6 rounded-md bg-white px-5 py-2.5 text-sm font-semibold text-navy-900 hover:bg-sky-100" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </main>
  );

  const Page = PAGES[route.page];
  return (
    <AppContext.Provider value={value}>
      {user ? <Shell page={route.page}><Page key={route.page} params={route.params} /></Shell> : <AuthPage onSignedIn={signIn} />}
      {user && nudge && <NudgeModal key={nudge.prediction.prediction_id} nudge={nudge} onClose={() => setNudges(list => list.filter(item => item !== nudge))} />}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(10.5rem_+_var(--tabbar-inset))] z-[70] flex flex-col items-center gap-2 px-4 md:bottom-6" aria-live="polite">
        {toasts.map(item => (
          <div key={item.id} role="status" className={`toast-in pointer-events-auto max-w-md rounded-xl px-4 py-3 text-center text-xs leading-6 shadow-2xl ${item.tone === 'error' ? 'border border-[#e3b3a8] bg-[#fbe9e4] text-[#8f2f22]' : 'glass-strong text-white'}`}>{item.message}</div>
        ))}
      </div>
    </AppContext.Provider>
  );
}
