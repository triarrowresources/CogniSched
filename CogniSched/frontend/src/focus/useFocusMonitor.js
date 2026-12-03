// React hook that owns the camera, the MediaPipe loops (face + objects), the distraction engine and the alarms.
// Lifecycle rules: the camera turns on by itself whenever a session is running (setting `auto_camera`) and comes
// back after a pause or a hidden tab. The student can still turn it off, but that is a deliberate choice: it stays
// off for the rest of the session, is stored as a "camera_off" cue and counts as unmonitored time in the camera
// score. The timer works without the camera, and every exit path stops the tracks so the camera light turns off.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DistractionEngine, LABELS, ObjectTracker, warningMessage } from './distractionEngine.js';
import { createFaceLandmarker } from './faceLandmarker.js';
import { createObjectDetector, toDetections } from './objectDetector.js';
import { NUDGE_TITLES, WellbeingTracker, nudgeMessage } from './wellbeing.js';
import { extractFeatures } from './headPose.js';
import { notify, playAlert, playBreakChime, speak, unlockAudio, vibrate } from './alarm.js';
import { fmtDuration, uid } from '../lib/time.js';

const RELEASE_HIDDEN_MS = 120000;
const LONG_AWAY_SECONDS = 600;                                        // 10 minutes away -> pause the timer automatically
const UI_EVERY_MS = 250;
const AUTO_START = ['off', 'paused', 'released'];                      // states the camera restarts from by itself
const EMPTY_STATS = { monitoredSeconds: 0, distractedSeconds: 0, episodes: 0, byKind: {}, onScreenPct: null, streakSeconds: 0, bestStreakSeconds: 0 };
const TIP_AUTO_CLEAR_MS = 7000;
const SHORT_TIPS = new Set(['eye_break_done', 'eye_break_missed']);
const COLORS = { focused: '#2f7fae', drifting: '#b7791f', distracted: '#c2412d', calibrating: '#4aa3cf' };

function cameraError(error) {
  switch (error?.name) {
    case 'NotAllowedError': return 'Camera permission is blocked. Allow it from the camera icon in the address bar, then try again. Your timer keeps running either way.';
    case 'NotFoundError': return 'No camera was found on this device.';
    case 'NotReadableError': return 'The camera is busy in another app (Zoom, Teams, Camera). Close it and try again.';
    case 'OverconstrainedError': return 'That camera is not available. Choose another camera.';
    case 'SecurityError': return 'The camera only works on https:// or localhost addresses.';
    default: return `The camera could not start (${error?.message || 'unknown error'}).`;
  }
}

export function useFocusMonitor({ settings, running, taskTitle, onCue, onFatigue, onLongAway }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [status, setStatus] = useState('off');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [live, setLive] = useState(null);
  const [stats, setStats] = useState(EMPTY_STATS);
  const [alert, setAlert] = useState(null);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState(() => { try { return localStorage.getItem('cognisched.camera') || ''; } catch { return ''; } });
  const [info, setInfo] = useState(null);
  const [hiddenAlert, setHiddenAlert] = useState(false);
  const [userOff, setUserOff] = useState(false);
  const [tip, setTip] = useState(null);                              // current wellbeing nudge                     // the student switched the camera off this session
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);

  const engine = useRef(null);
  if (!engine.current) engine.current = new DistractionEngine(settings);
  const wellbeing = useRef(null);
  if (!wellbeing.current) wellbeing.current = new WellbeingTracker(settings);
  const generation = useRef(0);
  const stream = useRef(null);
  const landmarker = useRef(null);
  const objectDetector = useRef(null);
  const objectLoading = useRef(null);
  const tracker = useRef(null);
  if (!tracker.current) tracker.current = new ObjectTracker();
  const offSince = useRef(null);                                    // open "camera off" period (wall clock ms)
  const offId = useRef(null);
  const offMs = useRef(0);
  const frame = useRef(0);
  const wanted = useRef(false);
  const deviceRef = useRef(deviceId);
  deviceRef.current = deviceId;
  const latest = useRef({ settings, taskTitle, onCue, running, onFatigue, onLongAway });
  latest.current = { settings, taskTitle, onCue, running, onFatigue, onLongAway };
  const eyesClosedEpisodes = useRef(0);
  const longAwayFor = useRef(null);
  const longAwayTimer = useRef(null);
  useEffect(() => () => clearTimeout(longAwayTimer.current), []);

  useEffect(() => { engine.current.configure(settings); wellbeing.current.configure(settings); }, [settings]);

  // Wellbeing nudges: a soft chime and a tip, never the alarm. The eye break pauses face alerts while it runs.
  const handleWellbeing = useCallback((events, now) => {
    const s = latest.current.settings;
    for (const event of events) {
      if (event.type === 'eye_break_start') engine.current.quiet(now + event.windowMs);
      if (event.type === 'eye_break_done' || event.type === 'eye_break_missed') engine.current.quiet(0);
      const message = nudgeMessage(event);
      setTip({ id: uid(), kind: event.type, title: NUDGE_TITLES[event.type], message });
      if (s.sound && event.type !== 'eye_break_missed') playBreakChime(s.volume * 0.8);
      if (s.voice && !SHORT_TIPS.has(event.type)) speak(message);
      if (s.notifications && document.hidden && !SHORT_TIPS.has(event.type)) notify(`${NUDGE_TITLES[event.type]} · CogniSched`, message);
      if (event.type === 'drowsy') latest.current.onFatigue?.('eyelids drooping');
    }
  }, []);

  useEffect(() => {
    if (!tip || !SHORT_TIPS.has(tip.kind)) return undefined;
    const handle = setTimeout(() => setTip(current => (current?.id === tip.id ? null : current)), TIP_AUTO_CLEAR_MS);
    return () => clearTimeout(handle);
  }, [tip]);

  const outputs = useCallback((kind, level, message) => {
    const s = latest.current.settings;
    if (s.sound) playAlert({ style: s.sound_style, volume: s.volume, level, escalate: s.escalate });
    if (s.voice && level <= 2) speak(message);
    if (s.vibrate) vibrate(level);
    if (s.notifications && document.hidden) notify('Focus check · CogniSched', message);
  }, []);

  const handle = useCallback(events => {
    const { taskTitle: title, onCue: report } = latest.current;
    for (const event of events) {
      const wallStart = new Date(Date.now() - (performance.now() - (event.startedAt ?? performance.now()))).toISOString();
      if (event.type === 'calibrated') {
        setStatus('watching');
        if (event.offCentre) setNotice('Calibration looked off-centre. Face your screen and press Recalibrate.');
      } else if (event.type === 'warning' || event.type === 'repeat') {
        const message = warningMessage(event.kind, event.seconds, title);
        setAlert({ id: event.id, kind: event.kind, level: event.level, message, since: wallStart });
        outputs(event.kind, event.level, message);
        if (event.kind === 'no_face' && longAwayFor.current !== event.id) {
          // Its own timer, so the auto-pause works even when repeat alerts are switched off ("Never").
          const id = event.id;
          clearTimeout(longAwayTimer.current);
          longAwayTimer.current = setTimeout(() => {
            if (longAwayFor.current === id) return;
            longAwayFor.current = id;                                     // once per absence
            latest.current.onLongAway?.({ seconds: LONG_AWAY_SECONDS, reason: 'You were away from the desk' });
          }, Math.max(0, LONG_AWAY_SECONDS - event.seconds) * 1000);
        }
      } else if (event.type === 'recovered') {
        clearTimeout(longAwayTimer.current);
        setAlert(null);
        report?.({ client_id: event.id, cue_type: event.kind, started_at: wallStart, duration_seconds: Math.round(event.seconds * 10) / 10,
          detail: `Alert level ${event.level}` });
        if (event.kind === 'eyes_closed') {
          eyesClosedEpisodes.current += 1;
          if (eyesClosedEpisodes.current === 2) latest.current.onFatigue?.('eyes closing twice');
        }
      } else if (event.type === 'yawn') {
        report?.({ client_id: uid(), cue_type: 'yawn', started_at: new Date().toISOString(), duration_seconds: 1.2, detail: 'Yawn detected' });
      } else if (event.type === 'fatigue') {
        setNotice(`You have yawned ${event.yawns} times in 10 minutes. A 5-minute break with water and a stretch can help.`);
        if (latest.current.settings.sound) playBreakChime(latest.current.settings.volume);
        latest.current.onFatigue?.(`${event.yawns} yawns in 10 minutes`);
      }
    }
  }, [outputs]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  };

  const stopCamera = useCallback(next => {
    generation.current += 1;
    cancelAnimationFrame(frame.current);
    const closing = engine.current.flush();
    if (closing) handle([closing]);
    engine.current.reset();
    engine.current.quiet(0);
    tracker.current.reset();
    wellbeing.current.reset();
    setTip(current => (current?.kind === 'eye_break_start' ? null : current));
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    clearCanvas();
    setAlert(null);
    setLive(null);
    setStats(engine.current.stats());
    setStatus(next);
  }, [handle]);

  const draw = (result, features, out) => {
    const canvas = canvasRef.current, video = videoRef.current;
    if (!canvas || !video) return;
    if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const color = COLORS[out.state] || COLORS.focused;
    const points = result?.faceLandmarks?.[0];
    if (points && latest.current.settings.show_mesh) {
      ctx.fillStyle = `${color}cc`;
      for (let i = 0; i < points.length; i += 3) ctx.fillRect(points[i].x * canvas.width - 1, points[i].y * canvas.height - 1, 2, 2);
    }
    if (features?.box) {
      const { x, y, width, height } = features.box;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x * canvas.width - 8, y * canvas.height - 8, width * canvas.width + 16, height * canvas.height + 16);
    }
    for (const item of tracker.current.boxes) {                        // phones / gadgets: dashed red box + label
      const x = item.box.x * canvas.width, y = item.box.y * canvas.height;
      const w = item.box.width * canvas.width, h = item.box.height * canvas.height;
      ctx.strokeStyle = COLORS.distracted;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 5]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      const text = `${LABELS[item.kind]} ${Math.round(item.score * 100)}%`;
      ctx.save();
      ctx.font = '600 14px system-ui, sans-serif';
      if (latest.current.settings.mirror) { ctx.translate(x + w, 0); ctx.scale(-1, 1); } else ctx.translate(x, 0);
      const labelY = Math.max(20, y);
      ctx.fillStyle = COLORS.distracted;
      ctx.fillRect(0, labelY - 20, ctx.measureText(text).width + 10, 20);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, 5, labelY - 5);
      ctx.restore();
    }
  };

  const loop = useCallback(gen => {
    let lastFace = 0, lastObjects = 0, lastUi = 0, faceInterval = 120, objectInterval = 500;
    const step = () => {
      if (gen !== generation.current) return;
      frame.current = requestAnimationFrame(step);
      const now = performance.now();
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      // One model per animation frame: the face model about 8 times a second, the object model about twice.
      if (landmarker.current && now - lastFace >= faceInterval) {
        lastFace = now;
        let result;
        try {
          result = landmarker.current.detectForVideo(video, now);
        } catch (failure) {
          stopCamera('error');
          setError(`Face analysis stopped (${failure.message}). Turn the camera on again.`);
          return;
        }
        const cost = performance.now() - now;
        faceInterval = Math.min(500, Math.max(100, cost * 3));         // slow devices analyse fewer frames
        const features = extractFeatures(result);
        const objects = objectDetector.current ? tracker.current.present(now) : [];
        const out = engine.current.update(features, now, objects);
        if (out.events.length) handle(out.events);
        const well = wellbeing.current.update(features, now, { kind: out.raw, baseline: engine.current.baseline });
        if (well.events.length) handleWellbeing(well.events, now);
        draw(result, features, out);
        if (now - lastUi > UI_EVERY_MS) {
          lastUi = now;
          setLive({ ...out.live, ...well.live, state: out.state, fps: Math.round(1000 / faceInterval) });
          setStats(engine.current.stats());
        }
      } else if (objectDetector.current && now - lastObjects >= objectInterval) {
        lastObjects = now;
        let result;
        try {
          result = objectDetector.current.detectForVideo(video, now);
        } catch (failure) {
          objectDetector.current = null;
          tracker.current.reset();
          setInfo(i => ({ ...i, objects: 'stopped' }));
          setNotice(`Phone detection stopped (${failure.message}). Face checks continue.`);
          return;
        }
        const cost = performance.now() - now;
        objectInterval = Math.min(1500, Math.max(400, cost * 4));
        tracker.current.update(toDetections(result, video.videoWidth || 1, video.videoHeight || 1), now);
      }
    };
    frame.current = requestAnimationFrame(step);
  }, [handle, handleWellbeing, stopCamera]);

  // The object model loads in the background so face checks start straight away.
  const loadObjects = useCallback(() => {
    if (objectDetector.current || objectLoading.current) return;
    setInfo(i => ({ ...i, objects: 'loading' }));
    objectLoading.current = createObjectDetector().then(loaded => {
      objectDetector.current = loaded.detector;
      setInfo(i => ({ ...i, objects: loaded.delegate }));
    }).catch(() => {
      setInfo(i => ({ ...i, objects: 'unavailable' }));
      setNotice('Phone detection could not load (the first run needs internet, or run npm run setup:ai). Face checks still work.');
    }).finally(() => { objectLoading.current = null; });
  }, []);

  const listDevices = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter(d => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })));
    } catch { /* optional */ }
  };

  const enable = useCallback(async () => {
    unlockAudio();                                                      // user gesture: allow alert sounds
    wanted.current = true;
    setError('');
    setNotice('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setError('This browser cannot use a camera here. Use Chrome, Edge, Safari or Firefox on https:// or localhost.');
      return;
    }
    stream.current?.getTracks().forEach(track => track.stop());
    const gen = (generation.current += 1);
    setStatus('requesting');
    let media;
    try {
      const id = deviceRef.current;
      media = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } } });
    } catch (failure) {
      if (gen !== generation.current) return;
      wanted.current = false;
      setStatus('error');
      setError(cameraError(failure));
      return;
    }
    if (gen !== generation.current || !latest.current.running) {           // ended while the prompt was open
      media.getTracks().forEach(track => track.stop());
      if (gen === generation.current) setStatus('paused');
      return;
    }
    stream.current = media;
    const video = videoRef.current;
    video.srcObject = media;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => {});
    listDevices();
    if (!landmarker.current) {
      setStatus('loading');
      try {
        const loaded = await createFaceLandmarker();
        if (gen !== generation.current) { loaded.landmarker.close(); return; }
        landmarker.current = loaded.landmarker;
        setInfo(i => ({ ...i, delegate: loaded.delegate, source: loaded.source }));
      } catch {
        if (gen !== generation.current) return;
        stopCamera('error');
        setError('The face model could not load. The first run needs internet (or run npm run setup:ai). Your timer keeps running.');
        return;
      }
    }
    engine.current.recalibrate();
    setStatus('calibrating');
    loop(gen);
    loadObjects();
  }, [loop, loadObjects, stopCamera]);

  // "Camera off" periods are stored as cues so the session review shows them.
  const startOff = useCallback(() => {
    if (offSince.current !== null) return;
    offSince.current = Date.now();
    offId.current = uid();
  }, []);

  const closeOff = useCallback(() => {
    if (offSince.current === null) return;
    const ms = Date.now() - offSince.current;
    offMs.current += ms;
    latest.current.onCue?.({ client_id: offId.current, cue_type: 'camera_off', started_at: new Date(offSince.current).toISOString(),
      duration_seconds: Math.round(ms / 100) / 10, detail: 'Camera turned off by the student' });
    offSince.current = null;
  }, []);

  /** Programmatic stop (finish, discard). */
  const disable = useCallback(() => {
    closeOff();
    wanted.current = false;
    stopCamera('off');
  }, [closeOff, stopCamera]);

  /** The student chose to turn the camera off. It stays off until they turn it back on. */
  const turnOff = useCallback(() => {
    wanted.current = false;
    setUserOff(true);
    stopCamera('off');
    if (latest.current.running) startOff();
  }, [startOff, stopCamera]);

  const turnOn = useCallback(() => {
    setUserOff(false);
    closeOff();
    enable();
  }, [closeOff, enable]);

  const recalibrate = useCallback(() => {
    engine.current.recalibrate();
    setAlert(null);
    setNotice('');
    if (stream.current) setStatus('calibrating');
  }, []);

  const selectDevice = useCallback(id => {
    setDeviceId(id);
    deviceRef.current = id;
    try { localStorage.setItem('cognisched.camera', id); } catch { /* private mode */ }
    if (stream.current) { stopCamera('requesting'); setTimeout(() => enable(), 0); }
  }, [enable, stopCamera]);

  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  // The camera starts on its own, so unlock alert sounds on the first tap or key press anywhere.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);

  // Always-on camera: running session -> camera on (after a pause or a hidden tab too), unless the student turned it
  // off. Pausing releases the camera. An error (e.g. permission blocked) waits for a click, so it never loops.
  const autoCamera = settings.auto_camera !== false;
  useEffect(() => {
    if (!running) {
      if (stream.current) stopCamera('paused');
      closeOff();
      return;
    }
    if (userOff) { startOff(); return; }
    if ((autoCamera || wanted.current) && visible && AUTO_START.includes(status)) enable();
  }, [running, status, visible, autoCamera, userOff, enable, stopCamera, startOff, closeOff]);

  // Leaving the tab: store any open episode, warn after the grace period, release the camera after 2 minutes.
  useEffect(() => {
    let hiddenAt = null, warnTimer, releaseTimer, titleTimer;
    const original = document.title;
    const onChange = () => {
      const { settings: s, running: isRunning, taskTitle: title, onCue: report } = latest.current;
      if (!isRunning) return;
      if (document.hidden) {
        hiddenAt = Date.now();
        const closing = engine.current.flush();
        if (closing) handle([closing]);
        engine.current.reset();
        setAlert(null);
        if (s.detect?.tab_hidden !== false) {
          warnTimer = setTimeout(() => {
            const message = warningMessage('tab_hidden', (Date.now() - hiddenAt) / 1000, title);
            setHiddenAlert(true);
            outputs('tab_hidden', 1, message);
            notify('Come back to your study session', message);
            let flip = false;
            titleTimer = setInterval(() => { flip = !flip; document.title = flip ? '⚠ Focus! · CogniSched' : original; }, 1000);
          }, (s.grace_seconds?.tab_hidden ?? 8) * 1000);
        }
        releaseTimer = setTimeout(() => { if (stream.current) stopCamera('released'); }, RELEASE_HIDDEN_MS);
      } else if (hiddenAt !== null) {
        clearTimeout(warnTimer); clearTimeout(releaseTimer); clearInterval(titleTimer);
        document.title = original;
        const seconds = (Date.now() - hiddenAt) / 1000;
        if (seconds >= LONG_AWAY_SECONDS) latest.current.onLongAway?.({ seconds, reason: 'The study tab was hidden' });
        if (s.detect?.tab_hidden !== false && seconds >= (s.grace_seconds?.tab_hidden ?? 8)) {
          report?.({ client_id: uid(), cue_type: 'tab_hidden', started_at: new Date(hiddenAt).toISOString(),
            duration_seconds: Math.round(seconds * 10) / 10, detail: 'Study tab hidden' });
          setNotice(`Welcome back! You were away from the study tab for ${fmtDuration(seconds)}.`);
        }
        setHiddenAlert(false);
        hiddenAt = null;
      }
    };
    document.addEventListener('visibilitychange', onChange);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
      clearTimeout(warnTimer); clearTimeout(releaseTimer); clearInterval(titleTimer);
      document.title = original;
    };
  }, [handle, outputs, stopCamera]);

  // Unmount: stop everything and free the model.
  useEffect(() => () => {
    generation.current += 1;
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(track => track.stop());
    landmarker.current?.close?.();
    landmarker.current = null;
    objectDetector.current?.close?.();
    objectDetector.current = null;
  }, []);

  // Time with the camera switched off counts as monitored but not on-screen, so turning it off lowers the camera score.
  const totals = useCallback(() => {
    const s = engine.current.stats();
    const off = Math.round((offMs.current + (offSince.current !== null ? Date.now() - offSince.current : 0)) / 1000);
    return { monitored_seconds: s.monitoredSeconds + off, distracted_seconds: s.distractedSeconds + off };
  }, []);

  const resetStats = useCallback(() => {                             // a new session starts with fresh totals
    engine.current = new DistractionEngine(latest.current.settings);
    wellbeing.current = new WellbeingTracker(latest.current.settings);
    setTip(null);
    tracker.current.reset();
    eyesClosedEpisodes.current = 0;
    offMs.current = 0;
    offSince.current = null;
    setUserOff(false);
    setStatus(current => (current === 'error' ? 'off' : current));   // a new session tries the camera again
    setError('');
    setStats(EMPTY_STATS);
  }, []);

  const skipEyeBreak = useCallback(() => {
    wellbeing.current.skipEyeBreak();
    engine.current.quiet(0);
    setTip(null);
  }, []);

  const testAlert = useCallback(() => {
    unlockAudio();
    outputs('looking_away', 1, 'This is how a focus alert sounds.');
  }, [outputs]);

  return { videoRef, canvasRef, status, error, notice, setNotice, live, stats, alert, hiddenAlert, devices, deviceId, info, userOff,
    tip, setTip, skipEyeBreak, enable, disable, turnOn, turnOff, recalibrate, selectDevice, stopCamera, totals, testAlert, resetStats, wanted };
}
