/**
 * 节假日/调休 override —— 存在 userDataDir/holidays-override.json。
 *
 * 默认值随源码走（DEFAULT_HOLIDAYS_2026，国务院 2026 全年放假安排），
 * owner 可以在 override 文件里额外加日期（比如请假那天想平峰）。
 * list 返回默认值 + override 合并后的完整 map。reset 删除 override。
 *
 * 参照 price-book-ipc.ts 模式，不经过 Rust 也不经过 AppSettings schema。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IPC, DEFAULT_HOLIDAYS_2026, type HolidayMap } from "@xueer/shared";
import type { IpcRegistrar } from "./types";

const FILE_NAME = "holidays-override.json";

function validateMap(data: unknown): data is HolidayMap {
  if (!data || typeof data !== "object") return false;
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return false;
    if (v !== "holiday" && v !== "workday") return false;
  }
  return true;
}

export function registerHolidayBookIpc({
  registrar,
  dataDir,
}: {
  registrar: IpcRegistrar;
  dataDir: string;
}): void {
  const file = join(dataDir, FILE_NAME);

  registrar.handle(IPC.invoke.holidayBookList, async (): Promise<HolidayMap> => {
    try {
      if (existsSync(file)) {
        const raw = readFileSync(file, "utf-8");
        const parsed = JSON.parse(raw);
        if (validateMap(parsed)) {
          return { ...DEFAULT_HOLIDAYS_2026, ...parsed };
        }
      }
    } catch { /* ignore */ }
    return { ...DEFAULT_HOLIDAYS_2026 };
  });

  registrar.handle(
    IPC.invoke.holidayBookSave,
    async (override: unknown): Promise<{ ok: boolean; error?: string }> => {
      if (!validateMap(override)) {
        return { ok: false, error: "格式错误：key 必须 YYYY-MM-DD，value 必须 holiday 或 workday" };
      }
      try {
        writeFileSync(file, JSON.stringify(override, null, 2), "utf-8");
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  registrar.handle(
    IPC.invoke.holidayBookReset,
    async (): Promise<{ ok: boolean; error?: string }> => {
      try {
        if (existsSync(file)) rmSync(file);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  );
}
