// FR4 weekly plan, fixed commitments and the rescheduling history.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, Button, Card, Empty, Field, inputClass, Loading, PageIntro, Progress } from '../components/ui.jsx';
import { useApp } from '../lib/appContext.js';
import { fmtDateTime, fmtDay, fmtMinutes, fmtTime, zonedDay } from '../lib/time.js';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const shiftDay = (day, days) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const blockTone = level => (level >= 4 ? 'border-l-[#c27c2c] bg-[#fdf6ea]' : level <= 2 ? 'border-l-sky-400 bg-[#f2f7fb]' : 'border-l-sky-600 bg-[#edf4f9]');

function CommitmentForm({ onAdded }) {
  const { toast } = useApp();
  const [values, setValues] = useState({ title: '', repeat: 'weekly', weekday: 0, on_date: '', start_time: '10:00', end_time: '12:00' });
  const change = e => setValues(v => ({ ...v, [e.target.name]: e.target.value }));
  const submit = async event => {
    event.preventDefault();
    const body = { title: values.title, start_time: values.start_time, end_time: values.end_time,
      ...(values.repeat === 'weekly' ? { weekday: Number(values.weekday) } : { on_date: values.on_date }) };
    try { await api('/api/commitments', { method: 'POST', body }); setValues(v => ({ ...v, title: '' })); onAdded(); toast('Commitment added. The planner will keep this time free.'); }
    catch (error) { toast(error.message, 'error'); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="Name" className="sm:col-span-2"><input className={inputClass} name="title" value={values.title} onChange={change} required maxLength={120} placeholder="e.g. Mobile Computing lecture" /></Field>
      <Field label="Repeats">
        <select className={inputClass} name="repeat" value={values.repeat} onChange={change}><option value="weekly">Every week</option><option value="once">One date only</option></select>
      </Field>
      {values.repeat === 'weekly'
        ? <Field label="Day"><select className={inputClass} name="weekday" value={values.weekday} onChange={change}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
        : <Field label="Date"><input className={inputClass} type="date" name="on_date" value={values.on_date} onChange={change} required /></Field>}
      <Field label="Starts"><input className={inputClass} type="time" name="start_time" value={values.start_time} onChange={change} required /></Field>
      <Field label="Ends"><input className={inputClass} type="time" name="end_time" value={values.end_time} onChange={change} required /></Field>
      <div className="sm:col-span-2"><Button type="submit" variant="secondary">Add commitment</Button></div>
    </form>
  );
}

export default function PlannerPage() {
  const { user, version, refresh, toast, navigate } = useApp();
  const tz = user.timezone;
  const today = zonedDay(null, tz);
  const [start, setStart] = useState(today);
  const [week, setWeek] = useState(null);
  const [commitments, setCommitments] = useState([]);
  const [history, setHistory] = useState([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    api(`/api/planner/week?start=${start}`).then(r => setWeek(r.days)).catch(e => toast(e.message, 'error'));
    api('/api/commitments').then(r => setCommitments(r.commitments)).catch(() => {});
    api('/api/planner/history').then(r => setHistory(r.events)).catch(() => {});
  }, [start, version, toast]);

  const run = async () => {
    setRunning(true);
    try {
      const r = await api('/api/planner/run', { method: 'POST' });
      toast(r.events.length ? `${r.events.length} overdue task(s) processed.` : 'Nothing overdue — your plan is on track.');
      refresh();
    } catch (error) { toast(error.message, 'error'); }
    finally { setRunning(false); }
  };
  const remove = async item => { await api(`/api/commitments/${item.commitment_id}`, { method: 'DELETE' }).catch(() => {}); refresh(); };

  return (
    <div className="stagger space-y-6">
      <PageIntro index="01 / Plan" title="Your week," accent="with room to move."
        subtitle={`Study hours ${user.preferred_study_start}–${user.preferred_study_end} · daily budget ${fmtMinutes(user.daily_budget_minutes)} · ${user.break_minutes} min breaks`}
        actions={<>
          <Button variant="onDark" size="sm" onClick={() => setStart(shiftDay(start, -7))} aria-label="Previous week">◂</Button>
          <Button variant="onDark" size="sm" onClick={() => setStart(today)}>This week</Button>
          <Button variant="onDark" size="sm" onClick={() => setStart(shiftDay(start, 7))} aria-label="Next week">▸</Button>
          <Button size="sm" onClick={run} disabled={running}>{running ? 'Checking…' : '↻ Reschedule missed tasks now'}</Button>
        </>} />

      {!week ? <Loading label="Loading your week…" /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {week.map(day => (
            <section key={day.date} className={`flex min-h-40 flex-col rounded-2xl border bg-white p-3 ${day.date === today ? 'border-navy-600 ring-2 ring-sky-200' : 'border-line'}`} aria-label={day.date}>
              <header className="mb-2">
                <p className="text-xs font-semibold text-navy-700">{fmtDay(`${day.date}T12:00:00Z`, 'UTC', { weekday: 'short', day: 'numeric', month: 'short' })}{day.date === today && <span className="ml-1 text-sky-500">· today</span>}</p>
                <div className="mt-1.5"><Progress value={(100 * day.planned_minutes) / day.budget_minutes} tone={day.planned_minutes > day.budget_minutes ? 'red' : 'leaf'} /></div>
                <p className="mt-1 text-[10px] text-muted">{fmtMinutes(day.planned_minutes)} / {fmtMinutes(day.budget_minutes)}</p>
              </header>
              <ol className="flex-1 space-y-1.5">
                {day.blocks.map((block, i) => (
                  <li key={`${block.kind}-${block.task_id ?? i}`}>
                    {block.kind === 'commitment'
                      ? <div className="rounded-lg border border-dashed border-line bg-[#f3f6f9] p-2 text-[11px] text-muted">{fmtTime(block.planned_start_time, tz)} ▢ {block.title}</div>
                      : <button type="button" onClick={() => navigate(`focus?task=${block.task_id}`)} className={`w-full rounded-lg border-l-4 p-2 text-left text-[11px] leading-4 ${blockTone(block.difficulty_level)} ${['COMPLETED', 'REVIEWED'].includes(block.status) ? 'opacity-50 line-through' : ''}`}>
                        <span className="text-muted tabular">{fmtTime(block.planned_start_time, tz)}–{fmtTime(block.planned_end_time, tz)}</span>
                        <span className="mt-0.5 block font-medium text-navy-700">{block.title}</span>
                        {block.status === 'RESCHEDULED' && <span className="text-[#3d6b80]">↻ moved</span>}
                      </button>}
                  </li>
                ))}
              </ol>
              {!day.blocks.length && <p className="text-[11px] text-[#9eaebb]">Free</p>}
            </section>
          ))}
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card eyebrow="Protected time" title="Classes and commitments">
          {commitments.length > 0 && (
            <ul className="mb-5 divide-y divide-line rounded-xl border border-line">
              {commitments.map(item => (
                <li key={item.commitment_id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <span>{item.title}<span className="block text-[11px] text-muted">{item.on_date || `Every ${WEEKDAYS[item.weekday]}`} · {item.start_time}–{item.end_time}</span></span>
                  <button type="button" className="text-xs text-[#a3382a] hover:underline" onClick={() => remove(item)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <CommitmentForm onAdded={refresh} />
        </Card>
        <Card eyebrow="Earliest-deadline-first engine" title="Rescheduling history">
          {history.length === 0 ? <Empty>When a task isn't finished in its window, CogniSched moves it here automatically and explains why.</Empty> : (
            <ul className="space-y-2">
              {history.slice(0, 12).map(event => (
                <li key={event.event_id} className="rounded-xl border border-line p-3 text-xs leading-5">
                  <div className="flex items-center justify-between gap-2"><strong className="text-navy-700">{event.title}</strong><Badge tone={event.outcome === 'RESCHEDULED' ? 'sky' : 'red'}>{event.outcome === 'RESCHEDULED' ? 'Moved' : 'At risk'}</Badge></div>
                  <p className="mt-1 text-muted">{fmtDateTime(event.old_start, tz)} → {event.new_start ? fmtDateTime(event.new_start, tz) : 'no slot'}</p>
                  <p className="mt-1 text-[#5a7183]">{event.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
