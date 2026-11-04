/**
 * Who walks where in the 2D office. Pure (no DOM): the view feeds it agent statuses and
 * renders the walkers it moves around.
 */
import type { AgentId } from '../sim/agents';
import type { AgentStatus } from '../scene/avatar';
import { type Slot, STATIONS, type StationId } from './layout';
import { officeGrid, type NavGrid, type Pt } from './nav';

export const WALK_SPEED = 190;
const CLAUDE_SPEED = 165;
/** Minimum time at a station before hopping to the next one, so quick tool switches don't jitter. */
const MIN_STAY = 1.1;
const ERRAND_DWELL = { brief: 1.4, report: 1.2 } as const;
const MAX_PENDING_VISITS = 2;
/** Tool calls often arrive in bursts; wait this long before setting off for a work errand. */
const SETTLE_DELAY = 0.3;

export type Activity = 'walk' | 'sit' | 'stand';

interface Errand {
  station: StationId;
  dwell: number;
  kind: 'brief' | 'report' | 'break' | 'visit' | 'work';
  /** Carry a document while walking to/from it. */
  carry?: 'out' | 'back';
  /** Sim time before which the errand may not start. */
  readyAt?: number;
}

export interface Walker {
  id: string;
  agent: AgentId | null;
  x: number;
  y: number;
  /** Direction faced, radians (0 = +x). */
  face: number;
  activity: Activity;
  /** Distance walked, drives the walk cycle. */
  stride: number;
  status: AgentStatus;
  /** Station the walker is heading to or standing at. */
  station: StationId | null;
  slot: Slot | null;
  path: Pt[];
  carrying: boolean;
  /** Seconds since arriving at the current station (0 while walking). */
  stay: number;
  errands: Errand[];
  intent: StationId;
  idleFor: number;
  nextBreak: number;
  seed: number;
  gone: boolean;
  /** Last stations arrived at, oldest first (for tests and debugging). */
  visits: StationId[];
}

const TOOL_RE = /^([A-Za-z][\w·-]*)(?:\((.*))?/s;
const TEST_RE = /\b(test|tests|spec|vitest|jest|pytest|playwright|e2e|lint|tsc|check|ctest|cargo test|go test)\b/i;

const BARE_TOOLS = new Set(['TodoWrite', 'Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'EnterPlanMode', 'ExitPlanMode']);

/** Does a status text describe a tool call (`Read(main.ts)`), rather than a task title or a thought? */
export function isToolCall(text: string): boolean {
  const t = text.trim();
  return /^[A-Za-z][\w·-]*\(/.test(t) || BARE_TOOLS.has(t);
}

/** Which room a tool call sends someone to. `null` means "stay at your own desk". */
export function stationForTool(text: string): StationId | null {
  const m = TOOL_RE.exec(text.trim());
  if (!m) return null;
  const [, tool, arg = ''] = m;
  switch (tool) {
    case 'Read':
    case 'Grep':
    case 'Glob':
    case 'LS':
    case 'NotebookRead':
      return 'archive';
    case 'Bash':
    case 'PowerShell':
      return TEST_RE.test(arg) ? 'qa' : 'server';
    case 'WebFetch':
    case 'WebSearch':
      return 'library';
    case 'TodoWrite':
    case 'EnterPlanMode':
    case 'ExitPlanMode':
      return 'meeting';
    default:
      return null;
  }
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export class OfficeSim {
  readonly walkers = new Map<string, Walker>();
  private readonly occupied = new Map<string, string>();
  private readonly random: () => number;
  private visitorCount = 0;
  private clock = 0;

  constructor(
    agents: AgentId[],
    private readonly grid: NavGrid = officeGrid(),
    seed = 7,
  ) {
    this.random = rng(seed);
    agents.forEach((id, i) => {
      const home = this.homeOf(id);
      const w: Walker = {
        id,
        agent: id,
        x: 0,
        y: 0,
        face: 0,
        activity: 'sit',
        stride: 0,
        status: 'idle',
        station: null,
        slot: null,
        path: [],
        carrying: false,
        stay: MIN_STAY,
        errands: [],
        intent: home,
        idleFor: 0,
        nextBreak: 14 + i * 5 + this.random() * 10,
        seed: i,
        gone: false,
        visits: [],
      };
      this.walkers.set(id, w);
      this.arriveInstantly(w, home);
    });
  }

  private homeOf(id: AgentId): StationId {
    return id === 'claude' ? 'claudeDesk' : `desk:${id}`;
  }

  /** Feed a status change (same calls the 3D scene receives). */
  setStatus(id: AgentId, status: AgentStatus, text?: string): void {
    const w = this.walkers.get(id);
    if (!w) return;
    const prev = w.status;
    w.status = status;
    if (status !== 'idle') {
      w.idleFor = 0;
      w.errands = w.errands.filter((e) => e.kind !== 'break');
    }
    const label = text ?? '';
    if (id === 'claude') {
      if (status === 'thinking') {
        // An empty bubble is "between tool calls": keep pacing wherever Claude is.
        if (label) w.intent = 'think';
      } else if (status === 'working') {
        const station = isToolCall(label) ? stationForTool(label) : null;
        if (station) this.queueVisit(w, station, 1);
        w.intent = station ?? 'claudeDesk';
      } else {
        w.intent = 'claudeDesk';
      }
      return;
    }
    const home = this.homeOf(id);
    if (status === 'assigned' && prev !== 'assigned') {
      if (!w.errands.some((e) => e.kind === 'brief')) w.errands.push({ station: 'brief', dwell: ERRAND_DWELL.brief, kind: 'brief', carry: 'back' });
      w.intent = home;
    } else if (status === 'working') {
      // A task title (no tool yet) keeps the current plan; a tool call sends them to its room.
      if (isToolCall(label)) {
        const station = stationForTool(label) ?? home;
        this.queueVisit(w, station, MAX_PENDING_VISITS);
        w.intent = station;
      }
    } else if (status === 'done' && prev !== 'done') {
      if (!w.errands.some((e) => e.kind === 'report')) w.errands.push({ station: 'brief', dwell: ERRAND_DWELL.report, kind: 'report', carry: 'out' });
      w.intent = home;
    } else if (status === 'idle') {
      w.intent = home;
    }
  }

  /**
   * Work happens faster than walking. Queue each room a tool needs so the walker still visits it
   * (briefly) instead of skipping it; keep only the most recent few so the lag stays bounded.
   */
  private queueVisit(w: Walker, station: StationId, maxPending: number): void {
    // Back to where we're standing before we even left (Read → Edit → Read): skip the round trip.
    if (station === w.station && !w.path.length && w.errands.every((e) => e.kind === 'work')) {
      w.errands = [];
      return;
    }
    const last = w.errands.at(-1)?.station ?? w.station;
    if (last === station) return;
    w.errands.push({ station, dwell: MIN_STAY, kind: 'work', readyAt: this.clock + SETTLE_DELAY });
    const pending = w.errands.filter((e, i) => e.kind === 'work' && i > 0);
    while (pending.length > maxPending) {
      const drop = pending.shift()!;
      w.errands.splice(w.errands.indexOf(drop), 1);
    }
  }

  /** You submitted a prompt: a visitor walks in and hands it to Claude. */
  userPrompt(): Walker | null {
    if ([...this.walkers.values()].filter((w) => !w.agent && !w.gone).length >= 2) return null;
    const id = `visitor-${++this.visitorCount}`;
    const w: Walker = {
      id,
      agent: null,
      x: 0,
      y: 0,
      face: 0,
      activity: 'stand',
      stride: 0,
      status: 'working',
      station: null,
      slot: null,
      path: [],
      carrying: true,
      stay: 0,
      errands: [
        { station: 'reception', dwell: 0.9, kind: 'visit', carry: 'out' },
        { station: 'brief', dwell: 1.8, kind: 'visit', carry: 'out' },
      ],
      intent: 'entrance',
      idleFor: 0,
      nextBreak: Infinity,
      seed: this.visitorCount,
      gone: false,
      visits: [],
    };
    this.walkers.set(id, w);
    this.arriveInstantly(w, 'entrance');
    w.stay = MIN_STAY;
    return w;
  }

  update(dt: number): void {
    this.clock += dt;
    for (const w of this.walkers.values()) this.step(w, dt);
    for (const [id, w] of this.walkers) {
      if (w.gone) {
        this.release(w);
        this.walkers.delete(id);
      }
    }
  }

  private step(w: Walker, dt: number): void {
    // Idle agents occasionally take a coffee or lounge break.
    if (w.agent && w.agent !== 'claude' && w.status === 'idle' && !w.errands.length) {
      w.idleFor += dt;
      if (w.idleFor > w.nextBreak && w.station === w.intent) {
        const r = this.random();
        w.errands.push({ station: r < 0.6 ? 'pantry' : 'lounge', dwell: 6 + this.random() * 8, kind: 'break' });
        w.idleFor = 0;
        w.nextBreak = 20 + this.random() * 25;
      }
    }

    const errand = w.errands[0];
    if (errand?.readyAt !== undefined && this.clock < errand.readyAt && !w.path.length) {
      w.stay += dt;
      return;
    }
    const want = errand?.station ?? w.intent;

    if (w.path.length) {
      // Re-route mid-walk if the goal changed.
      if (want !== w.station) this.goTo(w, want);
      this.walk(w, dt);
      return;
    }

    w.stay += dt;
    if (errand && w.station === errand.station) {
      if (w.stay >= errand.dwell) {
        w.errands.shift();
        // Picked something up (a brief) or handed it over (a report, the visitor's request).
        w.carrying = errand.carry === 'back';
        if (errand.kind === 'visit') {
          if (errand.station === 'entrance') w.gone = true;
          else if (!w.errands.length) w.errands.push({ station: 'entrance', dwell: 0, kind: 'visit' });
        }
      }
      return;
    }
    if (want !== w.station && (w.stay >= MIN_STAY || errand)) this.goTo(w, want);
  }

  private goTo(w: Walker, station: StationId): void {
    const slot = this.claim(w, station);
    if (!slot) return;
    const path = this.grid.findPath(w, slot);
    w.station = station;
    w.slot = slot;
    w.stay = 0;
    if (!path) {
      this.place(w, slot);
      return;
    }
    w.path = path;
    w.activity = 'walk';
    const errand = w.errands[0];
    if (errand?.carry === 'out' && errand.station === station) w.carrying = true;
  }

  private walk(w: Walker, dt: number): void {
    let budget = (w.agent === 'claude' ? CLAUDE_SPEED : WALK_SPEED) * dt;
    while (budget > 0 && w.path.length) {
      const target = w.path[0];
      const dx = target.x - w.x;
      const dy = target.y - w.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.01) w.face = turnTowards(w.face, Math.atan2(dy, dx), dt * 14);
      if (dist <= budget) {
        w.x = target.x;
        w.y = target.y;
        w.stride += dist;
        budget -= dist;
        w.path.shift();
      } else {
        w.x += (dx / dist) * budget;
        w.y += (dy / dist) * budget;
        w.stride += budget;
        budget = 0;
      }
    }
    if (!w.path.length && w.slot) {
      this.place(w, w.slot);
      if (w.station) w.visits.push(w.station);
      if (w.visits.length > 30) w.visits.shift();
      // Back at a regular station (not an errand stop): put the document down.
      if (!w.errands.length || w.errands[0].station !== w.station) w.carrying = w.agent === null && w.carrying;
    }
  }

  private place(w: Walker, slot: Slot): void {
    w.x = slot.x;
    w.y = slot.y;
    w.face = slot.face;
    w.activity = slot.pose;
    w.path = [];
    w.stay = 0;
  }

  private arriveInstantly(w: Walker, station: StationId): void {
    const slot = this.claim(w, station);
    if (!slot) return;
    w.station = station;
    w.slot = slot;
    this.place(w, slot);
  }

  /** Reserve a free slot at a station (releasing the walker's previous one). */
  private claim(w: Walker, station: StationId): Slot | null {
    const slots = STATIONS[station];
    if (!slots?.length) return null;
    this.release(w);
    let index = slots.findIndex((_, i) => !this.occupied.has(`${station}#${i}`));
    if (index < 0) index = w.seed % slots.length; // full: share a spot rather than freeze
    this.occupied.set(`${station}#${index}`, w.id);
    return slots[index];
  }

  private release(w: Walker): void {
    for (const [key, owner] of this.occupied) if (owner === w.id) this.occupied.delete(key);
  }

  /** Skip the walking: everyone jumps to where they'd end up (after a replay or a view switch). */
  settle(): void {
    for (const [id, w] of this.walkers) {
      if (!w.agent) {
        this.release(w);
        this.walkers.delete(id);
        continue;
      }
      w.errands = [];
      w.path = [];
      w.carrying = false;
      this.arriveInstantly(w, w.intent);
      w.stay = MIN_STAY;
    }
  }

  get(id: string): Walker | undefined {
    return this.walkers.get(id);
  }
}

function turnTowards(from: number, to: number, maxStep: number): number {
  let d = to - from;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return from + Math.max(-maxStep, Math.min(maxStep, d));
}
