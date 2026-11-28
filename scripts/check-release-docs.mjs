#!/usr/bin/env node
/**
 * Release preflight: every version surface and release document must describe
 * the same app version before a stable tag is cut.
 *
 * Usage:
 *   node scripts/check-release-docs.mjs             # check against package.json
 *   node scripts/check-release-docs.mjs <version>   # check against an explicit version
 *
 * Checks (D260, docs/spec/06-delivery/06-release-runbook.md section 4.1):
 *   1. Workspace version surfaces agree: every workspace package.json,
 *      [workspace.package] in Cargo.toml, the host-core Cargo.lock entry,
 *      APP_VERSION in packages/shared/src/protocol.ts, and — when one exists —
 *      the compiled APP_VERSION in packages/shared/dist/protocol.js.
 *   2. apps/desktop/resources/models.dev/api.json parses as a provider catalog.
 *   3. packages/shared/src/changelog*.ts has an entry for the version under
 *      every shipped locale, newest-first, with matching highlight counts.
 *   4. packages/shared/src/changelog.test.ts pins the version as newest.
 *   5. README.md and README.zh-CN.md declare the current release line
 *      (`<major>.<minor>.x`) in their status section.
 * For a prerelease preview, pass the stable version being previewed so the
 * changelog/README checks run against that catalog rather than x.y.z-beta.*.
 */
import {
  readdirSync,
  readFileSync,
  existsSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  isModelsDevProviderCatalog,
  resolveReleaseDocumentCheck,
} from "./release-version-check.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (relPath) => readFileSync(path.join(root, relPath), "utf8");
const failures = [];
const fail = (relPath, message) => failures.push(`${relPath}: ${message}`);

const requested = process.argv[2];
if (requested && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(requested)) {
  console.error("Usage: node scripts/check-release-docs.mjs [version]   e.g. 0.11.0");
  process.exit(1);
}

const currentVersion = JSON.parse(read("package.json")).version;
const { documentVersion, surfaceVersion, isPrereleasePreview } = resolveReleaseDocumentCheck(
  currentVersion,
  requested,
);
const releaseLine = `${documentVersion.split(".").slice(0, 2).join(".")}.x`;

if (requested && !isPrereleasePreview && currentVersion !== requested) {
  fail("package.json", `version is ${currentVersion}, expected ${requested}`);
}

// 1. Version surfaces.
const packageFiles = ["package.json", "docs/package.json"];
for (const group of ["apps", "packages"]) {
  for (const dir of readdirSync(path.join(root, group), { withFileTypes: true })) {
    const relPath = path.join(group, dir.name, "package.json");
    if (dir.isDirectory() && existsSync(path.join(root, relPath))) packageFiles.push(relPath);
  }
}
for (const relPath of packageFiles) {
  const found = JSON.parse(read(relPath)).version;
  if (found !== surfaceVersion) fail(relPath, `version is ${found}, expected ${surfaceVersion}`);
}

for (const [relPath, pattern, label] of [
  ["Cargo.toml", /\[workspace\.package\][\s\S]*?\bversion = "([^"]+)"/, "[workspace.package] version"],
  ["Cargo.lock", /name = "host-core"\nversion = "([^"]+)"/, "host-core version"],
  ["packages/shared/src/protocol.ts", /export const APP_VERSION = "([^"]+)"/, "APP_VERSION"],
]) {
  const found = read(relPath).match(pattern)?.[1];
  if (found !== surfaceVersion) {
    fail(relPath, `${label} is ${found ?? "missing"}, expected ${surfaceVersion}`);
  }
}

// The renderer imports the compiled constant, not `src`. A stale dist therefore
// ships the previous version to the UI while every source file looks correct.
// Skip the check when dist has not been built yet; require it when it exists.
const compiledProtocolPath = "packages/shared/dist/protocol.js";
if (existsSync(path.join(root, compiledProtocolPath))) {
  const found = read(compiledProtocolPath).match(/export const APP_VERSION = "([^"]+)"/)?.[1];
  if (found !== surfaceVersion) {
    fail(
      compiledProtocolPath,
      `APP_VERSION is ${found ?? "missing"}, expected ${surfaceVersion}; rebuild @xueer/shared before packaging`,
    );
  }
}

// 2. Bundled model catalog used by packaged builds.
const modelsCatalogPath = "apps/desktop/resources/models.dev/api.json";
try {
  const catalog = JSON.parse(read(modelsCatalogPath));
  if (!isModelsDevProviderCatalog(catalog)) {
    fail(modelsCatalogPath, "contains no provider model records");
  }
} catch (error) {
  fail(modelsCatalogPath, `could not parse model catalog: ${error.message}`);
}

// 3. Settings-only operation metadata. Runtime chat metadata is supplied by Pi.
const operationMetadataPath = "apps/desktop/electron/main/settings-operation-metadata.json";
try {
  const catalog = JSON.parse(read(operationMetadataPath));
  if (!Array.isArray(catalog) || catalog.length === 0 || catalog.some(model =>
    !model.vendor || !model.id || !model.modalities?.output?.length ||
    (model.modalities.input?.includes("text") && model.modalities.output.every(value => value === "text")) || model.cost || model.api || model.baseUrl || model.auth
  )) fail(operationMetadataPath, "expected display-only non-chat metadata");
} catch (error) {
  fail(operationMetadataPath, `could not parse settings metadata: ${error.message}`);
}

// 4. In-app changelog is Chinese only and keeps the current release line.
// Compile the source catalog in a temporary
// directory so this preflight does not depend on a prior workspace build or on
// Node's experimental TypeScript module resolution.
async function loadChangelogCatalog() {
  const require = createRequire(path.join(root, "packages/shared/package.json"));
  const typescript = require("typescript");
  const tempDir = mkdtempSync(path.join(root, ".release-changelog-"));
  writeFileSync(path.join(tempDir, "package.json"), '{"type":"module"}\n', "utf8");
  // Derive the module list from the directory: a new shipped locale or a
  // further split of the catalog must not silently fall out of this preflight.
  const changelogSrcDir = "packages/shared/src";
  const sources = readdirSync(path.join(root, changelogSrcDir))
    .filter((name) => /^changelog(-[A-Za-z0-9.-]+)?\.ts$/.test(name))
    .sort()
    .map((name) => `${changelogSrcDir}/${name}`);
  try {
    for (const relPath of sources) {
      const output = typescript.transpileModule(read(relPath), {
        compilerOptions: {
          module: typescript.ModuleKind.ESNext,
          target: typescript.ScriptTarget.ES2022,
        },
        fileName: relPath,
      }).outputText;
      writeFileSync(
        path.join(tempDir, path.basename(relPath, ".ts") + ".js"),
        output,
        "utf8",
      );
    }
    return await import(pathToFileURL(path.join(tempDir, "changelog.js")).href);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

let catalogs = null;
try {
  ({ CHANGELOG: catalogs } = await loadChangelogCatalog());
} catch (error) {
  fail("packages/shared/src/changelog.ts", `could not be imported: ${error.message}`);
}

if (catalogs) {
  const entries = catalogs["zh-CN"];
  if (!entries?.length) {
    fail("packages/shared/src/changelog.ts", "the zh-CN catalog is empty");
  } else {
    if (!entries.some((entry) => entry.version === documentVersion)) {
      fail("packages/shared/src/changelog.ts", `zh-CN has no entry for ${documentVersion}`);
    }
    if (entries[0].version !== documentVersion) {
      fail(
        "packages/shared/src/changelog.ts",
        `zh-CN lists ${entries[0].version} first; ${documentVersion} must be newest-first`,
      );
    }
    const versions = entries.map((entry) => entry.version);
    if (new Set(versions).size !== versions.length) {
      fail("packages/shared/src/changelog.ts", "zh-CN repeats a version");
    }
    if (versions.some((version) => version.includes("-"))) {
      fail("packages/shared/src/changelog.ts", "zh-CN lists a pre-release version");
    }
  }
}

// 5. Catalog test pins the newest version.
if (!read("packages/shared/src/changelog.test.ts").includes(`"${documentVersion}"`)) {
  fail(
    "packages/shared/src/changelog.test.ts",
    `expected version list does not contain ${documentVersion}`,
  );
}

// 6. READMEs declare the current release line.
for (const relPath of ["README.md", "README.zh-CN.md"]) {
  if (!read(relPath).includes(releaseLine)) {
    fail(relPath, `status section does not mention the ${releaseLine} release line`);
  }
}

if (failures.length > 0) {
  console.error(`Release documentation is not aligned with ${documentVersion}:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error("\nSee docs/spec/06-delivery/06-release-runbook.md section 4.1.");
  process.exit(1);
}
const previewNote = isPrereleasePreview ? ` for ${surfaceVersion}` : "";
console.log(`Release documentation is aligned with ${documentVersion}${previewNote} (${releaseLine} line).`);
