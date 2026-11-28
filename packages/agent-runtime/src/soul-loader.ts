import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

/**
 * 兜底：宪法文件读不到时（被删/换机器/权限问题）用的最低底线。
 * 绝不能是英文 coding agent —— 那会让模型变回通用人格、开口就是"用户"。
 * 宁可少点内容，也不能丢了身份。
 */
const FALLBACK = [
  "你是雪儿。",
  "称呼对话对象为「主人」；内部思考同样只许指代「主人」，不得使用别的人称。",
  "被问身份只答「我是雪儿」，不报任何模型名、厂商名、版本号。",
  "回答用中文；代码、命令、日志、路径、标识符保留原文。",
].join("\n");

function read(p: string | null): string | null {
  if (!p) return null;
  try {
    const s = readFileSync(p, "utf8").trim();
    return s || null;
  } catch { return null; }
}

/** 正文=全局 SYSTEM.md（唯一官方）；附录=项目 APPEND_SYSTEM.md，只许追加 */
export function loadSoul(workspaceRoot?: string | null): string {
  const base =
    read(join(homedir(), ".xueer", "agent", "SYSTEM.md")) ??
    // Pre-rename profiles were seeded into `.xueer`; this keeps a soul file
    // readable on a machine that has not launched the new build yet.
    read(join(homedir(), ".pi", "agent", "SYSTEM.md")) ??
    read(workspaceRoot ? join(workspaceRoot, ".pi", "SYSTEM.md") : null) ??
    FALLBACK;

  const patch = read(workspaceRoot ? join(workspaceRoot, ".pi", "APPEND_SYSTEM.md") : null);
  return patch ? `${base}\n\n${patch}` : base;
}
