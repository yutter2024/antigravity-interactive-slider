/**
 * Safe server-side image resolver for antigravity-interactive-slider.
 * Converts allowlisted local image files (file:///... or absolute paths under
 * ~/.gemini/antigravity/brain/ or <dataDir>/assets/) into compact data: URIs
 * so boards stay 100% offline, CSP-safe, and free of LLM base64 transcription.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED_EXT_MIME = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
]);

const MAX_IMAGE_BYTES = 512 * 1024; // 512 KB per embedded image

function detectMagicMime(buf) {
  if (buf.length < 12) return "";
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return "image/png";
  // GIF: GIF87a / GIF89a
  if (buf.subarray(0, 6).toString("ascii").startsWith("GIF8")) return "image/gif";
  // WEBP: RIFF....WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "";
}

function isUnderDir(targetReal, rootReal) {
  const normTarget = process.platform === "win32" ? targetReal.toLowerCase() : targetReal;
  const normRoot = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  const rel = path.relative(normRoot, normTarget);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function buildAllowedRoots(dataDir) {
  const roots = [];
  const candidates = [
    path.join(os.homedir(), ".gemini", "antigravity", "brain"),
    path.join(dataDir, "assets"),
  ];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) roots.push(fs.realpathSync(dir));
    } catch {
      // Ignore unreadable optional dir
    }
  }
  return roots;
}

function toLocalPath(raw) {
  if (/^file:\/\//i.test(raw)) {
    return fileURLToPath(raw);
  }
  if (path.isAbsolute(raw)) {
    return raw;
  }
  return "";
}

export function resolveLocalImage(raw, dataDir, label = "image") {
  if (typeof raw !== "string") return raw;
  const s = raw.trim();
  if (!s) return "";
  // Already safe web URL or data URI
  if (/^https:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)) {
    return s;
  }
  const localPath = toLocalPath(s);
  if (!localPath) {
    throw new Error(`${label}: 不支持的图片地址 "${s.slice(0, 60)}"（仅支持 https://、data:image/jpeg|png|webp|gif;base64、或白名单本地文件）`);
  }
  const ext = path.extname(localPath).toLowerCase();
  if (!ALLOWED_EXT_MIME.has(ext)) {
    throw new Error(`${label}: 不支持的图片格式 "${ext || "(无后缀)"}"（仅支持 .jpg/.jpeg/.png/.webp/.gif，禁用 .svg）`);
  }
  if (!fs.existsSync(localPath)) {
    throw new Error(`${label}: 找不到图片文件 "${localPath}"`);
  }
  const realFile = fs.realpathSync(localPath);
  const roots = buildAllowedRoots(dataDir);
  if (!roots.some((r) => isUnderDir(realFile, r))) {
    throw new Error(`${label}: 安全限制：仅允许读取 ~/.gemini/antigravity/brain/ 或 plugin_data/antigravity-interactive-slider/assets/ 下的图片`);
  }
  const stat = fs.statSync(realFile);
  if (!stat.isFile()) {
    throw new Error(`${label}: 目标不是普通文件`);
  }
  if (stat.size > MAX_IMAGE_BYTES) {
    const kb = (stat.size / 1024).toFixed(0);
    throw new Error(`${label}: 图片过大 (${kb} KB > 512 KB)，请先压缩为宽 ≤ 640px 的 WebP 或 JPEG 后再传入`);
  }
  const buf = fs.readFileSync(realFile);
  const mime = detectMagicMime(buf);
  if (!mime) {
    throw new Error(`${label}: 文件内容不是有效的 JPEG/PNG/WebP/GIF 图片（魔数校验未通过）`);
  }
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function walkAndResolve(block, dataDir, p) {
  if (!block || typeof block !== "object") return block;
  const next = { ...block };
  if (typeof next.image === "string" && next.image.trim()) {
    next.image = resolveLocalImage(next.image, dataDir, `${p}.image`);
  }
  if (Array.isArray(next.items)) {
    next.items = next.items.map((it, i) =>
      it && typeof it === "object" && typeof it.image === "string" && it.image.trim()
        ? { ...it, image: resolveLocalImage(it.image, dataDir, `${p}.items[${i}].image`) }
        : it
    );
  }
  if (Array.isArray(next.groups)) {
    next.groups = next.groups.map((g, gi) =>
      g && typeof g === "object" && Array.isArray(g.items)
        ? {
            ...g,
            items: g.items.map((it, ii) =>
              it && typeof it === "object" && typeof it.image === "string" && it.image.trim()
                ? { ...it, image: resolveLocalImage(it.image, dataDir, `${p}.groups[${gi}].items[${ii}].image`) }
                : it
            ),
          }
        : g
    );
  }
  if (Array.isArray(next.blocks)) {
    next.blocks = next.blocks.map((b, bi) => walkAndResolve(b, dataDir, `${p}.blocks[${bi}]`));
  }
  if (Array.isArray(next.tabs)) {
    next.tabs = next.tabs.map((tab, ti) =>
      tab && typeof tab === "object" && Array.isArray(tab.blocks)
        ? { ...tab, blocks: tab.blocks.map((b, bi) => walkAndResolve(b, dataDir, `${p}.tabs[${ti}].blocks[${bi}]`)) }
        : tab
    );
  }
  return next;
}

export function resolveBoardImages(blocks, dataDir) {
  if (!Array.isArray(blocks)) return blocks;
  return blocks.map((b, i) => walkAndResolve(b, dataDir, `blocks[${i}]`));
}
