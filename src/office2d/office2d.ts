import { ALL_AGENTS, type AgentId } from '../sim/agents';
import type { AgentStatus } from '../scene/avatar';
import type { FlowPacket, OfficeView, ViewRect } from '../view';
import { Painter } from './draw';
import { FURNITURE, type Furniture, WORLD } from './layout';
import { OfficeSim, type Walker } from './sim';

interface Label {
  wrap: HTMLDivElement;
  root: HTMLDivElement;
  name: HTMLSpanElement;
  bubble: HTMLDivElement;
}

interface Camera {
  s: number;
  /** World point shown at the centre of the view rect. */
  cx: number;
  cy: number;
}

const VISITOR_COLOR = 0xe6ebf5;
const UNDER = new Set<Furniture['kind']>(['rug', 'logo']);
/** Furniture that animates (screens, LEDs, steam…) is redrawn every frame; the rest is cached. */
const DYNAMIC = new Set<Furniture['kind']>(['desk', 'computerDesk', 'execDesk', 'rack', 'console', 'coffeeMachine', 'bench', 'rig', 'pingpong', 'arcade']);
const STATIC_PAD = 240;
const STATIC_RES = [0.5, 1, 1.5];
const MEETING_BOARD = FURNITURE.find((f) => f.kind === 'whiteboard' && f.w > f.h)!;
const CEO_BOARD = FURNITURE.find((f) => f.kind === 'whiteboard' && f.h > f.w)!;

/** Top-down floor plan of the agent company; people walk to the room their tool lives in. */
export class Office2D implements OfficeView {
  onAgentClick: (id: AgentId | null) => void = () => {};
  readonly sim = new OfficeSim(ALL_AGENTS.map((a) => a.id));

  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly painter: Painter;
  private readonly layer = document.createElement('div');
  private readonly labels = new Map<string, Label>();
  private readonly colors = new Map<string, number>(ALL_AGENTS.map((a) => [a.id, a.color]));
  private readonly names = new Map<string, string>(ALL_AGENTS.map((a) => [a.id, a.name]));
  private readonly texts = new Map<string, string>();
  private active = new Set<AgentId>();
  private packets: FlowPacket[] = [];
  private thinking = false;
  private rect: ViewRect = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  private cam: Camera = { s: 0.5, cx: WORLD.w / 2, cy: WORLD.h / 2 };
  private goal: Camera | null = null;
  private mode: 'fit' | 'free' | 'follow' = 'fit';
  private focused: AgentId | null = null;
  private ink = { meeting: 0, ceo: 0 };
  private time = 0;
  private dpr = 1;
  private staticLayer: HTMLCanvasElement | null = null;
  private staticRes = 0;

  constructor(private readonly container: HTMLElement) {
    this.canvas.className = 'office2d';
    this.ctx = this.canvas.getContext('2d')!;
    this.painter = new Painter(this.ctx);
    this.layer.className = 'label-layer label-layer-2d';
    container.append(this.canvas, this.layer);
    for (const w of this.sim.walkers.values()) this.labelFor(w);
    this.bindInput();
    addEventListener('resize', () => this.resize());
    this.resize();
    this.cam = this.fitCamera();
  }

  // ---------------------------------------------------------------- OfficeView

  setStatus(id: AgentId, status: AgentStatus, text?: string): void {
    this.sim.setStatus(id, status, text);
    const label = this.labels.get(id);
    if (!label) return;
    label.root.dataset.status = status;
    if (text !== undefined) {
      this.texts.set(id, text);
      label.bubble.textContent = text;
      label.bubble.classList.toggle('show', text.length > 0);
    }
  }

  setName(id: AgentId, name: string): void {
    this.names.set(id, name);
    const label = this.labels.get(id);
    if (label) label.name.textContent = name;
  }

  setThinking(on: boolean): void {
    this.thinking = on;
  }

  updateFlow(active: Set<AgentId>, packets: FlowPacket[]): void {
    this.active = active;
    this.packets = packets;
  }

  focusAgent(id: AgentId | null): void {
    if (this.focused) this.labels.get(this.focused)?.root.classList.remove('focused');
    this.focused = id;
    if (!id) {
      this.mode = 'fit';
      this.goal = this.fitCamera();
      return;
    }
    this.labels.get(id)?.root.classList.add('focused');
    this.mode = 'follow';
  }

  resetView(): void {
    this.focusAgent(null);
  }

  setViewRect(rect: ViewRect): void {
    this.rect = rect;
    if (this.mode === 'fit') this.goal = this.fitCamera();
  }

  setAutoRotate(): void {
    /* no camera orbit in 2D */
  }

  userPrompt(): void {
    const v = this.sim.userPrompt();
    if (v) this.labelFor(v);
  }

  settle(): void {
    this.sim.settle();
  }

  setVisible(on: boolean): void {
    this.canvas.style.display = on ? '' : 'none';
    this.layer.style.display = on ? '' : 'none';
    if (on) this.resize();
  }

  render(_elapsed: number, dt: number): void {
    this.time += dt;
    this.sim.update(dt);
    this.updateCamera(dt);
    this.draw();
    this.placeLabels();
  }

  /** For tests and the console. */
  positions(): Record<string, { x: number; y: number; station: string | null; activity: string; carrying: boolean; visits: string[] }> {
    const out: ReturnType<Office2D['positions']> = {};
    for (const w of this.sim.walkers.values()) {
      out[w.id] = { x: w.x, y: w.y, station: w.station, activity: w.activity, carrying: w.carrying, visits: [...w.visits] };
    }
    return out;
  }

  // ---------------------------------------------------------------- camera

  private fitCamera(): Camera {
    const { left, top, right, bottom } = this.rect;
    const w = Math.max(120, right - left);
    const h = Math.max(120, bottom - top);
    // Slightly overscan: the outer rooms may sit under the translucent panels.
    const s = Math.min(w / (WORLD.w + 40), h / (WORLD.h + 40)) * 1.12;
    return { s, cx: WORLD.w / 2, cy: WORLD.h / 2 };
  }

  private updateCamera(dt: number): void {
    if (this.mode === 'follow' && this.focused) {
      const w = this.sim.get(this.focused);
      if (w) this.goal = { s: Math.max(this.fitCamera().s * 2.2, 0.9), cx: w.x, cy: w.y };
    }
    if (!this.goal) return;
    const k = Math.min(1, dt * 4);
    this.cam.s += (this.goal.s - this.cam.s) * k;
    this.cam.cx += (this.goal.cx - this.cam.cx) * k;
    this.cam.cy += (this.goal.cy - this.cam.cy) * k;
    if (this.mode !== 'follow' && Math.abs(this.goal.s - this.cam.s) < 1e-4 && Math.hypot(this.goal.cx - this.cam.cx, this.goal.cy - this.cam.cy) < 0.05) {
      this.cam = { ...this.goal };
      this.goal = null;
    }
  }

  private origin(): { ox: number; oy: number } {
    const vx = (this.rect.left + this.rect.right) / 2;
    const vy = (this.rect.top + this.rect.bottom) / 2;
    return { ox: vx - this.cam.cx * this.cam.s, oy: vy - this.cam.cy * this.cam.s };
  }

  private toWorld(px: number, py: number): { x: number; y: number } {
    const { ox, oy } = this.origin();
    return { x: (px - ox) / this.cam.s, y: (py - oy) / this.cam.s };
  }

  private toScreen(x: number, y: number): { x: number; y: number } {
    const { ox, oy } = this.origin();
    return { x: x * this.cam.s + ox, y: y * this.cam.s + oy };
  }

  private zoomAt(px: number, py: number, factor: number): void {
    const before = this.toWorld(px, py);
    const fit = this.fitCamera().s;
    this.cam.s = Math.min(3, Math.max(fit * 0.5, this.cam.s * factor));
    const after = this.toWorld(px, py);
    this.cam.cx += before.x - after.x;
    this.cam.cy += before.y - after.y;
    this.goal = null;
    this.mode = 'free';
  }

  private bindInput(): void {
    const el = this.canvas;
    const pointers = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number } | null = null;
    let pinch = 0;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = { x: e.clientX, y: e.clientY };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    el.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch);
        pinch = d;
        return;
      }
      if (down && Math.hypot(cur.x - down.x, cur.y - down.y) > 4) {
        this.cam.cx -= (cur.x - prev.x) / this.cam.s;
        this.cam.cy -= (cur.y - prev.y) / this.cam.s;
        this.goal = null;
        this.mode = 'free';
      }
    });
    const end = (e: PointerEvent) => {
      const wasTap = down && pointers.size === 1 && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (wasTap) {
        const rect = el.getBoundingClientRect();
        this.onAgentClick(this.pick(e.clientX - rect.left, e.clientY - rect.top));
      }
      if (!pointers.size) down = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', (e) => {
      pointers.delete(e.pointerId);
      down = null;
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  private pick(px: number, py: number): AgentId | null {
    const p = this.toWorld(px, py);
    let best: AgentId | null = null;
    let bestD = 30;
    for (const w of this.sim.walkers.values()) {
      if (!w.agent) continue;
      const d = Math.hypot(w.x - p.x, w.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = w.agent;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- drawing

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  private busyMarkers(): Set<string> {
    const busy = new Set<string>();
    for (const w of this.sim.walkers.values()) {
      if (w.path.length) continue;
      if (w.agent && w.station === `desk:${w.agent}` && w.status === 'working') busy.add(w.agent);
      if (w.agent === 'claude' && w.station === 'claudeDesk' && (w.status === 'working' || w.status === 'thinking')) busy.add('claude');
      if (w.station === 'pantry' && w.slot && w.slot.x === 390) busy.add('pantry');
      if (w.station === 'qa') busy.add('qa');
      if (w.station === 'lounge' && w.slot && (w.slot.x === 1420 || w.slot.x === 1620)) busy.add('pingpong');
      if (w.station === 'library' && w.slot) busy.add(`web@${w.slot.x - 55}`);
    }
    return busy;
  }

  private draw(): void {
    const { ctx, painter, cam, time } = this;
    const { ox, oy } = this.origin();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr * cam.s, 0, 0, this.dpr * cam.s, this.dpr * ox, this.dpr * oy);

    const layer = this.staticFor(cam.s * this.dpr);
    ctx.fillStyle = '#0a0e18';
    ctx.fillRect(-4000, -4000, WORLD.w + 8000, WORLD.h + 8000);
    ctx.drawImage(layer, -STATIC_PAD, -STATIC_PAD, WORLD.w + STATIC_PAD * 2, WORLD.h + STATIC_PAD * 2);
    const busy = this.busyMarkers();
    painter.furniture(
      FURNITURE.filter((f) => DYNAMIC.has(f.kind)),
      time,
      busy,
      this.colors,
    );

    const walkers = [...this.sim.walkers.values()];
    const atMeeting = walkers.some((w) => w.station === 'meeting' && !w.path.length);
    const atThink = walkers.some((w) => w.agent === 'claude' && w.station === 'think' && !w.path.length);
    const dt = 1 / 60;
    this.ink.meeting = Math.max(0, Math.min(1, this.ink.meeting + (atMeeting ? 0.25 : -0.01) * dt));
    this.ink.ceo = Math.max(0, Math.min(1, this.ink.ceo + (atThink ? 0.3 : -0.01) * dt));
    painter.whiteboardInk(MEETING_BOARD, this.ink.meeting, time);
    painter.whiteboardInk(CEO_BOARD, this.ink.ceo, time);

    const claude = this.sim.get('claude')!;
    for (const id of this.active) {
      const w = this.sim.get(id);
      if (w) painter.link(claude.x, claude.y, w.x, w.y, this.colors.get(id) ?? 0xffffff, time);
    }

    // Sitting people first so walkers pass "over" them; then by y for a hint of depth.
    walkers.sort((a, b) => Number(a.activity !== 'sit') - Number(b.activity !== 'sit') || a.y - b.y);
    for (const w of walkers) {
      painter.person(w, w.agent ? (this.colors.get(w.agent) ?? 0xffffff) : VISITOR_COLOR, time, {
        highlight: w.agent !== null && w.agent === this.focused,
        scale: w.agent === 'claude' ? 1.5 : 1.3,
        human: w.agent === null,
      });
    }
    if (this.thinking) painter.thoughtDots(claude.x, claude.y, time);

    for (const p of this.packets) {
      const w = this.sim.get(p.agent);
      if (!w) continue;
      const k = p.progress * p.progress * (3 - 2 * p.progress);
      const t = p.direction === 'out' ? k : 1 - k;
      const color = p.direction === 'out' ? (this.colors.get('claude') ?? 0xd97757) : (this.colors.get(p.agent) ?? 0xffffff);
      painter.packet(claude.x + (w.x - claude.x) * t, claude.y + (w.y - claude.y) * t, color);
    }
  }

  /** Floors, walls, labels and still furniture, rendered once per zoom level. */
  private staticFor(pixelsPerUnit: number): HTMLCanvasElement {
    const res = STATIC_RES.find((r) => r >= pixelsPerUnit) ?? STATIC_RES[STATIC_RES.length - 1];
    if (this.staticLayer && this.staticRes === res) return this.staticLayer;
    const c = this.staticLayer ?? document.createElement('canvas');
    c.width = Math.round((WORLD.w + STATIC_PAD * 2) * res);
    c.height = Math.round((WORLD.h + STATIC_PAD * 2) * res);
    const sctx = c.getContext('2d')!;
    sctx.setTransform(res, 0, 0, res, STATIC_PAD * res, STATIC_PAD * res);
    const p = new Painter(sctx);
    p.floors();
    p.furniture(FURNITURE.filter((f) => UNDER.has(f.kind)), 0, new Set(), this.colors);
    p.roomLabels();
    p.furniture(FURNITURE.filter((f) => !UNDER.has(f.kind) && !DYNAMIC.has(f.kind)), 0, new Set(), this.colors);
    p.walls();
    this.staticLayer = c;
    this.staticRes = res;
    return c;
  }

  // ---------------------------------------------------------------- labels

  private labelFor(w: Walker): Label {
    let label = this.labels.get(w.id);
    if (label) return label;
    const wrap = document.createElement('div');
    wrap.className = 'label2d';
    const root = document.createElement('div');
    root.className = 'agent-label';
    if (w.agent) root.dataset.agent = w.agent;
    else root.dataset.visitor = 'true';
    root.dataset.status = 'idle';
    const color = w.agent ? (this.colors.get(w.agent) ?? 0xffffff) : VISITOR_COLOR;
    root.style.setProperty('--agent', `#${color.toString(16).padStart(6, '0')}`);
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = w.agent ? (this.names.get(w.agent) ?? w.agent) : 'Bạn';
    root.append(bubble, dot, name);
    if (!w.agent) {
      bubble.textContent = '📝 Yêu cầu mới';
      bubble.classList.add('show');
    }
    wrap.append(root);
    this.layer.append(wrap);
    label = { wrap, root, name, bubble };
    this.labels.set(w.id, label);
    return label;
  }

  private placeLabels(): void {
    for (const [id, label] of this.labels) {
      const w = this.sim.get(id);
      if (!w) {
        label.wrap.remove();
        this.labels.delete(id);
        continue;
      }
      // Seated at a desk facing north: put the tag below so it doesn't cover the desk.
      const below = w.activity === 'sit' && Math.abs(w.face + Math.PI / 2) < 0.3;
      const p = this.toScreen(w.x, below ? w.y + 24 : w.y - 26);
      label.wrap.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      label.root.classList.toggle('below', below);
      label.root.dataset.walking = String(w.activity === 'walk');
    }
  }
}
