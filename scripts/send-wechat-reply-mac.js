#!/usr/bin/env node
const { ensureDarwin, sendWechatReply } = require("./macos-wechat-lib");

const reply = process.argv.slice(2).join(" ").trim();

if (!reply) {
  console.error("Usage: node scripts/send-wechat-reply-mac.js <reply text>");
  process.exit(2);
}

try {
  ensureDarwin();
  const payload = sendWechatReply(reply);
  console.log(JSON.stringify(payload, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
