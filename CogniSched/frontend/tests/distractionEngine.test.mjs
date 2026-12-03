// Run with:  npm test   (Node's built-in test runner, no extra packages)
import assert from 'node:assert/strict';
import test from 'node:test';
import { DistractionEngine, ObjectTracker, TIMING, countSwings } from '../src/focus/distractionEngine.js';
import { WELLBEING, WellbeingTracker } from '../src/focus/wellbeing.js';
import { extractFeatures, poseFromMatrix } from '../src/focus/headPose.js';

const FRAME = 125; // 8 frames per second
const face = (extra = {}) => ({ yaw: 3, pitch: 8, roll: 0, noseRatio: 0.3, eyesClosed: 0.1, gazeDown: 0.2, gazeUp: 0, gazeSide: 0.1,
  gazeH: 0, jawOpen: 0.02, smile: 0, browDown: 0.1, browInnerUp: 0, mouthPress: 0, frown: 0, squint: 0.1, box: null, ...extra });

function run(engine, seconds, frame, start, objects = []) {
  const events = [];
  let t = start;
  for (let i = 0; i < Math.round((seconds * 1000) / FRAME); i += 1) {
    t += FRAME;
    events.push(...engine.update(typeof frame === 'function' ? frame(t) : frame, t, objects).events);
  }
  return { events, t };
}

// Synthetic frames are perfectly still, which a real camera never is, so the blank-stare cue is off unless a test asks.
function calibrated(settings = {}) {
  const engine = new DistractionEngine({ ...settings, detect: { zoning_out: false, ...(settings.detect || {}) } });
  const { events, t } = run(engine, 3, face(), 0);
  assert.equal(events.filter(e => e.type === 'calibrated').length, 1);
  return { engine, t };
}

test('calibration uses the median of the first seconds', () => {
  const { engine } = calibrated();
  assert.equal(engine.baseline.yaw, 3);
  assert.equal(engine.baseline.pitch, 8);
});

test('one continuous look-away gives exactly one warning, then repeats, then one recovery', () => {
  const { engine, t } = calibrated({ repeat_seconds: 5 });
  const away = run(engine, 17, face({ yaw: 45 }), t);
  const warnings = away.events.filter(e => e.type === 'warning');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, 'looking_away');
  assert.ok(warnings[0].seconds >= 4 && warnings[0].seconds < 4.5);
  assert.equal(away.events.filter(e => e.type === 'repeat').length, 2);          // at ~9 s and ~14 s
  const back = run(engine, 3, face(), away.t);
  const recovered = back.events.filter(e => e.type === 'recovered');
  assert.equal(recovered.length, 1);
  assert.ok(Math.abs(recovered[0].seconds - 17) < 0.3);
  assert.equal(engine.stats().episodes, 1);
});

test('short glances and blinks never alarm', () => {
  const { engine, t } = calibrated();
  const glance = t0 => (Math.floor((t0 - t) / 1000) % 4 === 0 ? face({ yaw: 40 }) : face());   // 1 s away every 4 s
  const blink = t0 => ((t0 / FRAME) % 20 === 0 ? face({ eyesClosed: 0.95 }) : face());
  assert.equal(run(engine, 30, glance, t).events.filter(e => e.type === 'warning').length, 0);
  assert.equal(run(engine, 20, blink, t + 30000).events.filter(e => e.type === 'warning').length, 0);
});

test('a brief detection flicker does not split one episode into two', () => {
  const { engine, t } = calibrated({ repeat_seconds: 0 });
  const flicker = t0 => (Math.floor((t0 - t) / FRAME) % 16 === 0 ? face() : face({ pitch: 40, noseRatio: 0.45 }));
  const { events } = run(engine, 20, flicker, t);
  assert.equal(events.filter(e => e.type === 'warning').length, 1);
  assert.equal(events.filter(e => e.type === 'warning')[0].kind, 'looking_down');
});

test('each kind uses its own warning delay', () => {
  const cases = [['no_face', null, 8], ['eyes_closed', face({ eyesClosed: 0.9 }), 3], ['looking_down', face({ pitch: 35, noseRatio: 0.42 }), 5]];
  for (const [kind, frame, grace] of cases) {
    const { engine, t } = calibrated();
    const { events } = run(engine, grace + 1, frame, t);
    const warning = events.find(e => e.type === 'warning');
    assert.equal(warning?.kind, kind);
    assert.ok(warning.seconds >= grace && warning.seconds < grace + 0.5, `${kind} at ${warning.seconds}`);
  }
});

test('pitch direction follows the nose geometry even if the matrix sign is flipped', () => {
  const { engine, t } = calibrated();
  const flippedSign = face({ pitch: -25, noseRatio: 0.42 });     // matrix says "up", geometry says "down"
  const { events } = run(engine, 9, flippedSign, t);
  assert.equal(events.find(e => e.type === 'warning')?.kind, 'looking_down');
});

test('paper-notes mode ignores looking down; disabled kinds never fire', () => {
  let { engine, t } = calibrated({ paper_notes_mode: true });
  assert.equal(run(engine, 15, face({ pitch: 40, noseRatio: 0.45 }), t).events.filter(e => e.type === 'warning').length, 0);
  ({ engine, t } = calibrated({ detect: { no_face: false } }));
  assert.equal(run(engine, 20, null, t).events.filter(e => e.type === 'warning').length, 0);
});

test('strict sensitivity warns sooner than relaxed', () => {
  const first = sensitivity => {
    const { engine, t } = calibrated({ sensitivity });
    return run(engine, 12, face({ yaw: 50 }), t).events.find(e => e.type === 'warning').seconds;
  };
  assert.ok(first('strict') < first('balanced'));
  assert.ok(first('balanced') < first('relaxed'));
});

test('yawns are reported once each and three in ten minutes suggest a break', () => {
  const { engine, t } = calibrated();
  let now = t;
  const all = [];
  for (let i = 0; i < 3; i += 1) {
    let r = run(engine, 2, face({ jawOpen: 0.8 }), now); all.push(...r.events); now = r.t;
    r = run(engine, 5, face(), now); all.push(...r.events); now = r.t;
  }
  assert.equal(all.filter(e => e.type === 'yawn').length, 3);
  assert.equal(all.filter(e => e.type === 'fatigue').length, 1);
  assert.equal(all.filter(e => e.type === 'warning').length, 0);
});

test('stats exclude camera gaps and flush stores an open episode', () => {
  const { engine, t } = calibrated();
  const { t: t2 } = run(engine, 10, face({ yaw: 50 }), t);
  engine.update(face({ yaw: 50 }), t2 + 60000);                  // 60 s gap (hidden tab): not monitored time
  const closed = engine.flush();
  assert.equal(closed, null);                                     // gap reset the episode
  const stats = engine.stats();
  assert.ok(stats.monitoredSeconds >= 12 && stats.monitoredSeconds <= 14, String(stats.monitoredSeconds));
  const r = run(engine, 8, face({ yaw: 50 }), t2 + 60000);
  assert.equal(r.events.filter(e => e.type === 'warning').length, 1);
  assert.equal(engine.flush().type, 'recovered');
  assert.ok(TIMING.recoveryMs > TIMING.flickerMs);
});

test('matrix decomposition recovers known head angles', () => {
  const rad = Math.PI / 180;
  for (const [yaw, pitch, roll] of [[0, 0, 0], [30, 0, 0], [0, 20, 0], [-25, -15, 10]]) {
    const [a, b, c] = [yaw * rad, pitch * rad, roll * rad];
    const Ry = [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
    const Rx = [[1, 0, 0], [0, Math.cos(b), -Math.sin(b)], [0, Math.sin(b), Math.cos(b)]];
    const Rz = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
    const mul = (A, B) => A.map((row, i) => B[0].map((_, j) => row.reduce((s, _v, k) => s + A[i][k] * B[k][j], 0)));
    const R = mul(mul(Ry, Rx), Rz);
    const data = new Array(16).fill(0);
    for (let row = 0; row < 3; row += 1) for (let col = 0; col < 3; col += 1) data[col * 4 + row] = R[row][col] * 1.7; // scaled
    data[15] = 1;
    const pose = poseFromMatrix(data);
    assert.ok(Math.abs(pose.yaw - yaw) < 0.01 && Math.abs(pose.pitch - pitch) < 0.01 && Math.abs(pose.roll - roll) < 0.01,
      JSON.stringify({ yaw, pitch, roll, pose }));
  }
});

test('extractFeatures reads blendshapes and returns null without a face', () => {
  assert.equal(extractFeatures({ faceLandmarks: [] }), null);
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  Object.assign(lm[1], { x: 0.5, y: 0.55 }); Object.assign(lm[234], { x: 0.4 }); Object.assign(lm[454], { x: 0.6 });
  Object.assign(lm[152], { y: 0.7 }); Object.assign(lm[33], { x: 0.45, y: 0.45 }); Object.assign(lm[263], { x: 0.55, y: 0.45 });
  const result = { faceLandmarks: [lm], faceBlendshapes: [{ categories: [{ categoryName: 'eyeBlinkLeft', score: 0.8 },
    { categoryName: 'eyeBlinkRight', score: 0.6 }, { categoryName: 'jawOpen', score: 0.3 }] }] };
  const f = extractFeatures(result);
  assert.equal(f.source, 'landmarks');
  assert.ok(Math.abs(f.eyesClosed - 0.7) < 1e-9);
  assert.equal(f.jawOpen, 0.3);
  assert.ok(Math.abs(f.yaw) < 1e-9);
  assert.ok(Math.abs(f.noseRatio - 0.4) < 1e-9);
});

const phone = (score = 0.6) => ({ label: 'cell phone', score, box: { x: 0.4, y: 0.6, width: 0.1, height: 0.15 } });
const person = (score = 0.9) => ({ label: 'person', score, box: { x: 0, y: 0, width: 0.5, height: 1 } });

test('a phone in view alarms after its short delay, even while the student faces the screen', () => {
  const { engine, t } = calibrated({ repeat_seconds: 0 });
  const seen = run(engine, 3, face(), t, ['phone_detected']);
  const warnings = seen.events.filter(e => e.type === 'warning');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, 'phone_detected');
  assert.ok(warnings[0].seconds >= 2 && warnings[0].seconds < 2.5);
  const back = run(engine, 2, face(), seen.t);
  assert.equal(back.events.filter(e => e.type === 'recovered' && e.kind === 'phone_detected').length, 1);
});

test('phone detection still works in paper-notes mode and can be switched off', () => {
  const notes = calibrated({ paper_notes_mode: true, repeat_seconds: 0 });
  assert.equal(run(notes.engine, 3, face({ pitch: 40, noseRatio: 0.45 }), notes.t, ['phone_detected'])
    .events.filter(e => e.type === 'warning')[0]?.kind, 'phone_detected');
  const off = calibrated({ detect: { phone_detected: false } });
  assert.equal(run(off.engine, 5, face(), off.t, ['phone_detected']).events.filter(e => e.type === 'warning').length, 0);
});

test('object tracker needs repeated hits, ignores weak ones and counts a second person', () => {
  const tracker = new ObjectTracker();
  assert.deepEqual(tracker.update([phone()], 0), []);                             // one hit is not enough
  assert.deepEqual(tracker.update([phone()], 500), ['phone_detected']);
  assert.deepEqual(tracker.update([], 1500), ['phone_detected']);                 // held through a missed frame
  assert.deepEqual(tracker.update([], 2200), []);                                 // gone after the hold time
  assert.deepEqual(tracker.update([phone(0.1)], 3000), []);
  assert.deepEqual(tracker.update([phone(0.1)], 3500), []);                       // below the score threshold
  assert.deepEqual(tracker.update([person()], 4000), []);                         // the student alone is fine
  tracker.update([person(), person(0.8)], 4500);
  assert.deepEqual(tracker.update([person(), person(0.8)], 5000), ['extra_person']);
});

// ── Face-expression cues ─────────────────────────────────────────────────────────────────────────────
const talkingFrame = t0 => face({ jawOpen: Math.floor(t0 / 250) % 2 ? 0.3 : 0.05 });      // jaw opens and closes 2x a second

test('swing counter: talking zig-zags, a yawn is one open-close', () => {
  assert.ok(countSwings([0.05, 0.3, 0.05, 0.3, 0.05, 0.3], 0.06) >= 3);
  assert.equal(countSwings([0.02, 0.3, 0.7, 0.7, 0.3, 0.02], 0.06), 1);
});

test('sustained talking alarms after its delay, counted from when it started', () => {
  const { engine, t } = calibrated({ repeat_seconds: 0 });
  const { events } = run(engine, 9, talkingFrame, t);
  const warning = events.find(e => e.type === 'warning');
  assert.equal(warning?.kind, 'talking');
  assert.ok(warning.seconds >= 8 && warning.seconds < 8.6, String(warning.seconds));
});

test('a blank stare is flagged; reading eye movements are not', () => {
  const still = calibrated({ detect: { zoning_out: true }, repeat_seconds: 0 });
  const warning = run(still.engine, 22, face(), still.t).events.find(e => e.type === 'warning');
  assert.equal(warning?.kind, 'zoning_out');
  assert.ok(warning.seconds >= 20 && warning.seconds < 20.5, String(warning.seconds));
  const reading = calibrated({ detect: { zoning_out: true } });
  const saccades = t0 => face({ gazeH: Math.floor(t0 / 700) % 2 ? 0.25 : -0.05 });   // eyes sweep along the lines
  assert.equal(run(reading.engine, 40, saccades, reading.t).events.filter(e => e.type === 'warning').length, 0);
});

test('quiet mode pauses face alerts but never phone alerts', () => {
  const { engine, t } = calibrated();
  engine.quiet(t + 60000);
  assert.equal(run(engine, 10, face({ yaw: 45 }), t).events.filter(e => e.type === 'warning').length, 0);
  assert.equal(run(engine, 4, face(), t + 10000, ['phone_detected']).events.find(e => e.type === 'warning')?.kind, 'phone_detected');
});

test('focus streak grows while focused, resets at an alert and keeps the best', () => {
  const { engine, t } = calibrated();
  const focused = run(engine, 10, face(), t);
  assert.ok(Math.abs(engine.stats().streakSeconds - 10) <= 1);
  run(engine, 6, face({ yaw: 45 }), focused.t);
  assert.equal(engine.stats().streakSeconds, 0);
  assert.ok(Math.abs(engine.stats().bestStreakSeconds - 10) <= 1);
});

// ── Wellbeing coach ─────────────────────────────────────────────────────────────────────────────────
const BASELINE = { boxWidth: 0.3, boxCenterY: 0.5 };
function feed(tracker, seconds, frame, start = 0, { step = FRAME, kind = null, baseline = BASELINE } = {}) {
  const events = [];
  let t = start, live = null;
  for (let i = 0; i < Math.round((seconds * 1000) / step); i += 1) {
    t += step;
    const f = typeof frame === 'function' ? frame(t) : frame;
    const out = tracker.update(f, t, { kind: typeof kind === 'function' ? kind(t) : kind, baseline });
    events.push(...out.events);
    live = out.live;
  }
  return { events, t, live };
}
const blinking = (everyMs = 4000) => t0 => face({ eyesClosed: t0 % everyMs < 150 ? 0.9 : 0.1 });  // ~15 blinks a minute

test('drooping eyelids (PERCLOS) give one sleepy-eyes nudge', () => {
  const tracker = new WellbeingTracker();
  const droopy = t0 => face({ eyesClosed: (t0 / FRAME) % 5 === 0 ? 0.9 : 0.1 });       // closed 20% of the time
  const { events } = feed(tracker, 120, droopy);
  assert.equal(events.filter(e => e.type === 'drowsy').length, 1);                     // cooldown stops repeats
  assert.equal(feed(new WellbeingTracker(), 120, blinking()).events.filter(e => e.type === 'drowsy').length, 0);
});

test('blink rate is measured and a very low rate is nudged', () => {
  const normal = feed(new WellbeingTracker(), 100, blinking());
  assert.ok(Math.abs(normal.live.blinkRate - 15) <= 2, String(normal.live.blinkRate));
  assert.equal(normal.events.filter(e => e.type === 'blink_low').length, 0);
  const staring = feed(new WellbeingTracker(), 100, face());
  assert.equal(staring.events.filter(e => e.type === 'blink_low').length, 1);
});

test('leaning in or slumping for 20 s gives one posture nudge; looking down does not', () => {
  const close = feed(new WellbeingTracker(), 25, face({ box: { x: 0.3, y: 0.3, width: 0.42, height: 0.42 } }));
  assert.deepEqual(close.events.filter(e => e.type === 'posture').map(e => e.issue), ['close']);
  const slumped = feed(new WellbeingTracker(), 25, face({ box: { x: 0.35, y: 0.5, width: 0.3, height: 0.3 } }));
  assert.deepEqual(slumped.events.filter(e => e.type === 'posture').map(e => e.issue), ['slouch']);
  const notes = feed(new WellbeingTracker(), 25, face({ box: { x: 0.35, y: 0.5, width: 0.3, height: 0.3 } }), 0, { kind: 'looking_down' });
  assert.equal(notes.events.filter(e => e.type === 'posture').length, 0);
});

test('a strained face for most of a minute suggests help; concentration alone does not', () => {
  const strained = feed(new WellbeingTracker(), 70, face({ browDown: 0.5, mouthPress: 0.45 }));
  assert.equal(strained.events.filter(e => e.type === 'stuck').length, 1);
  const focused = feed(new WellbeingTracker(), 70, face({ browDown: 0.5 }));
  assert.equal(focused.events.filter(e => e.type === 'stuck').length, 0);
});

test('20-20-20: after 20 on-screen minutes, looking away for 20 s completes the eye break', () => {
  const tracker = new WellbeingTracker({ nudges: { blink: false } });
  const opts = { step: 500 };
  const first = feed(tracker, WELLBEING.eyeBreak.everyMs / 1000 + 1, face(), 0, opts);
  assert.equal(first.events.filter(e => e.type === 'eye_break_start').length, 1);
  assert.ok(first.live.eyeBreak);
  const away = feed(tracker, 21, face({ yaw: 60 }), first.t, { ...opts, kind: 'looking_away' });
  assert.equal(away.events.filter(e => e.type === 'eye_break_done').length, 1);
  const next = feed(tracker, WELLBEING.eyeBreak.everyMs / 1000 + 1, face(), away.t, opts);
  assert.equal(next.events.filter(e => e.type === 'eye_break_start').length, 1);
  const ignored = feed(tracker, 46, face(), next.t, opts);                              // kept staring at the screen
  assert.equal(ignored.events.filter(e => e.type === 'eye_break_missed').length, 1);
});

test('nudges can be switched off one by one', () => {
  const tracker = new WellbeingTracker({ nudges: { blink: false, drowsy: false } });
  const { events } = feed(tracker, 120, face({ eyesClosed: 0.1 }));
  assert.equal(events.filter(e => e.type === 'blink_low' || e.type === 'drowsy').length, 0);
});
