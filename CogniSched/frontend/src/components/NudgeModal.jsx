// Shown 15 minutes before a planned block (or 15 minutes after a missed start).
// Prediction -> support: risk meter, "how do you feel about it?", the student's if-then plan,
// a reflection prompt, and a 2-minute start. Every choice is saved for the Chapter 4 evaluation.
import { useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../lib/appContext.js';
import { fmtTime } from '../lib/time.js';
import { RiskMeter } from './Risk.jsx';
import { Button, Modal } from './ui.jsx';

const FEELINGS = [[1, '😩', 'Dreading it'], [2, '😕', 'Not keen'], [3, '😐', 'Neutral'], [4, '🙂', 'Okay'], [5, '😄', 'Keen']];

export default function NudgeModal({ nudge, onClose }) {
  const { user, navigate, toast, refresh } = useApp();
  const [prediction, setPrediction] = useState(nudge.prediction);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const { task, support } = nudge;
  // Feeling "dreading it" or a risk that rises to high is exactly when a 2-minute start and smaller blocks help.
  const startSmall = support.start_small || prediction.risk_level === 'high' || (prediction.appraisal || 5) <= 2;
  const suggestSplit = support.suggest_split || (prediction.risk_level === 'high' && task.estimated_duration_minutes >= 60);
  const respond = body => api(`/api/predictions/${prediction.prediction_id}/respond`, { method: 'POST', body })
    .then(r => { setPrediction(r.prediction); return r; }).catch(e => toast(e.message, 'error'));

  const finish = async (intervention, after) => {
    setBusy(true);
    await respond({ intervention, ...(answer.trim() ? { response: answer.trim() } : {}) });
    setBusy(false);
    onClose();
    after?.();
  };
  const split = () => finish('split', async () => {
    try { const r = await api(`/api/tasks/${task.task_id}/split`, { method: 'POST', body: {} }); toast(`Split into ${r.tasks.length} blocks of about ${r.block_minutes} minutes.`); refresh(); }
    catch (e) { toast(e.message, 'error'); }
  });

  return (
    <Modal title={nudge.kind === 'late' ? 'Still a good time to start' : `Coming up at ${fmtTime(task.planned_start_time, user.timezone)}`} onClose={() => finish('dismiss')} counted={false}>
      <div className="space-y-4 text-sm">
        <div className="rounded-xl bg-[#f3f6f9] p-3">
          <p className="text-[11px] text-muted">{task.subject} · {task.estimated_duration_minutes} min · difficulty {task.difficulty_level}/5</p>
          <p className="mt-0.5 font-medium text-navy-700">{task.title}</p>
        </div>
        <p className="leading-6 text-[#4b6b3f]">{support.message}</p>
        <RiskMeter prediction={prediction} />
        <div>
          <p className="text-xs font-medium text-[#4d6577]">How do you feel about starting it?</p>
          <div className="mt-1.5 grid grid-cols-5 gap-1.5">
            {FEELINGS.map(([value, emoji, label]) => (
              <button key={value} type="button" onClick={() => respond({ appraisal: value })} aria-pressed={prediction.appraisal === value}
                className={`rounded-lg border px-1 py-1.5 text-center text-[10px] leading-4 ${prediction.appraisal === value ? 'border-navy-700 bg-sky-100' : 'border-line'}`}>
                <span className="block text-lg" aria-hidden="true">{emoji}</span>{label}
              </button>))}
          </div>
        </div>
        {support.if_then && <p className="rounded-lg border border-sky-200 bg-sky-100 p-3 text-xs leading-6 text-navy-700">Your plan: <strong>if</strong> {support.if_then.if}, <strong>then</strong> {support.if_then.then}.</p>}
        {support.reflection && (
          <label className="block text-xs font-medium text-[#4d6577]">{support.reflection.question}
            <textarea className="mt-1.5 w-full rounded-lg border border-[#d5dee6] p-2.5 text-sm" rows={2} maxLength={300} value={answer} onChange={e => setAnswer(e.target.value)} placeholder="One line is enough" />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => finish(startSmall ? 'start_small' : 'start', () => navigate(`focus?task=${task.task_id}&start=1${startSmall ? '&small=1' : ''}`))}>
            ▶ {startSmall ? 'Start with just 2 minutes' : 'Start now'}
          </Button>
          {suggestSplit && <Button variant="secondary" disabled={busy} onClick={split}>Split into smaller blocks</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => finish('snooze')}>{nudge.kind === 'late' ? 'Not now' : 'Remind me at start time'}</Button>
        </div>
        <p className="text-[10px] leading-4 text-muted">The risk comes from your own past starts, time-of-day productivity, difficulty and reschedules. It isn't a judgement.</p>
      </div>
    </Modal>
  );
}
