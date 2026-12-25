import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, HeadingLevel, Packer, Paragraph } from 'docx';

export const ROOT = join(import.meta.dirname, '..');
export const SAMPLE = join(ROOT, 'fixtures', 'sample-course', 'intro-bayes');

export function tempDirs(): { courses: string; data: string } {
  const base = mkdtempSync(join(tmpdir(), 'lyceum-e2e-'));
  const courses = join(base, 'courses');
  const data = join(base, 'data');
  mkdirSync(courses);
  mkdirSync(data);
  return { courses, data };
}

export function copySample(coursesDir: string, name = 'intro-bayes') {
  cpSync(SAMPLE, join(coursesDir, name), { recursive: true });
}

export const MESSY = join(ROOT, 'fixtures', 'messy-tests');

// Each Playwright worker gets its own hundred, so `--workers=3` works.
let nextPort = 8500 + 100 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);

export class Server {
  private child: ChildProcess | null = null;
  readonly port: number;
  constructor(
    readonly courses: string,
    readonly data: string,
    port?: number,
    readonly env: Record<string, string> = {},
  ) {
    this.port = port ?? nextPort++;
  }
  get url() {
    return `http://localhost:${this.port}`;
  }
  async start() {
    this.child = spawn(process.execPath, [join(ROOT, 'packages/server/dist/main.js')], {
      // Crossref is never contacted from tests: an unreachable address unless a test brings its own stub.
      env: { ...process.env, LYCEUM_CROSSREF: 'http://127.0.0.1:9', LYCEUM_PORT: String(this.port), LYCEUM_WIFI_PORT: String(this.port + 1000), LYCEUM_COURSES: this.courses, LYCEUM_DATA: this.data, ...this.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    this.child.stdout!.on('data', (d) => (log += d));
    this.child.stderr!.on('data', (d) => (log += d));
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (this.child.exitCode !== null) throw new Error(`Server exited:\n${log}`);
      try {
        const r = await fetch(`${this.url}/api/courses`);
        if (r.ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Server did not start:\n${log}`);
  }
  async stop() {
    const c = this.child;
    if (!c || c.exitCode !== null) return;
    const done = new Promise((r) => c.once('exit', r));
    c.kill('SIGINT');
    await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
    if (c.exitCode === null) c.kill('SIGKILL');
    this.child = null;
  }
}

/** A small, valid PDF with one line of text on each page. */
export function makePdf(pages: string[]): Buffer {
  const objs: string[] = [];
  const n = pages.length;
  // 1 catalog, 2 pages, 3 font, then a page and a content stream per page.
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((text, i) => {
    const stream = `BT /F1 24 Tf 72 700 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A Word reading with no Lyceum labels: shown in Word's own layout. */
export async function makePlainDocx(): Promise<Buffer> {
  const doc = new Document({
    creator: '',
    sections: [
      {
        children: [
          new Paragraph({ text: 'Why base rates matter', heading: HeadingLevel.HEADING_1 }),
          new Paragraph('A test that is 99% accurate can still be wrong most of the time when the condition is rare.'),
          new Paragraph({ text: 'A worked example', heading: HeadingLevel.HEADING_2 }),
          new Paragraph('Suppose 1 in 1,000 people have the condition.'),
        ],
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

/** Add the optional PDF the sample plan names, plus a plain Word reading in module 2. */
export async function addReadingFormats(courseDir: string) {
  writeFileSync(join(courseDir, 'bayes-essay.pdf'), makePdf(['An Essay towards solving a Problem', 'Page two of the essay', 'Page three']));
  writeFileSync(join(courseDir, 'm2-extra.docx'), await makePlainDocx());
  const planPath = join(courseDir, 'course-plan.txt');
  const { readFileSync } = await import('node:fs');
  const plan = readFileSync(planPath, 'utf8').replace(
    'ITEM: m2-homework',
    'ITEM: m2-extra\nTITLE: Base rates in practice\nTYPE: reading\nMINUTES: 10\nFILE: m2-extra\n\nITEM: m2-homework',
  );
  writeFileSync(planPath, plan);
}
