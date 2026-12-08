import { watch, type FSWatcher } from 'chokidar';
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { isIgnoredFileName, type Course } from '@lyceum/core';
import { isCourseFileName, loadCourseFolder } from './files';

/** Bump when parsing changes, so devices refetch courses after an app update. */
export const PARSER_VERSION = 'm2-1';

export interface CourseEntry {
  id: string;
  version: string;
  course: Course;
  /** Course files in the folder, as listed when the course was loaded. */
  files: string[];
}

export interface CourseVersion {
  id: string;
  version: string;
}

/**
 * The courses/ folder: every subfolder is a course whose ID is the folder name.
 * Watches for changes and reloads only the course that changed, once its files
 * have stopped changing.
 */
export class CourseLibrary {
  private entries = new Map<string, CourseEntry>();
  private watcher: FSWatcher | null = null;
  private pending = new Map<string, NodeJS.Timeout>();
  private listeners = new Set<() => void>();
  /** Resolves when every scheduled reload has finished (for tests). */
  private inFlight = new Set<Promise<void>>();

  constructor(readonly dir: string, private readonly debounceMs = 300) {}

  async start(watchFolder = true): Promise<void> {
    for (const id of await this.folderNames()) await this.reload(id);
    if (!watchFolder) return;
    this.watcher = watch(this.dir, {
      ignoreInitial: true,
      depth: 1,
      // Word lock files and dotfiles (including .replaced/) never trigger a reload.
      ignored: (path: string) => {
        const rel = relative(this.dir, path);
        return rel !== '' && rel.split(sep).some((part) => isIgnoredFileName(part));
      },
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
    });
    this.watcher.on('all', (_event: string, path: string) => {
      const rel = relative(this.dir, path);
      const id = rel.split(sep)[0];
      if (id && !rel.startsWith('..')) this.schedule(id);
    });
    await new Promise<void>((resolve) => this.watcher!.once('ready', () => resolve()));
  }

  async stop(): Promise<void> {
    for (const t of this.pending.values()) clearTimeout(t);
    this.pending.clear();
    await this.watcher?.close();
    this.watcher = null;
    await this.settled();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  list(): CourseVersion[] {
    return [...this.entries.values()].map((e) => ({ id: e.id, version: e.version })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  get(id: string): CourseEntry | undefined {
    return this.entries.get(id);
  }

  folderOf(id: string): string {
    return join(this.dir, id);
  }

  /** Wait for scheduled and running reloads (tests and shutdown). */
  async settled(): Promise<void> {
    while (this.pending.size || this.inFlight.size) {
      await Promise.all([...this.inFlight]);
      if (this.pending.size) await new Promise((r) => setTimeout(r, this.debounceMs + 20));
    }
  }

  private schedule(id: string) {
    clearTimeout(this.pending.get(id));
    this.pending.set(
      id,
      setTimeout(() => {
        this.pending.delete(id);
        const p = this.reload(id).finally(() => this.inFlight.delete(p));
        this.inFlight.add(p);
      }, this.debounceMs),
    );
  }

  private async folderNames(): Promise<string[]> {
    try {
      const entries = await readdir(this.dir, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory() && !isIgnoredFileName(e.name)).map((e) => e.name);
    } catch {
      return [];
    }
  }

  /** Load one course folder, or drop it if the folder is gone. Never throws. */
  async reload(id: string): Promise<void> {
    if (isIgnoredFileName(id)) return;
    const dir = this.folderOf(id);
    let changed = false;
    try {
      const s = await stat(dir);
      if (!s.isDirectory()) throw new Error('not a folder');
      const listing = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && isCourseFileName(e.name));
      const fingerprint: string[] = [PARSER_VERSION];
      for (const e of listing.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const fs = await stat(join(dir, e.name));
        fingerprint.push(`${e.name}:${fs.size}:${Math.round(fs.mtimeMs)}`);
      }
      const version = createHash('sha1').update(fingerprint.join('\n')).digest('hex').slice(0, 16);
      if (this.entries.get(id)?.version !== version) {
        const course = await loadCourseFolder(dir);
        this.entries.set(id, { id, version, course, files: listing.map((e) => e.name) });
        changed = true;
      }
    } catch {
      changed = this.entries.delete(id);
    }
    if (changed) for (const fn of this.listeners) fn();
  }
}
