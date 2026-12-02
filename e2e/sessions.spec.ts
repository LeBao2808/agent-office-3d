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

test('demo: sessions are chibi critters and can hand work to each other', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/?mode=demo&screen=sessions');
  await expect(page.locator('#sessions-room')).toBeVisible();
  await expect(page.locator('#stage')).toBeHidden();
  await expect(page.locator('.critter')).toHaveCount(4);
  await expect(page.locator('.critter[data-species="dino"] .critter-name')).toContainText('Khủng long');
  await expect(page.locator('.critter[data-species="chicken"] .critter-name')).toContainText('Gà');
  await expect(page.locator('.critter[data-species="fish"] .critter-name')).toContainText('Cá');

  // Dino sends a test job to the fish.
  await page.locator('.critter[data-species="dino"] [data-act="from"]').click();
  await page.locator('.critter[data-species="fish"] .critter-art').click();
  await expect(page.locator('.critter[data-species="dino"]')).toHaveAttribute('data-role', 'from');
  await expect(page.locator('.critter[data-species="fish"]')).toHaveAttribute('data-role', 'to');
  await page.locator('.kind-chip[data-kind="test"]').click();
  await expect(page.locator('#mail-text')).toHaveValue(/chạy test/);
  await page.locator('.mail-send').click();

  const item = page.locator('.mail-item').first();
  await expect(item).toContainText('Khủng long · shop-web → 🐟 Cá · mobile-app');
  await expect(item).toHaveAttribute('data-status', /queued|delivered/);
  await expect(page.locator('.critter[data-species="fish"]')).toHaveAttribute('data-state', 'working', { timeout: 5000 });
  await expect(item).toHaveAttribute('data-status', 'replied', { timeout: 8000 });
  await expect(item.locator('.mail-answer')).toContainText('42 test pass');
  // The answer is relayed back to the dino as its own message.
  await expect(page.locator('.mail-item[data-kind="reply"]')).toContainText('Cá · mobile-app → 🦖 Khủng long');
  await page.screenshot({ path: 'screenshots/20-sessions-demo.png' });

  // Back to the office.
  await page.locator('#sessions-btn').click();
  await expect(page.locator('#sessions-room')).toBeHidden();
  await expect(page.locator('#stage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('live: a message from the viewer reaches a waiting session and the reply comes back', async ({ page, request }) => {
  const errors = trackErrors(page);
  await request.post(`${BRIDGE}/api/clear`);
  const hook = (data: Record<string, unknown>) => request.post(`${BRIDGE}/hook?src=agent-office-3d`, { data });
  await hook({ session_id: 'sess-web', hook_event_name: 'SessionStart', cwd: 'D:/Project/shop-web', source: 'startup' });
  await hook({ session_id: 'sess-api', hook_event_name: 'SessionStart', cwd: 'D:/Project/api-server', source: 'startup' });
  await hook({ session_id: 'sess-web', hook_event_name: 'UserPromptSubmit', prompt: 'Thêm trang giỏ hàng' });
  await hook({ session_id: 'sess-web', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'src/Cart.tsx', old_string: 'a', new_string: 'b' } });

  await page.goto(`${BRIDGE}/?screen=sessions`);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(page.locator('.critter')).toHaveCount(2);
  const roster = (await (await request.get(`${BRIDGE}/api/sessions`)).json()) as { sessions: { session_id: string; character: string }[] };
  const charOf = (id: string) => roster.sessions.find((s) => s.session_id === id)!.character;
  const web = page.locator(`.critter[data-session="sess-web"]`);
  const api = page.locator(`.critter[data-session="sess-api"]`);
  await expect(web).toHaveAttribute('data-species', charOf('sess-web'));
  await expect(web).toHaveAttribute('data-state', 'working');
  await expect(web.locator('.critter-bubble')).toHaveText('Edit(Cart.tsx)');
  await expect(api.locator('.critter-ear')).toHaveText('📭 Chưa nghe');

  // The api session's inbox hook is waiting (what bridge/inbox.mjs does after each turn).
  // Like the real watcher: keep long-polling until mail arrives.
  const poll = (async () => {
    for (let i = 0; i < 6; i++) {
      const res = await request.get(`${BRIDGE}/api/inbox?session=sess-api&token=000000000000001-0000001&wait=15`, { timeout: 30_000 });
      if (res.status() !== 204) return res;
    }
    throw new Error('no mail');
  })();
  await expect(api).toHaveAttribute('data-listening', 'true');
  await expect(api.locator('.critter-ear')).toHaveText('📬 Nghe tin nhắn');

  await web.locator('[data-act="from"]').click();
  await api.locator('.critter-art').click();
  await page.locator('.kind-chip[data-kind="review"]').click();
  await page.locator('#mail-text').fill('Review API /orders giúp mình');
  await page.locator('.mail-send').click();

  const delivered = await poll;
  expect(delivered.status()).toBe(200);
  const body = (await delivered.json()) as { text: string };
  expect(body.text).toContain('Review từ phiên');
  expect(body.text).toContain('Review API /orders giúp mình');
  await expect(page.locator('.mail-item').first()).toHaveAttribute('data-status', 'delivered');

  // The api session works on it, then finishes its turn: its answer goes back to the web session.
  await page.waitForTimeout(1700);
  await hook({ session_id: 'sess-api', hook_event_name: 'Stop', last_assistant_message: 'API /orders ổn, thiếu validate quantity âm.' });
  await expect(page.locator('.mail-item').first()).toHaveAttribute('data-status', 'replied');
  await expect(page.locator('.mail-item').first().locator('.mail-answer')).toContainText('thiếu validate');
  const relay = page.locator('.mail-item[data-kind="reply"]');
  await expect(relay).toHaveAttribute('data-status', 'queued');
  await expect(web.locator('.critter-mailbox')).toHaveText('✉ 1');
  await page.screenshot({ path: 'screenshots/21-sessions-live.png' });

  // A cross-site page can't inject messages.
  const evil = await request.post(`${BRIDGE}/api/messages`, {
    headers: { origin: 'https://evil.example' },
    data: { from: 'user', to: 'sess-api', text: 'rm -rf /' },
  });
  expect(evil.status()).toBe(403);
  expect(errors).toEqual([]);
});
