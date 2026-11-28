#!/usr/bin/env node
/**
 * Publish the current source tree to the public mirror.
 *
 * The private repository is the working copy and the backup; the public
 * repository is an optional shop window. This script is the one-way door
 * between them: it exports a whitelist of source paths from HEAD, keeps the
 * public repository's own CI workflows, commits, and pushes.
 *
 * The whitelist is the contract that keeps the owner's private notes
 * (handover cards, checklists, plans) out of the public history. Add a path
 * here when it must be published; never publish by copying the whole tree.
 *
 * Usage:
 *   node scripts/sync-public.mjs            # dry run: show what would change
 *   node scripts/sync-public.mjs --push     # commit and push to the mirror
 *
 * The token is read from ~/.xueer-github-token (or GITHUB_TOKEN) and is never
 * written to the checkout, the remote URL, or the commit.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const push = process.argv.includes("--push");

const REPO = "hublj/nivalis-public";
const PROXY = "https://gh-proxy.com";
const CACHE = join(root, ".cache", "public-sync");

/** Paths that may be published. Everything else stays private. */
const WHITELIST = [
  "apps",
  "crates",
  "packages",
  "examples",
  "scripts",
  "tests",
  "docs",
  "patches",
  ".github",
  ".cargo",
  ".gitignore",
  ".gitattributes",
  ".npmrc",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "Cargo.toml",
  "Cargo.lock",
  "biome.json",
  "BUILD.bat",
  "README.md",
  "README.zh-CN.md",
  "LICENSE",
  "NOTICE.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "COLLABORATION.zh-CN.md",
  "OUR-CHANGES.md",
  "AGENTS.md",
  "CLAUDE.md",
];

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: options.cwd ?? root, encoding: "utf8", ...options });
}

function token() {
  if (process.env.GITHUB_TOKEN?.trim()) return process.env.GITHUB_TOKEN.trim();
  const file = join(homedir(), ".xueer-github-token");
  if (!existsSync(file)) {
    throw new Error("no token: set GITHUB_TOKEN or create ~/.xueer-github-token");
  }
  return readFileSync(file, "utf8").trim();
}

const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const authUrl = `https://${token()}@gh-proxy.com/https://github.com/${REPO}.git`;
const cleanUrl = `${PROXY}/https://github.com/${REPO}.git`;

// 1. Refresh (or create) the cached clone of the mirror.
if (!existsSync(join(CACHE, ".git"))) {
  mkdirSync(dirname(CACHE), { recursive: true });
  rmSync(CACHE, { recursive: true, force: true });
  execFileSync("git", ["clone", "--depth", "1", authUrl, CACHE], { stdio: "inherit" });
} else {
  git(["fetch", "--depth", "1", authUrl, "main"], { cwd: CACHE });
  git(["reset", "--hard", "FETCH_HEAD"], { cwd: CACHE });
}
// The mirror keeps its own workflows (the private tree ships none).
git(["remote", "set-url", "origin", cleanUrl], { cwd: CACHE });

// 2. Remember the mirror's workflows, then empty everything but .git.
const workflowsDir = join(CACHE, ".github", "workflows");
const workflows = existsSync(workflowsDir)
  ? readdirSync(workflowsDir).map((name) => [name, readFileSync(join(workflowsDir, name), "utf8")])
  : [];
for (const entry of readdirSync(CACHE)) {
  if (entry === ".git") continue;
  rmSync(join(CACHE, entry), { recursive: true, force: true });
}

// 3. Export the whitelisted tree at HEAD.
const archive = join(CACHE, ".sync.tar");
git(["archive", "HEAD", ...WHITELIST, "-o", archive]);
// bsdtar on Windows reads "D:..." as a remote host, so unpack relative.
execFileSync("tar", ["-xf", ".sync.tar"], { cwd: CACHE, stdio: "inherit" });
rmSync(archive);

// 4. Put the mirror's workflows back.
if (workflows.length > 0) {
  mkdirSync(workflowsDir, { recursive: true });
  for (const [name, body] of workflows) writeFileSync(join(workflowsDir, name), body);
}

// 5. Report, then commit.
const status = git(["status", "--porcelain"], { cwd: CACHE }).trim();
if (!status) {
  console.log(`mirror already at ${version}: nothing to publish`);
  process.exit(0);
}
const changed = status.split("\n").length;
console.log(`publishing ${version}: ${changed} changed entries`);
console.log(status.split("\n").slice(0, 40).join("\n"));

if (!push) {
  console.log("\ndry run — re-run with --push to commit and publish");
  process.exit(0);
}

git(["add", "-A"], { cwd: CACHE });
git(
  ["-c", "user.name=hublj", "-c", "user.email=hublj@users.noreply.github.com",
   "commit", "-q", "-m", `sync: ${version}`],
  { cwd: CACHE },
);
git(["push", authUrl, "main"], { cwd: CACHE });
console.log(`pushed ${version} to https://github.com/${REPO}`);
