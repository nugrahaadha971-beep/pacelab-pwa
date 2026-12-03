type Listener = (trigger: (() => void) | null) => void;

let pendingTrigger: (() => void) | null = null;
const listeners = new Set<Listener>();

export function notifySwUpdate(trigger: () => void): void {
  pendingTrigger = trigger;
  for (const fn of listeners) fn(pendingTrigger);
}

export function clearSwUpdate(): void {
  pendingTrigger = null;
  for (const fn of listeners) fn(null);
}

export function subscribeSwUpdate(fn: Listener): () => void {
  listeners.add(fn);
  if (pendingTrigger) fn(pendingTrigger);
  return () => {
    listeners.delete(fn);
  };
}

export interface WatchSwOptions {
  checkIntervalMs?: number;
}

/**
 * Pantau event `updatefound` dan status `waiting` Service Worker serta periksa pembaruan
 * berkala saat tab kembali aktif atau koneksi kembali online.
 */
export function watchServiceWorkerRegistration(
  registration: ServiceWorkerRegistration | undefined,
  onUpdateReady: () => void,
  opts: WatchSwOptions = {},
): () => void {
  if (!registration) return () => undefined;

  let notified = false;
  const triggerOnce = () => {
    if (notified) return;
    notified = true;
    onUpdateReady();
  };

  if (registration.waiting && typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    triggerOnce();
  }

  const handleUpdateFound = () => {
    const installing = registration.installing;
    if (!installing) return;
    const onStateChange = () => {
      if (
        installing.state === 'installed' &&
        typeof navigator !== 'undefined' &&
        navigator.serviceWorker?.controller
      ) {
        installing.removeEventListener('statechange', onStateChange);
        triggerOnce();
      }
    };
    installing.addEventListener('statechange', onStateChange);
  };

  registration.addEventListener('updatefound', handleUpdateFound);

  const checkUpdate = () => {
    void registration.update().catch(() => undefined);
  };

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      checkUpdate();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', checkUpdate);
  }

  const intervalMs = opts.checkIntervalMs ?? 30 * 60_000;
  const timer =
    intervalMs > 0 && typeof setInterval !== 'undefined' ? setInterval(checkUpdate, intervalMs) : null;

  return () => {
    registration.removeEventListener('updatefound', handleUpdateFound);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', checkUpdate);
    }
    if (timer != null && typeof clearInterval !== 'undefined') {
      clearInterval(timer);
    }
  };
}
