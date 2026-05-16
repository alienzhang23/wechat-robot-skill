#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const peekabooCli = process.env.PEEKABOO_CLI || "D:\\software\\peekaboo\\bin\\peekaboo-win.js";
const hwnd = process.env.WECHAT_HWND || "";
const stateDir = join(process.cwd(), ".wechat-monitor-state");
const replyPath = join(stateDir, "agent-reply.txt");
const reply = process.argv.slice(2).join(" ").trim();

if (!hwnd) {
  console.error("Missing WECHAT_HWND. Set it to the WeChat hwnd from PeekabooWin windows list.");
  process.exit(2);
}
if (!reply) {
  console.error("Usage: node send-wechat-reply.js <reply text>");
  process.exit(2);
}

function runPeekaboo(args, parseJson = false) {
  const result = spawnSync("node", [peekabooCli, ...args], { encoding: "utf8", windowsHide: true });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) throw new Error(`peekaboo failed: ${args.join(" ")} ${output}`);
  if (!parseJson) return output;
  return JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
}

try {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(replyPath, reply, "utf8");

  const state = runPeekaboo(["window", "state", "--hwnd", hwnd, "--state", "restore"], true);
  const bounds = state.bounds || { left: 0, top: 0, width: 900, height: 650 };
  const inputX = Math.round(bounds.left + bounds.width * 0.68);
  const inputY = Math.round(bounds.top + bounds.height - 74);
  const sendX = Math.round(bounds.left + bounds.width - 58);
  const sendY = Math.round(bounds.top + bounds.height - 44);

  runPeekaboo(["window", "focus", "--hwnd", hwnd]);
  runPeekaboo(["mouse", "click", "--x", String(inputX), "--y", String(inputY)]);
  runPeekaboo(["type", "--text-file", replyPath, "--delay-ms", "25"]);
  runPeekaboo(["mouse", "click", "--x", String(sendX), "--y", String(sendY)]);
  console.log(JSON.stringify({ sent: true, reply, inputX, inputY, sendX, sendY }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
