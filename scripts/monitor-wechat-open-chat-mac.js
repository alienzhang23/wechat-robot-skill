#!/usr/bin/env node
const { appendFileSync, writeFileSync } = require("node:fs");
const {
  captureWechat,
  captureWechatText,
  chooseReply,
  clickConversationForDot,
  compactText,
  ensureDarwin,
  extractNewText,
  looksSkippableContext,
  openWechatChat,
  parseCommonArgs,
  scanUnreadBadges,
  sendWechatReply,
  sleep
} = require("./macos-wechat-lib");

const config = parseCommonArgs(process.argv.slice(2));

function log(message) {
  const line = `${new Date().toLocaleString("zh-CN", { hour12: false })} ${message}`;
  appendFileSync(config.logPath, `${line}\n`, "utf8");
  console.log(line);
}

function writeEvent(payload) {
  writeFileSync(config.outPath, JSON.stringify(payload, null, 2), "utf8");
}

function maybeReply(payload) {
  const reply = chooseReply(payload, config).trim();
  if (!reply) {
    log("Reply skipped because reply text is empty.");
    return { skipped: true, reason: "empty-reply" };
  }
  if (config.dryRun) {
    log(`Dry run reply: ${reply}`);
    return { dryRun: true, reply };
  }
  const sent = sendWechatReply(reply);
  log(`Reply sent: ${reply}`);
  return sent;
}

function payloadFromCapture(mode, capture, extra = {}) {
  return {
    platform: "macos",
    mode,
    windowId: capture.windowId,
    bounds: capture.bounds,
    activeChatTitle: capture.activeChatTitle,
    activeChatText: compactText(capture.activeChatText).slice(-1200),
    currentText: compactText(capture.text).slice(-1400),
    snapshotPath: capture.path,
    detectedAt: new Date().toISOString(),
    ...extra
  };
}

try {
  ensureDarwin();
  if (config.target) {
    log(`Opening target chat: ${config.target}`);
    openWechatChat(config.target, { search: false, settleMs: config.settleMs });
  }

  log(`Starting macOS WeChat monitor. mode=${config.mode}, pollMs=${config.pollMs}, dryRun=${config.dryRun}`);
  let activeBaseline = captureWechatText("wechat-mac-monitor-baseline.png");
  let activeBaselineText = activeBaseline.activeChatText;
  const skippedRows = [];

  for (;;) {
    try {
      if (config.mode === "both" || config.mode === "red-dot") {
        const before = captureWechat("wechat-mac-monitor-red-dot.png");
        const badges = scanUnreadBadges(before).dots.filter((dot) => {
          const rowY = before.bounds.y + dot.y + 24;
          return !skippedRows.some((skippedY) => Math.abs(rowY - skippedY) < 42);
        });

        if (badges.length) {
          let handled = false;
          for (const dot of badges) {
            const click = clickConversationForDot(before, dot);
            sleep(config.settleMs);
            const opened = captureWechatText("wechat-mac-monitor-opened.png");
            if (config.skipGroups && looksSkippableContext(opened.activeChatTitle)) {
              log(`Skipped likely group/official chat: ${opened.activeChatTitle || "(unknown)"}`);
              skippedRows.push(click.rowY);
              continue;
            }
            const payload = payloadFromCapture("unread-badge", opened, { redDot: dot, clicked: click });
            payload.replyResult = maybeReply(payload);
            writeEvent(payload);
            sleep(config.cooldownMs);
            activeBaseline = captureWechatText("wechat-mac-monitor-after-reply.png");
            activeBaselineText = activeBaseline.activeChatText;
            handled = true;
            if (config.once) process.exit(0);
            break;
          }
          if (handled) {
            sleep(config.pollMs);
            continue;
          }
        }
      }

      if (config.mode === "both" || config.mode === "active") {
        const current = captureWechatText("wechat-mac-monitor-current.png");
        if (current.activeChatText !== activeBaselineText) {
          if (config.skipGroups && looksSkippableContext(current.activeChatTitle)) {
            log(`Active chat changed but skipped likely group/official chat: ${current.activeChatTitle || "(unknown)"}`);
            activeBaseline = current;
            activeBaselineText = current.activeChatText;
          } else {
            const payload = payloadFromCapture("active-chat-change", current, {
              newText: extractNewText(activeBaselineText, current.activeChatText),
              previousText: compactText(activeBaseline.activeChatText).slice(-1000)
            });
            payload.replyResult = maybeReply(payload);
            writeEvent(payload);
            sleep(config.cooldownMs);
            activeBaseline = captureWechatText("wechat-mac-monitor-after-active-reply.png");
            activeBaselineText = activeBaseline.activeChatText;
            if (config.once) process.exit(0);
          }
        } else {
          activeBaseline = current;
          activeBaselineText = current.activeChatText;
        }
      }
    } catch (error) {
      log(`Error: ${error.message}`);
    }
    sleep(config.pollMs);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
