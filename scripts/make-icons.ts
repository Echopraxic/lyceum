// Renders the app icons for the phone (Android needs PNGs, including a maskable one)
// from the logo, with Playwright's Chromium. Run: node scripts/make-icons.ts
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const OUT = 'packages/web/public';
const MARK = '<path d="M10 8h3.2v13.4H22V24H10z" fill="#FBF9F4"/>';
// Rounded tile for ordinary icons; a full-bleed square with the mark inside the safe zone for maskable ones.
const plain = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#2F5D50"/>${MARK}</svg>`;
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 48 48"><rect x="-8" y="-8" width="48" height="48" fill="#2F5D50"/>${MARK}</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, svg, size] of [
  ['icon-192.png', plain, 192],
  ['icon-512.png', plain, 512],
  ['icon-maskable-512.png', maskable, 512],
  ['apple-touch-icon.png', maskable, 180],
] as const) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.locator('svg').screenshot({ path: join(OUT, name), omitBackground: true });
  console.log('wrote', join(OUT, name));
}
await browser.close();
