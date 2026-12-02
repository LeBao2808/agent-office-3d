// Session roster and mailbox: who each Claude Code session is (a chibi character), and the
// messages people and sessions send each other. Pure state, no I/O, so it is easy to test.
import { createHash } from 'node:crypto';

/** Character ids; the web app owns the artwork and names (src/sessions/species.ts). */
export const SPECIES = ['dino', 'chicken', 'fish', 'cat', 'frog', 'penguin', 'fox', 'bunny', 'octopus', 'duck', 'bear', 'owl'];

export const USER = 'user';
const MAX_MESSAGES = 500;
const MAX_TEXT = 8000;
/** A Stop sooner than this after delivery ends the turn that was already running, not the reply. */
export const REPLY_GRACE_MS = 1500;
/** A watcher that polled this recently still counts as listening between polls. */
export const LISTEN_TTL_MS = 45_000;
export const KINDS = ['chat', 'dev', 'test', 'review', 'fix', 'docs', 'reply'];

function hashIndex(id) {
  return createHash('sha1').update(id).digest().readUInt32BE(0) % SPECIES.length;
}

export class Mailroom {
  constructor() {
    /** sessionId → { character, cwd, ended, lastTs } */
    this.sessions = new Map();
    /** Message[] oldest first. */
    this.messages = [];
    /** sessionId → { token, at, waiting: Set<fn> } */
    this.watchers = new Map();
    this.nextId = 1;
  }

  /** The character a session plays: stable per id, unique while the roster has free ones. */
  characterOf(sessionId) {
    let s = this.sessions.get(sessionId);
    if (!s) {
      const taken = new Set([...this.sessions.values()].map((x) => x.character));
      const start = hashIndex(sessionId);
      let character = SPECIES[start];
      for (let i = 0; i < SPECIES.length; i++) {
        const c = SPECIES[(start + i) % SPECIES.length];
        if (!taken.has(c)) {
          character = c;
          break;
        }
      }
      s = { character, cwd: '', ended: false, busy: false, lastTs: 0 };
      this.sessions.set(sessionId, s);
    }
    return s.character;
  }

  /**
   * A hook event arrived. Returns messages that changed (replies captured, or new reply mail),
   * so the server can broadcast them.
   */
  observe(ev, now = Date.now()) {
    if (!ev.session_id) return [];
    this.characterOf(ev.session_id);
    const s = this.sessions.get(ev.session_id);
    s.lastTs = now;
    if (ev.cwd && !s.cwd) s.cwd = ev.cwd;
    // Mail is only handed over between turns, so the next Stop really answers it.
    if (ev.hook_event_name === 'UserPromptSubmit' || (ev.hook_event_name === 'PreToolUse' && !ev.agent_id)) s.busy = true;
    if (ev.hook_event_name === 'SessionStart') {
      s.ended = false;
      s.busy = false;
    }
    if (ev.hook_event_name === 'SessionEnd') {
      s.ended = true;
      s.busy = false;
      this.dropWatcher(ev.session_id);
    }
    if (ev.hook_event_name !== 'Stop') return [];
    s.busy = false;
    const changed = [];
    for (const m of this.messages) {
      if (m.to !== ev.session_id || m.status !== 'delivered' || now - m.deliveredAt < REPLY_GRACE_MS) continue;
      m.status = m.wantReply ? 'replied' : 'done';
      m.reply = typeof ev.last_assistant_message === 'string' ? ev.last_assistant_message.slice(0, MAX_TEXT) : '';
      m.repliedAt = now;
      changed.push(m);
      if (m.wantReply && m.from !== USER && this.sessions.has(m.from)) {
        changed.push(this.send({ from: m.to, to: m.from, kind: 'reply', text: m.reply || '(không có nội dung)', wantReply: false, replyTo: m.id }, now));
      }
    }
    return changed;
  }

  /** Validate and queue a message. Throws Error with a user-facing reason. */
  send({ from, to, kind = 'chat', text, wantReply = true, replyTo = null }, now = Date.now()) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Tin nhắn trống');
    if (typeof to !== 'string' || !this.sessions.has(to)) throw new Error('Không tìm thấy phiên nhận');
    if (from !== USER && (typeof from !== 'string' || !this.sessions.has(from))) throw new Error('Không tìm thấy phiên gửi');
    if (from === to) throw new Error('Phiên gửi và phiên nhận phải khác nhau');
    if (!KINDS.includes(kind)) kind = 'chat';
    const msg = {
      id: `m${this.nextId++}`,
      from,
      to,
      kind,
      text: text.trim().slice(0, MAX_TEXT),
      wantReply: !!wantReply,
      replyTo,
      status: 'queued',
      createdAt: now,
      deliveredAt: null,
      repliedAt: null,
      reply: null,
    };
    this.messages.push(msg);
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    return msg;
  }

  /** Queued messages for a session, marked delivered (none while it is mid-turn). */
  take(sessionId, now = Date.now()) {
    if (this.sessions.get(sessionId)?.busy) return [];
    const out = this.messages.filter((m) => m.to === sessionId && m.status === 'queued');
    for (const m of out) {
      m.status = 'delivered';
      m.deliveredAt = now;
    }
    return out;
  }

  /** Mail waiting that can be handed over now. */
  pending(sessionId) {
    if (this.sessions.get(sessionId)?.busy) return false;
    return this.messages.some((m) => m.to === sessionId && m.status === 'queued');
  }

  /**
   * A watcher for `sessionId` checked in. A newer token replaces the old watcher. Returns
   * false when this token has been superseded (that watcher should exit).
   */
  checkIn(sessionId, token, now = Date.now()) {
    const w = this.watchers.get(sessionId);
    if (w && w.token !== token) {
      if (token < w.token) return false;
      for (const wake of w.waiting) wake('superseded');
      w.waiting.clear();
    }
    if (!w || w.token !== token) this.watchers.set(sessionId, { token, at: now, waiting: w && w.token === token ? w.waiting : new Set() });
    else w.at = now;
    return true;
  }

  dropWatcher(sessionId) {
    const w = this.watchers.get(sessionId);
    if (!w) return;
    for (const wake of w.waiting) wake('ended');
    this.watchers.delete(sessionId);
  }

  isListening(sessionId, now = Date.now()) {
    const w = this.watchers.get(sessionId);
    return !!w && (w.waiting.size > 0 || now - w.at < LISTEN_TTL_MS);
  }

  listening(now = Date.now()) {
    return [...this.watchers.keys()].filter((id) => this.isListening(id, now));
  }

  /** Sessions for `send.mjs --list` and the web app. */
  roster(now = Date.now()) {
    return [...this.sessions.entries()].map(([id, s]) => ({
      session_id: id,
      character: s.character,
      cwd: s.cwd,
      ended: s.ended,
      busy: s.busy,
      listening: this.isListening(id, now),
      lastTs: s.lastTs,
    }));
  }
}

/** The text a session sees when a message wakes it. */
export function deliveryText(msgs, { roster, sendScript }) {
  const who = (id) => {
    if (id === USER) return 'người dùng (qua Agent Office)';
    const s = roster.find((r) => r.session_id === id);
    const project = s?.cwd ? s.cwd.split(/[\\/]/).filter(Boolean).pop() : '';
    return `phiên ${s?.character ?? '?'}${project ? ` · ${project}` : ''} (session ${id})`;
  };
  const label = { chat: 'Tin nhắn', dev: 'Việc dev', test: 'Việc test', review: 'Review', fix: 'Sửa lỗi', docs: 'Viết docs', reply: 'Trả lời' };
  const parts = msgs.map((m) => {
    const head = `📨 ${label[m.kind] ?? 'Tin nhắn'} từ ${who(m.from)}:`;
    const tail =
      m.kind === 'reply'
        ? 'Đây là câu trả lời cho việc bạn đã nhờ phiên kia. Đọc và tiếp tục công việc của bạn nếu cần.'
        : m.wantReply
          ? 'Hãy làm theo yêu cầu này. Khi bạn kết thúc lượt, câu trả lời cuối của bạn sẽ tự động được gửi lại cho người gửi.'
          : 'Hãy làm theo yêu cầu này.';
    return `${head}\n${m.text}\n\n${tail}`;
  });
  const help = sendScript
    ? `\n\nĐể nhắn cho một phiên khác: node "${sendScript}" --list (xem danh sách), rồi node "${sendScript}" --from ${msgs[0]?.to} --to <session hoặc tên con vật> "nội dung".`
    : '';
  return `${parts.join('\n\n---\n\n')}${help}`;
}
