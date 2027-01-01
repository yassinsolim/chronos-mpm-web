import { expect, test as base, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SHOTS = process.env.SHOT_DIR ?? 'test-results/shots';
mkdirSync(SHOTS, { recursive: true });

/** Every test fails on a console error or warning, an uncaught exception or a failed request. */
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (m) => {
        // Software WebGL reports its own slow read-backs. That is not a fault of the page.
        if (/GPU stall due to ReadPixels|Automatic fallback to software WebGL/.test(m.text())) return;
        if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`);
      });
      page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
      page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
      page.on('response', (r) => {
        if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

const SCENES = ['Tower Smash', 'Dam Break', 'Hydraulic Press', 'Lava Meets Water', 'Orbital Centrifuge', 'Sandbox'];
const VIEWS = ['Material', 'Von Mises stress', 'Speed', 'Volume det(F)'];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tool = (page: Page, name: string) => page.locator('#tools').getByRole('button', { name });
const scene = (page: Page, name: string) => page.locator('#scenes').getByRole('button', { name });

async function open(page: Page): Promise<void> {
  await page.goto('./');
  await expect(page.locator('#t-fps')).not.toHaveText('0');
}

/** Waits until `seconds` of simulated time have passed, however slow the machine is. */
async function simulate(page: Page, seconds: number): Promise<void> {
  const start = await page.evaluate(() => window.chronos!.sim.time);
  await page.waitForFunction((t) => window.chronos!.sim.time >= t, start + seconds, { timeout: 90_000 });
}

const state = (page: Page) =>
  page.evaluate(() => {
    const { sim, telemetry } = window.chronos!;
    const s = sim.particles;
    let bad = 0;
    let energy = 0;
    for (const field of Object.values(s)) {
      if (field instanceof Float32Array) for (let p = 0; p < s.count; p++) if (!Number.isFinite(field[p])) bad++;
    }
    for (let p = 0; p < s.count; p++) energy += 0.5 * s.mass[p]! * (s.vx[p]! ** 2 + s.vy[p]! ** 2);
    return { bad, energy, count: s.count, rescued: sim.rescued, time: sim.time, telemetry: { ...telemetry } };
  });

/** Draws a frame and reads it back at a low resolution. */
const pixels = (page: Page) =>
  page.evaluate(() => {
    window.chronos!.renderer.render(1);
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(document.querySelector<HTMLCanvasElement>('#view')!, 0, 0, 160, 90);
    const data = ctx.getImageData(0, 0, 160, 90).data;
    const colors = new Set<number>();
    for (let i = 0; i < data.length; i += 4) colors.add(((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4));
    return { data: [...data], colors: colors.size };
  });

async function point(page: Page, x: number, y: number): Promise<[number, number]> {
  const b = (await page.locator('#view').boundingBox())!;
  return [b.x + (x / 16) * b.width, b.y + (1 - y / 9) * b.height];
}

async function drag(page: Page, from: [number, number], to: [number, number], holdMs = 0): Promise<void> {
  await page.mouse.move(...(await point(page, ...from)));
  await page.mouse.down();
  await page.mouse.move(...(await point(page, ...to)), { steps: 8 });
  if (holdMs) await page.waitForTimeout(holdMs);
  await page.mouse.up();
}

const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOTS, `${name}.png`) });

for (const [i, name] of SCENES.entries()) {
  test(`scene ${i + 1}, ${name}, runs without bad numbers`, async ({ page }) => {
    await open(page);
    await scene(page, name).click();
    await expect(scene(page, name)).toHaveAttribute('aria-pressed', 'true');
    await simulate(page, 1.2);
    await shot(page, `scene-${i + 1}-early`);
    await simulate(page, 2);
    await shot(page, `scene-${i + 1}-late`);

    const s = await state(page);
    expect(s.bad).toBe(0);
    expect(s.rescued).toBe(0);
    expect(s.count).toBeGreaterThan(200);
    for (const value of Object.values(s.telemetry)) expect(Number.isFinite(value)).toBe(true);
    expect((await pixels(page)).colors).toBeGreaterThan(20);
  });
}

test('all four views draw the same scene differently', async ({ page }) => {
  await open(page);
  await scene(page, 'Hydraulic Press').click();
  await simulate(page, 3.2);
  await button(page, 'Pause').click();
  const seen: number[][] = [];
  for (const [i, view] of VIEWS.entries()) {
    await button(page, view).click();
    await expect(button(page, view)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#legend')).toBeVisible({ visible: i > 0 });
    await shot(page, `view-${i + 1}`);
    const { data, colors } = await pixels(page);
    expect(colors).toBeGreaterThan(20);
    for (const other of seen) {
      const changed = data.reduce((n, v, k) => n + (Math.abs(v - other[k]!) > 24 ? 1 : 0), 0);
      expect(changed).toBeGreaterThan(1000);
    }
    seen.push(data);
  }
  await page.waitForTimeout(400);
  expect((await state(page)).telemetry.maxVonMises).toBeGreaterThan(50);
});

test('paint adds particles and the eraser removes them', async ({ page }) => {
  await open(page);
  await scene(page, 'Sandbox').click();
  let before = (await state(page)).count;
  for (const [i, material] of ['Water', 'Sand', 'Lava', 'Snow', 'Jelly'].entries()) {
    await button(page, material).click();
    const x = [2, 4, 12, 14, 8][i]!;
    await drag(page, [x, 6.5], [x + 0.6, 6.5], material === 'Jelly' ? 120 : 500);
    const { count } = await state(page);
    expect(count, material).toBeGreaterThan(before);
    before = count;
  }
  await shot(page, 'tool-paint');
  await button(page, 'Eraser').click();
  await drag(page, [6, 2], [10, 2.6], 200);
  expect((await state(page)).count).toBeLessThan(before);
  expect((await state(page)).bad).toBe(0);
});

test('a sling shot launches in the drag direction', async ({ page }) => {
  await open(page);
  await scene(page, 'Sandbox').click();
  for (const shape of ['Snowball', 'Jelly block', 'Water bomb']) {
    await tool(page, 'Sling').click();
    await button(page, shape).click();
    const before = (await state(page)).count;
    await page.mouse.move(...(await point(page, 2.5, 5)));
    await page.mouse.down();
    await page.mouse.move(...(await point(page, 5.5, 5.8)), { steps: 6 });
    await page.waitForTimeout(80);
    if (shape === 'Snowball') await shot(page, 'tool-sling-aim');
    await page.mouse.up();
    const launched = await page.evaluate((from) => {
      const { particles: s } = window.chronos!.sim;
      return { count: s.count, vx: s.vx[from]! };
    }, before);
    expect(launched.count, shape).toBeGreaterThan(before);
    expect(launched.vx, shape).toBeGreaterThan(5);
    await simulate(page, 0.5);
  }
  await shot(page, 'tool-sling-hit');
  expect((await state(page)).bad).toBe(0);
});

test('a shockwave adds energy and stays stable', async ({ page }) => {
  await open(page);
  await scene(page, 'Dam Break').click();
  await simulate(page, 3);
  await tool(page, 'Blast').click();
  const before = (await state(page)).energy;
  await page.mouse.click(...(await point(page, 9, 1.4)));
  const after = (await state(page)).energy;
  expect(after).toBeGreaterThan(before + 50);
  await simulate(page, 0.12);
  await shot(page, 'tool-blast');
  for (let i = 0; i < 6; i++) await page.mouse.click(...(await point(page, 3 + 2 * i, 1)));
  await simulate(page, 1);
  const s = await state(page);
  expect(s.bad).toBe(0);
  expect(s.rescued).toBe(0);
});

test('the vortex lifts water and a drawn wall is solid until erased', async ({ page }) => {
  await open(page);
  await scene(page, 'Dam Break').click();
  await simulate(page, 2);
  await tool(page, 'Vortex').click();
  const high = () =>
    page.evaluate(() => {
      const s = window.chronos!.sim.particles;
      let n = 0;
      for (let p = 0; p < s.count; p++) if (s.py[p]! > 4) n++;
      return n;
    });
  const before = await high();
  await page.mouse.move(...(await point(page, 5, 4.6)));
  await page.mouse.down();
  await simulate(page, 1.5);
  await shot(page, 'tool-vortex');
  expect(await high()).toBeGreaterThan(before + 100);
  await page.mouse.up();

  await tool(page, 'Wall').click();
  const solid = () => page.evaluate(() => window.chronos!.sim.solid.reduce((a, b) => a + b, 0));
  await drag(page, [3, 6], [9, 7]);
  const drawn = await solid();
  expect(drawn).toBeGreaterThan(50);
  await button(page, 'Erase').click();
  await drag(page, [3, 6], [9, 7]);
  expect(await solid()).toBeLessThan(drawn * 0.1);
});

test('time, gravity, machines and budget respond', async ({ page }) => {
  await open(page);
  const time = async () => (await state(page)).time;

  await page.keyboard.press('Space');
  await expect(button(page, 'Play')).toBeVisible();
  const paused = await time();
  await page.waitForTimeout(300);
  expect(await time()).toBe(paused);
  await button(page, 'Step').click();
  expect((await time()) - paused).toBeCloseTo(1 / 60, 5);
  await button(page, '0.25×').click();
  await expect(button(page, 'Pause')).toBeVisible();
  await page.waitForTimeout(900);
  expect((await state(page)).telemetry.speed).toBeLessThan(0.35);
  await button(page, '1×').click();

  for (const [name, x, y] of [['Moon', 0, -1.62], ['Zero-G', 0, 0], ['Sideways →', 9.81, 0], ['Inverted ↑', 0, 9.81], ['Earth ↓', 0, -9.81]] as const) {
    await button(page, name).click();
    expect(await page.evaluate(() => [window.chronos!.sim.gravityX, window.chronos!.sim.gravityY])).toEqual([x, y]);
  }

  await button(page, 'Press').click();
  await expect(button(page, 'Press')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Paddle wheel').click();
  await simulate(page, 1.5);
  await shot(page, 'machines');
  expect(await page.evaluate(() => window.chronos!.sim.piston.y)).toBeLessThan(8);

  await page.getByLabel('Particle budget').selectOption('4000');
  const small = (await state(page)).count;
  await page.getByLabel('Particle budget').selectOption('12000');
  expect((await state(page)).count).toBeGreaterThan(small * 1.4);
  await simulate(page, 0.5);
  expect((await state(page)).bad).toBe(0);
  await button(page, 'Clear').click();
  expect((await state(page)).count).toBe(0);
  await button(page, 'Reset').click();
  expect((await state(page)).count).toBeGreaterThan(1000);
});

test('Save PNG downloads a real picture', async ({ page }) => {
  await open(page);
  await simulate(page, 0.5);
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Save PNG').click()]);
  expect(download.suggestedFilename()).toBe('chronos-mpm-tower-smash.png');
  const file = readFileSync(await download.path());
  expect(file.subarray(1, 4).toString()).toBe('PNG');
  expect(file.length).toBeGreaterThan(30_000);
});

test('the page fits a phone and a finger can paint', async ({ browser }, info) => {
  const context = await browser.newContext({ baseURL: info.project.use.baseURL!, viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await scene(page, 'Sandbox').click();
  const before = (await state(page)).count;
  const [x, y] = await point(page, 3, 6);
  const client = await context.newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await simulate(page, 0.3);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect((await state(page)).count).toBeGreaterThan(before);
  await page.screenshot({ path: join(SHOTS, 'phone.png'), fullPage: true });
  await context.close();
});

test('holds 60 FPS at full simulation speed', async ({ page }) => {
  test.skip(!!process.env.GITHUB_ACTIONS, 'CI has no GPU');
  await open(page);
  await scene(page, 'Dam Break').click();
  await page.waitForTimeout(3000);
  const { telemetry: t } = await state(page);
  console.log(`      ${t.fps.toFixed(1)} FPS, ${t.substepMs.toFixed(2)} ms per substep, ${t.particles} particles, ${t.speed.toFixed(2)}x speed`);
  expect(t.fps).toBeGreaterThan(55);
});
