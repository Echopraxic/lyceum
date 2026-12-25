import { useEffect, useState } from 'react';
import { useApp } from '../app-state';
import { isNative, nativeInfo } from '../native';
import { Link } from '../router';
import type { SyncStatus } from '../sync';

function ago(iso: string, now: number): string {
  const mins = Math.floor((now - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function syncText(s: SyncStatus, now: number): { state: string; text: string } {
  if (s.state === 'offline') return { state: 'offline', text: s.pending ? `Computer not reachable · ${s.pending} change${s.pending === 1 ? '' : 's'} waiting` : 'Computer not reachable' };
  if (s.state === 'error') return { state: 'error', text: 'Sync problem' };
  if (s.pending) return { state: 'pending', text: `${s.pending} change${s.pending === 1 ? '' : 's'} waiting` };
  if (s.lastSynced) return { state: 'ok', text: `Synced ${ago(s.lastSynced, now)}` };
  return { state: 'pending', text: 'Connecting…' };
}

export function Header({ current }: { current: 'courses' | 'add' | 'settings' | 'other' }) {
  const { status } = useApp();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);
  const s = isNative() && !nativeInfo().paired ? { state: 'offline', text: 'Not paired yet' } : syncText(status, now);
  return (
    <header className="site-header">
      <Link href="/" className="brand" aria-label="Lyceum, your courses">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--accent)" />
          <path d="M10 8h3.2v13.4H22V24H10z" fill="var(--page)" />
        </svg>
        Lyceum
      </Link>
      <nav className="site-nav" aria-label="Main">
        <Link href="/" aria-current={current === 'courses' ? 'page' : undefined}>
          Courses
        </Link>
        <Link href="/add" aria-current={current === 'add' ? 'page' : undefined}>
          Add course
        </Link>
        <Link href="/settings" aria-current={current === 'settings' ? 'page' : undefined}>
          Settings
        </Link>
      </nav>
      <div className="sync-status" data-state={s.state} title={status.error ?? undefined} role="status" aria-live="polite">
        <span className="sync-dot" aria-hidden="true" />
        <span className="sync-label">{s.text}</span>
      </div>
    </header>
  );
}
