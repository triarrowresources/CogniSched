// The webcam focus coach's decision logic. Pure JavaScript, no camera access, fully unit-tested.
//
// Every frame gets an instantaneous label:  null (facing the work) | no_face | looking_away |
// looking_down | eyes_closed | talking | zoning_out. The last two read face *expressions* over a short window:
// talking = the jaw keeps opening and closing; zoning_out = eyes and head frozen (a blank stare, no reading saccades). A label only becomes a *distraction episode* after it lasts longer than
// its warning delay ("grace"), which stops normal glances and blinks from triggering alarms.
// One continuous episode = one warning + one stored cue, however many frames it spans.
// While an episode continues the alarm can repeat (escalating) until the student looks back.
//
// Angles are measured relative to a short calibration taken when monitoring starts, so a laptop camera
// below eye level does not count as "looking down". These are observable cues, not a measurement of
// attention or thought: reading paper notes or thinking can look similar, which is why the student
// reviews every cue after the session.
//
// Objects: a second model (MediaPipe Object Detector, COCO classes) looks for a phone, other gadgets and a
// second person. Its raw detections are smoothed by ObjectTracker and passed into update(); a visible object
// takes priority over face cues, so a phone in your hand is reported as a phone even while you face the screen.

export const KINDS = ['no_face', 'looking_away', 'looking_down', 'eyes_closed', 'talking', 'zoning_out'];
export const OBJECT_KINDS = ['phone_detected', 'gadget_detected', 'extra_person'];       // highest priority first
export const SENSITIVITY = { relaxed: { time: 1.6, angle: 1.2 }, balanced: { time: 1, angle: 1 }, strict: { time: 0.5, angle: 0.75 } };
export const DEFAULTS = {
  sensitivity: 'balanced',
  detect: { no_face: true, looking_away: true, looking_down: true, eyes_closed: true, tab_hidden: true,
    phone_detected: true, gadget_detected: true, extra_person: true, talking: true, zoning_out: true },
  grace_seconds: { no_face: 8, looking_away: 4, looking_down: 5, eyes_closed: 3, tab_hidden: 6,
    phone_detected: 2, gadget_detected: 4, extra_person: 8, talking: 8, zoning_out: 20 },
  paper_notes_mode: false,
  repeat_seconds: 10,
};
export const THRESHOLDS = { yaw: 22, pitchDown: 16, pitchUp: 20, gazeSide: 0.55, gazeSideExtra: 0.25, gazeDownExtra: 0.25, eyesClosed: 0.5 };
export const TIMING = { calibrationMs: 2500, flickerMs: 700, recoveryMs: 1500, yawnMs: 1200, maxFrameGapMs: 2000,
  talkWindowMs: 2000, stareWindowMs: 5000 };
// Talking: at least 3 jaw swings of 0.06+ within 2 s (one yawn is a single open-close, so it never counts).
export const TALK = { swing: 0.06, minSwings: 3, minFrames: 8 };
// Blank stare: over 5 s, eye-gaze scores move less than 0.07 and the head less than 2.5°. Reading moves the eyes.
export const STARE = { gaze: 0.07, headDeg: 2.5, minFrames: 10 };
// Episodes detected over a window start when the window started, so delays count from the real beginning.
const LOOKBACK = { talking: TIMING.talkWindowMs, zoning_out: TIMING.stareWindowMs };

export const LABELS = {
  no_face: 'Not at the desk', looking_away: 'Looking away', looking_down: 'Head down (phone?)',
  eyes_closed: 'Eyes closed', tab_hidden: 'Left the study tab', yawn: 'Yawn', self_reported: 'Self-reported',
  phone_detected: 'Phone in view', gadget_detected: 'Gadget in view', extra_person: 'Someone else in view',
  camera_off: 'Camera turned off', talking: 'Talking / laughing', zoning_out: 'Blank stare (zoning out?)',
};

// COCO labels from the object detector -> cue kind, with the minimum score that counts.
// Phones are small in a webcam frame, so their threshold is lower; the grace delay filters stray hits.
export const OBJECT_CLASSES = {
  'cell phone': { kind: 'phone_detected', minScore: 0.3 },
  remote: { kind: 'gadget_detected', minScore: 0.4 },          // TV remotes and most game controllers
};
export const PERSON = { label: 'person', minScore: 0.5 };
export const OBJECT_TIMING = { windowMs: 2500, minHits: 2, holdMs: 1500 };

/**
 * Smooths object detections, which run a few times per second and miss frames.
 * A kind counts as present once it was seen in at least `minHits` detections within `windowMs`,
 * and stays present while it was seen within the last `holdMs`.
 */
export class ObjectTracker {
  constructor() { this.reset(); }

  reset() { this.hits = Object.fromEntries(OBJECT_KINDS.map(kind => [kind, []])); this.boxes = []; }

  /** detections: [{ label, score, box: {x, y, width, height} (0–1) }] from one analysed frame. */
  update(detections, t) {
    const seen = new Set();
    const boxes = [];
    let people = 0;
    for (const d of detections || []) {
      const rule = OBJECT_CLASSES[d.label];
      if (rule && d.score >= rule.minScore) { seen.add(rule.kind); boxes.push({ ...d, kind: rule.kind }); }
      if (d.label === PERSON.label && d.score >= PERSON.minScore) people += 1;
    }
    if (people >= 2) seen.add('extra_person');
    for (const kind of OBJECT_KINDS) {
      const list = this.hits[kind].filter(at => t - at <= OBJECT_TIMING.windowMs);
      if (seen.has(kind)) list.push(t);
      this.hits[kind] = list;
    }
    this.boxes = boxes;
    return this.present(t);
  }

  present(t) {
    return OBJECT_KINDS.filter(kind => {
      const list = this.hits[kind].filter(at => t - at <= OBJECT_TIMING.windowMs);
      return list.length >= OBJECT_TIMING.minHits && t - list[list.length - 1] <= OBJECT_TIMING.holdMs;
    });
  }
}

export function warningMessage(kind, seconds, taskTitle = 'your task') {
  const s = Math.round(seconds);
  switch (kind) {
    case 'no_face': return `We can't see you for ${s}s. Come back to ${taskTitle}.`;
    case 'looking_down': return `Head down for ${s}s — phone? Put it face-down and get back to ${taskTitle}.`;
    case 'eyes_closed': return `Eyes closed for ${s}s. Feeling sleepy? Stand up, stretch, then continue.`;
    case 'tab_hidden': return `You left the study tab for ${s}s. Back to ${taskTitle}!`;
    case 'phone_detected': return `Phone spotted for ${s}s. Put it away, out of reach, and get back to ${taskTitle}.`;
    case 'gadget_detected': return `A gadget has been in view for ${s}s. Put it down and get back to ${taskTitle}.`;
    case 'talking': return `You've been talking for ${s}s. On a call or chatting? Wrap it up and get back to ${taskTitle}.`;
    case 'zoning_out': return `Your eyes haven't moved for ${s}s. Zoning out? Read the next line aloud to restart ${taskTitle}.`;
    case 'extra_person': return `Someone else has been in view for ${s}s. Ask for a few minutes of quiet, then get back to ${taskTitle}.`;
    default: return `You've been looking away for ${s}s. Eyes back on ${taskTitle}.`;
  }
}

/** Number of direction changes of at least `min` in a series (a zig-zag counter). */
export function countSwings(values, min) {
  let swings = 0, dir = 0, pivot = values[0];
  for (const v of values) {
    if (dir === 0) { if (Math.abs(v - pivot) >= min) { dir = Math.sign(v - pivot); pivot = v; } continue; }
    if ((v - pivot) * dir > 0) pivot = v;                              // still moving the same way
    else if (Math.abs(v - pivot) >= min) { swings += 1; dir = -dir; pivot = v; }
  }
  return swings;
}

const range = values => Math.max(...values) - Math.min(...values);

/** Furrowed or raised inner brows together with pressed lips or a frown: a strained, "stuck" face. */
export function isStrained(f) {
  return Boolean(f) && ((f.browDown ?? 0) > 0.35 || (f.browInnerUp ?? 0) > 0.4) && ((f.mouthPress ?? 0) > 0.3 || (f.frown ?? 0) > 0.25);
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
let counter = 0;
const nextId = () => `ep-${Date.now().toString(36)}-${(counter += 1)}`;

function merge(settings = {}) {
  return {
    ...DEFAULTS, ...settings,
    detect: { ...DEFAULTS.detect, ...(settings.detect || {}) },
    grace_seconds: { ...DEFAULTS.grace_seconds, ...(settings.grace_seconds || {}) },
  };
}

export function makeBaseline(samples) {
  const pick = key => median(samples.map(s => s[key] ?? 0));
  const boxes = samples.map(s => s.box).filter(Boolean);
  return { yaw: pick('yaw'), pitch: pick('pitch'), noseRatio: pick('noseRatio'), gazeDown: pick('gazeDown'),
    gazeSide: pick('gazeSide'), eyesClosed: pick('eyesClosed'),
    boxWidth: boxes.length ? median(boxes.map(b => b.width)) : null,                     // posture / screen distance
    boxCenterY: boxes.length ? median(boxes.map(b => b.y + b.height / 2)) : null };
}

export class DistractionEngine {
  constructor(settings = {}) {
    this.configure(settings);
    this.totals = { monitoredMs: 0, distractedMs: 0, episodes: 0, byKind: {} };
    this.yawns = [];
    this.lastFatigueAt = -Infinity;
    this.quietUntil = -Infinity;
    this.streakMs = 0;
    this.bestStreakMs = 0;
    this.recalibrate();
  }

  /** Pause face-based alerts until time t (used during a 20-20-20 eye break). Phones still alert. */
  quiet(until) { this.quietUntil = until; }

  configure(settings) {
    this.settings = merge(settings);
    this.scale = SENSITIVITY[this.settings.sensitivity] || SENSITIVITY.balanced;
  }

  graceMs(kind) { return (this.settings.grace_seconds[kind] ?? 8) * 1000 * this.scale.time; }

  enabled(kind) {
    if (kind === 'looking_down' && this.settings.paper_notes_mode) return false;
    return this.settings.detect[kind] !== false;
  }

  recalibrate() {
    this.baseline = null;
    this.samples = [];
    this.calibrationStart = null;
    this.reset();
  }

  /** Forget any half-finished episode (after a pause, hidden tab or camera restart). Keeps the baseline. */
  reset() {
    this.episode = null;
    this.lastFrameAt = null;
    this.yawnSince = null;
    this.yawnReported = false;
    this.jaw = [];
    this.stare = [];
    this.talking = false;
    this.staring = false;
  }

  /** Expression signals measured over short windows: talking and a blank stare. */
  signals(f, t) {
    if (f) this.jaw.push({ t, v: f.jawOpen ?? 0 });
    while (this.jaw.length && t - this.jaw[0].t > TIMING.talkWindowMs) this.jaw.shift();
    const jaw = this.jaw.map(item => item.v);
    this.talking = Boolean(f) && jaw.length >= TALK.minFrames && countSwings(jaw, TALK.swing) >= TALK.minSwings;

    if (f && (f.eyesClosed ?? 0) < 0.4) {                                // blinks distort gaze scores, so skip them
      this.stare.push({ t, h: f.gazeH ?? 0, v: (f.gazeDown ?? 0) - (f.gazeUp ?? 0), yaw: f.yaw, pitch: f.pitch });
    }
    while (this.stare.length && t - this.stare[0].t > TIMING.stareWindowMs) this.stare.shift();
    const w = this.stare;
    this.staring = Boolean(f) && w.length >= STARE.minFrames && t - w[0].t >= TIMING.stareWindowMs * 0.9
      && range(w.map(x => x.h)) < STARE.gaze && range(w.map(x => x.v)) < STARE.gaze
      && range(w.map(x => x.yaw)) < STARE.headDeg && range(w.map(x => x.pitch)) < STARE.headDeg;
  }

  classify(f, objects = []) {
    const object = OBJECT_KINDS.find(kind => objects.includes(kind) && this.enabled(kind));
    if (object) return { kind: object, dy: f && this.baseline ? f.yaw - this.baseline.yaw : 0, dp: 0 };
    if (!f) return { kind: 'no_face', dy: 0, dp: 0 };
    if (!this.baseline) return { kind: null, dy: 0, dp: 0 };
    const b = this.baseline, k = this.scale.angle;
    const dy = f.yaw - b.yaw;
    let dp = f.pitch - b.pitch;
    const dr = (f.noseRatio ?? 0) - (b.noseRatio ?? 0);
    if (Math.abs(dr) > 0.03) dp = Math.abs(dp) * Math.sign(dr);       // geometric check of "down" vs "up"
    let kind = null;
    if (dp > THRESHOLDS.pitchDown * k || (f.gazeDown - b.gazeDown > THRESHOLDS.gazeDownExtra && dp > 8 * k)) kind = 'looking_down';
    else if (Math.abs(dy) > THRESHOLDS.yaw * k || dp < -THRESHOLDS.pitchUp * k
      || f.gazeSide > Math.max(THRESHOLDS.gazeSide, b.gazeSide + THRESHOLDS.gazeSideExtra)) kind = 'looking_away';
    else if (f.eyesClosed > Math.max(THRESHOLDS.eyesClosed, b.eyesClosed + 0.25)) kind = 'eyes_closed';
    else if (this.talking) kind = 'talking';
    else if (this.staring) kind = 'zoning_out';
    return { kind, dy, dp };
  }

  expression(f) {
    if (!f) return 'Not visible';
    if (f.eyesClosed > THRESHOLDS.eyesClosed) return 'Eyes closed';
    if (f.jawOpen > 0.6) return 'Yawning';
    if (this.talking) return f.smile > 0.4 ? 'Laughing' : 'Talking';
    if (this.staring) return 'Blank stare';
    if (isStrained(f)) return 'Strained';
    if (f.smile > 0.5) return 'Smiling';
    if (f.browDown > 0.35 || f.squint > 0.5) return 'Concentrating';
    return 'Neutral';
  }

  /** f: face features or null. objects: kinds currently present according to ObjectTracker. */
  update(f, t, objects = []) {
    const events = [];
    const gap = this.lastFrameAt === null ? 0 : t - this.lastFrameAt;
    const step = gap > 0 && gap < TIMING.maxFrameGapMs ? gap : 0;
    if (gap < 0 || gap >= TIMING.maxFrameGapMs) this.reset();          // clock restart or long gap: fresh start
    this.totals.monitoredMs += step;
    this.lastFrameAt = t;

    if (!this.baseline && f) {
      if (this.calibrationStart === null) this.calibrationStart = t;
      this.samples.push(f);
      if (t - this.calibrationStart >= TIMING.calibrationMs && this.samples.length >= 5) {
        this.baseline = makeBaseline(this.samples);
        events.push({ type: 'calibrated', baseline: this.baseline, offCentre: Math.abs(this.baseline.yaw) > 35 });
      }
    }

    if (f) {                                                             // yawns (fatigue context, never an alarm)
      if (f.jawOpen > 0.6) {
        if (this.yawnSince === null) this.yawnSince = t;
        if (!this.yawnReported && t - this.yawnSince >= TIMING.yawnMs) {
          this.yawnReported = true;
          this.yawns = [...this.yawns.filter(at => t - at < 600000), t];
          events.push({ type: 'yawn', at: t });
          if (this.yawns.length >= 3 && t - this.lastFatigueAt > 600000) {
            this.lastFatigueAt = t;
            events.push({ type: 'fatigue', yawns: this.yawns.length });
          }
        }
      } else if (f.jawOpen < 0.35) {
        this.yawnSince = null;
        this.yawnReported = false;
      }
    }

    this.signals(f, t);
    const { kind: raw, dy, dp } = this.classify(f, objects);
    const quiet = t < this.quietUntil && raw && !OBJECT_KINDS.includes(raw);
    const kind = raw && this.enabled(raw) && !quiet ? raw : null;
    const repeatMs = (this.settings.repeat_seconds || 0) * 1000;

    if (kind) {
      if (!this.episode) {
        this.episode = { id: nextId(), since: t - (LOOKBACK[kind] || 0), lastSeen: t, first: kind, kindMs: {}, alerted: false, level: 0, nextRepeat: 0 };
      }
      const ep = this.episode;
      ep.kindMs[kind] = (ep.kindMs[kind] || 0) + (step || 1);
      ep.lastSeen = t;
      ep.current = kind;
      const dominant = this.dominant(ep);
      if (!ep.alerted && t - ep.since >= this.graceMs(dominant)) {
        ep.alerted = true;
        ep.level = 1;
        ep.nextRepeat = t + repeatMs;
        this.totals.episodes += 1;
        events.push({ type: 'warning', id: ep.id, kind: dominant, level: 1, seconds: (t - ep.since) / 1000, startedAt: ep.since });
      } else if (ep.alerted && repeatMs > 0 && t >= ep.nextRepeat) {
        ep.level += 1;
        ep.nextRepeat += repeatMs;
        events.push({ type: 'repeat', id: ep.id, kind: dominant, level: ep.level, seconds: (t - ep.since) / 1000, startedAt: ep.since });
      }
    } else if (this.episode) {
      const ep = this.episode;
      if (t - ep.lastSeen >= (ep.alerted ? TIMING.recoveryMs : TIMING.flickerMs)) {
        if (ep.alerted) events.push(this.close(ep));
        this.episode = null;
      }
    }

    // Focus streak: monitored time since the last alert.
    const warned = events.find(e => e.type === 'warning');
    if (warned) {                                                        // the streak ended when the drift began
      this.bestStreakMs = Math.max(this.bestStreakMs, this.streakMs - (t - warned.startedAt));
      this.streakMs = 0;
    } else if (this.baseline && !this.episode?.alerted) this.streakMs += step;

    const ep = this.episode;
    const state = !this.baseline ? 'calibrating' : ep?.alerted ? 'distracted' : ep ? 'drifting' : 'focused';
    return {
      state, kind, raw, events,
      live: {
        facePresent: Boolean(f), yaw: Math.round(dy), pitch: Math.round(dp), source: f?.source, objects: [...objects],
        eyes: f ? (f.eyesClosed > THRESHOLDS.eyesClosed ? 'closed' : 'open') : '—',
        expression: this.expression(f), box: f?.box || null,
        secondsAway: ep ? (t - ep.since) / 1000 : 0, episodeKind: ep ? this.dominant(ep) : null,
        calibration: this.baseline ? 1 : Math.min(1, this.calibrationStart === null ? 0 : (t - this.calibrationStart) / TIMING.calibrationMs),
      },
    };
  }

  dominant(ep) {
    let best = ep.first, most = -1;
    for (const [kind, ms] of Object.entries(ep.kindMs)) if (ms > most) { best = kind; most = ms; }
    return best;
  }

  close(ep) {
    const durationMs = Math.max(0, ep.lastSeen - ep.since);
    const kind = this.dominant(ep);
    this.totals.distractedMs += durationMs;
    this.totals.byKind[kind] = (this.totals.byKind[kind] || 0) + 1;
    return { type: 'recovered', id: ep.id, kind, seconds: durationMs / 1000, startedAt: ep.since, level: ep.level };
  }

  /** End monitoring: closes an open episode so it is still stored. */
  flush() {
    const ep = this.episode;
    this.episode = null;
    return ep?.alerted ? this.close(ep) : null;
  }

  stats() {
    const open = this.episode?.alerted ? Math.max(0, this.episode.lastSeen - this.episode.since) : 0;
    const monitored = Math.round(this.totals.monitoredMs / 1000);
    const distracted = Math.min(monitored, Math.round((this.totals.distractedMs + open) / 1000));
    return { monitoredSeconds: monitored, distractedSeconds: distracted, episodes: this.totals.episodes,
      byKind: { ...this.totals.byKind }, onScreenPct: monitored ? Math.round(100 * (1 - distracted / monitored)) : null,
      streakSeconds: Math.round(this.streakMs / 1000), bestStreakSeconds: Math.round(Math.max(this.bestStreakMs, this.streakMs) / 1000) };
  }
}
