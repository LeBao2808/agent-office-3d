export type AgentId = 'claude' | 'explore' | 'plan' | 'general' | 'review' | 'test' | 'guide';

export type ToolName =
  | 'Agent'
  | 'TodoWrite'
  | 'Read'
  | 'Grep'
  | 'Glob'
  | 'Edit'
  | 'Write'
  | 'Bash'
  | 'WebFetch';

export interface AgentDef {
  id: AgentId;
  name: string;
  role: string;
  color: number;
  tools: ToolName[];
}

export const ORCHESTRATOR: AgentDef = {
  id: 'claude',
  name: 'Claude',
  role: 'Orchestrator · lập kế hoạch & phân công',
  color: 0xd97757,
  tools: ['Agent', 'TodoWrite', 'Read'],
};

/** Sub-agents, in seating order around the orchestrator. */
export const SUB_AGENTS: AgentDef[] = [
  { id: 'explore', name: 'Explore', role: 'Tìm kiếm codebase', color: 0x4fc3f7, tools: ['Glob', 'Grep', 'Read'] },
  { id: 'plan', name: 'Plan', role: 'Kiến trúc sư', color: 0xb388ff, tools: ['Read', 'TodoWrite'] },
  { id: 'general', name: 'General', role: 'Viết code', color: 0x69f0ae, tools: ['Write', 'Edit', 'Bash'] },
  { id: 'review', name: 'Code Review', role: 'Soát lỗi', color: 0xffd54f, tools: ['Read', 'Grep'] },
  { id: 'test', name: 'Test Runner', role: 'Chạy kiểm thử', color: 0xff5c8a, tools: ['Bash', 'Read'] },
  { id: 'guide', name: 'Docs Guide', role: 'Tra cứu tài liệu', color: 0x80cbc4, tools: ['WebFetch', 'Read'] },
];

export const ALL_AGENTS: AgentDef[] = [ORCHESTRATOR, ...SUB_AGENTS];

export function agentById(id: AgentId): AgentDef {
  const def = ALL_AGENTS.find((a) => a.id === id);
  if (!def) throw new Error(`Unknown agent: ${id}`);
  return def;
}

export const TOOL_DURATION: Record<ToolName, number> = {
  Agent: 0.6,
  TodoWrite: 0.8,
  Read: 1.0,
  Grep: 1.0,
  Glob: 0.8,
  Edit: 1.4,
  Write: 2.4,
  Bash: 2.0,
  WebFetch: 1.6,
};
