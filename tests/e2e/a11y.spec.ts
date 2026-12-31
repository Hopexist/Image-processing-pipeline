import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const screens = ['', '#kernel=sobelx&bits=6', '#split=1&bits=24', '#kernel=motion&split=1', '#tab=edges', '#tab=edges&edgeView=gradient', '#tab=fourier&filter=band', '#tab=fourier&scaling=block', '#tab=fourier&scaling=guard&centre=mean', '#tab=precision', '#tab=precision&map=fft&coef=12&model=1'];

for (const colorScheme of ['light', 'dark'] as const) {
  test(`no accessibility problems, ${colorScheme}`, async ({ browser }, info) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ ...info.project.use, colorScheme });
    for (const hash of screens) {
      const page = await context.newPage();
      await page.goto(`/${hash}`);
      await expect(page.locator('.verdict')).not.toBeEmpty();
      await expect(page.locator('[aria-busy=true]')).toHaveCount(0, { timeout: 60_000 });
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${hash} ${v.id}: ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).join(', ')}`)).toEqual([]);
      await page.close();
    }
    await context.close();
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
