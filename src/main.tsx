import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/jetbrains-mono/800.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import './index.css';
import App from './App';
import { migrateLegacyLocalStorage } from './db/localKeys';
import { notifySwUpdate, watchServiceWorkerRegistration } from './swUpdate';

migrateLegacyLocalStorage();
void navigator.storage?.persist?.().catch(() => undefined);

let stopSwWatch: (() => void) | null = null;

if (!Capacitor.isNativePlatform()) {
  const updateSW = registerSW({
    onNeedRefresh() {
      notifySwUpdate(() => {
        void updateSW(true);
      });
    },
    onRegisteredSW(_swUrl, registration) {
      stopSwWatch?.();
      stopSwWatch = watchServiceWorkerRegistration(registration, () => {
        notifySwUpdate(() => {
          void updateSW(true);
        });
      });
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
