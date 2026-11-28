/**
 * 自定义背景 —— 图片放在 `<dataDir>/backdrops/`，取修改时间最新的一张，
 * 铺在整个窗口的最底层；这里再给一个滑杆，决定主面板压多实。
 *
 * 目录本身就是真相，所以背景图本身不写设置项；只有"面板压多实"要记住，
 * 因为不同图片需要的浓度不一样。
 */
import { useEffect, useState } from "react";
import type { AppSettings } from "@xueer/shared";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { useAppStore } from "../../stores/app-store";
import { SettingsRow } from "../../features/settings/primitives";

type BackdropInfo = {
  file: string | null;
  count: number;
  dir: string;
  tooLarge?: boolean;
};

const DEFAULT_ALPHA = 72;

export function CustomBackdropRow({
  settings,
  saveSettings,
}: {
  settings: AppSettings;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const showToast = useAppStore((s) => s.showToast);
  const [info, setInfo] = useState<BackdropInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const savedAlpha = settings.customBackdropPanelAlpha ?? DEFAULT_ALPHA;
  const [draftAlpha, setDraftAlpha] = useState(savedAlpha);

  useEffect(() => {
    setDraftAlpha(savedAlpha);
  }, [savedAlpha]);

  const refresh = async () => {
    setLoading(true);
    try {
      const payload = await api.loadCustomBackdrop();
      setInfo({
        file: payload.file,
        count: payload.count,
        dir: payload.dir,
        tooLarge: payload.tooLarge,
      });
      /* 通知窗口底层也重读一次，界面上立刻能看到变化。 */
      window.dispatchEvent(new Event("pi-backdrop-refresh"));
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), {
        variant: "error",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openFolder = async () => {
    try {
      await api.openBackdropFolder();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), {
        variant: "error",
      });
    }
  };

  const summary = loading
    ? "读取中…"
    : info?.tooLarge
      ? `这张图太大了（${info.file}），请换一张小一点的`
      : info?.file
        ? `正在用：${info.file}${info.count > 1 ? `（目录里还有 ${info.count - 1} 张）` : ""}`
        : "目录里还没有图片";

  return (
    <>
      <SettingsRow
        title="自定义背景"
        description="把一张图片放进背景目录，切回窗口就生效；放多张时取最新的那张。"
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ opacity: 0.75, fontSize: 13 }}>{summary}</span>
          <Button onClick={() => void openFolder()}>打开背景目录</Button>
          <Button onClick={() => void refresh()}>重新读取</Button>
        </div>
      </SettingsRow>

      <SettingsRow
        title="背景遮罩"
        description="数值越小，背景图越清楚、字越难认；拖到你看着舒服为止。"
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={draftAlpha}
            aria-label="背景遮罩浓度"
            style={{ width: 180 }}
            onChange={(event) => {
              const value = Number(event.target.value);
              setDraftAlpha(value);
              document.documentElement.style.setProperty(
                "--ds-backdrop-panel-alpha",
                `${value}%`,
              );
            }}
            onPointerUp={(event) => {
              const value = Number((event.target as HTMLInputElement).value);
              void saveSettings({ customBackdropPanelAlpha: value });
            }}
          />
          <output style={{ minWidth: 46, fontSize: 13, opacity: 0.8 }}>
            {draftAlpha}%
          </output>
        </div>
      </SettingsRow>
    </>
  );
}
