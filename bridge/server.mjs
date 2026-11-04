// Agent Office 3D bridge: receives Claude Code hook events over HTTP and streams them to the
// browser with Server-Sent Events. Zero dependencies; listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** Reject requests whose Host isn't loopback (DNS-rebinding guard). */
function hostAllowed(req) {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function createBridge({ staticDir, log = () => {} } = {}) {
  const events = [];
  const clients = new Set();
  let seq = 0;

  function publish(raw) {
    const ev = { ...slimEvent(raw), seq: ++seq, ts: Date.now() };
    events.push(ev);
    if (events.length > BACKLOG) events.splice(0, events.length - BACKLOG);
    const line = `event: hook\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of clients) res.write(line);
    return ev;
  }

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
    const path = new URL(req.url, 'http://x').pathname;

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
      res.end(JSON.stringify({ ok: true, name: 'agent-office-3d', events: events.length, clients: clients.size }));
      return;
    }

    if (req.method === 'POST' && path === '/api/clear') {
      events.length = 0;
      res.writeHead(200).end();
      return;
    }

    if (req.method === 'GET' && (await serveStatic(req, res))) return;
    res.writeHead(404).end('Not found');
  });

  return { server, publish, events };
}

export function startBridge({ port = DEFAULT_PORT, staticDir, log } = {}) {
  const bridge = createBridge({ staticDir, log });
  return new Promise((resolvePromise, reject) => {
    bridge.server.once('error', reject);
    bridge.server.listen(port, '127.0.0.1', () => resolvePromise(bridge));
  });
}

// `node bridge/server.mjs [port]` for development.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? process.env.AGENT_OFFICE_PORT) || DEFAULT_PORT;
  const staticDir = fileURLToPath(new URL('../dist', import.meta.url));
  startBridge({ port, staticDir, log: (m) => console.log(m) }).then(() =>
    console.log(`Agent Office bridge on http://127.0.0.1:${port}`),
  );
}
