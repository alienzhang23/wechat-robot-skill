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
    if ($comp.area -ge 8 -and $comp.area -le 900 -and $w -ge 4 -and $w -le 36 -and $h -ge 4 -and $h -le 36) {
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
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9？！?，。,.：:、\[\]（）() ]/g, "")
    .trim();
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

function outputPayload(snapshotBefore, dot, click, snapshotAfter) {
  const payload = {
    hwnd,
    redDot: dot,
    clicked: click,
    bounds: snapshotAfter.bounds,
    currentText: compactText((snapshotAfter.ocr && snapshotAfter.ocr.text) || "").slice(-1400),
    detectedAt: new Date().toISOString()
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify(payload, null, 2));
}

try {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const before = capture();
    const dots = redDots(before.path).filter((dot) => dot.y > 80 && dot.y < before.bounds.height - 100);
    if (dots.length) {
      const dot = dots[0];
      const click = clickConversationForDot(before.bounds, dot);
      const after = capture("wechat-red-dot-opened.png");
      outputPayload(before, dot, click, after);
      process.exit(0);
    }
    sleep(pollMs);
  }
  console.log(JSON.stringify({ timeout: true, hwnd, waitedMs: timeoutMs }, null, 2));
  process.exit(2);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
