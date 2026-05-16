#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

function parseArgs(argv) {
  const args = {
    peekabooDir: "D:\\software\\peekaboo",
    hwnd: "",
    pollMs: 3000,
    cooldownMs: 8000,
    logPath: join(process.cwd(), "wechat-monitor-node.log")
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--peekaboo-dir") args.peekabooDir = value, i += 1;
    else if (key === "--hwnd") args.hwnd = value, i += 1;
    else if (key === "--poll-ms") args.pollMs = Number(value), i += 1;
    else if (key === "--cooldown-ms") args.cooldownMs = Number(value), i += 1;
    else if (key === "--log") args.logPath = resolve(value), i += 1;
    else if (key === "--help") {
      console.log("Usage: node monitor-wechat-open-chat.js --peekaboo-dir D:\\software\\peekaboo --hwnd 0x307C8 [--poll-ms 3000] [--cooldown-ms 8000] [--log path]");
      process.exit(0);
    }
  }
  if (!args.hwnd) {
    console.error("Missing required --hwnd. Get it with: node D:\\software\\peekaboo\\bin\\peekaboo-win.js windows list");
    process.exit(2);
  }
  return args;
}

const config = parseArgs(process.argv.slice(2));
const cli = join(config.peekabooDir, "bin", "peekaboo-win.js");
const stateDir = join(process.cwd(), ".wechat-monitor-state");
const lockPath = join(stateDir, "send.lock");
const replyPath = join(stateDir, "reply.txt");
const replies = [
  "\u54c8\u54c8\u6211\u770b\u5230\u4e86\uff0c\u521a\u5728\u5fd9\u3002",
  "\u55ef\u55ef\uff0c\u6536\u5230\u3002",
  "\u597d\u7684\uff0c\u6211\u7b49\u4e0b\u770b\u3002",
  "\u53ef\u4ee5\u7684\uff0c\u6211\u77e5\u9053\u4e86\u3002",
  "\u884c\uff0c\u6211\u8fd9\u8fb9\u770b\u5230\u4e86\u3002"
];

let baseline = "";
let busy = false;
let lastBounds = { left: 0, top: 0, width: 900, height: 650 };
mkdirSync(stateDir, { recursive: true });

function log(message) {
  const line = `${new Date().toLocaleString("zh-CN", { hour12: false })} ${message}`;
  appendFileSync(config.logPath, `${line}\n`, "utf8");
  console.log(line);
}

function runPeekaboo(args, options = {}) {
  const result = spawnSync("node", [cli, ...args], { encoding: "utf8", windowsHide: true });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) {
    throw new Error(`peekaboo failed: ${args.join(" ")} ${output}`);
  }
  if (!options.parseJson) return output;
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error(`no JSON returned: ${output.slice(0, 300)}`);
  }
  return JSON.parse(output.slice(start, end + 1));
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function restoreWindow() {
  const state = runPeekaboo(["window", "state", "--hwnd", config.hwnd, "--state", "restore"], { parseJson: true });
  if (state && state.bounds) lastBounds = state.bounds;
}

function getWechatText() {
  restoreWindow();
  const snapshot = runPeekaboo(["window", "capture", "--hwnd", config.hwnd], { parseJson: true });
  if (snapshot && snapshot.bounds) lastBounds = snapshot.bounds;
  return String((snapshot.ocr && snapshot.ocr.text) || "");
}

function sendReply(reply) {
  if (existsSync(lockPath)) {
    log("Send skipped because lock exists.");
    return;
  }
  writeFileSync(lockPath, String(Date.now()), "utf8");
  writeFileSync(replyPath, reply, "utf8");

  const inputX = Math.round(lastBounds.left + lastBounds.width * 0.68);
  const inputY = Math.round(lastBounds.top + lastBounds.height - 74);
  const sendX = Math.round(lastBounds.left + lastBounds.width - 58);
  const sendY = Math.round(lastBounds.top + lastBounds.height - 44);
  log(`Clicking input at ${inputX},${inputY}; send at ${sendX},${sendY}`);

  runPeekaboo(["window", "focus", "--hwnd", config.hwnd]);
  runPeekaboo(["mouse", "click", "--x", String(inputX), "--y", String(inputY)]);
  runPeekaboo(["type", "--text-file", replyPath, "--delay-ms", "25"]);
  runPeekaboo(["mouse", "click", "--x", String(sendX), "--y", String(sendY)]);
  rmSync(lockPath, { force: true });
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const current = getWechatText();
    if (baseline && current !== baseline) {
      baseline = current;
      const reply = replies[Math.floor(Math.random() * replies.length)];
      log(`Detected visible change. Sending reply: ${reply}`);
      try {
        sendReply(reply);
        await sleep(config.cooldownMs);
        baseline = getWechatText();
        log(`Reply sent. Baseline refreshed: ${baseline.length}`);
      } finally {
        rmSync(lockPath, { force: true });
      }
    } else if (!baseline) {
      baseline = current;
      log(`Baseline length: ${baseline.length}`);
    }
  } catch (error) {
    log(`Error: ${error.message}`);
  } finally {
    busy = false;
  }
}

async function main() {
  log("Starting Node WeChat monitor.");
  await tick();
  setInterval(tick, config.pollMs);
}

main().catch((error) => {
  log(`Fatal: ${error.message}`);
  process.exit(1);
});
