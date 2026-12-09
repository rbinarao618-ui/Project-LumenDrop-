import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Clear any legacy TV-receiver or cast flags from storage so the visualizer always boots cleanly
if (typeof window !== 'undefined') {
  const legacyKeys = [
    'lumendrop.tvRole',
    'lumendrop.role',
    'lumendrop.watchMode',
    'lumendrop.castAppId',
    'tv_mode',
  ];
  for (const key of legacyKeys) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage restrictions
    }
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Ignore storage restrictions
    }
  }

  if (window.location.protocol !== 'file:') {
    try {
      registerSW({ immediate: true });
    } catch {
      // Ignore SW registration failure on unsupported origins
    }
  }
}

createRoot(document.getElementById('root')!).render(<App />);
