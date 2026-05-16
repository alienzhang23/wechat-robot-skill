---
name: wechat-peekaboo-monitor
description: Use when the user wants an AI agent to monitor and reply to one or more visible or named WeChat chats on Windows or macOS through Peekaboo automation. The agent must detect the OS, prepare the right Peekaboo dependency, read each new message, decide the reply itself, then send it; do not use hard-coded auto-reply rules.
---

# WeChat Peekaboo Monitor

## Platform Bootstrap

Start every new machine/session by detecting the OS and preparing the matching Peekaboo dependency:

```powershell
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\setup-peekaboo.js
```

The setup helper returns JSON:

- Windows: clones or reuses `https://github.com/FelixKruger/PeekabooWin` and points to `bin\peekaboo-win.js`.
- macOS: clones or reuses `https://github.com/openclaw/Peekaboo` and checks whether the `peekaboo` CLI is on `PATH`.

Platform rule:

- On Windows, use the bundled Windows helper scripts in this skill.
- On macOS, use the macOS `peekaboo` CLI/MCP workflow. The Windows helper scripts are not directly portable because PeekabooWin and Peekaboo use different command surfaces and snapshot formats.

## Core Rule

This is an **agent-in-the-loop** workflow.

The agent using this skill must:

1. Wait for a visible new message in the currently open WeChat chat.
2. Read the detected message text and surrounding OCR context.
3. Decide the reply itself using the current user instruction and any other active skills or context.
4. Send only that agent-authored reply.
5. Repeat only while the user wants active monitoring.

Do **not** create a hidden background bot that decides replies with fixed keyword rules. Helper scripts may detect changes and send a provided reply, but the language decision belongs to the agent.

## Scope

Use this skill to operate WeChat chats through Peekaboo automation. The safest mode is a **single currently open chat window**. A multi-chat mode is supported when the user gives specific contact/group names that are visible or searchable in the left conversation list.

This is not a fully reliable all-WeChat auto-replier. It can switch among named chats and send into the active right-side pane, but it does not safely enumerate every unread conversation or distinguish private chats from groups, official accounts, file transfer, or system prompts without agent supervision.

Safety boundaries:

- Ask the user to open the exact chat they want monitored.
- For multi-chat monitoring, ask for the target contact/group names or use only names clearly visible in the left conversation list.
- Do not click links, approve friend requests, handle payments, transfer money, share verification codes, or make commitments on the user's behalf.
- Treat self-harm, violence, medical, legal, money, account, credential, or privacy content as high-risk; use appropriate safety-first replies.
- Stop stale monitor processes before starting new ones.
- Keep replies short enough for chat unless the user asks otherwise.

## Requirements

- Windows or macOS desktop session with WeChat visible.
- Node.js available as `node`.
- Git available for dependency setup.
- Windows: PeekabooWin repository available locally, usually `D:\software\peekaboo`, with CLI at `bin\peekaboo-win.js`.
- macOS: Peekaboo repository available locally, and preferably `peekaboo` CLI installed on `PATH`.

## One-Time Setup

Run platform bootstrap first:

```powershell
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\setup-peekaboo.js
```

### Windows

Confirm PeekabooWin can see WeChat:

```powershell
node D:\software\peekaboo\bin\peekaboo-win.js windows list
```

Find the WeChat window and copy its `hwnd`, for example `0x307C8`.

Stop stale helper processes:

```powershell
Get-CimInstance Win32_Process -Filter "name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*wait-wechat-change-once.js*' -or $_.CommandLine -like '*monitor-wechat-open-chat.js*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

### macOS

Confirm Peekaboo can see WeChat:

```bash
peekaboo list apps
peekaboo see --app WeChat --json
```

If `peekaboo` is missing after bootstrap, install it with Homebrew or build the cloned repo:

```bash
brew install steipete/tap/peekaboo
```

macOS also requires Screen Recording and Accessibility permissions. Check with:

```bash
peekaboo permissions status
```

For macOS monitoring, use the same agent-in-the-loop rule: capture/inspect WeChat, identify the active chat or unread badge, have the agent decide the reply, then type/send via the macOS adapter scripts below. Do not use Windows-only scripts such as `watch-wechat-red-dots-once.js` directly on macOS.

macOS adapter scripts are now available. They use the macOS Peekaboo CLI plus a small Swift/Vision OCR helper that is compiled into `.wechat-monitor-state/` on first run:

```bash
# Open a visible chat in the left conversation list.
node scripts/open-wechat-chat-mac.js "文件传输助手"

# Send one explicit reply to the currently open chat.
node scripts/send-wechat-reply-mac.js "收到。"

# Wait once for visible active-chat text to change.
node scripts/wait-wechat-change-once-mac.js

# Watch once for visible unread red-dot badges or active-chat changes.
node scripts/watch-wechat-red-dots-once-mac.js

# Run an automatic monitor/reply loop. Use --once for a one-message smoke test.
node scripts/monitor-wechat-open-chat-mac.js --mode active --reply "收到，我稍后回复。"
```

The macOS scripts default to `npx -y @steipete/peekaboo` when `peekaboo` is not installed globally. To use a local binary, set:

```bash
export PEEKABOO_CLI="/path/to/peekaboo"
```

Useful macOS monitor options:

- `--mode active|red-dot|both`: monitor only the current chat, visible unread badges, or both.
- `--target "chat name"`: open a target that is visible in the left list before monitoring. If it is not visible, open or scroll to it manually first.
- `--reply "text"`: fixed automatic reply text.
- `--reply-command "command"`: generate a reply dynamically; the command receives the event JSON on stdin and must print the reply to stdout.
- `--once`: reply to one detected event and exit.
- `--dry-run`: detect and log without sending.
- `WECHAT_SEND_MODE=click`: click the Send button instead of pressing Return if your WeChat preference makes Return insert a newline.

macOS safety note: `--target` is conservative and only opens chats from the current visible left conversation list. Ask the user to manually open the desired chat if it is not visible. Red-dot mode only scans visible rows and may open groups or official accounts, so keep `WECHAT_SKIP_GROUPS` enabled unless the user explicitly wants group replies.

## Agent-In-The-Loop Workflow

Use the bundled scripts from a writable working directory:

- `scripts/wait-wechat-change-once.js`: blocks until visible OCR text changes, then prints JSON containing `newText`, `currentText`, `bounds`, and `hwnd`.
- `scripts/watch-wechat-red-dots-once.js`: watches both the current active chat for visible content changes and the visible left conversation list for red unread dots/numeric badges; when a change is detected, it prints the active chat OCR context for the agent.
- `scripts/open-wechat-chat.js`: opens a visible named chat from the left conversation list or WeChat search.
- `scripts/send-wechat-reply.js`: sends the exact reply text passed by the agent.

These bundled helper scripts are the Windows adapter. On macOS, use the `*-mac.js` adapter scripts above; they preserve the same agent-in-the-loop contract with the macOS Peekaboo CLI.

1. Wait for one new message:

```powershell
$env:WECHAT_HWND = "0x307C8"
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\wait-wechat-change-once.js
```

2. Read the JSON output. Use `newText` as the likely new message and `currentText` as context. OCR can be noisy; infer carefully and mention uncertainty only to the user, not in the WeChat reply unless useful.

3. The agent decides the reply. Apply the current user instruction and active skills. Do not use canned keyword rules from this skill.

4. Send the reply:

```powershell
$env:WECHAT_HWND = "0x307C8"
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\send-wechat-reply.js "reply text here"
```

5. Repeat from step 1 while monitoring is requested.

## Multi-Chat Workflow

Use this only when the user wants replies for more than the currently open chat.

Preferred input: a finite target list such as `["Alice", "Project Group", "Bob"]`.

1. Confirm WeChat `hwnd` and set it:

```powershell
$env:WECHAT_HWND = "0x307C8"
```

2. For each target chat, open it by visible name:

```powershell
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\open-wechat-chat.js "Alice"
```

If the chat is not visible, the helper can use WeChat search:

```powershell
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\open-wechat-chat.js "Alice" --search
```

3. After opening that chat, use the normal agent-in-the-loop workflow:

```powershell
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\wait-wechat-change-once.js
```

4. The agent reads `newText` and `currentText`, decides the reply, then sends it with `send-wechat-reply.js`.

5. Move to the next target chat and repeat.

Important: do not blindly click every visible unread item. If the agent cannot identify the sender or context, either skip it or ask the user for target names. This avoids replying to the wrong group, official account, file transfer assistant, or system prompt.

## Red-Dot Workflow

Use this when the user wants to test replying to different people without naming each chat.

```powershell
$env:WECHAT_HWND = "0x307C8"
node C:\Users\82441\.codex\skills\wechat-peekaboo-monitor\scripts\watch-wechat-red-dots-once.js
```

This helper watches two channels:

- Current active chat OCR changes. Use this when the target chat is already open and WeChat may not show a left-list unread badge.
- Visible left conversation list red unread dots or red numeric badges on the upper-right corner of avatars. Use this when another visible chat receives a message.

Unread badges take priority over active-chat screenshot comparison. When a left-list badge is detected, the helper immediately clicks the first detected row and returns JSON with `mode: "unread-badge"`; it does not wait for before/after OCR differences first.

When a left-list badge is detected, it clicks the first detected row, then returns JSON with:

- `redDot`: detected red-dot coordinates in the captured window image.
- `clicked`: the row click coordinates.
- `currentText`: OCR context from the opened chat.

The agent must then inspect `currentText`, infer who/what was opened, decide whether it is appropriate to reply, and send an agent-authored reply with `send-wechat-reply.js`.

Use this conservatively. Red dots can belong to groups, official accounts, system prompts, or irrelevant chats. If the opened context is ambiguous or high-risk, do not reply blindly.

## Legacy Background Script

`scripts/monitor-wechat-open-chat.js` exists for simple fixed-reply experiments and troubleshooting, but it is **not** the preferred workflow when the user asks the AI to judge replies. Prefer `wait-wechat-change-once.js` plus `send-wechat-reply.js`.

## Implementation Notes

The helper scripts use these reliability choices:

- Capture the WeChat window by `hwnd` and compare OCR text against a baseline.
- Output new visible text to the agent instead of deciding the response.
- Open named chats only when instructed; a name click can be ambiguous if multiple visible rows match.
- Write reply text to a UTF-8 file and use PeekabooWin `type --text-file` to avoid command-line encoding corruption.
- Compute input and Send button coordinates from the current WeChat window bounds instead of fixed screen coordinates.

## Troubleshooting

- **Detected but no message sent**: Check whether WeChat window size changed. The send script prints click coordinates; verify they are inside the current window.
- **Garbled Chinese**: Do not pass Chinese directly to PeekabooWin `type --text`; use `send-wechat-reply.js`, which writes UTF-8 and calls `type --text-file`.
- **Repeated replies**: Make sure only one wait/send loop is active. Stop duplicate `node.exe` processes that reference these scripts.
- **No new messages detected**: Make sure the target chat is open in the right pane. This workflow does not click unread conversations on the left list.
- **No red dots detected**: Red-dot mode only scans the currently visible left conversation list. If unread chats are below the fold, scroll or ask the user to make them visible.
- **Wrong chat opened**: Use exact target names when possible. If `open-wechat-chat.js --search` opens the wrong result, stop and ask the user to open the chat manually.
- **OCR text is noisy**: Use `currentText`, timestamps, and recent sent messages to infer the human-readable intent. If uncertain, send a neutral clarifying reply rather than overfitting garbled OCR.
- **Peekaboo returns empty windows**: Run `windows list` again and refresh `WECHAT_HWND`; the WeChat window may have been recreated.
