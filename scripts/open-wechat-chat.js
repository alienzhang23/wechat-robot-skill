#!/usr/bin/env node
const { spawnSync } = require("node:child_process");

const peekabooCli = process.env.PEEKABOO_CLI || "D:\\software\\peekaboo\\bin\\peekaboo-win.js";
const hwnd = process.env.WECHAT_HWND || "";
const args = process.argv.slice(2);
const useSearch = args.includes("--search");
const exact = args.includes("--exact");
const chatName = args.filter((arg) => arg !== "--search" && arg !== "--exact").join(" ").trim();

if (!hwnd) {
  console.error("Missing WECHAT_HWND. Set it to the WeChat hwnd from PeekabooWin windows list.");
  process.exit(2);
}
if (!chatName) {
  console.error("Usage: node open-wechat-chat.js <chat name> [--search] [--exact]");
  process.exit(2);
}

function runPeekaboo(peekArgs, parseJson = false) {
  const result = spawnSync("node", [peekabooCli, ...peekArgs], {
    encoding: "utf8",
    windowsHide: true
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) {
    throw new Error(`peekaboo failed: ${peekArgs.join(" ")} ${output}`);
  }
  if (!parseJson) return output;
  return JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
}

try {
  runPeekaboo(["window", "state", "--hwnd", hwnd, "--state", "restore"]);
  runPeekaboo(["window", "focus", "--hwnd", hwnd]);

  if (useSearch) {
    // Search box is usually in the upper-left area of the WeChat window.
    const state = runPeekaboo(["window", "state", "--hwnd", hwnd, "--state", "restore"], true);
    const bounds = state.bounds || { left: 0, top: 0, width: 900, height: 650 };
    const searchX = Math.round(bounds.left + 155);
    const searchY = Math.round(bounds.top + 62);
    runPeekaboo(["mouse", "click", "--x", String(searchX), "--y", String(searchY)]);
    runPeekaboo(["type", "--text", chatName, "--clear", "--delay-ms", "25"]);
    // Let WeChat search results settle, then click the visible result label.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
  }

  const clickArgs = ["click", "--on", chatName, "--mode", "window", "--hwnd", hwnd];
  if (exact) clickArgs.push("--exact");
  runPeekaboo(clickArgs);
  console.log(JSON.stringify({ opened: true, hwnd, chatName, usedSearch: useSearch }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
