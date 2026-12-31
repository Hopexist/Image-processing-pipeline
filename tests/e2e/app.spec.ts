import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const verdict = (page: Page) => page.locator('.verdict');
const word = (page: Page) => page.getByRole('slider', { name: 'Word length' });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
});

test('the word length changes the result, by keyboard and by dragging', async ({ page }) => {
  await page.goto('/');
  await expect(verdict(page)).toContainText('At 10 bits');
  await word(page).press('End');
  await expect(verdict(page)).toContainText('At 24 bits');
  await word(page).press('Home');
  await expect(verdict(page)).toContainText('At 6 bits');
  const box = (await word(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * (5.5 / 24), box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (15.5 / 24), box.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(word(page)).toHaveAttribute('aria-valuenow', '16');
  await expect(verdict(page)).toContainText('At 16 bits');
});

test('a click inspects a pixel, and the register holds its bits', async ({ page }) => {
  await page.goto('/#kernel=identity&bits=12');
  await page.getByRole('group', { name: 'Input image' }).click({ position: { x: 5, y: 5 } });
  await expect(page.locator('.reg-title')).toContainText('Output at (');
  const bits = (await page.locator('.cell:not(.off) b').allTextContents()).join('');
  const value = Number(/= (\d+)/.exec((await page.locator('.reg-title').textContent())!)![1]);
  const frac = await page.locator('.cell.frac').count();
  expect(parseInt(bits, 2) / 2 ** frac).toBe(value);
  await expect(verdict(page)).toContainText('identical to floating point');
});

test('editing one coefficient keeps the exact value of the others', async ({ page }) => {
  await page.goto('/#sigma=1');
  await page.getByRole('textbox', { name: 'Row 4, column 4' }).fill('0.5');
  await expect(page.getByLabel('Kernel', { exact: true })).toHaveValue('custom');
  await expect.poll(() => new URL(page.url()).hash).toContain('custom=');
  const custom = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('custom')!.split(' ');
  expect(custom).toHaveLength(49);
  expect(custom[24]).toBe('0.5');
  expect(custom[23]).toBe('0.09658'); // exp(-1/2) over the kernel's sum, 2.50595 squared
  await page.getByRole('textbox', { name: 'Row 1, column 1' }).fill('abc');
  await expect(page.getByRole('textbox', { name: 'Row 1, column 1' })).toHaveAttribute('aria-invalid', 'true');
});

test('a kernel is split into two passes only when that is possible', async ({ page }) => {
  await page.goto('/#bits=9');
  const split = page.getByRole('checkbox', { name: 'Split into a row and a column' });
  await split.check();
  await expect(page.getByText('14 multiplications per pixel instead of 49')).toBeVisible();
  await expect(page.locator('.cells-grid')).toHaveCount(4);
  // The longest codes stay inside their cells, and the page does not grow with them.
  await word(page).press('End');
  await expect(verdict(page)).toContainText('At 24 bits');
  await expect(page.locator('.steps')).toContainText(/Coefficients add up to1, off by/);
  expect(await page.locator('.cells-grid span').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.getByLabel('Kernel', { exact: true }).selectOption('motion');
  await expect(split).toBeDisabled();
  await expect(page.locator('.cells-grid')).toHaveCount(2);
});

test('Canny thresholds never cross', async ({ page }) => {
  await page.goto('/#tab=edges&low=3&high=8');
  await page.getByLabel('Follow it down to').fill('20');
  await expect(page.getByLabel('Start an edge above')).toHaveValue('20');
  await page.getByLabel('Start an edge above').fill('60');
  await page.getByLabel('Follow it down to').fill('60');
  await expect(verdict(page)).toContainText('No edges found');
});

test('an FFT without scaling reports its overflow', async ({ page }) => {
  await page.goto('/#tab=fourier&bits=16&scaling=none');
  await expect(verdict(page)).toContainText('Overflow clipped');
  await page.getByLabel('Making room for growth').selectOption('half');
  await expect(verdict(page)).not.toContainText('Overflow');
});

test('a band that reaches down to zero keeps the average, and is shown as an ordinary image', async ({ page }) => {
  await page.goto('/#tab=fourier&filter=band&cutoff=0.12');
  await expect(page.getByText('Mid-grey is zero')).toBeVisible();
  await page.getByLabel('Cutoff').fill('0.03');
  await expect(page.getByText('Mid-grey is zero')).toHaveCount(0);
});

test('subtracting the mean helps block scaling, and stays in the link', async ({ page }) => {
  await page.goto('/#tab=fourier&bits=12&scaling=block');
  const psnr = async () => Number(/PSNR (−?[\d.]+)/.exec((await verdict(page).textContent())!)![1]);
  await expect(verdict(page)).toContainText('PSNR');
  const before = await psnr();
  await page.getByRole('radio', { name: 'The mean' }).check();
  await expect.poll(psnr).toBeGreaterThan(before + 10);
  await expect.poll(() => new URL(page.url()).hash).toContain('centre=mean');
});

test('the precision sweep finishes, and is kept when you come back', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#tab=precision');
  await expect(verdict(page)).toContainText('To match floating point', { timeout: 60_000 });
  await expect(page.locator('.scroll tbody tr')).toHaveCount(19);
  await expect(page.locator('.needs')).toContainText('16 bits');
  await page.getByRole('tab', { name: 'Edges' }).click();
  await expect(verdict(page)).toContainText('edge pixels');
  await page.getByRole('tab', { name: 'Precision' }).click();
  await expect(verdict(page)).toContainText('To match floating point', { timeout: 1000 });
});

test('the prediction can be drawn beside the measurement', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#tab=precision');
  await expect(verdict(page)).toContainText('To match floating point', { timeout: 60_000 });
  await expect(page.locator('.plot path')).toHaveCount(5);
  await page.getByRole('checkbox', { name: 'Show the predicted noise' }).check();
  await expect(page.locator('.plot path')).toHaveCount(10);
  await expect(page.locator('.scroll tbody')).toContainText('predicted');
});

test('the map says which word sets the limit, and a click on it sets both', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#tab=precision&map=fft&bits=20&coef=8');
  const map = page.locator('.limits');
  await expect(map).toContainText('With 20-bit data and 8-bit coefficients, the coefficients set the limit', { timeout: 60_000 });
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0, { timeout: 60_000 });
  await map.locator('tbody tr').first().locator('td').nth(2).click(); // 24-bit coefficients, 10-bit data
  await expect(map).toContainText('With 10-bit data and 24-bit coefficients, the data set the limit', { timeout: 1000 });
  await expect(word(page)).toHaveAttribute('aria-valuenow', '10');
  await expect(page.getByLabel('Word length of coefficients')).toHaveValue('24');
});

test('your own image is used, and a broken file is explained', async ({ page }) => {
  await page.goto('/');
  await expect(verdict(page)).not.toBeEmpty();
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [40, 20];
    const x = c.getContext('2d')!;
    x.fillStyle = 'rgb(200 200 200)';
    x.fillRect(0, 0, 40, 20);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#file').setInputFiles({ name: 'flat.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByRole('radio', { name: 'Your image' })).toBeChecked();
  await expect(page.locator('.cells-grid').first().locator('span').first()).toHaveText('200');
  await page.locator('#file').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('alert')).toContainText('notes.png could not be opened');
});

test('a link restores the settings, and nonsense in it is ignored', async ({ page }) => {
  await page.goto('/#tab=fourier&image=coins&bits=18&filter=high&cutoff=0.2');
  await expect(verdict(page)).toContainText('At 18 bits');
  await expect(page.getByRole('radio', { name: 'High' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Coins' })).toBeChecked();
  await page.goto('/?x#tab=nope&bits=999&kernel=custom&custom=1%202&x=-5&__proto__=1&sigma=');
  await expect(verdict(page)).toContainText('At 10 bits');
});

test('the page fits: no sideways scroll, and the word is in view on a laptop', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 700 });
  for (const tab of ['conv', 'edges', 'fourier', 'precision', 'report']) {
    await page.goto(`/?${tab}#tab=${tab}`);
    await expect(verdict(page)).not.toBeEmpty();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (!isMobile) expect(await page.locator('.register').evaluate((e) => e.getBoundingClientRect().bottom)).toBeLessThan(700);
  }
});

test('one missing photograph leaves the rest working', async ({ page }) => {
  await page.route('**/images/brick.gray', (r) => r.abort());
  await page.goto('/');
  await expect(verdict(page)).toContainText('At 10 bits');
  await expect(page.getByRole('radio', { name: 'Camera' })).toBeChecked();
  await expect(page.getByRole('alert')).toContainText('Some photographs did not load');
  await page.evaluate(() => { location.hash = 'image=brick&bits=12'; });
  await expect(verdict(page)).toContainText('At 12 bits');
  await expect(page.getByRole('radio', { name: 'Test chart' })).toBeChecked();
});

test('a sweep that cannot start says so, and can be tried again', async ({ page }) => {
  await page.route('**/sweep.worker*', (r) => r.abort());
  await page.goto('/#tab=precision');
  await expect(verdict(page)).toContainText('could not start');
  await page.unroute('**/sweep.worker*');
  await page.getByRole('button', { name: 'Measure again' }).click();
  await expect(verdict(page)).toContainText('Measuring');
  await expect(page.getByRole('button', { name: 'Measure again' })).toHaveCount(0);
});

test('a gradient size without a square root changes only the fixed-point side', async ({ page }) => {
  await page.goto('/#tab=edges');
  const steep = page.locator('.pairs tr', { hasText: 'Steepness' }).locator('td');
  await expect(steep.nth(0)).toHaveText('40.729');
  await page.getByLabel('|x| + |y|').check();
  await expect(page).toHaveURL(/size=sum/);
  await expect(steep.nth(0)).toHaveText('40.729');
  await expect(steep.nth(1)).toHaveText('55.5'); // 20.25 + 35.25
});

test('the integers can be downloaded, and match the settings', async ({ page }) => {
  const get = async (name: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Download ${name}`, exact: true }).click()]);
    expect(file.suggestedFilename()).toBe(name);
    return readFileSync(await file.path(), 'utf8');
  };
  await page.goto('/#kernel=sobelx&bits=12');
  await expect(verdict(page)).toContainText('At 12 bits');
  const header = await get('conv.h');
  expect(header).toContain('// Settings: ');
  expect(header).toContain('#define CONV_BITS (12)');
  expect(header).toMatch(/conv_coef\[9\] = \{\s+-1, 0, 1, -2, 0, 2, -1, 0, 1,\s+\}/); // flipped
  expect((await get('conv_coef.hex')).split('\n').slice(2, 11)).toEqual(['fff', '000', '001', 'ffe', '000', '002', 'fff', '000', '001']);
  await page.goto('/#tab=fourier&bits=16&coef=10');
  await expect(verdict(page)).toContainText('At 16 bits');
  expect((await get('fft_tw_re.hex')).split('\n').slice(2)).toHaveLength(129); // 128 twiddles and the last line end
  expect(await get('fft.h')).toContain('#define FFT_TW_BITS (10)');
});

test('the tools work without their worker', async ({ page }) => {
  await page.route('**/compute.worker*', (r) => r.abort());
  await page.goto('/');
  await expect(verdict(page)).toContainText('At 10 bits the output is typically 0.203');
  await word(page).press('ArrowRight');
  await expect(verdict(page)).toContainText('At 11 bits');
});

test('while a result is on its way, the page stays with the last one, and the newest request wins', async ({ page }) => {
  await page.goto('/#tab=fourier');
  await expect(verdict(page)).toContainText('At 10 bits');
  // Every frame: the verdict, the register and the slider must speak of the same word length.
  await page.evaluate(() => {
    const w = window as unknown as { mixed: string[]; seen: Set<string> };
    w.mixed = [];
    w.seen = new Set();
    const look = () => {
      const bits = [document.querySelector('.verdict')!.textContent!.match(/At (\d+) bits/)![1], parseInt(document.querySelector('.reg-title')!.textContent!), document.querySelector('.strip')!.getAttribute('aria-valuenow')].map(String);
      if (new Set(bits).size > 1) w.mixed.push(bits.join());
      w.seen.add(bits[0]);
      requestAnimationFrame(look);
    };
    look();
  });
  await word(page).focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(verdict(page)).toContainText('At 19 bits');
  await expect(page.locator('#workspace')).toHaveAttribute('aria-busy', 'false');
  expect(await page.evaluate(() => (window as unknown as { mixed: string[] }).mixed)).toEqual([]);
});

test('a download describes the settings on the page, even before their result is there', async ({ page }) => {
  await page.goto('/');
  await expect(verdict(page)).toContainText('At 10 bits');
  const [file] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => {
    document.querySelector('.strip')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    document.querySelector<HTMLButtonElement>('[aria-label="Download conv.h"]')!.click();
  })]);
  const text = readFileSync(await file.path(), 'utf8');
  expect(text).toContain('Settings: bits=24');
  expect(text).toContain('#define CONV_BITS (24)');
});

test('extreme kernels stay readable', async ({ page }) => {
  await page.goto(`/#kernel=custom&custom=${Array(49).fill('-999.5').join('+')}&bits=24`);
  await expect(verdict(page)).toContainText('At 24 bits');
  const box = page.getByLabel('Row 1, column 1', { exact: true });
  await expect(box).toHaveValue('-1e3');
  await expect(box).toHaveAttribute('title', '-999.5');
  expect(await page.locator('.steps').textContent()).not.toMatch(/-\d/); // minus signs, not hyphens
  // A kernel of zeros loses nothing at any length.
  await page.goto(`/#tab=precision&model=1&kernel=custom&custom=${Array(9).fill('0').join('+')}`);
  await expect(page.locator('.limits p')).toContainText('neither sets a limit', { timeout: 40_000 });
  await expect(page.locator('.scroll tbody td').first()).toHaveText('exactpredicted exact');
});

test('on a phone a finger can scroll from anywhere, and every control is large enough', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs a touch screen');
  await page.goto('/#split=1');
  await expect(verdict(page)).toContainText('At 10 bits');
  const cdp = await page.context().newCDPSession(page);
  // A swipe leaves the page gliding, and a place measured during that is no longer there when the finger lands.
  const still = () => page.evaluate(() => new Promise<void>((done) => {
    let [last, frames] = [scrollY, 0];
    const look = () => {
      frames = scrollY === last ? frames + 1 : 0;
      last = scrollY;
      if (frames < 10) requestAnimationFrame(look);
      else done();
    };
    look();
  }));
  const swipe = async (selector: string, dx: number, dy: number) => {
    await still();
    const b = (await page.locator(selector).first().boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', step = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * step, y: y + dy * step }] });
    await touch('touchStart');
    for (let i = 1; i <= 10; i++) await touch('touchMove', i / 10);
    await touch('touchEnd');
  };
  const title = page.locator('.reg-title');
  for (const selector of ['.wipe', '.strip']) {
    await page.evaluate(() => scrollTo(0, 0));
    await swipe(selector, 0, -200);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  }
  await expect(title).toContainText('10-bit word'); // a scroll is not a setting
  await expect(page.locator('.wipe').first()).toHaveAttribute('aria-valuenow', '50');
  await swipe('.strip', 100, 0);
  await expect(title).toContainText(/(18|19|20)-bit word/);
  await still();
  const strip = page.locator('.strip');
  await strip.tap({ position: { x: (await strip.boundingBox())!.width / 2 - 4, y: 20 } });
  await expect(title).toContainText('12-bit word');
  const low = await page.evaluate(() => [...document.querySelectorAll('button, select, input[type=range], input[type=text], .segmented label, .toggle, .upload, .strip')]
    .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => e.outerHTML.slice(0, 80)));
  expect(low).toEqual([]);
});

test('letting go over the word changes it only when the press began there', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a mouse');
  await page.goto('/');
  await expect(verdict(page)).toContainText('At 10 bits');
  const strip = (await page.locator('.strip').boundingBox())!;
  const text = (await verdict(page).boundingBox())!;
  await page.mouse.move(text.x + 50, text.y + 8);
  await page.mouse.down();
  await page.mouse.move(strip.x + strip.width * 0.8, strip.y + 20, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(page.locator('.reg-title')).toContainText('10-bit word');
});

/** A picture that is half black and half white, 60 × 40. */
const twoHalves = (page: Page) => page.evaluate(() => {
  const c = document.createElement('canvas');
  [c.width, c.height] = [60, 40];
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.fillRect(30, 0, 30, 40);
  x.fillStyle = '#000';
  x.fillRect(0, 0, 30, 40);
  return c.toDataURL('image/png').split(',')[1];
});

test('the demo walks through the tools, and gives your settings back', async ({ page }) => {
  await page.goto('/#tab=edges&bits=9&image=coins');
  await expect(verdict(page)).toContainText('At 9 bits');
  await page.getByRole('button', { name: 'Start the demo' }).click();
  const demo = page.getByRole('region', { name: 'Demo' });
  const next = demo.getByRole('button', { name: 'Next' });
  await expect(next).toBeFocused();
  for (const [step, says] of [[1, 'At 10 bits the output'], [2, 'At 10 bits the rebuilt'], [3, 'At 16 bits the rebuilt'], [4, 'At 13 bits the rebuilt'], [5, 'the two versions share'], [6, 'Measuring your picture']] as const) {
    await expect(demo).toContainText(`Step ${step} of 6`);
    await expect(verdict(page)).toContainText(says);
    if (step === 3) await expect(page.locator('.strip')).toBeInViewport();
    if (step < 6) await page.keyboard.press('Enter'); // the focus stays on Next
  }
  await expect(demo.getByRole('button', { name: 'Use your own image' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(demo).toBeHidden();
  await expect(verdict(page)).toContainText('At 9 bits');
  await expect(page.getByRole('radio', { name: 'Coins' })).toBeChecked();
});

test('your own image goes straight to its report', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(verdict(page)).not.toBeEmpty();
  const buffer = Buffer.from(await twoHalves(page), 'base64');
  const asked = page.waitForEvent('filechooser');
  await page.getByRole('region', { name: 'Try it' }).getByRole('button', { name: 'Use your own image' }).click();
  await (await asked).setFiles({ name: 'halves.png', mimeType: 'image/png', buffer });
  await expect(page.getByRole('tab', { name: 'Report' })).toHaveAttribute('aria-selected', 'true');
  await expect(verdict(page)).toContainText('Measuring');
  const opener = page.locator('.report-part').getByRole('button', { name: 'Convolution' });
  await opener.focus();
  await expect(verdict(page)).toContainText(/For this picture the convolution needs \d+ bits, the edge gradient \d+ bits and the FFT \d+ bits/, { timeout: 60_000 });
  await expect(opener).toBeFocused(); // the measurements did not take it away
  await expect(page.locator('.steps')).toContainText('0 and 255');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save edges.png' }).click();
  const png = readFileSync(await (await saved).path());
  expect([png.subarray(1, 4).toString(), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', 256, 256]);
  await page.locator('.report-part').getByRole('button', { name: 'FFT, halve every stage' }).click();
  await expect(verdict(page)).toContainText('the rebuilt image');
  await expect(page.getByRole('radio', { name: 'Your image' })).toBeChecked();
});

test('a picture can be dropped on the page or pasted', async ({ page }) => {
  await page.goto('/#tab=edges');
  await expect(verdict(page)).not.toBeEmpty();
  const b64 = await twoHalves(page);
  const send = (kind: 'drop' | 'paste', name: string) => page.evaluate(([kind, name, b64]) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'image/png' }));
    if (kind === 'paste') document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    else for (const type of ['dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [kind, name, b64]);
  for (const kind of ['drop', 'paste'] as const) {
    await page.getByRole('radio', { name: 'Camera' }).check();
    await send(kind, 'halves.png');
    await expect(page.getByRole('radio', { name: 'Your image' })).toBeChecked();
    await expect(page.getByRole('tab', { name: 'Edges' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('body')).not.toHaveClass(/dropping/);
  }
  // One that arrives during the demo ends it, and stays.
  await page.getByRole('radio', { name: 'Camera' }).check();
  await page.getByRole('button', { name: 'Start the demo' }).click();
  await expect(verdict(page)).toContainText('the output is');
  await send('drop', 'halves.png');
  await expect(page.getByRole('region', { name: 'Demo' })).toBeHidden();
  await expect(page.getByRole('radio', { name: 'Your image' })).toBeChecked();
  await expect(page.getByRole('tab', { name: 'Edges' })).toHaveAttribute('aria-selected', 'true');
});
