/**
 * 节假日/调休 override — 从 host-core 读写 data_dir/holidays-override.json。
 *
 * 只存 owner 额外加的 override，默认值（国务院 2026 全年）在前端 shared 包里。
 */
use anyhow::{anyhow, Result};
use serde_json::Value;
use std::path::{Path, PathBuf};

fn file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("holidays-override.json")
}

fn validate_map(data: &Value) -> Result<()> {
    let obj = data
        .as_object()
        .ok_or_else(|| anyhow!("必须是对象"))?;
    for (k, v) in obj {
        if !regex_hits(k) {
            return Err(anyhow!("key 必须是 YYYY-MM-DD 格式，got {k}"));
        }
        let v = v
            .as_str()
            .ok_or_else(|| anyhow!("{k} 的值必须是 holiday 或 workday"))?;
        if v != "holiday" && v != "workday" {
            return Err(anyhow!("{k} 的值必须是 holiday 或 workday，got {v}"));
        }
    }
    Ok(())
}

fn regex_hits(s: &str) -> bool {
    // 手动匹配 YYYY-MM-DD，避免引入 regex crate 只为这一个正则
    let bytes = s.as_bytes();
    if bytes.len() != 10 {
        return false;
    }
    for i in [0, 1, 2, 3, 5, 6, 8, 9] {
        if !bytes[i].is_ascii_digit() {
            return false;
        }
    }
    bytes[4] == b'-' && bytes[7] == b'-'
}

pub(crate) fn read_map(data_dir: &Path) -> Result<Value> {
    let path = file_path(data_dir);
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| anyhow!("读取 holidays-override.json 失败: {e}"))?;
    let data: Value = serde_json::from_str(&raw)
        .map_err(|e| anyhow!("holidays-override.json 解析失败: {e}"))?;
    validate_map(&data)?;
    Ok(data)
}

pub(crate) fn write_map(data_dir: &Path, data: &Value) -> Result<()> {
    validate_map(data)?;
    let path = file_path(data_dir);
    let json = serde_json::to_string_pretty(data)?;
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
    name == "HolidayOverrideEdit"
}

pub(crate) fn execute(data_dir: &Path, args: &Value) -> Result<Value> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("action 必填（list | save | reset）"))?;
    match action {
        "list" => {
            let map = match read_map(data_dir) {
                Ok(v) => v,
                Err(_) => serde_json::json!({}),
            };
            Ok(serde_json::json!({ "ok": true, "override": map }))
        }
        "save" => {
            let map = args
                .get("override")
                .ok_or_else(|| anyhow!("override 必填（{{\"2026-02-17\": \"holiday\"}}）"))?;
            write_map(data_dir, map)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        "reset" => {
            clear_file(data_dir)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        other => Err(anyhow!("未知 action: {other}（支持 list / save / reset）")),
    }
}
