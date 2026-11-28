/**
 * 模型价格编辑器 —— Settings → 对话 → 模型价格 卡片。
 *
 * 每行一个模型：匹配词 + input / output / cacheRead + peak 倍率。
 * 单位：人民币元 / 百万 token。
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelPriceBook, ModelPriceRow } from "@xueer/shared";
import { api } from "../../lib/api";
import { Button, Input } from "../ui";
import { SettingsCard } from "../../features/settings/primitives";

const EMPTY_ROW: ModelPriceRow = {
  match: "",
  input: 0,
  output: 0,
  cacheRead: 0,
  peakMultiplier: 2,
};

export function ModelPricesEditor() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ModelPriceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const book = await api.listModelPrices();
      setRows(book);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateRow = (idx: number, patch: Partial<ModelPriceRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRow = () => {
    setRows((prev) => [...prev, { ...EMPTY_ROW }]);
  };

  const removeRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    setMessage(null);
    const clean = rows
      .map((r) => ({
        ...r,
        match: r.match.trim(),
        input: Number(r.input) || 0,
        output: Number(r.output) || 0,
        cacheRead: Number(r.cacheRead) || 0,
        cacheWrite: undefined,
        peakMultiplier: r.peakMultiplier !== undefined ? Number(r.peakMultiplier) || 0 : undefined,
      }))
      .filter((r) => r.match !== "");
    if (clean.length === 0) {
      setMessage({ type: "err", text: "至少保留一行，匹配词不能为空" });
      return;
    }
    setSaving(true);
    try {
      const result = await api.saveModelPrices(clean);
      if (result.ok) {
        setMessage({ type: "ok", text: "已保存" });
        setRows(clean);
      } else {
        setMessage({ type: "err", text: result.error ?? "保存失败" });
      }
    } catch (e) {
      setMessage({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setMessage(null);
    try {
      await api.resetModelPrices();
      await load();
      setMessage({ type: "ok", text: "已重置为默认值" });
    } catch (e) {
      setMessage({ type: "err", text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <SettingsCard
      title={t("settings.modelPrices")}
      caption={t("settings.modelPricesCaption")}
    >
      <div className="model-prices-toolbar">
        <Button variant="secondary" size="sm" onClick={addRow} disabled={loading}>
          + {t("settings.modelPricesAdd")}
        </Button>
        <div className="model-prices-toolbar-right">
          <Button variant="ghost" size="sm" onClick={() => void handleReset()} disabled={loading || saving}>
            {t("settings.modelPricesReset")}
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleSave()} disabled={loading || saving}>
            {saving ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="model-prices-loading">{t("common.loading")}</div>
      ) : (
        <div className="model-prices-list">
          <div className="model-prices-header">
            <span>{t("settings.modelPricesMatch")}</span>
            <span>{t("settings.modelPricesInput")}</span>
            <span>{t("settings.modelPricesOutput")}</span>
            <span>{t("settings.modelPricesCacheRead")}</span>
            <span>{t("settings.modelPricesPeak")}</span>
            <span />
          </div>
          {rows.map((row, idx) => (
            <div className="model-prices-row" key={idx}>
              <Input
                value={row.match}
                onChange={(e) => updateRow(idx, { match: e.target.value })}
                placeholder="deepseek / v4-pro"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
              />
              <Input
                type="number"
                min={0}
                step={0.01}
                value={row.input}
                onChange={(e) => updateRow(idx, { input: parseFloat(e.target.value) || 0 })}
              />
              <Input
                type="number"
                min={0}
                step={0.01}
                value={row.output}
                onChange={(e) => updateRow(idx, { output: parseFloat(e.target.value) || 0 })}
              />
              <Input
                type="number"
                min={0}
                step={0.01}
                value={row.cacheRead}
                onChange={(e) => updateRow(idx, { cacheRead: parseFloat(e.target.value) || 0 })}
              />
              <Input
                type="number"
                min={0}
                step={0.1}
                value={row.peakMultiplier ?? 2}
                onChange={(e) => updateRow(idx, { peakMultiplier: parseFloat(e.target.value) || 0 })}
              />
              <Button variant="ghost" size="sm" onClick={() => removeRow(idx)} title={t("common.delete")}>
                ✕
              </Button>
            </div>
          ))}
        </div>
      )}

      {message && (
        <p className={`model-prices-message ${message.type === "ok" ? "is-ok" : "is-err"}`}>
          {message.text}
        </p>
      )}

      <p className="model-prices-hint">{t("settings.modelPricesHint")}</p>
    </SettingsCard>
  );
}
