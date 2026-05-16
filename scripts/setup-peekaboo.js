#!/usr/bin/env node
const { existsSync, mkdirSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { homedir, platform } = require("node:os");
const { spawnSync } = require("node:child_process");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    shell: false,
    stdio: options.capture ? "pipe" : "inherit",
    windowsHide: true
  });
  if (result.status !== 0 && !options.allowFailure) {
    const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
    throw new Error(`${command} ${args.join(" ")} failed${output ? `: ${output}` : ""}`);
  }
  return result;
}

function commandExists(command) {
  const checker = platform() === "win32" ? "where" : "which";
  return run(checker, [command], { capture: true, allowFailure: true }).status === 0;
}

function cloneIfMissing(repo, dest) {
  if (existsSync(dest)) return false;
  mkdirSync(dirname(dest), { recursive: true });
  run("git", ["clone", repo, dest]);
  return true;
}

function windowsSetup() {
  const dest = process.env.PEEKABOO_WIN_DIR || "D:\\software\\peekaboo";
  cloneIfMissing("https://github.com/FelixKruger/PeekabooWin.git", dest);
  if (existsSync(join(dest, "package.json"))) {
    run("npm", ["install"], { allowFailure: true });
  }
  return {
    platform: "windows",
    automation: "PeekabooWin",
    repo: "https://github.com/FelixKruger/PeekabooWin",
    dir: dest,
    cli: join(dest, "bin", "peekaboo-win.js"),
    note: "Use the Windows helper scripts in this skill."
  };
}

function macSetup() {
  const dest = process.env.PEEKABOO_MAC_DIR || join(homedir(), ".codex", "vendor", "Peekaboo");
  cloneIfMissing("https://github.com/openclaw/Peekaboo.git", dest);

  const hasPeekaboo = commandExists("peekaboo");
  return {
    platform: "macos",
    automation: "Peekaboo",
    repo: "https://github.com/openclaw/Peekaboo",
    dir: dest,
    cli: hasPeekaboo ? "peekaboo" : "",
    installHint: hasPeekaboo
      ? "peekaboo CLI is available on PATH."
      : "Install the macOS CLI with: brew install steipete/tap/peekaboo, or build the cloned repo according to its README.",
    note: "Use macOS Peekaboo CLI/MCP commands. Windows-only helper scripts should not be used directly on macOS."
  };
}

try {
  if (!commandExists("git")) {
    throw new Error("git is required to download Peekaboo dependencies.");
  }
  const os = platform();
  let result;
  if (os === "win32") result = windowsSetup();
  else if (os === "darwin") result = macSetup();
  else {
    throw new Error(`Unsupported OS for this skill: ${os}`);
  }
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
