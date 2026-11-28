/**
 * 雪儿：给窗口装上原生编辑右键菜单（剪切 / 复制 / 粘贴 / 全选）。
 *
 * 为什么需要：Electron 本身不提供右键菜单，渲染层只给少数区域（文件树、
 * 消息行）做了自研菜单，对话输入框（contentEditable）没有任何监听，所以
 * 右键什么都不发生，只能用 Ctrl+C / Ctrl+V。
 *
 * 为什么放在主进程：`role: "cut" | "copy" | "paste" | "selectAll"` 走的是
 * Electron 原生编辑命令，等价于按快捷键本身 —— 输入框现有的粘贴处理
 * （图片、文件、目录）会原样触发，不经过任何自定义插入逻辑，零行为偏移。
 *
 * 为什么不会盖掉自研菜单：渲染层 `onContextMenu` 里调用 preventDefault 的
 * 区域，Chromium 不会派发 `context-menu` 事件到主进程，自研菜单照旧生效。
 */
import { BrowserWindow, Menu, type MenuItemConstructorOptions } from "electron";

type Labels = {
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
};

const ZH: Labels = { cut: "剪切", copy: "复制", paste: "粘贴", selectAll: "全选" };
const EN: Labels = { cut: "Cut", copy: "Copy", paste: "Paste", selectAll: "Select All" };

function labelsFor(locale: string | undefined): Labels {
  return (locale ?? "").toLowerCase().startsWith("zh") ? ZH : EN;
}

/**
 * 挂一次，窗口生命周期内一直有效。
 * 没有可做的动作时不弹菜单，保持"右键没反应"的原生观感。
 */
export function installEditContextMenu(window: BrowserWindow, locale?: string): void {
  const labels = labelsFor(locale);

  window.webContents.on("context-menu", (_event, params) => {
    const flags = params.editFlags;
    const editable = params.isEditable;
    const hasSelection = params.selectionText.trim().length > 0;

    // 输入框外、又没选中文字 → 不打扰。
    if (!editable && !hasSelection) return;

    const template: MenuItemConstructorOptions[] = [];

    if (editable) {
      template.push({ label: labels.cut, role: "cut", enabled: flags.canCut });
    }
    template.push({
      label: labels.copy,
      role: "copy",
      enabled: flags.canCopy || hasSelection,
    });
    if (editable) {
      template.push({ label: labels.paste, role: "paste", enabled: flags.canPaste });
      template.push({ type: "separator" });
      template.push({
        label: labels.selectAll,
        role: "selectAll",
        enabled: flags.canSelectAll,
      });
    }

    Menu.buildFromTemplate(template).popup({ window });
  });
}
