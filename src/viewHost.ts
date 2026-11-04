import { ALL_AGENTS, type AgentId } from './sim/agents';
import type { AgentStatus } from './scene/avatar';
import type { FlowPacket, OfficeView, ViewKind, ViewRect } from './view';

/**
 * Owns the 3D and 2D offices (each created on first use), remembers the office state, and
 * replays it into whichever view becomes visible.
 */
export class ViewHost implements OfficeView {
  onAgentClick: (id: AgentId | null) => void = () => {};
  private readonly views: Partial<Record<ViewKind, OfficeView>> = {};
  private readonly statuses = new Map<AgentId, { status: AgentStatus; text: string }>();
  private readonly names = new Map<AgentId, string>();
  private thinking = false;
  private focused: AgentId | null = null;
  private rect: ViewRect | null = null;
  private autoRotate = true;
  private current!: OfficeView;

  constructor(
    private readonly factories: Record<ViewKind, () => OfficeView>,
    public kind: ViewKind,
  ) {
    for (const a of ALL_AGENTS) this.statuses.set(a.id, { status: 'idle', text: '' });
    this.current = this.ensure(kind);
    this.current.setVisible(true);
  }

  get view(): OfficeView {
    return this.current;
  }

  /** A view if it has been created (for tests). */
  peek(kind: ViewKind): OfficeView | undefined {
    return this.views[kind];
  }

  statusOf(id: AgentId): AgentStatus {
    return this.statuses.get(id)?.status ?? 'idle';
  }

  private ensure(kind: ViewKind): OfficeView {
    let v = this.views[kind];
    if (!v) {
      v = this.factories[kind]();
      v.onAgentClick = (id) => this.onAgentClick(id);
      this.views[kind] = v;
    }
    return v;
  }

  switchTo(kind: ViewKind): void {
    if (kind === this.kind) return;
    this.current.setVisible(false);
    this.kind = kind;
    this.current = this.ensure(kind);
    this.current.setVisible(true);
    const v = this.current;
    for (const [id, name] of this.names) v.setName(id, name);
    for (const [id, s] of this.statuses) v.setStatus(id, s.status, s.text);
    v.setThinking(this.thinking);
    if (this.rect) v.setViewRect(this.rect);
    v.setAutoRotate(this.autoRotate);
    v.focusAgent(this.focused);
    v.settle();
  }

  setStatus(id: AgentId, status: AgentStatus, text?: string): void {
    const prev = this.statuses.get(id);
    this.statuses.set(id, { status, text: text ?? prev?.text ?? '' });
    this.current.setStatus(id, status, text);
  }

  setName(id: AgentId, name: string): void {
    this.names.set(id, name);
    this.current.setName(id, name);
  }

  setThinking(on: boolean): void {
    this.thinking = on;
    this.current.setThinking(on);
  }

  updateFlow(active: Set<AgentId>, packets: FlowPacket[]): void {
    this.current.updateFlow(active, packets);
  }

  focusAgent(id: AgentId | null): void {
    this.focused = id;
    this.current.focusAgent(id);
  }

  resetView(): void {
    this.focused = null;
    this.current.resetView();
  }

  setViewRect(rect: ViewRect): void {
    this.rect = rect;
    this.current.setViewRect(rect);
  }

  setAutoRotate(on: boolean): void {
    this.autoRotate = on;
    this.current.setAutoRotate(on);
  }

  userPrompt(): void {
    this.current.userPrompt();
  }

  settle(): void {
    this.current.settle();
  }

  setVisible(on: boolean): void {
    this.current.setVisible(on);
  }

  render(elapsed: number, dt: number): void {
    this.current.render(elapsed, dt);
  }
}
