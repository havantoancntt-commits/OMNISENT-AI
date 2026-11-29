import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { I18nProvider } from './i18n/I18nContext.tsx';
import {
  PWAProvider,
  initPWABootstrapListeners,
  resetPwaCachesAndReload,
} from './pwa/PWAContext.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const key = 'omnisent_preload_reload_ts';
      const last = Number(window.sessionStorage.getItem(key) || 0);
      if (!Number.isFinite(last) || Date.now() - last > 15_000) {
        window.sessionStorage.setItem(key, String(Date.now()));
        void resetPwaCachesAndReload();
      }
    } catch {
      void resetPwaCachesAndReload();
    }
  });
}

initPWABootstrapListeners();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <I18nProvider>
      <PWAProvider>
        <App />
      </PWAProvider>
    </I18nProvider>
  </AppErrorBoundary>,
);
