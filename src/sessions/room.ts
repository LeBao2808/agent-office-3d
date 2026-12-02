import { truncate } from '../live/events';
import { KIND_LABEL, KINDS, type Mail, type MailKind, STATUS_LABEL, type SessionView, USER } from './model';
import { speciesOf } from './species';

export interface SendRequest {
  from: string;
  to: string;
  kind: MailKind;
  text: string;
  wantReply: boolean;
}

const STATE_LABEL: Record<SessionView['state'], string> = {
  working: 'Đang làm việc',
  thinking: 'Đang suy nghĩ',
  waiting: 'Chờ bạn cấp quyền',
  idle: 'Đang rảnh',
  done: 'Vừa xong việc',
  ended: 'Đã đóng',
};

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} phút`;
  return `${Math.round(s / 3600)} giờ`;
}

const LAPTOP = `<svg class="laptop" viewBox="0 0 60 34" aria-hidden="true"><rect x="8" y="2" width="44" height="26" rx="3" fill="#2b3350"/><rect x="11" y="5" width="38" height="20" rx="1.5" fill="#7fd1ff"/><path d="M15 10h16M15 15h24M15 20h12" stroke="#2b3350" stroke-width="2" stroke-linecap="round"/><rect x="2" y="28" width="56" height="5" rx="2.5" fill="#46507a"/></svg>`;

/**
 * The Sessions screen: every Claude Code session is a chibi critter in a meadow, and a mail
 * panel lets you (or one session) hand work to another session.
 */
export class SessionsRoom {
  /** Return an error message, or null when the message was accepted. */
  onSend: (req: SendRequest) => Promise<string | null> = async () => null;

  private readonly critters: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly flyLayer: HTMLElement;
  private readonly list: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly fromSel: HTMLSelectElement;
  private readonly toSel: HTMLSelectElement;
  private readonly text: HTMLTextAreaElement;
  private readonly reply: HTMLInputElement;
  private readonly hint: HTMLElement;
  private readonly sendBtn: HTMLButtonElement;
  private kind: MailKind = 'chat';
  private sessions: SessionView[] = [];
  private mail: Mail[] = [];
  private from = USER;
  private to = '';
  private readonly cards = new Map<string, HTMLElement>();
  private listSig = '';

  constructor(private readonly root: HTMLElement) {
    const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
    this.critters = $('.critters');
    this.empty = $('.meadow-empty');
    this.flyLayer = $('.fly-layer');
    this.list = $('.mail-list');
    this.form = $('.mail-form');
    this.fromSel = $('#mail-from');
    this.toSel = $('#mail-to');
    this.text = $('#mail-text');
    this.reply = $('#mail-reply');
    this.hint = $('.mail-hint');
    this.sendBtn = $('.mail-send');

    const kinds = $('.mail-kinds');
    for (const k of KINDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip kind-chip';
      b.dataset.kind = k.kind;
      b.textContent = `${k.icon} ${k.label}`;
      b.addEventListener('click', () => this.pickKind(k.kind));
      kinds.append(b);
    }
    this.pickKind('chat');

    this.fromSel.addEventListener('change', () => this.setRoute(this.fromSel.value, this.to));
    this.toSel.addEventListener('change', () => this.setRoute(this.from, this.toSel.value));
    this.text.addEventListener('input', () => this.refreshForm());
    this.text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) this.form.requestSubmit();
    });
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.submit();
    });
  }

  private pickKind(kind: MailKind): void {
    const prev = KINDS.find((k) => k.kind === this.kind);
    const next = KINDS.find((k) => k.kind === kind)!;
    this.kind = kind;
    // Swap the template only if the text is still the previous template (or empty).
    if (!this.text.value.trim() || this.text.value === prev?.template) this.text.value = next.template;
    this.root.querySelectorAll<HTMLButtonElement>('.kind-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
    this.refreshForm();
  }

  /** Choose sender and recipient (clicking critters does this too). */
  setRoute(from: string, to: string): void {
    from = from || USER;
    if (from === to) {
      // Keep whichever side just changed; the other one gives way.
      if (to !== this.to) from = USER;
      else to = '';
    }
    this.from = from;
    this.to = to;
    this.syncSelects();
    this.paintRoles();
    this.refreshForm();
  }

  update(sessions: SessionView[], mail: Mail[], now = Date.now()): void {
    this.sessions = sessions;
    this.mail = mail;
    const ids = new Set(sessions.map((s) => s.id));
    if (this.from !== USER && !ids.has(this.from)) this.from = USER;
    if (this.to && !ids.has(this.to)) this.to = '';
    if (!this.to) this.to = sessions.find((s) => s.state !== 'ended' && s.id !== this.from)?.id ?? '';
    this.renderCritters(now);
    this.renderMail(now);
    this.syncSelects();
    this.paintRoles();
    this.refreshForm();
  }

  /** Animate an envelope between two critters (or from the compose box). */
  fly(from: string, to: string, kind: 'mail' | 'reply'): void {
    const src = from === USER ? this.form : this.cards.get(from)?.querySelector('.critter-art');
    const dst = to === USER ? this.form : this.cards.get(to)?.querySelector('.critter-art');
    if (!src || !dst || this.root.hidden) return;
    const box = this.root.getBoundingClientRect();
    const a = src.getBoundingClientRect();
    const b = dst.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = `envelope ${kind}`;
    el.textContent = kind === 'reply' ? '💬' : '✉️';
    const x0 = a.left + a.width / 2 - box.left;
    const y0 = a.top + a.height / 3 - box.top;
    const x1 = b.left + b.width / 2 - box.left;
    const y1 = b.top + b.height / 3 - box.top;
    el.style.left = `${x0}px`;
    el.style.top = `${y0}px`;
    this.flyLayer.append(el);
    const lift = Math.min(160, 40 + Math.hypot(x1 - x0, y1 - y0) / 3);
    el.animate(
      [
        { transform: 'translate(-50%, -50%) scale(.6)', opacity: 0 },
        { transform: `translate(calc(-50% + ${(x1 - x0) / 2}px), calc(-50% + ${(y1 - y0) / 2 - lift}px)) scale(1.25) rotate(-8deg)`, opacity: 1, offset: 0.5 },
        { transform: `translate(calc(-50% + ${x1 - x0}px), calc(-50% + ${y1 - y0}px)) scale(.8)`, opacity: 0.9 },
      ],
      { duration: 1100, easing: 'cubic-bezier(.4,.1,.3,1)' },
    ).onfinish = () => el.remove();
  }

  // ------------------------------------------------------------------ critters

  private renderCritters(now: number): void {
    const seen = new Set<string>();
    this.empty.hidden = this.sessions.length > 0;
    this.sessions.forEach((s, i) => {
      seen.add(s.id);
      let card = this.cards.get(s.id);
      if (!card) {
        card = this.createCard(s);
        this.cards.set(s.id, card);
      }
      if (this.critters.children[i] !== card) this.critters.insertBefore(card, this.critters.children[i] ?? null);
      const sp = speciesOf(s.species, s.id);
      card.dataset.state = s.state;
      card.dataset.listening = String(s.listening);
      card.style.setProperty('--accent', sp.color);
      card.style.setProperty('--i', String(i));
      const set = (sel: string, text: string) => {
        const el = card!.querySelector<HTMLElement>(sel)!;
        if (el.textContent !== text) el.textContent = text;
      };
      set('.critter-bubble', s.bubble || STATE_LABEL[s.state]);
      set('.critter-proj', s.project);
      set('.critter-state', `${STATE_LABEL[s.state]} · ${ago(s.lastTs, now)} trước`);
      set('.critter-ear', s.listening ? '📬 Nghe tin nhắn' : s.state === 'ended' ? '' : '📭 Chưa nghe');
      const waiting = this.mail.filter((m) => m.to === s.id && m.status === 'queued').length;
      set('.critter-mailbox', waiting ? `✉ ${waiting}` : '');
      card.title = s.lastPrompt ? `Yêu cầu gần nhất: ${truncate(s.lastPrompt, 200)}` : sp.name;
    });
    for (const [id, card] of this.cards) {
      if (!seen.has(id)) {
        card.remove();
        this.cards.delete(id);
      }
    }
  }

  private createCard(s: SessionView): HTMLElement {
    const sp = speciesOf(s.species, s.id);
    const card = document.createElement('div');
    card.className = 'critter';
    card.dataset.session = s.id;
    card.dataset.species = sp.id;
    card.innerHTML = `
      <div class="critter-bubble"></div>
      <button type="button" class="critter-art" title="Chọn làm phiên nhận">
        <span class="critter-body">${sp.svg}</span>${LAPTOP}
        <span class="critter-zzz">z<i>z</i><b>z</b></span>
        <span class="critter-think">💭</span>
        <span class="critter-alert">❗</span>
        <span class="critter-mailbox"></span>
        <span class="role-tag"></span>
      </button>
      <div class="critter-name">${sp.emoji} ${esc(sp.name)}</div>
      <div class="critter-proj"></div>
      <div class="critter-state"></div>
      <div class="critter-ear"></div>
      <div class="critter-actions">
        <button type="button" data-act="from">Gửi từ phiên này</button>
        <button type="button" data-act="to">Gửi tới</button>
      </div>`;
    card.querySelector('.critter-art')!.addEventListener('click', () => this.clickCritter(s.id));
    card.querySelector('[data-act="to"]')!.addEventListener('click', () => this.setRoute(this.from === s.id ? USER : this.from, s.id));
    card.querySelector('[data-act="from"]')!.addEventListener('click', () => this.setRoute(s.id, this.to === s.id ? '' : this.to));
    return card;
  }

  /** Clicking a critter always makes it the recipient ("Gửi từ phiên này" picks the sender). */
  private clickCritter(id: string): void {
    this.setRoute(this.from === id ? USER : this.from, id);
    this.text.focus({ preventScroll: true });
  }

  private paintRoles(): void {
    for (const [id, card] of this.cards) {
      const role = id === this.to ? 'to' : id === this.from ? 'from' : '';
      card.dataset.role = role;
      const tag = card.querySelector<HTMLElement>('.role-tag')!;
      tag.textContent = role === 'to' ? 'Nhận' : role === 'from' ? 'Gửi' : '';
    }
  }

  // ------------------------------------------------------------------ mail panel

  private label(id: string): string {
    if (id === USER) return '🧑 Bạn';
    const s = this.sessions.find((x) => x.id === id);
    const sp = speciesOf(s?.species, id);
    return `${sp.emoji} ${sp.name}${s ? ` · ${s.project}` : ''}`;
  }

  private syncSelects(): void {
    const open = this.sessions.filter((s) => s.state !== 'ended');
    const fill = (sel: HTMLSelectElement, opts: [string, string][], value: string) => {
      const sig = JSON.stringify(opts);
      if (sel.dataset.sig !== sig) {
        sel.dataset.sig = sig;
        sel.innerHTML = '';
        for (const [v, l] of opts) sel.add(new Option(l, v));
      }
      sel.value = value;
    };
    fill(this.fromSel, [[USER, '🧑 Bạn'], ...open.map((s): [string, string] => [s.id, this.label(s.id)])], this.from);
    fill(this.toSel, [['', '— chọn phiên nhận —'], ...open.map((s): [string, string] => [s.id, this.label(s.id)])], this.to);
  }

  private refreshForm(): void {
    const target = this.sessions.find((s) => s.id === this.to);
    let hint = '';
    if (!this.sessions.length) hint = 'Chưa có phiên Claude Code nào.';
    else if (!target) hint = 'Bấm vào một nhân vật để chọn phiên nhận.';
    else if (['working', 'thinking', 'waiting'].includes(target.state)) hint = 'Phiên này đang bận: tin sẽ được giao ngay khi nó xong lượt hiện tại.';
    else if (!target.listening) hint = 'Phiên này chưa nghe tin nhắn. Chạy lại npx agent-office-3d install rồi mở lại phiên đó (tin vẫn được giữ chờ).';
    else hint = `${this.label(this.to)} sẽ nhận ngay.`;
    this.hint.textContent = hint;
    this.reply.disabled = false;
    this.reply.parentElement!.title =
      this.from === USER ? 'Câu trả lời sẽ hiện ở đây' : 'Câu trả lời cuối của phiên nhận sẽ được gửi lại và đánh thức phiên gửi';
    this.sendBtn.disabled = !target || !this.text.value.trim();
  }

  private async submit(): Promise<void> {
    if (this.sendBtn.disabled) return;
    const req: SendRequest = { from: this.from, to: this.to, kind: this.kind, text: this.text.value.trim(), wantReply: this.reply.checked };
    this.sendBtn.disabled = true;
    const err = await this.onSend(req);
    if (err) {
      this.hint.textContent = `✗ ${err}`;
      this.sendBtn.disabled = false;
      return;
    }
    this.text.value = KINDS.find((k) => k.kind === this.kind)?.template ?? '';
    this.refreshForm();
  }

  private renderMail(now: number): void {
    const sig = this.mail.map((m) => `${m.id}:${m.status}`).join('|') + `#${Math.floor(now / 15000)}`;
    if (sig === this.listSig) return;
    this.listSig = sig;
    if (!this.mail.length) {
      this.list.innerHTML = `<li class="mail-empty">Chưa có tin nhắn. Chọn phiên nhận, chọn loại việc (Test, Dev…) rồi bấm Gửi. Phiên nhận sẽ tự thức dậy làm việc và trả lời.</li>`;
      return;
    }
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    this.list.innerHTML = this.mail
      .slice(-60)
      .map((m) => {
        const reply = m.reply && m.kind !== 'reply' ? `<div class="mail-answer"><span>${esc(this.label(m.to))} trả lời:</span>${esc(truncate(m.reply, 600))}</div>` : '';
        return `<li class="mail-item" data-status="${m.status}" data-kind="${m.kind}" data-id="${m.id}">
          <div class="mail-head"><span class="mail-route">${esc(this.label(m.from))} → ${esc(this.label(m.to))}</span><time>${ago(m.createdAt, now)}</time></div>
          <div class="mail-meta"><span class="mail-kind">${KIND_LABEL[m.kind]}</span><span class="mail-status">${STATUS_LABEL[m.status]}</span></div>
          <div class="mail-text">${esc(truncate(m.text, 600))}</div>${reply}
        </li>`;
      })
      .join('');
    if (atBottom) this.list.scrollTop = this.list.scrollHeight;
  }
}
