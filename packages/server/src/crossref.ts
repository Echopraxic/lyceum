// The source check (guide section 7): look up each DOI on Crossref and compare
// titles loosely. Sends only the DOI and a generic User-Agent; never personal data.
import { doiFromLink, titlesMatch } from '@lyceum/core';

export type SourceStatus = 'found' | 'mismatch' | 'not-found' | 'not-checked';

export interface SourceResult {
  status: SourceStatus;
  doi?: string;
  /** Crossref's title, when it differs from the cited one. */
  foundTitle?: string;
}

export interface SourceCheckerOptions {
  fetch?: typeof fetch;
  /** Default https://api.crossref.org; tests and e2e point it elsewhere. */
  baseUrl?: string;
  timeoutMs?: number;
}

const MAX_PER_REQUEST = 100;
const PARALLEL = 4;

export class SourceChecker {
  private readonly fetchFn: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  /** DOI -> lookup: Crossref's title, or null when it has no such DOI. Failed lookups are dropped so they are retried. */
  private readonly cache = new Map<string, Promise<string | null | undefined>>();

  constructor(opts: SourceCheckerOptions = {}) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.baseUrl = (opts.baseUrl ?? 'https://api.crossref.org').replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  /** Crossref's title for a DOI, null if it isn't registered, or undefined if the lookup failed. */
  private lookup(doi: string): Promise<string | null | undefined> {
    let p = this.cache.get(doi);
    if (!p) {
      p = this.fetchTitle(doi).then((t) => {
        if (t === undefined) this.cache.delete(doi);
        return t;
      });
      this.cache.set(doi, p);
    }
    return p;
  }

  private async fetchTitle(doi: string): Promise<string | null | undefined> {
    try {
      const url = `${this.baseUrl}/works/${doi.split('/').map(encodeURIComponent).join('/')}`;
      const res = await this.fetchFn(url, {
        headers: { accept: 'application/json', 'user-agent': 'Lyceum/0.1 (self-hosted learning app)' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status === 404) return null;
      if (!res.ok) return undefined;
      const body = (await res.json()) as { message?: { title?: unknown } };
      const titles = body.message?.title;
      const title = Array.isArray(titles) && typeof titles[0] === 'string' ? titles[0] : '';
      return title;
    } catch {
      return undefined;
    }
  }

  async check(sources: readonly { title: string; link: string }[]): Promise<SourceResult[]> {
    const list = sources.slice(0, MAX_PER_REQUEST);
    const out: SourceResult[] = list.map(() => ({ status: 'not-checked' }));
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        const s = list[i]!;
        const doi = doiFromLink(String(s.link ?? ''));
        if (!doi) continue;
        const title = await this.lookup(doi);
        if (title === undefined) out[i] = { status: 'not-checked', doi };
        else if (title === null) out[i] = { status: 'not-found', doi };
        else if (titlesMatch(String(s.title ?? ''), title)) out[i] = { status: 'found', doi };
        else out[i] = { status: 'mismatch', doi, foundTitle: title.replace(/<[^>]+>/g, '') };
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return out;
  }
}
