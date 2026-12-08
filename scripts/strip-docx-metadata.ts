// Removes author names and similar personal metadata from .docx files before
// they are committed to the public repository. Text content is not changed.
// Run: node scripts/strip-docx-metadata.ts <folder> [<folder> ...]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';

const PERSONAL_TAGS = ['dc:creator', 'cp:lastModifiedBy', 'cp:lastPrinted', 'dc:title', 'dc:subject', 'dc:description', 'cp:keywords'];

function blankTags(xml: string): string {
  let out = xml;
  for (const tag of PERSONAL_TAGS) {
    out = out.replace(new RegExp(`<${tag}(\\s[^>]*)?>[\\s\\S]*?</${tag}>`, 'g'), `<${tag}$1></${tag}>`);
  }
  return out;
}

async function strip(path: string) {
  const zip = await JSZip.loadAsync(readFileSync(path));
  const core = zip.file('docProps/core.xml');
  if (core) zip.file('docProps/core.xml', blankTags(await core.async('string')));
  const app = zip.file('docProps/app.xml');
  if (app) zip.file('docProps/app.xml', (await app.async('string')).replace(/<Company>[\s\S]*?<\/Company>/, '<Company></Company>').replace(/<Manager>[\s\S]*?<\/Manager>/, '<Manager></Manager>'));
  // Custom properties and the people list (tracked-change authors) are not needed to read the text.
  zip.remove('docProps/custom.xml');
  // Author attributes on comments and tracked changes.
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/.*\.xml$/.test(name)) continue;
    const xml = await zip.file(name)!.async('string');
    const cleaned = xml.replace(/\bw:author="[^"]*"/g, 'w:author=""').replace(/\bw:initials="[^"]*"/g, 'w:initials=""');
    if (cleaned !== xml) zip.file(name, cleaned);
  }
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  console.log('stripped', path);
}

const folders = process.argv.slice(2);
if (folders.length === 0) {
  console.error('usage: node scripts/strip-docx-metadata.ts <folder> [<folder> ...]');
  process.exit(1);
}
for (const folder of folders) {
  for (const name of readdirSync(folder)) if (name.toLowerCase().endsWith('.docx')) await strip(join(folder, name));
}
