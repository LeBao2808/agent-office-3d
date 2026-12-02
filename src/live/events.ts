/** A Claude Code hook payload as relayed (and slimmed) by the bridge. */
export interface HookEvent {
  seq: number;
  /** Bridge receive time, ms since epoch. */
  ts: number;
  session_id: string;
  hook_event_name: string;
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_use_id?: string;
  tool_response?: { status?: string; agentId?: string; stderr?: string; stdout?: string; type?: string };
  error?: string;
  is_interrupt?: boolean;
  last_assistant_message?: string;
  message?: string;
  title?: string;
  notification_type?: string;
  source?: string;
  reason?: string;
  /** Chibi character the bridge assigned to this session (Sessions screen). */
  character?: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function truncate(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Short human label for a tool call, e.g. `Read(main.ts)`. */
export function describeTool(name: string, input: Record<string, unknown> = {}): string {
  const arg = (() => {
    switch (name) {
      case 'Read':
      case 'Write':
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
        return basename(str(input.file_path) || str(input.notebook_path));
      case 'Bash':
      case 'PowerShell':
        return str(input.description) || str(input.command);
      case 'Grep':
      case 'Glob':
        return str(input.pattern);
      case 'WebFetch':
        try {
          return new URL(str(input.url)).hostname;
        } catch {
          return str(input.url);
        }
      case 'WebSearch':
        return str(input.query);
      case 'Agent':
      case 'Task':
        return `${str(input.subagent_type) || 'general-purpose'}: ${str(input.description)}`;
      case 'TodoWrite':
        return Array.isArray(input.todos) ? `${input.todos.length} todos` : '';
      case 'Skill':
        return str(input.skill);
      default: {
        const first = Object.values(input).find((v) => typeof v === 'string');
        return str(first);
      }
    }
  })();
  const shortName = name.startsWith('mcp__') ? name.split('__').slice(1).join('·') : name;
  return arg ? `${shortName}(${truncate(arg, 48)})` : shortName;
}

export function isAgentTool(name: string | undefined): boolean {
  return name === 'Agent' || name === 'Task';
}

/** Code a file-writing tool call produced, for the code panel. */
export function fileChange(name: string, input: Record<string, unknown> = {}): { path: string; content: string; op: 'write' | 'edit' } | null {
  const path = str(input.file_path);
  if (!path) return null;
  if (name === 'Write') return { path, content: str(input.content), op: 'write' };
  if (name === 'Edit') return { path, content: str(input.new_string), op: 'edit' };
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const parts = input.edits.map((e) => str((e as Record<string, unknown>)?.new_string));
    return { path, content: parts.join('\n\n// …\n\n'), op: 'edit' };
  }
  return null;
}
