// Camera panel: preview with face + object overlay, live readouts, controls and the on-screen alert.
// The camera runs for the whole session; turning it off asks for confirmation and is noted in the review.
//
// Layout adapts to the panel's own width (container queries), not the window's: wide panels show the preview
// beside a fixed-width readout column, narrow ones stack them. Settings sit in their own full-width row, so no
// text is ever squeezed or clipped. A small floating preview appears whenever the main one is scrolled away.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../components/ui.jsx';
import { LABELS } from './distractionEngine.js';

const STATE_TEXT = {
  off: 'Camera off', requesting: 'Waiting for camera permission…', loading: 'Loading the face model…',
  calibrating: 'Calibrating — look at your screen as you normally study', watching: 'Watching for distractions and phones',
  paused: 'Paused with your timer', released: 'Camera turned off while you were away', error: 'Camera unavailable',
};
const OFF_WARNING = 'Turn the camera off? CogniSched will stop checking for your phone and other distractions. '
  + 'The time it is off counts against your camera focus score and is shown in your session review.';
const OBJECT_STATUS = { loading: 'loading…', unavailable: 'unavailable', stopped: 'stopped' };
const STATE_COLOR = { focused: '#4aa3cf', drifting: '#d9a441', distracted: '#c2412d', calibrating: '#9cc9e3' };
const HEADER_OFFSET = 96;                                              // the floating top menu covers this much
const span = seconds => (seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`);

function stateLabel(live) {
  if (!live) return '—';
  if (live.state === 'focused') return 'Focused';
  if (live.state === 'drifting') return `Drifting · ${Math.round(live.secondsAway)}s`;
  if (live.state === 'distracted') return LABELS[live.episodeKind] || 'Distracted';
  return 'Calibrating';
}

function Dot({ color }) {
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />;
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="shrink-0 text-xs text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[13px] font-medium text-ink">{children}</dd>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-lg bg-sky-100 px-2 py-2.5 text-center">
      <dt className="text-[10px] leading-4 text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg leading-6 font-medium text-navy-700 tabular">{value}</dd>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 py-1.5 text-sm">
      <span className="min-w-0">{label}{hint && <span className="mt-0.5 block text-[11px] leading-4 text-muted">{hint}</span>}</span>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[#164466]" checked={checked} onChange={e => onChange(e.target.checked)} />
    </label>
  );
}

/** Small floating preview shown while the main preview is off-screen. Click it to scroll back. */
function MiniPreview({ monitor, live, alert, tip, mirror, onOpen, onClose }) {
  const ref = useRef(null);
  useEffect(() => {                                                    // same camera stream, second <video>
    const video = ref.current;
    const source = monitor.videoRef.current?.srcObject || null;
    if (!video) return;
    if (video.srcObject !== source) video.srcObject = source;
    if (source) video.play().catch(() => {});
  }, [monitor.videoRef, monitor.status]);
  const color = alert ? STATE_COLOR.distracted : STATE_COLOR[live?.state] || STATE_COLOR.calibrating;
  return (
    // Phones: a slim bar above the tab bar, beside the ✦ button, so it never covers the timer. Wider screens: a floating card.
    <div className="chrome-bottom toast-in fixed right-[5.25rem] bottom-[calc(6.625rem_+_var(--tabbar-inset))] left-3 z-40 overflow-hidden rounded-xl bg-navy-950 shadow-2xl md:right-6 md:bottom-24 md:left-auto md:w-52"
      style={{ boxShadow: `0 0 0 2px ${color}, 0 20px 50px -20px rgba(0,0,0,.8)` }}>
      <button type="button" onClick={onOpen} className="flex w-full text-left md:block" aria-label="Show the focus coach">
        <div className="relative aspect-[4/3] w-16 shrink-0 self-start md:w-full">
          <video ref={ref} className={`absolute inset-0 h-full w-full object-cover ${mirror}`} muted playsInline aria-hidden="true" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div className="flex items-center gap-2 py-2 pr-9 pl-3 text-[11px] font-medium text-white md:pr-3">
            <Dot color={color} /><span className="min-w-0 truncate">{alert ? LABELS[alert.kind] || 'Distracted' : stateLabel(live)}</span>
          </div>
          {alert && <p className="line-clamp-2 bg-alarm px-3 py-2 text-[11px] leading-4 text-white md:line-clamp-none">{alert.message}</p>}
          {!alert && tip && <p className="line-clamp-2 bg-sky-700 px-3 py-2 text-[11px] leading-4 text-white md:line-clamp-3"><strong>{tip.title}.</strong> {tip.message}</p>}
        </div>
      </button>
      <button type="button" onClick={onClose} aria-label="Hide the floating camera"
        className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-navy-950/70 text-xs text-white hover:bg-navy-950">✕</button>
    </div>
  );
}

export default function FocusMonitor({ monitor, settings, running, onToggleSetting }) {
  const { status, live, stats, alert, error, notice, devices, deviceId, info, userOff, tip } = monitor;
  const on = ['requesting', 'loading', 'calibrating', 'watching'].includes(status);
  const turnOff = () => { if (window.confirm(OFF_WARNING)) monitor.turnOff(); };
  const objects = live?.objects || [];
  const mirror = settings.mirror ? 'mirror' : '';
  const watching = status === 'watching' && live;

  const previewRef = useRef(null);
  const [previewVisible, setPreviewVisible] = useState(true);
  const [miniHidden, setMiniHidden] = useState(false);
  useEffect(() => {
    const element = previewRef.current;
    if (!element || !('IntersectionObserver' in window)) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      const seen = entry.intersectionRatio >= 0.3;
      setPreviewVisible(seen);
      if (seen) setMiniHidden(false);                                   // hiding it lasts until you scroll back
    }, { threshold: [0, 0.3, 0.6], rootMargin: `-${HEADER_OFFSET}px 0px 0px 0px` });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const showMini = running && on && !previewVisible && !miniHidden;
  const openPanel = () => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  const objectText = objects.length ? objects.map(kind => LABELS[kind]).join(', ')
    : info?.objects === 'loading' ? 'Loading…' : ['unavailable', 'stopped'].includes(info?.objects) ? 'Unavailable' : watching ? 'None' : '—';

  return (
    <section className={`@container min-w-0 overflow-hidden rounded-[14px] border bg-paper text-ink shadow-[0_24px_60px_-34px_rgba(2,12,22,.85)] ${alert ? 'border-alarm shake' : userOff && running ? 'border-[#d9a441]' : 'border-white/70'}`} aria-label="Webcam focus coach">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <p className="text-[10px] font-bold tracking-[.2em] text-sky-600 uppercase">AI focus coach</p>
          <h2 className="mt-1.5 flex items-center gap-2 text-lg leading-snug font-normal tracking-[-.01em]" role="status">
            <Dot color={on ? (alert ? STATE_COLOR.distracted : STATE_COLOR[live?.state] || STATE_COLOR.calibrating) : userOff && running ? STATE_COLOR.drifting : '#9aa8b4'} />
            <span className="min-w-0">{userOff && running ? 'Camera turned off by you' : STATE_TEXT[status]}</span>
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {on ? <>
            <Button variant="ghost" size="sm" onClick={monitor.recalibrate} disabled={status !== 'watching' && status !== 'calibrating'}>Recalibrate</Button>
            <Button variant="secondary" size="sm" onClick={turnOff}>Turn camera off</Button>
          </> : <Button size="sm" onClick={monitor.turnOn} disabled={!running}>{userOff || status === 'released' || status === 'error' ? 'Turn camera back on' : 'Turn on camera'}</Button>}
        </div>
      </div>

      {/* Preview + live readout */}
      <div className="grid @2xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div ref={previewRef} className="relative aspect-[4/3] w-full min-w-0 self-start bg-navy-950">
          <video ref={monitor.videoRef} className={`absolute inset-0 h-full w-full object-cover ${mirror} ${on ? '' : 'invisible'}`} muted playsInline aria-label="Your camera preview" />
          <canvas ref={monitor.canvasRef} className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${mirror}`} aria-hidden="true" />
          {!on && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm leading-6 text-sky-200">
              <div className="max-w-sm">
                <span className="text-4xl" aria-hidden="true">◉</span>
                <p className="mt-2">{!running ? 'The camera turns on by itself when your focus session is running.'
                  : userOff ? 'The camera is off, so your phone and distractions are not being checked. Turn it back on to stay accountable.'
                  : status === 'error' ? 'The camera could not start. Fix the problem shown beside the preview, then press Turn camera back on.'
                  : 'Starting the camera… CogniSched warns you, with sound, when a phone appears, you look away, leave or doze off.'}</p>
                <p className="mt-2 text-[11px] text-sky-300">Video is analysed on this device only. Nothing is recorded or uploaded.</p>
              </div>
            </div>
          )}
          {alert && (
            <div role="alert" className="absolute inset-x-3 top-3 rounded-xl bg-alarm/95 px-4 py-3 text-sm leading-6 font-medium text-white shadow-lg">
              ⚠ {alert.message}
            </div>
          )}
          {watching && live.eyeBreak && !alert && (
            <div className="absolute inset-x-3 top-3 rounded-xl bg-sky-700/95 px-4 py-3 text-sm leading-6 text-white shadow-lg">
              <p className="font-medium">👀 Eye break: look about 6 m away</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded bg-white/25">
                <div className="h-full bg-white transition-all" style={{ width: `${Math.min(100, Math.round((100 * live.eyeBreak.awayMs) / live.eyeBreak.needMs))}%` }} />
              </div>
              <p className="mt-1 text-[11px] text-white/80">{Math.round(live.eyeBreak.awayMs / 1000)} of {live.eyeBreak.needMs / 1000} s · face alerts paused</p>
            </div>
          )}
          {status === 'calibrating' && (
            <div className="absolute inset-x-3 bottom-3 rounded-lg bg-navy-950/80 p-3 text-xs text-sky-100 backdrop-blur-sm">
              Hold your normal study posture…
              <div className="mt-2 h-1.5 overflow-hidden rounded bg-navy-700"><div className="h-full bg-sky-400 transition-all" style={{ width: `${Math.round((live?.calibration || 0) * 100)}%` }} /></div>
            </div>
          )}
          {watching && (
            <div className="absolute inset-x-3 bottom-3 flex flex-wrap gap-1.5">
              <span className="flex items-center gap-1.5 rounded-full bg-navy-950/75 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                <Dot color={STATE_COLOR[live.state]} />{stateLabel(live)}
              </span>
              {objects.map(kind => <span key={kind} className="rounded-full bg-alarm px-2.5 py-1 text-[11px] font-medium text-white">{LABELS[kind]}</span>)}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-4 border-t border-line p-5 @2xl:border-t-0 @2xl:border-l">
          <div>
            <p className="text-[10px] font-bold tracking-[.16em] text-muted uppercase">Live readout</p>
            <dl className="mt-1 divide-y divide-line">
              <Row label="Status"><span className="inline-flex items-center gap-1.5">{watching && <Dot color={STATE_COLOR[live.state]} />}{watching ? stateLabel(live) : '—'}</span></Row>
              <Row label="Objects"><span className={objects.length ? 'text-alarm' : ''}>{objectText}</span></Row>
              <Row label="Face">{watching ? (live.facePresent ? 'Visible' : 'Not visible') : '—'}</Row>
              <Row label="Head">{watching ? `${live.yaw > 0 ? '→' : '←'} ${Math.abs(live.yaw)}° · ${live.pitch > 0 ? '↓' : '↑'} ${Math.abs(live.pitch)}°` : '—'}</Row>
              <Row label="Eyes">{watching ? `${live.eyes}${live.blinkRate !== null && live.blinkRate !== undefined ? ` · ${live.blinkRate} blinks/min` : ''}` : '—'}</Row>
              <Row label="Expression">{watching ? live.expression : '—'}</Row>
            </dl>
          </div>

          <div>
            <p className="text-[10px] font-bold tracking-[.16em] text-muted uppercase">This session</p>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              <Stat label="On-screen" value={stats.onScreenPct === null ? '—' : `${stats.onScreenPct}%`} />
              <Stat label="Alerts" value={stats.episodes} />
              <Stat label="Watched" value={`${Math.round(stats.monitoredSeconds / 60)}m`} />
            </dl>
            <ul className="mt-2 space-y-0.5 text-xs text-muted">
              <li className="flex justify-between gap-2"><span>Focus streak</span><span className="tabular text-ink">{span(stats.streakSeconds || 0)} <span className="text-muted">· best {span(stats.bestStreakSeconds || 0)}</span></span></li>
              {watching && live.nextEyeBreakMs !== null && live.nextEyeBreakMs !== undefined && !live.eyeBreak && (
                <li className="flex justify-between gap-2"><span>Next eye break</span><span className="tabular">in {span(Math.ceil(live.nextEyeBreakMs / 1000))}</span></li>
              )}
            </ul>
            {Object.keys(stats.byKind).length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-muted">
                {Object.entries(stats.byKind).map(([kind, n]) => <li key={kind} className="flex justify-between gap-2"><span>{LABELS[kind]}</span><span className="tabular">×{n}</span></li>)}
              </ul>
            )}
          </div>

          {userOff && running && (
            <p role="alert" className="rounded-lg border border-[#f0dfba] bg-[#fbf1dd] p-3 text-xs leading-5 text-[#8a611a]">
              The camera is off. This time is logged in your session review and counts against your camera focus score.
            </p>
          )}
          {error && <p role="alert" className="rounded-lg border border-[#f3cfc6] bg-[#fbe9e4] p-3 text-xs leading-5 text-[#a3382a]">{error}</p>}
          {notice && (
            <div className="rounded-lg border border-[#f0dfba] bg-[#fbf1dd] p-3 text-xs leading-5 text-[#8a611a]">
              <p>{notice}</p>
              <button type="button" className="mt-1 font-medium underline" onClick={() => monitor.setNotice('')}>Dismiss</button>
            </div>
          )}
        </div>
      </div>

      {/* Quick settings */}
      <div className="border-t border-line px-5 py-4">
        <div className="grid gap-x-8 @xl:grid-cols-2 @4xl:grid-cols-3">
          <Toggle label="Alert sound" checked={settings.sound} onChange={v => onToggleSetting({ sound: v })} />
          <Toggle label="Spoken reminder" checked={settings.voice} onChange={v => onToggleSetting({ voice: v })} />
          <Toggle label="Paper-notes mode" hint="Ignore looking down while reading. A visible phone is still detected."
            checked={settings.paper_notes_mode} onChange={v => onToggleSetting({ paper_notes_mode: v })} />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" className="text-xs font-medium text-sky-600 underline" onClick={monitor.testAlert}>Test the alert sound</button>
            {devices.length > 1 && (
              <label className="flex items-center gap-2 text-xs text-muted">Camera
                <select className="max-w-52 rounded-md border border-line bg-white px-2 py-1 text-xs text-ink" value={deviceId} onChange={e => monitor.selectDevice(e.target.value)}>
                  <option value="">Default front camera</option>
                  {devices.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
                </select>
              </label>
            )}
          </div>
          {info?.delegate && (
            <span className="text-[10px] text-muted">
              {info.delegate} · models from {info.source}{live?.fps ? ` · ${live.fps} fps` : ''} · phone detection {OBJECT_STATUS[info.objects] || (info.objects ? 'on' : 'off')}
            </span>
          )}
        </div>
      </div>

      {showMini && createPortal(<MiniPreview monitor={monitor} live={live} alert={alert} tip={tip} mirror={mirror} onOpen={openPanel} onClose={() => setMiniHidden(true)} />, document.body)}
    </section>
  );
}
