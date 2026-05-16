#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const peekabooCli = process.env.PEEKABOO_CLI || "D:\\software\\peekaboo\\bin\\peekaboo-win.js";
const hwnd = process.env.WECHAT_HWND || "";
const timeoutMs = Number(process.env.WECHAT_WAIT_TIMEOUT_MS || 300000);
const pollMs = Number(process.env.WECHAT_POLL_MS || 3000);
const outPath = process.env.WECHAT_CHANGE_OUT || join(process.cwd(), "wechat-change-latest.json");

if (!hwnd) {
  console.error("Missing WECHAT_HWND. Set it to the WeChat hwnd from PeekabooWin windows list.");
  process.exit(2);
}

let lastBounds = { left: 0, top: 0, width: 900, height: 650 };

function runPeekaboo(args, parseJson = false) {
  const result = spawnSync("node", [peekabooCli, ...args], { encoding: "utf8", windowsHide: true });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) throw new Error(`peekaboo failed: ${args.join(" ")} ${output}`);
  if (!parseJson) return output;
  return JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function compactText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9？！?，。,.：:、\[\]（）() ]/g, "")
    .trim();
}

function captureText() {
  const state = runPeekaboo(["window", "state", "--hwnd", hwnd, "--state", "restore"], true);
  if (state && state.bounds) lastBounds = state.bounds;
  const snapshot = runPeekaboo(["window", "capture", "--hwnd", hwnd], true);
  if (snapshot && snapshot.bounds) lastBounds = snapshot.bounds;
  return String((snapshot.ocr && snapshot.ocr.text) || "");
}

function extractNewText(previous, current) {
  const prev = compactText(previous);
  const curr = compactText(current);
  if (!prev) return curr.slice(-160);
  let i = 0;
  const max = Math.min(prev.length, curr.length);
  while (i < max && prev[i] === curr[i]) i += 1;
  const changed = curr.slice(i).trim();
  return (changed || curr.slice(-160)).slice(-240);
}

try {
  const started = Date.now();
  const baseline = captureText();
  while (Date.now() - started < timeoutMs) {
    sleep(pollMs);
    const current = captureText();
    if (current !== baseline) {
      const payload = {
        hwnd,
        bounds: lastBounds,
        baselineLength: baseline.length,
        currentLength: current.length,
        newText: extractNewText(baseline, current),
        currentText: compactText(current).slice(-1200),
        detectedAt: new Date().toISOString()
      };
      writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
      console.log(JSON.stringify(payload, null, 2));
      process.exit(0);
    }
  }
  console.log(JSON.stringify({ timeout: true, hwnd, waitedMs: timeoutMs }, null, 2));
  process.exit(2);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
