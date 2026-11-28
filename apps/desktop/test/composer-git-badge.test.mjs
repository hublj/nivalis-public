import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readComposerModule } from "./helpers/source-contracts.mjs";

/*
 * 输入框底部的 Git 徽标。源码契约测试：覆盖 renderGitBadgeText 的五种状态、
 * 颜色语义、i18n 文案和工具条挂载点。数据层尚未就绪，故不测接口请求。
 */
const gitBadge = await readComposerModule("GitBadge.tsx");
const toolbar = await readComposerModule("ComposerToolbar.tsx");
const readLocale = (dir) =>
  readFile(
    fileURLToPath(new URL(`../../../packages/i18n/src/locales/${dir}/index.ts`, import.meta.url)),
    "utf8",
  );
const zhCN = await readLocale("zh-CN");
const styles = await readFile(
  fileURLToPath(new URL("../src/styles/composer.css", import.meta.url)),
  "utf8",
);

test("状态类型来自 shared 契约，并覆盖五种显示状态", () => {
  assert.match(gitBadge, /import type \{ GitBadgeState \} from "@xueer\/shared";/);
  assert.match(gitBadge, /export type \{ GitBadgeState \};/);
  for (const kind of ["branch", "notGit", "noCommits", "detachedHead", "remote"]) {
    assert.match(gitBadge, new RegExp(`case "${kind}":`), `缺少 ${kind} 状态`);
  }
});

test("renderGitBadgeText 的五种状态都走 i18n，脏改动带分支名与计数", () => {
  assert.match(gitBadge, /const dirtyCount = state\.dirtyCount \?\? 0;/);
  assert.match(gitBadge, /t\("chat\.gitBadge\.dirty", \{ branch, count: dirtyCount \}\)/);
  assert.match(gitBadge, /:\s*t\("chat\.gitBadge\.branch", \{ branch \}\)/);
  for (const kind of ["notGit", "noCommits", "detachedHead", "remote"]) {
    assert.match(
      gitBadge,
      new RegExp(`case "${kind}":\\s*return t\\("chat\\.gitBadge\\.${kind}"\\)`),
      `${kind} 没有独立文案`,
    );
  }
  // 组件里不直接写中文，文案只在语言包中。
  assert.doesNotMatch(gitBadge, /t\("[^"]*[\u4e00-\u9fa5]/);
  assert.match(gitBadge, /title=\{t\("chat\.gitBadge\.title", \{ text: label \}\)\}/);
});

test("脏改动与分离状态是警告色，非 Git 是灰色", () => {
  assert.match(gitBadge, /case "notGit":\s*return "muted"/);
  assert.match(gitBadge, /case "detachedHead":\s*return "warning"/);
  assert.match(gitBadge, /state\.kind === "branch" && state\.detached\) \{\s*return "warning"/);
  assert.match(gitBadge, /\(state\.dirtyCount \?\? 0\) > 0 \? "warning" : "neutral"/);
  assert.match(styles, /\.composer-git-badge-warning \{[\s\S]*?var\(--ds-warning\)/);
  assert.match(styles, /\.composer-git-badge-muted \{[\s\S]*?var\(--ds-text-muted\)/);
});

test("样式与模型选择器同字阶、同圆角、同 hover，且只用主题变量", () => {
  assert.match(styles, /\.composer-git-badge \{[\s\S]*?border-radius: var\(--radius-full\)/);
  assert.match(styles, /\.composer-git-badge \{[\s\S]*?font-size: var\(--text-sm\)/);
  assert.match(styles, /\.composer-git-badge:hover \{[\s\S]*?var\(--ds-bg-hover\)/);
  assert.match(styles, /\.composer-git-badge-dot \{[\s\S]*?background: currentColor/);
});

test("数据 hook 接上真实后端，工具条只新增 import 与渲染行", () => {
  assert.match(gitBadge, /\.gitBadge\(path\)/);
  assert.match(
    gitBadge,
    /export function useGitBadgeState\(projectPath: string \| undefined\): GitBadgeState \| null \{[\s\S]*?\.gitBadge\(/,
  );
  assert.match(toolbar, /import \{ GitBadge \} from "\.\/GitBadge";/);
  assert.match(toolbar, /<GitBadge \/>/);
});

test("检测失败时不编造状态，绝不假装有分支（ADR 0017 的教训）", () => {
  // 失败分支必须把状态清成 null，而不是退回某个默认分支名。
  assert.match(gitBadge, /\.catch\(\(\) => \{[\s\S]*?setState\(null\)/);
  // 组件在没有状态时整体不渲染。
  assert.match(gitBadge, /if \(!current\) return null;/);
  // 徽标文案里不许出现硬编码的默认分支名。
  assert.doesNotMatch(gitBadge, /"main"/);
  assert.doesNotMatch(gitBadge, /'main'/);
});

test("zh-CN 文案齐全直白，所有语言目录同步加了 key", async () => {
  for (const line of [
    'branch: "{{branch}}"',
    'dirty: "{{branch}} · {{count}} 处改动"',
    'notGit: "非 Git 项目"',
    'noCommits: "已初始化 · 待首次提交"',
    'detachedHead: "分离状态"',
    'remote: "远程项目"',
    'title: "Git 状态：{{text}}"',
  ]) {
    assert.ok(zhCN.includes(line), `缺少文案：${line}`);
  }
  for (const dir of ["en", "zh-CN", "zh-TW", "de", "es", "fr", "ko", "pt-BR", "tr"]) {
    const locale = await readLocale(dir);
    assert.match(locale, /gitBadge/, `${dir} 缺少 gitBadge key`);
  }
});
