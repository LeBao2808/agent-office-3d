#!/usr/bin/env node
// agent-office-3d CLI: start the live viewer, or (un)install the Claude Code hooks that feed it.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, startBridge } from '../bridge/server.mjs';

const MARK = 'src=agent-office-3d';
const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Notification',
  'Stop',
  'SessionEnd',
];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']);
/** Where the inbox watcher starts: when a session opens and whenever it finishes a turn. */
const INBOX_EVENTS = ['SessionStart', 'Stop'];
/** Seconds Claude Code lets a watcher live (it exits sooner on its own). */
const INBOX_TIMEOUT = 24 * 60 * 60;

function parseArgs(argv) {
  const opts = { cmd: 'start', port: DEFAULT_PORT, scope: 'user', open: true, transport: 'command', messaging: true };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith('-')) opts.cmd = rest.shift();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--port' || a === '-p') opts.port = Number(rest[++i]);
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else if (a === '--project') opts.scope = 'project';
    else if (a === '--user') opts.scope = 'user';
    else if (a === '--no-open') opts.open = false;
    else if (a === '--http') opts.transport = 'http';
    else if (a === '--no-messages') opts.messaging = false;
    else if (a === '--help' || a === '-h') opts.cmd = 'help';
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(opts.port) || opts.port <= 0 || opts.port > 65535) throw new Error('Invalid --port');
  return opts;
}

export function settingsPath(scope, cwd = process.cwd()) {
  return scope === 'project' ? join(cwd, '.claude', 'settings.local.json') : join(homedir(), '.claude', 'settings.json');
}

export function hookUrl(port) {
  return `http://127.0.0.1:${port}/hook?${MARK}`;
}

/** Where install copies the hook scripts, so they survive npx cache cleanups. */
export function installDir() {
  return join(homedir(), '.claude', 'agent-office-3d');
}
export function forwarderPath() {
  return join(installDir(), 'forward.mjs');
}
export function inboxPath() {
  return join(installDir(), 'inbox.mjs');
}
export function sendPath() {
  return join(installDir(), 'send.mjs');
}

const isOurs = (h) =>
  !!h &&
  ((typeof h.url === 'string' && h.url.includes(MARK)) ||
    (Array.isArray(h.args) && h.args.some((a) => typeof a === 'string' && a.includes(MARK))));

/**
 * One hook handler. `command` (default) runs a tiny forwarder asynchronously: Claude never waits
 * and nothing is reported when the viewer is closed. `http` posts directly (no process spawn) but
 * Claude Code shows a "hook error" notice whenever the viewer isn't running.
 */
function handler(port, transport, forwarder) {
  if (transport === 'http') return { type: 'http', url: hookUrl(port), timeout: 2 };
  return { type: 'command', command: 'node', args: [forwarder, hookUrl(port)], async: true, timeout: 5 };
}

/** Remove our hook handlers, dropping matcher groups and events left empty. */
export function withoutOurHooks(settings) {
  const next = structuredClone(settings);
  if (!next.hooks || typeof next.hooks !== 'object') return next;
  for (const [event, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups
      .map((g) => ({ ...g, hooks: Array.isArray(g.hooks) ? g.hooks.filter((h) => !isOurs(h)) : g.hooks }))
      .filter((g) => !Array.isArray(g.hooks) || g.hooks.length > 0);
    if (kept.length) next.hooks[event] = kept;
    else delete next.hooks[event];
  }
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

/**
 * The inbox watcher: an `asyncRewake` hook that runs in the background and wakes the session
 * (exit 2, text on stderr) when someone sends it a message from Agent Office.
 */
function inboxHandler(port, inbox) {
  return { type: 'command', command: 'node', args: [inbox, hookUrl(port)], asyncRewake: true, timeout: INBOX_TIMEOUT };
}

export function withOurHooks(
  settings,
  port,
  { transport = 'command', forwarder = forwarderPath(), inbox = inboxPath(), messaging = true } = {},
) {
  const next = withoutOurHooks(settings);
  next.hooks ??= {};
  for (const event of HOOK_EVENTS) {
    const hooks = [handler(port, transport, forwarder)];
    if (messaging && INBOX_EVENTS.includes(event)) hooks.push(inboxHandler(port, inbox));
    const group = { hooks };
    if (TOOL_EVENTS.has(event)) group.matcher = '*';
    next.hooks[event] = [...(next.hooks[event] ?? []), group];
  }
  return next;
}

async function readSettings(file) {
  if (!existsSync(file)) return {};
  const text = await readFile(file, 'utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix it first (nothing was changed).`);
  }
}

async function writeSettings(file, settings) {
  await mkdir(dirname(file), { recursive: true });
  if (existsSync(file)) await copyFile(file, `${file}.bak`);
  await writeFile(file, `${JSON.stringify(settings, null, 2)}\n`);
}

async function install(opts) {
  const file = settingsPath(opts.scope);
  const settings = await readSettings(file); // validate before touching anything
  await mkdir(installDir(), { recursive: true });
  for (const [name, dest] of [['forward.mjs', forwarderPath()], ['inbox.mjs', inboxPath()], ['send.mjs', sendPath()]]) {
    await copyFile(fileURLToPath(new URL(`../bridge/${name}`, import.meta.url)), dest);
  }
  await writeSettings(file, withOurHooks(settings, opts.port, { transport: opts.transport, messaging: opts.messaging }));
  console.log(`✓ Hooks installed in ${file}${existsSync(`${file}.bak`) ? ` (backup: ${file}.bak)` : ''}`);
  console.log(`  Claude Code will report to ${hookUrl(opts.port)} (${opts.transport} hooks)`);
  if (opts.messaging) console.log('  Sessions can receive messages from the viewer (Sessions screen). Disable with --no-messages.');
  console.log('  Restart running Claude Code sessions to pick this up.');
  console.log('  Now run: npx agent-office-3d');
}

async function uninstall(opts) {
  const file = settingsPath(opts.scope);
  if (!existsSync(file)) return console.log(`Nothing to remove (${file} does not exist).`);
  await writeSettings(file, withoutOurHooks(await readSettings(file)));
  console.log(`✓ Hooks removed from ${file}`);
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

async function start(opts) {
  const staticDir = fileURLToPath(new URL('../dist', import.meta.url));
  if (!existsSync(join(staticDir, 'index.html'))) {
    throw new Error('Web app not built. Run `npm run build` first (published packages ship it prebuilt).');
  }
  try {
    const sendScript = existsSync(sendPath()) ? sendPath() : fileURLToPath(new URL('../bridge/send.mjs', import.meta.url));
    await startBridge({ port: opts.port, staticDir, sendScript, log: (m) => console.log(`  ${new Date().toLocaleTimeString()}  ${m}`) });
  } catch (e) {
    if (e.code === 'EADDRINUSE') throw new Error(`Port ${opts.port} is busy. Is Agent Office already running? Try --port.`);
    throw e;
  }
  const url = `http://localhost:${opts.port}/`;
  const installed = JSON.stringify(await readSettings(settingsPath('user')).catch(() => ({}))).includes(MARK) ||
    JSON.stringify(await readSettings(settingsPath('project')).catch(() => ({}))).includes(MARK);
  console.log(`\n  Agent Office 3D  →  ${url}\n`);
  if (!installed) console.log('  Hooks not found. Run `npx agent-office-3d install` so Claude Code sends events here.\n');
  if (opts.port !== DEFAULT_PORT) console.log(`  (Custom port: install with --port ${opts.port} too.)\n`);
  if (opts.open) openBrowser(url);
}

const HELP = `agent-office-3d — watch Claude Code and its sub-agents work in a 3D office

Usage
  npx agent-office-3d [start]        Start the viewer (default port ${DEFAULT_PORT})
  npx agent-office-3d install        Add hooks to ~/.claude/settings.json
  npx agent-office-3d uninstall      Remove those hooks

Options
  --project      Use ./.claude/settings.local.json instead of the user settings
  --port <n>     Port for the viewer and the hooks (default ${DEFAULT_PORT})
  --no-open      Don't open a browser
  --no-messages  Install without the inbox hook (sessions can't receive messages)
  --http         Install direct http hooks (no forwarder process; Claude Code shows a
                 hook error notice whenever the viewer isn't running)
`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === 'start') return start(opts);
  if (opts.cmd === 'install') return install(opts);
  if (opts.cmd === 'uninstall') return uninstall(opts);
  console.log(HELP);
  if (opts.cmd !== 'help') process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === (await import('node:fs')).realpathSync(process.argv[1]).toLowerCase()) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
