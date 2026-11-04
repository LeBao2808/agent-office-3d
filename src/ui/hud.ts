import { type AgentDef, type AgentId, ALL_AGENTS, agentById } from '../sim/agents';
import type { Engine } from '../sim/engine';
import type { AgentStatus } from '../scene/avatar';
import { escapeHtml, highlight } from './highlight';

export type AppState = 'idle' | 'running' | 'done';

export interface LogEntry {
  t: number;
  agent: AgentId;
  kind: 'think' | 'dispatch' | 'tool' | 'result' | 'report' | 'summary' | 'user' | 'error' | 'notice';
  text: string;
}

const STATUS_TEXT: Record<AgentStatus, string> = {
  idle: 'Rảnh',
  assigned: 'Nhận việc',
  working: 'Đang làm',
  done: 'Xong',
  thinking: 'Suy nghĩ',
};

const KIND_ICON: Record<LogEntry['kind'], string> = {
  user: '💬',
  think: '🧠',
  dispatch: '📨',
  tool: '🛠',
  result: '✅',
  report: '📬',
  summary: '🏁',
  error: '⚠️',
  notice: 'ℹ️',
};

export interface LiveTimelineItem {
  key: string;
  agent: AgentId;
  label: string;
  title: string;
  start: number;
  end: number | null;
  failed: boolean;
}

export interface LiveFile {
  path: string;
  content: string;
  op: 'write' | 'edit';
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
}

export class Hud {
  onSubmit: (prompt: string) => void = () => {};
  onSelectAgent: (id: AgentId) => void = () => {};
  onSpeed: (speed: number) => void = () => {};
  onSkip: () => void = () => {};
  onResetView: () => void = () => {};

  private readonly form = $('prompt-bar') as HTMLFormElement;
  private readonly input = $('prompt-input') as HTMLInputElement;
  private readonly runBtn = $('run-btn') as HTMLButtonElement;
  private readonly status = $('status');
  private readonly roster = $('roster-list');
  private readonly log = $('log-list');
  private readonly timeline = $('timeline-rows');
  private readonly playhead = $('playhead');
  private readonly clock = $('clock');
  private readonly fileTabs = $('file-tabs');
  private readonly codeView = $('code-view');
  private readonly statsEl = $('stats');
  private engine: Engine | null = null;
  private activeFile: string | null = null;
  private userPickedFile = false;
  private renderedLen = -1;
  private toolCount = 0;
  private readonly names = new Map<AgentId, string>();
  private liveFiles = new Map<string, LiveFile>();
  private liveRows = '';

  constructor() {
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.onSubmit(this.input.value);
    });
    document.querySelectorAll<HTMLButtonElement>('.chip[data-prompt]').forEach((chip) =>
      chip.addEventListener('click', () => {
        this.input.value = chip.dataset.prompt!;
        this.onSubmit(this.input.value);
      }),
    );
    ($('speed') as HTMLSelectElement).addEventListener('change', (e) =>
      this.onSpeed(Number((e.target as HTMLSelectElement).value)),
    );
    $('skip-btn').addEventListener('click', () => this.onSkip());
    $('home-btn').addEventListener('click', () => this.onResetView());
    document.querySelectorAll<HTMLButtonElement>('.tab[data-tab]').forEach((tab) =>
      tab.addEventListener('click', () => this.showTab(tab.dataset.tab as 'log' | 'code')),
    );
    this.renderRoster(ALL_AGENTS);
  }

  private renderRoster(agents: AgentDef[]): void {
    this.roster.innerHTML = '';
    for (const a of agents) {
      const li = document.createElement('li');
      li.className = 'roster-item';
      li.dataset.agent = a.id;
      li.dataset.status = 'idle';
      li.style.setProperty('--agent', hex(a.color));
      li.innerHTML = `
        <span class="avatar-dot"></span>
        <div class="who"><strong></strong><small></small></div>
        <span class="state">${STATUS_TEXT.idle}</span>
        <div class="tools"></div>`;
      li.querySelector('strong')!.textContent = a.name;
      li.querySelector('small')!.textContent = a.role;
      li.querySelector('.tools')!.innerHTML = a.tools.map((t) => `<code>${t}</code>`).join('');
      li.addEventListener('click', () => this.onSelectAgent(a.id));
      this.roster.appendChild(li);
    }
  }

  setState(state: AppState): void {
    this.status.dataset.state = state;
    this.status.textContent = { idle: 'Sẵn sàng', running: 'Đang chạy', done: 'Hoàn tất' }[state];
    document.body.dataset.state = state;
    this.runBtn.textContent = state === 'running' ? 'Chạy lại' : 'Giao việc';
  }

  setAgentStatus(id: AgentId, status: AgentStatus): void {
    const li = this.roster.querySelector<HTMLElement>(`[data-agent="${id}"]`);
    if (!li) return;
    li.dataset.status = status;
    li.querySelector('.state')!.textContent = STATUS_TEXT[status];
  }

  focusAgent(id: AgentId | null): void {
    this.roster.querySelectorAll('.roster-item').forEach((li) =>
      li.classList.toggle('focused', (li as HTMLElement).dataset.agent === id),
    );
  }

  addLog(entry: LogEntry): void {
    if (entry.kind === 'tool') this.toolCount++;
    const a = agentById(entry.agent);
    const li = document.createElement('li');
    li.className = `log-item kind-${entry.kind}`;
    li.style.setProperty('--agent', hex(a.color));
    li.innerHTML = `
      <span class="icon">${KIND_ICON[entry.kind]}</span>
      <div class="body"><div class="meta"><b></b><time>${entry.t.toFixed(1)}s</time></div><p></p></div>`;
    li.querySelector('b')!.textContent = entry.agent === 'claude' && entry.kind === 'user' ? 'Bạn' : this.nameOf(a.id);
    li.querySelector('p')!.textContent = entry.text;
    this.log.querySelector('.log-empty')?.remove();
    this.log.appendChild(li);
    // Live sessions can run for hours; keep the DOM bounded.
    while (this.log.childElementCount > 500) this.log.firstElementChild!.remove();
    this.log.scrollTop = this.log.scrollHeight;
    this.updateStats();
  }

  /** Prepare timeline + code panel for a new run. */
  start(engine: Engine): void {
    this.engine = engine;
    this.log.innerHTML = '';
    this.toolCount = 0;
    this.activeFile = null;
    this.userPickedFile = false;
    this.renderedLen = -1;
    for (const a of ALL_AGENTS) this.setAgentStatus(a.id, 'idle');

    this.timeline.innerHTML = '';
    const total = engine.duration;
    for (const s of engine.schedule) {
      const a = agentById(s.task.agent);
      const row = document.createElement('div');
      row.className = 'tl-row';
      row.innerHTML = `<span class="tl-name"></span><div class="tl-track"><div class="tl-bar"></div></div>`;
      row.querySelector('.tl-name')!.textContent = a.name;
      const bar = row.querySelector<HTMLElement>('.tl-bar')!;
      bar.style.left = `${(s.dispatchAt / total) * 100}%`;
      bar.style.width = `${((s.reportAt - s.dispatchAt) / total) * 100}%`;
      bar.style.setProperty('--agent', hex(a.color));
      bar.dataset.task = s.task.id;
      bar.title = `${a.name}: ${s.task.title}`;
      bar.textContent = s.task.title;
      this.timeline.appendChild(row);
    }

    this.fileTabs.innerHTML = '';
    for (const f of engine.plan.files) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'file-tab pending';
      b.dataset.path = f.path;
      b.textContent = f.path.split('/').pop()!;
      b.title = f.path;
      b.addEventListener('click', () => {
        this.userPickedFile = true;
        this.selectFile(f.path);
      });
      this.fileTabs.appendChild(b);
    }
    this.codeView.innerHTML = '<div class="code-empty">Đang chờ General agent viết code…</div>';
    this.updateStats();
  }

  private selectFile(path: string): void {
    this.activeFile = path;
    this.renderedLen = -1;
    this.fileTabs.querySelectorAll<HTMLElement>('.file-tab').forEach((t) => t.classList.toggle('active', t.dataset.path === path));
  }

  showTab(tab: 'log' | 'code'): void {
    document.querySelectorAll<HTMLElement>('.tab[data-tab]').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
    $('log-pane').hidden = tab !== 'log';
    $('code-pane').hidden = tab !== 'code';
  }

  /** Called every frame. */
  update(): void {
    const engine = this.engine;
    if (!engine) return;
    const time = engine.time;
    // Track starts after the 84px name column + 8px gap.
    this.playhead.style.left = `calc(92px + (100% - 92px) * ${engine.progress.toFixed(4)})`;
    this.clock.textContent = `${time.toFixed(1)}s / ${engine.duration.toFixed(1)}s`;

    for (const bar of this.timeline.querySelectorAll<HTMLElement>('.tl-bar')) {
      const s = engine.schedule.find((x) => x.task.id === bar.dataset.task)!;
      bar.dataset.phase = time >= s.reportAt ? 'done' : time >= s.dispatchAt ? 'active' : 'pending';
    }

    let latestWriting: string | null = null;
    for (const f of engine.plan.files) {
      const p = engine.fileProgress(f.path);
      const tab = this.fileTabs.querySelector<HTMLElement>(`[data-path="${CSS.escape(f.path)}"]`)!;
      tab.classList.toggle('pending', p === null);
      tab.classList.toggle('writing', p !== null && p < 1);
      if (p !== null && p < 1) latestWriting = f.path;
    }
    if (latestWriting && !this.userPickedFile && latestWriting !== this.activeFile) {
      this.selectFile(latestWriting);
      this.showTab('code');
    } else if (!this.activeFile) {
      // e.g. after skipping to the end: nothing was "being written" on any frame.
      const firstWritten = engine.plan.files.find((f) => engine.fileProgress(f.path) !== null);
      if (firstWritten) this.selectFile(firstWritten.path);
    }
    if (!this.activeFile) return;

    const file = engine.plan.files.find((f) => f.path === this.activeFile)!;
    const p = engine.fileProgress(file.path) ?? 0;
    const len = Math.floor(file.content.length * p);
    if (len === this.renderedLen) return;
    this.renderedLen = len;
    const caret = p < 1 ? '<span class="caret"></span>' : '';
    this.codeView.innerHTML = `<div class="code-path">${escapeHtml(file.path)}</div><pre><code>${highlight(
      file.content.slice(0, len),
    )}${caret}</code></pre>`;
    const pre = this.codeView.querySelector('pre')!;
    pre.scrollTop = pre.scrollHeight;
  }

  private nameOf(id: AgentId): string {
    return this.names.get(id) ?? agentById(id).name;
  }

  /** Relabel a desk with the real sub-agent type sitting at it (null restores the default). */
  setAgentName(id: AgentId, name: string | null): void {
    if (name) this.names.set(id, name);
    else this.names.delete(id);
    const strong = this.roster.querySelector(`[data-agent="${id}"] strong`);
    if (strong) strong.textContent = this.nameOf(id);
  }

  /** Clear every panel; used when the mode or the followed session changes. */
  reset(emptyText: string): void {
    this.engine = null;
    this.toolCount = 0;
    this.liveFiles = new Map();
    this.liveRows = '';
    this.activeFile = null;
    this.userPickedFile = false;
    this.renderedLen = -1;
    this.log.innerHTML = '';
    const empty = document.createElement('li');
    empty.className = 'log-empty';
    empty.textContent = emptyText;
    this.log.appendChild(empty);
    this.timeline.innerHTML = '';
    this.fileTabs.innerHTML = '';
    this.codeView.innerHTML = '<div class="code-empty">Chưa có code.</div>';
    this.clock.textContent = '0.0s';
    for (const a of ALL_AGENTS) {
      this.setAgentStatus(a.id, 'idle');
      this.setAgentName(a.id, null);
    }
    this.setStats({ tasks: 0, agents: 0, tools: 0, files: 0 });
  }

  setStats(s: { tasks: number; agents: number; tools: number; files: number }): void {
    this.statsEl.innerHTML = [
      ['Task', s.tasks],
      ['Sub-agent', s.agents],
      ['Tool call', s.tools],
      ['File', s.files],
    ]
      .map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`)
      .join('');
  }

  /** A file written or edited during a live session. */
  setLiveFile(file: LiveFile): void {
    const isNew = !this.liveFiles.has(file.path);
    this.liveFiles.set(file.path, file);
    if (isNew) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'file-tab';
      b.dataset.path = file.path;
      b.textContent = file.path.split(/[\\/]/).pop()!;
      b.title = file.path;
      b.addEventListener('click', () => {
        this.userPickedFile = true;
        this.selectFile(file.path);
        this.renderLiveFile();
      });
      this.fileTabs.appendChild(b);
    }
    if (!this.userPickedFile || this.activeFile === file.path) {
      this.selectFile(file.path);
      this.renderLiveFile();
    }
  }

  private renderLiveFile(): void {
    const file = this.activeFile ? this.liveFiles.get(this.activeFile) : undefined;
    if (!file) return;
    const op = file.op === 'write' ? 'Write · toàn bộ file' : 'Edit · đoạn thay đổi';
    this.codeView.innerHTML = `<div class="code-path">${escapeHtml(file.path)} <span class="code-op">${op}</span></div><pre><code>${highlight(
      file.content,
    )}</code></pre>`;
  }

  /** Gantt of sub-agent runs for a live session; `now` and item times are ms since epoch. */
  updateLive(items: LiveTimelineItem[], t0: number, now: number): void {
    const end = Math.max(now, t0 + 1000);
    const span = end - t0;
    this.clock.textContent = formatDuration(span);
    const sig = items.map((i) => `${i.key}:${i.agent}:${i.label}`).join('|');
    if (sig !== this.liveRows) {
      this.liveRows = sig;
      this.timeline.innerHTML = '';
      for (const item of items) {
        const a = agentById(item.agent);
        const row = document.createElement('div');
        row.className = 'tl-row';
        row.innerHTML = `<span class="tl-name"></span><div class="tl-track"><div class="tl-bar"></div></div>`;
        row.querySelector('.tl-name')!.textContent = item.label;
        const bar = row.querySelector<HTMLElement>('.tl-bar')!;
        bar.style.setProperty('--agent', hex(a.color));
        bar.dataset.task = item.key;
        bar.title = item.title;
        bar.textContent = item.title;
        this.timeline.appendChild(row);
      }
    }
    const bars = this.timeline.querySelectorAll<HTMLElement>('.tl-bar');
    items.forEach((item, i) => {
      const bar = bars[i];
      if (!bar) return;
      const stop = item.end ?? end;
      bar.style.left = `${((item.start - t0) / span) * 100}%`;
      bar.style.width = `max(4px, ${((stop - item.start) / span) * 100}%)`;
      bar.dataset.phase = item.end === null ? 'active' : 'done';
      bar.classList.toggle('failed', item.failed);
    });
    this.playhead.style.left = 'calc(100% - 1px)';
  }

  private updateStats(): void {
    if (!this.engine) {
      // Live mode: only the tool counter is tracked here; main sets the rest via setStats.
      const tools = this.statsEl.querySelectorAll('b')[2];
      if (tools) tools.textContent = String(this.toolCount);
      return;
    }
    const e = this.engine;
    const tasks = e?.schedule.length ?? 0;
    const agents = e ? new Set(e.schedule.map((s) => s.task.agent)).size : 0;
    const files = e?.plan.files.length ?? 0;
    this.statsEl.innerHTML = [
      ['Task', tasks],
      ['Sub-agent', agents],
      ['Tool call', this.toolCount],
      ['File', files],
    ]
      .map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`)
      .join('');
  }
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
