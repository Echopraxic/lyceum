import { useEffect, useRef, useState } from 'react';
import { makeProgressExport, parseProgressFile, type EventEnvelope } from '@lyceum/core';
import { api } from '../api';
import { useApp } from '../app-state';
import { formatBytes, removeDownload } from '../downloads';
import { isStandalone, isThisComputer, useInstall } from '../pwa';
import { ComputerLink, PhoneSetup } from '../components/PhoneSetup';
import { Notice } from '../components/States';
import { isNative, nativeInfo, saveFile } from '../native';
import { setTheme, storedTheme, type Theme } from '../theme';
import { liveQuery } from 'dexie';
import type { DownloadRecord } from '../db';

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
        <p className="meta">This is the computer Lyceum runs on. Your phone uses the Lyceum Android app; see Phone setup above.</p>
      ) : (
        <p className="meta">To install, choose Install app or Add to Home screen from Chrome’s menu.</p>
      )}
      {storage && (
        <p className="meta">
          Using {formatBytes(storage.usage)} of storage.{' '}
          {isNative() ? 'It stays until you uninstall the app or clear its data.' : storage.persisted ? 'The browser keeps this data.' : 'The browser may clear this data if space runs low; downloading a course asks it to keep it.'}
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
    const text = JSON.stringify(makeProgressExport(events, now.toISOString()), null, 1);
    const fileName = `lyceum-progress-${now.toISOString().slice(0, 10)}.json`;
    if (isNative()) {
      const saved = await saveFile(fileName, text);
      setMessage(saved ? { kind: 'info', text: `Exported ${events.length} event${events.length === 1 ? '' : 's'}.` } : { kind: 'error', text: 'The file was not saved.' });
      return;
    }
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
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
      <p>Export saves all your progress on this device as a file. Importing a file adds what this device doesn’t have yet, so importing it twice changes nothing. Use this as a backup, or to move progress when the phone can’t reach the computer.</p>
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
      {status.state === 'offline' && !(isNative() && !nativeInfo().paired) && (
        <Notice kind="warn" title="Your computer isn’t reachable.">
          <p>The device list needs the computer. Everything else here works on this device.</p>
        </Notice>
      )}
      {isNative() ? <ComputerLink /> : isThisComputer() && <PhoneSetup />}
      <ThisDevice />
      <Devices />
      <Progress />
      <Appearance />
    </main>
  );
}
