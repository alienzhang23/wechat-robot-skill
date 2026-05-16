const { existsSync, mkdirSync, statSync } = require("node:fs");
const { basename, join, resolve } = require("node:path");
const { platform } = require("node:os");
const { spawnSync } = require("node:child_process");

const scriptDir = __dirname;
const stateDir = join(process.cwd(), ".wechat-monitor-state");
const defaultPeekaboo = "npx -y @steipete/peekaboo";

function shellWords(value) {
  const matches = String(value || "")
    .match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
  return matches.map((part) => {
    if ((part.startsWith("\"") && part.endsWith("\"")) ||
      (part.startsWith("'") && part.endsWith("'"))) {
      return part.slice(1, -1);
    }
    return part;
  });
}

function commandParts(commandLine) {
  const parts = shellWords(commandLine || defaultPeekaboo);
  if (!parts.length) return shellWords(defaultPeekaboo);
  return parts;
}

function ensureDarwin() {
  if (platform() !== "darwin") {
    throw new Error("This macOS helper only runs on Darwin/macOS.");
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function parseJsonFromOutput(output) {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error(`No JSON object found in output: ${output.slice(0, 500)}`);
  }
  return JSON.parse(output.slice(start, end + 1));
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    windowsHide: true,
    input: options.input,
    shell: false
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed${output ? `: ${output}` : ""}`);
  }
  return output;
}

function runPeekaboo(args, parseJson = false) {
  const parts = commandParts(process.env.PEEKABOO_CLI);
  const output = run(parts[0], [...parts.slice(1), ...args]);
  return parseJson ? parseJsonFromOutput(output) : output;
}

function ensureStateDir() {
  mkdirSync(stateDir, { recursive: true });
  return stateDir;
}

function ensureVisionHelper() {
  ensureDarwin();
  ensureStateDir();
  const source = join(scriptDir, "macos-vision-helper.swift");
  const binary = join(stateDir, "macos-vision-helper");
  const needsBuild = !existsSync(binary) ||
    statSync(binary).mtimeMs < statSync(source).mtimeMs;
  if (needsBuild) {
    run("swiftc", ["-O", source, "-o", binary]);
  }
  return binary;
}

function runVisionHelper(mode, imagePath) {
  const helper = ensureVisionHelper();
  const output = run(helper, [mode, imagePath]);
  return parseJsonFromOutput(output);
}

function listWechatWindows() {
  const payload = runPeekaboo(["window", "list", "--app", "微信", "--json"], true);
  const windows = (((payload || {}).data || {}).windows || []).filter((win) => win.is_on_screen !== false);
  return windows;
}

function normalizeBounds(bounds) {
  if (!bounds) return { x: 0, y: 0, width: 900, height: 650 };
  if (Array.isArray(bounds)) {
    return {
      x: bounds[0][0],
      y: bounds[0][1],
      width: bounds[1][0],
      height: bounds[1][1]
    };
  }
  return {
    x: bounds.x ?? bounds.left ?? 0,
    y: bounds.y ?? bounds.top ?? 0,
    width: bounds.width ?? 900,
    height: bounds.height ?? 650
  };
}

function getWechatWindow() {
  const requestedId = process.env.WECHAT_WINDOW_ID || process.env.WECHAT_HWND;
  const windows = listWechatWindows();
  if (requestedId) {
    const match = windows.find((win) => String(win.window_id) === String(requestedId));
    if (match) return { windowId: match.window_id, bounds: normalizeBounds(match.bounds), window: match };
    return { windowId: Number(requestedId), bounds: normalizeBounds(), window: null };
  }
  const candidates = windows
    .filter((win) => win.bounds && win.bounds.width >= 500 && win.bounds.height >= 500)
    .sort((a, b) => {
      const aTitle = String(a.window_title || "");
      const bTitle = String(b.window_title || "");
      const aScore = (aTitle === "微信" ? 1000000000 : 0) -
        (aTitle.includes("窗口") ? 1000000000 : 0) +
        (a.bounds.width * a.bounds.height);
      const bScore = (bTitle === "微信" ? 1000000000 : 0) -
        (bTitle.includes("窗口") ? 1000000000 : 0) +
        (b.bounds.width * b.bounds.height);
      return bScore - aScore;
    });
  const selected = candidates[0] || windows
    .filter((win) => win.bounds)
    .sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height))[0];
  if (!selected) {
    throw new Error("WeChat window was not found. Open desktop WeChat first.");
  }
  return { windowId: selected.window_id, bounds: normalizeBounds(selected.bounds), window: selected };
}

function captureWechat(fileName = `wechat-${Date.now()}.png`) {
  ensureStateDir();
  const target = getWechatWindow();
  const path = resolve(stateDir, fileName);
  const payload = runPeekaboo(["image", "--window-id", String(target.windowId), "--json", "--path", path], true);
  const files = (((payload || {}).data || {}).files || []);
  const file = files[0] || {};
  const observation = ((((payload || {}).data || {}).observations || [])[0] || {});
  const bounds = normalizeBounds((observation.target || {}).bounds || target.bounds);
  return {
    windowId: target.windowId,
    bounds,
    path: file.path || path,
    payload
  };
}

function captureWechatText(fileName) {
  const capture = captureWechat(fileName);
  const ocr = runVisionHelper("ocr", capture.path);
  return {
    ...capture,
    ocr,
    text: ocr.text || "",
    activeChatText: extractActiveChatText(ocr),
    activeChatTitle: activeChatTitle(ocr)
  };
}

function compactText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9？！?，。,.：:、\[\]（）()@#\/_\-\s]/g, "")
    .trim();
}

function extractNewText(previous, current) {
  const prev = compactText(previous);
  const curr = compactText(current);
  if (!prev) return curr.slice(-180);
  let i = 0;
  const max = Math.min(prev.length, curr.length);
  while (i < max && prev[i] === curr[i]) i += 1;
  const changed = curr.slice(i).trim();
  return (changed || curr.slice(-180)).slice(-260);
}

function extractActiveChatText(ocr) {
  const width = ocr.width || 900;
  const height = ocr.height || 650;
  const minX = width * 0.42;
  const lines = (ocr.lines || [])
    .filter((line) => line.center &&
      line.center.x > minX &&
      line.center.y > 62 &&
      line.center.y < height - 125)
    .map((line) => line.text)
    .filter(Boolean);
  return lines.join("\n");
}

function activeChatTitle(ocr) {
  const width = ocr.width || 900;
  const lines = (ocr.lines || [])
    .filter((line) => line.center &&
      line.center.x > width * 0.40 &&
      line.center.x < width * 0.84 &&
      line.center.y > 12 &&
      line.center.y < 58)
    .sort((a, b) => a.center.x - b.center.x)
    .map((line) => compactText(line.text))
    .filter(Boolean);
  return lines.join(" ");
}

function looksSkippableContext(text) {
  const tight = compactText(text).replace(/\s/g, "");
  const skipWords = [
    "\u793e\u7fa4",
    "\u7fa4\u804a",
    "\u516c\u4f17\u53f7",
    "\u817e\u8baf\u65b0\u95fb",
    "\u6240\u6709\u4eba"
  ];
  return tight.includes("@") || skipWords.some((word) => tight.includes(word));
}

function isUnreadBadge(dot, imageWidth, imageHeight) {
  const xOk = dot.x >= 92 && dot.x <= 132;
  const yOk = dot.y > 76 && dot.y < imageHeight - 75;
  const sizeOk = dot.width >= 6 && dot.width <= 30 && dot.height >= 6 && dot.height <= 30;
  const roundish = Math.abs(dot.width - dot.height) <= 9;
  return xOk && yOk && sizeOk && roundish;
}

function scanUnreadBadges(capture) {
  const scan = runVisionHelper("red-dots", capture.path);
  const dots = (scan.dots || []).filter((dot) => isUnreadBadge(dot, scan.width, scan.height));
  return {
    width: scan.width,
    height: scan.height,
    dots
  };
}

function clickWechatPoint(x, y) {
  return runPeekaboo(["click", "--coords", `${Math.round(x)},${Math.round(y)}`, "--app", "微信", "--json"], true);
}

function typeWechat(text, options = {}) {
  const args = ["type", String(text), "--app", "微信", "--json"];
  if (options.clear) args.push("--clear");
  if (options.delayMs) args.push("--profile", "linear", "--delay", String(options.delayMs));
  return runPeekaboo(args, true);
}

function pressReturn() {
  return runPeekaboo(["type", "--return", "--app", "微信", "--json"], true);
}

function sendWechatReply(reply, options = {}) {
  const capture = captureWechat("wechat-send-before.png");
  const bounds = capture.bounds;
  const inputX = options.inputX || Math.round(bounds.x + bounds.width * 0.68);
  const inputY = options.inputY || Math.round(bounds.y + bounds.height - 74);
  const sendX = options.sendX || Math.round(bounds.x + bounds.width - 58);
  const sendY = options.sendY || Math.round(bounds.y + bounds.height - 44);
  clickWechatPoint(inputX, inputY);
  typeWechat(reply, { delayMs: options.delayMs || 8 });
  if ((options.sendMode || process.env.WECHAT_SEND_MODE || "return") === "click") {
    clickWechatPoint(sendX, sendY);
  } else {
    pressReturn();
  }
  return {
    sent: true,
    reply,
    windowId: capture.windowId,
    bounds,
    inputX,
    inputY,
    sendX,
    sendY,
    sendMode: options.sendMode || process.env.WECHAT_SEND_MODE || "return"
  };
}

function clickConversationForDot(capture, dot) {
  const rowX = capture.bounds.x + Math.round(capture.bounds.width * 0.20);
  const rowY = capture.bounds.y + dot.y + 24;
  clickWechatPoint(rowX, rowY);
  return { rowX, rowY };
}

function findChatLine(ocr, chatName) {
  const needle = compactText(chatName).toLowerCase();
  const width = ocr.width || 900;
  return (ocr.lines || [])
    .filter((line) => {
      const haystack = compactText(line.text).toLowerCase();
      return haystack.includes(needle) &&
        line.center &&
        line.center.x > 55 &&
        line.center.x < width * 0.42 &&
        line.center.y > 55;
    })
    .sort((a, b) => a.center.y - b.center.y)[0] || null;
}

function openWechatChat(chatName, options = {}) {
  let capture = captureWechatText("wechat-open-chat.png");
  const target = compactText(chatName).toLowerCase();
  if (target && compactText(capture.activeChatTitle).toLowerCase().includes(target)) {
    return {
      opened: true,
      chatName,
      usedSearch: false,
      alreadyActive: true,
      windowId: capture.windowId
    };
  }
  let usedSearch = false;
  let line = options.search ? null : findChatLine(capture.ocr, chatName);
  if (!line && !options.search) {
    throw new Error(`Chat is not visible in the left conversation list: ${chatName}`);
  }
  if (options.search) {
    usedSearch = true;
    const searchX = capture.bounds.x + 130;
    const searchY = capture.bounds.y + 32;
    clickWechatPoint(searchX, searchY);
    typeWechat(chatName, { clear: true, delayMs: 8 });
    sleep(options.settleMs || 800);
    capture = captureWechatText("wechat-open-chat-search.png");
    line = findChatLine(capture.ocr, chatName);
  }
  if (!line) {
    throw new Error(`Chat was not found in visible WeChat text: ${chatName}`);
  }
  const rowX = capture.bounds.x + Math.round(capture.bounds.width * 0.20);
  const rowY = capture.bounds.y + Math.round(line.center.y);
  clickWechatPoint(rowX, rowY);
  sleep(options.settleMs || 800);
  return {
    opened: true,
    chatName,
    usedSearch,
    clicked: { rowX, rowY },
    windowId: capture.windowId
  };
}

function chooseReply(payload, config = {}) {
  if (config.replyCommand) {
    const output = spawnSync(config.replyCommand, {
      input: JSON.stringify(payload),
      encoding: "utf8",
      shell: true,
      windowsHide: true
    });
    const text = `${output.stdout || ""}`.trim();
    if (output.status !== 0) {
      const error = `${output.stderr || ""}`.trim();
      throw new Error(`reply command failed${error ? `: ${error}` : ""}`);
    }
    if (text) return text;
  }
  if (config.reply) return config.reply;
  if (process.env.WECHAT_REPLY_TEXT) return process.env.WECHAT_REPLY_TEXT;
  const replies = [
    "\u6536\u5230\uff0c\u6211\u7b49\u4e0b\u56de\u4f60\u3002",
    "\u597d\u7684\uff0c\u6211\u770b\u5230\u4e86\u3002",
    "\u55ef\u55ef\uff0c\u6536\u5230\u3002",
    "\u6211\u73b0\u5728\u6709\u70b9\u5fd9\uff0c\u7a0d\u540e\u8054\u7cfb\u4f60\u3002"
  ];
  return replies[Math.floor(Math.random() * replies.length)];
}

function parseCommonArgs(argv) {
  const config = {
    reply: "",
    replyCommand: process.env.WECHAT_REPLY_COMMAND || "",
    pollMs: Number(process.env.WECHAT_POLL_MS || 3000),
    timeoutMs: Number(process.env.WECHAT_WAIT_TIMEOUT_MS || 300000),
    cooldownMs: Number(process.env.WECHAT_COOLDOWN_MS || 8000),
    settleMs: Number(process.env.WECHAT_SETTLE_MS || 900),
    mode: process.env.WECHAT_MONITOR_MODE || "both",
    target: "",
    once: false,
    dryRun: false,
    skipGroups: process.env.WECHAT_SKIP_GROUPS !== "0",
    outPath: process.env.WECHAT_CHANGE_OUT || join(process.cwd(), "wechat-change-latest.json"),
    logPath: process.env.WECHAT_MONITOR_LOG || join(process.cwd(), "wechat-monitor-mac.log")
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--reply") config.reply = value || "", i += 1;
    else if (key === "--reply-command") config.replyCommand = value || "", i += 1;
    else if (key === "--poll-ms") config.pollMs = Number(value), i += 1;
    else if (key === "--timeout-ms") config.timeoutMs = Number(value), i += 1;
    else if (key === "--cooldown-ms") config.cooldownMs = Number(value), i += 1;
    else if (key === "--settle-ms") config.settleMs = Number(value), i += 1;
    else if (key === "--mode") config.mode = value || config.mode, i += 1;
    else if (key === "--target") config.target = value || "", i += 1;
    else if (key === "--out") config.outPath = value || config.outPath, i += 1;
    else if (key === "--log") config.logPath = value || config.logPath, i += 1;
    else if (key === "--once") config.once = true;
    else if (key === "--dry-run") config.dryRun = true;
    else if (key === "--no-skip-groups") config.skipGroups = false;
  }
  return config;
}

module.exports = {
  activeChatTitle,
  basename,
  captureWechat,
  captureWechatText,
  chooseReply,
  clickConversationForDot,
  compactText,
  ensureDarwin,
  ensureStateDir,
  extractActiveChatText,
  extractNewText,
  getWechatWindow,
  looksSkippableContext,
  openWechatChat,
  parseCommonArgs,
  runPeekaboo,
  runVisionHelper,
  scanUnreadBadges,
  sendWechatReply,
  sleep,
  stateDir
};
