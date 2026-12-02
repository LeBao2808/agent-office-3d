import type { AgentId } from '../sim/agents';
import type { AgentStatus } from '../scene/avatar';
import type { LogEntry } from '../ui/hud';
import { basename, describeTool, fileChange, type HookEvent, isAgentTool, truncate } from './events';

export type DeskId = Exclude<AgentId, 'claude'>;

/** Seating order used when a sub-agent type has no obvious desk. */
const DESK_ORDER: DeskId[] = ['general', 'explore', 'plan', 'review', 'test', 'guide'];

const DESK_HINTS: [RegExp, DeskId][] = [
  [/explor|search|find|locat/i, 'explore'],
  [/plan|architect|design/i, 'plan'],
  [/review|audit|secur|lint/i, 'review'],
  [/test|qa|verif/i, 'test'],
  [/guide|doc|research|web/i, 'guide'],
  [/general|claude|fork|default/i, 'general'],
];

export const TRAVEL_MS = 900;
const HISTORY_LIMIT = 4000;

export function preferredDesk(agentType: string): DeskId | null {
  return DESK_HINTS.find(([re]) => re.test(agentType))?.[1] ?? null;
}

export interface Instance {
  /** Claude Code's agent_id once SubagentStart arrives; until then the dispatching tool_use_id. */
  key: string;
  agentId: string | null;
  toolUseId: string | null;
  type: string;
  desk: DeskId;
  description: string;
  start: number;
  end: number | null;
  failed: boolean;
  tools: number;
}

export interface LivePacket {
  agent: DeskId;
  direction: 'out' | 'back';
  progress: number;
}

export type LiveAction =
  | { kind: 'status'; agent: AgentId; status: AgentStatus; text?: string }
  | { kind: 'thinking'; on: boolean }
  | { kind: 'name'; agent: DeskId; name: string }
  | { kind: 'log'; entry: LogEntry }
  | { kind: 'file'; path: string; content: string; op: 'write' | 'edit'; agent: AgentId };

export interface FileTouch {
  path: string;
  content: string;
  op: 'write' | 'edit';
  agent: AgentId;
  ts: number;
}

/** Folds one Claude Code session's hook events into office state. Pure: no DOM, no clock. */
export class LiveTracker {
  readonly instances: Instance[] = [];
  readonly files = new Map<string, FileTouch>();
  readonly deskNames = new Map<DeskId, string>();
  startTs = 0;
  lastTs = 0;
  cwd = '';
  lastPrompt = '';
  toolCalls = 0;
  ended = false;
  claudeStatus: AgentStatus = 'idle';
  /** The orchestrator's latest speech bubble (tool call, answer…). */
  claudeText = '';
  /** Character assigned by the bridge, if it sent one. */
  character: string | undefined;
  /** Every action emitted so far, so a viewer can rebuild the office when it switches sessions. */
  readonly history: LiveAction[] = [];
  private readonly packetLog: { agent: DeskId; direction: 'out' | 'back'; ts: number }[] = [];

  constructor(readonly sessionId: string) {}

  get project(): string {
    return this.cwd ? basename(this.cwd) : this.sessionId.slice(0, 8);
  }

  active(): Instance[] {
    return this.instances.filter((i) => i.end === null);
  }

  activeDesks(): Set<DeskId> {
    return new Set(this.active().map((i) => i.desk));
  }

  packets(now: number): LivePacket[] {
    const out: LivePacket[] = [];
    for (const p of this.packetLog) {
      const progress = (now - p.ts) / TRAVEL_MS;
      if (progress >= 0 && progress < 1) out.push({ agent: p.agent, direction: p.direction, progress });
    }
    return out;
  }

  apply(ev: HookEvent): LiveAction[] {
    if (!this.startTs) this.startTs = ev.ts;
    this.lastTs = Math.max(this.lastTs, ev.ts);
    if (ev.cwd && !this.cwd) this.cwd = ev.cwd;
    if (ev.character) this.character = ev.character;
    this.prunePackets(ev.ts);
    const actions = ev.agent_id ? this.applySubagent(ev) : this.applyMain(ev);
    this.history.push(...actions);
    if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT);
    return actions;
  }

  private t(ev: HookEvent): number {
    return (ev.ts - this.startTs) / 1000;
  }

  private log(ev: HookEvent, agent: AgentId, kind: LogEntry['kind'], text: string): LiveAction {
    return { kind: 'log', entry: { t: this.t(ev), agent, kind, text } };
  }

  private claude(status: AgentStatus, text?: string): LiveAction {
    this.claudeStatus = status;
    if (text !== undefined && (text || status !== 'thinking')) this.claudeText = text;
    return { kind: 'status', agent: 'claude', status, text };
  }

  private applyMain(ev: HookEvent): LiveAction[] {
    const out: LiveAction[] = [];
    const input = ev.tool_input ?? {};
    switch (ev.hook_event_name) {
      case 'SessionStart':
        this.ended = false;
        out.push(this.log(ev, 'claude', 'notice', `Session bắt đầu (${ev.source ?? 'startup'}) · ${this.project}`));
        out.push(this.claude('idle', 'Sẵn sàng nhận việc'));
        break;
      case 'UserPromptSubmit': {
        this.ended = false;
        const note = taskNotification(ev.prompt ?? '');
        if (note) {
          // Claude Code wakes the orchestrator when a background agent finishes; not a user message.
          const inst = this.findInstance(note.taskId, note.toolUseId);
          if (inst && inst.end === null) out.push(...this.finish(ev, inst, note.summary));
          out.push(this.log(ev, 'claude', 'report', note.summary || 'Sub-agent chạy nền đã xong'));
          out.push({ kind: 'thinking', on: true }, this.claude('thinking', 'Đọc kết quả sub-agent…'));
          break;
        }
        this.lastPrompt = ev.prompt ?? '';
        out.push(this.log(ev, 'claude', 'user', ev.prompt ?? ''));
        out.push({ kind: 'thinking', on: true }, this.claude('thinking', 'Đang suy nghĩ…'));
        break;
      }
      case 'PreToolUse': {
        this.toolCalls++;
        const name = ev.tool_name ?? '?';
        if (isAgentTool(name)) {
          const inst = this.dispatch(ev, String(input.subagent_type || 'general-purpose'), String(input.description ?? ''));
          out.push({ kind: 'thinking', on: false });
          out.push(...this.renameDesk(inst));
          out.push(this.claude('working', `Agent → ${inst.type}`));
          out.push({ kind: 'status', agent: inst.desk, status: 'assigned', text: `📨 ${truncate(inst.description, 40)}` });
          out.push(this.log(ev, 'claude', 'dispatch', `Giao cho ${inst.type}: ${inst.description}`));
        } else {
          const label = describeTool(name, input);
          out.push({ kind: 'thinking', on: false }, this.claude('working', label));
          out.push(this.log(ev, 'claude', 'tool', label));
          out.push(...this.fileAction(name, input, 'claude', ev.ts));
        }
        break;
      }
      case 'PostToolUse':
        if (isAgentTool(ev.tool_name) && ev.tool_response?.status === 'completed') {
          const inst = this.findInstance(ev.tool_response.agentId, ev.tool_use_id);
          if (inst && inst.end === null) out.push(...this.finish(ev, inst, ''));
        }
        out.push({ kind: 'thinking', on: true }, this.claude('thinking', ''));
        break;
      case 'PostToolUseFailure': {
        const label = describeTool(ev.tool_name ?? '?', input);
        out.push(this.log(ev, 'claude', 'error', `${label} thất bại: ${truncate(ev.error ?? '', 140)}`));
        if (isAgentTool(ev.tool_name)) {
          const inst = this.findInstance(undefined, ev.tool_use_id);
          if (inst && inst.end === null) out.push(...this.finish(ev, inst, ev.error ?? 'failed', true));
        }
        out.push(this.claude('thinking', ''));
        break;
      }
      case 'Notification':
        out.push(this.log(ev, 'claude', 'notice', ev.message ?? ev.notification_type ?? ''));
        if (ev.notification_type === 'permission_prompt') out.push(this.claude('assigned', '⏳ Chờ bạn cấp quyền'));
        break;
      case 'Stop': {
        const msg = ev.last_assistant_message ?? 'Xong';
        const waiting = this.active().length;
        out.push(
          { kind: 'thinking', on: false },
          waiting ? this.claude('idle', `⏳ Chờ ${waiting} sub-agent chạy nền`) : this.claude('done', truncate(msg, 90)),
        );
        out.push(this.log(ev, 'claude', 'summary', truncate(msg, 400)));
        break;
      }
      case 'SessionEnd':
        this.ended = true;
        for (const inst of this.active()) out.push(...this.finish(ev, inst, ''));
        out.push({ kind: 'thinking', on: false }, this.claude('idle', 'Session đã kết thúc'));
        out.push(this.log(ev, 'claude', 'notice', `Session kết thúc (${ev.reason ?? 'exit'})`));
        break;
    }
    return out;
  }

  private applySubagent(ev: HookEvent): LiveAction[] {
    const out: LiveAction[] = [];
    if (ev.hook_event_name === 'SubagentStart') {
      const inst = this.bind(ev);
      out.push(...this.renameDesk(inst));
      out.push({ kind: 'status', agent: inst.desk, status: 'working', text: truncate(inst.description || inst.type, 40) });
      return out;
    }
    const inst = this.findInstance(ev.agent_id) ?? this.bind(ev);
    const input = ev.tool_input ?? {};
    switch (ev.hook_event_name) {
      case 'PreToolUse': {
        this.toolCalls++;
        inst.tools++;
        const label = describeTool(ev.tool_name ?? '?', input);
        out.push({ kind: 'status', agent: inst.desk, status: 'working', text: label });
        out.push(this.log(ev, inst.desk, 'tool', label));
        out.push(...this.fileAction(ev.tool_name ?? '', input, inst.desk, ev.ts));
        break;
      }
      case 'PostToolUseFailure':
        out.push(this.log(ev, inst.desk, 'error', `${describeTool(ev.tool_name ?? '?', input)}: ${truncate(ev.error ?? '', 120)}`));
        break;
      case 'SubagentStop':
        if (inst.end === null) out.push(...this.finish(ev, inst, ev.last_assistant_message ?? ''));
        break;
    }
    return out;
  }

  /** The orchestrator called the Agent tool: seat a new instance and fly a packet out. */
  private dispatch(ev: HookEvent, type: string, description: string): Instance {
    const inst: Instance = {
      key: ev.tool_use_id ?? `dispatch-${ev.seq}`,
      agentId: null,
      toolUseId: ev.tool_use_id ?? null,
      type,
      desk: this.chooseDesk(type),
      description,
      start: ev.ts,
      end: null,
      failed: false,
      tools: 0,
    };
    this.instances.push(inst);
    this.packetLog.push({ agent: inst.desk, direction: 'out', ts: ev.ts });
    return inst;
  }

  /** Attach a subagent's agent_id to the oldest unbound dispatch of the same type. */
  private bind(ev: HookEvent): Instance {
    const type = ev.agent_type || 'general-purpose';
    const known = this.findInstance(ev.agent_id);
    if (known) return known;
    const pending =
      this.instances.find((i) => i.end === null && !i.agentId && i.type === type) ??
      this.instances.find((i) => i.end === null && !i.agentId);
    if (pending) {
      pending.agentId = ev.agent_id ?? null;
      if (pending.type !== type) pending.type = type;
      return pending;
    }
    // No dispatch seen (e.g. hooks installed mid-run): seat it now.
    const inst: Instance = {
      key: ev.agent_id ?? `agent-${ev.seq}`,
      agentId: ev.agent_id ?? null,
      toolUseId: null,
      type,
      desk: this.chooseDesk(type),
      description: '',
      start: ev.ts,
      end: null,
      failed: false,
      tools: 0,
    };
    this.instances.push(inst);
    return inst;
  }

  private findInstance(agentId?: string, toolUseId?: string): Instance | undefined {
    return this.instances.find((i) => (agentId && i.agentId === agentId) || (toolUseId && i.toolUseId === toolUseId));
  }

  private finish(ev: HookEvent, inst: Instance, result: string, failed = false): LiveAction[] {
    inst.end = ev.ts;
    inst.failed = failed;
    this.packetLog.push({ agent: inst.desk, direction: 'back', ts: ev.ts });
    const sibling = this.active().find((i) => i.desk === inst.desk);
    const stillBusy = !!sibling;
    const out: LiveAction[] = [
      ...(sibling ? this.renameDesk(sibling) : []),
      {
        kind: 'status',
        agent: inst.desk,
        status: stillBusy ? 'working' : 'done',
        text: failed ? '✗ Lỗi' : `✓ ${truncate(result || inst.description || 'Xong', 40)}`,
      },
      this.log(ev, inst.desk, failed ? 'error' : 'result', truncate(result || `${inst.type} xong`, 300)),
      this.log(ev, 'claude', 'report', `Nhận kết quả từ ${inst.type}${inst.description ? `: "${inst.description}"` : ''}`),
    ];
    return out;
  }

  private chooseDesk(type: string): DeskId {
    const busy = this.activeDesks();
    const want = preferredDesk(type);
    const sameType = this.active().find((i) => i.type === type);
    if (sameType) return sameType.desk; // stack parallel copies of one agent type at one desk
    if (want && (!busy.has(want) || this.deskNames.get(want) === type)) return want;
    // A desk last used by this type keeps continuity between runs.
    const familiar = DESK_ORDER.find((d) => !busy.has(d) && this.deskNames.get(d) === type);
    if (familiar) return familiar;
    const free = DESK_ORDER.find((d) => !busy.has(d) && !this.deskNames.has(d)) ?? DESK_ORDER.find((d) => !busy.has(d));
    return free ?? want ?? 'general';
  }

  private renameDesk(inst: Instance): LiveAction[] {
    const count = this.active().filter((i) => i.desk === inst.desk).length;
    const name = count > 1 ? `${inst.type} ×${count}` : inst.type;
    if (this.deskNames.get(inst.desk) === name) return [];
    this.deskNames.set(inst.desk, name);
    return [{ kind: 'name', agent: inst.desk, name }];
  }

  private fileAction(tool: string, input: Record<string, unknown>, agent: AgentId, ts: number): LiveAction[] {
    const change = fileChange(tool, input);
    if (!change) return [];
    this.files.set(change.path, { ...change, agent, ts });
    return [{ kind: 'file', ...change, agent }];
  }

  private prunePackets(now: number): void {
    while (this.packetLog.length && now - this.packetLog[0].ts > TRAVEL_MS * 4) this.packetLog.shift();
  }
}

/** Parse the `<task-notification>` Claude Code injects when a background agent stops. */
export function taskNotification(prompt: string): { taskId?: string; toolUseId?: string; summary: string } | null {
  if (!prompt.trimStart().startsWith('<task-notification>')) return null;
  const tag = (name: string) => {
    const start = prompt.indexOf(`<${name}>`);
    const end = prompt.indexOf(`</${name}>`, start);
    return start >= 0 && end > start ? prompt.slice(start + name.length + 2, end).trim() : undefined;
  };
  return { taskId: tag('task-id'), toolUseId: tag('tool-use-id'), summary: tag('summary') ?? '' };
}
