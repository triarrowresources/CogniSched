import { useApp } from '../lib/appContext.js';
import { fmtDateTime, fmtMinutes, relative } from '../lib/time.js';
import { Button, Difficulty, Progress, StatusBadge } from './ui.jsx';

export default function TaskCard({ task, onEdit, onChange, compact = false }) {
  const { user, navigate } = useApp();
  const tz = user.timezone;
  const closed = task.status === 'COMPLETED' || task.status === 'REVIEWED';
  const progress = (100 * (task.logged_minutes || 0)) / task.estimated_duration_minutes;
  const overdueDeadline = !closed && new Date(task.deadline) < new Date();
  return (
    <article className={`lift rounded-[12px] border bg-paper p-5 text-ink shadow-[0_18px_44px_-30px_rgba(2,12,22,.9)] ${task.status === 'AT_RISK' ? 'border-[#f3cfc6]' : 'border-white/70'}`} aria-label={task.title}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[10px] font-bold tracking-[.16em] text-sky-600 uppercase">{task.subject}</p>
          <h3 className={`mt-1.5 text-[15px] leading-6 font-normal tracking-[-.01em] break-words ${closed ? 'text-[#93a4b3] line-through' : 'text-ink'}`}>{task.title}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <Difficulty value={task.difficulty_level} /><span>{fmtMinutes(task.estimated_duration_minutes)}</span>
            {task.is_sample ? <span className="rounded bg-[#f0f3f6] px-1">sample</span> : null}
          </p>
        </div>
        <StatusBadge status={task.status} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-3 text-[11px] text-[#5a7183]">
        <div><dt className="text-muted">Planned</dt><dd className="font-medium">{fmtDateTime(task.planned_start_time, tz)}</dd></div>
        <div><dt className="text-muted">Deadline</dt><dd className={`font-medium ${overdueDeadline ? 'text-alarm' : ''}`}>{fmtDateTime(task.deadline, tz)} · {relative(task.deadline)}</dd></div>
      </dl>
      {!compact && task.logged_minutes > 0 && <div className="mt-3"><Progress value={progress} tone={progress > 150 ? 'amber' : 'leaf'} /><p className="mt-1 text-[10px] text-muted">{fmtMinutes(task.logged_minutes)} logged of {fmtMinutes(task.estimated_duration_minutes)}</p></div>}
      {!compact && task.then_action && !closed && <p className="editorial mt-3 text-[13px] leading-5 text-navy-700">If {task.if_cue}, then I will {task.then_action}.</p>}
      {!compact && task.schedule_note && !closed && <p className={`mt-3 rounded-lg p-2.5 text-[11px] leading-5 ${task.status === 'AT_RISK' ? 'bg-[#fbe9e4] text-[#8f2f22]' : 'bg-[#f3f6f9] text-[#5a7183]'}`}>{task.schedule_note}</p>}
      {!compact && task.reschedule_count > 0 && !closed && <p className="mt-2 text-[10px] text-[#3d6b80]">Rescheduled {task.reschedule_count}× automatically</p>}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {!closed && <Button size="sm" onClick={() => navigate(`focus?task=${task.task_id}`)}>▶ Focus</Button>}
        {onEdit && <Button size="sm" variant="ghost" onClick={() => onEdit(task)}>Edit</Button>}
        {onChange && !closed && <Button size="sm" variant="ghost" onClick={() => onChange(task, { status: 'COMPLETED' })}>✓ Done</Button>}
        {onChange && !closed && task.status !== 'IN_PROGRESS' && <Button size="sm" variant="ghost" onClick={() => onChange(task, { auto_schedule: true, estimated_duration_minutes: task.estimated_duration_minutes })}>Re-plan</Button>}
        {onChange && !closed && task.remaining_minutes >= 40 && <Button size="sm" variant="ghost" onClick={() => onChange(task, 'split')}>Split</Button>}
        {onChange && closed && <Button size="sm" variant="ghost" onClick={() => onChange(task, { status: 'PLANNED' })}>Reopen</Button>}
        {onChange && <Button size="sm" variant="danger" onClick={() => onChange(task, null)}>Delete</Button>}
      </div>
    </article>
  );
}
