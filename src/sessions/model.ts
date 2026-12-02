import type { LiveTracker } from '../live/tracker';
import { truncate } from '../live/events';

export const USER = 'user';

export type MailKind = 'chat' | 'dev' | 'test' | 'review' | 'fix' | 'docs' | 'reply';
export type MailStatus = 'queued' | 'delivered' | 'replied' | 'done';

/** A message between you or a session and another session (shape from bridge/mail.mjs). */
export interface Mail {
  id: string;
  from: string;
  to: string;
  kind: MailKind;
  text: string;
  wantReply: boolean;
  replyTo: string | null;
  status: MailStatus;
  createdAt: number;
  deliveredAt: number | null;
  repliedAt: number | null;
  reply: string | null;
}

export type CritterState = 'working' | 'thinking' | 'waiting' | 'idle' | 'done' | 'ended';

/** What the Sessions screen shows for one Claude Code session. */
export interface SessionView {
  id: string;
  species: string | undefined;
  project: string;
  state: CritterState;
  /** Speech bubble: current tool, last answer, or what it is waiting for. */
  bubble: string;
  lastPrompt: string;
  listening: boolean;
  firstTs: number;
  lastTs: number;
}

export const KINDS: { kind: MailKind; label: string; icon: string; template: string }[] = [
  { kind: 'chat', label: 'Nhắn', icon: '💬', template: '' },
  { kind: 'dev', label: 'Dev', icon: '🛠', template: 'Hãy làm phần việc sau: ' },
  { kind: 'test', label: 'Test', icon: '🧪', template: 'Hãy viết và chạy test cho thay đổi gần nhất, rồi báo lại kết quả (pass/fail, lỗi nào).' },
  { kind: 'review', label: 'Review', icon: '🔍', template: 'Hãy review các thay đổi chưa commit trong repo của bạn và liệt kê vấn đề quan trọng nhất.' },
  { kind: 'fix', label: 'Sửa lỗi', icon: '🐞', template: 'Có lỗi cần sửa: ' },
  { kind: 'docs', label: 'Docs', icon: '📝', template: 'Hãy cập nhật README cho những gì vừa thay đổi.' },
];

export const KIND_LABEL: Record<MailKind, string> = {
  chat: 'Nhắn',
  dev: 'Dev',
  test: 'Test',
  review: 'Review',
  fix: 'Sửa lỗi',
  docs: 'Docs',
  reply: 'Trả lời',
};

export const STATUS_LABEL: Record<MailStatus, string> = {
  queued: 'Đang chờ nhận',
  delivered: 'Đang xử lý',
  replied: 'Đã trả lời',
  done: 'Xong',
};

/** Messages and which sessions have an inbox watcher, as streamed by the bridge. */
export class MailBox {
  readonly byId = new Map<string, Mail>();
  listening = new Set<string>();

  reset(snapshot: { messages: Mail[]; listening: string[] }): void {
    this.byId.clear();
    for (const m of snapshot.messages) this.byId.set(m.id, m);
    this.listening = new Set(snapshot.listening);
  }

  /** Returns the previous version of the message, if any. */
  upsert(m: Mail): Mail | undefined {
    const prev = this.byId.get(m.id);
    this.byId.set(m.id, m);
    return prev;
  }

  list(): Mail[] {
    return [...this.byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en', { numeric: true }));
  }

  /** Unread mail waiting for a session. */
  waitingFor(id: string): number {
    let n = 0;
    for (const m of this.byId.values()) if (m.to === id && m.status === 'queued') n++;
    return n;
  }
}

export function critterState(t: LiveTracker): CritterState {
  if (t.ended) return 'ended';
  if (t.claudeStatus === 'assigned') return 'waiting';
  if (t.active().length || t.claudeStatus === 'working') return 'working';
  if (t.claudeStatus === 'thinking') return 'thinking';
  return t.claudeStatus === 'done' ? 'done' : 'idle';
}

export function sessionView(t: LiveTracker, listening: boolean): SessionView {
  const state = critterState(t);
  const bubble = state === 'ended' ? 'Đã đóng phiên' : t.claudeText || (state === 'idle' ? 'Đang rảnh' : '');
  return {
    id: t.sessionId,
    species: t.character,
    project: t.project,
    state,
    bubble: truncate(bubble, 70),
    lastPrompt: t.lastPrompt,
    listening: listening && !t.ended,
    firstTs: t.startTs,
    lastTs: t.lastTs,
  };
}

/**
 * Who appears on screen: open sessions in the order they first appeared (so nobody jumps
 * around), then the few most recently closed ones.
 */
export function arrange(views: SessionView[], maxEnded = 4): SessionView[] {
  const open = views.filter((v) => v.state !== 'ended').sort((a, b) => a.firstTs - b.firstTs || a.id.localeCompare(b.id));
  const ended = views
    .filter((v) => v.state === 'ended')
    .sort((a, b) => b.lastTs - a.lastTs)
    .slice(0, maxEnded);
  return [...open, ...ended];
}
