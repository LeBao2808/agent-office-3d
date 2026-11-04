import { describe, expect, it } from 'vitest';
import { describeTool, fileChange, type HookEvent } from '../src/live/events';
import { LiveHub } from '../src/live/hub';
import { LiveTracker, preferredDesk, taskNotification, TRAVEL_MS } from '../src/live/tracker';
import realSession from './fixtures/real-session.json';

let seq = 0;
function ev(partial: Partial<HookEvent> & { hook_event_name: string }, ts = 1000 + seq * 100): HookEvent {
  seq++;
  return { seq, ts, session_id: 's1', cwd: '/home/me/shop', ...partial };
}

/** A realistic session: prompt → Claude reads → spawns Explore → Explore greps → done. */
function exploreSession(): HookEvent[] {
  seq = 0;
  return [
    ev({ hook_event_name: 'SessionStart', source: 'startup' }),
    ev({ hook_event_name: 'UserPromptSubmit', prompt: 'Add a cart page' }),
    ev({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/home/me/shop/src/app.ts' }, tool_use_id: 't1' }),
    ev({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_use_id: 't1' }),
    ev({
      hook_event_name: 'PreToolUse',
      tool_name: 'Agent',
      tool_input: { subagent_type: 'Explore', description: 'Find cart code', prompt: '…' },
      tool_use_id: 't2',
    }),
    ev({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' }),
    ev({ hook_event_name: 'PreToolUse', agent_id: 'a1', agent_type: 'Explore', tool_name: 'Grep', tool_input: { pattern: 'cart' } }),
    ev({ hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'Found 3 files' }),
    ev({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_use_id: 't2', tool_response: { status: 'completed', agentId: 'a1' } }),
    ev({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: '/home/me/shop/src/cart.ts', content: 'export {}' } }),
    ev({ hook_event_name: 'Stop', last_assistant_message: 'Cart page added.' }),
  ];
}

describe('describeTool', () => {
  it('summarises common tools', () => {
    expect(describeTool('Read', { file_path: 'C:\\repo\\src\\main.ts' })).toBe('Read(main.ts)');
    expect(describeTool('Bash', { command: 'npm test', description: 'Run tests' })).toBe('Bash(Run tests)');
    expect(describeTool('Grep', { pattern: 'TODO' })).toBe('Grep(TODO)');
    expect(describeTool('WebFetch', { url: 'https://docs.example.com/a' })).toBe('WebFetch(docs.example.com)');
    expect(describeTool('Agent', { subagent_type: 'Plan', description: 'Design it' })).toBe('Agent(Plan: Design it)');
    expect(describeTool('mcp__github__create_issue', { title: 'Bug' })).toBe('github·create_issue(Bug)');
    expect(describeTool('TodoWrite', {})).toBe('TodoWrite');
  });

  it('truncates long arguments', () => {
    expect(describeTool('Bash', { command: 'x'.repeat(200) }).length).toBeLessThan(60);
  });

  it('extracts code from file-writing tools only', () => {
    expect(fileChange('Write', { file_path: 'a.ts', content: 'hi' })).toEqual({ path: 'a.ts', content: 'hi', op: 'write' });
    expect(fileChange('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' })).toEqual({ path: 'a.ts', content: 'b', op: 'edit' });
    expect(fileChange('Read', { file_path: 'a.ts' })).toBeNull();
  });
});

describe('LiveTracker', () => {
  it('follows a full orchestrator → sub-agent round trip', () => {
    const t = new LiveTracker('s1');
    const actions = exploreSession().flatMap((e) => t.apply(e));

    expect(t.project).toBe('shop');
    expect(t.lastPrompt).toBe('Add a cart page');
    expect(t.instances).toHaveLength(1);
    const [inst] = t.instances;
    expect(inst).toMatchObject({ type: 'Explore', desk: 'explore', agentId: 'a1', tools: 1, failed: false });
    expect(inst.end).not.toBeNull();
    expect(t.active()).toHaveLength(0);
    expect(t.toolCalls).toBe(4); // Read, Agent, Grep, Write
    expect(t.files.get('/home/me/shop/src/cart.ts')?.content).toBe('export {}');
    expect(t.claudeStatus).toBe('done');

    const logs = actions.flatMap((a) => (a.kind === 'log' ? [a.entry] : []));
    expect(logs.map((l) => l.kind)).toEqual([
      'notice',
      'user',
      'tool',
      'dispatch',
      'tool',
      'result',
      'report',
      'tool',
      'summary',
    ]);
    // The sub-agent's Grep is attributed to the Explore desk, not to Claude.
    expect(logs[4]).toMatchObject({ agent: 'explore', text: 'Grep(cart)' });
    expect(actions).toContainEqual({ kind: 'name', agent: 'explore', name: 'Explore' });
  });

  it('flies a packet out on dispatch and back on stop', () => {
    const t = new LiveTracker('s1');
    const events = exploreSession();
    events.slice(0, 5).forEach((e) => t.apply(e));
    const dispatchTs = events[4].ts;
    expect(t.packets(dispatchTs + TRAVEL_MS / 2)).toEqual([{ agent: 'explore', direction: 'out', progress: 0.5 }]);
    expect(t.packets(dispatchTs + TRAVEL_MS * 2)).toEqual([]);
    expect(t.activeDesks()).toEqual(new Set(['explore']));

    events.slice(5, 8).forEach((e) => t.apply(e));
    const stopTs = events[7].ts;
    expect(t.packets(stopTs + 1)).toContainEqual(expect.objectContaining({ agent: 'explore', direction: 'back' }));
  });

  it('stacks parallel copies of one type at one desk and seats other types elsewhere', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    const spawn = (id: string, type: string) => [
      ev({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: type, description: id }, tool_use_id: `u-${id}` }),
      ev({ hook_event_name: 'SubagentStart', agent_id: id, agent_type: type }),
    ];
    const actions = [...spawn('e1', 'Explore'), ...spawn('e2', 'Explore'), ...spawn('x1', 'my-custom-agent')].flatMap((e) =>
      t.apply(e),
    );
    expect(t.instances.map((i) => i.desk)).toEqual(['explore', 'explore', 'general']);
    expect(actions).toContainEqual({ kind: 'name', agent: 'explore', name: 'Explore ×2' });
    expect(actions).toContainEqual({ kind: 'name', agent: 'general', name: 'my-custom-agent' });

    // One Explore finishes: the desk is still busy and the label drops back.
    const out = t.apply(ev({ hook_event_name: 'SubagentStop', agent_id: 'e1', agent_type: 'Explore' }));
    expect(out).toContainEqual({ kind: 'name', agent: 'explore', name: 'Explore' });
    expect(out).toContainEqual(expect.objectContaining({ kind: 'status', agent: 'explore', status: 'working' }));
  });

  it('uses a free desk when the preferred one is taken by another type', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    t.apply(ev({ hook_event_name: 'SubagentStart', agent_id: 'a', agent_type: 'code-explorer' }));
    t.apply(ev({ hook_event_name: 'SubagentStart', agent_id: 'b', agent_type: 'Explore' }));
    const [a, b] = t.instances;
    expect(a.desk).toBe('explore');
    expect(b.desk).not.toBe('explore');
  });

  it('seats a sub-agent whose dispatch it never saw (hooks installed mid-run)', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    t.apply(ev({ hook_event_name: 'PreToolUse', agent_id: 'zz', agent_type: 'Plan', tool_name: 'Read', tool_input: { file_path: 'x.md' } }));
    expect(t.instances).toHaveLength(1);
    expect(t.instances[0]).toMatchObject({ desk: 'plan', type: 'Plan', tools: 1 });
  });

  it('marks a failed Agent call and frees the desk', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    t.apply(ev({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'Plan' }, tool_use_id: 'p' }));
    const out = t.apply(ev({ hook_event_name: 'PostToolUseFailure', tool_name: 'Agent', tool_use_id: 'p', error: 'Interrupted' }));
    expect(t.instances[0].failed).toBe(true);
    expect(t.active()).toHaveLength(0);
    expect(out).toContainEqual(expect.objectContaining({ kind: 'log', entry: expect.objectContaining({ kind: 'error' }) }));
  });

  it('keeps background agents running until SubagentStop', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    t.apply(ev({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'Explore', run_in_background: true }, tool_use_id: 'bg' }));
    t.apply(ev({ hook_event_name: 'SubagentStart', agent_id: 'bg1', agent_type: 'Explore' }));
    t.apply(ev({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_use_id: 'bg', tool_response: { status: 'async_launched', agentId: 'bg1' } }));
    expect(t.active()).toHaveLength(1);
    t.apply(ev({ hook_event_name: 'SubagentStop', agent_id: 'bg1', agent_type: 'Explore' }));
    expect(t.active()).toHaveLength(0);
  });

  it('shows permission prompts on Claude', () => {
    seq = 0;
    const t = new LiveTracker('s1');
    const out = t.apply(ev({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' }));
    expect(out).toContainEqual({ kind: 'status', agent: 'claude', status: 'assigned', text: '⏳ Chờ bạn cấp quyền' });
  });

  it('records history so a session can be replayed', () => {
    const t = new LiveTracker('s1');
    const actions = exploreSession().flatMap((e) => t.apply(e));
    expect(t.history).toEqual(actions);
  });

  it('maps agent types to desks', () => {
    expect(preferredDesk('Explore')).toBe('explore');
    expect(preferredDesk('Plan')).toBe('plan');
    expect(preferredDesk('general-purpose')).toBe('general');
    expect(preferredDesk('claude-code-guide')).toBe('guide');
    expect(preferredDesk('security-reviewer')).toBe('review');
    expect(preferredDesk('test-runner')).toBe('test');
    expect(preferredDesk('zebra')).toBeNull();
  });
});

describe('recorded Claude Code session', () => {
  // Captured from a real `claude -p` run (paths scrubbed): the Explore agent runs in the
  // background, Claude stops while it works, then a <task-notification> wakes it up.
  const events = realSession as HookEvent[];

  it('replays without misattributing anything', () => {
    const t = new LiveTracker('real-session-1');
    const actions = events.flatMap((e) => t.apply(e));
    const logs = actions.flatMap((a) => (a.kind === 'log' ? [a.entry] : []));

    expect(t.instances).toHaveLength(1);
    expect(t.instances[0]).toMatchObject({ type: 'Explore', desk: 'explore', agentId: 'ad93e669077ed2740', tools: 1 });
    expect(t.instances[0].end).not.toBeNull();
    // Only the real prompt counts as the user's; the task notification is a report.
    expect(logs.filter((l) => l.kind === 'user')).toHaveLength(1);
    expect(t.lastPrompt).toMatch(/^Use the Explore subagent/);
    expect(logs.find((l) => l.agent === 'explore' && l.kind === 'tool')?.text).toBe('Grep(class LiveTracker)');
    expect(t.ended).toBe(true);
  });

  it('does not call Claude done while a background agent is still running', () => {
    const t = new LiveTracker('real-session-1');
    const firstStop = events.findIndex((e) => e.hook_event_name === 'Stop');
    const out = events.slice(0, firstStop + 1).flatMap((e) => t.apply(e));
    expect(t.active()).toHaveLength(1);
    expect(t.claudeStatus).toBe('idle');
    expect(out.at(-2)).toMatchObject({ kind: 'status', agent: 'claude', text: '⏳ Chờ 1 sub-agent chạy nền' });
  });

  it('parses task notifications', () => {
    expect(taskNotification('hello')).toBeNull();
    expect(taskNotification('<task-notification>\n<task-id>x1</task-id>\n<summary>Agent "A" finished</summary>\n</task-notification>')).toEqual({
      taskId: 'x1',
      toolUseId: undefined,
      summary: 'Agent "A" finished',
    });
  });
});

describe('LiveHub', () => {
  it('follows the most recently active session until the user picks one', () => {
    const hub = new LiveHub();
    let n = 0;
    const e = (session_id: string, hook_event_name = 'UserPromptSubmit'): HookEvent => ({ seq: ++n, ts: n * 10, session_id, hook_event_name, prompt: session_id });

    expect(hub.ingest(e('A'))?.switched).toBe(true);
    expect(hub.selected).toBe('A');
    expect(hub.ingest(e('B'))?.switched).toBe(true);
    expect(hub.selected).toBe('B');

    hub.select('A');
    expect(hub.follow).toBe(false);
    expect(hub.ingest(e('B'))?.switched).toBe(false);
    expect(hub.selected).toBe('A');

    hub.select(null);
    expect(hub.follow).toBe(true);
    expect(hub.selected).toBe('B');
    expect(hub.list().map((t) => t.sessionId)).toEqual(['B', 'A']);
  });

  it('ignores duplicates replayed from the backlog', () => {
    const hub = new LiveHub();
    const e: HookEvent = { seq: 5, ts: 1, session_id: 'A', hook_event_name: 'Stop' };
    expect(hub.ingest(e)).not.toBeNull();
    expect(hub.ingest(e)).toBeNull();
    hub.reset();
    expect(hub.ingest(e)).not.toBeNull();
  });
});
