// Time helpers. The server stores UTC; everything is shown in the student's profile timezone.

function parts(date, timeZone) {
  const values = {};
  for (const part of new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date)) values[part.type] = part.value;
  return values;
}

function offsetMs(date, timeZone) {
  const p = parts(date, timeZone);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-01T09:30" typed in a datetime-local input, interpreted in `timeZone` -> ISO UTC string. */
export function zonedInputToIso(value, timeZone) {
  if (!value) return null;
  const [day, time = '00:00'] = value.split('T');
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  let result = guess - offsetMs(new Date(guess), timeZone);
  result = guess - offsetMs(new Date(result), timeZone);
  return new Date(result).toISOString();
}

/** ISO instant -> "YYYY-MM-DDTHH:MM" for a datetime-local input in `timeZone`. */
export function isoToZonedInput(iso, timeZone) {
  if (!iso) return '';
  const p = parts(new Date(iso), timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function zonedDay(iso, timeZone) {
  const p = parts(iso ? new Date(iso) : new Date(), timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function zonedMinutes(iso, timeZone) {
  const p = parts(new Date(iso), timeZone);
  return (+p.hour % 24) * 60 + +p.minute;
}

export function fmtTime(iso, timeZone) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(undefined, { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function fmtDay(iso, timeZone, options = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(undefined, { timeZone, ...options }).format(new Date(iso));
}

export function fmtDateTime(iso, timeZone) {
  if (!iso) return 'Not scheduled';
  return `${fmtDay(iso, timeZone)}, ${fmtTime(iso, timeZone)}`;
}

export function fmtDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function fmtMinutes(minutes) {
  const m = Math.round(minutes || 0);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export function relative(iso) {
  const diff = (new Date(iso).getTime() - Date.now()) / 60000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(diff) < 60) return rtf.format(Math.round(diff), 'minute');
  if (Math.abs(diff) < 48 * 60) return rtf.format(Math.round(diff / 60), 'hour');
  return rtf.format(Math.round(diff / 1440), 'day');
}

export function greeting(timeZone) {
  const hour = Math.floor(zonedMinutes(new Date().toISOString(), timeZone) / 60);
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

export function uid() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
