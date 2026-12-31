import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';

const screens = ['', '#kernel=sobelx&bits=6', '#split=1&bits=24', '#kernel=motion&split=1', '#tab=edges', '#tab=edges&edgeView=gradient', '#tab=edges&size=mix', '#tab=fourier&filter=band', '#tab=fourier&scaling=block', '#tab=fourier&scaling=guard&centre=mean', '#tab=precision', '#tab=precision&map=fft&coef=12&model=1', '#tab=report'];

for (const colorScheme of ['light', 'dark'] as const) for (const hash of screens) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    test(`no accessibility problems at /${hash}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.goto(`/${hash}`);
      await expect(page.locator('.verdict')).not.toBeEmpty();
      await expect(page.locator('[aria-busy=true]')).toHaveCount(0, { timeout: 60_000 });
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).join(', ')}`)).toEqual([]);
    });
  });
}

test('the main controls can be reached and used from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no Tab key');
  await page.goto('/');
  await expect(page.locator('.verdict')).not.toBeEmpty();
  const reach = async (name: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent ?? '');
      if (name.test(at)) return;
    }
    throw new Error(`Tab never reaches ${name}`);
  };
  await reach(/^Input image/);
  const title = page.locator('.reg-title');
  const before = await title.textContent();
  await page.keyboard.press('ArrowRight');
  await expect(title).not.toHaveText(before!);
  await reach(/^Divider/);
  await page.keyboard.press('Home');
  await expect(page.locator('.wipe')).toHaveAttribute('aria-valuenow', '0');
  await reach(/^Word length/);
  await page.keyboard.press('ArrowRight');
  await expect(title).toContainText('11-bit word');
});

/** Text that is wider or taller than its box, or past the edge of the window. Boxes that scroll are left out. */
const cutOff = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#app *')].filter((e) => {
  if (e.closest('.sr-only, .scroll, .grid-box, svg') || !e.getClientRects().length) return false;
  if (!(e instanceof HTMLInputElement) && ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) return false;
  if (e.getBoundingClientRect().right > innerWidth + 1) return true;
  return getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3);
}).map((e) => `${e.tagName} ${e.className} ${e.textContent!.slice(0, 30)}`));

test.describe('with the text size of the browser at 200%', () => {
  for (const hash of ['#split=1&bits=24', '#tab=edges', '#tab=fourier&filter=band&scaling=guard', '#tab=precision&model=1', '#tab=report']) {
    test(`nothing is cut off at /${hash}`, async ({ playwright, launchOptions, contextOptions, viewport, baseURL }) => {
      const browser = await playwright.chromium.launch({ ...launchOptions, args: ['--blink-settings=defaultFontSize=32'] });
      const page = await browser.newPage({ ...contextOptions, viewport, baseURL });
      await page.goto(`/${hash}`);
      await expect(page.locator('.verdict')).not.toBeEmpty();
      if (hash.includes('precision')) await expect(page.locator('.limits td.cut-top').first()).toBeVisible({ timeout: 40_000 });
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe('30px');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(await cutOff(page)).toEqual([]);
      await browser.close();
    });
  }
});

test('Tab follows the order on the page', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no Tab key');
  await page.setViewportSize({ width: 900, height: 900 }); // one column, so that further down means later
  await page.goto('/#split=1&bits=24');
  await expect(page.locator('.verdict')).not.toBeEmpty();
  const seen: string[] = [];
  let last = -1;
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const e = document.activeElement!;
      const part = e.closest('header, .intro, .frames, .register, .controls, .detail');
      const style = getComputedStyle(e);
      return part && { part: part.className || part.tagName, top: part.getBoundingClientRect().top + scrollY, ring: style.outlineStyle !== 'none' || e.matches('input') };
    });
    if (!at) break;
    expect(at.ring).toBe(true);
    if (seen.at(-1) !== at.part) {
      expect(at.top).toBeGreaterThan(last);
      last = at.top;
      seen.push(at.part);
    }
  }
  expect(seen).toEqual(['HEADER', 'intro', 'frames', 'register', 'controls']);
});

test('no accessibility problems in the demo', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.verdict')).not.toBeEmpty();
  await page.getByRole('button', { name: 'Start the demo' }).click();
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target}`).join(', ')}`)).toEqual([]);
});
