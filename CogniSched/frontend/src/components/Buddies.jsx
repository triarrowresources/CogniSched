// Study buddies: see friends' focus status (never video or task titles) and send a cheer.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../lib/appContext.js';
import { Button, Card, inputClass } from './ui.jsx';

const DOT = { focusing: 'bg-sky-500 animate-pulse', 'on a break': 'bg-[#c2902c]', idle: 'bg-[#cdd7e0]' };

export default function Buddies({ compact = false }) {
  const { toast, version } = useApp();
  const [data, setData] = useState(null);
  const [code, setCode] = useState('');
  const load = () => api('/api/buddies').then(setData).catch(() => {});
  useEffect(() => { load(); const h = setInterval(load, 30000); return () => clearInterval(h); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async event => {
    event.preventDefault();
    try { await api('/api/buddies', { method: 'POST', body: { code } }); setCode(''); toast('Study buddy added ✧'); load(); }
    catch (e) { toast(e.message, 'error'); }
  };
  const cheer = async (buddy, message) => {
    try { await api(`/api/buddies/${buddy.user_id}/cheer`, { method: 'POST', body: { message } }); toast(`Cheer sent to ${buddy.display_name}.`); }
    catch (e) { toast(e.message, 'error'); }
  };
  const remove = async buddy => {
    if (!window.confirm(`Remove ${buddy.display_name} as a study buddy?`)) return;
    await api(`/api/buddies/${buddy.user_id}`, { method: 'DELETE' }).catch(() => {}); load();
  };
  if (!data) return null;
  const list = compact ? data.buddies.slice(0, 4) : data.buddies;
  return (
    <Card eyebrow="Accountability" title="Study buddies" action={compact && <a href="#/progress" className="text-xs text-sky-600 underline">All ▸</a>}>
      {list.length === 0 ? <p className="text-xs leading-6 text-muted">Study with friends: share your code <strong className="tracking-widest text-navy-700">{data.code}</strong> and they'll see when you're focusing, not what you're working on.</p> : (
        <ul className="space-y-2">
          {list.map(b => (
            <li key={b.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-2.5 text-sm">
              <span className="flex items-center gap-2"><span className={`size-2.5 rounded-full ${DOT[b.status]}`} />
                <span><strong className="font-medium">{b.display_name}</strong><span className="block text-[11px] text-muted">{b.status === 'focusing' ? `Focusing · ${b.session_minutes} min` : b.status === 'on a break' ? 'On a break' : 'Not studying now'} · {b.minutes_today} min today{b.streak ? ` · 🔥${b.streak}` : ''}</span></span></span>
              <span className="flex flex-wrap gap-1">
                <select aria-label={`Cheer ${b.display_name}`} className="rounded-md border border-line px-1.5 py-1 text-[11px]" value="" onChange={e => e.target.value && cheer(b, e.target.value)}>
                  <option value="">👏 Cheer…</option>{data.cheer_options.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                {!compact && <button type="button" className="text-[11px] text-[#a3382a] hover:underline" onClick={() => remove(b)}>Remove</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!compact && (
        <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">Friend's buddy code<input className={`${inputClass} uppercase tracking-widest`} value={code} onChange={e => setCode(e.target.value)} maxLength={6} required /></label>
          <Button type="submit" variant="secondary">Add buddy</Button>
          <p className="w-full text-[11px] text-muted">Your code: <strong className="tracking-widest text-navy-700">{data.code}</strong>. Buddies see your status and minutes, never video or task names.</p>
        </form>
      )}
    </Card>
  );
}
