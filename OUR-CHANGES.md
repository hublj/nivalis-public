# 我们改了什么（相对原版代码）

**基线**：`v0.0.0-baseline`（原版代码，未改动）
**当前版本**：`1.2.2`（与 `package.json` / `Cargo.toml` / `APP_VERSION` 一致）
**本文覆盖范围**：`v0.1.0`–`v0.1.6`（0.x 时期的壳层改动，22 个文件 / 662 行）
**1.0 之后的功能**：见 `packages/shared/src/changelog-zh-CN.ts`

这 662 行就是整个项目最值钱的部分——原版是别人的地基，这 662 行是我们自己的东西。

---

## 一、新功能（原版完全没有）

### 1. 对话框输入框右键菜单（剪切 / 复制 / 粘贴 / 全选）

- `apps/desktop/electron/main/edit-context-menu.ts`（新文件，68 行）
- `apps/desktop/electron/main/bootstrap/window.ts`（+2 行）

原版输入框只能 `Ctrl+C` / `Ctrl+V`，没有右键菜单。这里在主进程监听 `context-menu`，
用 Electron 原生 `role` 挂上剪切/复制/粘贴/全选，与快捷键走同一条路径，
不会破坏图片和文件的粘贴行为。

### 2. 顶栏一键日夜切换

- `apps/desktop/src/components/ConversationTopbar.tsx`（+43 行）

原版的深浅色只能在「设置 → 外观」里翻下拉。这里在顶栏右上角加一个太阳/月亮按钮，
点一下立即切换，读的是实际生效的主题（`data-theme`），所以「跟随系统」时按钮指向也是对的。

### 3. 自定义背景图（目录丢图即生效）

- `apps/desktop/electron/main/ipc/backdrop-ipc.ts`（新文件，129 行）
- `apps/desktop/src/components/settings/CustomBackdropRow.tsx`（新文件，131 行）
- `apps/desktop/src/features/app/AppShell.tsx`（+52 行）
- `apps/desktop/src/lib/api.ts`（+9 行）
- `apps/desktop/src/styles/base.css`（+14 行）
- `packages/shared/src/protocol.ts`（+6 行）
- `packages/shared/src/types/settings.ts`（+5 行）
- `apps/desktop/src/features/settings/pages/AppearanceSettings.tsx`（+2 行）

原版有「风景主题」框架，但图片只能由插件提供，用户不能自己传。

我们的做法：图片放进 `<数据目录>/backdrops/`，程序取修改时间最新的一张，
窗口重新获得焦点时重读，**换图不用重启**。窗口缩放时按比例铺满不变形。

两个关键决定：

- **图片必须存在应用自己的数据目录**，不能只记路径——原图被移动或删了背景就失效，还查不出原因
- **CSP 不允许 `file:`**，所以主进程把图读成 data URL 回传，不是直接引用文件路径

配套的「背景遮罩」滑杆：有背景图时主面板转半透明，浓度 30%–100% 可调，
拖的时候实时跟手。没有背景图时观感与原来完全一致。

**2026-11-28 修正（雪儿·交接单）**：浅色覆盖的选择器原写在 `.app-shell` 上，
但 `data-theme` 只挂在 `:root`，导致浅色块永不匹配、遮罩越高越看不见；
已改为 `:root[data-theme="light"] .app-shell.has-custom-backdrop`，
并补齐漏网实色 token（elevated / raised / dock-raised / 浅色字段底）、拆侧栏叠层。
等效插件版：`D:\雪儿办公\nivalis-backdrop-glass`；交接单：`D:\雪儿办公\Nivalis透明修复-源码改动交接单.md`。

---

## 二、魂与身份（这是项目的根）

- `packages/agent-runtime/src/soul-loader.ts`（新文件，34 行）
- `packages/agent-runtime/src/runtime.ts`（+17 行）
- `packages/agent-runtime/scripts/verify-soul.mjs`（新文件，77 行）
- `packages/agent-runtime/package.json`（+1 行）

作用：每次建会话现读 `~/.pi/agent/SYSTEM.md`（魂本体），不编译进程序——
**改魂不用重新打包**。文件不存在时兜底为中文底线，绝不回落到英文 coding agent 提示词。

`runtime.ts` 里加了收尾锚 `anchor`，排在系统提示词最后，钉死思考层的第一人称指代。

`verify-soul.mjs` 是自检脚本，编完跑一次就知道魂有没有被冲掉。

---

## 三、封闭更新通道（不封就会被换回去）

- `apps/desktop/electron/main/updater.ts`（+17 行）

原版会检查 GitHub 上的新版本并自动更新——一升级，品牌和魂全被换回别人的。

这里把三个入口全部短路：

- `check()` —— 检查更新
- `startAutoCheck()` —— 自动检查
- `openReleases()` —— 打开发布页（原本会跳到别人的 GitHub）

---

## 四、品牌

- `apps/desktop/package.json`（36 行改动）
- `apps/desktop/src/features/settings/pages/AboutSettings.tsx`（2 行）
- `apps/desktop/src/components/settings/ProviderHeadersEditor.tsx`（4 行）

产品名、可执行文件名、安装包名、appId、发布源全部改成自己的。

---

## 五、其他

- `.gitignore`（+4 行）—— 忽略回滚副本与临时目录
- `packages/shared/src/changelog-zh-CN.ts`（+32 行）—— 我们自己的更新说明

---

## 六、以后升级原版时，会冲突的就是这些

只有这几处会撞，全是命脉，一处都不能丢：

| 文件 | 丢了会怎样 |
|---|---|
| `runtime.ts` 的 `loadSoul` / `anchor` / `.trim() || loadSoul` | 思考层漂回英文、冒「用户」，空壳提示词顶掉宪法 |
| `soul-loader.ts` | 魂读不到，兜底变英文 coding agent |
| `edit-context-menu.ts` + `window.ts` 那 2 行 | 输入框右键菜单消失，只能 Ctrl+V |
| `updater.ts` 三处短路 | 一升级，品牌和魂全被换回别人的 |
| `package.json` 品牌字段 | 安装包、窗口标题变回别人的名字 |

**升级流程**：拉上游 → 合并 → 立刻跑 `pnpm --filter @xueer/agent-runtime verify:soul` → 出现 ❌ 就是被冲掉了 → 直接回滚，别排查。
