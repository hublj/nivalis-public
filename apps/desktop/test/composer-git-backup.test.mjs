import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readComposerModule, readMainModule } from "./helpers/source-contracts.mjs";

/*
 * 「备份到远程」的源码契约与真实 SSR 渲染。
 * 用户不懂 git：按钮必须先展示去哪、备份几个版本，确认后才真正备份；
 * 界面不能出现英文 git 术语，也不能硬编码 ADR 0017 教训里的默认分支名。
 */
const panel = await readComposerModule("GitHistoryPanel.tsx");
const gitIpc = await readMainModule("ipc/git-ipc.ts");
const readSource = (path) =>
  readFile(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const protocol = await readSource("../../../packages/shared/src/protocol.ts");
const workspaceTypes = await readSource("../../../packages/shared/src/types/workspace.ts");
const api = await readSource("../src/lib/api.ts");
const Root = fileURLToPath(new URL("..", import.meta.url));
const readLocale = (dir) =>
  readSource(`../../../packages/i18n/src/locales/${dir}/index.ts`);

const LOCALES = ["de", "en", "es", "fr", "ko", "pt-BR", "tr", "zh-CN", "zh-TW"];
const KEYS = [
  "button",
  "confirmTitle",
  "confirmBody",
  "behindWarning",
  "confirm",
  "cancel",
  "backingUp",
  "success",
  "nothingToBackup",
  "noRemote",
  "notOnBranch",
  "protocol",
  "auth",
  "rejected",
  "network",
  "changed",
  "failed",
];

test("协议、类型、IPC 与数据层都接通了备份通道", () => {
  assert.match(protocol, /gitPushPreview: "xueer\/git\/pushPreview"/);
  assert.match(protocol, /gitPush: "xueer\/git\/push"/);
  assert.match(workspaceTypes, /export interface GitPushPlan \{[\s\S]*?ahead: number;[\s\S]*?behind: number;/);
  assert.match(workspaceTypes, /export interface GitPushResult \{[\s\S]*?pushedCommits: number;[\s\S]*?isNewBranch: boolean;/);
  // 两个 handler 都沿用 gitRollback 的 host tools.execute 调用方式。
  assert.match(gitIpc, /registrar\.handle\(IPC\.invoke\.gitPushPreview/);
  assert.match(gitIpc, /registrar\.handle\(IPC\.invoke\.gitPush,/);
  assert.equal((gitIpc.match(/host\(\)\.call\("tools\.execute"/g) ?? []).length, 3);
  assert.match(gitIpc, /toolName: "GitPushPreview"/);
  assert.match(gitIpc, /toolName: "GitPush"/);
  assert.match(gitIpc, /permission_scope: "auto"/);
  assert.match(api, /gitPushPreview: \(projectPath: string, sessionId\?: string\) =>\s*invoke<GitPushPlan>/);
  assert.match(api, /gitPush: \(projectPath: string, sessionId\?: string\) =>\s*invoke<GitPushResult>/);
});

test("面板顶部有备份按钮，预览与执行严格分成两步", () => {
  assert.match(panel, /className="composer-git-backup"/);
  assert.match(panel, /onClick=\{\(\) => void askToBackup\(\)\}/);
  assert.match(panel, /\{t\("chat\.gitBackup\.button"\)\}/);
  const askBlock = panel.slice(
    panel.indexOf("const askToBackup"),
    panel.indexOf("/** Step two"),
  );
  assert.match(askBlock, /await api\.gitPushPreview\(projectPath, sessionId\)/);
  // 点按钮只预览、只弹确认框；绝不在这里执行备份。
  assert.doesNotMatch(askBlock, /api\.gitPush\(/);
  assert.match(askBlock, /setBackupPlan\(plan\)/);
  assert.match(panel, /const backup = async/);
  assert.match(panel, /await api\.gitPush\(projectPath, sessionId\)/);
  assert.match(panel, /onClick=\{\(\) => void backup\(\)\}/);
  assert.match(panel, /\{backupPlan \? \(\s*<div className="composer-git-history-confirm"/);
});

test("没有新内容时直接提示，不弹确认框；远程更新时明确警告", () => {
  assert.match(panel, /if \(plan\.ahead === 0\)/);
  const zeroBlock = panel.slice(
    panel.indexOf("if (plan.ahead === 0)"),
    panel.indexOf("setBackupPlan(plan)"),
  );
  assert.match(zeroBlock, /chat\.gitBackup\.nothingToBackup/);
  assert.doesNotMatch(zeroBlock, /setBackupPlan\(plan\)/);
  assert.match(panel, /backupPlan\.behind > 0/);
  assert.match(panel, /t\("chat\.gitBackup\.behindWarning", \{ count: backupPlan\.behind \}\)/);
});

test("没有远程与各种失败都映射成固定中文提示，不展示后端原文", () => {
  assert.match(panel, /export function gitBackupIssue\(error: unknown\): GitBackupIssue/);
  assert.match(panel, /chat\.gitBackup\.noRemote/);
  assert.match(panel, /message\.includes\("没有设置远程"\)/);
  assert.doesNotMatch(panel, /setBackupNotice\(\{ tone: "error", text: String\(/);
});

test("界面文案不含英文 git 术语，代码不硬编码默认分支名（ADR 0017）", async () => {
  assert.doesNotMatch(panel, /"main"/);
  assert.doesNotMatch(panel, /'main'/);
  assert.doesNotMatch(panel, /t\("[^"]*[\u4e00-\u9fa5]/);
  const zhCN = await readLocale("zh-CN");
  const en = await readLocale("en");
  const block = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to));
  const zhBackup = block(zhCN, "gitBackup: {", "untitledTask:");
  const enBackup = block(en, "gitBackup: {", "untitledTask:");
  assert.doesNotMatch(zhBackup, /\b(push|HEAD|commit|ref)\b/i);
  assert.doesNotMatch(enBackup, /\b(push|HEAD|commit|ref)\b/i);
  assert.ok(zhBackup.includes('button: "备份到远程"'));
  assert.ok(enBackup.includes('button: "Back up to remote"'));
});

test("9 个语言都有同一组 chat.gitBackup key，中英文案直白准确", async () => {
  for (const dir of LOCALES) {
    const locale = await readLocale(dir);
    assert.ok(locale.includes("gitBackup"), `${dir} 缺少 gitBackup`);
    for (const key of KEYS) {
      assert.match(
        locale,
        new RegExp(`["']?${key}["']?:`),
        `${dir} 缺少 gitBackup.${key}`,
      );
    }
  }
  const zhCN = await readLocale("zh-CN");
  const en = await readLocale("en");
  for (const line of [
    'button: "备份到远程"',
    'confirmTitle: "确认备份到远程吗？"',
    'confirm: "确认备份"',
    'success: "已备份 {{count}} 个版本到 {{host}}"',
    'nothingToBackup: "没有需要备份的新内容"',
    'noRemote: "这个项目还没有设置远程仓库"',
  ]) {
    assert.ok(zhCN.includes(line), `中文缺少文案：${line}`);
  }
  for (const line of [
    'button: "Back up to remote"',
    'confirmTitle: "Back up to remote?"',
    'confirm: "Back up now"',
    'nothingToBackup: "Nothing new to back up"',
  ]) {
    assert.ok(en.includes(line), `英文缺少文案：${line}`);
  }
  // 英文用 i18next 复数变体，保证 1 个版本时语法也正确。
  assert.match(en, /confirmBody_one:/);
  assert.match(en, /confirmBody_other:/);
});

test("错误分类函数与按钮首帧渲染都可运行", async () => {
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
        name: "git-backup-api-stub",
        enforce: "pre",
        resolveId(source) {
          return source.endsWith("/lib/api") ? "\0git-backup-api" : null;
        },
        load(id) {
          if (id !== "\0git-backup-api") return null;
          return [
            "export const api = {",
            "  gitHistory: async () => ({ entries: [] }),",
            "  gitRollback: async () => ({}),",
            "  gitPushPreview: async () => ({ ahead: 1, behind: 0 }),",
            "  gitPush: async () => ({}),",
            "};",
          ].join("\n");
        },
      },
    ],
  });
  try {
    const module = await server.ssrLoadModule(
      "/src/features/chat/composer/GitHistoryPanel.tsx",
    );
    assert.equal(module.gitBackupIssue(new Error("当前分支没有设置远程分支，无法推送")), "noRemote");
    assert.equal(module.gitBackupIssue(new Error("当前不在分支上（分离状态）")), "notOnBranch");
    assert.equal(module.gitBackupIssue(new Error("远程需要身份验证，请先在本机配置好")), "auth");
    assert.equal(module.gitBackupIssue(new Error("远程连接超时，请检查网络后重试")), "network");
    assert.equal(module.gitBackupIssue(new Error("远程拒绝了这次推送")), "rejected");
    assert.equal(module.gitBackupIssue(new Error("仓库在预览之后发生了变化")), "changed");
    assert.equal(module.gitBackupIssue(new Error("其他错误")), "failed");

    const i18n = createInstance();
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
              gitBackup: { button: "Back up to remote" },
            },
          },
        },
      },
    });
    const markup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(module.GitHistoryPanel, {
          open: true,
          projectPath: "/tmp/demo",
          sessionId: "session-1",
          onClose() {},
        }),
      ),
    );
    assert.match(markup, /<button[^>]*class="composer-git-backup"[^>]*>Back up to remote<\/button>/);
    const visibleText = markup.replace(/<[^>]*>/g, " ");
    assert.doesNotMatch(visibleText, /\b(push|HEAD|commit|ref)\b/i);
  } finally {
    await server.close();
  }
});
