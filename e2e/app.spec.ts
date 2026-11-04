import { expect, test, type Page } from '@playwright/test';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

async function waitForScene(page: Page) {
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.locator('#stage canvas')).toBeVisible();
}

test('renders the 3D office with every agent', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await waitForScene(page);
  await expect(page.locator('.roster-item')).toHaveCount(7);
  await expect(page.locator('.agent-label')).toHaveCount(7);
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'idle');

  // The WebGL canvas actually draws something (not a blank frame). Read back via a real
  // screenshot, since the WebGL drawing buffer is not preserved.
  const shot = (await page.locator('#stage canvas').screenshot()).toString('base64');
  const lit = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 40;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 64, 40);
    const d = ctx.getImageData(0, 0, 64, 40).data;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) bright++;
    return bright;
  }, shot);
  expect(lit).toBeGreaterThan(20);

  await page.screenshot({ path: 'screenshots/01-idle.png' });
  expect(errors).toEqual([]);
});

test('typing a prompt runs the full delegation pipeline', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await waitForScene(page);
  await page.selectOption('#speed', '4');
  await page.fill('#prompt-input', 'Thêm trang giỏ hàng cho shop');
  await page.click('#run-btn');

  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect(page.locator('.log-item.kind-dispatch').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.timeline')).toBeVisible();

  // Mid-run: an agent is working and a bubble shows its tool call.
  await expect(page.locator('.agent-label[data-status="working"] .bubble.show').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'screenshots/02-running.png' });

  // Code panel switches on and types out the generated file.
  await expect(page.locator('.tab[data-tab="code"]')).toHaveClass(/active/, { timeout: 30_000 });
  // Either generated file may be on screen depending on frame timing; both mention the function.
  await expect(page.locator('#code-view pre')).toContainText('trangGioHang', { timeout: 15_000 });
  await page.screenshot({ path: 'screenshots/03-coding.png' });

  await expect(page.locator('#status')).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
  await page.click('.file-tab[data-path="src/features/trang-gio-hang.ts"]');
  await expect(page.locator('#code-view pre')).toContainText('export function trangGioHang(');

  await page.click('.tab[data-tab="log"]');
  for (const agent of ['explore', 'plan', 'general', 'review', 'test']) {
    await expect(page.locator('.log-item.kind-dispatch', { hasText: `Giao cho ${agent}` }).first()).toBeAttached();
  }
  await expect(page.locator('.log-item.kind-summary')).toContainText('Hoàn tất');
  const phases = await page.locator('.tl-bar').evaluateAll((bars) => bars.map((b) => (b as HTMLElement).dataset.phase));
  expect(phases.length).toBeGreaterThanOrEqual(5);
  expect(new Set(phases)).toEqual(new Set(['done']));
  await page.screenshot({ path: 'screenshots/04-done.png' });
  expect(errors).toEqual([]);
});

test('a bug prompt adds a fix round, and skip jumps to the end', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await waitForScene(page);
  await page.click('.chip >> text=Sửa lỗi login');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect(page.locator('.tl-bar[data-task="fix"]')).toBeAttached();
  await expect(page.locator('.tl-bar[data-task="retest"]')).toBeAttached();
  await page.click('#skip-btn');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'done');
  await expect(page.locator('.log-item.kind-result', { hasText: '6 passed' })).toBeAttached();
  await page.click('.tab[data-tab="code"]');
  await expect(page.locator('#code-view pre')).toContainText('Guard thêm sau góp ý');
  expect(errors).toEqual([]);
});

test('selecting an agent focuses the camera on it', async ({ page }) => {
  await page.goto('/');
  await waitForScene(page);
  const before = await page.evaluate(() => (window as any).__agentOffice && true);
  expect(before).toBe(true);
  await page.click('.roster-item[data-agent="review"]');
  await expect(page.locator('.roster-item[data-agent="review"]')).toHaveClass(/focused/);
  await expect(page.locator('.agent-label[data-agent="review"]')).toHaveClass(/focused/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'screenshots/05-focus.png' });
  await page.click('#home-btn');
  await expect(page.locator('.roster-item.focused')).toHaveCount(0);
});

test('fits a phone screen without horizontal scroll', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?prompt=dark%20mode&speed=4');
  await waitForScene(page);
  await expect(page.locator('#prompt-bar')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'screenshots/06-mobile.png' });
  expect(errors).toEqual([]);
});
