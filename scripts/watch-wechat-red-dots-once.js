#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const peekabooCli = process.env.PEEKABOO_CLI || "D:\\software\\peekaboo\\bin\\peekaboo-win.js";
const hwnd = process.env.WECHAT_HWND || "";
const timeoutMs = Number(process.env.WECHAT_WAIT_TIMEOUT_MS || 300000);
const pollMs = Number(process.env.WECHAT_POLL_MS || 3000);
const settleMs = Number(process.env.WECHAT_SETTLE_MS || 900);
const outPath = process.env.WECHAT_CHANGE_OUT || join(process.cwd(), "wechat-red-dot-latest.json");
const stateDir = join(process.cwd(), ".wechat-monitor-state");
const scannerPath = join(stateDir, "scan-red-dots.ps1");

if (!hwnd) {
  console.error("Missing WECHAT_HWND. Set it to the WeChat hwnd from PeekabooWin windows list.");
  process.exit(2);
}

mkdirSync(stateDir, { recursive: true });

const scanner = String.raw`
param([Parameter(Mandatory=$true)][string]$Path)
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile($Path)
try {
  $xMin = 70
  $xMax = [Math]::Min([int]($bmp.Width * 0.42), 410)
  $yMin = 80
  $yMax = [Math]::Max($yMin, $bmp.Height - 95)
  $components = New-Object System.Collections.ArrayList
  for ($y = $yMin; $y -lt $yMax; $y += 1) {
    for ($x = $xMin; $x -lt $xMax; $x += 1) {
      $c = $bmp.GetPixel($x, $y)
      if ($c.R -ge 210 -and $c.G -le 95 -and $c.B -le 95 -and $c.R -gt ($c.G * 1.7) -and $c.R -gt ($c.B * 1.7)) {
        $matched = $false
        foreach ($comp in $components) {
          if ($x -ge ($comp.minX - 8) -and $x -le ($comp.maxX + 8) -and $y -ge ($comp.minY - 8) -and $y -le ($comp.maxY + 8)) {
            if ($x -lt $comp.minX) { $comp.minX = $x }
            if ($x -gt $comp.maxX) { $comp.maxX = $x }
            if ($y -lt $comp.minY) { $comp.minY = $y }
            if ($y -gt $comp.maxY) { $comp.maxY = $y }
            $comp.area += 1
            $matched = $true
            break
          }
        }
        if (-not $matched) {
          [void]$components.Add([pscustomobject]@{ minX=$x; maxX=$x; minY=$y; maxY=$y; area=1 })
        }
      }
    }
  }
  $results = @()
  foreach ($comp in $components) {
    $w = $comp.maxX - $comp.minX + 1
    $h = $comp.maxY - $comp.minY + 1
    if ($comp.area -ge 8 -and $comp.area -le 420 -and $w -ge 4 -and $w -le 28 -and $h -ge 4 -and $h -le 28) {
      $results += [pscustomobject]@{
        x = [int](($comp.minX + $comp.maxX) / 2)
        y = [int](($comp.minY + $comp.maxY) / 2)
        width = $w
        height = $h
        area = $comp.area
      }
    }
  }
  $results | Sort-Object y,x | ConvertTo-Json -Compress
} finally {
  $bmp.Dispose()
}
`;

writeFileSync(scannerPath, scanner, "utf8");

function runPeekaboo(args, parseJson = false) {
  const result = spawnSync("node", [peekabooCli, ...args], { encoding: "utf8", windowsHide: true });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) throw new Error(`peekaboo failed: ${args.join(" ")} ${output}`);
  if (!parseJson) return output;
  return JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
}

function runPowerShell(args) {
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", ...args], {
    encoding: "utf8",
    windowsHide: true
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`.trim();
  if (result.status !== 0) throw new Error(`powershell failed: ${output}`);
  return output;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function compactText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9？！?，。,.：:、\[\]（）()@ ]/g, "")
    .trim();
}

function looksSkippableContext(text) {
  const compact = compactText(text);
  const tight = compact.replace(/\s/g, "");
  const skipWords = [
    "\u793e\u7fa4",
    "\u7fa4\u804a",
    "\u516c\u4f17\u53f7",
    "\u6587\u4ef6\u4f20\u8f93\u52a9\u624b",
    "\u817e\u8baf\u65b0\u95fb",
    "\u6240\u6709\u4eba"
  ];
  return tight.includes("@") || skipWords.some((word) => tight.includes(word));
}

function activeChatTitle(snapshot) {
  const bounds = snapshot.bounds || { left: 0, top: 0, width: 900, height: 650 };
  const lines = (snapshot.ocr && snapshot.ocr.lines) || [];
  const candidates = lines
    .filter((line) => {
      if (!line.center) return false;
      const x = line.center.x;
      const y = line.center.y;
      return x > bounds.left + bounds.width * 0.42 &&
        x < bounds.left + bounds.width * 0.82 &&
        y > bounds.top + 35 &&
        y < bounds.top + 95;
    })
    .map((line) => compactText(line.text))
    .filter(Boolean);
  return candidates.join(" ");
}

function looksSkippableSnapshot(snapshot) {
  return looksSkippableContext(activeChatTitle(snapshot));
}
function capture(fileName = "wechat-red-dot-scan.png") {
  runPeekaboo(["window", "state", "--hwnd", hwnd, "--state", "restore"]);
  return runPeekaboo(["window", "capture", "--hwnd", hwnd, "--file-name", fileName], true);
}

function redDots(snapshotPath) {
  const raw = runPowerShell(["-File", scannerPath, "-Path", snapshotPath]);
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function clickConversationForDot(bounds, dot) {
  const rowX = bounds.left + Math.round(bounds.width * 0.21);
  const rowY = bounds.top + dot.y + 28;
  runPeekaboo(["mouse", "click", "--x", String(rowX), "--y", String(rowY)]);
  sleep(settleMs);
  return { rowX, rowY };
}

function isUnreadBadge(bounds, dot) {
  // WeChat unread badges sit at the upper-right corner of each conversation avatar.
  // In the current Windows layout, avatar badges are usually around image x=120-160.
  // This excludes the left navigation bar notification badge and red pixels inside avatars.
  const xOk = dot.x >= 122 && dot.x <= 170;
  const yOk = dot.y > 80 && dot.y < bounds.height - 100;
  const sizeOk = dot.width >= 7 && dot.width <= 28 && dot.height >= 7 && dot.height <= 28;
  const roundish = Math.abs(dot.width - dot.height) <= 8;
  // Badge center should be near the top half of a conversation row. Keep this
  // broad because WeChat row heights shift with DPI, unread counts, and previews.
  const rowPhase = dot.y % 80;
  const rowTopish = rowPhase <= 48 || rowPhase >= 60;
  return xOk && yOk && sizeOk && roundish && rowTopish;
}

function outputPayload(snapshotBefore, dot, click, snapshotAfter) {
  const payload = {
    hwnd,
    mode: "unread-badge",
    redDot: dot,
    clicked: click,
    bounds: snapshotAfter.bounds,
    snapshotPath: snapshotAfter.path,
    currentText: compactText((snapshotAfter.ocr && snapshotAfter.ocr.text) || "").slice(-1400),
    detectedAt: new Date().toISOString()
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify(payload, null, 2));
}

function outputActiveChatPayload(snapshotBefore, snapshotAfter) {
  const payload = {
    hwnd,
    mode: "active-chat-change",
    bounds: snapshotAfter.bounds,
    snapshotPath: snapshotAfter.path,
    previousText: compactText((snapshotBefore.ocr && snapshotBefore.ocr.text) || "").slice(-1000),
    currentText: compactText((snapshotAfter.ocr && snapshotAfter.ocr.text) || "").slice(-1400),
    detectedAt: new Date().toISOString()
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify(payload, null, 2));
}

try {
  const started = Date.now();
  const skippedRows = [];
  let activeBaseline = capture("wechat-active-baseline.png");
  let activeBaselineText = (activeBaseline.ocr && activeBaseline.ocr.text) || "";
  while (Date.now() - started < timeoutMs) {
    const before = capture();
    const beforeText = (before.ocr && before.ocr.text) || "";
    const dots = redDots(before.path).filter((dot) => {
      if (!isUnreadBadge(before.bounds, dot)) return false;
      return !skippedRows.some((rowY) => Math.abs((before.bounds.top + dot.y + 28) - rowY) < 42);
    });
    if (dots.length) {
      for (const dot of dots) {
        const click = clickConversationForDot(before.bounds, dot);
        const after = capture("wechat-red-dot-opened.png");
        if (process.env.WECHAT_SKIP_GROUPS !== "0" && looksSkippableSnapshot(after)) {
          skippedRows.push(click.rowY);
          continue;
        }
        outputPayload(before, dot, click, after);
        process.exit(0);
      }
    }
    if (beforeText !== activeBaselineText && !looksSkippableSnapshot(before)) {
      outputActiveChatPayload(activeBaseline, before);
      process.exit(0);
    }
    activeBaseline = before;
    activeBaselineText = beforeText;
    sleep(pollMs);
  }
  console.log(JSON.stringify({ timeout: true, hwnd, waitedMs: timeoutMs }, null, 2));
  process.exit(2);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

