import type { AgentId } from './sim/agents';
import type { AgentStatus } from './scene/avatar';

export interface FlowPacket {
  agent: AgentId;
  direction: 'out' | 'back';
  /** 0..1 along the way. */
  progress: number;
}

/** Screen area (px) not covered by UI panels, where the office should be framed. */
export interface ViewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What main.ts drives; implemented by the 3D scene and the 2D floor plan. */
export interface OfficeView {
  onAgentClick: (id: AgentId | null) => void;
  setStatus(id: AgentId, status: AgentStatus, text?: string): void;
  setName(id: AgentId, name: string): void;
  setThinking(on: boolean): void;
  updateFlow(active: Set<AgentId>, packets: FlowPacket[]): void;
  focusAgent(id: AgentId | null): void;
  resetView(): void;
  setViewRect(rect: ViewRect): void;
  setAutoRotate(on: boolean): void;
  /** You submitted a prompt. */
  userPrompt(): void;
  /** Jump straight to the current state (no walking or flying), e.g. after replaying history. */
  settle(): void;
  setVisible(on: boolean): void;
  render(elapsed: number, dt: number): void;
}

export type ViewKind = '3d' | '2d';
