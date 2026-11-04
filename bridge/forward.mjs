// Claude Code command hook: forwards the hook payload on stdin to the Agent Office bridge.
// Installed as an async hook, so Claude never waits on it, and it stays silent (exit 0)
// when the viewer isn't running.
const url = process.argv[2] ?? 'http://127.0.0.1:4317/hook?src=agent-office-3d';
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', async () => {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    /* viewer not running: ignore */
  }
  process.exit(0);
});
