#!/usr/bin/env node
// Send a message to another Claude Code session through Agent Office.
//   node send.mjs --list
//   node send.mjs --from <session> --to <session|character|project> [--kind test] [--no-reply] "text"
const args = process.argv.slice(2);
const opts = { port: Number(process.env.AGENT_OFFICE_PORT) || 4317, kind: 'chat', wantReply: true, from: 'user', to: '', list: false };
const words = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--list' || a === '-l') opts.list = true;
  else if (a === '--from') opts.from = args[++i];
  else if (a === '--to') opts.to = args[++i];
  else if (a === '--kind') opts.kind = args[++i];
  else if (a === '--port') opts.port = Number(args[++i]);
  else if (a === '--no-reply') opts.wantReply = false;
  else words.push(a);
}
const base = `http://127.0.0.1:${opts.port}`;

async function roster() {
  const res = await fetch(`${base}/api/sessions`);
  if (!res.ok) throw new Error(`bridge trả về ${res.status}`);
  return (await res.json()).sessions;
}

const project = (cwd) => (cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() : '');

async function main() {
  const sessions = await roster().catch((e) => {
    throw new Error(`Không kết nối được Agent Office ở ${base} (${e.message}). Chạy: npx agent-office-3d`);
  });
  if (opts.list) {
    if (!sessions.length) return console.log('Chưa có phiên nào.');
    for (const s of sessions) {
      const state = s.ended ? 'đã đóng' : s.listening ? 'đang nghe tin nhắn' : 'chưa nghe (đang bận hoặc chưa cài hook)';
      console.log(`${s.character.padEnd(8)} ${s.session_id}  ${project(s.cwd).padEnd(20)} ${state}`);
    }
    return;
  }
  const text = words.join(' ').trim();
  if (!opts.to || !text) throw new Error('Cần --to <phiên> và nội dung tin nhắn. Xem danh sách: --list');
  const want = opts.to.toLowerCase();
  const matches = sessions.filter(
    (s) => s.session_id === opts.to || s.session_id.startsWith(opts.to) || s.character === want || project(s.cwd).toLowerCase() === want,
  );
  const open = matches.filter((s) => !s.ended);
  const target = (open.length ? open : matches)[0];
  if (!target) throw new Error(`Không tìm thấy phiên "${opts.to}". Xem danh sách: --list`);
  if ((open.length || matches.length) > 1) console.error(`Có nhiều phiên khớp "${opts.to}", gửi tới ${target.character} ${target.session_id}.`);
  const res = await fetch(`${base}/api/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from: opts.from, to: target.session_id, kind: opts.kind, text, wantReply: opts.wantReply }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `bridge trả về ${res.status}`);
  console.log(
    `Đã gửi ${body.id} tới ${target.character} (${project(target.cwd) || target.session_id}).` +
      (target.listening ? ' Phiên đó sẽ nhận ngay.' : ' Phiên đó sẽ nhận khi xong lượt hiện tại.') +
      (opts.wantReply ? ' Câu trả lời sẽ được gửi lại cho bạn.' : ''),
  );
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
