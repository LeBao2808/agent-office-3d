import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Mailroom, REPLY_GRACE_MS, SPECIES, deliveryText } from '../bridge/mail.mjs';
import { createBridge, writeAllowed } from '../bridge/server.mjs';
import { withOurHooks, withoutOurHooks } from '../bin/agent-office-3d.mjs';

describe('Mailroom', () => {
  it('gives each session a distinct character, stable per id', () => {
    const m = new Mailroom();
    const chars = ['a', 'b', 'c', 'd', 'e'].map((id) => m.characterOf(id));
    expect(new Set(chars).size).toBe(5);
    expect(chars.every((c) => SPECIES.includes(c))).toBe(true);
    expect(m.characterOf('c')).toBe(chars[2]);
  });

  it('queues, delivers, and relays the reply back to the sending session', () => {
    const m = new Mailroom();
    m.observe({ session_id: 'A', hook_event_name: 'SessionStart', cwd: '/x/web' }, 0);
    m.observe({ session_id: 'B', hook_event_name: 'SessionStart', cwd: '/x/api' }, 0);
    const msg = m.send({ from: 'A', to: 'B', kind: 'test', text: ' chạy test ' }, 10);
    expect(msg).toMatchObject({ status: 'queued', text: 'chạy test', wantReply: true });
    expect(m.pending('B')).toBe(true);
    expect(m.take('B', 100).map((x) => x.id)).toEqual([msg.id]);
    expect(msg.status).toBe('delivered');

    // The Stop of the turn that was already running when the message arrived is not the reply.
    expect(m.observe({ session_id: 'B', hook_event_name: 'Stop', last_assistant_message: 'old' }, 100 + REPLY_GRACE_MS - 1)).toEqual([]);

    const changed = m.observe({ session_id: 'B', hook_event_name: 'Stop', last_assistant_message: '12 tests pass' }, 5000);
    expect(msg).toMatchObject({ status: 'replied', reply: '12 tests pass' });
    const relay = changed.find((x) => x.id !== msg.id);
    expect(relay).toMatchObject({ from: 'B', to: 'A', kind: 'reply', text: '12 tests pass', wantReply: false, replyTo: msg.id });

    // A's answer to the relay ends the exchange: nothing is sent back to B.
    m.take('A', 6000);
    const after = m.observe({ session_id: 'A', hook_event_name: 'Stop', last_assistant_message: 'ok' }, 9000);
    expect(after.map((x) => x.status)).toEqual(['done']);
    expect(m.messages).toHaveLength(2);
  });

  it('rejects bad messages', () => {
    const m = new Mailroom();
    m.characterOf('A');
    expect(() => m.send({ from: 'user', to: 'A', text: '  ' })).toThrow(/trống/);
    expect(() => m.send({ from: 'user', to: 'Z', text: 'hi' })).toThrow(/phiên nhận/);
    expect(() => m.send({ from: 'A', to: 'A', text: 'hi' })).toThrow(/khác nhau/);
    expect(m.send({ from: 'user', to: 'A', text: 'hi', kind: 'weird' }).kind).toBe('chat');
  });

  it('lets a newer watcher supersede an older one', () => {
    const m = new Mailroom();
    const woken = [];
    expect(m.checkIn('A', '002', 0)).toBe(true);
    m.watchers.get('A').waiting.add((r) => woken.push(r));
    expect(m.isListening('A', 1)).toBe(true);
    expect(m.checkIn('A', '003', 5)).toBe(true);
    expect(woken).toEqual(['superseded']);
    expect(m.checkIn('A', '002', 6)).toBe(false);
  });

  it('explains to the receiving session who wrote and how to answer', () => {
    const m = new Mailroom();
    m.observe({ session_id: 'A', hook_event_name: 'SessionStart', cwd: 'D:\\Project\\shop' }, 0);
    m.characterOf('B');
    const msg = m.send({ from: 'A', to: 'B', kind: 'review', text: 'Review PR #4' }, 0);
    const text = deliveryText([msg], { roster: m.roster(), sendScript: '/h/send.mjs' });
    expect(text).toContain(`Review từ phiên ${m.characterOf('A')} · shop (session A)`);
    expect(text).toContain('Review PR #4');
    expect(text).toContain('tự động được gửi lại');
    expect(text).toContain('node "/h/send.mjs" --from B --to');
  });
});

describe('message API guards', () => {
  it('only accepts JSON from loopback origins', () => {
    expect(writeAllowed({ 'content-type': 'application/json' })).toBe(true);
    expect(writeAllowed({ 'content-type': 'application/json', origin: 'http://localhost:4317' })).toBe(true);
    expect(writeAllowed({ 'content-type': 'text/plain' })).toBe(false);
    expect(writeAllowed({ 'content-type': 'application/json', origin: 'https://evil.example' })).toBe(false);
    expect(writeAllowed({ 'content-type': 'application/json', origin: 'null' })).toBe(false);
  });
});

describe('install', () => {
  it('adds an asyncRewake inbox watcher on SessionStart and Stop, and removes it again', () => {
    const s = withOurHooks({}, 4317, { forwarder: '/f.mjs', inbox: '/i.mjs' });
    const stop = s.hooks.Stop[0].hooks;
    expect(stop).toHaveLength(2);
    expect(stop[1]).toMatchObject({ command: 'node', args: ['/i.mjs', 'http://127.0.0.1:4317/hook?src=agent-office-3d'], asyncRewake: true });
    expect(s.hooks.SessionStart[0].hooks).toHaveLength(2);
    expect(s.hooks.PreToolUse[0].hooks).toHaveLength(1);
    expect(withOurHooks({}, 4317, { messaging: false }).hooks.Stop[0].hooks).toHaveLength(1);
    expect(withoutOurHooks(s)).toEqual({});
  });
});

describe('inbox over HTTP', () => {
  let bridge;
  let base;
  const hookUrl = () => `${base}/hook?src=agent-office-3d`;
  const hook = (body) =>
    fetch(hookUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const message = (body, headers = {}) =>
    fetch(`${base}/api/messages`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  beforeAll(async () => {
    bridge = createBridge({ sendScript: '/h/send.mjs' });
    await new Promise((r) => bridge.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${bridge.server.address().port}`;
  });
  afterAll(() => {
    bridge.server.closeAllConnections?.();
    bridge.server.close();
  });

  it('tags events with the session character', async () => {
    await hook({ session_id: 'S1', hook_event_name: 'SessionStart', cwd: '/p/one' });
    expect(bridge.events.at(-1).character).toBe(bridge.mail.characterOf('S1'));
    const roster = await (await fetch(`${base}/api/sessions`)).json();
    expect(roster.sessions[0]).toMatchObject({ session_id: 'S1', cwd: '/p/one', listening: false });
  });

  it('refuses cross-site and malformed sends', async () => {
    expect((await message({ from: 'user', to: 'S1', text: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    const plain = await fetch(`${base}/api/messages`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    expect(plain.status).toBe(403);
    expect((await message({ from: 'user', to: 'nobody', text: 'x' })).status).toBe(400);
  });

  it('wakes a waiting long-poll when a message arrives', async () => {
    const poll = fetch(`${base}/api/inbox?session=S1&token=001&wait=5`);
    await new Promise((r) => setTimeout(r, 100));
    expect(bridge.mail.isListening('S1')).toBe(true);
    const sent = await message({ from: 'user', to: 'S1', kind: 'dev', text: 'Thêm nút xoá' });
    expect(sent.status).toBe(201);
    const res = await poll;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toContain('Việc dev từ người dùng');
    expect(body.text).toContain('Thêm nút xoá');
    expect(bridge.mail.messages.at(-1).status).toBe('delivered');
  });

  it('runs the real inbox hook: exits 2 with the message on stderr', async () => {
    await hook({ session_id: 'S2', hook_event_name: 'SessionStart', cwd: '/p/two' });
    const child = spawn(process.execPath, [fileURLToPath(new URL('../bridge/inbox.mjs', import.meta.url)), hookUrl()], {
      env: { ...process.env, AGENT_OFFICE_INBOX_DIR: mkdtempSync(join(tmpdir(), 'aoi-')) },
    });
    let stderr = '';
    child.stderr.on('data', (c) => (stderr += c));
    child.stdin.end(JSON.stringify({ session_id: 'S2', hook_event_name: 'Stop' }));
    const exit = new Promise((r) => child.on('exit', r));
    for (let i = 0; i < 50 && !bridge.mail.isListening('S2'); i++) await new Promise((r) => setTimeout(r, 100));
    expect(bridge.mail.isListening('S2')).toBe(true);
    await message({ from: 'S1', to: 'S2', kind: 'test', text: 'Chạy npm test giúp mình' });
    expect(await exit).toBe(2);
    expect(stderr).toContain('Chạy npm test giúp mình');
    expect(stderr).toContain('(session S1)');
  });
});

describe('delivery timing', () => {
  it('holds mail while the session is mid-turn and releases it at Stop', () => {
    const m = new Mailroom();
    m.observe({ session_id: 'B', hook_event_name: 'SessionStart' }, 0);
    m.observe({ session_id: 'B', hook_event_name: 'UserPromptSubmit', prompt: 'x' }, 1);
    const msg = m.send({ from: 'user', to: 'B', text: 'ping' }, 2);
    expect(m.pending('B')).toBe(false);
    expect(m.take('B', 3)).toEqual([]);
    // The Stop of the unrelated turn must not count as the reply.
    m.observe({ session_id: 'B', hook_event_name: 'Stop', last_assistant_message: 'READY' }, 5000);
    expect(msg.status).toBe('queued');
    expect(m.pending('B')).toBe(true);
    expect(m.take('B', 5001)).toHaveLength(1);
    m.observe({ session_id: 'B', hook_event_name: 'Stop', last_assistant_message: 'PONG' }, 9000);
    expect(msg).toMatchObject({ status: 'replied', reply: 'PONG' });
  });
});
