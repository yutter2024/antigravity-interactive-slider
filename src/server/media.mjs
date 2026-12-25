/**
 * Safe server-side image resolver & optimizer for antigravity-interactive-slider (v0.5.0).
 * - Converts allowlisted local image files (file:///... or absolute paths under
 *   ~/.gemini/antigravity/brain/ or <dataDir>/assets/) into compact offline data: URIs.
 * - Batch-compresses & resizes uncached images in a SINGLE Python Pillow process (zero shell)
 *   to compact WebP, with SHA-256 memory + disk cache so repeated renders take < 1 ms.
 * - Gracefully falls back to raw bytes (<= 512 KB) when Pillow is unavailable.
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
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

const MAX_IMAGE_BYTES = 512 * 1024; // Fallback raw cap when no compressor is available
const MAX_SOURCE_BYTES = 8 * 1024 * 1024; // Source file cap before auto-compression
const SKIP_COMPRESS_BYTES = 28 * 1024; // Already tiny images don't need re-encoding
const MAX_MEM_CACHE = 64;
const MAX_CACHE_FILES = 200;
const MAX_CACHE_BYTES = 20 * 1024 * 1024;

const SLOT_PROFILES = {
  avatar: { maxWidth: 256, maxBytes: 32 * 1024, quality: 74 },
  thumb: { maxWidth: 420, maxBytes: 64 * 1024, quality: 74 },
  hero: { maxWidth: 640, maxBytes: 120 * 1024, quality: 76 },
};

const memCache = new Map();
let pillowCmdPromise = null;

function setMemCache(key, value) {
  if (memCache.has(key)) memCache.delete(key);
  memCache.set(key, value);
  if (memCache.size > MAX_MEM_CACHE) {
    const oldest = memCache.keys().next().value;
    memCache.delete(oldest);
  }
}

function detectMagicMime(buf) {
  if (buf.length < 12) return "";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return "image/png";
  if (buf.subarray(0, 6).toString("ascii").startsWith("GIF8")) return "image/gif";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "";
}

function isAnimatedGif(buf) {
  if (buf.length < 16 || !buf.subarray(0, 6).toString("ascii").startsWith("GIF8")) return false;
  let frames = 0;
  for (let i = 0; i < buf.length - 1; i++) {
    if (buf[i] === 0x21 && buf[i + 1] === 0xf9) {
      frames++;
      if (frames > 1) return true;
    }
  }
  return false;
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
  if (/^file:\/\//i.test(raw)) return fileURLToPath(raw);
  if (path.isAbsolute(raw)) return raw;
  return "";
}

function validateLocalSource(raw, dataDir, label, maxBytes) {
  const localPath = toLocalPath(raw);
  if (!localPath) {
    throw new Error(`${label}: 不支持的图片地址 "${raw.slice(0, 60)}"（仅支持 https://、data:image/jpeg|png|webp|gif;base64、或白名单本地文件）`);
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
  if (stat.size > maxBytes) {
    const kb = (stat.size / 1024).toFixed(0);
    throw new Error(`${label}: 图片过大 (${kb} KB > ${Math.round(maxBytes / 1024)} KB)，请先压缩为宽 ≤ 640px 的 WebP 或 JPEG 后再传入`);
  }
  const buf = fs.readFileSync(realFile);
  const mime = detectMagicMime(buf);
  if (!mime) {
    throw new Error(`${label}: 文件内容不是有效的 JPEG/PNG/WebP/GIF 图片（魔数校验未通过）`);
  }
  return { buf, mime };
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout: 12000, maxBuffer: 32 * 1024 * 1024, ...opts }, (err, stdout) => {
      if (err) resolve({ ok: false, stdout: "" });
      else resolve({ ok: true, stdout: String(stdout || "") });
    });
    if (opts.input && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(opts.input);
    }
  });
}

async function detectPillowCmd() {
  if (pillowCmdPromise) return pillowCmdPromise;
  pillowCmdPromise = (async () => {
    const candidates = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
    for (const cmd of candidates) {
      const res = await execFileAsync(cmd, ["-c", "import PIL.Image; print('OK')"], { timeout: 4000 });
      if (res.ok && res.stdout.includes("OK")) return cmd;
    }
    return "";
  })();
  return pillowCmdPromise;
}

const PILLOW_BATCH_PY = [
  "import base64, io, json, sys",
  "from PIL import Image, ImageOps",
  "jobs = json.loads(sys.stdin.read())",
  "out = {}",
  "for job in jobs:",
  "    try:",
  "        raw = base64.b64decode(job['b64'])",
  "        with Image.open(io.BytesIO(raw)) as im:",
  "            im = ImageOps.exif_transpose(im)",
  "            has_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)",
  "            im = im.convert('RGBA' if has_alpha else 'RGB')",
  "            max_w = int(job['maxWidth'])",
  "            max_b = int(job['maxBytes'])",
  "            best = None",
  "            scales = [1.0, 0.82, 0.65]",
  "            quals = [int(job['quality']), 60, 46]",
  "            for sc in scales:",
  "                w = im.width",
  "                target_w = max(96, int(max_w * sc))",
  "                cur = im.resize((target_w, max(1, int(im.height * target_w / w))), Image.Resampling.LANCZOS) if w > target_w else im",
  "                for q in quals:",
  "                    buf = io.BytesIO()",
  "                    cur.save(buf, format='WEBP', quality=q, method=4)",
  "                    data = buf.getvalue()",
  "                    if best is None or len(data) < len(best):",
  "                        best = data",
  "                    if len(data) <= max_b:",
  "                        break",
  "                if best is not None and len(best) <= max_b:",
  "                    break",
  "            out[job['key']] = base64.b64encode(best).decode('ascii') if best is not None else ''",
  "    except Exception:",
  "        out[job['key']] = ''",
  "sys.stdout.write(json.dumps(out))",
].join("\n");

function cacheFilePath(dataDir, key) {
  return path.join(dataDir, "media-cache", `${key}.webp`);
}

export function pruneDiskCache(dataDir, opts = {}) {
  const maxFiles = opts.maxFiles ?? MAX_CACHE_FILES;
  const maxBytes = opts.maxBytes ?? MAX_CACHE_BYTES;
  const dir = path.join(dataDir, "media-cache");
  if (!fs.existsSync(dir)) return { removed: 0, remaining: 0, totalBytes: 0 };
  const files = [];
  let totalBytes = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".webp")) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      totalBytes += st.size;
      files.push({ full, size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      // Ignore vanished entries
    }
  }
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let removed = 0;
  let remaining = files.length;
  for (const f of files) {
    if (remaining <= maxFiles && totalBytes <= maxBytes) break;
    try {
      fs.unlinkSync(f.full);
      totalBytes -= f.size;
      remaining--;
      removed++;
    } catch {
      // Ignore unlink failure
    }
  }
  return { removed, remaining, totalBytes };
}

function readDiskCache(dataDir, key) {
  try {
    const file = cacheFilePath(dataDir, key);
    if (!fs.existsSync(file)) return "";
    const buf = fs.readFileSync(file);
    if (!buf.length) return "";
    const now = new Date();
    try { fs.utimesSync(file, now, now); } catch { /* ignore */ }
    return `data:image/webp;base64,${buf.toString("base64")}`;
  } catch {
    return "";
  }
}

function writeDiskCache(dataDir, key, buf) {
  try {
    const dir = path.join(dataDir, "media-cache");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key}.webp`), buf);
    pruneDiskCache(dataDir);
  } catch {
    // Non-fatal cache write failure
  }
}

function profileForSlot(slotKind) {
  return SLOT_PROFILES[slotKind] || SLOT_PROFILES.hero;
}

/**
 * Synchronous single-image resolver (kept for compatibility; no external compression).
 */
export function resolveLocalImage(raw, dataDir, label = "image") {
  if (typeof raw !== "string") return raw;
  const s = raw.trim();
  if (!s) return "";
  if (/^https:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)) {
    return s;
  }
  const { buf, mime } = validateLocalSource(s, dataDir, label, MAX_IMAGE_BYTES);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function collectJobs(blocks, jobs, p = "") {
  if (!Array.isArray(blocks)) return;
  blocks.forEach((block, i) => {
    if (!block || typeof block !== "object") return;
    const base = p ? `${p}[${i}]` : `blocks[${i}]`;
    const calloutSlot = block.type === "callout" && block.imageShape === "circle" ? "avatar" : "hero";
    if (typeof block.image === "string" && block.image.trim()) {
      jobs.push({ holder: block, field: "image", label: `${base}.image`, slot: calloutSlot });
    }
    if (Array.isArray(block.items)) {
      block.items.forEach((it, idx) => {
        if (it && typeof it === "object" && typeof it.image === "string" && it.image.trim()) {
          const slot = block.type === "list" && it.imageShape === "circle" ? "avatar" : "thumb";
          jobs.push({ holder: it, field: "image", label: `${base}.items[${idx}].image`, slot });
        }
      });
    }
    if (Array.isArray(block.groups)) {
      block.groups.forEach((g, gi) => {
        if (g && typeof g === "object" && Array.isArray(g.items)) {
          g.items.forEach((it, ii) => {
            if (it && typeof it === "object" && typeof it.image === "string" && it.image.trim()) {
              jobs.push({ holder: it, field: "image", label: `${base}.groups[${gi}].items[${ii}].image`, slot: "thumb" });
            }
          });
        }
      });
    }
    if (Array.isArray(block.blocks)) {
      collectJobs(block.blocks, jobs, `${base}.blocks`);
    }
    if (Array.isArray(block.tabs)) {
      block.tabs.forEach((tab, ti) => {
        if (tab && typeof tab === "object" && Array.isArray(tab.blocks)) {
          collectJobs(tab.blocks, jobs, `${base}.tabs[${ti}].blocks`);
        }
      });
    }
  });
}

function cloneBlocks(blocks) {
  return JSON.parse(JSON.stringify(blocks));
}

/**
 * Async batch resolver: validates, checks SHA-256 cache, and compresses all uncached
 * local images in ONE Pillow invocation (zero shell, graceful fallback if Pillow missing).
 */
export async function resolveBoardImagesAsync(blocks, dataDir, options = {}) {
  if (!Array.isArray(blocks)) return { blocks, stats: { count: 0, compressed: 0, cached: 0, rawBytes: 0, outBytes: 0 } };
  const cloned = cloneBlocks(blocks);
  const jobs = [];
  collectJobs(cloned, jobs);
  const stats = { count: 0, compressed: 0, cached: 0, rawBytes: 0, outBytes: 0 };
  if (!jobs.length) return { blocks: cloned, stats };

  const pillowCmd = options.disableCompress ? "" : await detectPillowCmd();
  const maxInputBytes = pillowCmd ? MAX_SOURCE_BYTES : MAX_IMAGE_BYTES;
  const toCompress = new Map();
  const pendingAssign = [];

  for (const job of jobs) {
    const rawStr = job.holder[job.field].trim();
    if (/^https:\/\//i.test(rawStr) || /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(rawStr)) {
      job.holder[job.field] = rawStr;
      continue;
    }
    stats.count++;
    const { buf, mime } = validateLocalSource(rawStr, dataDir, job.label, maxInputBytes);
    stats.rawBytes += buf.length;
    const profile = profileForSlot(job.slot);

    // Keep animated GIFs and already tiny WebP/images untouched
    const skip =
      !pillowCmd ||
      isAnimatedGif(buf) ||
      (buf.length <= SKIP_COMPRESS_BYTES && mime === "image/webp") ||
      buf.length <= 16 * 1024;
    if (skip) {
      if (buf.length > MAX_IMAGE_BYTES) {
        throw new Error(`${job.label}: 图片过大 (${Math.round(buf.length / 1024)} KB > 512 KB)，当前环境未检测到 Pillow 自动压缩`);
      }
      job.holder[job.field] = `data:${mime};base64,${buf.toString("base64")}`;
      stats.outBytes += buf.length;
      continue;
    }

    const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24);
    const cacheKey = `${hash}-${profile.maxWidth}-${profile.maxBytes}`;
    const memHit = memCache.get(cacheKey);
    if (memHit) {
      setMemCache(cacheKey, memHit);
      job.holder[job.field] = memHit;
      stats.cached++;
      stats.outBytes += Math.floor((memHit.length * 3) / 4);
      continue;
    }
    const diskHit = readDiskCache(dataDir, cacheKey);
    if (diskHit) {
      setMemCache(cacheKey, diskHit);
      job.holder[job.field] = diskHit;
      stats.cached++;
      stats.outBytes += Math.floor((diskHit.length * 3) / 4);
      continue;
    }

    if (!toCompress.has(cacheKey)) {
      toCompress.set(cacheKey, {
        key: cacheKey,
        b64: buf.toString("base64"),
        maxWidth: profile.maxWidth,
        maxBytes: profile.maxBytes,
        quality: profile.quality,
        rawBuf: buf,
        rawMime: mime,
      });
    }
    pendingAssign.push({ job, cacheKey });
  }

  if (toCompress.size > 0) {
    const payload = JSON.stringify(
      [...toCompress.values()].map(({ key, b64, maxWidth, maxBytes, quality }) => ({ key, b64, maxWidth, maxBytes, quality }))
    );
    const res = await execFileAsync(pillowCmd, ["-c", PILLOW_BATCH_PY], { input: payload });
    let encodedMap = {};
    if (res.ok && res.stdout) {
      try {
        encodedMap = JSON.parse(res.stdout);
      } catch {
        encodedMap = {};
      }
    }
    const resolvedMap = new Map();
    for (const [key, item] of toCompress.entries()) {
      const webpB64 = typeof encodedMap[key] === "string" ? encodedMap[key] : "";
      const webpBuf = webpB64 ? Buffer.from(webpB64, "base64") : null;
      if (webpBuf && webpBuf.length > 0 && webpBuf.length < item.rawBuf.length && detectMagicMime(webpBuf) === "image/webp") {
        const uri = `data:image/webp;base64,${webpBuf.toString("base64")}`;
        setMemCache(key, uri);
        writeDiskCache(dataDir, key, webpBuf);
        resolvedMap.set(key, { uri, bytes: webpBuf.length, compressed: true });
      } else {
        if (item.rawBuf.length > MAX_IMAGE_BYTES) {
          throw new Error(`图片压缩后仍超过 512 KB (${Math.round(item.rawBuf.length / 1024)} KB)`);
        }
        const uri = `data:${item.rawMime};base64,${item.rawBuf.toString("base64")}`;
        resolvedMap.set(key, { uri, bytes: item.rawBuf.length, compressed: false });
      }
    }
    for (const { job, cacheKey } of pendingAssign) {
      const r = resolvedMap.get(cacheKey);
      job.holder[job.field] = r.uri;
      stats.outBytes += r.bytes;
      if (r.compressed) stats.compressed++;
    }
  }

  return { blocks: cloned, stats };
}

/**
 * Legacy sync wrapper kept for compatibility with existing callers/tests.
 */
function walkAndResolveSync(block, dataDir, p) {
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
    next.blocks = next.blocks.map((b, bi) => walkAndResolveSync(b, dataDir, `${p}.blocks[${bi}]`));
  }
  if (Array.isArray(next.tabs)) {
    next.tabs = next.tabs.map((tab, ti) =>
      tab && typeof tab === "object" && Array.isArray(tab.blocks)
        ? { ...tab, blocks: tab.blocks.map((b, bi) => walkAndResolveSync(b, dataDir, `${p}.tabs[${ti}].blocks[${bi}]`)) }
        : tab
    );
  }
  return next;
}

export function resolveBoardImages(blocks, dataDir) {
  if (!Array.isArray(blocks)) return blocks;
  return blocks.map((b, i) => walkAndResolveSync(b, dataDir, `blocks[${i}]`));
}
