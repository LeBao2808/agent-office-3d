// Agent Office 3D bridge: receives Claude Code hook events over HTTP and streams them to the
// browser with Server-Sent Events. Zero dependencies; listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mailroom, deliveryText } from './mail.mjs';

export const DEFAULT_PORT = 4317;
const BACKLOG = 3000;
const MAX_STRING = 16_000;
const MAX_BODY = 8 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function clip(value) {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}\n… (${value.length - MAX_STRING} more chars)` : value;
  if (Array.isArray(value)) return value.slice(0, 200).map(clip);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = clip(v);
    return out;
  }
  return value;
}

/** Keep what the visualiser needs; tool responses can be huge (file contents, logs). */
export function slimEvent(raw) {
  const keep = [
    'session_id', 'cwd', 'hook_event_name', 'permission_mode', 'agent_id', 'agent_type',
    'prompt', 'tool_name', 'tool_input', 'tool_use_id', 'error', 'is_interrupt', 'duration_ms',
    'last_assistant_message', 'message', 'title', 'notification_type', 'source', 'reason', 'model',
  ];
  const ev = {};
  for (const k of keep) if (raw[k] !== undefined) ev[k] = clip(raw[k]);
  const r = raw.tool_response;
  if (r && typeof r === 'object' && !Array.isArray(r)) {
    const slim = {};
    for (const k of ['status', 'agentId', 'type', 'filePath', 'interrupted', 'totalToolUseCount', 'totalDurationMs', 'totalTokens']) {
      if (r[k] !== undefined) slim[k] = r[k];
    }
    if (typeof r.stderr === 'string' && r.stderr) slim.stderr = r.stderr.slice(-2000);
    if (typeof r.stdout === 'string' && r.stdout) slim.stdout = r.stdout.slice(-2000);
    ev.tool_response = slim;
  }
  return ev;
}

const isLoopback = (host) => host === 'localhost' || host === '127.0.0.1' || host === '::1';

/** Reject requests whose Host isn't loopback (DNS-rebinding guard). */
function hostAllowed(req) {
  return isLoopback((req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, ''));
}

/**
 * Sending a message puts words in front of a Claude session, so only this app and local scripts
 * may do it. A JSON content type can't be sent cross-site without a CORS preflight (which we never
 * answer), and a browser Origin, when present, must be loopback too.
 */
export function writeAllowed(headers) {
  if (!String(headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return false;
  const origin = headers.origin;
  if (!origin) return true;
  try {
    return isLoopback(new URL(origin).hostname.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolvePromise) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
    });
    req.on('end', () => {
      if (size > limit) return resolvePromise(null);
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolvePromise(null);
      }
    });
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function createBridge({ staticDir, log = () => {}, sendScript = '' } = {}) {
  const events = [];
  const clients = new Set();
  const mail = new Mailroom();
  let seq = 0;
  let lastListening = '';

  function broadcast(name, data) {
    const line = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(line);
  }

  const mailSnapshot = () => ({ messages: mail.messages, listening: mail.listening() });

  /** Tell viewers when the set of sessions that can receive messages changes. */
  function syncListening() {
    const now = mail.listening().sort().join(',');
    if (now === lastListening) return;
    lastListening = now;
    broadcast('listening', mail.listening());
  }

  function wakeInbox(sessionId) {
    const w = mail.watchers.get(sessionId);
    if (w) for (const wake of [...w.waiting]) wake('mail');
  }

  function publish(raw) {
    const ev = { ...slimEvent(raw), seq: ++seq, ts: Date.now() };
    if (ev.session_id) ev.character = mail.characterOf(ev.session_id);
    events.push(ev);
    if (events.length > BACKLOG) events.splice(0, events.length - BACKLOG);
    broadcast('hook', ev);
    for (const m of mail.observe(ev, ev.ts)) {
      broadcast('message', m);
      if (m.status === 'queued') wakeInbox(m.to);
    }
    // A turn just ended: mail held back while the session was busy can go now.
    if (ev.session_id && mail.pending(ev.session_id)) wakeInbox(ev.session_id);
    syncListening();
    return ev;
  }

  function post(fields) {
    const msg = mail.send(fields);
    broadcast('message', msg);
    log(`message ${msg.from} → ${msg.to} [${msg.kind}]`);
    wakeInbox(msg.to);
    return msg;
  }

  /** Long-poll used by the inbox hook: 200 with text when mail arrives, 204 when idle, 410 to quit. */
  function inbox(req, res, url) {
    const session = url.searchParams.get('session') ?? '';
    const token = url.searchParams.get('token') ?? '';
    const wait = Math.min(30, Math.max(0, Number(url.searchParams.get('wait')) || 0));
    if (!session || !token) return sendJson(res, 400, { error: 'session and token required' });
    mail.characterOf(session);
    if (!mail.checkIn(session, token)) return sendJson(res, 410, { reason: 'superseded' });
    const deliver = () => {
      const msgs = mail.take(session);
      for (const m of msgs) broadcast('message', m);
      sendJson(res, 200, { text: deliveryText(msgs, { roster: mail.roster(), sendScript }), ids: msgs.map((m) => m.id) });
      syncListening();
    };
    if (mail.pending(session)) return deliver();
    const w = mail.watchers.get(session);
    if (!wait || !w) {
      syncListening();
      return void res.writeHead(204).end();
    }
    let done = false;
    const stop = () => {
      done = true;
      clearTimeout(timer);
      w.waiting.delete(finish);
    };
    function finish(reason) {
      if (done) return;
      stop();
      if (!res.writableEnded && !res.destroyed) {
        if (reason === 'mail' && mail.pending(session)) deliver();
        else if (reason === 'superseded' || reason === 'ended') sendJson(res, 410, { reason });
        else res.writeHead(204).end();
      }
      syncListening();
    }
    const timer = setTimeout(() => finish('timeout'), wait * 1000);
    w.waiting.add(finish);
    res.on('close', () => {
      if (done) return;
      stop();
      syncListening();
    });
    syncListening();
  }

  const listenTimer = setInterval(syncListening, 10_000);
  listenTimer.unref?.();

  async function serveStatic(req, res) {
    if (!staticDir) return false;
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const root = resolve(staticDir);
    let file = normalize(join(root, urlPath));
    if (file !== root && !file.startsWith(root + sep)) return false;
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    } catch {
      file = join(root, 'index.html'); // SPA fallback
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
      return true;
    } catch {
      return false;
    }
  }

  const server = createServer(async (req, res) => {
    if (!hostAllowed(req)) {
      res.writeHead(403).end('Forbidden host');
      return;
    }
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;

    if (req.method === 'POST' && path === '/hook') {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size <= MAX_BODY) chunks.push(c);
      });
      req.on('end', () => {
        // Always answer 200 with an empty body: "success, no output" for Claude Code.
        res.writeHead(200).end();
        if (size > MAX_BODY) return;
        try {
          const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (raw && typeof raw === 'object' && raw.hook_event_name) {
            const ev = publish(raw);
            log(`${ev.hook_event_name}${ev.tool_name ? ` ${ev.tool_name}` : ''}${ev.agent_type ? ` [${ev.agent_type}]` : ''}`);
          }
        } catch {
          /* ignore malformed payloads */
        }
      });
      return;
    }

    if (req.method === 'GET' && path === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`event: backlog\ndata: ${JSON.stringify(events)}\n\n`);
      res.write(`event: mail\ndata: ${JSON.stringify(mailSnapshot())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (req.method === 'GET' && path === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: 'agent-office-3d', events: events.length, clients: clients.size, mail: true }));
      return;
    }

    if (req.method === 'POST' && path === '/api/clear') {
      events.length = 0;
      mail.messages.length = 0;
      mail.sessions.clear();
      res.writeHead(200).end();
      broadcast('mail', mailSnapshot());
      return;
    }

    if (req.method === 'GET' && path === '/api/sessions') {
      return sendJson(res, 200, { sessions: mail.roster(), messages: mail.messages.slice(-50) });
    }

    if (req.method === 'GET' && path === '/api/inbox') return inbox(req, res, url);

    if (req.method === 'POST' && path === '/api/messages') {
      if (!writeAllowed(req.headers)) return sendJson(res, 403, { error: 'Chỉ nhận JSON gửi từ localhost' });
      const body = await readJson(req);
      if (!body || typeof body !== 'object') return sendJson(res, 400, { error: 'JSON không hợp lệ' });
      try {
        const { from, to, kind, text, wantReply } = body;
        return sendJson(res, 201, post({ from, to, kind, text, wantReply: wantReply !== false }));
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (req.method === 'GET' && (await serveStatic(req, res))) return;
    res.writeHead(404).end('Not found');
  });

  server.on('close', () => clearInterval(listenTimer));
  return { server, publish, events, mail, post };
}

export function startBridge({ port = DEFAULT_PORT, staticDir, log, sendScript } = {}) {
  const bridge = createBridge({ staticDir, log, sendScript });
  return new Promise((resolvePromise, reject) => {
    bridge.server.once('error', reject);
    bridge.server.listen(port, '127.0.0.1', () => resolvePromise(bridge));
  });
}

// `node bridge/server.mjs [port]` for development.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.AGENT_OFFICE_PORT) || DEFAULT_PORT;
  const staticDir = fileURLToPath(new URL('../dist', import.meta.url));
  const sendScript = fileURLToPath(new URL('./send.mjs', import.meta.url));
  startBridge({ port, staticDir, sendScript, log: (m) => console.log(m) }).then(() =>
    console.log(`Agent Office bridge on http://127.0.0.1:${port}`),
  );
}
