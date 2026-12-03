import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import TaskCard from '../components/TaskCard.jsx';
import TaskForm from '../components/TaskForm.jsx';
import Icon from '../components/Icon.jsx';
import { Button, Empty, Loading, Modal, PageIntro } from '../components/ui.jsx';
import { useApp } from '../lib/appContext.js';

const OPEN = ['PLANNED', 'RESCHEDULED', 'OVERDUE', 'IN_PROGRESS', 'AT_RISK'];
const FILTERS = [['open', 'Open'], ['AT_RISK', 'At risk'], ['done', 'Completed'], ['all', 'All']];
const COLUMNS = [
  ['01', 'To begin', ['PLANNED', 'RESCHEDULED', 'OVERDUE', 'AT_RISK'], 'Room for your next step.'],
  ['02', 'In progress', ['IN_PROGRESS'], 'Start a focus session and it moves here.'],
  ['03', 'Done', ['COMPLETED', 'REVIEWED'], 'Finished work collects here.'],
];
const VIEW_KEY = 'cognisched.tasksView';

export default function TasksPage({ params }) {
  const { version, refresh, toast } = useApp();
  const [tasks, setTasks] = useState(null);
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState(params.new ? { task: null } : null);
  const [allDone, setAllDone] = useState(false);
  const [view, setViewState] = useState(() => { try { return localStorage.getItem(VIEW_KEY) || 'board'; } catch { return 'board'; } });
  const setView = value => { setViewState(value); try { localStorage.setItem(VIEW_KEY, value); } catch { /* this visit only */ } };

  useEffect(() => { api('/api/tasks').then(r => setTasks(r.tasks)).catch(e => toast(e.message, 'error')); }, [version, toast]);

  const subjects = useMemo(() => [...new Set((tasks || []).map(t => t.subject))].sort(), [tasks]);
  const matches = t => `${t.title} ${t.subject}`.toLowerCase().includes(query.trim().toLowerCase());
  const visible = (tasks || []).filter(t => (filter === 'all' || (filter === 'open' && OPEN.includes(t.status))
    || (filter === 'done' && !OPEN.includes(t.status)) || t.status === filter)
    && `${t.title} ${t.subject}`.toLowerCase().includes(query.trim().toLowerCase()));

  async function change(task, body) {
    try {
      if (body === 'split') {
        const r = await api(`/api/tasks/${task.task_id}/split`, { method: 'POST', body: {} });
        toast(`Split into ${r.tasks.length} blocks of about ${r.block_minutes} minutes, each scheduled separately.`);
      } else if (body === null) {
        if (!window.confirm(`Delete “${task.title}”? Its sessions are deleted too.`)) return;
        await api(`/api/tasks/${task.task_id}`, { method: 'DELETE' });
        toast('Task deleted.');
      } else {
        const result = await api(`/api/tasks/${task.task_id}`, { method: 'PATCH', body });
        if (body.auto_schedule) toast(result.task.status === 'AT_RISK' ? result.task.schedule_note : 'Re-planned to the best free slot.');
      }
      refresh();
    } catch (failure) { toast(failure.message, 'error'); }
  }

  const card = task => <TaskCard key={task.task_id} task={task} onEdit={t => setForm({ task: t })} onChange={change} />;
  return (
    <div className="stagger space-y-6">
      <PageIntro index="01 / Plan" title="Your tasks," accent="in motion." subtitle="Every assignment with its deadline, its planned slot and how far along you are."
        actions={<Button arrow onClick={() => setForm({ task: null })}>＋ New task</Button>} />
      <div className="glass flex flex-col gap-3 rounded-[14px] p-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 rounded-lg bg-white px-3 focus-within:ring-4 focus-within:ring-sky-300/30 sm:max-w-xs sm:flex-1">
          <Icon name="search" className="size-4 text-muted" />
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search tasks or subjects…" aria-label="Search tasks"
            className="w-full bg-transparent py-2.5 text-base text-ink outline-none placeholder:text-[#98a8b6] sm:text-sm" />
        </div>
        {view === 'list' && (
          <div className="flex flex-wrap gap-1.5" aria-label="Filter tasks">
            {FILTERS.map(([value, label]) => (
              <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value}
                className={`rounded-md px-3 py-2 text-xs transition-colors ${filter === value ? 'bg-white font-semibold text-navy-900' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}>
                {label}{tasks ? ` · ${tasks.filter(t => value === 'all' || (value === 'open' ? OPEN.includes(t.status) : value === 'done' ? !OPEN.includes(t.status) : t.status === value)).length}` : ''}
              </button>
            ))}
          </div>
        )}
        <div className="flex rounded-lg bg-white/10 p-1 sm:ml-auto" role="group" aria-label="Layout">
          {[['board', 'Board'], ['list', 'List']].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors ${view === value ? 'bg-white font-semibold text-navy-900' : 'text-white/75 hover:text-white'}`}>
              <Icon name={value} className="size-4" />{label}
            </button>
          ))}
        </div>
      </div>
      {tasks === null ? <Loading label="Loading tasks…" />
        : view === 'board' ? (
          <div className="grid items-start gap-5 lg:grid-cols-3">
            {COLUMNS.map(([n, label, statuses, empty]) => {
              const all = tasks.filter(t => statuses.includes(t.status) && matches(t));
              const finished = n === '03';                               // newest finished work first, the rest on request
              const column = finished ? [...all].sort((a, b) => (b.deadline || '').localeCompare(a.deadline || '')).slice(0, allDone ? undefined : 6) : all;
              return (
                <section key={label} aria-label={label} className="rounded-[16px] border border-white/10 bg-navy-950/35 p-3 backdrop-blur-sm">
                  <div className="flex items-center gap-3 px-2 pt-1 pb-3 text-white">
                    <span className="editorial text-sky-300">{n}</span><h2 className="text-sm font-semibold">{label}</h2>
                    <span className="ml-auto grid min-w-6 place-items-center rounded-full bg-white/10 px-2 text-[11px] tabular">{all.length}</span>
                  </div>
                  <div className="space-y-3">
                    {column.map(card)}
                    {column.length === 0 && <p className="rounded-xl border border-dashed border-white/15 px-4 py-8 text-center text-xs text-white/50">{query ? 'Nothing matches your search here.' : empty}</p>}
                  </div>
                  {finished && all.length > 6 && <button type="button" onClick={() => setAllDone(v => !v)} className="mt-3 w-full rounded-xl border border-white/15 py-2.5 text-xs text-white/70 transition-colors hover:bg-white/5 hover:text-white">{allDone ? 'Show the latest 6' : `Show all ${all.length} finished tasks`}</button>}
                  {n === '01' && <button type="button" onClick={() => setForm({ task: null })} className="mt-3 w-full rounded-xl border border-dashed border-white/20 py-3 text-xs text-white/65 transition-colors hover:border-white/40 hover:bg-white/5 hover:text-white">＋ Add a task</button>}
                </section>
              );
            })}
          </div>
        )
        : visible.length === 0 ? <Empty action={<Button onClick={() => setForm({ task: null })}>Add a task</Button>}>{tasks.length ? 'No tasks match this filter.' : 'No tasks yet. Add your first assignment and CogniSched will find the best time for it.'}</Empty>
          : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map(card)}</div>}
      {form && (
        <Modal title={form.task ? 'Edit task' : 'New task'} onClose={() => setForm(null)} wide>
          <TaskForm editing={form.task} subjects={subjects} onSaved={() => { setForm(null); refresh(); }} onCancel={() => setForm(null)} />
        </Modal>
      )}
    </div>
  );
}
