import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useApp } from '../app-state';
import { nativeInfo, openedLink, pairWithComputer, unpairComputer } from '../native';

interface WifiStatus {
  enabled: boolean;
  running: boolean;
  error: string | null;
  port: number;
  addresses: string[];
  phones: Array<{ id: string; name: string; pairedAt: string }>;
}

interface Pairing {
  link: string;
  typed: string;
  expiresAt: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

function QrCode({ text }: { text: string }) {
  const [svg, setSvg] = useState<{ size: number; path: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void import('qrcode-generator').then(({ default: qrcode }) => {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const n = qr.getModuleCount();
      let path = '';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
      if (alive) setSvg({ size: n, path });
    });
    return () => {
      alive = false;
    };
  }, [text]);
  if (!svg) return null;
  return (
    <svg className="pairing-qr" viewBox={`0 0 ${svg.size} ${svg.size}`} shapeRendering="crispEdges" role="img" aria-label="Pairing code to scan with the Lyceum app">
      <path d={svg.path} fill="#000" />
    </svg>
  );
}

/** On the computer: turn on Wi-Fi access, show a pairing code, list paired phones. */
export function PhoneSetup() {
  const [wifi, setWifi] = useState<WifiStatus | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void act(async () => setWifi(await api<WifiStatus>('/api/wifi')));
  }, []);

  // While a code is showing, watch for the phone that uses it.
  const known = useMemo(() => new Set(wifi?.phones.map((p) => p.id)), [wifi]);
  useEffect(() => {
    if (!pairing) return;
    const timer = window.setInterval(() => {
      if (Date.now() > Date.parse(pairing.expiresAt)) {
        setPairing(null);
        setMessage('The pairing code expired. Make a new one to pair a phone.');
        return;
      }
      api<WifiStatus>('/api/wifi')
        .then((s) => {
          const added = s.phones.find((p) => !known.has(p.id));
          if (!added) return;
          setPairing(null);
          setWifi(s);
          setMessage(`Paired with ${added.name}.`);
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [pairing, known]);

  const turn = (enabled: boolean) =>
    act(async () => {
      setPairing(null);
      setWifi(await api<WifiStatus>('/api/wifi', { enabled }));
    });
  const pair = () => act(async () => setPairing(await api<Pairing>('/api/wifi/pair', {})));
  const remove = (id: string) => act(async () => setWifi(await api<WifiStatus>(`/api/wifi/phones/${encodeURIComponent(id)}/remove`, {})));

  return (
    <section className="card settings-section" aria-labelledby="phone-title">
      <h2 className="settings-title" id="phone-title">
        Phone setup
      </h2>
      <p>The Lyceum app for Android syncs with this computer over your home Wi-Fi. Install the app on the phone, then pair it once.</p>
      {wifi && (
        <>
          <label className="check-row">
            <input type="checkbox" checked={wifi.enabled} disabled={busy} onChange={(e) => void turn(e.target.checked)} />
            <span>Let paired phones reach Lyceum over Wi-Fi</span>
          </label>
          <p className="meta">
            {wifi.running
              ? `On, at ${wifi.addresses.join(' or ') || 'no network address yet'}, port ${wifi.port}. The connection is encrypted and only paired phones are answered. Windows may ask whether to allow Node.js through the firewall.`
              : 'Off. Nothing else on your network can reach Lyceum.'}
          </p>
          {wifi.error && <p className="field-error">{wifi.error}</p>}
          {wifi.running && !pairing && (
            <p>
              <button type="button" className="button button-secondary" onClick={() => void pair()} disabled={busy}>
                Pair a phone
              </button>
            </p>
          )}
          {pairing && (
            <div className="pairing">
              <p>In the Lyceum app on the phone, open Settings and choose Scan the code. It works once, for ten minutes.</p>
              <QrCode text={pairing.link} />
              <p>Or type this code in the app:</p>
              <p className="pairing-code">{pairing.typed}</p>
              <p>
                <button type="button" className="button button-quiet" onClick={() => setPairing(null)}>
                  Close
                </button>
              </p>
            </div>
          )}
          {wifi.phones.length > 0 && (
            <>
              <h3 className="import-subtitle">Paired phones</h3>
              <ul className="settings-list">
                {wifi.phones.map((p) => (
                  <li key={p.id}>
                    <span>
                      {p.name} <span className="meta">· paired {day(p.pairedAt)}</span>
                    </span>
                    <button type="button" className="link-button" aria-label={`Remove ${p.name}`} onClick={() => void remove(p.id)}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {message && (
        <p className="meta" role="status">
          {message}
        </p>
      )}
      {error && <p className="field-error">{error}</p>}
    </section>
  );
}

/** The camera, looking for a QR code. The picture never leaves the phone. */
function Scanner({ onCode, onError }: { onCode: (text: string) => void; onError: (message: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const handlers = useRef({ onCode, onError });
  handlers.current = { onCode, onError };
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    void (async () => {
      try {
        const [{ default: jsQR }, media] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })]);
        stream = media;
        if (stopped || !video.current) return media.getTracks().forEach((t) => t.stop());
        video.current.srcObject = media;
        await video.current.play();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        timer = window.setInterval(() => {
          const v = video.current;
          if (!v?.videoWidth) return;
          const k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * k);
          canvas.height = Math.round(v.videoHeight * k);
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
          if (!hit?.data.startsWith('lyceum://pair')) return;
          window.clearInterval(timer);
          handlers.current.onCode(hit.data);
        }, 200);
      } catch {
        if (!stopped) handlers.current.onError('The camera isn’t available. Allow it for Lyceum in Android’s settings, or type the code instead.');
      }
    })();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return <video ref={video} className="scanner" muted playsInline aria-label="Camera view" />;
}

/** In the Android app: pair with the computer, or disconnect from it. */
export function ComputerLink() {
  const { client, status } = useApp();
  const [info, setInfo] = useState(nativeInfo);
  const [scanning, setScanning] = useState(false);
  const [text, setText] = useState('');
  /** From the phone's own camera app. Another app could send one too, so it is confirmed first. */
  const [opened, setOpened] = useState('');
  useEffect(() => {
    const link = openedLink();
    if (link) setOpened(link);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setInfo(nativeInfo()), [status.lastSynced]);

  const pair = async (link: string) => {
    setScanning(false);
    setBusy(true);
    setError('');
    const problem = await pairWithComputer(link);
    if (problem) setError(problem);
    else {
      setText('');
      await client.resetForNewComputer();
      void client.sync();
    }
    setInfo(nativeInfo());
    setBusy(false);
  };

  return (
    <section className="card settings-section" aria-labelledby="computer-title">
      <h2 className="settings-title" id="computer-title">
        Your computer
      </h2>
      {info.paired && status.state === 'error' ? (
        <p className="field-error">{status.error}</p>
      ) : info.paired ? (
        <>
          <p>
            Paired{info.computer && <span className="meta"> · {info.computer}</span>}. This phone syncs when it is on the same Wi-Fi and Lyceum is running on the computer.
          </p>
          <p className="meta">If it stops connecting, the computer’s address may have changed. Pair again; nothing on this phone is lost.</p>
        </>
      ) : (
        <p>On the computer, open Lyceum, go to Settings, turn on Wi-Fi access and choose Pair a phone. Both devices need to be on the same Wi-Fi.</p>
      )}
      {opened && (
        <div className="pairing">
          <p>
            Pair with the computer at {new URLSearchParams(opened.split('?')[1]).get('h')?.split(',')[0]}? Continue only if you just made this code in Lyceum on your own computer. Your progress is sent to it.
          </p>
          <p className="settings-actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                setOpened('');
                void pair(opened);
              }}
            >
              Pair with this computer
            </button>
            <button type="button" className="button button-quiet" onClick={() => setOpened('')}>
              Cancel
            </button>
          </p>
        </div>
      )}
      {scanning && (
        <Scanner
          onCode={(code) => void pair(code)}
          onError={(m) => {
            setScanning(false);
            setError(m);
          }}
        />
      )}
      <p className="settings-actions">
        <button type="button" className={info.paired || scanning || opened ? 'button button-secondary' : 'button'} disabled={busy} onClick={() => setScanning(!scanning)}>
          {busy ? 'Pairing…' : scanning ? 'Stop scanning' : info.paired ? 'Pair again' : 'Scan the code'}
        </button>
        {info.paired && (
          <button
            type="button"
            className="button button-quiet"
            onClick={() => {
              unpairComputer();
              setInfo(nativeInfo());
            }}
          >
            Disconnect
          </button>
        )}
      </p>
      <details>
        <summary>Type the code</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void pair(text);
          }}
        >
          <div className="field">
            <label htmlFor="pair-text">Pairing code</label>
            <input id="pair-text" type="text" value={text} onChange={(e) => setText(e.target.value)} autoCapitalize="characters" autoComplete="off" autoCorrect="off" placeholder="K7QXM-3PD52" spellCheck={false} />
          </div>
          <p>
            <button type="submit" className="button button-secondary" disabled={busy || !text.trim()}>
              Pair
            </button>
          </p>
        </form>
      </details>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
