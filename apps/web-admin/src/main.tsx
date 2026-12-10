import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import type { Invitation } from './auth.js';
import './style.css';

const root = document.getElementById('root');
if (root === null) throw new Error('Missing root');

let invite: Invitation | null = null;
if (window.location.pathname === '/invite') {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  invite = { token: token !== null && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null };
  window.history.replaceState(null, '', '/invite');
}

createRoot(root).render(<App invitation={invite} />);

// Keeps the console's pages on the phone, for capturing applicants with no signal (task 1.76).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { type: 'module' });
}
