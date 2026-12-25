// The installed app: service worker registration, the "update ready" signal and
// Chrome's install prompt. Updates wait until the learner reloads (never mid-test).
import { useEffect, useState } from 'react';
import { isNative } from './native';

type Listener = () => void;
const listeners = new Set<Listener>();
const notify = () => listeners.forEach((fn) => fn());

let updateReady = false;
let applyUpdate: ((reload?: boolean) => Promise<void>) | null = null;

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let installEvent: InstallPromptEvent | null = null;

export async function startPwa(): Promise<void> {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    notify();
  });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const { registerSW } = await import('virtual:pwa-register');
  applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = true;
      notify();
    },
    onRegisterError(e: unknown) {
      console.error('The offline app could not be set up:', e);
    },
  });
}

function useVersion(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const fn = () => setN((x) => x + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  return n;
}

export function useUpdateReady(): { ready: boolean; reload: () => void } {
  useVersion();
  return { ready: updateReady, reload: () => void applyUpdate?.(true) };
}

/** True when running as the installed app rather than a browser tab. */
export function isStandalone(): boolean {
  return isNative() || window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** This browser is the computer itself (the server), where installing makes no sense. */
export function isThisComputer(): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

export function useInstall(): { canInstall: boolean; install: () => Promise<boolean> } {
  useVersion();
  return {
    canInstall: !!installEvent && !isStandalone(),
    install: async () => {
      const e = installEvent;
      if (!e) return false;
      await e.prompt();
      const { outcome } = await e.userChoice;
      if (outcome === 'accepted') installEvent = null;
      notify();
      return outcome === 'accepted';
    },
  };
}
