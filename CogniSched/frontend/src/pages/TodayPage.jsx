import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Buddies from '../components/Buddies.jsx';
import ChronotypeQuiz from '../components/ChronotypeQuiz.jsx';
import Icon from '../components/Icon.jsx';
import RewardsCard from '../components/Rewards.jsx';
import { RiskBadge } from '../components/Risk.jsx';
import { ArrowIcon, Badge, Button, Card, Difficulty, Empty, Loading, PageIntro, StatBand, StatusBadge } from '../components/ui.jsx';
import { useApp } from '../lib/appContext.js';
import { fmtDay, fmtMinutes, fmtTime, greeting, relative, zonedDay } from '../lib/time.js';

const OPEN = ['PLANNED', 'RESCHEDULED', 'OVERDUE', 'IN_PROGRESS', 'AT_RISK'];
const CATEGORY = { DELAYED_START: 'Delayed start', CHRONIC_PATTERN: 'Recurring delay', UNDERESTIMATION: 'Underestimated',
  REPEATED_RESCHEDULE: 'Keeps moving', AT_RISK: 'At risk', FOCUS_DRIFT: 'Focus drift' };

// The next seven days and the deadlines that fall on each one.
function Runway({ open, tz, navigate }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const iso = new Date(Date.now() + i * 86400000).toISOString();
    const key = zonedDay(iso, tz);
    return { key, iso, due: open.filter(t => t.deadline && zonedDay(t.deadline, tz) === key) };
  });
  const [picked, setPicked] = useState(() => days.find(d => d.due.length)?.key || days[0].key);
  const day = days.find(d => d.key === picked) || days[0];
  return (
    <Card eyebrow="The next seven days" title="Your deadline runway" action={<Icon name="flag" className="size-5 text-sky-600" />}>
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {days.map(d => (
          <button key={d.key} type="button" aria-pressed={picked === d.key} onClick={() => setPicked(d.key)}
            className={`flex flex-col items-center rounded-[10px] border px-1 py-3 transition-all duration-300 sm:py-4 ${picked === d.key ? 'border-navy-700 bg-navy-700 text-white shadow-[0_14px_30px_-18px_rgba(22,68,102,.9)]' : d.due.length ? 'border-sky-200 bg-sky-100 text-navy-700 hover:-translate-y-0.5' : 'border-line bg-white text-muted hover:-translate-y-0.5'}`}>
            <span className="text-[9px] font-bold tracking-[.15em] uppercase opacity-70">{fmtDay(d.iso, tz, { weekday: 'short' })}</span>
            <span className="mt-1 text-xl font-light tabular sm:text-2xl">{Number(d.key.slice(-2))}</span>
            <span className={`mt-2 grid size-5 place-items-center rounded-full text-[10px] font-semibold ${d.due.length ? (picked === d.key ? 'bg-sky-300 text-navy-900' : 'bg-sky-500 text-white') : 'border border-current opacity-40'}`}>{d.due.length || '–'}</span>
          </button>
        ))}
      </div>
      <div className="mt-5 border-t border-line pt-4 text-sm">
        {day.due.length === 0 ? <p className="text-xs text-muted">No deadlines on {fmtDay(day.iso, tz, { weekday: 'long' })}. Choose another day to see what's due.</p> : (
          <ul className="space-y-2">
            {day.due.map(t => (
              <li key={t.task_id} className="flex items-center justify-between gap-3">
                <span className="min-w-0"><span className="block truncate text-ink">{t.title}</span><span className="text-xs text-muted">{t.subject} · due {fmtTime(t.deadline, tz)} · {fmtMinutes(t.remaining_minutes)} left</span></span>
                <button type="button" className="btn-arrow flex shrink-0 items-center gap-1 text-xs font-semibold text-sky-600" onClick={() => navigate(`focus?task=${t.task_id}`)}>Focus<ArrowIcon className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default function TodayPage() {
  const { user, version, navigate, toast, refresh } = useApp();
  const tz = user.timezone;
  const [data, setData] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [rewards, setRewards] = useState(null);
  const [risk, setRisk] = useState(null);
  const [quiz, setQuiz] = useState(false);

  useEffect(() => {
    Promise.all([api('/api/tasks'), api('/api/planner/week'), api('/api/alerts'), api('/api/insights')])
      .then(([tasks, week, alerts, insights]) => setData({ tasks: tasks.tasks, today: week.days[0], alerts: alerts.alerts, summary: insights.summary }))
      .catch(error => toast(error.message, 'error'));
    api('/api/rewards').then(setRewards).catch(() => {});
  }, [version, toast]);

  const nextId = data ? (data.tasks.filter(t => OPEN.includes(t.status) && t.planned_start_time && t.status !== 'AT_RISK')
    .sort((a, b) => a.planned_start_time.localeCompare(b.planned_start_time))[0]?.task_id) : null;
  useEffect(() => {
    setRisk(null);
    if (nextId) api(`/api/tasks/${nextId}/risk`).then(r => setRisk(r.risk)).catch(() => {});
  }, [nextId]);

  if (!data) return <Loading label="Loading your day…" />;
  const open = data.tasks.filter(t => OPEN.includes(t.status));
  const next = open.filter(t => t.planned_start_time && t.status !== 'AT_RISK')
    .sort((a, b) => a.planned_start_time.localeCompare(b.planned_start_time))[0] || open[0];
  const alerts = data.alerts.filter(a => a.is_active && !a.acknowledged).slice(0, 6);
  const atRisk = open.filter(t => t.status === 'AT_RISK');
  const weekday = new Date().toLocaleDateString('en-GB', { timeZone: tz, weekday: 'long' });
  const s = data.summary;
  const taskBlocks = data.today.blocks.filter(b => b.kind === 'task').length;

  const seed = async () => {
    setSeeding(true);
    try { await api('/api/demo/seed', { method: 'POST' }); toast('Sample data loaded. Everything marked “sample” can be removed in Settings.'); refresh(); }
    catch (error) { toast(error.message, 'error'); }
    finally { setSeeding(false); }
  };
  const dismiss = async alert => { await api(`/api/alerts/${alert.alert_id}`, { method: 'PATCH', body: { acknowledged: true } }).catch(() => {}); refresh(); };

  return (
    <div className="stagger space-y-6">
      <PageIntro index="Your workspace" title={`${greeting(tz)}, ${user.display_name.split(' ')[0]}.`} accent={next ? 'One clear next step.' : 'A fresh start.'} accentBreak
        subtitle={`${fmtDay(new Date().toISOString(), tz, { weekday: 'long', day: 'numeric', month: 'long' })} · ${taskBlocks ? `${taskBlocks} study block${taskBlocks === 1 ? '' : 's'} planned today` : 'nothing planned today yet'}`}
        actions={<><Button variant="onDark" onClick={() => navigate('planner')}>Plan my week</Button><Button arrow onClick={() => navigate('tasks?new=1')}>New task</Button></>} />

      <StatBand items={[
        { label: 'Open tasks', value: s.open, unit: 'tasks', detail: `${s.at_risk} at risk` },
        (s.focus_minutes_7d || 0) >= 120
          ? { label: 'Focus this week', value: Math.round(s.focus_minutes_7d / 6) / 10, unit: 'hours', detail: `${s.sessions_7d} sessions` }
          : { label: 'Focus this week', value: Math.round(s.focus_minutes_7d || 0), unit: 'min', detail: `${s.sessions_7d} sessions` },
        { label: 'Finished on time', value: s.on_time_rate ?? '—', unit: s.on_time_rate === null ? '' : '%', detail: 'of completed tasks' },
        { label: 'Delayed starts', value: s.delayed_start_rate ?? '—', unit: s.delayed_start_rate === null ? '' : '%', detail: 'started 30+ min late' },
      ]} />

      {(weekday === 'Monday' || !user.chronotype) && (
        <div className={`grid gap-3 ${weekday === 'Monday' && !user.chronotype ? 'lg:grid-cols-2' : ''}`}>
          {weekday === 'Monday' && (
            <a href="#/wrapped" className="glass btn-arrow flex items-center justify-between gap-3 rounded-[14px] px-5 py-4 text-sm text-white transition-colors hover:bg-white/10">
              <span><strong className="font-semibold">New week, fresh start.</strong> <span className="text-white/70">Your Study Wrapped for last week is ready.</span></span><ArrowIcon className="text-sky-300" />
            </a>
          )}
          {!user.chronotype && (
            <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-5 py-4 text-sm text-white">
              <span><strong className="font-semibold">Morning or evening person?</strong> <span className="text-white/70">A 1-minute quiz helps CogniSched pick your best study hours from day one.</span></span>
              <Button size="sm" variant="light" onClick={() => setQuiz(true)}>Take the quiz</Button>
            </div>
          )}
        </div>
      )}
      {quiz && <ChronotypeQuiz onClose={() => { setQuiz(false); refresh(); }} />}

      <div className="grid items-start gap-6 lg:grid-cols-[1.55fr_1fr]">
        <div className="space-y-6">
          <section className="glass-strong relative overflow-hidden rounded-[14px] p-6 text-white sm:p-8">
            {next ? (
              <div className="relative">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold tracking-[.2em]"><span className="live-dot" /><span className="text-sky-300">NEXT UP</span><StatusBadge status={next.status} /></div>
                <p className="mt-4 text-2xl leading-tight font-normal tracking-[-.02em] sm:text-[28px]">{next.title}</p>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-white/70">{next.subject} · {fmtMinutes(next.remaining_minutes)} · <Difficulty value={next.difficulty_level} /> · {next.planned_start_time ? `${fmtDay(next.planned_start_time, tz)} ${fmtTime(next.planned_start_time, tz)} (${relative(next.planned_start_time)})` : 'not scheduled'}</p>
                {next.schedule_note && <p className="mt-3 text-[12px] leading-5 text-white/60">✧ {next.schedule_note}</p>}
                {risk && next.task_id === nextId && <p className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-white/70"><RiskBadge risk={risk} />{risk.level !== 'low' && 'Try “just 2 minutes” to get going.'}</p>}
                {next.then_action && <p className="editorial mt-3 text-[15px] text-sky-200">If {next.if_cue}, then I will {next.then_action}.</p>}
                <div className="mt-6 h-px w-full bg-white/10"><div className="grow-x h-px w-24 bg-sky-300" /></div>
                <div className="mt-6 flex flex-wrap gap-2">
                  <Button variant="light" arrow onClick={() => navigate(`focus?task=${next.task_id}`)}>Start focus</Button>
                  <Button variant="onDark" onClick={() => navigate(`focus?task=${next.task_id}&start=1&small=1`)}>Just 2 minutes</Button>
                  <Button variant="onDark" onClick={() => navigate('tasks')}>All tasks</Button>
                </div>
              </div>
            ) : (
              <div className="relative">
                <p className="text-[10px] font-bold tracking-[.2em] text-sky-300">GET STARTED</p>
                <p className="mt-4 text-2xl font-normal tracking-[-.02em]">Add what's on your plate. CogniSched finds the right hour for each piece.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Button variant="light" arrow onClick={() => navigate('tasks?new=1')}>Add your first task</Button>
                  <Button variant="onDark" disabled={seeding} onClick={seed}>{seeding ? 'Loading…' : 'Load sample data for a demo'}</Button>
                </div>
              </div>
            )}
          </section>

          <Card eyebrow="Today's plan" title={`${fmtMinutes(data.today.planned_minutes)} planned of ${fmtMinutes(data.today.budget_minutes)}`}
            action={<button type="button" aria-label="Open the week planner" onClick={() => navigate('planner')} className="btn-arrow grid size-10 place-items-center rounded-full border border-line text-navy-700 transition-colors hover:border-sky-200 hover:bg-sky-100"><ArrowIcon /></button>}>
            {data.today.blocks.length === 0 ? <Empty>Nothing scheduled today. {open.length ? 'Your tasks are planned for later days.' : ''}</Empty> : (
              <ol className="relative space-y-3 before:absolute before:top-3 before:bottom-3 before:left-[4.35rem] before:w-px before:bg-line sm:before:left-[5.85rem]">
                {data.today.blocks.map((block, i) => {
                  const done = ['COMPLETED', 'REVIEWED'].includes(block.status);
                  return (
                    <li key={`${block.kind}-${block.task_id ?? i}-${block.planned_start_time}`} className="relative flex items-center gap-4">
                      <span className="w-[3.6rem] shrink-0 text-right text-[11px] leading-4 text-muted tabular sm:w-[5rem]">{fmtTime(block.planned_start_time, tz)}<span className="block opacity-70">{fmtTime(block.planned_end_time, tz)}</span></span>
                      <span className={`relative z-10 size-2.5 shrink-0 rounded-full ring-4 ring-paper ${block.kind === 'commitment' ? 'bg-[#cdd7e0]' : done ? 'bg-sky-300' : 'bg-sky-500'}`} />
                      <div className={`flex min-w-0 flex-1 items-center gap-3 rounded-[10px] border px-4 py-3 ${block.kind === 'commitment' ? 'border-dashed border-[#e7d9bf] bg-[#fdf8ef]' : 'border-sky-200/70 bg-white'}`}>
                        <span className="min-w-0 flex-1 text-sm">{block.kind === 'commitment' ? <span className="text-[#8a611a]">{block.title}<span className="block text-[11px] text-muted">Fixed commitment</span></span> : <span className={done ? 'text-[#93a4b3] line-through' : 'text-ink'}>{block.title}</span>}</span>
                        {block.kind === 'task' && <span className="hidden sm:inline-flex"><Difficulty value={block.difficulty_level} /></span>}
                        {block.kind === 'task' && !done && <button type="button" aria-label={`Focus on ${block.title}`} className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-sky-600 transition-colors hover:border-sky-500 hover:bg-sky-500 hover:text-white" onClick={() => navigate(`focus?task=${block.task_id}`)}>▶</button>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>

          <Runway open={open} tz={tz} navigate={navigate} />
        </div>

        <div className="space-y-6">
          <Card eyebrow="Behaviour feedback" title="Alerts for you" action={<Button size="sm" variant="ghost" onClick={() => navigate('insights')}>Insights</Button>}>
            {atRisk.map(task => (
              <div key={task.task_id} className="mb-2 rounded-xl border border-[#f3cfc6] bg-[#fbe9e4] p-3 text-xs leading-5 text-[#8f2f22]">
                <strong>{task.title}</strong> can't fit before its deadline. {task.schedule_note}
                <div className="mt-2"><button type="button" className="underline" onClick={() => navigate('tasks')}>Extend deadline or split it</button></div>
              </div>
            ))}
            {alerts.length === 0 && atRisk.length === 0 ? <Empty>No alerts. Finish a few planned sessions and CogniSched will show your delay patterns here.</Empty> : (
              <ul className="space-y-2">
                {alerts.filter(a => a.alert_category !== 'AT_RISK').map(alert => (
                  <li key={alert.alert_id} className="rounded-xl border border-line bg-white p-3 text-xs leading-5">
                    <div className="flex items-center justify-between gap-2"><Badge tone={alert.alert_category === 'CHRONIC_PATTERN' ? 'red' : 'amber'}>{CATEGORY[alert.alert_category]}</Badge><button type="button" className="text-muted hover:underline" onClick={() => dismiss(alert)}>Dismiss</button></div>
                    <p className="mt-2 text-[#4d6577]">{alert.message}</p>
                    {alert.support && <p className="mt-1.5 text-navy-700">✧ {alert.support}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <RewardsCard data={rewards} />
          <button type="button" onClick={() => navigate('focus')}
            className="atmo-swatch atmo-library lift group relative block min-h-56 w-full overflow-hidden rounded-[14px] p-7 text-left text-white ring-1 ring-white/15">
            <span aria-hidden="true" className="absolute inset-0 bg-linear-to-t from-navy-950/90 via-navy-900/40 to-navy-900/10 transition-opacity duration-500 group-hover:opacity-80" />
            <span className="relative block text-[10px] font-bold tracking-[.2em] text-sky-300">YOUR FOCUS STUDIO</span>
            <span className="editorial relative mt-16 block text-[26px] leading-tight">Close the noise.<br />Open the possibilities.</span>
            <span className="btn-arrow relative mt-4 flex items-center gap-2 text-xs font-semibold">Begin a session<ArrowIcon className="size-4" /></span>
          </button>
          <Buddies compact />
        </div>
      </div>
    </div>
  );
}
