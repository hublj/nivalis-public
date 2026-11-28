/**
 * 自定义背景图 —— 用户把图片丢进 `<dataDir>/backdrops/` 就生效。
 *
 * 为什么走目录而不是"选文件存路径"：原图被移动或删除后，路径就成了空的，
 * 而且用户查不出原因。图片放在应用自己的数据目录里，卸载前一直在。
 *
 * CSP 只允许 data:/blob:/https:，不允许 file:，所以这里读成 base64 回传。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { shell } from "electron";
import { IPC } from "@xueer/shared";
import type { IpcRegistrar } from "./types";

const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

/** 超过这个体积不做内联，避免把几十 MB 的字符串塞进渲染进程。 */
const MAX_INLINE_BYTES = 16 * 1024 * 1024;

export type CustomBackdropPayload = {
  /** data URL；没有可用图片时是 null。 */
  url: string | null;
  /** 命中的文件名，用于界面显示。 */
  file: string | null;
  /** 目录里图片总数。 */
  count: number;
  /** 目录路径，界面上可以直接告诉用户。 */
  dir: string;
  /** 命中的图太大，没有内联。 */
  tooLarge?: boolean;
};

export function registerBackdropIpc({
  registrar,
  dataDir,
}: {
  registrar: IpcRegistrar;
  dataDir: string;
}): string {
  const backdropDir = join(dataDir, "backdrops");

  const ensureDir = (): string => {
    if (!existsSync(backdropDir)) mkdirSync(backdropDir, { recursive: true });
    return backdropDir;
  };

  const listImages = (): string[] => {
    const folder = ensureDir();
    try {
      return readdirSync(folder).filter((name) =>
        IMAGE_EXTENSIONS.has(extname(name).toLowerCase()),
      );
    } catch {
      return [];
    }
  };

  registrar.handle(
    IPC.invoke.backdropCurrent,
    async (): Promise<CustomBackdropPayload> => {
      const names = listImages();
      if (names.length === 0) {
        return { url: null, file: null, count: 0, dir: backdropDir };
      }

      let newest: { name: string; full: string; mtimeMs: number; size: number } | null = null;
      for (const name of names) {
        const full = join(backdropDir, name);
        try {
          const stat = statSync(full);
          if (!newest || stat.mtimeMs > newest.mtimeMs) {
            newest = { name, full, mtimeMs: stat.mtimeMs, size: stat.size };
          }
        } catch {
          /* 文件在扫描过程中被删掉，跳过即可。 */
        }
      }

      if (!newest) {
        return { url: null, file: null, count: names.length, dir: backdropDir };
      }

      if (newest.size > MAX_INLINE_BYTES) {
        return {
          url: null,
          file: newest.name,
          count: names.length,
          dir: backdropDir,
          tooLarge: true,
        };
      }

      const mime = MIME_BY_EXTENSION[extname(newest.name).toLowerCase()] ?? "image/jpeg";
      const base64 = readFileSync(newest.full).toString("base64");
      return {
        url: `data:${mime};base64,${base64}`,
        file: newest.name,
        count: names.length,
        dir: backdropDir,
      };
    },
  );

  registrar.handle(IPC.invoke.backdropOpenFolder, async (): Promise<boolean> => {
    const folder = ensureDir();
    const failure = await shell.openPath(folder);
    return failure === "";
  });

  return backdropDir;
}
