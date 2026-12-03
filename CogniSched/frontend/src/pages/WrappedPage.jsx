// Weekly "Study Wrapped": a shareable summary that celebrates progress and frames Monday as a fresh start.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ArrowIcon, Button, Loading, PageIntro } from '../components/ui.jsx';
import { LABELS } from '../focus/distractionEngine.js';
import { useApp } from '../lib/appContext.js';
import { fmtDay, fmtMinutes } from '../lib/time.js';

// Change versus the week before; percentages change in percentage points ("pts").
const arrow = (value, unit = '') => (value === null || value === undefined ? '' : value > 0 ? ` ▲ ${value}${unit}` : value < 0 ? ` ▼ ${Math.abs(value)}${unit}` : ' · same');
const sessionsLabel = n => (n === 1 ? 'focus session' : 'focus sessions');

const photo = () => new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);                               // still draw the card without the photograph
  img.src = '/assets/study-library.webp';
});

async function draw(data, range) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b1b2b'; ctx.fillRect(0, 0, 1080, 1350);
  const img = await photo();
  if (img) {                                                         // cover-fit the library photograph
    const scale = Math.max(1080 / img.width, 1350 / img.height);
    ctx.drawImage(img, (1080 - img.width * scale) / 2, (1350 - img.height * scale) * 0.3, img.width * scale, img.height * scale);
  }
  const wash = ctx.createLinearGradient(0, 0, 0, 1350);
  wash.addColorStop(0, 'rgba(11,27,43,.72)'); wash.addColorStop(.45, 'rgba(11,27,43,.84)'); wash.addColorStop(1, 'rgba(7,21,34,.97)');
  ctx.fillStyle = wash; ctx.fillRect(0, 0, 1080, 1350);
  const SANS = '"Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#ffffff'; ctx.font = `700 40px ${SANS}`; ctx.fillText('COGNI', 80, 118);
  const w = ctx.measureText('COGNI').width; ctx.font = `300 40px ${SANS}`; ctx.fillText('SCHED', 80 + w, 118);
  ctx.fillStyle = '#8cc4e2'; ctx.font = `600 24px ${SANS}`; ctx.fillText(`STUDY WRAPPED  ·  ${range.toUpperCase()}`, 80, 168);
  ctx.fillStyle = '#ffffff'; ctx.font = `500 62px ${SANS}`;
  const wrap = (text, x, y, width, line) => {
    let row = '';
    for (const word of text.split(' ')) {
      if (ctx.measureText(`${row}${word} `).width > width && row) { ctx.fillText(row, x, y); y += line; row = ''; }
      row += `${word} `;
    }
    ctx.fillText(row, x, y);
    return y + line;
  };
  let y = wrap(data.headline, 80, 300, 920, 74);
  const stats = [[`${data.this_week.sessions}`, sessionsLabel(data.this_week.sessions)], [fmtMinutes(data.this_week.focus_minutes), 'focused'],
    [data.this_week.on_time_rate === null ? '—' : `${data.this_week.on_time_rate}%`, 'on-time starts'], [`${data.streak}`, 'day streak']];
  stats.forEach(([value, label], i) => {
    const x = 80 + (i % 2) * 470, top = y + 40 + Math.floor(i / 2) * 200;
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(x, top, 440, 170);
    ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x, top, 440, 2);
    ctx.fillStyle = '#ffffff'; ctx.font = `300 66px ${SANS}`; ctx.fillText(value, x + 30, top + 96);
    ctx.fillStyle = '#8cc4e2'; ctx.font = `28px ${SANS}`; ctx.fillText(label, x + 30, top + 142);
  });
  y += 470;
  ctx.fillStyle = 'rgba(255,255,255,.82)'; ctx.font = `32px ${SANS}`;
  for (const line of data.highlights.slice(0, 3)) { if (y > 1120) break; y = wrap(line, 80, y, 920, 46) + 12; }
  ctx.fillStyle = '#cfe6f3'; ctx.font = 'italic 38px Georgia, serif'; wrap(data.fresh_start, 80, Math.min(1250, Math.max(y + 40, 1200)), 920, 48);
  return canvas;
}

export default function WrappedPage() {
  const { user, toast } = useApp();
  const [week, setWeek] = useState('last');
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); api(`/api/wrapped?week=${week}`).then(setData).catch(e => toast(e.message, 'error')); }, [week, toast]);
  const range = data ? `${fmtDay(`${data.week_start}T12:00:00Z`, 'UTC', { day: 'numeric', month: 'short' })} – ${fmtDay(`${data.week_end}T12:00:00Z`, 'UTC', { day: 'numeric', month: 'short' })}` : '';

  const share = async () => {
    const canvas = await draw(data, range);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const file = new File([blob], `study-wrapped-${data.week_start}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'My Study Wrapped' }); return; } catch { /* cancelled: fall back to download */ }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  };

  return (
    <div className="stagger mx-auto max-w-3xl space-y-6">
      <PageIntro index="03 / Reflect" title="Study Wrapped," accent="your week in one card." actions={<div className="flex rounded-lg bg-white/10 p-1">{[['last', 'Last week'], ['this', 'This week so far']].map(([value, label]) => (
          <button key={value} type="button" aria-pressed={week === value} onClick={() => setWeek(value)} className={`rounded-md px-3 py-1.5 text-xs transition-colors ${week === value ? 'bg-white font-semibold text-navy-900' : 'text-white/75 hover:text-white'}`}>{label}</button>))}</div>} />
      {!data ? <Loading label="Wrapping up your week…" rows={1} /> : (
        <>
          <section className="atmo-swatch atmo-library relative overflow-hidden rounded-[18px] text-white shadow-[0_40px_90px_-40px_rgba(0,0,0,.9)] ring-1 ring-white/15">
            <div className="bg-linear-to-b from-navy-900/75 via-navy-900/85 to-navy-950/95 p-7 sm:p-11">
              <p className="text-[11px] font-bold tracking-[.25em] text-sky-300">{user.display_name.split(' ')[0].toUpperCase()}'S STUDY WRAPPED · {range.toUpperCase()}</p>
              <h2 className="mt-5 text-3xl leading-tight font-medium tracking-[-.03em] sm:text-[42px]">{data.headline}</h2>
              <dl className="mt-8 grid grid-cols-2 gap-3">
                {[[data.this_week.sessions, sessionsLabel(data.this_week.sessions), data.deltas.sessions, ''],
                  [fmtMinutes(data.this_week.focus_minutes), 'focused', data.deltas.focus_minutes, ' min'],
                  [data.this_week.on_time_rate === null ? '—' : `${data.this_week.on_time_rate}%`, 'on-time starts', data.deltas.on_time_rate, ' pts'],
                  [data.this_week.on_screen_pct === null ? '—' : `${data.this_week.on_screen_pct}%`, 'on-screen time', data.deltas.on_screen_pct, ' pts']].map(([value, label, delta, unit]) => (
                  <div key={label} className="border-t border-white/20 bg-white/[.06] p-4 sm:p-5">
                    <dd className="text-3xl font-light tracking-tight tabular sm:text-4xl">{value}</dd>
                    <dt className="mt-1.5 text-xs text-white/70">{label}<span className="text-sky-300">{arrow(delta, unit)}</span></dt>
                  </div>))}
              </dl>
              <ul className="mt-7 space-y-2 text-sm leading-6 text-white/80">
                {data.highlights.map(line => <li key={line}>{line}</li>)}
                {data.this_week.top_distraction && <li>Most common distraction: {LABELS[data.this_week.top_distraction]?.toLowerCase()}.</li>}
                <li>{data.this_week.xp} XP earned · <span className="text-lamp">{data.streak}-day streak</span></li>
              </ul>
              <p className="editorial mt-8 text-xl text-sky-100">{data.fresh_start}</p>
            </div>
          </section>
          <div className="flex flex-wrap gap-2">
            <Button onClick={share}>Share / download image</Button>
            <a href="#/tasks?new=1" className="btn-arrow flex items-center gap-2 rounded-md border border-white/30 bg-white/5 px-4 py-2.5 text-sm text-white transition-colors hover:bg-white/15">{week === 'last' ? "Plan Monday's first task" : 'Plan your next task'}<ArrowIcon /></a>
          </div>
        </>
      )}
    </div>
  );
}
