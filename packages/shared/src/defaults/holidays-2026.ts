/**
 * 2026 年国务院办公厅节假日放假安排（国办发明电〔2025〕7 号，2025-11-04 发布）。
 *
 * 格式：
 *   holiday  → 该天平峰（不管是周几）
 *   workday  → 该天按工作日算（调休补班，即使是周六周日也可能高峰）
 *
 * 判断优先级（wallet-pricing.ts 里）：
 *   1. override 文件里有 → 按 override 来（主人/智能体手动加的）
 *   2. 否则查这份默认表
 *   3. 否则：周六周日平峰 → 周一到周五按时段
 */

export type HolidayKind = "holiday" | "workday";
export type HolidayMap = Record<string, HolidayKind>; // key = "YYYY-MM-DD"

export const DEFAULT_HOLIDAYS_2026: HolidayMap = {
  // ——— 元旦 ———
  "2026-01-01": "holiday", // 周四
  "2026-01-02": "holiday", // 周五
  "2026-01-03": "holiday", // 周六
  "2026-01-04": "workday", // 周日调休补班

  // ——— 春节 ———
  "2026-02-14": "workday", // 周六调休补班
  "2026-02-15": "holiday", // 周日
  "2026-02-16": "holiday",
  "2026-02-17": "holiday",
  "2026-02-18": "holiday",
  "2026-02-19": "holiday",
  "2026-02-20": "holiday",
  "2026-02-21": "holiday",
  "2026-02-22": "holiday",
  "2026-02-23": "holiday", // 周一
  "2026-02-28": "workday", // 周六调休补班

  // ——— 清明节 ———
  "2026-04-04": "holiday", // 周六
  "2026-04-05": "holiday", // 周日
  "2026-04-06": "holiday", // 周一

  // ——— 劳动节 ———
  "2026-05-01": "holiday", // 周五
  "2026-05-02": "holiday",
  "2026-05-03": "holiday",
  "2026-05-04": "holiday",
  "2026-05-05": "holiday", // 周二
  "2026-05-09": "workday", // 周六调休补班

  // ——— 端午节 ———
  "2026-06-19": "holiday", // 周五
  "2026-06-20": "holiday",
  "2026-06-21": "holiday",

  // ——— 中秋节 ———
  "2026-09-25": "holiday", // 周五
  "2026-09-26": "holiday",
  "2026-09-27": "holiday",

  // ——— 国庆节 ———
  "2026-09-20": "workday", // 周日调休补班
  "2026-10-01": "holiday", // 周四
  "2026-10-02": "holiday",
  "2026-10-03": "holiday",
  "2026-10-04": "holiday",
  "2026-10-05": "holiday",
  "2026-10-06": "holiday",
  "2026-10-07": "holiday",
  "2026-10-10": "workday", // 周六调休补班
};

/**
 * 给定日期返回 "holiday" | "workday" | undefined。
 * undefined = 按默认逻辑（周六周日平峰 / 工作日按时段）。
 */
export function lookupHoliday(
  date: Date,
  map: HolidayMap,
): HolidayKind | undefined {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return map[`${y}-${m}-${d}`];
}

/** 合并：override 覆盖 defaults。 */
export function mergeHolidayMaps(
  defaults: HolidayMap,
  override: HolidayMap,
): HolidayMap {
  return { ...defaults, ...override };
}
