import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);

// Installable app (PWA): the service worker caches the app shell. Only in production builds,
// so the development server never serves stale files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// Remember Chrome/Edge/Android's install prompt so Settings can offer an "Install app" button.
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  window.__cognischedInstall = event;
  window.dispatchEvent(new Event('cognisched-installable'));
});
