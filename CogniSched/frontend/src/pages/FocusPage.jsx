// FR3 focus session (planned vs actual) + the webcam focus coach + reflection / cue review.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLiveSeconds } from '../lib/useLiveSeconds.js';
import Icon from '../components/Icon.jsx';
import { Badge, Button, Card, Difficulty, Empty, Modal, PageIntro, Scale } from '../components/ui.jsx';
import { Plant } from '../components/FocusPlant.jsx';
import { RiskBadge } from '../components/Risk.jsx';
import { NOTES_EVENT, openAssistant } from '../assistant/events.js';
import { LABELS } from '../focus/distractionEngine.js';
import FocusMonitor from '../focus/FocusMonitor.jsx';
import { playBreakChime, unlockAudio } from '../focus/alarm.js';
import { useFocusMonitor } from '../focus/useFocusMonitor.js';
import { ATMOSPHERES, setAtmosphere, setImmersive, useAtmosphere, useImmersive } from '../lib/atmosphere.js';
import { useApp } from '../lib/appContext.js';
import { fmtDateTime, fmtDuration, fmtMinutes, fmtTime, uid } from '../lib/time.js';

const OPEN = ['PLANNED', 'RESCHEDULED', 'OVERDUE', 'AT_RISK'];
const CUE_CHOICES = [['distraction', 'Distraction'], ['study_reference', 'Study reference'], ['break', 'Break'], ['other', 'Other']];

function Picker({ tasks, initial, onStart, busy, onSelect }) {
  const { user } = useApp();
  const [taskId, setTaskId] = useState(initial || tasks[0]?.task_id || '');
  const [risk, setRisk] = useState(null);
  useEffect(() => { if (!taskId && tasks[0]) setTaskId(tasks[0].task_id); }, [tasks, taskId]);
  useEffect(() => { if (initial) setTaskId(initial); }, [initial]);
  useEffect(() => { onSelect?.(taskId); }, [taskId, onSelect]);
  useEffect(() => {
    setRisk(null);
    if (taskId) api(`/api/tasks/${taskId}/risk`).then(r => setRisk(r.risk)).catch(() => {});
  }, [taskId]);
  const task = tasks.find(t => String(t.task_id) === String(taskId));
  const delay = task?.planned_start_time ? Math.round((Date.now() - new Date(task.planned_start_time)) / 60000) : null;
  if (!tasks.length) return <Empty action={<a className="inline-block rounded-xl bg-navy-700 px-4 py-2.5 text-sm text-sky-100" href="#/tasks?new=1">Add a task</a>}>You have no open tasks to focus on.</Empty>;
  return (
    <Card eyebrow="Start a focus session" title="What will you work on?">
      <select value={taskId} onChange={e => setTaskId(e.target.value)} aria-label="Task" className="w-full rounded-lg border border-[#d5dee6] bg-white px-3 py-3 text-base">
        {tasks.map(t => <option key={t.task_id} value={t.task_id}>{t.title} — {t.subject}</option>)}
      </select>
      {task && (
        <div className="mt-4 rounded-xl bg-[#f3f6f9] p-4 text-sm leading-6 text-[#4d6577]">
          <p>Planned for <strong>{fmtDateTime(task.planned_start_time, user.timezone)}</strong> · {fmtMinutes(task.remaining_minutes || task.estimated_duration_minutes)} left · <Difficulty value={task.difficulty_level} /></p>
          {delay !== null && <p className="mt-1 text-xs">{delay > 30 ? `Starting now is ${delay} minutes after the plan — this will be recorded as a delayed start.` : delay > 0 ? `Starting ${delay} minutes after the plan (within the 30-minute allowance).` : `Starting ${Math.abs(delay)} minutes early. Nice.`}</p>}
          {risk && <p className="mt-2 flex flex-wrap items-center gap-2 text-xs"><RiskBadge risk={risk} /><span className="text-muted">{risk.summary}</span></p>}
          {task.then_action && <p className="mt-2 text-xs text-navy-700">✧ Your plan: if {task.if_cue}, then I will {task.then_action}.</p>}
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="lg" disabled={!task || busy} onClick={() => onStart(Number(taskId))}>▶ Start focusing</Button>
        <Button size="lg" variant="secondary" disabled={!task || busy} onClick={() => onStart(Number(taskId), true)}>Start with just 2 minutes</Button>
      </div>
      <p className="mt-3 text-xs leading-6 text-muted">Hard to begin? “Just 2 minutes” lowers the bar. You can stop after two minutes, but most people keep going.</p>
      <p className="mt-4 text-xs leading-6 text-muted">The camera coach turns on as soon as you start and stays on for the whole session. It warns you with a sound when it sees a phone or gadget, when you look away or down, leave your desk or close your eyes for too long.</p>
    </Card>
  );
}

function Reflection({ session, cues, onLabel, onSubmit, onCancel, result, awayMinutes }) {
  const minutesSoFar = Math.floor((session.live_active_seconds || session.active_seconds || 0) / 60);
  const suspicious = awayMinutes > 0 || minutesSoFar > 2 * session.planned_duration_snapshot + 30;
  const [values, setValues] = useState({ productivity_rating: null, mental_effort: null, task_completed: false, self_reported_delay: null, reflection: '',
    removed_minutes: Math.min(awayMinutes, minutesSoFar) });
  const [busy, setBusy] = useState(false);
  const askDelay = session.is_first_session && session.planned_start_snapshot;
  const set = (key, value) => setValues(v => ({ ...v, [key]: value }));
  if (result) {
    return (
      <Modal title="Session saved" onClose={onCancel}>
        <div className="space-y-3 text-sm leading-6">
          <p>You focused for <strong>{fmtMinutes(result.session.actual_duration_minutes)}</strong>{result.session.start_deviation_minutes !== null ? <> and started <strong>{Math.abs(Math.round(result.session.start_deviation_minutes))} min</strong> {result.session.start_deviation_minutes >= 0 ? 'after' : 'before'} the plan</> : null}.</p>
          {result.session.monitored_seconds > 0 && <p>The camera saw you facing your work for <strong>{100 - Math.round((100 * result.session.distracted_seconds) / result.session.monitored_seconds)}%</strong> of the monitored time ({result.session.cue_count} cues).</p>}
          {result.new_alerts.map(a => <p key={a.alert_id} className="rounded-lg bg-[#fbf1dd] p-2.5 text-xs text-[#8a611a]">⚑ {a.message}</p>)}
          {result.reschedule_events.map(e => <p key={e.task_id} className="rounded-lg bg-[#e8f1f5] p-2.5 text-xs text-[#3d6b80]">↻ “{e.title}” {e.outcome === 'RESCHEDULED' ? 'was rescheduled' : `is at risk: ${e.reason}`}</p>)}
          {result.support && <p className="rounded-lg bg-sky-100 p-2.5 text-xs leading-5 text-navy-700">✧ {result.support}</p>}
          {result.xp_gained > 0 && <p className="text-center text-lg font-medium text-sky-600">+{result.xp_gained} XP <a href="#/progress" className="text-xs font-normal underline">see progress</a></p>}
          {result.camera_score !== null && result.camera_score !== undefined && <p className="text-xs text-muted">Camera focus score {result.camera_score}/5 was blended with your rating (60% you, 40% camera) → {result.blended_rating}/5.</p>}
          {result.profile_slot !== null && <p className="text-xs text-muted">Your productivity profile for {String(Math.floor(result.profile_slot / 60)).padStart(2, '0')}:{String(result.profile_slot % 60).padStart(2, '0')} was updated.</p>}
          <Button onClick={onCancel} className="w-full">Done</Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="How did it go?" onClose={busy ? undefined : onCancel} wide>
      <div className="space-y-5">
        <div><p className="text-sm font-medium">How productive did this session feel?</p><Scale name="Productivity" value={values.productivity_rating} onChange={n => set('productivity_rating', n)} labels={['Struggled', 'Slow', 'Okay', 'Good', 'In the zone']} /></div>
        <div><p className="text-sm font-medium">How much mental effort did it take?</p><Scale name="Mental effort" value={values.mental_effort} onChange={n => set('mental_effort', n)} labels={['Very low', 'Low', 'Medium', 'High', 'Very high']} /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset><legend className="text-sm font-medium">Is the whole task finished?</legend>
            <div className="mt-2 flex gap-2">{[[true, 'Yes, finished'], [false, 'Not yet']].map(([v, l]) => <Button key={l} size="sm" variant={values.task_completed === v ? 'primary' : 'ghost'} onClick={() => set('task_completed', v)}>{l}</Button>)}</div>
          </fieldset>
          {askDelay && <fieldset><legend className="text-sm font-medium">Did you put off starting this?</legend>
            <div className="mt-2 flex flex-wrap gap-2">{[[true, 'Yes'], [false, 'No'], [null, 'Not sure']].map(([v, l]) => <Button key={l} size="sm" variant={values.self_reported_delay === v ? 'primary' : 'ghost'} onClick={() => set('self_reported_delay', v)}>{l}</Button>)}</div>
          </fieldset>}
        </div>
        {suspicious && (
          <label className="block rounded-xl border border-[#f0dfba] bg-[#fbf1dd] p-3 text-xs leading-5 text-[#8a611a]">
            The timer ran {minutesSoFar} minutes{awayMinutes > 0 ? ` and you were away about ${awayMinutes} minutes` : ', much longer than planned'}. Remove time you weren't studying:
            <span className="mt-1.5 flex items-center gap-2"><input type="number" min="0" max={minutesSoFar} value={values.removed_minutes} onChange={e => set('removed_minutes', Math.max(0, Math.min(minutesSoFar, Number(e.target.value) || 0)))} className="w-24 rounded-md border border-[#e5cf9f] bg-white px-2 py-1 text-sm" aria-label="Minutes to remove" /> minutes</span>
          </label>
        )}
        {cues.length > 0 && (
          <div>
            <p className="text-sm font-medium">Review what the camera noticed</p>
            <p className="text-xs text-muted">Looking away can be thinking or reading. Your labels make the detection results honest.</p>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
              {cues.map(cue => (
                <li key={cue.client_id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-xs"><strong>{LABELS[cue.cue_type]}</strong> · {fmtTime(cue.started_at)} · {Math.round(cue.duration_seconds)}s</span>
                  {cue.cue_type !== 'yawn' && <span className="flex flex-wrap gap-1">{CUE_CHOICES.map(([value, label]) => (
                    <button key={value} type="button" disabled={!cue.event_id} onClick={() => onLabel(cue, value)}
                      className={`rounded-md border px-2 py-1 text-[11px] ${cue.user_label === value ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line'}`}>{label}</button>))}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <label className="block text-sm font-medium">Reflection (optional)
          <textarea className="mt-1.5 w-full rounded-lg border border-[#d5dee6] p-3 text-sm" rows={2} maxLength={2000} value={values.reflection} onChange={e => set('reflection', e.target.value)} placeholder="What helped or got in the way?" />
        </label>
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy} onClick={async () => { setBusy(true); try { await onSubmit(values); } finally { setBusy(false); } }}>{busy ? 'Saving…' : 'Save session'}</Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>Back to session</Button>
        </div>
      </div>
    </Modal>
  );
}

// The session timer as a ring: it fills towards your estimate and breathes slowly while you focus.
function FocusRing({ pct, seconds, alarm, breathing, label, caption }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <div className={`relative mx-auto aspect-square w-full max-w-[290px] ${breathing ? 'is-breathing' : ''}`}>
      <div className={`focus-ring-halo absolute inset-[8%] rounded-full blur-2xl ${alarm ? 'bg-alarm/45' : pct > 150 ? 'bg-lamp/30' : 'bg-sky-400/25'}`} />
      <svg viewBox="0 0 100 100" className="relative size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="1.6" />
        <circle className="focus-ring-arc" cx="50" cy="50" r={r} fill="none" stroke={alarm ? '#e0533c' : pct > 150 ? '#d3955c' : '#8cc4e2'}
          strokeWidth="2.4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, pct) / 100)} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <p className="text-[10px] font-bold tracking-[.25em] text-sky-300">{label}</p>
        <p className="mt-2 text-[44px] leading-none font-light tracking-tight text-white tabular sm:text-[56px]" aria-live="off">{fmtDuration(seconds)}</p>
        <p className="mt-3 max-w-[11rem] text-[11px] leading-4 text-white/60">{caption}</p>
      </div>
    </div>
  );
}

// Notes for this task (or free focus), saved in this browser as you type.
function Scratchpad({ storageKey }) {
  const [note, setNote] = useState(() => { try { return localStorage.getItem(storageKey) || ''; } catch { return ''; } });
  const [status, setStatus] = useState('Saved in this browser');
  useEffect(() => {
    const handle = setTimeout(() => {
      try { localStorage.setItem(storageKey, note); setStatus('Saved in this browser'); } catch { setStatus('Not saved: this browser blocks storage'); }
    }, 400);
    return () => clearTimeout(handle);
  }, [note, storageKey]);
  useEffect(() => {                                                  // "Save to notes" from the study assistant
    const onAdd = event => {
      const { key, text } = event.detail || {};
      if (key !== storageKey || !text) return;
      setNote(current => (current.includes(text) ? current : `${current.trimEnd()}${current.trim() ? '\n\n' : ''}${text}`).slice(0, 5000));
      setStatus('Saving…');
    };
    window.addEventListener(NOTES_EVENT, onAdd);
    return () => window.removeEventListener(NOTES_EVENT, onAdd);
  }, [storageKey]);
  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-3"><label htmlFor="focus-notes" className="text-[10px] font-bold tracking-[.2em] text-sky-600 uppercase">Session scratchpad</label><span className="text-[11px] text-muted">{status}</span></div>
      <textarea id="focus-notes" maxLength={5000} rows={5} value={note} onChange={e => { setNote(e.target.value); setStatus('Saving…'); }}
        placeholder="Park a stray thought here and get back to work."
        className="mt-3 w-full resize-y rounded-lg border border-[#d5dee6] bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_27px,#e6ecf1_27px,#e6ecf1_28px)] bg-white px-3 py-1.5 text-sm leading-7 text-ink placeholder:text-[#98a8b6] focus:border-sky-400 focus:ring-4 focus:ring-sky-100 focus-visible:outline-none" />
      <p className="mt-1.5 text-[11px] text-muted">Each task keeps its own notes. They stay on this device.</p>
    </div>
  );
}

function SceneCard({ notesKey }) {
  const atmosphere = useAtmosphere();
  const immersive = useImmersive();
  return (
    <Card eyebrow="Set the scene" title="Your space, your rhythm"
      action={<Button size="sm" variant="ghost" onClick={() => setImmersive(!immersive)}><Icon name="expand" className="size-4" />{immersive ? 'Exit immersive' : 'Immersive view'}</Button>}>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Study atmosphere">
        {ATMOSPHERES.map(a => (
          <button key={a.id} type="button" aria-pressed={atmosphere === a.id} onClick={() => setAtmosphere(a.id)}
            className={`group rounded-[10px] border bg-white p-1.5 text-left transition-all duration-300 ${atmosphere === a.id ? 'border-sky-500 shadow-[0_0_0_3px_rgba(16,124,174,.15)]' : 'border-line hover:-translate-y-0.5 hover:border-sky-200'}`}>
            <span className={`atmo-swatch atmo-${a.id} relative block h-16 overflow-hidden rounded-md sm:h-20`}>{atmosphere === a.id && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-sky-500 text-[10px] text-white">✓</span>}</span>
            <span className="mt-2 block px-1 text-xs font-medium text-ink">{a.name}</span>
            <span className="hidden px-1 pb-1 text-[10px] leading-4 text-muted sm:block">{a.note}</span>
          </button>
        ))}
      </div>
      <Scratchpad key={notesKey} storageKey={`cognisched.notes.${notesKey}`} />
    </Card>
  );
}

export default function FocusPage({ params }) {
  const { user, setUser, active, setActive, toast, refresh, navigate, version } = useApp();
  const [tasks, setTasks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [cues, setCues] = useState([]);
  const [reflecting, setReflecting] = useState(null);             // snapshot of the session being reviewed
  const [result, setResult] = useState(null);
  const [breakNotice, setBreakNotice] = useState('');
  const [smallStart, setSmallStart] = useState(false);
  const [smallDone, setSmallDone] = useState(false);
  const [fatiguePlan, setFatiguePlan] = useState(null);
  const [awayMinutes, setAwayMinutes] = useState(0);
  const [buddiesFocusing, setBuddiesFocusing] = useState([]);
  const [pickedId, setPickedId] = useState(null);
  const pending = useRef([]);
  const autostarted = useRef(false);
  const seconds = useLiveSeconds(active);
  const settings = user.monitor_settings;
  const running = active?.state === 'active' && !reflecting;

  useEffect(() => { api('/api/tasks').then(r => setTasks(r.tasks.filter(t => OPEN.includes(t.status)))).catch(() => {}); }, [version]);

  const upload = useCallback(async () => {
    if (!active) return;
    const queue = [...pending.current];
    for (const cue of queue) {
      try {
        const saved = await api(`/api/sessions/${active.session_id}/cues`, { method: 'POST', body: cue });
        pending.current = pending.current.filter(item => item.client_id !== cue.client_id);
        setCues(list => list.map(item => (item.client_id === cue.client_id ? { ...item, event_id: saved.cue.event_id } : item)));
      } catch { /* stays queued; retried on the next cue or at finish */ }
    }
  }, [active]);

  const onCue = useCallback(cue => {
    pending.current.push(cue);
    setCues(list => [...list, { ...cue }]);
    upload();
  }, [upload]);

  const onFatigue = useCallback(async cause => {
    try {
      const { plan } = await api('/api/focus/fatigue', { method: 'POST', body: { apply: false, cause } });
      setFatiguePlan({ ...plan, cause });
    } catch { /* optional */ }
  }, []);

  const activeRef = useRef(active);
  activeRef.current = active;
  const onLongAway = useCallback(async ({ seconds: away, reason }) => {
    const session = activeRef.current;
    if (!session || session.state !== 'active') return;
    try {
      const r = await api(`/api/sessions/${session.session_id}/pause`, { method: 'POST', body: { auto: true } });
      setActive(r.session);
      setAwayMinutes(m => m + Math.round(away / 60));
      toast(`${reason} for ${Math.round(away / 60)} minutes, so the timer was paused. You can remove that time when you finish.`);
    } catch { /* already paused */ }
  }, [setActive, toast]);

  const immersive = useImmersive();
  useEffect(() => () => setImmersive(false), []);                       // leaving the studio brings the menus back
  useEffect(() => {
    if (!immersive) return undefined;
    const onKey = event => { if (event.key === 'Escape' && !document.querySelector('[role=dialog]')) setImmersive(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [immersive]);

  const monitor = useFocusMonitor({ settings, running, taskTitle: active?.task?.title ? `“${active.task.title}”` : 'your task', onCue, onFatigue, onLongAway });

  useEffect(() => { monitor.resetStats(); setAwayMinutes(0); setFatiguePlan(null); setSmallDone(false); }, [active?.session_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {                                                  // "Just 2 minutes": celebrate, then let the student choose
    if (smallStart && !smallDone && active?.state === 'active' && seconds >= 120) {
      setSmallDone(true);
      if (settings.sound) playBreakChime(settings.volume);
    }
  }, [smallStart, smallDone, seconds, active?.state, settings.sound, settings.volume]);

  useEffect(() => {                                                  // buddies who are focusing right now
    if (!active) return undefined;
    const load = () => api('/api/buddies').then(r => setBuddiesFocusing(r.buddies.filter(b => b.status === 'focusing'))).catch(() => {});
    load();
    const handle = setInterval(load, 60000);
    return () => clearInterval(handle);
  }, [active?.session_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {                                                  // previous cues after a reload
    if (!active) { setCues([]); return; }
    api(`/api/sessions/${active.session_id}/cues`).then(r => setCues(r.cues.map(c => ({ ...c })))).catch(() => {});
  }, [active?.session_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const block = (user.focus_minutes || 50) * 60;
  const lastBlock = useRef(0);
  useEffect(() => {                                                  // gentle break reminder after each focus block
    if (!active || active.state !== 'active') return;
    const done = Math.floor(seconds / block);
    if (done > lastBlock.current && done >= 1) {
      lastBlock.current = done;
      if (settings.sound) playBreakChime(settings.volume);
      setBreakNotice(`${user.focus_minutes} minutes of focus — take a ${user.break_minutes}-minute break. Pause the timer, stand up, drink water.`);
    }
    if (done < lastBlock.current) lastBlock.current = done;
  }, [seconds, block, active, settings.sound, settings.volume, user.focus_minutes, user.break_minutes]);

  const saveSettings = async change => {
    try { const r = await api('/api/me', { method: 'PATCH', body: { monitor_settings: change } }); setUser(r.user); }
    catch (failure) { toast(failure.message, 'error'); }
  };

  const act = async (path, body) => {
    setBusy(true);
    try { const r = await api(path, { method: 'POST', body }); setActive(r.session?.state === 'active' || r.session?.state === 'paused' ? r.session : null); return r; }
    catch (failure) { toast(failure.message, 'error'); if (failure.data?.session) setActive(failure.data.session); throw failure; }
    finally { setBusy(false); }
  };

  const start = async (taskId, small = false) => {
    unlockAudio();                                                    // this click lets the auto-started coach play alarms
    lastBlock.current = 0;
    try {
      const r = await act('/api/sessions', { task_id: taskId });
      setSmallStart(small);
      const outcome = r.prediction_outcome;
      const xp = r.start_xp ? ` +${r.start_xp} XP` : '';
      if (outcome?.beat_prediction) toast(`You beat the prediction! It said ${outcome.risk_score}% delay risk and you started on time.${xp} ✧`);
      else if (r.start_xp) toast(`Started on time ✓${xp}`);
      else toast(small ? 'Just 2 minutes. You can stop after that.' : 'Session started. The camera coach is turning on.');
    } catch { /* toast shown */ }
  };

  useEffect(() => {                                                  // opened from a start nudge: start right away
    if (params.start === '1' && params.task && !active && tasks.length && !autostarted.current) {
      autostarted.current = true;
      if (tasks.some(t => String(t.task_id) === params.task)) start(Number(params.task), params.small === '1');
      window.history.replaceState(null, '', '#/focus');
    }
  }, [params.start, params.task, params.small, active, tasks]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyFatiguePlan = async () => {
    try {
      const { plan } = await api('/api/focus/fatigue', { method: 'POST', body: { apply: true, cause: fatiguePlan.cause } });
      toast(plan.light ? `Swapped: “${plan.light.title}” now, “${plan.hard.title}” after a rest.` : `“${plan.hard.title}” moved to after a rest.`);
      setFatiguePlan(null);
      refresh();
    } catch (failure) { toast(failure.message, 'error'); }
  };

  const openReflection = async () => {
    if (active.state === 'active') { try { await act(`/api/sessions/${active.session_id}/pause`); } catch { return; } }
    await upload();                                                   // pausing already released the camera
    setReflecting(active);
  };

  const label = async (cue, value) => {
    try {
      await api(`/api/cues/${cue.event_id}`, { method: 'PATCH', body: { user_label: value } });
      setCues(list => list.map(item => (item.client_id === cue.client_id ? { ...item, user_label: value } : item)));
    } catch (failure) { toast(failure.message, 'error'); }
  };

  const finish = async values => {
    await upload();                                                   // includes a "camera off" cue closed by the pause
    const r = await api(`/api/sessions/${reflecting.session_id}/finish`, { method: 'POST', body: { ...values, removed_minutes: values.removed_minutes || 0, monitoring: monitor.totals() } });
    monitor.disable();                                                // the next session starts the camera again
    setResult(r);
    refresh();
  };

  const closeReflection = async () => {
    if (result) { setResult(null); setReflecting(null); setActive(null); navigate('today'); return; }
    setReflecting(null);
    try { await act(`/api/sessions/${active.session_id}/resume`); } catch { /* shown */ }
  };

  const discard = async () => {
    if (!window.confirm('Discard this session? Its time will not be counted.')) return;
    monitor.disable();
    try { await act(`/api/sessions/${active.session_id}/discard`); setActive(null); refresh(); } catch { /* shown */ }
  };

  const estimate = active?.planned_duration_snapshot || 0;
  const pct = estimate ? (100 * seconds) / (estimate * 60) : 0;
  const alarmOn = Boolean(monitor.alert || monitor.hiddenAlert);
  // The plant grows with camera-confirmed on-screen minutes (or timer minutes when the camera is off).
  const focusedSeconds = monitor.stats.monitoredSeconds ? monitor.stats.monitoredSeconds - monitor.stats.distractedSeconds : seconds;
  const plantStage = Math.floor(focusedSeconds / 300);
  const plantSize = typeof window !== 'undefined' && window.innerWidth < 640 ? 76 : 130;
  const initial = useMemo(() => params.task, [params.task]);

  const notesKey = active?.task_id || pickedId || 'free';
  const sessionPanel = active && (
    <section className={`glass-strong relative overflow-hidden rounded-[16px] p-6 text-white transition-shadow duration-500 sm:p-9 ${alarmOn ? 'shadow-[0_0_0_2px_#c2412d,0_30px_80px_-30px_rgba(194,65,45,.6)]' : 'shadow-[0_30px_80px_-40px_rgba(0,0,0,.9)]'}`}>
      <div className="grid items-center gap-8 md:grid-cols-[minmax(230px,300px)_1fr] lg:gap-12">
        <FocusRing pct={pct} seconds={seconds} alarm={alarmOn} breathing={active.state === 'active' && !alarmOn}
          label={active.state === 'active' ? 'FOCUSING' : 'PAUSED'}
          caption={`${fmtMinutes(seconds / 60)} of ${fmtMinutes(estimate)} estimated${pct > 150 ? '. Longer than planned is useful data too.' : ''}`} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3 sm:pr-36">
            <div className="min-w-0">
              <p className="text-[10px] font-bold tracking-[.2em] text-sky-300">{active.task?.subject?.toUpperCase()}</p>
              <h2 className="mt-2 text-2xl leading-tight font-normal tracking-[-.02em] sm:text-[28px]">{active.task?.title}</h2>
              <p className="mt-2 text-xs text-white/65">Started {fmtTime(active.actual_start_time, user.timezone)}{active.start_deviation_minutes !== null && active.is_first_session ? ` · ${Math.abs(Math.round(active.start_deviation_minutes))} min ${active.start_deviation_minutes >= 0 ? 'after' : 'before'} the plan` : ''}</p>
            </div>
            <Badge tone={active.state === 'active' ? 'leaf' : 'amber'}>{active.state === 'active' ? '● Focusing' : '❚❚ Paused'}</Badge>
          </div>
          <div className="mt-3 sm:hidden" title="Your focus plant grows every 5 focused minutes"><Plant stage={plantStage} wilting={alarmOn} size={64} /></div>
          {smallStart && !smallDone && active.state === 'active' && <p className="mt-5 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs">⏱ Just 2 minutes. {Math.max(0, 120 - Math.floor(seconds))} seconds to go, then you can stop if you want.</p>}
          {smallDone && smallStart && (
            <div className="dialog-in mt-5 rounded-xl bg-sky-100 px-4 py-3 text-xs text-navy-800">🎉 2 minutes done. Starting was the hardest part. Keep going?
              <span className="mt-2 flex gap-2"><Button size="sm" onClick={() => setSmallStart(false)}>Keep going</Button><Button size="sm" variant="ghost" onClick={openReflection}>Stop here</Button></span>
            </div>
          )}
          {fatiguePlan && (
            <div className="dialog-in mt-5 rounded-xl bg-[#e8f1f5] px-4 py-3 text-xs leading-5 text-[#2f5566]">😴 {fatiguePlan.message}
              <span className="mt-2 flex flex-wrap gap-2">{fatiguePlan.changed && <Button size="sm" onClick={applyFatiguePlan}>Swap my plan</Button>}<Button size="sm" variant="ghost" onClick={() => setFatiguePlan(null)}>{fatiguePlan.changed ? 'Keep my plan' : 'OK'}</Button></span>
            </div>
          )}
          {active.state === 'active' && (monitor.userOff
            ? <p className="mt-5 rounded-xl border border-[#d9a441]/60 bg-[#d9a441]/15 px-4 py-3 text-xs text-[#f6dfa8]">◉ Camera off: phone and distraction checks are paused. <button type="button" className="underline" onClick={monitor.turnOn}>Turn it back on</button></p>
            : ['calibrating', 'watching'].includes(monitor.status) && <p className="mt-5 text-xs text-sky-200">◉ Camera on · watching for phones and distractions</p>)}
          {buddiesFocusing.length > 0 && <p className="mt-5 text-xs text-sky-200">👥 Also focusing now: {buddiesFocusing.map(b => `${b.display_name} (${b.session_minutes} min)`).join(', ')}</p>}
          {monitor.alert && <p role="alert" className="dialog-in mt-5 rounded-xl bg-alarm px-4 py-3 text-sm font-medium text-white">⚠ {monitor.alert.message}</p>}
          {monitor.tip && !monitor.alert && (
            <div role="status" className="dialog-in mt-5 rounded-xl border border-sky-300/25 bg-sky-400/10 px-4 py-3 text-xs leading-5 text-sky-50">
              <p><strong className="font-semibold text-white">{monitor.tip.title}.</strong> {monitor.tip.message}</p>
              {monitor.tip.kind === 'eye_break_start' && monitor.live?.eyeBreak && (
                <div className="mt-2 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded bg-white/15"><div className="h-full bg-sky-300 transition-all" style={{ width: `${Math.min(100, Math.round((100 * monitor.live.eyeBreak.awayMs) / monitor.live.eyeBreak.needMs))}%` }} /></div>
                  <span className="tabular text-sky-200">{Math.round(monitor.live.eyeBreak.awayMs / 1000)}/{monitor.live.eyeBreak.needMs / 1000}s</span>
                </div>
              )}
              <span className="mt-2 flex gap-3">
                {monitor.tip.kind === 'stuck' && user.app_settings?.assistant !== false && (
                  <button type="button" className="font-semibold text-white underline" onClick={() => {
                    monitor.setTip(null);
                    const task = user.app_settings?.assistant_context !== false && active.task?.title ? `“${active.task.title}”` : 'my current task';
                    openAssistant(`I'm stuck on ${task}. Ask me what I've tried so far, then help me find one small next step.`, { send: true });
                  }}>✦ Ask the study assistant</button>
                )}
                {monitor.tip.kind === 'eye_break_start'
                  ? <button type="button" className="underline" onClick={monitor.skipEyeBreak}>Skip this one</button>
                  : <button type="button" className="underline" onClick={() => monitor.setTip(null)}>OK</button>}
              </span>
            </div>
          )}
          {breakNotice && <p className="mt-5 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs leading-6">☕ {breakNotice} <button type="button" className="underline" onClick={() => setBreakNotice('')}>OK</button></p>}
          <div className="mt-7 flex flex-wrap items-center gap-2">
            {active.state === 'active'
              ? <Button variant="light" disabled={busy} onClick={() => act(`/api/sessions/${active.session_id}/pause`).catch(() => {})}>❚❚ Pause</Button>
              : <Button variant="light" disabled={busy} onClick={() => { unlockAudio(); act(`/api/sessions/${active.session_id}/resume`).catch(() => {}); }}>▶ Resume</Button>}
            <Button variant="onDark" disabled={busy} onClick={openReflection}>✓ Finish</Button>
            <Button variant="onDark" disabled={busy || active.state !== 'active'} onClick={() => { onCue({ client_id: uid(), cue_type: 'self_reported', started_at: new Date().toISOString(), duration_seconds: 0, detail: 'Logged by student' }); toast('Logged. Take a breath and continue.'); }}>I got distracted</Button>
            <button type="button" className="ml-auto text-xs text-white/50 underline transition-colors hover:text-white" disabled={busy} onClick={discard}>Discard</button>
          </div>
        </div>
      </div>
      <div className="pointer-events-none absolute top-4 right-4 hidden opacity-90 sm:block" title="Your focus plant grows every 5 focused minutes">
        <Plant stage={plantStage} wilting={alarmOn} size={plantSize} />
      </div>
    </section>
  );

  return (
    <div className="stagger space-y-6">
      {alarmOn && <div className="alarm-frame" aria-hidden="true" />}
      {immersive && (
        <button type="button" onClick={() => setImmersive(false)} className="glass-strong toast-in fixed top-4 right-4 z-50 flex items-center gap-2 rounded-full px-4 py-2 text-xs text-white">
          <Icon name="expand" className="size-4" />Exit immersive <kbd className="rounded border border-white/25 px-1 text-[10px] text-white/60">Esc</kbd>
        </button>
      )}
      {!immersive && (
        <PageIntro index="02 / Focus" title={active ? 'Stay with it.' : 'One thing at a time.'}
          subtitle={active ? 'The ring fills towards your estimate. Pause when you need to, and finish when the work is done.' : 'Choose a task, start small if you need to, and let the room go quiet.'} />
      )}
      {active ? (
        <>
          {sessionPanel}
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <FocusMonitor monitor={monitor} settings={settings} running={running} onToggleSetting={saveSettings} />
            <SceneCard notesKey={notesKey} />
          </div>
        </>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Picker tasks={tasks} initial={initial} onStart={start} busy={busy} onSelect={setPickedId} />
          <SceneCard notesKey={notesKey} />
        </div>
      )}
      {reflecting && <Reflection session={reflecting} cues={cues} onLabel={label} onSubmit={finish} onCancel={closeReflection} result={result} awayMinutes={awayMinutes} />}
    </div>
  );
}
