import { useEffect, useRef, useState } from 'react';
import { makeProgressExport, parseProgressFile, type EventEnvelope } from '@lyceum/core';
import { api } from '../api';
import { useApp } from '../app-state';
import { formatBytes, removeDownload } from '../downloads';
import { isStandalone, isThisComputer, useInstall } from '../pwa';
import { Notice } from '../components/States';
import { setTheme, storedTheme, type Theme } from '../theme';
import { liveQuery } from 'dexie';
import type { DownloadRecord } from '../db';

interface PhoneInfo {
  tailscaleName: string | null;
  url: string | null;
  hosts: string[];
  detection: boolean;
  lastRejected: { host: string; origin: string | null; at: string; reason: string } | null;
}

interface Device {
  id: string;
  label: string;
  firstSeen: string;
  lastSync: string;
}

function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function PhoneSetup() {
  const [info, setInfo] = useState<PhoneInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async (again = false) => {
    setBusy(true);
    setError('');
    try {
      setInfo(again ? await api<PhoneInfo>('/api/phone/detect', {}) : await api<PhoneInfo>('/api/phone'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load(true);
  }, []);

  return (
    <section className="card settings-section" aria-labelledby="phone-title">
      <h2 className="settings-title" id="phone-title">
        Phone setup
      </h2>
      <p>The phone reaches this computer through Tailscale, which gives the computer a private HTTPS address. Offline use needs HTTPS, so the address on your home Wi-Fi won’t work.</p>
      <ol className="steps">
        <li>Install Tailscale on this computer and on the phone, and sign in to the same account on both.</li>
        <li>
          On this computer, run <code>tailscale serve --bg 8420</code> and approve HTTPS if asked. Use <code>serve</code>, never <code>funnel</code>: funnel puts Lyceum on the public internet.
        </li>
        <li>On the phone, open the address below in Chrome, then choose Install app (or Add to Home screen) from Chrome’s menu.</li>
      </ol>
      {error && <p className="field-error">{error}</p>}
      {info && (
        <div className="phone-address">
          {info.url ? (
            <p>
              Phone address: <strong className="code-inline">{info.url}</strong>
            </p>
          ) : (
            <p className="meta">{info.detection ? 'Tailscale wasn’t found on this computer yet.' : 'Looking for Tailscale is turned off.'}</p>
          )}
          <p>
            <button type="button" className="button button-secondary" onClick={() => void load(true)} disabled={busy}>
              {busy ? 'Looking…' : 'Look for Tailscale again'}
            </button>
          </p>
          {info.lastRejected && (
            <p className="meta">
              Last refused request: {info.lastRejected.reason}, address <code>{info.lastRejected.host || 'none'}</code>
              {info.lastRejected.origin && (
                <>
                  , from <code>{info.lastRejected.origin}</code>
                </>
              )}{' '}
              ({when(info.lastRejected.at)}).
            </p>
          )}
        </div>
      )}
      <p className="meta">The computer’s name is part of its address and appears in public certificate logs, so it shouldn’t be anything private. Rename the computer in Tailscale if needed.</p>
    </section>
  );
}

function ThisDevice() {
  const { client, courses } = useApp();
  const { canInstall, install } = useInstall();
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [storage, setStorage] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => client.db.downloads.toArray()).subscribe({ next: setDownloads });
    return () => sub.unsubscribe();
  }, [client]);
  useEffect(() => {
    void (async () => {
      try {
        const est = await navigator.storage?.estimate?.();
        const persisted = (await navigator.storage?.persisted?.()) ?? false;
        if (est) setStorage({ usage: est.usage ?? 0, quota: est.quota ?? 0, persisted });
      } catch {
        // Not available in this browser.
      }
    })();
  }, [downloads.length]);
  const title = (id: string) => courses?.find((c) => c.id === id)?.title ?? id;

  return (
    <section className="card settings-section" aria-labelledby="device-title">
      <h2 className="settings-title" id="device-title">
        This device
      </h2>
      {isStandalone() ? (
        <p>Lyceum is installed on this device.</p>
      ) : canInstall ? (
        <p>
          <button type="button" className="button" onClick={() => void install()}>
            Install Lyceum on this device
          </button>
        </p>
      ) : isThisComputer() ? (
        <p className="meta">This is the computer Lyceum runs on. Install the app on your phone from the phone address.</p>
      ) : (
        <p className="meta">To install, choose Install app or Add to Home screen from Chrome’s menu.</p>
      )}
      {storage && (
        <p className="meta">
          Using {formatBytes(storage.usage)} of storage.{' '}
          {storage.persisted ? 'The browser keeps this data.' : 'The browser may clear this data if space runs low; downloading a course asks it to keep it.'}
        </p>
      )}
      <h3 className="import-subtitle">Downloaded courses</h3>
      {downloads.length === 0 ? (
        <p className="meta">None yet. Download a course from its page to use it without the computer.</p>
      ) : (
        <ul className="settings-list">
          {downloads.map((d) => (
            <li key={d.courseId}>
              <span>
                {title(d.courseId)} <span className="meta">· {formatBytes(d.bytes)}</span>
              </span>
              <button type="button" className="link-button" onClick={() => void removeDownload(client.db, d.courseId)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Devices() {
  const { client, status } = useApp();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [me, setMe] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void client.deviceId().then(setMe);
    api<{ devices: Device[] }>('/api/devices')
      .then((r) => setDevices(r.devices))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [client, status.lastSynced]);
  return (
    <section className="card settings-section" aria-labelledby="devices-title">
      <h2 className="settings-title" id="devices-title">
        Devices
      </h2>
      {error ? (
        <p className="meta">{error}</p>
      ) : !devices ? (
        <p className="meta">Loading…</p>
      ) : devices.length === 0 ? (
        <p className="meta">No device has synced yet.</p>
      ) : (
        <ul className="settings-list">
          {devices.map((d) => (
            <li key={d.id}>
              <span>
                {d.label}
                {d.id === me && <span className="meta"> (this device)</span>}
              </span>
              <span className="meta">last synced {when(d.lastSync)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Progress() {
  const { client } = useApp();
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const exportFile = async () => {
    const events: EventEnvelope[] = (await client.db.events.toArray()).map(({ synced: _s, ...e }) => e);
    const now = new Date();
    const blob = new Blob([JSON.stringify(makeProgressExport(events, now.toISOString()), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lyceum-progress-${now.toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMessage({ kind: 'info', text: `Exported ${events.length} event${events.length === 1 ? '' : 's'}.` });
  };

  const importFile = async (file: File) => {
    const parsed = parseProgressFile(await file.text());
    if (!parsed.ok) {
      setMessage({ kind: 'error', text: parsed.message });
      return;
    }
    const added = await client.importEvents(parsed.events);
    setMessage({
      kind: 'info',
      text: added ? `Added ${added} event${added === 1 ? '' : 's'} from the file. They sync to your other devices.` : 'Everything in the file was already on this device. Nothing changed.',
    });
  };

  return (
    <section className="card settings-section" aria-labelledby="progress-title">
      <h2 className="settings-title" id="progress-title">
        Progress
      </h2>
      <p>Export saves all your progress on this device as a file. Importing a file adds what this device doesn’t have yet, so importing it twice changes nothing. Use this to move progress without Tailscale.</p>
      <p className="settings-actions">
        <button type="button" className="button button-secondary" onClick={() => void exportFile()}>
          Export progress
        </button>
        <button type="button" className="button button-secondary" onClick={() => fileRef.current?.click()}>
          Import progress
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="visually-hidden"
          aria-label="Progress file to import"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
      </p>
      {message && (
        <p className={message.kind === 'error' ? 'field-error' : 'meta'} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}

function Appearance() {
  const [theme, setChoice] = useState<Theme>(storedTheme);
  const choose = (t: Theme) => {
    setChoice(t);
    setTheme(t);
  };
  return (
    <section className="card settings-section" aria-labelledby="look-title">
      <h2 className="settings-title" id="look-title">
        Appearance
      </h2>
      <fieldset className="theme-choice">
        <legend className="field-label">Theme on this device</legend>
        {(
          [
            ['system', 'Same as the system'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="check-row">
            <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => choose(value)} />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

export function SettingsPage() {
  const { status } = useApp();
  useEffect(() => {
    document.title = 'Settings · Lyceum';
  }, []);
  return (
    <main id="main" className="page page-narrow">
      <h1 className="page-title">Settings</h1>
      {status.state === 'offline' && (
        <Notice kind="warn" title="Your computer isn’t reachable.">
          <p>Phone setup and the device list need the computer. Everything else here works on this device.</p>
        </Notice>
      )}
      <PhoneSetup />
      <ThisDevice />
      <Devices />
      <Progress />
      <Appearance />
    </main>
  );
}
