// Alert output: generated sounds (no audio files), spoken prompt, vibration and system notification.
// Browsers only allow sound after a user gesture, so unlockAudio() runs when "Turn on camera" is clicked.
let context;

export function unlockAudio() {
  const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContext) return null;
  if (!context) context = new AudioContext();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}

function tone(ctx, { at, duration, frequency, endFrequency, type = 'sine', volume }) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  if (endFrequency) oscillator.frequency.linearRampToValueAtTime(endFrequency, at + duration);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(at);
  oscillator.stop(at + duration + 0.05);
}

const PATTERNS = {
  chime: (ctx, t, v) => {
    tone(ctx, { at: t, duration: 0.35, frequency: 880, volume: v });
    tone(ctx, { at: t + 0.22, duration: 0.5, frequency: 1318.5, volume: v });
  },
  beep: (ctx, t, v) => {
    for (let i = 0; i < 3; i += 1) tone(ctx, { at: t + i * 0.2, duration: 0.12, frequency: 1046, type: 'square', volume: v * 0.5 });
  },
  alarm: (ctx, t, v) => {
    for (let i = 0; i < 3; i += 1) tone(ctx, { at: t + i * 0.45, duration: 0.4, frequency: 620, endFrequency: 1240, type: 'sawtooth', volume: v * 0.45 });
  },
};

/** Play the chosen alert. Each repeat (level) gets a little louder; level 3+ escalates to the alarm siren. */
export function playAlert({ style = 'chime', volume = 0.7, level = 1, escalate = true } = {}) {
  const ctx = unlockAudio();
  if (!ctx) return false;
  const loudness = Math.min(1, volume * (1 + 0.2 * (level - 1)));
  const t = ctx.currentTime + 0.02;
  PATTERNS[style] ? PATTERNS[style](ctx, t, loudness) : PATTERNS.chime(ctx, t, loudness);
  if (escalate && level >= 3 && style !== 'alarm') PATTERNS.alarm(ctx, t + 0.9, loudness);
  return true;
}

export function playBreakChime(volume = 0.5) {
  const ctx = unlockAudio();
  if (!ctx) return;
  const t = ctx.currentTime + 0.02;
  [523.25, 659.25, 783.99].forEach((frequency, i) => tone(ctx, { at: t + i * 0.18, duration: 0.6, frequency, volume: volume * 0.6 }));
}

export function speak(text) {
  if (!globalThis.speechSynthesis) return;
  globalThis.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.02;
  globalThis.speechSynthesis.speak(utterance);
}

export function vibrate(level = 1) {
  if (globalThis.navigator?.vibrate) globalThis.navigator.vibrate(level >= 3 ? [400, 150, 400, 150, 400] : [250, 120, 250]);
}

export async function requestNotifications() {
  if (!('Notification' in globalThis)) return 'unsupported';
  if (Notification.permission === 'default') return Notification.requestPermission();
  return Notification.permission;
}

export async function notify(title, body) {
  if (!('Notification' in globalThis) || Notification.permission !== 'granted') return;
  const options = { body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'cognisched-focus', renotify: true };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) return registration.showNotification(title, options);
  } catch { /* fall through */ }
  try { new Notification(title, options); } catch { /* some mobile browsers only allow service-worker notifications */ }
}
