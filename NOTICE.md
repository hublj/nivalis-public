# NOTICE

This file satisfies the notice requirements of the GNU Lesser General Public License v3.0
for a modified version of a licensed work.

---

## 1. Upstream project

This repository is derived from:

| | |
|---|---|
| Project | **Xueer** |
| Source | https://github.com/vastsa/PI-Desktop |
| License | GNU Lesser General Public License v3.0 (`LICENSE`, unchanged) |
| Copyright | held by the Xueer authors |

Xueer itself builds on `pi-mono` (https://github.com/badlogic/pi-mono).

## 2. This fork

| | |
|---|---|
| Name | **Nivalis** |
| Maintainer | hublj — https://github.com/hublj/nivalis |
| Modified since | 2026-11-22 |
| Relationship | **Unofficial fork.** Not endorsed by, affiliated with, or supported by the upstream authors. |

## 3. Statement of changes

The upstream work **has been modified**. Modifications are confined to the application shell,
identity and feature set. The engine, package layout and build pipeline follow upstream.

Detailed per-file list: [`OUR-CHANGES.md`](OUR-CHANGES.md).

Summary:

1. **Rebranding** — product name, publisher and distribution target now refer to this fork rather than upstream.
2. **Auto-update disabled** — update checks, background polling and the releases page are short-circuited in
   code, so an upstream release cannot silently overwrite this fork's modifications.
3. **Identity** — the agent's system prompt is read at runtime from a user-owned `SYSTEM.md` instead of a
   hard-coded default, and a closing anchor is appended so identity survives prompt assembly.
4. **New features**
   - right-click cut / copy / paste / select-all in the conversation input box;
   - one-click light / dark toggle in the top bar;
   - custom background image, read from a user directory, with an adjustable overlay slider.
5. **Release notes** — Chinese changelog entries added for every version of this fork.
6. **Assets removed from the README** — upstream badges (releases, downloads, stars, CI, Reddit, QQ group,
   Trendshift) and the upstream documentation site link were removed because they point at the upstream
   project. The upstream repository is still credited at the top of `README.md` and `README.zh-CN.md`.

**No upstream source file was deleted. No license text or copyright notice was altered.**

## 4. License of this fork

Distributed under the **GNU LGPL v3.0**, identical to upstream.

If you redistribute this fork or a modified version of it, you must:

- keep `LICENSE` and this `NOTICE.md`;
- state clearly that you changed the software, and when;
- make the complete corresponding source available — this repository is that source.

---

## 中文摘要

- **上游**：Xueer（https://github.com/vastsa/PI-Desktop），协议 **LGPL-3.0**。
- **本项目**：Nivalis，非官方分支，维护者 hublj，自 2026-11-22 起修改。
- **改了什么**：换名字、关掉自动更新、魂改成运行时读 `SYSTEM.md`、加了右键菜单 / 日夜切换 / 自定义背景、
  补了中文更新说明。逐文件清单见 `OUR-CHANGES.md`。
- **没做什么**：没删任何上游源码文件，没改 `LICENSE` 一个字，没抹掉原作者。
- **义务**：谁再分发这个项目，必须保留 `LICENSE` 和本文件、说明自己改过、并公开完整源码。
