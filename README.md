# Agent Office 3D

**Watch Claude Code work, live, in a 3D office.** Every prompt you give Claude Code, every tool call (`Read`, `Grep`, `Edit`, `Bash`…), and every sub-agent it spawns shows up as robots at their desks, delegation packets flying between them, a Gantt timeline, a log, and the code being written.

It hooks into [Claude Code hooks](https://code.claude.com/docs/en/hooks). Nothing is sent anywhere except a local server on your machine.

![Live mode](docs/live.png)

## Quick start

Requires Node.js 18+ and Claude Code.

```bash
npx agent-office-3d install   # once: adds hooks to ~/.claude/settings.json (a .bak backup is kept)
npx agent-office-3d           # start the viewer → http://localhost:4317
```

Then use Claude Code as usual, in any project. New sessions report to the viewer. Restart sessions that were already open.

To remove the hooks:

```bash
npx agent-office-3d uninstall
```

### Options

| Flag | Meaning |
| --- | --- |
| `--project` | Install into `./.claude/settings.local.json` (this project only) instead of your user settings |
| `--port <n>` | Use another port. Pass the same value to `install` and to `start` |
| `--no-open` | Don't open a browser when starting |
| `--no-messages` | Don't install the inbox hook, so sessions can't receive messages from the Sessions screen |
| `--http` | Install direct `http` hooks instead of the async forwarder (see below) |

## What you see

| In Claude Code | In the office |
| --- | --- |
| You submit a prompt | It appears in the log, and Claude (centre) starts thinking |
| Claude calls a tool | Claude's speech bubble shows it, e.g. `Read(main.ts)` |
| Claude calls the `Agent` tool | An orange packet flies to a desk, and that robot takes the sub-agent's name (`Explore`, `Plan`, your custom agents…) |
| A sub-agent calls tools | That desk's robot types, and its bubble shows the call |
| A sub-agent finishes | A packet flies back, and its timeline bar closes |
| `Write` / `Edit` | The file appears in the **Code** tab |
| A permission prompt | Claude shows "waiting for permission" |
| Background agents | Claude idles while they keep working, then wakes on the notification |

- Parallel copies of one agent type share a desk (`Explore ×3`). Unknown or custom types take a free desk.
- With several Claude Code sessions open, the viewer follows the most recently active one. Use the dropdown to pin a session.
- Reloading the page rebuilds the office from the server's backlog (the last 3000 events).
- **Demo** mode replays a scripted simulation, so you can try the UI without Claude Code.

Controls: drag to orbit, scroll to zoom, right-drag to pan. Click a robot or a roster entry to fly the camera to it, and ⌂ to return.

## 2D company floor plan

Switch **3D / 2D** in the top bar; the choice is remembered, or use `?view=2d`. The 2D view is a top-down office where people walk to the room each tool belongs to. Agents path-find around walls and furniture with A*.

![2D office](docs/office-2d.png)

| Room | Who goes there, and when |
| --- | --- |
| **Claude's office** | Sub-agents come here to pick up the brief when dispatched, carrying a document back. They come back to report when done. |
| **Archive** (filing cabinets, shelves) | `Read`, `Grep`, `Glob` |
| **Server room** (racks with blinking LEDs) | `Bash` / `PowerShell` |
| **QA lab** (device benches, test rig) | Test commands: `npm test`, `vitest`, `pytest`, `playwright`… |
| **Library · Web** | `WebFetch`, `WebSearch` |
| **Meeting room** (whiteboard fills with notes) | `TodoWrite`, plan mode |
| **Own desk** (monitor lights up, hands type) | `Write`, `Edit`, MCP tools, and everything else |
| **Pantry / Lounge** | Idle agents take coffee and ping-pong breaks |
| **Lobby** | When you submit a prompt, a visitor walks in and hands it to Claude |

- Work usually happens faster than people can walk. Each agent queues the rooms its tools need (at most two pending) and visits them in order, so the story stays readable and the lag stays bounded.
- Drag to pan, scroll or pinch to zoom, and click a person to follow them.
- ⛶ hides the side panels for a full-screen view.

## Sessions: one chibi per Claude Code session, and they can talk

Click **🦖 Phiên** in the top bar (or open `?screen=sessions`). Every Claude Code session on your machine (VS Code extension, CLI, desktop app) appears as a chibi critter: a dinosaur, chicken, fish, cat, frog, penguin, fox, bunny, octopus, duck, bear or owl. Each session keeps its animal for as long as the viewer runs.

![Sessions screen](docs/sessions.png)

| The critter… | means the session is… |
| --- | --- |
| types on a laptop, bubble shows the tool (`Edit(Cart.tsx)`) | working |
| sways with 💭 | thinking |
| wobbles with ❗ | waiting for you to grant a permission |
| sleeps (z z z) | idle |
| hops | just finished; the bubble shows its answer |
| is grey | closed |

**Hand work from one session to another.** Click a critter to make it the recipient. Use *Gửi từ phiên này* on another critter to send as that session (or send as yourself). Pick a job type (💬 chat, 🛠 Dev, 🧪 Test, 🔍 Review, 🐞 Fix, 📝 Docs), edit the text, and send.

- An envelope flies over, and the recipient wakes up and does the job.
- When it finishes its turn, its final answer comes back: it shows under your message, and if a session sent the job, that session is woken with the answer too.
- Mail sent to a busy session waits, and is handed over as soon as that session ends its current turn.
- Sessions can also message each other themselves. Each delivered message tells Claude how: `node ~/.claude/agent-office-3d/send.mjs --list` and `node ~/.claude/agent-office-3d/send.mjs --from <me> --to <session|animal|project> "text"`.
- **Demo** mode shows four made-up sessions, so you can try this without Claude Code.

How it works: `install` adds an inbox watcher (`inbox.mjs`) on `SessionStart` and `Stop` as an [`asyncRewake`](https://code.claude.com/docs/en/hooks) hook. The watcher long-polls the bridge in the background. When mail arrives, it prints the message and exits with code 2, which wakes the session with that text. Older watchers for the same session quit when a newer one starts, when the session ends, or after 23 hours.

- Sessions opened before you install (or update) need a restart before they can receive mail; the critter shows 📭 until then.
- Claude Code on the web and claude.ai chats run in the cloud and can't reach your machine's hooks, so they don't appear here.

## How it works

```
Claude Code ──hook──▶ forward.mjs ──POST /hook──▶ bridge (127.0.0.1:4317) ──SSE /events──▶ browser
```

- **Hooks**: `install` registers one handler on `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Notification`, `Stop` and `SessionEnd`.
  - **Default handler**: an `async` command hook that pipes the payload to `~/.claude/agent-office-3d/forward.mjs`. Claude never waits for it, and it stays silent when the viewer is closed.
  - **Inbox watcher** on `SessionStart` and `Stop`: an `asyncRewake` hook that delivers messages from the Sessions screen (see above).
  - **`--http` handler**: posts straight to the bridge and spawns no process, but Claude Code shows a *hook error* notice while the viewer isn't running.
- **Bridge** ([bridge/server.mjs](bridge/server.mjs)): a dependency-free Node server.
  - It slims each payload: drops `transcript_path` and bulky tool output, and clips long strings.
  - It keeps a backlog in memory, streams events over Server-Sent Events, and serves the web app.
- **Viewer**: [src/live/tracker.ts](src/live/tracker.ts) is a pure state machine that turns hook events into office state (desk seating, packets, timeline, files, log). The Three.js scene renders that state.

### Privacy and security

- The bridge listens on `127.0.0.1` only.
- It rejects requests whose `Host` header isn't loopback, which guards against DNS rebinding.
- It sends no CORS headers, so other websites can't read your stream.
- Sending a message (`POST /api/messages`) requires a JSON body and, from a browser, a loopback `Origin`. Other websites can't put words in front of your Claude sessions.
- Events live in memory only, until the process exits.
- Prompts and code you write in Claude Code are visible to anyone who can open `localhost:4317` on your machine.

## Development

```bash
npm install
npm run bridge        # bridge on :4317 (serves dist/ if built)
npm run dev           # Vite on :5173; proxies /events, /hook and /api to the bridge
npm test              # unit tests (Vitest), including a recorded real Claude Code session
npm run test:e2e      # browser tests (Playwright + Chromium), demo and live modes
npm run check         # build + all tests
```

To point Claude Code at your dev bridge without touching your settings:

```bash
node -e "import('./bin/agent-office-3d.mjs').then(m=>console.log(JSON.stringify(m.withOurHooks({},4317,{forwarder:process.cwd()+'/bridge/forward.mjs'}))))" > /tmp/hooks.json
claude --settings /tmp/hooks.json
```

| Path | Contents |
| --- | --- |
| `bin/` | CLI: `start`, `install`, `uninstall` |
| `bridge/` | Local server, hook forwarder, inbox watcher (`inbox.mjs`), mailroom (`mail.mjs`) and `send.mjs` (plain Node, no dependencies) |
| `src/live/` | Hook events → office state (pure, unit-tested) |
| `src/sim/` | Demo mode: scripted planner and engine |
| `src/scene/` | Three.js office, robots, packets, bloom |
| `src/office2d/` | 2D floor plan: `layout` (rooms, furniture, stations), `nav` (A* grid), `sim` (who walks where; pure), `draw` and `office2d` (canvas view) |
| `src/view.ts`, `src/viewHost.ts` | The interface both views implement, and the host that switches between them while keeping state |
| `src/sessions/` | Sessions screen: chibi artwork (`species`), view model and mail state (`model`), DOM (`room`), and Demo sessions (`demo`) |
| `src/ui/` | HUD: roster, log, timeline, code panel |
| `tests/`, `e2e/` | Vitest and Playwright suites; `tests/fixtures/real-session.json` is a captured session |

Contributions are welcome. Please run `npm run check` before opening a PR. Good first issues: English/other UI translations (the UI is currently Vietnamese), more desks for large teams, and a session replay scrubber.

## Tiếng Việt

Agent Office 3D hiển thị trực tiếp những gì Claude Code đang làm: mỗi yêu cầu bạn giao, mỗi lần gọi tool, và mỗi sub-agent được tạo ra.

1. Cài hooks một lần: `npx agent-office-3d install`.
2. Mở viewer: `npx agent-office-3d`.
3. Giao việc cho Claude Code như bình thường. Văn phòng 3D sẽ cập nhật theo thời gian thực.

Gỡ hooks bằng `npx agent-office-3d uninstall`. Chế độ **Demo** cho phép xem thử mô phỏng mà không cần Claude Code.

Nút **2D** chuyển sang mặt bằng công ty nhìn từ trên xuống. Agent đi tới đúng phòng theo việc đang làm:
- Kho tài liệu khi `Read`/`Grep`, phòng server khi `Bash`, phòng QA khi chạy test, thư viện khi lên web.
- Phòng Claude khi nhận việc và báo cáo.
- Pantry và lounge khi rảnh.

Nút ⛶ ẩn các bảng bên để xem toàn màn hình.

Nút **🦖 Phiên** mở sân chơi: mỗi phiên Claude Code (VS Code, CLI, desktop) là một nhân vật chibi như khủng long, gà, cá, mèo, ếch…

1. Bấm vào một nhân vật để chọn phiên nhận.
2. Bấm "Gửi từ phiên này" trên nhân vật khác nếu muốn gửi thay cho phiên đó.
3. Chọn loại việc (Test, Dev, Review, Sửa lỗi, Docs), sửa nội dung, rồi bấm Gửi.

Phiên nhận sẽ tự thức dậy làm việc. Khi xong lượt, câu trả lời được gửi lại cho người gửi. Phiên đang bận thì tin được giữ lại tới khi nó xong lượt hiện tại. Phiên đã mở từ trước khi cài hooks thì cần mở lại mới nhận được tin.

## License

[MIT](LICENSE)
