/**
 * Default model pricing, shipped with the app.
 *
 * 单位：人民币元 / 百万 token。主人在设置里改的价格也是这个单位，
 * 钱包条直接拿来当人民币用，不再换算。
 *
 * 价格来源：DeepSeek API 官方文档 2026-11-18 最新价
 * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 *
 * cacheWrite 官方价表没有这个字段，删掉。
 * peakMultiplier 默认 2（高峰 = 空闲 × 2），主人可以覆盖。
 */
import type { ModelPriceBook } from "../types/model-prices.js";

export const DEFAULT_MODEL_PRICES: ModelPriceBook = [
  {
    match: "v4-pro",
    label: "DeepSeek V4 Pro",
    input: 4.50,
    output: 13.50,
    cacheRead: 0.15,
    peakMultiplier: 2.0,
  },
  {
    match: "deepseek",
    label: "DeepSeek Flash",
    input: 1.00,
    output: 4.00,
    cacheRead: 0.02,
    peakMultiplier: 2.0,
  },
];
