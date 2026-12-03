// Browser -> /api (Vite proxy in development, same Flask origin in production) -> Flask -> SQLite.
// No secrets live here. A CSRF token from /api/bootstrap is sent with every change.
import { ndjsonSplitter } from './lib/ndjson.js';

const BASE = import.meta.env.VITE_API_BASE || '';
let csrfToken = '';
let onAuthLost = () => {};

export function setAuthLostHandler(handler) { onAuthLost = handler; }
export function setCsrfToken(token) { if (token) csrfToken = token; }

export async function bootstrap() {
  const response = await fetch(`${BASE}/api/bootstrap`, { credentials: 'include' });
  if (!response.ok) throw new Error('The CogniSched server is not responding. Start the Flask backend, then refresh.');
  const result = await response.json();
  csrfToken = result.csrfToken;
  return result;
}

export async function api(path, { method = 'GET', body, retry = true } = {}) {
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('You appear to be offline, or the server is not running.');
  }
  if (response.status === 204) return null;
  let result = {};
  try { result = await response.json(); } catch { /* non-JSON error page */ }
  if (response.status === 403 && result.code === 'csrf' && retry) {
    await bootstrap();
    return api(path, { method, body, retry: false });
  }
  if (response.status === 401 && result.code === 'auth_required') onAuthLost();
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.data = result;
    throw error;
  }
  if (result.csrfToken) csrfToken = result.csrfToken;
  return result;
}

/**
 * POST and read a streamed answer (newline-delimited JSON), calling onEvent for each event as it arrives.
 * Errors before the stream starts (validation, limits, AI switched off) throw like api() does.
 */
export async function apiStream(path, body, { signal, onEvent, retry = true } = {}) {
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(body),
      signal,
    });
  } catch (failure) {
    if (failure?.name === 'AbortError') throw failure;
    throw new Error('You appear to be offline, or the server is not running.');
  }
  if (!response.ok || !(response.headers.get('content-type') || '').includes('ndjson')) {
    let result = {};
    try { result = await response.json(); } catch { /* non-JSON error page */ }
    if (response.status === 403 && result.code === 'csrf' && retry) {
      await bootstrap();
      return apiStream(path, body, { signal, onEvent, retry: false });
    }
    if (response.status === 401 && result.code === 'auth_required') onAuthLost();
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.data = result;
    throw error;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const splitter = ndjsonSplitter();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const event of splitter.push(decoder.decode(value, { stream: true }))) onEvent?.(event);
  }
  for (const event of splitter.flush()) onEvent?.(event);
  return null;
}

export const exportUrl = kind => `${BASE}/api/export/${kind}.csv`;
