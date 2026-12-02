import type { SendRequest } from './room';
import { type Mail, type SessionView, USER } from './model';

/** Made-up sessions so the Sessions screen can be tried without Claude Code (Demo mode). */
const CAST: { id: string; species: string; project: string; script: [SessionView['state'], string][] }[] = [
  {
    id: 'demo-dino',
    species: 'dino',
    project: 'shop-web',
    script: [
      ['working', 'Edit(CartPage.tsx)'],
      ['thinking', 'Đang suy nghĩ…'],
      ['working', 'Bash(npm run build)'],
      ['done', 'Đã thêm trang giỏ hàng'],
    ],
  },
  {
    id: 'demo-chicken',
    species: 'chicken',
    project: 'api-server',
    script: [
      ['working', 'Grep(router.post)'],
      ['working', 'Edit(orders.ts)'],
      ['waiting', '⏳ Chờ bạn cấp quyền'],
      ['idle', 'Sẵn sàng nhận việc'],
    ],
  },
  {
    id: 'demo-fish',
    species: 'fish',
    project: 'mobile-app',
    script: [
      ['idle', 'Sẵn sàng nhận việc'],
      ['idle', 'Sẵn sàng nhận việc'],
      ['thinking', 'Đang suy nghĩ…'],
      ['working', 'Read(App.tsx)'],
    ],
  },
  {
    id: 'demo-cat',
    species: 'cat',
    project: 'docs-site',
    script: [
      ['done', 'README đã cập nhật'],
      ['idle', 'Sẵn sàng nhận việc'],
      ['idle', 'Sẵn sàng nhận việc'],
      ['working', 'Write(guide.md)'],
    ],
  },
];

const REPLIES: Record<string, string> = {
  test: 'Đã chạy npm test: 42 test pass, 0 fail. Thêm 3 test mới cho giỏ hàng.',
  dev: 'Xong: đã thêm endpoint và cập nhật client. Build pass.',
  review: 'Review xong: 1 lỗi null khi giỏ hàng rỗng (CartPage.tsx:48), còn lại ổn.',
  fix: 'Đã sửa lỗi và thêm test tái hiện. Test pass.',
  docs: 'README đã có mục mới cho tính năng vừa thêm.',
  chat: 'Đã nhận, mình làm ngay nhé!',
};

export class DemoSessions {
  private readonly started = Date.now();
  private readonly mail: Mail[] = [];
  private nextId = 1;
  /** Busy-until per session while it handles a demo message. */
  private readonly busy = new Map<string, number>();
  onChange: (m: Mail, prev: Mail | undefined) => void = () => {};

  views(now = Date.now()): SessionView[] {
    const step = Math.floor((now - this.started) / 4500);
    return CAST.map((c, i) => {
      let [state, bubble] = c.script[(step + i) % c.script.length];
      if ((this.busy.get(c.id) ?? 0) > now) [state, bubble] = ['working', 'Đang làm việc được giao…'];
      return {
        id: c.id,
        species: c.species,
        project: c.project,
        state,
        bubble,
        lastPrompt: '',
        listening: true,
        firstTs: this.started + i,
        lastTs: now - ((step + i) % 3) * 7000,
      };
    });
  }

  messages(): Mail[] {
    return this.mail;
  }

  send(req: SendRequest): void {
    const now = Date.now();
    const m: Mail = { ...req, id: `d${this.nextId++}`, replyTo: null, status: 'queued', createdAt: now, deliveredAt: null, repliedAt: null, reply: null };
    this.mail.push(m);
    this.onChange(m, undefined);
    this.later(900, m, { status: 'delivered', deliveredAt: now + 900 });
    this.busy.set(req.to, now + 4200);
    const answer = REPLIES[req.kind] ?? REPLIES.chat;
    this.later(4200, m, { status: req.wantReply ? 'replied' : 'done', repliedAt: now + 4200, reply: answer }, () => {
      if (!req.wantReply || req.from === USER) return;
      const back: Mail = {
        id: `d${this.nextId++}`,
        from: req.to,
        to: req.from,
        kind: 'reply',
        text: answer,
        wantReply: false,
        replyTo: m.id,
        status: 'delivered',
        createdAt: Date.now(),
        deliveredAt: Date.now(),
        repliedAt: null,
        reply: null,
      };
      this.mail.push(back);
      this.onChange(back, undefined);
    });
  }

  private later(ms: number, m: Mail, patch: Partial<Mail>, then?: () => void): void {
    setTimeout(() => {
      const prev = { ...m };
      Object.assign(m, patch);
      this.onChange(m, prev);
      then?.();
    }, ms);
  }
}
