import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readComposerModule } from "./helpers/source-contracts.mjs";

/*
 * 版本历史面板的源码契约与真实 SSR 渲染。
 * 面向不懂 git 的用户：文案只有“版本 / 回退”，不能出现 git 术语，
 * 也不能硬编码 ADR 0017 教训里的默认分支名。
 */
const panel = await readComposerModule("GitHistoryPanel.tsx");
const badge = await readComposerModule("GitBadge.tsx");
const Root = fileURLToPath(new URL("..", import.meta.url));
const readLocale = (dir) =>
  readFile(
    fileURLToPath(new URL(`../../../packages/i18n/src/locales/${dir}/index.ts`, import.meta.url)),
    "utf8",
  );

const LOCALES = ["de", "en", "es", "fr", "ko", "pt-BR", "tr", "zh-CN", "zh-TW"];
const KEYS = [
  "title",
  "open",
  "close",
  "loading",
  "empty",
  "error",
  "rollback",
  "confirmTitle",
  "confirmBody",
  "confirm",
  "cancel",
  "rollingBack",
  "rollbackSuccess",
  "rollbackError",
  "timeJustNow",
  "timeMinutesAgo",
  "timeHoursAgo",
  "timeDaysAgo",
  "untitled",
];

test("面板走与徽标相同的 api 数据层，并有加载/空/错误三态", () => {
  assert.match(panel, /import type \{ GitHistoryEntry, GitHistoryState \} from "@xueer\/shared";/);
  assert.match(panel, /api\.gitHistory\(projectPath, HISTORY_LIMIT\)/);
  for (const state of ['"idle"', '"loading"', '"ready"', '"error"']) {
    assert.ok(panel.includes(state), `缺少状态 ${state}`);
  }
  for (const key of ["loading", "empty", "error"]) {
    assert.match(panel, new RegExp(`t\\("chat\\.gitHistory\\.${key}"\\)`));
  }
});

test("回滚必须二次确认，确认后才调用回滚接口", () => {
  // 列表按钮只打开确认框，不直接回滚。
  assert.match(panel, /onClick=\{\(\) => askToRestore\(entry\)\}/);
  assert.match(panel, /const askToRestore = \(entry: GitHistoryEntry\): void => \{[\s\S]*?setPendingVersion\(entry\);/);
  // 回滚函数只在确认框的按钮上触发，且确认框由 pendingVersion 控制。
  assert.match(panel, /if \(!target \|\| !projectPath \|\| busy\) return;/);
  assert.match(panel, /await api\.gitRollback\(projectPath, target\.hash, sessionId\)/);
  assert.match(panel, /onClick=\{\(\) => void restore\(\)\}/);
  assert.match(panel, /\{pendingVersion \? \(\s*<div className="composer-git-history-confirm"/);
  // 成功后刷新列表并通知徽标同步刷新。
  assert.match(panel, /await load\(\);[\s\S]*?window\.dispatchEvent\(new Event\(GIT_CHANGED_EVENT\)\)/);
  assert.match(badge, /window\.addEventListener\(GIT_CHANGED_EVENT, load\)/);
});

test("代码里不许硬编码默认分支名，也不许出现 git 术语（ADR 0017）", async () => {
  assert.doesNotMatch(panel, /"main"/);
  assert.doesNotMatch(panel, /'main'/);
  // 用户看到的标签全部走 i18n，组件里不直接写中文或 git 命令术语。
  assert.doesNotMatch(panel, /t\("[^"]*[\u4e00-\u9fa5]/);
  assert.doesNotMatch(panel, /["'](HEAD|commit-tree|reset|ref)["']/i);
  const zhCN = await readLocale("zh-CN");
  const block = zhCN.slice(zhCN.indexOf("gitHistory:"), zhCN.indexOf("untitledTask"));
  assert.doesNotMatch(block, /HEAD|commit-tree|reset|\bref\b/i);
  // 徽标点击展开历史面板，而不是新增一个工具条按钮。
  assert.match(badge, /<GitHistoryPanel/);
  assert.match(badge, /onClick=\{\(\) => setHistoryOpen\(\(value\) => !value\)\}/);
});

test("9 个语言都有同一组 chat.gitHistory key，中文文案直白无术语", async () => {
  for (const dir of LOCALES) {
    const locale = await readLocale(dir);
    assert.ok(locale.includes("gitHistory"), `${dir} 缺少 gitHistory`);
    for (const key of KEYS) {
      assert.match(
        locale,
        new RegExp(`["']?${key}["']?:`),
        `${dir} 缺少 gitHistory.${key}`,
      );
    }
  }
  const zhCN = await readLocale("zh-CN");
  const en = await readLocale("en");
  for (const line of [
    'title: "版本历史"',
    'empty: "还没有提交记录"',
    'rollback: "回退到这里"',
    'confirmTitle: "确定要回退到这里吗？"',
    'confirm: "确定回退"',
  ]) {
    assert.ok(zhCN.includes(line), `中文缺少文案：${line}`);
  }
  for (const line of [
    'title: "Version history"',
    'empty: "No saved versions yet"',
    'rollback: "Restore this version"',
    'confirmTitle: "Restore this version?"',
  ]) {
    assert.ok(en.includes(line), `英文缺少文案：${line}`);
  }
});

test("面板真实渲染不崩，首帧是加载态且没有 git 术语", async () => {
  const server = await createServer({
    root: Root,
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    esbuild: { jsx: "automatic" },
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "silent",
    plugins: [
      {
        name: "git-history-api-stub",
        enforce: "pre",
        resolveId(source) {
          return source.endsWith("/lib/api") ? "\0git-history-api" : null;
        },
        load(id) {
          if (id !== "\0git-history-api") return null;
          return [
            "export const api = {",
            "  gitHistory: async () => ({ entries: [] }),",
            "  gitRollback: async () => ({}),",
            "};",
          ].join("\n");
        },
      },
    ],
  });
  try {
    const i18n = createInstance();
    // The i18n package dist is not rebuilt by this test; seed the three keys
    // this first frame uses so the render exercises the real component, not a
    // stale catalogue.
    await i18n.init({
      lng: "en",
      resources: {
        en: {
          translation: {
            chat: {
              gitHistory: {
                title: "Version history",
                close: "Hide version history",
                loading: "Loading version history…",
              },
            },
          },
        },
      },
    });
    const { GitHistoryPanel } = await server.ssrLoadModule(
      "/src/features/chat/composer/GitHistoryPanel.tsx",
    );
    const markup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(GitHistoryPanel, {
          open: true,
          projectPath: "/tmp/demo",
          sessionId: "session-1",
          onClose() {},
        }),
      ),
    );
    const visibleText = markup.replace(/<[^>]*>/g, " ");
    assert.match(visibleText, /Version history/);
    assert.match(visibleText, /Loading version history/);
    assert.doesNotMatch(visibleText, /HEAD|commit-tree|reset|\bmain\b/i);
  } finally {
    await server.close();
  }
});
