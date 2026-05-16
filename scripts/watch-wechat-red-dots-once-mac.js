#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const {
  captureWechat,
  captureWechatText,
  clickConversationForDot,
  compactText,
  ensureDarwin,
  extractNewText,
  looksSkippableContext,
  parseCommonArgs,
  scanUnreadBadges,
  sleep
} = require("./macos-wechat-lib");

const config = parseCommonArgs(process.argv.slice(2));

function output(payload) {
  writeFileSync(config.outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify(payload, null, 2));
}

try {
  ensureDarwin();
  const started = Date.now();
  const skippedRows = [];
  let activeBaseline = captureWechatText("wechat-mac-active-baseline.png");
  let activeBaselineText = activeBaseline.activeChatText;

  while (Date.now() - started < config.timeoutMs) {
    const before = captureWechat("wechat-mac-red-dot-scan.png");
    const badges = scanUnreadBadges(before).dots.filter((dot) => {
      const rowY = before.bounds.y + dot.y + 24;
      return !skippedRows.some((skippedY) => Math.abs(rowY - skippedY) < 42);
    });

    if (badges.length) {
      for (const dot of badges) {
        const click = clickConversationForDot(before, dot);
        sleep(config.settleMs);
        const after = captureWechatText("wechat-mac-red-dot-opened.png");
        if (config.skipGroups && looksSkippableContext(after.activeChatTitle)) {
          skippedRows.push(click.rowY);
          continue;
        }
        output({
          platform: "macos",
          mode: "unread-badge",
          windowId: after.windowId,
          redDot: dot,
          clicked: click,
          bounds: after.bounds,
          activeChatTitle: after.activeChatTitle,
          activeChatText: compactText(after.activeChatText).slice(-1200),
          currentText: compactText(after.text).slice(-1400),
          snapshotPath: after.path,
          detectedAt: new Date().toISOString()
        });
        process.exit(0);
      }
    }

    const activeNow = captureWechatText("wechat-mac-active-current.png");
    if (activeNow.activeChatText !== activeBaselineText &&
      !(config.skipGroups && looksSkippableContext(activeNow.activeChatTitle))) {
      output({
        platform: "macos",
        mode: "active-chat-change",
        windowId: activeNow.windowId,
        bounds: activeNow.bounds,
        activeChatTitle: activeNow.activeChatTitle,
        newText: extractNewText(activeBaselineText, activeNow.activeChatText),
        previousText: compactText(activeBaseline.activeChatText).slice(-1000),
        activeChatText: compactText(activeNow.activeChatText).slice(-1200),
        currentText: compactText(activeNow.text).slice(-1400),
        snapshotPath: activeNow.path,
        detectedAt: new Date().toISOString()
      });
      process.exit(0);
    }

    activeBaseline = activeNow;
    activeBaselineText = activeNow.activeChatText;
    sleep(config.pollMs);
  }

  console.log(JSON.stringify({ timeout: true, platform: "macos", waitedMs: config.timeoutMs }, null, 2));
  process.exit(2);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
