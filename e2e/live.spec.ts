import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const realSession = JSON.parse(readFileSync(new URL('../tests/fixtures/real-session.json', import.meta.url), 'utf8')) as unknown[];

const BRIDGE = 'http://localhost:4318';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

type Payload = Record<string, unknown>;

/** Post hook payloads exactly as Claude Code would. */
async function send(request: APIRequestContext, session: string, events: Payload[]): Promise<void> {
  for (const e of events) {
    const { seq: _seq, ts: _ts, ...payload } = e;
    const res = await request.post(`${BRIDGE}/hook?src=agent-office-3d`, { data: { ...payload, session_id: session } });
    expect(res.status()).toBe(200);
  }
}

test.beforeEach(async ({ request }) => {
  await request.post(`${BRIDGE}/api/clear`);
});

test('live mode mirrors a real Claude Code session', async ({ page, request }) => {
  const errors = trackErrors(page);
  await page.goto(BRIDGE);
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(page.locator('#live-bar')).toHaveAttribute('data-conn', 'live');
  await expect(page.locator('#live-title')).toContainText('đang chờ Claude Code');
  await expect(page.locator('#live-help')).toBeVisible();
  await expect(page.locator('#prompt-bar')).toBeHidden();

  const events = realSession as Payload[];
  const dispatchIdx = events.findIndex((e) => e.tool_name === 'Agent');
  // Prompt + dispatch + SubagentStart + the Explore agent's Grep call.
  await send(request, 'live-1', [...events.slice(0, dispatchIdx + 2), events[dispatchIdx + 4]]);

  await expect(page.locator('#live-help')).toBeHidden();
  await expect(page.locator('#live-title')).toContainText('Use the Explore subagent');
  await expect(page.locator('.agent-label[data-agent="explore"] .name')).toHaveText('Explore');
  await expect(page.locator('.agent-label[data-agent="explore"] .bubble')).toHaveText('Grep(class LiveTracker)');
  await expect(page.locator('.roster-item[data-agent="explore"]')).toHaveAttribute('data-status', 'working');
  await expect(page.locator('.log-item.kind-dispatch')).toContainText('Giao cho Explore');
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect(page.locator('.tl-bar[data-phase="active"]')).toHaveCount(1);
  await page.screenshot({ path: 'screenshots/05-live-working.png' });

  // Claude writes a file: the code panel shows it.
  await send(request, 'live-1', [
    {
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_use_id: 'w1',
      tool_input: { file_path: '/repo/src/cart.ts', content: 'export const cart: string[] = [];\n' },
    },
  ]);
  await page.click('.tab[data-tab="code"]');
  await expect(page.locator('.file-tab')).toHaveText(['cart.ts']);
  await expect(page.locator('#code-view')).toContainText('export const cart');
  await page.click('.tab[data-tab="log"]');

  // The rest of the recorded session: SubagentStop, task notification, Stop, SessionEnd.
  await send(request, 'live-1', events.slice(dispatchIdx + 5));
  await expect(page.locator('.tl-bar[data-phase="done"]')).toHaveCount(1);
  await expect(page.locator('.log-item.kind-user')).toHaveCount(1);
  await expect(page.locator('.log-item.kind-report').first()).toBeVisible();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'done');
  await expect(page.locator('.stats')).toContainText('1Task');
  await page.screenshot({ path: 'screenshots/06-live-done.png' });

  // A reload rebuilds the same office from the bridge backlog.
  await page.reload();
  await expect(page.locator('.agent-label[data-agent="explore"] .name')).toHaveText('Explore');
  await expect(page.locator('.log-item.kind-dispatch')).toHaveCount(1);
  await expect(page.locator('.tl-bar')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('follows the newest session and lets you pin one', async ({ page, request }) => {
  await page.goto(BRIDGE);
  await expect(page.locator('#live-bar')).toHaveAttribute('data-conn', 'live');
  await send(request, 'sess-a', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Task A', cwd: '/work/alpha' }]);
  await expect(page.locator('#live-title')).toContainText('Task A');
  await send(request, 'sess-b', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Task B', cwd: '/work/beta' }]);
  await expect(page.locator('#live-title')).toContainText('Task B');
  await expect(page.locator('#session-select option')).toHaveCount(3);

  await page.selectOption('#session-select', 'sess-a');
  await expect(page.locator('#live-title')).toContainText('Task A');
  await send(request, 'sess-b', [{ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/work/beta/x.ts' } }]);
  await page.waitForTimeout(300);
  await expect(page.locator('#live-title')).toContainText('Task A');
  await expect(page.locator('.log-item.kind-tool')).toHaveCount(0);

  await page.selectOption('#session-select', '');
  await expect(page.locator('#live-title')).toContainText('Task B');
  await expect(page.locator('.log-item.kind-tool')).toHaveCount(1);
});

test('switching to demo mode still runs the scripted simulation', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(BRIDGE);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await page.click('.mode-switch [data-mode="demo"]');
  await expect(page.locator('#prompt-bar')).toBeVisible();
  await expect(page.locator('#live-bar')).toBeHidden();
  await page.selectOption('#speed', '4');
  await page.fill('#prompt-input', 'Thêm dark mode');
  await page.click('#run-btn');
  await expect(page.locator('.log-item.kind-dispatch').first()).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toContain('mode=demo');
  expect(errors).toEqual([]);
});

test('without a bridge, live mode says how to start one', async ({ page }) => {
  await page.goto('http://localhost:4173/?mode=live');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(page.locator('#live-bar')).toHaveAttribute('data-conn', 'offline');
  await expect(page.locator('#live-title')).toContainText('Chưa kết nối được bridge');
});
