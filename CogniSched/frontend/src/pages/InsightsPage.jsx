// FR6 procrastination dashboard, FR9 charts, FR10 export, plus the Chapter 4 evaluation figures.
import { useEffect, useMemo, useState } from 'react';
import { api, exportUrl } from '../api.js';
import ChartCanvas, { PALETTE } from '../components/ChartCanvas.jsx';
import { Badge, Button, Card, Empty, Loading, PageIntro, Stat } from '../components/ui.jsx';
import { LABELS } from '../focus/distractionEngine.js';
import { useApp } from '../lib/appContext.js';
import { fmtDateTime, fmtDay, fmtMinutes } from '../lib/time.js';

const CATEGORY = { DELAYED_START: 'Delayed start (FR5-A)', CHRONIC_PATTERN: 'Recurring delay (FR5-B)', UNDERESTIMATION: 'Underestimation (FR5-C)',
  REPEATED_RESCHEDULE: 'Repeatedly rescheduled', AT_RISK: 'At risk', FOCUS_DRIFT: 'Focus drift (camera)' };
const FR5 = ['DELAYED_START', 'CHRONIC_PATTERN', 'UNDERESTIMATION'];
const pct = value => (value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`);
const axis = (extra = {}) => ({ grid: { color: PALETTE.grid }, ticks: { color: PALETTE.text }, ...extra });
// "Final Year Project" -> ["Final Year", "Project"]: Chart.js draws an array as one label on several lines.
const wrapLabel = (text, max = 11) => text.split(' ').reduce((lines, word) => {
  const last = lines[lines.length - 1];
  if (last && `${last} ${word}`.length <= max) lines[lines.length - 1] = `${last} ${word}`;
  else lines.push(word);
  return lines;
}, []);

export default function InsightsPage() {
  const { user, setUser, version, refresh, toast } = useApp();
  const tz = user.timezone;
  const [data, setData] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [alertView, setAlertView] = useState('review');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    api('/api/insights').then(setData).catch(e => toast(e.message, 'error'));
    api('/api/evaluation').then(setMetrics).catch(() => {});
  }, [version, toast]);

  const charts = useMemo(() => {
    if (!data) return null;
    const trend = {
      type: 'bar',
      data: { labels: data.delay_trend.map(w => fmtDay(`${w.week_start}T12:00:00Z`, 'UTC', { day: 'numeric', month: 'short' })),
        datasets: [
          { type: 'line', label: 'Average start delay (min)', data: data.delay_trend.map(w => w.avg_delay), borderColor: PALETTE.amber, backgroundColor: PALETTE.amber, tension: 0.3, yAxisID: 'y', spanGaps: true },
          { type: 'bar', label: 'Delayed starts', data: data.delay_trend.map(w => w.delayed), backgroundColor: `${PALETTE.leaf}88`, borderRadius: 4, yAxisID: 'y1' }] },
      options: { scales: { x: axis(), y: axis({ beginAtZero: true, title: { display: true, text: 'minutes' } }), y1: axis({ beginAtZero: true, position: 'right', grid: { display: false }, ticks: { precision: 0 } }) } },
    };
    const subjects = {
      type: 'bar',
      data: { labels: data.delays_by_subject.map(s => s.subject),
        datasets: [{ label: '% of sessions started 30+ min late', data: data.delays_by_subject.map(s => Math.round(s.ratio * 100)),
          backgroundColor: data.delays_by_subject.map(s => (s.ratio > 0.5 && s.sessions >= 4 ? PALETTE.red : PALETTE.leaf)), borderRadius: 6 }] },
      options: { indexAxis: 'y', scales: { x: axis({ min: 0, max: 100 }), y: axis({ grid: { display: false } }) } },
    };
    const under = data.underestimation_by_subject;
    // On a phone the radar's subject names sit left and right of a small circle, so wrap them and quieten the scale.
    const underChart = ({ narrow }) => ({
      type: under.length >= 3 ? 'radar' : 'bar',
      data: { labels: under.map(s => (narrow && under.length >= 3 ? wrapLabel(s.subject) : s.subject)), datasets: [{ label: 'Actual ÷ estimated time', data: under.map(s => s.avg_ratio),
        borderColor: PALETTE.forest, backgroundColor: `${PALETTE.light}88`, pointBackgroundColor: PALETTE.forest, borderRadius: 6 }] },
      options: under.length >= 3 ? { scales: { r: { suggestedMin: 0, suggestedMax: 2, grid: { color: PALETTE.grid }, angleLines: { color: PALETTE.grid },
        pointLabels: { font: { size: narrow ? 10 : 12 } }, ticks: narrow ? { stepSize: 1, font: { size: 9 } } : {} } } }
        : { scales: { y: axis({ beginAtZero: true }), x: axis() } },
    });
    const today = new Map(data.today_blocks.map(b => [b.slot, b]));
    const curve = {
      type: 'line',
      data: { labels: data.curve.map(s => s.label),
        datasets: [
          { label: 'Productivity score (history)', data: data.curve.map(s => (s.basis === 'history' ? s.score : null)), borderColor: PALETTE.forest, backgroundColor: PALETTE.forest, spanGaps: true, tension: 0.35, pointRadius: 3 },
          { label: 'Assumed from your peak period', data: data.curve.map(s => (s.basis === 'preference' ? s.score : null)), borderColor: PALETTE.light, borderDash: [4, 4], pointRadius: 0, spanGaps: false },
          { label: "Today's tasks", data: data.curve.map(s => (today.has(s.slot) ? s.score : null)), showLine: false, pointStyle: 'rectRot', pointRadius: 8,
            pointBackgroundColor: data.curve.map(s => (today.get(s.slot)?.difficulty >= 4 ? PALETTE.amber : PALETTE.sky)), borderColor: 'transparent' }] },
      options: { scales: { y: axis({ min: 1, max: 5, title: { display: true, text: 'score 1–5' } }), x: axis({ ticks: { maxTicksLimit: 12 } }) },
        plugins: { tooltip: { callbacks: { afterLabel: ctx => (ctx.datasetIndex === 2 ? today.get(data.curve[ctx.dataIndex].slot)?.title : '') } } } },
    };
    const focus = {
      type: 'bar',
      data: { labels: data.focus_sessions.map(s => fmtDay(s.date, tz, { day: 'numeric', month: 'short' })),
        datasets: [{ label: 'On-screen time %', data: data.focus_sessions.map(s => s.on_screen_pct),
          backgroundColor: data.focus_sessions.map(s => (s.on_screen_pct < 75 ? PALETTE.amber : PALETTE.leaf)), borderRadius: 6 }] },
      options: { scales: { y: axis({ min: 0, max: 100 }), x: axis({ grid: { display: false } }) } },
    };
    const cues = data.cue_breakdown.filter(c => c.cue_type !== 'yawn');
    const cueChart = ({ narrow }) => ({
      type: 'doughnut',
      data: { labels: cues.map(c => LABELS[c.cue_type]), datasets: [{ data: cues.map(c => c.n), backgroundColor: [PALETTE.amber, PALETTE.red, PALETTE.sky, PALETTE.leaf, PALETTE.forest, PALETTE.light] }] },
      options: { cutout: '62%', plugins: { legend: { position: narrow ? 'bottom' : 'right', labels: { boxWidth: 12, usePointStyle: true, padding: narrow ? 10 : 14 } } } },
    });
    return { trend, subjects, underChart, curve, focus, cueChart, hasCues: cues.length > 0 };
  }, [data, tz]);

  const verdict = async (alert, value) => {
    try { await api(`/api/alerts/${alert.alert_id}`, { method: 'PATCH', body: { user_verdict: alert.user_verdict === value ? null : value } }); refresh(); }
    catch (error) { toast(error.message, 'error'); }
  };

  if (!data || !charts) return <Loading label="Analysing your study behaviour…" />;
  const s = data.summary;
  const listed = data.alerts.filter(a => (alertView === 'review' ? FR5.includes(a.alert_category) && !a.user_verdict : true));
  const shown = showAll ? listed : listed.slice(0, 8);
  return (
    <div className="stagger space-y-6">
      <PageIntro index="03 / Reflect" title="See what" accent="moves you forward." subtitle="Delays, your best hours, how well the predictions hold up, and what the camera noticed."
        actions={<div className="no-print flex flex-wrap gap-2">
          {['tasks', 'sessions', 'alerts', 'cues'].map(kind => <a key={kind} href={exportUrl(kind)} className="rounded-md border border-white/25 bg-white/5 px-3 py-1.5 text-xs text-white transition-colors hover:bg-white/15">⤓ {kind}.csv</a>)}
          <Button size="sm" variant="light" onClick={() => window.print()}>Print report</Button>
        </div>} />

      <Card eyebrow="In plain words" title="What your data says">
        <ul className="space-y-1.5 text-sm leading-6 text-[#4d6577]">{data.text_summary.map(line => <li key={line}>✧ {line}</li>)}</ul>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Completion rate" value={s.completion_rate === null ? '—' : `${s.completion_rate}%`} detail={`${s.completed} of ${s.tasks_total} tasks`} />
        <Stat label="Delayed starts" value={s.delayed_start_rate === null ? '—' : `${s.delayed_start_rate}%`} detail={s.avg_start_delay === null ? 'no planned starts yet' : `average offset ${s.avg_start_delay} min`} />
        <Stat label="Focus (7 days)" value={fmtMinutes(s.focus_minutes_7d)} detail={`${s.sessions_7d} sessions`} />
        <Stat label="Rated sessions" value={s.rated_sessions} detail="feed the productivity curve" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card eyebrow="Trend direction" title="Start delays per week">{data.delay_trend.some(w => w.sessions) ? <ChartCanvas config={charts.trend} label="Start delay trend" /> : <Empty>Not enough data yet.</Empty>}</Card>
        <Card eyebrow="Affected task types" title="Delayed starts by subject">{data.delays_by_subject.length ? <ChartCanvas config={charts.subjects} label="Delays by subject" height={Math.max(160, data.delays_by_subject.length * 44)} /> : <Empty>Not enough data yet.</Empty>}
          <p className="mt-2 text-[11px] text-muted">Red = recurring pattern (more than 50% late across 4+ sessions).</p></Card>
        <Card eyebrow="Cognitive load model" title="Your 24-hour productivity curve" className="lg:col-span-2">
          <ChartCanvas config={charts.curve} label="Productivity by time of day" height={260} />
          <p className="mt-2 text-[11px] leading-5 text-muted">Each 30-minute slot = 0.8 × previous score + 0.2 × your latest rating. Hard tasks (◆ amber) are placed in high slots, light tasks (◆ blue) in lower ones.</p>
        </Card>
        <Card eyebrow="Estimation accuracy" title="Underestimation by subject">{data.underestimation_by_subject.length ? <ChartCanvas config={charts.underChart} label="Underestimation by subject" /> : <Empty>Complete tasks with focus sessions to see this.</Empty>}</Card>
        <Card eyebrow="Learned from the camera" title="Your focus span">
          <p className="text-3xl font-medium text-sky-600 tabular">{data.focus_span.minutes} min</p>
          <p className="mt-1 text-xs leading-6 text-muted">{data.focus_span.text}</p>
          {data.focus_span.learned && data.focus_span.minutes !== user.focus_minutes && (
            <Button size="sm" variant="secondary" className="mt-3" onClick={async () => {
              try { const r = await api('/api/me', { method: 'PATCH', body: { focus_minutes: data.focus_span.minutes } }); setUser(r.user); toast(`Focus blocks set to ${data.focus_span.minutes} minutes.`); }
              catch (e) { toast(e.message, 'error'); }
            }}>Use {data.focus_span.minutes}-minute focus blocks</Button>
          )}
          <p className="mt-3 text-[11px] text-muted">Big tasks can be split into blocks of this length (Tasks → Split).</p>
        </Card>
        <Card eyebrow="Webcam focus coach" title="On-screen time per session">{data.focus_sessions.length ? <ChartCanvas config={charts.focus} label="On-screen time" /> : <Empty>Use the camera coach during a session to see this.</Empty>}
          {charts.hasCues && <div className="mt-4"><ChartCanvas config={charts.cueChart} label="Cue types" height={160} narrowHeight={250} /></div>}</Card>
      </div>

      <Card eyebrow="Alert history" title="Was this really procrastination?">
        <p className="mb-3 text-xs leading-6 text-muted">Your answers are the ground truth for the detection accuracy (precision) reported in the evaluation.</p>
        <div className="mb-3 flex flex-wrap gap-2">
          {[['review', `Needs your answer · ${data.alerts.filter(a => FR5.includes(a.alert_category) && !a.user_verdict).length}`], ['all', `All alerts · ${data.alerts.length}`]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={alertView === value} onClick={() => { setAlertView(value); setShowAll(false); }}
              className={`rounded-lg border px-3 py-1.5 text-xs ${alertView === value ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line bg-white'}`}>{label}</button>))}
        </div>
        {listed.length === 0 ? <Empty>{alertView === 'review' ? 'Nothing waiting for your answer.' : 'No alerts yet.'}</Empty> : (
          <ul className="divide-y divide-line">
            {shown.map(alert => (
              <li key={alert.alert_id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm"><Badge tone={alert.alert_category === 'CHRONIC_PATTERN' || alert.alert_category === 'AT_RISK' ? 'red' : 'amber'}>{CATEGORY[alert.alert_category]}</Badge>
                  <p className="mt-1 text-[#4d6577]">{alert.message}</p>{alert.support && <p className="mt-1 text-xs text-navy-700">✧ {alert.support}</p>}<p className="text-[10px] text-muted">{fmtDateTime(alert.last_updated, tz)}</p></div>
                {FR5.includes(alert.alert_category) && (
                  <div className="flex shrink-0 gap-1.5">
                    {[['agree', 'Yes, it was'], ['disagree', 'No, it wasn\'t']].map(([value, label]) => (
                      <button key={value} type="button" onClick={() => verdict(alert, value)} aria-pressed={alert.user_verdict === value}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${alert.user_verdict === value ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line bg-white'}`}>{label}</button>))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {listed.length > shown.length && <Button size="sm" variant="ghost" className="mt-3" onClick={() => setShowAll(true)}>Show all {listed.length}</Button>}
      </Card>

      {metrics && (
        <Card eyebrow="Chapter 4 evaluation" title="Detection and rescheduling accuracy">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Precision (target 80%)" value={pct(metrics.procrastination.precision)} detail={`${metrics.procrastination.true_positives} confirmed · ${metrics.procrastination.false_positives} rejected`} />
            <Stat label="Recall (target 75%)" value={pct(metrics.procrastination.recall)} detail={`${metrics.procrastination.false_negatives} self-reported but missed`} />
            <Stat label="F1 score" value={metrics.procrastination.f1 === null ? '—' : metrics.procrastination.f1.toFixed(2)} detail={`${metrics.procrastination.unreviewed} alerts not reviewed`} />
            <Stat label="Rescheduling coverage (90%)" value={pct(metrics.rescheduling.coverage)} detail={`${metrics.rescheduling.rescheduled} moved · ${metrics.rescheduling.at_risk} at risk`} />
            <Stat label="Camera cues confirmed" value={pct(metrics.camera_cues.confirmed_share)} detail={`${metrics.camera_cues.labelled} labelled · ${metrics.camera_cues.study_reference} were study references`} />
          </div>
          <p className="mt-3 text-[11px] text-muted">{metrics.note}</p>
        </Card>
      )}

      {metrics?.prediction && (
        <Card eyebrow="Procrastination prediction" title="How well does CogniSched predict late starts?">
          <div className="grid gap-4 lg:grid-cols-2">
            {[['live', 'Live predictions', 'Made 15 minutes before each block, checked afterwards.'], ['backtest', 'Walk-forward backtest', 'Each past start predicted using only earlier data.']].map(([key, title, how]) => {
              const m = metrics.prediction[key];
              return (
                <div key={key} className="rounded-xl border border-line p-4">
                  <p className="text-sm font-medium">{title}</p><p className="text-[11px] text-muted">{how}</p>
                  {!m.n ? <p className="mt-3 text-xs text-muted">No resolved predictions yet.</p> : (
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                      {[['Accuracy', pct(m.accuracy)], ['Precision', pct(m.precision)], ['Recall', pct(m.recall)], ['Predictions', m.n], ['Late starts', `${m.delayed} (${pct(m.base_rate)})`], ['Brier score', m.brier]].map(([label, value]) => (
                        <div key={label} className="rounded-lg bg-[#f3f6f9] p-2"><dt className="text-[10px] text-muted">{label}</dt><dd className="text-base font-medium text-navy-700 tabular">{value}</dd></div>))}
                    </dl>
                  )}
                  {m.n > 0 && <p className="mt-2 text-[11px] text-muted">Average risk before late starts {m.mean_score_delayed ?? '—'}% vs on-time starts {m.mean_score_on_time ?? '—'}% (threshold {m.threshold}%). Lower Brier = better.</p>}
                </div>
              );
            })}
          </div>
          {metrics.if_then && (
            <p className="mt-4 rounded-xl bg-sky-100 p-3 text-xs leading-6 text-navy-700">
              If-then plans: tasks <strong>with</strong> a plan started on time {pct(metrics.if_then.with_plan.on_time_rate)} of the time ({metrics.if_then.with_plan.starts} starts),
              tasks <strong>without</strong> one {pct(metrics.if_then.without_plan.on_time_rate)} ({metrics.if_then.without_plan.starts} starts).
            </p>
          )}
        </Card>
      )}

      <Card eyebrow="Planned versus actual" title="Recent sessions">
        {data.planned_vs_actual.length === 0 ? <Empty>No finished sessions yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-muted"><tr><th className="py-2 font-medium">Task</th><th className="font-medium">Planned start</th><th className="font-medium">Actual start</th><th className="font-medium">Offset</th><th className="font-medium">Duration</th><th className="font-medium">Rating</th></tr></thead>
              <tbody className="divide-y divide-line">
                {data.planned_vs_actual.map(row => (
                  <tr key={row.session_id}>
                    <td className="py-2 pr-2 text-navy-700">{row.title}</td>
                    <td>{fmtDateTime(row.planned_start, tz)}</td><td>{fmtDateTime(row.actual_start, tz)}</td>
                    <td className={row.deviation > 30 ? 'font-medium text-alarm' : ''}>{row.deviation === null ? '—' : `${Math.round(row.deviation)} min`}</td>
                    <td className={row.ratio > 1.5 ? 'font-medium text-[#9a6a1c]' : ''}>{fmtMinutes(row.minutes)} / {fmtMinutes(row.planned_minutes)}</td>
                    <td>{row.rating ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
