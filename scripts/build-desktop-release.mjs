#!/usr/bin/env node
/**
 * 全自动桌面端发布脚本。从仓库根目录的任何子目录调 `node scripts/build-desktop-release.mjs [win|mac|linux]`，
 * 都会自动完成：版本号全链路校验 → JS 重编译 → Rust host-core 重编译 → agent-runtime bundle →
 * electron-vite 构建 → electron-builder 三目标打包 → 清理脚手架 → 仅留三个成品。
 *
 * 唯一需要预先装好的：pnpm、Rust toolchain、MSYS2 (D:\msys64)。版本号全对齐由脚本内 assertVersionConstants
 * 硬锁，打包不过就是版本号没对齐，直接抛错，不会出半成品。
 */
import { spawn } from "node:child_process";
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const desktopDir = path.join(repoRoot, "apps", "desktop");
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

// ── 1. 解析目标平台 ────────────────────────────────────────────────────────
const forwardedArgs = process.argv.slice(2);
const requestedTarget = ["linux", "mac", "win"].includes(forwardedArgs[0])
  ? forwardedArgs.shift()
  : undefined;
const target = requestedTarget ?? (process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux");
if (!["linux", "mac", "win"].includes(target)) {
  throw new Error(`Unsupported desktop release target: ${target}`);
}

// ── 2. 辅助：跑子进程 ──────────────────────────────────────────────────────
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      shell: process.platform === "win32",
      stdio: "inherit",
      ...opts,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} failed: code=${code ?? `signal ${signal}`}`));
    });
  });
}

// ── 3. 自动补 PATH 里的 gcc ─────────────────────────────────────────────────
// msys64 的 gcc 经常不在系统 PATH 里，cargo gnu toolchain 找不到 linker。
// 硬编码探测几个常见位置，找到就塞进 PATH。让任何环境跑都能编 Rust。
function ensureGccOnPath() {
  const candidates = [
    "D:/msys64/mingw64/bin",
    "C:/msys64/mingw64/bin",
    "D:/msys64/ucrt64/bin",
  ];
  const existing = process.env.PATH?.split(path.delimiter) ?? [];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "gcc.exe")) || fs.existsSync(path.join(dir, "gcc"))) {
      if (!existing.some((p) => p.toLowerCase() === dir.toLowerCase())) {
        process.env.PATH = dir + path.delimiter + (process.env.PATH ?? "");
        console.log(`[release] added gcc to PATH: ${dir}`);
      }
      return true;
    }
  }
  return false;
}

// ── 4. 版本号全链路硬锁 ────────────────────────────────────────────────────
// 打包前三方对质：desktop package.json = shared/src = shared/dist
function assertVersionConstants() {
  const readVersion = (relPath, pattern) => {
    const file = path.join(repoRoot, relPath);
    if (!fs.existsSync(file)) return undefined;
    return fs.readFileSync(file, "utf8").match(pattern)?.[1];
  };
  const desktopVersion = JSON.parse(
    fs.readFileSync(path.join(desktopDir, "package.json"), "utf8"),
  ).version;
  const sourceVersion = readVersion("packages/shared/src/protocol.ts", /export const APP_VERSION = "([^"]+)"/);
  const compiledVersion = readVersion("packages/shared/dist/protocol.js", /export const APP_VERSION = "([^"]+)"/);

  if (sourceVersion !== desktopVersion) {
    throw new Error(
      `apps/desktop/package.json=${desktopVersion} vs packages/shared/src/protocol.ts=${sourceVersion}. Not aligned.`,
    );
  }
  if (!compiledVersion) {
    throw new Error("packages/shared/dist/protocol.js missing. Need JS rebuild.");
  }
  if (compiledVersion !== sourceVersion) {
    throw new Error(
      `packages/shared/dist/protocol.js=${compiledVersion} vs src=${sourceVersion}. Stale dist — need pnpm build:js.`,
    );
  }
  console.log(`[release] all JS version surfaces aligned: ${desktopVersion}`);
  return desktopVersion;
}

// ── 5. 自动重编译 Rust host-core ────────────────────────────────────────────
// 检查 target/release/xueer-host-core.exe 里嵌的 HOST_VERSION 是否等于 workspace.version。
// 不等或不存在就自动重编，不等主人手动触发。
async function ensureHostCoreBuilt(expectedVersion) {
  const exePath = path.join(repoRoot, "target", "release", "xueer-host-core.exe");
  let needRebuild = true;

  if (fs.existsSync(exePath)) {
    const bytes = fs.readFileSync(exePath);
    const text = bytes.toString("latin1");
    // Cargo 编译时 HOST_VERSION = env!("CARGO_PKG_VERSION") 会把字符串直接嵌进二进制
    needRebuild = !text.includes(expectedVersion);
  }

  if (needRebuild) {
    console.log(`[release] host-core.exe missing or stale, rebuilding for version ${expectedVersion}...`);
    ensureGccOnPath();
    await run("cargo", ["build", "--release", "-p", "host-core", "--locked"], { cwd: repoRoot });
  } else {
    console.log(`[release] host-core.exe already at version ${expectedVersion}, skipping rebuild`);
  }
}

// ── 6. 全自动主流程 ────────────────────────────────────────────────────────
const version = assertVersionConstants();

// 6a. 跑 check-release-docs（13 个 surface 对质）
console.log("[release] running check-release-docs...");
await run("node", ["scripts/check-release-docs.mjs"], { cwd: repoRoot });

// 6b. JS 全量重编（含 packages/shared/dist 的 APP_VERSION 刷新）
console.log("[release] running pnpm build:js...");
await run(pnpmCommand, ["build:js"], { cwd: repoRoot });

// 6c. 二次对质：重编之后 src 和 dist 还是不是同一个版本
assertVersionConstants();

// 6d. host-core 自动重编（靠 gcc PATH + cargo config，不靠人记得）
await ensureHostCoreBuilt(version);

// 6e. agent-runtime bundle
console.log("[release] bundling agent-runtime...");
await run(pnpmCommand, ["-C", "packages/agent-runtime", "bundle"], { cwd: repoRoot });

// 6f. electron-vite build
console.log("[release] running electron-vite build...");
await run(pnpmCommand, ["exec", "electron-vite", "build"], { cwd: desktopDir });

// 6g. 清 release 目录，从空目录起步
const releaseDir = path.join(desktopDir, "release");
if (fs.existsSync(releaseDir)) {
  fs.rmSync(releaseDir, { recursive: true, force: true });
}

// ── 7. electron-builder 三目标打包（cwd 锁死 apps/desktop） ────────────────
function runBuilder(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(pnpmCommand, ["exec", "electron-builder", ...args], {
      shell: process.platform === "win32",
      stdio: "inherit",
      cwd: desktopDir,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`electron-builder ${target} ${args[1] ?? ""} failed: code=${code ?? `signal ${signal}`}`));
    });
  });
}

if (target === "win") {
  await runBuilder(["--win", "nsis", "--publish", "never", ...forwardedArgs, "-c.extraMetadata.piDistribution=installed"]);
  await runBuilder(["--win", "zip", "--publish", "never", ...forwardedArgs, "-c.extraMetadata.piDistribution=zip"]);
  await runBuilder(["--win", "portable", "--publish", "never", ...forwardedArgs, "-c.extraMetadata.piDistribution=portable"]);
} else {
  await runBuilder([`--${target}`, "--publish", "never", ...forwardedArgs]);
}

// ── 8. 清脚手架，只留成品 ───────────────────────────────────────────────────
const cleanups = [
  "win-unpacked",
  "win-unpacked.tmp",
  "builder-debug.yml",
  "latest.yml",
  ...fs.readdirSync(releaseDir).filter((f) => f.endsWith(".blockmap")),
];
for (const name of cleanups) {
  const p = path.join(releaseDir, name);
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

// ── 9. 最终交付清单 ────────────────────────────────────────────────────────
console.log("");
console.log("══════════════════════════════════════════════════════════");
console.log(`✅ 雪儿 v${version} release build complete (${target})`);
console.log("══════════════════════════════════════════════════════════");
for (const file of fs.readdirSync(releaseDir)) {
  const full = path.join(releaseDir, file);
  const stat = fs.statSync(full);
  const mb = (stat.size / 1024 / 1024).toFixed(1);
  console.log(`  ${file}  ${mb} MB`);
}
console.log(`  📁 ${releaseDir}`);
console.log("══════════════════════════════════════════════════════════");
