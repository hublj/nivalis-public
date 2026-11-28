#!/usr/bin/env node
/**
 * Bump every version surface in one shot.
 *
 * The release is one number told in many places: each workspace package.json,
 * the Cargo workspace version, the host-core row in Cargo.lock, and
 * `APP_VERSION` in the shared protocol. Editing them by hand is how a release
 * ends up half-bumped, and `scripts/build-desktop-release.mjs` refuses to
 * build when any two disagree.
 *
 * Usage:
 *   node scripts/bump-version.mjs 1.6.5
 *
 * It only writes files; it does not commit. The changelog entry is written by
 * hand, because "what changed and why" is not derivable from the number.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const next = process.argv[2]?.trim();

if (!next || !/^\d+\.\d+\.\d+$/.test(next)) {
  console.error("usage: node scripts/bump-version.mjs <major.minor.patch>");
  process.exit(1);
}

const touched = [];
const failed = [];

function rewrite(relativePath, replace) {
  const file = join(root, relativePath);
  if (!existsSync(file)) {
    failed.push(`missing: ${relativePath}`);
    return;
  }
  const before = readFileSync(file, "utf8");
  const after = replace(before);
  if (after === before) return;
  writeFileSync(file, after);
  touched.push(relativePath);
}

/** Every workspace package.json that carries a version. */
function packageJsonPaths() {
  const paths = ["package.json"];
  for (const group of ["apps", "packages"]) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = join(group, entry.name, "package.json");
      if (existsSync(join(root, candidate))) paths.push(candidate);
    }
  }
  if (existsSync(join(root, "docs", "package.json"))) paths.push("docs/package.json");
  return paths;
}

for (const relativePath of packageJsonPaths()) {
  rewrite(relativePath, (source) =>
    source.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/, `$1${next}$2`),
  );
}

rewrite("Cargo.toml", (source) =>
  source.replace(/^version = "\d+\.\d+\.\d+"$/m, `version = "${next}"`),
);

rewrite("Cargo.lock", (source) =>
  source.replace(/(name = "host-core"\nversion = ")\d+\.\d+\.\d+(")/, `$1${next}$2`),
);

rewrite("packages/shared/src/protocol.ts", (source) =>
  source.replace(/(APP_VERSION = ")\d+\.\d+\.\d+(")/, `$1${next}$2`),
);

if (failed.length > 0) {
  console.error("not bumped (file missing):");
  for (const line of failed) console.error(`  ${line}`);
  process.exit(1);
}

// Re-read and prove every surface agrees before claiming success.
const protocol = readFileSync(join(root, "packages/shared/src/protocol.ts"), "utf8");
const appVersion = protocol.match(/APP_VERSION = "([^"]+)"/)?.[1];
const desktopVersion = JSON.parse(
  readFileSync(join(root, "apps/desktop/package.json"), "utf8"),
).version;
const cargoVersion = readFileSync(join(root, "Cargo.toml"), "utf8").match(
  /^version = "([^"]+)"$/m,
)?.[1];

if (appVersion !== next || desktopVersion !== next || cargoVersion !== next) {
  console.error(
    `mismatch after bump: protocol=${appVersion} desktop=${desktopVersion} cargo=${cargoVersion}`,
  );
  process.exit(1);
}

console.log(`version surfaces at ${next}:`);
for (const file of touched) console.log(`  ${file}`);
console.log("next: write the changelog entry, run `pnpm build:js`, then build.");
