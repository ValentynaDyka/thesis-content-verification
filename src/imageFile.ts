import { readFileSync } from "node:fs";
import path from "node:path";
import { sha256Buffer } from "./hash.js";

const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

export type LoadedImage = {
  sha256: string;
  mediaType: string;
  dataUrl: string;
};

export function loadImage(dataDir: string, relativePath: string): LoadedImage {
  const root = path.resolve(dataDir);
  const full = path.resolve(root, relativePath);
  const relative = path.relative(root, full);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Шлях зображення виходить за межі каталогу даних.");
  }
  const mediaType = MEDIA_TYPES[path.extname(full).toLowerCase()];
  if (mediaType === undefined) {
    throw new Error(`Непідтримуваний тип файлу зображення: ${path.extname(full) || "без розширення"}.`);
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(full);
  } catch {
    throw new Error(`Файл зображення недоступний: ${relativePath}`);
  }
  const sha256 = sha256Buffer(bytes);
  return {
    sha256,
    mediaType,
    dataUrl: `data:${mediaType};base64,${bytes.toString("base64")}`,
  };
}
