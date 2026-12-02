// Claude Code `asyncRewake` hook (SessionStart and Stop): waits in the background for messages
// sent to this session from Agent Office, then prints them on stderr and exits 2, which wakes the
// session with that text. Exits 0 (silently) when superseded, when the session ends, or when it
// has waited long enough; the next Stop starts a fresh watcher.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const hookUrl = process.argv[2] ?? 'http://127.0.0.1:4317/hook?src=agent-office-3d';
const base = new URL(hookUrl);
const LIFETIME_MS = Number(process.env.AGENT_OFFICE_INBOX_LIFETIME_MS) || 23 * 60 * 60 * 1000;
const OFFLINE_RETRY_MS = 15_000;
const WAIT_S = 25;
const lockDir = process.env.AGENT_OFFICE_INBOX_DIR || join(homedir(), '.claude', 'agent-office-3d', 'watchers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
  });
}

/** The claude process that launched us; when it is gone there is nobody left to wake. */
function parentAlive(pid) {
  if (!pid || pid <= 1) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

async function main() {
  let payload = {};
  try {
    payload = JSON.parse(await readStdin());
  } catch {
    /* no payload */
  }
  const session = typeof payload.session_id === 'string' ? payload.session_id : '';
  if (!session || !/^[\w-]{1,128}$/.test(session)) return 0;

  // One watcher per session: the newest one owns the lock file, older ones notice and quit.
  const token = `${String(Date.now()).padStart(15, '0')}-${String(process.pid).padStart(7, '0')}`;
  const lock = join(lockDir, `${session}.lock`);
  try {
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(lock, token);
  } catch {
    /* read-only home: rely on the bridge's token check */
  }
  const ownsLock = () => {
    try {
      return readFileSync(lock, 'utf8') === token;
    } catch {
      return true;
    }
  };

  const parent = process.ppid;
  const started = Date.now();
  const inboxUrl = new URL('/api/inbox', base);
  inboxUrl.searchParams.set('session', session);
  inboxUrl.searchParams.set('token', token);
  inboxUrl.searchParams.set('wait', String(WAIT_S));

  while (Date.now() - started < LIFETIME_MS) {
    if (!ownsLock() || !parentAlive(parent)) return 0;
    let res;
    try {
      res = await fetch(inboxUrl, { signal: AbortSignal.timeout((WAIT_S + 10) * 1000) });
    } catch {
      await sleep(OFFLINE_RETRY_MS); // viewer closed: check again later
      continue;
    }
    if (res.status === 410) return 0;
    if (res.status === 200) {
      const body = await res.json().catch(() => null);
      if (body?.text) {
        process.stderr.write(body.text);
        return 2;
      }
    }
    if (res.status !== 204 && res.status !== 200) await sleep(OFFLINE_RETRY_MS);
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  () => process.exit(0),
);
