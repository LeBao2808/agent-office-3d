import type { Plan, Task, ToolStep } from './planner';

/** Sim-seconds a delegation packet takes to fly between desks. */
export const TRAVEL = 0.9;
const THINK_STEP = 0.7;

export interface ScheduledTask {
  task: Task;
  dispatchAt: number;
  start: number;
  end: number;
  reportAt: number;
  stepStarts: number[];
}

export type SimEvent =
  | { t: number; kind: 'think'; text: string }
  | { t: number; kind: 'dispatch'; task: Task }
  | { t: number; kind: 'task-start'; task: Task }
  | { t: number; kind: 'tool'; task: Task; step: ToolStep; index: number }
  | { t: number; kind: 'task-end'; task: Task }
  | { t: number; kind: 'report'; task: Task }
  | { t: number; kind: 'summary'; text: string }
  | { t: number; kind: 'complete' };

export interface Packet {
  taskId: string;
  agent: Task['agent'];
  direction: 'out' | 'back';
  /** 0..1 along the arc. */
  progress: number;
}

export function buildSchedule(plan: Plan): ScheduledTask[] {
  const thinkEnd = plan.thinking.length * THINK_STEP;
  const byId = new Map<string, ScheduledTask>();
  const result: ScheduledTask[] = [];
  // Agents are single-threaded: a task waits for its agent's previous task to report back.
  const agentFree = new Map<string, number>();

  for (const task of plan.tasks) {
    const depsDone = task.deps.map((d) => {
      const dep = byId.get(d);
      if (!dep) throw new Error(`Task ${task.id} depends on unknown or later task ${d}`);
      return dep.reportAt;
    });
    const dispatchAt = Math.max(thinkEnd, agentFree.get(task.agent) ?? 0, ...depsDone);
    const start = dispatchAt + TRAVEL;
    const stepStarts: number[] = [];
    let t = start;
    for (const s of task.steps) {
      stepStarts.push(t);
      t += s.duration;
    }
    const scheduled = { task, dispatchAt, start, end: t, reportAt: t + TRAVEL, stepStarts };
    agentFree.set(task.agent, scheduled.reportAt);
    byId.set(task.id, scheduled);
    result.push(scheduled);
  }
  return result;
}

export function buildEvents(plan: Plan, schedule: ScheduledTask[]): SimEvent[] {
  const events: SimEvent[] = plan.thinking.map((text, i) => ({ t: i * THINK_STEP, kind: 'think' as const, text }));
  for (const s of schedule) {
    events.push({ t: s.dispatchAt, kind: 'dispatch', task: s.task });
    events.push({ t: s.start, kind: 'task-start', task: s.task });
    s.task.steps.forEach((step, index) => events.push({ t: s.stepStarts[index], kind: 'tool', task: s.task, step, index }));
    events.push({ t: s.end, kind: 'task-end', task: s.task });
    events.push({ t: s.reportAt, kind: 'report', task: s.task });
  }
  const last = Math.max(0, ...schedule.map((s) => s.reportAt));
  events.push({ t: last + 0.4, kind: 'summary', text: plan.summary });
  events.push({ t: last + 1.6, kind: 'complete' });
  // Stable sort keeps same-time events in insertion order (dispatch before start, etc).
  return events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i).map(({ e }) => e);
}

export class Engine {
  readonly schedule: ScheduledTask[];
  readonly events: SimEvent[];
  readonly duration: number;
  time = 0;
  speed = 1;
  paused = false;
  private cursor = 0;

  constructor(readonly plan: Plan) {
    this.schedule = buildSchedule(plan);
    this.events = buildEvents(plan, this.schedule);
    this.duration = this.events[this.events.length - 1].t;
  }

  get done(): boolean {
    return this.cursor >= this.events.length;
  }

  get progress(): number {
    return this.duration === 0 ? 1 : this.time / this.duration;
  }

  /** Advance by real seconds; returns events that fired during this step. */
  update(dt: number): SimEvent[] {
    if (this.paused || this.done) return [];
    this.time = Math.min(this.time + dt * this.speed, this.duration);
    const fired: SimEvent[] = [];
    while (this.cursor < this.events.length && this.events[this.cursor].t <= this.time) {
      fired.push(this.events[this.cursor++]);
    }
    return fired;
  }

  /** Jump to the end, returning every remaining event. */
  finish(): SimEvent[] {
    this.time = this.duration;
    const rest = this.events.slice(this.cursor);
    this.cursor = this.events.length;
    return rest;
  }

  packets(time = this.time): Packet[] {
    const out: Packet[] = [];
    for (const s of this.schedule) {
      if (time >= s.dispatchAt && time < s.start) {
        out.push({ taskId: s.task.id, agent: s.task.agent, direction: 'out', progress: (time - s.dispatchAt) / TRAVEL });
      } else if (time >= s.end && time < s.reportAt) {
        out.push({ taskId: s.task.id, agent: s.task.agent, direction: 'back', progress: (time - s.end) / TRAVEL });
      }
    }
    return out;
  }

  /** How much of a generated file is written at the given time (0..1), or null if not started. */
  fileProgress(path: string, time = this.time): number | null {
    for (const s of this.schedule) {
      const i = s.task.steps.findIndex((st) => st.file === path);
      if (i >= 0) {
        const start = s.stepStarts[i];
        if (time < start) return null;
        return Math.min(1, (time - start) / s.task.steps[i].duration);
      }
    }
    return null;
  }
}
