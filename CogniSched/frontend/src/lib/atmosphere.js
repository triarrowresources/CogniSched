// The study atmosphere (Library / After hours / Blueprint) and immersive focus mode.
// Presentation only: kept in this browser, never sent to the server.
import { useSyncExternalStore } from 'react';

export const ATMOSPHERES = [
  { id: 'library', name: 'Library', note: 'Evening light, a little perspective.' },
  { id: 'night', name: 'After hours', note: 'A darker room for deep work.' },
  { id: 'blueprint', name: 'Blueprint', note: 'A clean grid, no photograph.' },
];

const KEY = 'cognisched.atmosphere';
const listeners = new Set();
const emit = () => listeners.forEach(listener => listener());
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

function read() {
  try { const value = localStorage.getItem(KEY); return ATMOSPHERES.some(a => a.id === value) ? value : 'library'; }
  catch { return 'library'; }                                  // storage blocked: use the default
}
let atmosphere = read();
let immersive = false;

export function setAtmosphere(id) {
  atmosphere = id;
  try { localStorage.setItem(KEY, id); } catch { /* this visit only */ }
  emit();
}

export function setImmersive(on) {
  immersive = on;
  document.documentElement.dataset.immersive = on ? 'true' : 'false';
  emit();
}

export const useAtmosphere = () => useSyncExternalStore(subscribe, () => atmosphere);
export const useImmersive = () => useSyncExternalStore(subscribe, () => immersive);
