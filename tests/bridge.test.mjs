import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBridge, slimEvent } from '../bridge/server.mjs';
import { hookUrl, withOurHooks, withoutOurHooks } from '../bin/agent-office-3d.mjs';

describe('slimEvent', () => {
  it('keeps useful fields and drops bulky tool output', () => {
    const ev = slimEvent({
      session_id: 's',
      hook_event_name: 'PostToolUse',
      transcript_path: '/secret/path.jsonl',
      tool_name: 'Read',
      tool_input: { file_path: 'a.ts' },
      tool_response: { file: { content: 'x'.repeat(100_000) }, status: 'ok' },
    });
    expect(ev).toEqual({
      session_id: 's',
      hook_event_name: 'PostToolUse',
      tool_name: 'Read',
      tool_input: { file_path: 'a.ts' },
      tool_response: { status: 'ok' },
    });
  });

  it('clips huge strings', () => {
    const ev = slimEvent({ session_id: 's', hook_event_name: 'PreToolUse', tool_input: { content: 'y'.repeat(50_000) } });
    expect(ev.tool_input.content.length).toBeLessThan(17_000);
  });
});

describe('bridge HTTP server', () => {
  let bridge;
  let base;
  beforeAll(async () => {
    bridge = createBridge();
    await new Promise((r) => bridge.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${bridge.server.address().port}`;
  });
  afterAll(() => {
    bridge.server.closeAllConnections?.();
    bridge.server.close();
  });

  it('accepts hook posts with an empty 200 and streams them over SSE', async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle) => {
      while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
    };
    await readUntil('event: backlog');

    const post = await fetch(`${base}/hook?src=agent-office-3d`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session_id: 'abc', hook_event_name: 'UserPromptSubmit', prompt: 'hello' }),
    });
    expect(post.status).toBe(200);
    expect(await post.text()).toBe('');

    await readUntil('"prompt":"hello"');
    expect(text).toContain('event: hook');
    expect(bridge.events.at(-1)).toMatchObject({ seq: 1, session_id: 'abc', prompt: 'hello' });
    ctrl.abort();
  });

  it('reports health and ignores malformed payloads', async () => {
    const bad = await fetch(`${base}/hook`, { method: 'POST', body: 'not json' });
    expect(bad.status).toBe(200);
    const health = await (await fetch(`${base}/api/health`)).json();
    expect(health).toMatchObject({ ok: true, name: 'agent-office-3d' });
  });

  it('rejects non-loopback Host headers (DNS rebinding)', async () => {
    const { request } = await import('node:http');
    const status = await new Promise((resolve) => {
      const req = request(`${base}/api/health`, { headers: { host: 'evil.example.com' } }, (res) => resolve(res.statusCode));
      req.end();
    });
    expect(status).toBe(403);
  });
});

describe('install / uninstall', () => {
  const existing = {
    model: 'opus',
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-guard.sh' }] }],
    },
  };

  it('adds an async forwarder hook for every event without touching other settings', () => {
    const next = withOurHooks(existing, 4317, { forwarder: '/home/me/.claude/agent-office-3d/forward.mjs' });
    expect(next.model).toBe('opus');
    expect(next.hooks.PreToolUse).toHaveLength(2);
    expect(next.hooks.PreToolUse[0].hooks[0].command).toBe('my-guard.sh');
    expect(next.hooks.PreToolUse[1]).toEqual({
      matcher: '*',
      hooks: [
        {
          type: 'command',
          command: 'node',
          args: ['/home/me/.claude/agent-office-3d/forward.mjs', hookUrl(4317)],
          async: true,
          timeout: 5,
        },
      ],
    });
    expect(next.hooks.SubagentStart[0].matcher).toBeUndefined();
    expect(Object.keys(next.hooks)).toEqual(
      expect.arrayContaining(['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'SubagentStop', 'Stop', 'SessionEnd']),
    );
    expect(existing.hooks.PreToolUse).toHaveLength(1); // input not mutated
  });

  it('can install direct http hooks instead', () => {
    const next = withOurHooks({}, 4317, { transport: 'http' });
    expect(next.hooks.Stop[0].hooks[0]).toEqual({ type: 'http', url: hookUrl(4317), timeout: 2 });
    expect(next.hooks.Stop[0].hooks[1].asyncRewake).toBe(true);
  });

  it('is idempotent and fully reversible, whichever transport was used', () => {
    const twice = withOurHooks(withOurHooks(existing, 4317, { transport: 'http' }), 5000);
    expect(twice.hooks.PreToolUse).toHaveLength(2);
    expect(twice.hooks.PreToolUse[1].hooks[0].args[1]).toBe(hookUrl(5000));
    expect(withoutOurHooks(twice)).toEqual(existing);
    expect(withoutOurHooks(withOurHooks({}, 4317))).toEqual({});
  });

  it('forwards stdin to the bridge and exits 0 even when nothing listens', async () => {
    const { spawnSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const script = fileURLToPath(new URL('../bridge/forward.mjs', import.meta.url));
    const dead = spawnSync(process.execPath, [script, 'http://127.0.0.1:9/hook'], { input: '{}', encoding: 'utf8' });
    expect(dead.status).toBe(0);
    expect(dead.stdout + dead.stderr).toBe('');
  });
});
