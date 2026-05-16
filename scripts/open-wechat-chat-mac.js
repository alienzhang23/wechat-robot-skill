#!/usr/bin/env node
const { ensureDarwin, openWechatChat } = require("./macos-wechat-lib");

const args = process.argv.slice(2);
const useSearch = args.includes("--search");
const chatName = args.filter((arg) => arg !== "--search").join(" ").trim();

if (!chatName) {
  console.error("Usage: node scripts/open-wechat-chat-mac.js <chat name> [--search]");
  process.exit(2);
}

try {
  ensureDarwin();
  const payload = openWechatChat(chatName, { search: useSearch });
  console.log(JSON.stringify(payload, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
