import { useUpdateReady } from '../pwa';

/** A new version of the app is ready. Never shown on item pages, so a test is never interrupted. */
export function UpdateBar({ hidden }: { hidden: boolean }) {
  const { ready, reload } = useUpdateReady();
  if (!ready || hidden) return null;
  return (
    <div className="update-bar" role="status">
      <span>A new version of Lyceum is ready.</span>
      <button type="button" className="button button-secondary" onClick={reload}>
        Reload to update
      </button>
    </div>
  );
}
