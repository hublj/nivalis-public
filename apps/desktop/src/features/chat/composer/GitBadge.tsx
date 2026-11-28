import { useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { GitBadgeState } from "@xueer/shared";
import { IconBranch } from "../../../components/icons";
import { useAppStore } from "../../../stores/app-store";
import { api } from "../../../lib/api";
import { GIT_CHANGED_EVENT, GitHistoryPanel } from "./GitHistoryPanel";

// shared 契约已就绪：GitBadgeState 由 @xueer/shared 导出（后端并行添加）。
export type { GitBadgeState };

/** 同一项目内的轮询间隔：外部工具会改 git 状态，事件源不在本进程内。 */
const REFRESH_MS = 5_000;

export type GitBadgeTone = "neutral" | "muted" | "hint" | "warning";

/**
 * 五种状态的文案映射。纯函数：不读 store、不发请求，t 由调用方注入，
 * 因此单元测试可以直接验证每种状态的文案 key，无需后端参与。
 */
export function renderGitBadgeText(state: GitBadgeState, t: TFunction): string {
  // A `branch` kind with `detached` set is a defensive case: the host may
  // report a detached HEAD that still carries a branch name. Treat it as
  // detached rather than showing a branch that is not checked out.
  if (state.kind === "branch" && state.detached) {
    return t("chat.gitBadge.detachedHead");
  }
  switch (state.kind) {
    case "branch": {
      const branch = state.branch ?? "";
      const dirtyCount = state.dirtyCount ?? 0;
      return dirtyCount > 0
        ? t("chat.gitBadge.dirty", { branch, count: dirtyCount })
        : t("chat.gitBadge.branch", { branch });
    }
    case "notGit":
      return t("chat.gitBadge.notGit");
    case "noCommits":
      return t("chat.gitBadge.noCommits");
    case "detachedHead":
      return t("chat.gitBadge.detachedHead");
    case "remote":
      return t("chat.gitBadge.remote");
  }
}

/** 脏改动与分离状态用警告色，非 Git 用灰色，其余保持中性。 */
export function gitBadgeTone(state: GitBadgeState): GitBadgeTone {
  if (state.kind === "branch" && state.detached) {
    return "warning";
  }
  switch (state.kind) {
    case "notGit":
      return "muted";
    case "noCommits":
      return "hint";
    case "branch":
      return (state.dirtyCount ?? 0) > 0 ? "warning" : "neutral";
    case "remote":
      return "neutral";
    case "detachedHead":
      return "warning";
  }
}

/**
 * 当前项目的徽标数据。
 *
 * 检测全部在 host-core 完成（`git.badge`），渲染层不跑任何 git 命令。
 * 徽标是装饰性 UI：任何失败都退化成"没有状态"（不渲染），绝不编一个分支名出来 ——
 * 这正是 ADR 0017 当年删掉旧 rail 的原因（检测不到就假装显示 main）。
 *
 * 刷新：切项目立即重取；同一项目内按 REFRESH_MS 轮询，理由是 git 状态会被
 * 外部工具（IDE、命令行）改动，事件源不在我们进程内，只能轮询兜底。
 */
export function useGitBadgeState(projectPath: string | undefined): GitBadgeState | null {
  const [state, setState] = useState<GitBadgeState | null>(null);
  const path = projectPath?.trim() || undefined;

  useEffect(() => {
    if (!path) {
      setState(null);
      return;
    }
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = (): void => {
      api
        .gitBadge(path)
        .then((result) => {
          if (current) setState(result);
        })
        .catch(() => {
          // 主机未就绪或路径已失效：不编造状态，只是不显示徽标。
          if (current) setState(null);
        });
    };

    load();
    timer = setInterval(load, REFRESH_MS);
    // A restore in the history panel changes the badge immediately; no need to
    // wait for the next poll interval to show the new state.
    window.addEventListener(GIT_CHANGED_EVENT, load);

    return () => {
      current = false;
      if (timer) clearInterval(timer);
      window.removeEventListener(GIT_CHANGED_EVENT, load);
    };
  }, [path]);

  return state;
}

export type GitBadgeProps = {
  /** 显式状态；省略时由 useGitBadgeState 读取当前项目。 */
  state?: GitBadgeState | null;
};

/** 输入框工具条上的 Git 状态徽标。 */
export function GitBadge({ state }: GitBadgeProps) {
  const { t } = useTranslation();
  const projectPath = useAppStore((s) => s.activeProjectPath);
  const sessionId = useAppStore((s) => s.activeSessionId);
  const liveState = useGitBadgeState(projectPath);
  const [historyOpen, setHistoryOpen] = useState(false);
  const current = state === undefined ? liveState : state;
  if (!current) return null;
  const tone = gitBadgeTone(current);
  const label = renderGitBadgeText(current, t);
  return (
    <span className="composer-git-history-anchor">
      <button
        type="button"
        className={`composer-git-badge composer-git-badge-${tone}`}
        data-kind={current.kind}
        data-tone={tone}
        aria-expanded={historyOpen}
        aria-label={t("chat.gitHistory.open")}
        title={t("chat.gitBadge.title", { text: label })}
        onClick={() => setHistoryOpen((value) => !value)}
      >
        <IconBranch size={12} aria-hidden="true" />
        <span className="composer-git-badge-label">{label}</span>
        {tone === "warning" ? <span className="composer-git-badge-dot" aria-hidden="true" /> : null}
      </button>
      <GitHistoryPanel
        open={historyOpen}
        projectPath={projectPath}
        sessionId={sessionId}
        onClose={() => setHistoryOpen(false)}
      />
    </span>
  );
}
