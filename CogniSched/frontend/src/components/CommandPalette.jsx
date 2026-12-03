// Ctrl/⌘ K: jump to a page, start something, or open one of your tasks.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { openAssistant } from '../assistant/events.js';
import { useApp } from '../lib/appContext.js';
import Icon from './Icon.jsx';
import { MORE, NAV } from '../lib/nav.js';
import { ArrowIcon, Modal } from './ui.jsx';

const OPEN = ['PLANNED', 'RESCHEDULED', 'OVERDUE', 'IN_PROGRESS', 'AT_RISK'];

export default function CommandPalette({ onClose }) {
  const { navigate, user } = useApp();
  const [query, setQuery] = useState('');
  const [tasks, setTasks] = useState([]);
  const [index, setIndex] = useState(0);
  const listRef = useRef(null);

  useEffect(() => { api('/api/tasks').then(r => setTasks(r.tasks)).catch(() => {}); }, []);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = text => !q || text.toLowerCase().includes(q);
    const pages = [...NAV, ...MORE].filter(p => match(p.label)).map(p => ({ key: `page-${p.id}`, group: 'Go to', icon: p.id, label: p.label, go: p.id }));
    const actions = [
      { key: 'new', label: 'New task', go: 'tasks?new=1', icon: 'tasks' },
      { key: 'focus', label: 'Start a focus session', go: 'focus', icon: 'focus' },
      { key: 'reschedule', label: 'Open the week planner', go: 'planner', icon: 'planner' },
      ...(user?.app_settings?.assistant !== false ? [{ key: 'assistant', label: 'Ask the study assistant', run: () => openAssistant(), icon: 'spark' }] : []),
    ].filter(a => match(a.label)).map(a => ({ ...a, group: 'Do' }));
    const found = tasks.filter(t => match(`${t.title} ${t.subject}`))
      .sort((a, b) => Number(OPEN.includes(b.status)) - Number(OPEN.includes(a.status))).slice(0, 7)
      .map(t => ({ key: `task-${t.task_id}`, group: 'Your tasks', icon: 'tasks', label: t.title, note: t.subject,
        go: OPEN.includes(t.status) ? `focus?task=${t.task_id}` : 'tasks' }));
    return [...(q ? found : []), ...actions, ...pages, ...(q ? [] : found.slice(0, 4))];
  }, [query, tasks, user]);

  useEffect(() => { setIndex(0); }, [query]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [index]);

  const choose = item => { onClose(); if (item.run) item.run(); else navigate(item.go); };
  const onKey = event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setIndex(i => Math.min(items.length - 1, i + 1)); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setIndex(i => Math.max(0, i - 1)); }
    if (event.key === 'Enter' && items[index]) { event.preventDefault(); choose(items[index]); }
  };

  let lastGroup = null;
  return (
    <Modal title="Search CogniSched" onClose={onClose}>
      <div className="flex items-center gap-2 rounded-lg border border-[#d5dee6] bg-white px-3 focus-within:border-sky-400 focus-within:ring-4 focus-within:ring-sky-100">
        <Icon name="search" className="size-4 text-muted" />
        <input autoFocus value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onKey} placeholder="Type a page, an action or a task…"
          aria-label="Search" aria-controls="palette-list" className="w-full bg-transparent py-3 text-base outline-none sm:text-sm" />
        <kbd className="hidden rounded border border-line px-1.5 text-[10px] text-muted sm:block">Esc</kbd>
      </div>
      <ul id="palette-list" ref={listRef} role="listbox" aria-label="Results" className="mt-3 max-h-[52vh] overflow-y-auto">
        {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">Nothing matches “{query}”. Try a subject or a page name.</li>}
        {items.map((item, i) => {
          const header = item.group !== lastGroup ? item.group : null;
          lastGroup = item.group;
          return (
            <li key={item.key} role="presentation">
              {header && <p className="px-3 pt-3 pb-1 text-[10px] font-bold tracking-[.2em] text-sky-600 uppercase">{header}</p>}
              <button type="button" role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => choose(item)}
                className={`btn-arrow flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${i === index ? 'bg-navy-700 text-white' : 'text-ink hover:bg-sky-100'}`}>
                <Icon name={item.icon} className={`size-4 ${i === index ? 'text-sky-200' : 'text-sky-600'}`} />
                <span className="min-w-0 flex-1 truncate">{item.label}{item.note && <span className={`ml-2 text-xs ${i === index ? 'text-white/60' : 'text-muted'}`}>{item.note}</span>}</span>
                <ArrowIcon className="size-3.5 opacity-60" />
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
