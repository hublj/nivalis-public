/**
 * 模型价格表 — 从 host-core 读写 data_dir/model-prices.json。
 *
 * agent-runtime 通过 tools.execute 调用这些工具，跟 MemorySave 同一模式。
 * 文件格式和 Electron 主进程 price-book-ipc.ts 一致。
 */
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct ModelPriceRow {
    pub match_: String,
    pub input: f64,
    pub output: f64,
    #[serde(default)]
    pub cache_read: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peak_multiplier: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct PriceBookFile {
    pub rows: Vec<ModelPriceRow>,
}

fn file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("model-prices.json")
}

pub(crate) fn validate_book(rows: &[Value]) -> Result<Vec<ModelPriceRow>> {
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let obj = row
            .as_object()
            .ok_or_else(|| anyhow!("每一行必须是对象"))?;
        let match_ = obj
            .get("match")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("match 字段必填，且不能为空"))?
            .to_string();
        if match_.trim().is_empty() {
            return Err(anyhow!("match 不能为空"));
        }
        let get_num = |key: &str| -> Result<f64> {
            let v = obj
                .get(key)
                .and_then(Value::as_f64)
                .ok_or_else(|| anyhow!("{key} 必须是数字"))?;
            if v.is_nan() || v.is_sign_negative() {
                return Err(anyhow!("{key} 必须是有限非负数"));
            }
            Ok(v)
        };
        let input = get_num("input")?;
        let output = get_num("output")?;
        let cache_read = match obj.get("cacheRead").and_then(Value::as_f64) {
            Some(v) if !v.is_nan() && !v.is_sign_negative() => v,
            _ => 0.0,
        };
        let peak_multiplier = match obj.get("peakMultiplier").and_then(Value::as_f64) {
            Some(v) if !v.is_nan() && !v.is_sign_negative() => Some(v),
            _ => None,
        };
        out.push(ModelPriceRow {
            match_,
            input,
            output,
            cache_read,
            peak_multiplier,
        });
    }
    Ok(out)
}

pub(crate) fn read_book(data_dir: &Path) -> Result<Vec<ModelPriceRow>> {
    let path = file_path(data_dir);
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| anyhow!("读取 model-prices.json 失败: {e}"))?;
    let rows: Vec<Value> = serde_json::from_str(&raw)
        .map_err(|e| anyhow!("model-prices.json 解析失败: {e}"))?;
    validate_book(&rows)
}

pub(crate) fn write_book(data_dir: &Path, rows: &[ModelPriceRow]) -> Result<()> {
    let path = file_path(data_dir);
    // 序列化成前端期望的 camelCase 格式
    let values: Vec<Value> = rows
        .iter()
        .map(|r| {
            serde_json::json!({
                "match": r.match_,
                "input": r.input,
                "output": r.output,
                "cacheRead": r.cache_read,
                "peakMultiplier": r.peak_multiplier.unwrap_or(2.0),
            })
        })
        .collect();
    let json = serde_json::to_string_pretty(&values)?;
    std::fs::write(&path, json)?;
    Ok(())
}

pub(crate) fn clear_file(data_dir: &Path) -> Result<()> {
    let path = file_path(data_dir);
    if path.exists() {
        std::fs::remove_file(&path)?;
    }
    Ok(())
}

pub(crate) fn is_tool(name: &str) -> bool {
    name == "ModelPriceBookEdit"
}

pub(crate) fn execute(
    data_dir: &Path,
    args: &Value,
) -> Result<Value> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("action 必填（list | save | reset）"))?;
    match action {
        "list" => {
            let rows = read_book(data_dir)?;
            Ok(serde_json::json!({ "ok": true, "rows": rows }))
        }
        "save" => {
            let rows_val = args
                .get("book")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow!("book 必须是数组"))?;
            let rows = validate_book(rows_val)?;
            write_book(data_dir, &rows)?;
            Ok(serde_json::json!({ "ok": true, "saved": rows.len() }))
        }
        "reset" => {
            clear_file(data_dir)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        other => Err(anyhow!("未知 action: {other}（支持 list / save / reset）")),
    }
}
