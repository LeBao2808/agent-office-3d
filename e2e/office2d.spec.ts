import { expect, test, type Page } from '@playwright/test';

const BRIDGE = 'http://localhost:4318';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

type Positions = Record<string, { x: number; y: number; station: string | null; activity: string; carrying: boolean; visits: string[] }>;

/** CI browsers render without a GPU; backdrop blur dominates frame time there. */
async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.addStyleTag({ content: '* { backdrop-filter: none !important; }' });
}

const positions = (page: Page) => page.evaluate(() => window.__agentOffice.positions()) as Promise<Positions>;

async function waitForStation(page: Page, id: string, station: string, timeout = 20_000): Promise<void> {
  await expect
    .poll(async () => {
      const p = (await positions(page))?.[id];
      return p && p.station === station && p.activity !== 'walk' ? station : `${p?.station}/${p?.activity}`;
    }, { timeout })
    .toBe(station);
}

test('2D office renders the floor plan with every agent seated', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/?view=2d&mode=demo');
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.locator('canvas.office2d')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-view', '2d');
  await expect(page.locator('.label2d .agent-label')).toHaveCount(7);
  // The 3D renderer was never created.
  await expect(page.locator('#stage > canvas:not(.office2d)')).toHaveCount(0);

  const p = await positions(page);
  expect(p.claude.station).toBe('claudeDesk');
  expect(p.explore.station).toBe('desk:explore');
  expect(p.explore.activity).toBe('sit');

  // Something is actually drawn.
  const lit = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('canvas.office2d')!;
    const ctx = c.getContext('2d')!;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 150) n++;
    return n;
  });
  expect(lit).toBeGreaterThan(200);
  await page.screenshot({ path: 'screenshots/07-2d-idle.png' });
  expect(errors).toEqual([]);
});

test('in 2D, agents walk to Claude for the brief and then to the room their tool lives in', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/?view=2d&mode=demo');
  await expect(page.locator('canvas.office2d')).toBeVisible();
  await page.fill('#prompt-input', 'Thêm trang giỏ hàng cho shop');
  await page.click('#run-btn');

  // A visitor brings the prompt in through the lobby.
  await expect(page.locator('.label2d [data-visitor="true"]')).toHaveCount(1);
  // Explore is dispatched first: it walks to Claude's office…
  await expect.poll(async () => (await positions(page)).explore.station, { timeout: 15_000 }).toBe('brief');
  await expect.poll(async () => (await positions(page)).explore.activity).toBe('walk');
  await page.screenshot({ path: 'screenshots/08-2d-walking.png' });
  // …then into the archive to Glob/Grep/Read, and back to Claude to report.
  await expect
    .poll(async () => (await positions(page)).explore.visits.join(' → '), { timeout: 45_000 })
    .toMatch(/brief → archive.* → brief/);
  await page.screenshot({ path: 'screenshots/09-2d-report.png' });

  await page.click('#skip-btn');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'done');
  expect(errors).toEqual([]);
});

test('switching between 3D and 2D keeps the office state', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/?mode=demo');
  await expect(page.locator('body')).toHaveAttribute('data-view', '3d');
  await page.selectOption('#speed', '4');
  await page.fill('#prompt-input', 'Sửa lỗi đăng nhập');
  await page.click('#run-btn');
  await expect(page.locator('.log-item.kind-dispatch').first()).toBeVisible({ timeout: 15_000 });

  await page.click('.view-switch [data-view="2d"]');
  await expect(page.locator('canvas.office2d')).toBeVisible();
  await expect(page.locator('#stage > canvas:not(.office2d)')).toBeHidden();
  expect(page.url()).toContain('view=2d');
  // Every 2D label shows the same status as the roster (i.e. the state carried over).
  const mismatches = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.roster-item')].filter((li) => {
      const label = document.querySelector<HTMLElement>(`.label2d .agent-label[data-agent="${li.dataset.agent}"]`);
      return label?.dataset.status !== li.dataset.status;
    }).length,
  );
  expect(mismatches).toBe(0);

  await page.click('.view-switch [data-view="3d"]');
  await expect(page.locator('canvas.office2d')).toBeHidden();
  await expect(page.locator('#stage > canvas:not(.office2d)')).toBeVisible();

  // The choice is remembered.
  await page.click('.view-switch [data-view="2d"]');
  await page.goto('/?mode=demo');
  await expect(page.locator('body')).toHaveAttribute('data-view', '2d');
  expect(errors).toEqual([]);
});

test('clicking a person in 2D follows them with the camera', async ({ page }) => {
  await open(page, '/?view=2d&mode=demo');
  await expect(page.locator('canvas.office2d')).toBeVisible();
  await page.click('.roster-item[data-agent="plan"]');
  await expect(page.locator('.label2d .agent-label[data-agent="plan"]')).toHaveClass(/focused/);
  await page.waitForTimeout(1200);
  const box = await page.locator('.label2d .agent-label[data-agent="plan"] .name').boundingBox();
  const vp = page.viewportSize()!;
  // Followed agent ends up near the middle of the free area between the panels.
  expect(Math.abs(box!.x + box!.width / 2 - vp.width / 2)).toBeLessThan(200);
  await page.screenshot({ path: 'screenshots/10-2d-follow.png' });
  await page.click('#home-btn');
  await expect(page.locator('.label2d .agent-label[data-agent="plan"]')).not.toHaveClass(/focused/);
});

test('2D live mode: a real sub-agent walks to the archive to grep', async ({ page, request }) => {
  await request.post(`${BRIDGE}/api/clear`);
  await open(page, `${BRIDGE}/?view=2d`);
  await expect(page.locator('#live-bar')).toHaveAttribute('data-conn', 'live');
  const post = (data: Record<string, unknown>) => request.post(`${BRIDGE}/hook`, { data: { session_id: 'walk-1', cwd: '/repo', ...data } });
  await post({ hook_event_name: 'UserPromptSubmit', prompt: 'Find the tracker' });
  await post({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'u1', tool_input: { subagent_type: 'Explore', description: 'Find tracker' } });
  await post({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' });
  await post({ hook_event_name: 'PreToolUse', agent_id: 'a1', agent_type: 'Explore', tool_name: 'Grep', tool_input: { pattern: 'class LiveTracker' } });
  await waitForStation(page, 'explore', 'archive', 30_000);
  await expect(page.locator('.label2d .agent-label[data-agent="explore"] .bubble')).toHaveText('Grep(class LiveTracker)');

  await post({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run the test suite' } });
  await waitForStation(page, 'claude', 'qa', 30_000);
  await page.screenshot({ path: 'screenshots/11-2d-live.png' });

  // Reload: everyone is placed where they belong straight away.
  await page.reload();
  await expect(page.locator('canvas.office2d')).toBeVisible();
  await expect.poll(async () => (await positions(page))?.explore.station).toBe('archive');
});
