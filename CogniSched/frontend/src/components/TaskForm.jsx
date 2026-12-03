// FR2 task form with a live preview of where the cognitive load model will place the task (FR8).
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../lib/appContext.js';
import { fmtDateTime, isoToZonedInput, zonedDay, zonedInputToIso } from '../lib/time.js';
import { Button, Field, inputClass, Scale } from './ui.jsx';

export const TASK_TYPES = [['assignment', 'Assignment'], ['revision', 'Revision'], ['reading', 'Reading'], ['coding', 'Coding'],
  ['project', 'Project / FYP'], ['lab', 'Lab work'], ['exam_prep', 'Exam preparation'], ['other', 'Other']];
const DIFFICULTY = ['Very light', 'Light', 'Moderate', 'Demanding', 'Very hard'];
// If-then plans (implementation intentions) link a concrete situation to a first action.
const IF_IDEAS = ['it is the planned start time', 'I sit down after dinner', 'I feel like checking my phone', 'I get back from class'];
const THEN_IDEAS = ['open the file and write one sentence', 'put my phone in another room', 'start a 2-minute timer', 'read just the first page'];

function blank(timeZone) {
  const tomorrow = new Date(Date.now() + 86400000);
  return { title: '', subject: '', task_type: 'assignment', estimated_duration_minutes: 60, difficulty_level: 3,
    deadline: `${zonedDay(tomorrow.toISOString(), timeZone)}T23:59`, notes: '', planMode: 'auto', planned: '', if_cue: '', then_action: '' };
}

export default function TaskForm({ editing, subjects = [], onSaved, onCancel }) {
  const { user, toast } = useApp();
  const tz = user.timezone;
  const [values, setValues] = useState(() => blank(tz));
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [span, setSpan] = useState(null);
  const [split, setSplit] = useState(false);
  useEffect(() => { api('/api/focus/span').then(r => setSpan(r.span)).catch(() => {}); }, []);

  useEffect(() => {
    setError('');
    setValues(editing ? {
      title: editing.title, subject: editing.subject, task_type: editing.task_type, notes: editing.notes || '',
      estimated_duration_minutes: editing.estimated_duration_minutes, difficulty_level: editing.difficulty_level,
      deadline: isoToZonedInput(editing.deadline, tz), planMode: 'keep', planned: isoToZonedInput(editing.planned_start_time, tz),
      if_cue: editing.if_cue || '', then_action: editing.then_action || '',
    } : blank(tz));
    setSplit(false);
  }, [editing, tz]);

  const deadlineIso = useMemo(() => { try { return zonedInputToIso(values.deadline, tz); } catch { return null; } }, [values.deadline, tz]);
  const minutes = Number(values.estimated_duration_minutes);

  useEffect(() => {
    if (values.planMode !== 'auto' || !deadlineIso || !(minutes >= 5 && minutes <= 600)) { setPreview(null); return undefined; }
    const handle = setTimeout(() => {
      const query = new URLSearchParams({ difficulty: values.difficulty_level, duration: minutes, deadline: deadlineIso, ...(editing ? { task_id: editing.task_id } : {}) });
      api(`/api/planner/recommend?${query}`).then(setPreview).catch(() => setPreview(null));
    }, 350);
    return () => clearTimeout(handle);
  }, [values.planMode, values.difficulty_level, minutes, deadlineIso, editing]);

  const set = (key, value) => setValues(v => ({ ...v, [key]: value }));
  const change = event => set(event.target.name, event.target.value);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const body = { title: values.title, subject: values.subject, task_type: values.task_type, notes: values.notes,
      estimated_duration_minutes: minutes, difficulty_level: Number(values.difficulty_level),
      if_cue: values.if_cue.trim(), then_action: values.then_action.trim() };
    if (!editing || isoToZonedInput(editing.deadline, tz) !== values.deadline) body.deadline = deadlineIso;
    if (!editing) body.deadline = deadlineIso;
    if (values.planMode === 'manual') body.planned_start_time = zonedInputToIso(values.planned, tz);
    if (editing && values.planMode === 'auto') body.auto_schedule = true;
    try {
      const result = editing
        ? await api(`/api/tasks/${editing.task_id}`, { method: 'PATCH', body })
        : await api('/api/tasks', { method: 'POST', body });
      let task = result.task;
      if (!editing && split && span) {
        const parts = await api(`/api/tasks/${task.task_id}/split`, { method: 'POST', body: { block_minutes: span.block_minutes } });
        task = parts.tasks[0];
        toast(`Split into ${parts.tasks.length} focus blocks of about ${parts.block_minutes} minutes.`);
      } else toast(task.status === 'AT_RISK' ? `Saved, but it doesn't fit before the deadline: ${task.schedule_note}`
        : `Planned for ${fmtDateTime(task.planned_start_time, tz)}.`, task.status === 'AT_RISK' ? 'error' : 'info');
      if (!editing) setValues(blank(tz));
      onSaved?.(task);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="What are you working on?">
        <input className={inputClass} name="title" value={values.title} onChange={change} maxLength={200} required placeholder="e.g. Write Chapter 2 literature review" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Subject or course">
          <input className={inputClass} name="subject" value={values.subject} onChange={change} maxLength={100} required list="subject-list" placeholder="e.g. Final Year Project" />
          <datalist id="subject-list">{subjects.map(s => <option key={s} value={s} />)}</datalist>
        </Field>
        <Field label="Task type">
          <select className={inputClass} name="task_type" value={values.task_type} onChange={change}>
            {TASK_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
      </div>
      <div>
        <p className="text-xs font-medium text-[#4d6577]">How mentally demanding is it?</p>
        <Scale name="Difficulty" value={Number(values.difficulty_level)} onChange={n => set('difficulty_level', n)} labels={DIFFICULTY} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Estimated minutes" hint="5–600. Split bigger work into several tasks.">
          <input className={inputClass} name="estimated_duration_minutes" type="number" min="5" max="600" step="5" value={values.estimated_duration_minutes} onChange={change} required />
        </Field>
        <Field label="Deadline">
          <input className={inputClass} name="deadline" type="datetime-local" value={values.deadline} onChange={change} required />
        </Field>
      </div>
      {preview?.duration_hint && minutes !== preview.duration_hint.suggested_minutes && (
        <p className="rounded-lg border border-[#f0dfba] bg-[#fbf1dd] p-3 text-xs leading-6 text-[#8a611a]">
          {preview.duration_hint.text}{' '}
          <button type="button" className="font-medium underline" onClick={() => set('estimated_duration_minutes', preview.duration_hint.suggested_minutes)}>Use {preview.duration_hint.suggested_minutes} min</button>
        </p>
      )}
      <fieldset className="rounded-xl border border-line p-4">
        <legend className="px-1 text-xs font-medium text-[#4d6577]">When should it happen?</legend>
        <div className="space-y-2 text-sm">
          {editing && <label className="flex items-center gap-2"><input type="radio" name="planMode" value="keep" checked={values.planMode === 'keep'} onChange={change} className="accent-[#164466]" /> Keep current plan ({fmtDateTime(editing.planned_start_time, tz)})</label>}
          <label className="flex items-center gap-2"><input type="radio" name="planMode" value="auto" checked={values.planMode === 'auto'} onChange={change} className="accent-[#164466]" /> Let CogniSched choose the best slot</label>
          <label className="flex items-center gap-2"><input type="radio" name="planMode" value="manual" checked={values.planMode === 'manual'} onChange={change} className="accent-[#164466]" /> I'll pick a time</label>
          {values.planMode === 'manual' && <input className={inputClass} type="datetime-local" value={values.planned} onChange={e => set('planned', e.target.value)} required aria-label="Planned start" />}
        </div>
        {values.planMode === 'auto' && (
          <p className="mt-3 rounded-lg bg-sky-100 p-3 text-xs leading-6 text-navy-700" role="status">
            {preview === null ? 'Finding the best slot…' : preview.recommendation
              ? <>✧ <strong>{fmtDateTime(preview.recommendation.start, tz)}</strong> — {preview.recommendation.explanation.split(': ').slice(1).join(': ')}</>
              : 'No free slot fits before this deadline inside your study hours and daily budget. The task will be marked at risk.'}
          </p>
        )}
      </fieldset>
      {!editing && span && minutes > span.block_minutes * 1.5 && (
        <label className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-100 p-3 text-xs leading-5 text-navy-700">
          <input type="checkbox" className="mt-0.5 size-4 accent-[#164466]" checked={split} onChange={e => setSplit(e.target.checked)} />
          <span>Split into {Math.ceil(minutes / span.block_minutes)} focus blocks of about {span.block_minutes} minutes. <span className="text-muted">{span.text}</span></span>
        </label>
      )}
      <fieldset className="rounded-xl border border-line p-4">
        <legend className="px-1 text-xs font-medium text-[#4d6577]">If-then plan (optional, but it helps you start)</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="If…" hint={<span className="flex flex-wrap gap-1">{IF_IDEAS.map(idea => <button key={idea} type="button" className="rounded border border-line px-1.5 py-0.5 hover:bg-sky-100" onClick={() => set('if_cue', idea)}>{idea}</button>)}</span>}>
            <input className={inputClass} name="if_cue" value={values.if_cue} onChange={change} maxLength={150} placeholder="the situation" />
          </Field>
          <Field label="…then I will" hint={<span className="flex flex-wrap gap-1">{THEN_IDEAS.map(idea => <button key={idea} type="button" className="rounded border border-line px-1.5 py-0.5 hover:bg-sky-100" onClick={() => set('then_action', idea)}>{idea}</button>)}</span>}>
            <input className={inputClass} name="then_action" value={values.then_action} onChange={change} maxLength={150} placeholder="a tiny first action" />
          </Field>
        </div>
        <p className="mt-2 text-[11px] leading-5 text-muted">CogniSched shows this plan when the block is about to start. If-then plans are one of the best-supported ways to beat procrastination.</p>
      </fieldset>
      <Field label="Notes (optional)">
        <textarea className={inputClass} name="notes" value={values.notes} onChange={change} rows={2} maxLength={1000} />
      </Field>
      {error && <p role="alert" className="rounded-lg border border-[#f3cfc6] bg-[#fbe9e4] p-3 text-xs leading-6 text-[#a3382a]">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add task ＋'}</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>}
      </div>
    </form>
  );
}
