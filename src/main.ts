import './style.css';
import { type AgentId, ALL_AGENTS, ORCHESTRATOR } from './sim/agents';
import { Engine, type SimEvent } from './sim/engine';
import { createPlan } from './sim/planner';
import { OfficeScene } from './scene/office';
import { Office2D } from './office2d/office2d';
import type { AgentStatus } from './scene/avatar';
import type { ViewKind } from './view';
import { ViewHost } from './viewHost';
import { Hud, type AppState } from './ui/hud';
import type { HookEvent } from './live/events';
import { truncate } from './live/events';
import { LiveHub } from './live/hub';
import type { LiveAction, LiveTracker } from './live/tracker';
import { arrange, type Mail, MailBox, sessionView, USER } from './sessions/model';
import { SessionsRoom } from './sessions/room';
import { DemoSessions } from './sessions/demo';
import { speciesOf } from './sessions/species';

type Mode = 'live' | 'demo';
type Screen = 'office' | 'sessions';

const params = new URLSearchParams(location.search);
const stage = document.getElementById('stage')!;
const VIEW_KEY = 'agent-office-view';
function initialView(): ViewKind {
  const p = params.get('view');
  if (p === '2d' || p === '3d') return p;
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === '2d' || saved === '3d') return saved;
  } catch {
    /* storage unavailable */
  }
  return '3d';
}
const scene = new ViewHost({ '3d': () => new OfficeScene(stage), '2d': () => new Office2D(stage) }, initialView());
const hud = new Hud();
const hub = new LiveHub();
const room = new SessionsRoom(document.getElementById('sessions-room')!);
const mailBox = new MailBox();
let demoSessions: DemoSessions | null = null;
const SCREEN_KEY = 'agent-office-screen';
let screen: Screen = 'office';

let mode: Mode = 'demo';
let engine: Engine | null = null;
let state: AppState = 'idle';
let speed = Number(params.get('speed')) || 1;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
if ([...speedSelect.options].some((o) => Number(o.value) === speed)) speedSelect.value = String(speed);

const liveBar = document.getElementById('live-bar')!;
const liveTitle = document.getElementById('live-title')!;
const liveSub = document.getElementById('live-sub')!;
const sessionSelect = document.getElementById('session-select') as HTMLSelectElement;

function setState(next: AppState): void {
  if (next === state && document.body.dataset.state === next) return;
  state = next;
  hud.setState(next);
  scene.setAutoRotate(next !== 'running');
  updateViewCenter();
}

/** Centre the 3D scene in the area not covered by panels. */
function updateViewCenter(): void {
  const visible = (sel: string) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el || getComputedStyle(el).display === 'none') return null;
    return el.getBoundingClientRect();
  };
  const left = visible('.panel.left')?.right ?? 0;
  const right = visible('.panel.right')?.left ?? innerWidth;
  const top = visible('.topbar')?.bottom ?? 0;
  // The timeline fades in while running; reserve its space whenever it is part of the layout.
  const timeline = state === 'idle' ? null : visible('.timeline');
  const bottom = (timeline ?? visible('#prompt-bar') ?? visible('#live-bar'))?.top ?? innerHeight;
  const narrow = right - left < 300; // phone: right panel spans the width below the scene
  const bottomEdge = narrow ? (visible('.panel.right')?.top ?? bottom) : bottom;
  scene.setViewRect(narrow ? { left: 0, right: innerWidth, top, bottom: bottomEdge } : { left, right, top, bottom: bottomEdge });
}
addEventListener('resize', updateViewCenter);

function setAgent(id: AgentId, status: AgentStatus, text?: string): void {
  scene.setStatus(id, status, text);
  hud.setAgentStatus(id, status);
}

/** Put every robot back at its desk with its default name. */
function resetOffice(emptyText: string): void {
  hud.reset(emptyText);
  scene.setThinking(false);
  for (const a of ALL_AGENTS) {
    scene.setName(a.id, a.name);
    setAgent(a.id, 'idle', '');
  }
  scene.updateFlow(new Set(), []);
}

// ---------------------------------------------------------------- Demo (scripted) mode

function run(prompt: string): void {
  if (mode !== 'demo') setMode('demo');
  const plan = createPlan(prompt);
  engine = new Engine(plan);
  engine.speed = speed;
  resetOffice('');
  hud.start(engine);
  hud.showTab('log');
  hud.addLog({ t: 0, agent: 'claude', kind: 'user', text: plan.prompt });
  scene.userPrompt();
  setState('running');
}

function handle(e: SimEvent): void {
  switch (e.kind) {
    case 'think':
      scene.setThinking(true);
      setAgent('claude', 'thinking', e.text);
      hud.addLog({ t: e.t, agent: 'claude', kind: 'think', text: e.text });
      break;
    case 'dispatch':
      scene.setThinking(false);
      setAgent('claude', 'working', `Agent(${e.task.agent}) → ${e.task.title}`);
      setAgent(e.task.agent, 'assigned', `📨 ${e.task.title}`);
      hud.addLog({ t: e.t, agent: 'claude', kind: 'dispatch', text: `Giao cho ${e.task.agent}: ${e.task.title}` });
      break;
    case 'task-start':
      setAgent(e.task.agent, 'working', e.task.title);
      break;
    case 'tool':
      setAgent(e.task.agent, 'working', `${e.step.tool}(${e.step.arg})`);
      hud.addLog({ t: e.t, agent: e.task.agent, kind: 'tool', text: `${e.step.tool}(${e.step.arg})` });
      break;
    case 'task-end':
      setAgent(e.task.agent, 'done', `✓ ${e.task.result}`);
      hud.addLog({ t: e.t, agent: e.task.agent, kind: 'result', text: e.task.result });
      break;
    case 'report':
      setAgent('claude', 'working', `Nhận báo cáo từ ${e.task.agent}`);
      hud.addLog({ t: e.t, agent: 'claude', kind: 'report', text: `Nhận kết quả "${e.task.title}"` });
      break;
    case 'summary':
      setAgent('claude', 'done', e.text);
      hud.addLog({ t: e.t, agent: 'claude', kind: 'summary', text: e.text });
      break;
    case 'complete':
      for (const { id } of ALL_AGENTS) if (id !== 'claude') setAgent(id, 'idle', '');
      setState('done');
      break;
  }
}

// ---------------------------------------------------------------- Live mode

let conn: 'connecting' | 'live' | 'offline' = 'connecting';
let source: EventSource | null = null;

function applyLive(actions: LiveAction[], replay = false): void {
  for (const a of actions) {
    switch (a.kind) {
      case 'status':
        setAgent(a.agent, a.status, a.text);
        break;
      case 'thinking':
        scene.setThinking(a.on);
        break;
      case 'name':
        scene.setName(a.agent, a.name);
        hud.setAgentName(a.agent, a.name);
        break;
      case 'log':
        hud.addLog(a.entry);
        if (a.entry.kind === 'user' && !replay) scene.userPrompt();
        break;
      case 'file':
        hud.setLiveFile(a);
        break;
    }
  }
}

/** Rebuild the office from a session's full history (on load, or when switching sessions). */
function renderSession(tracker: LiveTracker | null): void {
  resetOffice(tracker ? '' : 'Chưa có sự kiện nào. Giao việc cho Claude Code trong terminal để bắt đầu.');
  if (!tracker) {
    scene.setStatus('claude', 'idle', 'Đang chờ Claude Code…');
    scene.settle();
    return;
  }
  applyLive(tracker.history, true);
  // Sub-agents that already finished shouldn't keep waving forever after a reload.
  const busy: Set<AgentId> = tracker.activeDesks();
  for (const a of ALL_AGENTS) {
    if (a.id !== 'claude' && !busy.has(a.id)) {
      if (scene.statusOf(a.id) === 'done') setAgent(a.id, 'idle');
    }
  }
  scene.settle();
}

function liveState(t: LiveTracker | null): AppState {
  if (!t) return 'idle';
  if (t.active().length || ['thinking', 'working', 'assigned'].includes(t.claudeStatus)) return 'running';
  return t.instances.length || t.claudeStatus === 'done' ? 'done' : 'idle';
}

function refreshSessionPicker(): void {
  const list = hub.list();
  const sig = list.map((t) => `${t.sessionId}:${t.project}:${t.lastPrompt}:${t.ended}`).join('|') + `#${hub.follow}:${hub.selected}`;
  if (sessionSelect.dataset.sig === sig) return;
  sessionSelect.dataset.sig = sig;
  sessionSelect.innerHTML = '';
  const auto = new Option(`Tự theo dõi${hub.follow && hub.current() ? ` · ${hub.current()!.project}` : ''}`, '');
  sessionSelect.add(auto);
  for (const t of list) {
    const label = `${t.ended ? '○' : '●'} ${speciesOf(t.character, t.sessionId).emoji} ${t.project} · ${truncate(t.lastPrompt || t.sessionId.slice(0, 8), 28)}`;
    sessionSelect.add(new Option(label, t.sessionId));
  }
  sessionSelect.value = hub.follow ? '' : (hub.selected ?? '');
  sessionSelect.hidden = list.length === 0;
}

function refreshLiveBar(): void {
  const t = hub.current();
  const busy = liveState(t) === 'running';
  liveBar.dataset.conn = conn === 'live' && busy ? 'busy' : conn;
  liveBar.dataset.hasEvents = String(hub.sessions.size > 0);
  if (conn === 'offline') {
    liveTitle.textContent = 'Chưa kết nối được bridge';
    liveSub.textContent = 'Live mode cần chạy qua `npx agent-office-3d` (hoặc `npm run bridge` khi phát triển).';
  } else if (conn === 'connecting') {
    liveTitle.textContent = 'Đang kết nối bridge…';
    liveSub.textContent = '';
  } else if (!t) {
    liveTitle.textContent = 'Đã kết nối · đang chờ Claude Code';
    liveSub.textContent = 'Chưa nhận được sự kiện nào từ hooks.';
  } else {
    const running = t.active().map((i) => i.type);
    liveTitle.textContent = t.lastPrompt ? `“${truncate(t.lastPrompt, 110)}”` : t.project;
    liveSub.textContent = [
      t.project,
      busy ? 'đang làm việc' : t.ended ? 'session đã đóng' : 'đang rảnh',
      running.length ? `sub-agent: ${running.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
}

function connectLive(): void {
  if (source) return;
  conn = 'connecting';
  source = new EventSource('/events');
  source.addEventListener('open', () => {
    conn = 'live';
    refreshLiveBar();
  });
  source.addEventListener('error', () => {
    // EventSource retries by itself; the backlog on reconnect resyncs everything.
    conn = 'offline';
    refreshLiveBar();
  });
  source.addEventListener('backlog', (msg) => {
    conn = 'live';
    const prevSelected = hub.selected;
    const prevFollow = hub.follow;
    hub.reset();
    for (const ev of JSON.parse((msg as MessageEvent).data) as HookEvent[]) hub.ingest(ev);
    if (!prevFollow && prevSelected && hub.sessions.has(prevSelected)) hub.select(prevSelected);
    if (mode === 'live') renderSession(hub.current());
    refreshSessionPicker();
    refreshLiveBar();
  });
  source.addEventListener('mail', (msg) => {
    mailBox.reset(JSON.parse((msg as MessageEvent).data) as { messages: Mail[]; listening: string[] });
    refreshRoom();
  });
  source.addEventListener('message', (msg) => {
    const m = JSON.parse((msg as MessageEvent).data) as Mail;
    const prev = mailBox.upsert(m);
    if (mode === 'live') animateMail(m, prev);
  });
  source.addEventListener('listening', (msg) => {
    mailBox.listening = new Set(JSON.parse((msg as MessageEvent).data) as string[]);
    refreshRoom();
  });
  source.addEventListener('hook', (msg) => {
    const res = hub.ingest(JSON.parse((msg as MessageEvent).data) as HookEvent);
    if (!res) return;
    if (mode === 'live') {
      if (res.switched) renderSession(res.tracker);
      else if (res.tracker.sessionId === hub.selected) applyLive(res.actions);
    }
    refreshSessionPicker();
    refreshLiveBar();
    refreshRoom();
  });
}

sessionSelect.addEventListener('change', () => {
  hub.select(sessionSelect.value || null);
  renderSession(hub.current());
  refreshSessionPicker();
  refreshLiveBar();
});

// ---------------------------------------------------------------- Sessions screen

let lastRoomRefresh = 0;

/** Redraw the critters and the mail thread (live sessions, or made-up ones in Demo mode). */
function refreshRoom(): void {
  if (screen !== 'sessions') return;
  lastRoomRefresh = performance.now();
  if (mode === 'live') {
    const views = hub.list().map((t) => sessionView(t, mailBox.listening.has(t.sessionId)));
    room.update(arrange(views), mailBox.list());
  } else {
    const demo = ensureDemoSessions();
    room.update(demo.views(), demo.messages());
  }
}

function ensureDemoSessions(): DemoSessions {
  if (!demoSessions) {
    demoSessions = new DemoSessions();
    demoSessions.onChange = (m, prev) => {
      if (mode === 'demo') animateMail(m, prev);
    };
  }
  return demoSessions;
}

/** An envelope flies when a message is sent; a speech bubble flies back with the answer. */
function animateMail(m: Mail, prev: Mail | undefined): void {
  refreshRoom();
  if (!prev) room.fly(m.from, m.to, m.kind === 'reply' ? 'reply' : 'mail');
  else if (prev.status !== 'replied' && m.status === 'replied' && m.from === USER) room.fly(m.to, USER, 'reply');
}

room.onSend = async (req) => {
  if (mode === 'demo') {
    ensureDemoSessions().send(req);
    return null;
  }
  try {
    const res = await fetch('/api/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return body.error ?? `Bridge trả về ${res.status}`;
  } catch {
    return 'Không kết nối được bridge (npx agent-office-3d).';
  }
};

const sessionsBtn = document.getElementById('sessions-btn')!;
function setScreen(next: Screen): void {
  screen = next;
  document.body.dataset.screen = next;
  (document.getElementById('sessions-room') as HTMLElement).hidden = next !== 'sessions';
  sessionsBtn.setAttribute('aria-pressed', String(next === 'sessions'));
  sessionsBtn.textContent = next === 'sessions' ? '🏢 Văn phòng' : '🦖 Phiên';
  if (next === 'sessions') refreshRoom();
  else updateViewCenter();
}
sessionsBtn.addEventListener('click', () => {
  const next: Screen = screen === 'sessions' ? 'office' : 'sessions';
  setScreen(next);
  try {
    localStorage.setItem(SCREEN_KEY, next);
  } catch {
    /* storage unavailable */
  }
  const url = new URL(location.href);
  url.searchParams.set('screen', next);
  history.replaceState(null, '', url);
});

// ---------------------------------------------------------------- Mode switching

function setMode(next: Mode): void {
  mode = next;
  document.body.dataset.mode = next;
  document.querySelectorAll<HTMLButtonElement>('.mode-switch button').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.mode === next)),
  );
  engine = null;
  if (next === 'live') {
    connectLive();
    renderSession(hub.current());
    refreshLiveBar();
    hud.showTab('log');
  } else {
    resetOffice('Nhập một yêu cầu bên dưới để xem Claude lập kế hoạch và giao việc.');
    scene.setStatus('claude', 'idle', `Xin chào! Tôi là ${ORCHESTRATOR.name}, giao việc cho tôi nhé.`);
    setState('idle');
  }
  updateViewCenter();
  refreshRoom();
}

document.querySelectorAll<HTMLButtonElement>('.mode-switch button').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.mode === mode) return;
    setMode(b.dataset.mode as Mode);
    const url = new URL(location.href);
    url.searchParams.set('mode', mode);
    url.searchParams.delete('prompt');
    history.replaceState(null, '', url);
  }),
);

/** Is this page served by the bridge (rather than a static host or Vite without the bridge)? */
async function bridgeAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    const body = res.ok ? await res.json() : null;
    return body?.name === 'agent-office-3d';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- Wiring

hud.onSubmit = (prompt) => run(prompt);
hud.onSpeed = (s) => {
  speed = s;
  if (engine) engine.speed = s;
};
hud.onSkip = () => {
  engine?.finish().forEach(handle);
  scene.settle();
};

// ---------------------------------------------------------------- 3D / 2D

function setView(kind: ViewKind): void {
  scene.switchTo(kind);
  document.body.dataset.view = kind;
  document.querySelectorAll<HTMLButtonElement>('.view-switch button').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.view === kind)),
  );
  updateViewCenter();
}

document.querySelectorAll<HTMLButtonElement>('.view-switch button').forEach((b) =>
  b.addEventListener('click', () => {
    const kind = b.dataset.view as ViewKind;
    setView(kind);
    try {
      localStorage.setItem(VIEW_KEY, kind);
    } catch {
      /* storage unavailable */
    }
    const url = new URL(location.href);
    url.searchParams.set('view', kind);
    history.replaceState(null, '', url);
  }),
);
const panelsBtn = document.getElementById('panels-btn')!;
panelsBtn.addEventListener('click', () => {
  const hidden = document.body.dataset.panels !== 'hidden';
  document.body.dataset.panels = hidden ? 'hidden' : 'shown';
  panelsBtn.setAttribute('aria-pressed', String(hidden));
  updateViewCenter();
});

document.body.dataset.view = scene.kind;
document.querySelectorAll<HTMLButtonElement>('.view-switch button').forEach((b) =>
  b.setAttribute('aria-selected', String(b.dataset.view === scene.kind)),
);
hud.onSelectAgent = (id) => {
  scene.focusAgent(id);
  hud.focusAgent(id);
};
hud.onResetView = () => {
  scene.resetView();
  hud.focusAgent(null);
  scene.setAutoRotate(state !== 'running');
};
scene.onAgentClick = (id) => {
  if (id) hud.onSelectAgent(id);
  else hud.onResetView();
};

let last = performance.now();
const start = last;
let lastLiveUi = 0;
function frame(now: number): void {
  // Clamp so a backgrounded tab doesn't jump the sim, but keep slow GPUs near real time.
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (mode === 'demo' && engine) {
    engine.update(dt).forEach(handle);
    const t = engine.time;
    const active = new Set<AgentId>(
      engine.schedule.filter((s) => t >= s.dispatchAt && t < s.reportAt).map((s) => s.task.agent),
    );
    scene.updateFlow(active, engine.packets());
    hud.update();
  } else if (mode === 'live') {
    const t = hub.current();
    const wall = Date.now();
    if (t) {
      scene.updateFlow(t.activeDesks(), t.packets(wall));
      if (now - lastLiveUi > 200) {
        lastLiveUi = now;
        const end = t.ended || liveState(t) !== 'running' ? t.lastTs : wall;
        hud.updateLive(
          t.instances.map((i) => ({
            key: i.key,
            agent: i.desk,
            label: i.type,
            title: i.description || i.type,
            start: i.start,
            end: i.end,
            failed: i.failed,
          })),
          t.startTs,
          end,
        );
        hud.setStats({
          tasks: t.instances.length,
          agents: new Set(t.instances.map((i) => i.type)).size,
          tools: t.toolCalls,
          files: t.files.size,
        });
        refreshLiveBar();
      }
    }
    setState(liveState(t));
  }
  if (screen === 'sessions') {
    if (now - lastRoomRefresh > 1000) refreshRoom();
  } else scene.render((now - start) / 1000, dt);
  requestAnimationFrame(frame);
}

// Hooks for end-to-end tests and the console.
declare global {
  interface Window {
    __agentOffice: {
      readonly state: AppState;
      readonly mode: Mode;
      readonly engine: Engine | null;
      readonly hub: LiveHub;
      readonly view: ViewKind;
      setView: (v: ViewKind) => void;
      positions: () => ReturnType<Office2D['positions']> | null;
      run: (p: string) => void;
      setMode: (m: Mode) => void;
      readonly screen: Screen;
      setScreen: (s: Screen) => void;
      mail: MailBox;
    };
  }
}
window.__agentOffice = {
  get state() {
    return state;
  },
  get mode() {
    return mode;
  },
  get engine() {
    return engine;
  },
  hub,
  get view() {
    return scene.kind;
  },
  setView,
  positions: () => (scene.peek('2d') as Office2D | undefined)?.positions() ?? null,
  run,
  setMode,
  get screen() {
    return screen;
  },
  setScreen,
  mail: mailBox,
};

function initialScreen(): Screen {
  const p = params.get('screen');
  if (p === 'sessions' || p === 'office') return p;
  try {
    return localStorage.getItem(SCREEN_KEY) === 'sessions' ? 'sessions' : 'office';
  } catch {
    return 'office';
  }
}

async function boot(): Promise<void> {
  const autoPrompt = params.get('prompt');
  const wanted = params.get('mode');
  setMode('demo');
  setScreen(initialScreen());
  requestAnimationFrame(frame);
  document.getElementById('boot')?.remove();
  updateViewCenter();
  if (autoPrompt) return run(autoPrompt);
  if (wanted === 'demo') return;
  if (wanted === 'live' || (await bridgeAvailable())) setMode('live');
}
boot();
