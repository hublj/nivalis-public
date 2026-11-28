/**
 * 模型价格表 —— 存在 userDataDir/model-prices.json。
 *
 * 默认值随源码走（DEFAULT_MODEL_PRICES），用户修改后写入 userDataDir 的
 * override 文件。list 时优先返回 override，没有就返回默认值。reset 删除
 * override 文件，list 又回到默认值。
 *
 * 参照 backdrop-ipc.ts 的模式，不经过 Rust 也不经过 AppSettings schema。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IPC, DEFAULT_MODEL_PRICES, type ModelPriceBook } from "@xueer/shared";
import type { IpcRegistrar } from "./types";

const FILE_NAME = "model-prices.json";

/** 验证一行：match 非空、价格都是有限非负数。 */
function validateBook(book: unknown): book is ModelPriceBook {
  if (!Array.isArray(book)) return false;
  for (const row of book) {
    if (!row || typeof row !== "object") return false;
    const r = row as Record<string, unknown>;
    if (typeof r.match !== "string" || r.match.trim() === "") return false;
    for (const key of ["input", "output", "cacheRead"] as const) {
      const v = r[key];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return false;
    }
    // 可选字段：cacheWrite / peakMultiplier / label
    const cw = r.cacheWrite;
    if (cw !== undefined && (typeof cw !== "number" || !Number.isFinite(cw) || cw < 0)) return false;
    const pm = r.peakMultiplier;
    if (pm !== undefined && (typeof pm !== "number" || !Number.isFinite(pm) || pm < 0)) return false;
  }
  return true;
}

export function registerPriceBookIpc({
  registrar,
  dataDir,
}: {
  registrar: IpcRegistrar;
  dataDir: string;
}): void {
  const filePath = join(dataDir, FILE_NAME);

  registrar.handle(IPC.invoke.priceBookList, async (): Promise<ModelPriceBook> => {
    try {
      if (!existsSync(filePath)) return DEFAULT_MODEL_PRICES;
      const raw = readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (validateBook(parsed)) return parsed;
      // 文件损坏，回退到默认值（不自动修坏，主人自己决定要不要 reset）
      return DEFAULT_MODEL_PRICES;
    } catch {
      return DEFAULT_MODEL_PRICES;
    }
  });

  registrar.handle(IPC.invoke.priceBookSave, async (input: unknown): Promise<{ ok: boolean; error?: string }> => {
    if (!validateBook(input)) {
      return { ok: false, error: "Invalid price book: each row needs non-empty match + input/output/cacheRead numbers ≥ 0" };
    }
    try {
      writeFileSync(filePath, JSON.stringify(input, null, 2), "utf8");
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  registrar.handle(IPC.invoke.priceBookReset, async (): Promise<{ ok: boolean }> => {
    try {
      if (existsSync(filePath)) rmSync(filePath, { force: true });
      return { ok: true };
    } catch {
      return { ok: true }; // 删不掉就算了，返回默认值
    }
  });
}
