#!/usr/bin/env node
/**
 * 雪儿 · 编译后自检
 *
 * 目的：每次 build / bundle / 打包之后跑一遍，确认「宪法加载」和「收尾锚」
 *       这两道命脉没有被上游合并、tsc 优化或 esbuild 压缩吃掉。
 *
 * 用法：
 *   node scripts/verify-soul.mjs              # 只查本包 dist / dist-bundle
 *   node scripts/verify-soul.mjs --release    # 额外查 apps/desktop/release 产物
 *
 * 退出码：0 = 全部通过；1 = 有缺失项（可直接卡在 CI / 编译脚本里）
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const repoRoot = resolve(packageRoot, "../../..");

const checks = [
  {
    name: "宪法加载器 soul-loader 产物",
    file: join(packageRoot, "dist/soul-loader.js"),
    needles: [".pi", "agent", "SYSTEM.md", "APPEND_SYSTEM.md"],
  },
  {
    // esbuild 会把中文转成 \u 转义，所以只能按 ASCII 标识符检查
    // 注意：函数名会被 esbuild 压缩（loadSoul → lu），只能按字符串常量校验
    name: "收尾锚 anchor 节（dist-bundle）",
    file: join(packageRoot, "dist-bundle/sidecar.js"),
    needles: ['anchor:[', '".pi","agent","SYSTEM.md"'],
  },
  {
    name: "收尾锚 anchor 节（dist）",
    file: join(packageRoot, "dist/runtime.js"),
    needles: ["anchor:", "收尾锚定"],
  },
];

if (process.argv.includes("--release")) {
  checks.push({
    name: "打包产物 sidecar（release）",
    file: join(repoRoot, "apps/desktop/release/win-unpacked/resources/agent-runtime/sidecar.js"),
    needles: ["anchor:[", ".pi"],
  });
}

let failed = 0;
for (const c of checks) {
  if (!existsSync(c.file)) {
    console.log(`⏭  跳过（文件不存在，可能还没构建）: ${c.name}`);
    console.log(`    ${c.file}`);
    continue;
  }
  const text = readFileSync(c.file, "utf8");
  const missing = c.needles.filter((n) => !text.includes(n));
  if (missing.length > 0) {
    failed += 1;
    console.log(`❌ ${c.name}`);
    console.log(`    文件: ${c.file}`);
    console.log(`    缺少: ${missing.join(", ")}`);
  } else {
    console.log(`✅ ${c.name}`);
  }
}

if (failed > 0) {
  console.log("");
  console.log(`自检失败：${failed} 处缺失。`);
  console.log("处理办法：确认 packages/agent-runtime/src/soul-loader.ts 存在，");
  console.log("且 runtime.ts 的 composeSystemPrompt() 里有 anchor 字段（大概率被上游合并覆盖了）。");
  process.exit(1);
}

console.log("");
console.log("自检通过：宪法加载 + 收尾锚都在。");
