// Finds this computer's Tailscale name (machine.tailnet.ts.net), so the server can
// accept requests that arrive through `tailscale serve`. Never throws, never blocks startup.
import { execFile } from 'node:child_process';

const CANDIDATES = process.platform === 'win32' ? ['tailscale', 'C:\Program Files\Tailscale\tailscale.exe'] : ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];

function run(cmd: string, args: string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
    } catch {
      resolve(null);
    }
  });
}

/** "Lyceum-PC.tail1234.ts.net." -> "lyceum-pc.tail1234.ts.net"; anything else -> null. */
export function tailscaleNameFromStatus(json: string): string | null {
  try {
    const name = (JSON.parse(json) as { Self?: { DNSName?: unknown } }).Self?.DNSName;
    if (typeof name !== 'string') return null;
    const clean = name.trim().replace(/\.$/, '').toLowerCase();
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(clean) ? clean : null;
  } catch {
    return null;
  }
}

export async function detectTailscaleName(timeoutMs = 3000): Promise<string | null> {
  for (const cmd of CANDIDATES) {
    const out = await run(cmd, ['status', '--json'], timeoutMs);
    if (out) return tailscaleNameFromStatus(out);
  }
  return null;
}
