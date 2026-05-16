#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const { captureWechatText, compactText, ensureDarwin, extractNewText, sleep } = require("./macos-wechat-lib");

const timeoutMs = Number(process.env.WECHAT_WAIT_TIMEOUT_MS || 300000);
const pollMs = Number(process.env.WECHAT_POLL_MS || 3000);
const outPath = process.env.WECHAT_CHANGE_OUT || "wechat-change-latest.json";
const compareScope = process.env.WECHAT_COMPARE_SCOPE || "chat";

function comparable(capture) {
  return compareScope === "window" ? capture.text : capture.activeChatText;
}

try {
  ensureDarwin();
  const started = Date.now();
  const baseline = captureWechatText("wechat-mac-baseline.png");
  const baselineText = comparable(baseline);

  while (Date.now() - started < timeoutMs) {
    sleep(pollMs);
    const current = captureWechatText("wechat-mac-current.png");
    const currentText = comparable(current);
    if (currentText !== baselineText) {
      const payload = {
        platform: "macos",
        windowId: current.windowId,
        bounds: current.bounds,
        mode: "active-chat-change",
        compareScope,
        baselineLength: baselineText.length,
        currentLength: currentText.length,
        activeChatTitle: current.activeChatTitle,
        newText: extractNewText(baselineText, currentText),
        activeChatText: compactText(current.activeChatText).slice(-1200),
        currentText: compactText(current.text).slice(-1400),
        snapshotPath: current.path,
        detectedAt: new Date().toISOString()
      };
      writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
      console.log(JSON.stringify(payload, null, 2));
      process.exit(0);
    }
  }

  console.log(JSON.stringify({ timeout: true, platform: "macos", waitedMs: timeoutMs }, null, 2));
  process.exit(2);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
