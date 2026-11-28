// Empty the scratch directories the desktop tests leave behind.
//
// Tests that launch a bundled app need their scratch directory inside the
// repository, because the bundle imports workspace packages by name and Node
// resolves those by walking up from the importing file. They all create their
// directory under apps/desktop/.test-tmp for that reason.
//
// A run that is interrupted — a killed test, a closed window, a machine that
// sleeps — leaves the directory behind, because the cleanup in the test's own
// `finally` never runs. This script empties the parent in one pass.
//
// Usage: node scripts/clean-test-temp.mjs

import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const scratchRoot = join(repositoryRoot, "apps/desktop/.test-tmp");

let entries;
try {
  entries = await readdir(scratchRoot);
} catch {
  console.log("没有需要清理的测试临时目录。");
  process.exit(0);
}

let removed = 0;
let failed = 0;

for (const entry of entries) {
  try {
    await rm(join(scratchRoot, entry), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    removed += 1;
  } catch {
    // A directory still held open by a running app cannot be removed on
    // Windows. Leaving it behind is correct: the next run will either reuse
    // the name or fail on it, and a forced removal would break the app that
    // holds it.
    failed += 1;
  }
}

console.log(`已清理 ${removed} 个测试临时目录`);
if (failed > 0) {
  console.log(`${failed} 个被正在运行的程序占用，留到下次清理`);
}
