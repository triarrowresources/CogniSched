// FR1 profile & study preferences, webcam coach settings, mobile install and data controls.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import ChronotypeQuiz from '../components/ChronotypeQuiz.jsx';
import Icon from '../components/Icon.jsx';
import { Button, Card, Field, inputClass, PageIntro, Toggle } from '../components/ui.jsx';
import { playAlert, requestNotifications, unlockAudio } from '../focus/alarm.js';
import { LABELS } from '../focus/distractionEngine.js';
import { useApp } from '../lib/appContext.js';

const PROFILE = ['display_name', 'timezone', 'preferred_study_start', 'preferred_study_end', 'difficulty_tolerance',
  'daily_budget_minutes', 'focus_minutes', 'break_minutes', 'peak_period'];
const KINDS = ['phone_detected', 'gadget_detected', 'extra_person', 'looking_away', 'looking_down', 'no_face', 'eyes_closed', 'talking', 'zoning_out', 'tab_hidden'];
const NUDGES = [
  ['eye_break', '20-20-20 eye breaks', 'Every 20 on-screen minutes, look 6 m away for 20 s. The camera checks you did; alerts pause meanwhile.'],
  ['drowsy', 'Sleepy eyes', 'Eyelids mostly closed for 15%+ of a minute (PERCLOS). Can also suggest the fatigue plan swap.'],
  ['blink', 'Low blink rate', 'Fewer than 6 blinks a minute for 2 minutes. Screens dry the eyes.'],
  ['posture', 'Posture and screen distance', 'Leaning in close or slumping down for 20 s, compared with your calibration.'],
  ['stuck', 'Looks stuck', 'A strained face (furrowed brows with pressed lips) for most of a minute suggests a way forward.'],
];
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;

function TelegramCard() {
  const { user, setUser, toast } = useApp();
  const [status, setStatus] = useState(null);
  const [link, setLink] = useState(null);
  const load = () => api('/api/telegram').then(setStatus).catch(() => {});
  useEffect(() => { load(); }, [user.telegram_connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const connect = async () => {
    try { const r = await api('/api/telegram/link', { method: 'POST' }); setLink(r); if (r.url) window.open(r.url, '_blank', 'noopener'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const refreshUser = async () => { const r = await api('/api/me'); setUser(r.user); setLink(null); load(); };
  const toggle = async (key, value) => {
    try { const r = await api('/api/me', { method: 'PATCH', body: { app_settings: { [key]: value } } }); setUser(r.user); } catch (e) { toast(e.message, 'error'); }
  };
  if (!status) return null;
  return (
    <Card eyebrow="Reminders that come to you" title="Telegram">
      {!status.configured ? (
        <p className="text-xs leading-6 text-muted">Telegram reminders aren't switched on for this server yet. The person running CogniSched sets <code>TELEGRAM_BOT_TOKEN</code> (START_HERE.md, section 6A).</p>
      ) : user.telegram_connected ? (
        <div className="space-y-1">
          <p className="mb-2 text-sm text-sky-600">✓ Connected to @{status.bot}</p>
          <Toggle label="Reminder 15 minutes before each block" checked={user.app_settings.telegram_reminders} onChange={v => toggle('telegram_reminders', v)} />
          <Toggle label="Gentle nudge if a start slips" checked={user.app_settings.telegram_nudges} onChange={v => toggle('telegram_nudges', v)} />
          <Toggle label="Monday Study Wrapped" checked={user.app_settings.telegram_weekly} onChange={v => toggle('telegram_weekly', v)} />
          <Toggle label="Cheers from study buddies" checked={user.app_settings.telegram_cheers} onChange={v => toggle('telegram_cheers', v)} />
          <div className="flex flex-wrap gap-2 pt-2">
            <Button size="sm" variant="secondary" onClick={() => api('/api/telegram/test', { method: 'POST' }).then(() => toast('Test message sent.')).catch(e => toast(e.message, 'error'))}>Send a test</Button>
            <Button size="sm" variant="danger" onClick={() => api('/api/telegram', { method: 'DELETE' }).then(refreshUser)}>Disconnect</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-sm leading-6">
          <p className="text-[#4d6577]">Get a message before each planned block, a kind nudge if you slip, and your weekly summary.</p>
          <Button onClick={connect}><Icon name="send" className="size-4" />Connect Telegram</Button>
          {link && (
            <div className="rounded-xl bg-[#f3f6f9] p-3 text-xs leading-6">
              {link.url ? <p>Telegram should open. Press <strong>Start</strong> in the chat. Not opening? <a className="text-sky-600 underline" href={link.url} target="_blank" rel="noreferrer">Open the bot</a>.</p>
                : <p>Send <code>/start {link.code}</code> to the CogniSched bot.</p>}
              <p className="text-muted">The link works for {link.expires_minutes} minutes.</p>
              <Button size="sm" variant="ghost" className="mt-2" onClick={refreshUser}>I've pressed Start</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function InstallCard() {
  const [prompt, setPrompt] = useState(() => window.__cognischedInstall || null);
  useEffect(() => {
    const ready = () => setPrompt(window.__cognischedInstall);
    window.addEventListener('cognisched-installable', ready);
    return () => window.removeEventListener('cognisched-installable', ready);
  }, []);
  const install = async () => { prompt.prompt(); await prompt.userChoice; window.__cognischedInstall = null; setPrompt(null); };
  return (
    <Card eyebrow="Mobile app" title="Install CogniSched on your phone">
      {standalone() ? <p className="text-sm text-sky-600">✓ You are using the installed app.</p> : prompt
        ? <Button onClick={install}>⤓ Install app</Button>
        : <div className="space-y-2 text-sm leading-6 text-[#4d6577]">
          {isIos() ? <p>On iPhone/iPad: tap <strong>Share</strong> in Safari, then <strong>Add to Home Screen</strong>.</p>
            : <p>On Android: open the browser menu <strong>⋮</strong>, then <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>}
          <p className="text-xs text-muted">The installed app opens full-screen with its own icon. The camera coach needs the site to be served over https:// (see the README).</p>
        </div>}
    </Card>
  );
}

export default function SettingsPage() {
  const { user, setUser, toast, signOut, refresh } = useApp();
  const [profile, setProfile] = useState(() => Object.fromEntries(PROFILE.map(key => [key, user[key]])));
  const [monitor, setMonitor] = useState(user.monitor_settings);
  const [busy, setBusy] = useState(false);
  const [notification, setNotification] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [quiz, setQuiz] = useState(false);

  const save = async body => {
    setBusy(true);
    try { const r = await api('/api/me', { method: 'PATCH', body }); setUser(r.user); setMonitor(r.user.monitor_settings); toast('Saved.'); }
    catch (error) { toast(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const setP = (key, value) => setProfile(p => ({ ...p, [key]: value }));
  const setM = change => setMonitor(m => ({ ...m, ...change }));
  const numberFields = ['difficulty_tolerance', 'daily_budget_minutes', 'focus_minutes', 'break_minutes'];
  const saveProfile = event => {
    event.preventDefault();
    save(Object.fromEntries(Object.entries(profile).map(([k, v]) => [k, numberFields.includes(k) ? Number(v) : v])));
  };
  const askNotifications = async () => {
    const result = await requestNotifications();
    setNotification(result);
    if (result === 'granted') { setM({ notifications: true }); save({ monitor_settings: { notifications: true } }); }
  };
  const clearSamples = async () => {
    if (!window.confirm('Remove all sample tasks, sessions and commitments?')) return;
    try { await api('/api/demo', { method: 'DELETE' }); toast('Sample data removed.'); refresh(); } catch (error) { toast(error.message, 'error'); }
  };

  return (
    <div className="stagger space-y-6">
      <PageIntro index="Preferences" title="Settings," accent="made to fit you." subtitle="Study hours, the camera coach, reminders and your data." />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card eyebrow="Profile & study preferences" title="How you like to study">
          <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" className="sm:col-span-2"><input className={inputClass} value={profile.display_name} onChange={e => setP('display_name', e.target.value)} maxLength={80} required /></Field>
            <Field label="Study hours start"><input className={inputClass} type="time" value={profile.preferred_study_start} onChange={e => setP('preferred_study_start', e.target.value)} required /></Field>
            <Field label="Study hours end"><input className={inputClass} type="time" value={profile.preferred_study_end} onChange={e => setP('preferred_study_end', e.target.value)} required /></Field>
            <Field label="Daily study budget (minutes)" hint="The planner never schedules more than this per day."><input className={inputClass} type="number" min="30" max="960" step="15" value={profile.daily_budget_minutes} onChange={e => setP('daily_budget_minutes', e.target.value)} /></Field>
            <Field label="When are you sharpest?" hint="Used until your own ratings build the productivity curve.">
              <select className={inputClass} value={profile.peak_period} onChange={e => setP('peak_period', e.target.value)}>
                <option value="morning">Morning (6–12)</option><option value="afternoon">Afternoon (12–17)</option><option value="evening">Evening (17–21)</option><option value="night">Night (21–2)</option>
              </select>
            </Field>
            <Field label="Focus block (minutes)"><input className={inputClass} type="number" min="10" max="180" value={profile.focus_minutes} onChange={e => setP('focus_minutes', e.target.value)} /></Field>
            <Field label="Break between tasks (minutes)"><input className={inputClass} type="number" min="0" max="60" value={profile.break_minutes} onChange={e => setP('break_minutes', e.target.value)} /></Field>
            <Field label="Difficulty tolerance" hint="Higher = fewer tasks count as 'hard'." className="sm:col-span-2">
              <input type="range" min="1" max="5" value={profile.difficulty_tolerance} onChange={e => setP('difficulty_tolerance', e.target.value)} className="mt-2 w-full accent-[#164466]" />
              <span className="text-[11px] text-muted">{profile.difficulty_tolerance}/5</span>
            </Field>
            <Field label="Timezone" className="sm:col-span-2"><input className={inputClass} value={profile.timezone} onChange={e => setP('timezone', e.target.value)} placeholder="Asia/Kuala_Lumpur" /></Field>
            <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Save preferences</Button></div>
          </form>
        </Card>

        <Card eyebrow="AI focus coach" title="Webcam distraction alerts">
          <div className="divide-y divide-line">
            <div className="pb-3">
              <Toggle label="Camera always on during focus sessions" hint="Starts with every session and comes back after a pause. You can still turn it off in a session; that time is logged and lowers your camera focus score."
                checked={monitor.auto_camera !== false} onChange={v => setM({ auto_camera: v })} />
            </div>
            <div className="py-3">
              <p className="text-sm">Sensitivity</p>
              <div className="mt-2 grid grid-cols-3 gap-2">{['relaxed', 'balanced', 'strict'].map(level => (
                <button key={level} type="button" onClick={() => setM({ sensitivity: level })} aria-pressed={monitor.sensitivity === level}
                  className={`rounded-lg border px-2 py-2 text-xs capitalize ${monitor.sensitivity === level ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line'}`}>{level}</button>))}</div>
              <p className="mt-1 text-[11px] text-muted">Strict warns sooner and at smaller head turns. Relaxed waits longer.</p>
            </div>
            <div className="py-3">
              <p className="mb-1 text-sm">Detect and warn after…</p>
              <p className="mb-1 text-[11px] text-muted">Phones, gadgets (remotes, game controllers) and a second person are spotted by an object detector; the rest come from your face and expressions. Talking also catches reading aloud and chewing; switch it off if you study that way.</p>
              {KINDS.map(kind => (
                <div key={kind} className="flex items-center justify-between gap-3 py-1.5">
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[#164466]" checked={monitor.detect[kind] !== false}
                    onChange={e => setM({ detect: { ...monitor.detect, [kind]: e.target.checked } })} />{LABELS[kind]}</label>
                  <label className="flex items-center gap-1 text-xs text-muted"><input type="number" min="2" max="120" className="w-16 rounded-md border border-line px-2 py-1 text-right" value={monitor.grace_seconds[kind]}
                    onChange={e => setM({ grace_seconds: { ...monitor.grace_seconds, [kind]: Number(e.target.value) } })} aria-label={`${LABELS[kind]} delay in seconds`} />s</label>
                </div>
              ))}
            </div>
            <div className="py-3">
              <p className="text-sm">Wellbeing nudges</p>
              <p className="mb-1 text-[11px] text-muted">A soft chime and a tip, never the alarm. Not stored.</p>
              {NUDGES.map(([key, label, hint]) => (
                <Toggle key={key} label={label} hint={hint} checked={monitor.nudges?.[key] !== false}
                  onChange={v => setM({ nudges: { ...(monitor.nudges || {}), [key]: v } })} />
              ))}
            </div>
            <div className="py-3">
              <Toggle label="Alert sound" checked={monitor.sound} onChange={v => setM({ sound: v })} />
              <div className="grid grid-cols-3 gap-2 py-1">{['chime', 'beep', 'alarm'].map(style => (
                <button key={style} type="button" onClick={() => { setM({ sound_style: style }); unlockAudio(); playAlert({ style, volume: monitor.volume }); }} aria-pressed={monitor.sound_style === style}
                  className={`rounded-lg border px-2 py-2 text-xs capitalize ${monitor.sound_style === style ? 'border-navy-700 bg-navy-700 text-sky-100' : 'border-line'}`}>▶ {style}</button>))}</div>
              <label className="mt-2 block text-xs text-muted">Volume <input type="range" min="0" max="1" step="0.05" value={monitor.volume} onChange={e => setM({ volume: Number(e.target.value) })} className="w-full accent-[#164466]" /></label>
              <label className="mt-2 flex items-center justify-between text-sm">Repeat while still distracted
                <select className="rounded-md border border-line px-2 py-1 text-xs" value={monitor.repeat_seconds} onChange={e => setM({ repeat_seconds: Number(e.target.value) })}>
                  <option value={0}>Never</option><option value={5}>Every 5 s</option><option value={10}>Every 10 s</option><option value={20}>Every 20 s</option><option value={30}>Every 30 s</option>
                </select>
              </label>
              <Toggle label="Escalate to a louder alarm" hint="From the third repeat." checked={monitor.escalate} onChange={v => setM({ escalate: v })} />
              <Toggle label="Spoken reminder" hint="Your device reads the warning aloud." checked={monitor.voice} onChange={v => setM({ voice: v })} />
              <Toggle label="Vibrate (phones)" checked={monitor.vibrate} onChange={v => setM({ vibrate: v })} />
              <Toggle label="Notification when you leave the tab" hint={notification === 'denied' ? 'Blocked in browser settings.' : notification === 'unsupported' ? 'Not supported here.' : undefined}
                checked={monitor.notifications && notification === 'granted'} disabled={notification === 'denied' || notification === 'unsupported'}
                onChange={v => (v && notification !== 'granted' ? askNotifications() : setM({ notifications: v }))} />
            </div>
            <div className="pt-3">
              <Toggle label="Paper-notes mode" hint="Ignore looking down while you read a book. A phone the camera can see is still detected." checked={monitor.paper_notes_mode} onChange={v => setM({ paper_notes_mode: v })} />
              <Toggle label="Mirror the preview" checked={monitor.mirror} onChange={v => setM({ mirror: v })} />
              <Toggle label="Show face points on the preview" checked={monitor.show_mesh} onChange={v => setM({ show_mesh: v })} />
            </div>
          </div>
          <Button className="mt-4" disabled={busy} onClick={() => save({ monitor_settings: monitor })}>Save coach settings</Button>
          <p className="mt-4 rounded-lg bg-[#f3f6f9] p-3 text-[11px] leading-5 text-muted">Privacy: the camera only runs while a focus session is running. Faces and objects are analysed on this device by MediaPipe; no video, image or face data is sent to the server — only the cue type, time and duration.</p>
        </Card>

        <Card eyebrow="How CogniSched talks to you" title="Tone and body clock">
          <Toggle label="Supportive tone" hint="Setbacks come with a kind, self-forgiving note and one tiny next step (research shows self-forgiveness reduces later procrastination). Off = just the facts."
            checked={user.app_settings.supportive_tone} onChange={v => save({ app_settings: { supportive_tone: v } })} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-sm">
            <span>Chronotype: <strong>{user.chronotype ? `${user.chronotype} type (${user.chronotype_score}/25)` : 'not set'}</strong><span className="block text-[11px] text-muted">From the 5-question rMEQ quiz. It sets your starting best hours.</span></span>
            <Button size="sm" variant="secondary" onClick={() => setQuiz(true)}>{user.chronotype ? 'Retake quiz' : 'Take the quiz'}</Button>
          </div>
          <div className="mt-3 border-t border-line pt-1">
            <Toggle label="✦ Study assistant" hint="A free AI tutor for quick questions, on every page. Questions go to a free AI service to be answered; CogniSched doesn't store them."
              checked={user.app_settings.assistant !== false} onChange={v => save({ app_settings: { assistant: v } })} />
            <Toggle label="Tell the assistant which task I'm on" hint="Only the task name, subject and difficulty. Never your notes or camera."
              checked={user.app_settings.assistant_context !== false} disabled={user.app_settings.assistant === false}
              onChange={v => save({ app_settings: { assistant_context: v } })} />
          </div>
          {quiz && <ChronotypeQuiz onClose={() => setQuiz(false)} />}
        </Card>

        <TelegramCard />

        <InstallCard />

        <Card eyebrow="Your data" title="Account">
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={clearSamples}>Remove sample data</Button>
            <Button variant="danger" onClick={signOut}>Sign out</Button>
          </div>
          <p className="mt-3 text-xs text-muted">Signed in as {user.email}</p>
        </Card>
      </div>
    </div>
  );
}
