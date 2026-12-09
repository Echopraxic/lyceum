import { useEffect, useState } from 'react';
import { useApp } from '../app-state';
import { askToKeepData, courseSize, downloadCourse, downloadsSupported, formatBytes, removeDownload, useDownload } from '../downloads';

/** "Download to this device": stores the course's files so it opens without the computer. */
export function DownloadPanel({ courseId }: { courseId: string }) {
  const { client, status } = useApp();
  const rec = useDownload(client.db, courseId);
  const [size, setSize] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const offline = status.state === 'offline';

  useEffect(() => {
    if (rec === null && !offline) void courseSize(courseId).then(setSize);
  }, [rec, courseId, offline]);

  if (!downloadsSupported() || rec === undefined) return null;

  const download = async () => {
    setError('');
    setProgress({ done: 0, total: size ?? 0 });
    try {
      await askToKeepData();
      await downloadCourse(client.db, courseId, (done, total) => setProgress({ done, total }));
    } catch (e) {
      setError(e instanceof TypeError ? 'Your computer isn’t reachable. Connect to it and try again.' : e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  };

  if (progress) {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="download-panel" role="status">
        <span className="meta">
          Downloading… {formatBytes(progress.done)} of {formatBytes(progress.total)}
        </span>
        <progress max={100} value={pct} aria-label="Download progress" />
      </div>
    );
  }
  if (rec) {
    return (
      <div className="download-panel">
        <span className="download-done">On this device · {formatBytes(rec.bytes)}</span>
        <button type="button" className="link-button" onClick={() => void removeDownload(client.db, courseId)}>
          Remove download
        </button>
      </div>
    );
  }
  return (
    <div className="download-panel">
      <button type="button" className="button button-secondary" onClick={() => void download()} disabled={offline}>
        Download to this device{size !== null ? ` (${formatBytes(size)})` : ''}
      </button>
      {offline && <span className="meta">Connect to your computer to download.</span>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
