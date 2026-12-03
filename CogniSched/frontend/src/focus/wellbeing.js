// Wellbeing coach: gentle nudges read from the same face data the distraction engine uses.
// Unlike distraction cues these never sound the alarm and are never stored; they suggest, once, then wait.
//
//  drowsy     PERCLOS: share of the last minute with eyelids mostly closed. The standard drowsy-driver measure;
//             normal blinking is about 3–5 %, 15 %+ suggests real sleepiness.
//  blink      Blink rate. Screen work cuts blinking from about 15 to 5 a minute, which dries the eyes.
//  posture    Face much bigger than at calibration (leaning in to the screen) or much lower (slumped).
//  stuck      Furrowed/raised brows with pressed lips or a frown for most of a minute: frustration, not focus.
//  eye_break  20-20-20 rule: after 20 on-screen minutes, look 20 ft (6 m) away for 20 s. The camera checks you
//             actually looked away, and face alerts pause while you do.
// Pure JavaScript, no camera access, unit-tested.
import { isStrained } from './distractionEngine.js';

export const NUDGE_DEFAULTS = { drowsy: true, blink: true, posture: true, stuck: true, eye_break: true };
export const WELLBEING = {
  perclos: { windowMs: 60000, minCoverageMs: 40000, closed: 0.5, threshold: 0.15, cooldownMs: 10 * 60000 },
  blink: { windowMs: 120000, minCoverageMs: 90000, showAfterMs: 30000, closed: 0.5, open: 0.3, maxBlinkMs: 500,
    lowPerMin: 6, minFps: 6, cooldownMs: 15 * 60000 },
  posture: { closer: 1.3, lower: 0.12, sustainMs: 20000, toleranceMs: 1500, cooldownMs: 10 * 60000 },
  stuck: { windowMs: 60000, minCoverageMs: 40000, fraction: 0.5, cooldownMs: 15 * 60000 },
  eyeBreak: { everyMs: 20 * 60000, lookAwayMs: 20000, windowMs: 45000 },
  maxFrameGapMs: 2000,
};
const AWAY = new Set(['looking_away', 'no_face', 'looking_down']);

export const NUDGE_TITLES = {
  drowsy: 'Sleepy eyes', blink_low: 'Blink break', posture: 'Posture check', stuck: 'Stuck?',
  eye_break_start: '20-20-20 eye break', eye_break_done: 'Eye break done', eye_break_missed: 'Eye break skipped',
};

export function nudgeMessage(event) {
  switch (event.type) {
    case 'drowsy': return `Your eyelids were mostly closed for ${Math.round(event.perclos * 100)}% of the last minute. Splash some water, stand up and stretch, or take a 5-minute break.`;
    case 'blink_low': return `You're blinking about ${event.rate} times a minute. Screens cut blinking and dry the eyes. Blink slowly 10 times.`;
    case 'posture': return event.issue === 'close'
      ? "You're leaning in close to the screen. Sit back about an arm's length to ease eye strain."
      : "You've slid down in your chair. Sit up tall and roll your shoulders back.";
    case 'stuck': return "You've looked strained for a while. If you're stuck, write the exact question in the scratchpad, try one worked example or ask someone, then carry on.";
    case 'eye_break_start': return 'Look at something about 6 m (20 ft) away for 20 seconds. Face alerts are paused while you do.';
    case 'eye_break_done': return 'Nice. Your eyes have had a rest. Back to it.';
    case 'eye_break_missed': return 'No problem. The next eye break is in 20 minutes.';
    default: return '';
  }
}

export class WellbeingTracker {
  constructor(settings = {}) {
    this.configure(settings);
    this.last = {};                                                     // cooldowns survive camera restarts
    this.onScreenMs = 0;
    this.reset();
  }

  configure(settings = {}) { this.enabled = { ...NUDGE_DEFAULTS, ...(settings.nudges || {}) }; }

  /** Forget the rolling windows (camera restart, pause). Cooldowns and eye-break progress are kept. */
  reset() {
    this.samples = [];
    this.blinks = [];
    this.closedSince = null;
    this.lastFrameAt = null;
    this.postureSince = null;
    this.postureSeen = null;
    this.eyeBreak = null;
  }

  ready(kind, cooldownMs, t) { return t - (this.last[kind] ?? -Infinity) >= cooldownMs; }

  window(t, ms) {
    let face = 0, closed = 0, strain = 0, frames = 0;
    for (const s of this.samples) {
      if (t - s.t > ms || !s.face) continue;
      face += s.dt; frames += 1;
      if (s.closed) closed += s.dt;
      if (s.strain) strain += s.dt;
    }
    return { face, closed, strain, frames };
  }

  skipEyeBreak() {
    const had = Boolean(this.eyeBreak);
    this.eyeBreak = null;
    return had;
  }

  /**
   * f: face features or null. kind: the engine's raw label this frame (null = facing the work).
   * baseline: the engine's calibration (needed for posture and the eye-break clock).
   */
  update(f, t, { kind = null, baseline = null } = {}) {
    const W = WELLBEING, on = this.enabled, events = [];
    const gap = this.lastFrameAt === null ? 0 : t - this.lastFrameAt;
    const dt = gap > 0 && gap < W.maxFrameGapMs ? gap : 0;
    this.lastFrameAt = t;

    this.samples.push({ t, dt, face: Boolean(f), closed: Boolean(f) && f.eyesClosed > W.perclos.closed, strain: isStrained(f) });
    const horizon = Math.max(W.perclos.windowMs, W.blink.windowMs, W.stuck.windowMs);
    while (this.samples.length && t - this.samples[0].t > horizon) this.samples.shift();

    // Blinks: eyelids close then reopen within half a second.
    if (f) {
      if (f.eyesClosed > W.blink.closed) { if (this.closedSince === null) this.closedSince = t; }
      else if (f.eyesClosed < W.blink.open && this.closedSince !== null) {
        if (t - this.closedSince <= W.blink.maxBlinkMs) this.blinks.push(t);
        this.closedSince = null;
      }
    }
    while (this.blinks.length && t - this.blinks[0] > W.blink.windowMs) this.blinks.shift();

    // Drowsiness (PERCLOS).
    const pw = this.window(t, W.perclos.windowMs);
    const perclos = pw.face >= W.perclos.minCoverageMs ? pw.closed / pw.face : null;
    if (on.drowsy && perclos !== null && perclos >= W.perclos.threshold && this.ready('drowsy', W.perclos.cooldownMs, t)) {
      this.last.drowsy = t;
      events.push({ type: 'drowsy', perclos });
    }

    // Blink rate.
    const bw = this.window(t, W.blink.windowMs);
    const blinkRate = bw.face >= W.blink.showAfterMs ? Math.round(this.blinks.length / (bw.face / 60000)) : null;
    const fps = bw.face ? bw.frames / (bw.face / 1000) : 0;
    if (on.blink && bw.face >= W.blink.minCoverageMs && fps >= W.blink.minFps && blinkRate < W.blink.lowPerMin
      && this.ready('blink', W.blink.cooldownMs, t)) {
      this.last.blink = t;
      events.push({ type: 'blink_low', rate: blinkRate });
    }

    // Posture: only judged while facing the work normally.
    let issue = null;
    if (f?.box && baseline?.boxWidth && kind === null) {
      if (f.box.width / baseline.boxWidth >= W.posture.closer) issue = 'close';
      else if (f.box.y + f.box.height / 2 - baseline.boxCenterY >= W.posture.lower) issue = 'slouch';
    }
    if (issue) {
      if (this.postureSince === null) this.postureSince = t;
      this.postureSeen = t;
      if (on.posture && t - this.postureSince >= W.posture.sustainMs && this.ready('posture', W.posture.cooldownMs, t)) {
        this.last.posture = t;
        events.push({ type: 'posture', issue });
      }
    } else if (this.postureSince !== null && t - this.postureSeen > W.posture.toleranceMs) this.postureSince = null;

    // Stuck / frustrated.
    const sw = this.window(t, W.stuck.windowMs);
    if (on.stuck && sw.face >= W.stuck.minCoverageMs && sw.strain / sw.face >= W.stuck.fraction && this.ready('stuck', W.stuck.cooldownMs, t)) {
      this.last.stuck = t;
      events.push({ type: 'stuck' });
    }

    // 20-20-20 eye break, verified by the camera.
    if (this.eyeBreak) {
      if (!f || AWAY.has(kind)) this.eyeBreak.awayMs += dt;
      if (this.eyeBreak.awayMs >= W.eyeBreak.lookAwayMs) { this.eyeBreak = null; events.push({ type: 'eye_break_done' }); }
      else if (t - this.eyeBreak.since >= W.eyeBreak.windowMs) { this.eyeBreak = null; events.push({ type: 'eye_break_missed' }); }
    } else if (on.eye_break && baseline && f && kind === null) {
      this.onScreenMs += dt;
      if (this.onScreenMs >= W.eyeBreak.everyMs) {
        this.onScreenMs = 0;
        this.eyeBreak = { since: t, awayMs: 0 };
        events.push({ type: 'eye_break_start', windowMs: W.eyeBreak.windowMs });
      }
    }

    return {
      events,
      live: {
        blinkRate, perclos: perclos === null ? null : Math.round(perclos * 100),
        eyeBreak: this.eyeBreak ? { awayMs: this.eyeBreak.awayMs, needMs: W.eyeBreak.lookAwayMs,
          leftMs: Math.max(0, W.eyeBreak.windowMs - (t - this.eyeBreak.since)) } : null,
        nextEyeBreakMs: on.eye_break ? Math.max(0, W.eyeBreak.everyMs - this.onScreenMs) : null,
      },
    };
  }
}
