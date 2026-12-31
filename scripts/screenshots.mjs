/** Rebuild docs/images. Run `npm run build && npx vite preview --port 4174` first. */
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';

const installed = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(existsSync(installed) ? { executablePath: installed } : {});
const shots = [
  ['convolution', '', 1366, 'light'],
  ['edges', '#tab=edges', 1366, 'light'],
  ['fourier-dark', '#tab=fourier', 1366, 'dark'],
  ['precision', '#tab=precision', 1366, 'light'],
  ['report', '#tab=report&image=coins', 1366, 'light'],
  ['phone', '#tab=fourier&image=coins', 390, 'light'],
];
await Promise.all(shots.map(async ([name, hash, width, colorScheme]) => {
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 800 }, deviceScaleFactor: 2, colorScheme });
  await page.goto(`http://localhost:4174/${hash}`);
  await page.waitForFunction(() => document.querySelector('.verdict')?.textContent && !document.querySelector('[aria-busy=true]'), null, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `docs/images/${name}.png` });
}));
await browser.close();
