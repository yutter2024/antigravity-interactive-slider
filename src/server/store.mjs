/**
 * Atomic, versioned JSON board store persisted under ${PLUGIN_DATA}/boards/.
 * Keeps interactive state (checklists, flips, sliders, drafts, tabs) across updates.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { countBlocks } from "../shared/catalog.mjs";

const MAX_VERSIONS = 20;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function sanitizeId(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (SAFE_ID_RE.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function makeId(title) {
  const base = String(title || "board")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const rand = crypto.randomBytes(3).toString("hex");
  return base ? `${base}-${rand}` : `board-${rand}`;
}

export const STATE_SECTIONS = ["checklists", "flips", "calcs", "forms", "streaks", "tabs", "selectedRows"];
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function stripUnsafeKeys(val, depth = 0) {
  if (!val || typeof val !== "object") return val;
  if (depth > 16) {
    throw new Error("数据结构嵌套层级过深（超过 16 层）");
  }
  if (Array.isArray(val)) return val.map((item) => stripUnsafeKeys(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (UNSAFE_KEYS.has(k)) continue;
    out[k] = stripUnsafeKeys(v, depth + 1);
  }
  return out;
}

function emptyState() {
  return {
    checklists: {},
    flips: {},
    calcs: {},
    forms: {},
    streaks: {},
    tabs: {},
    selectedRows: {},
  };
}

export function writeAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), "utf-8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // Best-effort cleanup
    }
    throw err;
  }
}

function summarizeDoc(doc) {
  const latest = doc.versions?.[doc.versions.length - 1];
  return {
    id: doc.id,
    title: doc.title,
    subtitle: doc.subtitle || "",
    currentVersion: doc.currentVersion,
    versionCount: doc.versions?.length || 0,
    blockCount: countBlocks(latest?.blocks || []),
    updatedAt: doc.updatedAt,
    createdAt: doc.createdAt,
  };
}

function deepMergeSection(target, patch) {
  const next = { ...(target || {}) };
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return next;
  for (const [k, v] of Object.entries(patch)) {
    if (UNSAFE_KEYS.has(k)) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const merged = { ...(next[k] && typeof next[k] === "object" && !Array.isArray(next[k]) ? next[k] : {}) };
      for (const [sk, sv] of Object.entries(v)) {
        if (UNSAFE_KEYS.has(sk)) continue;
        merged[sk] = stripUnsafeKeys(sv, 2);
      }
      next[k] = merged;
    } else {
      next[k] = stripUnsafeKeys(v, 1);
    }
  }
  return next;
}

export class BoardStore {
  constructor(dataDir) {
    this.root = path.resolve(dataDir);
    this.boardsDir = path.join(this.root, "boards");
    this.indexPath = path.join(this.boardsDir, "_index.json");
    fs.mkdirSync(this.boardsDir, { recursive: true });
  }

  _readIndex() {
    if (!fs.existsSync(this.indexPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, "utf-8"));
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  _writeIndex(items) {
    const sorted = [...items].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    writeAtomic(this.indexPath, sorted);
    return sorted;
  }

  _rebuildIndex() {
    if (!fs.existsSync(this.boardsDir)) return [];
    const items = [];
    for (const file of fs.readdirSync(this.boardsDir)) {
      if (!file.endsWith(".json") || file === "_index.json") continue;
      const id = file.slice(0, -5);
      try {
        const doc = this._read(id);
        if (doc) items.push(summarizeDoc(doc));
      } catch {
        // Skip invalid filenames
      }
    }
    return this._writeIndex(items);
  }

  _upsertIndex(doc) {
    const current = this._readIndex();
    if (!current) return this._rebuildIndex();
    const next = current.filter((x) => x.id !== doc.id);
    next.push(summarizeDoc(doc));
    this._writeIndex(next);
  }

  _removeFromIndex(id) {
    const current = this._readIndex();
    if (!current) return;
    this._writeIndex(current.filter((x) => x.id !== id));
  }

  _file(id) {
    const safe = sanitizeId(id);
    if (!safe || !SAFE_ID_RE.test(safe)) {
      throw new Error(`Invalid board_id: ${id}`);
    }
    const p = path.resolve(this.boardsDir, `${safe}.json`);
    if (path.dirname(p) !== this.boardsDir) {
      throw new Error("Path traversal blocked");
    }
    return { id: safe, path: p };
  }

  _read(id) {
    const { path: filePath } = this._file(id);
    if (!fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      parsed.state = { ...emptyState(), ...(parsed.state || {}) };
      parsed.versions = Array.isArray(parsed.versions) ? parsed.versions : [];
      return parsed;
    } catch {
      return null;
    }
  }

  list() {
    const cached = this._readIndex();
    if (cached) return cached;
    return this._rebuildIndex();
  }

  get(id, requestedVersion) {
    const doc = this._read(id);
    if (!doc) return null;
    const versionNum =
      requestedVersion !== undefined && requestedVersion !== null
        ? Number(requestedVersion)
        : doc.currentVersion;
    const entry =
      doc.versions.find((v) => v.version === versionNum) ||
      doc.versions[doc.versions.length - 1];
    if (!entry) return null;
    return {
      board: {
        id: doc.id,
        title: entry.title || doc.title,
        subtitle: entry.subtitle ?? doc.subtitle ?? "",
        controls: entry.controls ?? doc.controls ?? null,
        presets: entry.presets ?? doc.presets ?? null,
        version: entry.version,
        currentVersion: doc.currentVersion,
        savedAt: entry.savedAt,
        note: entry.note || "",
        updatedAt: doc.updatedAt,
        createdAt: doc.createdAt,
        blocks: entry.blocks,
        versions: doc.versions.map((v) => ({
          version: v.version,
          savedAt: v.savedAt,
          note: v.note || "",
          blockCount: countBlocks(v.blocks),
        })),
      },
      state: doc.state,
    };
  }

  save({ title, subtitle = "", blocks, controls = null, presets = null, board_id, version_note = "", initialState = null }) {
    const now = new Date().toISOString();
    const id = board_id ? sanitizeId(board_id) || makeId(title) : makeId(title);
    const { path: filePath } = this._file(id);
    const existing = this._read(id);
    if (!existing) {
      const state = emptyState();
      if (initialState && typeof initialState === "object") {
        for (const section of STATE_SECTIONS) {
          if (Object.prototype.hasOwnProperty.call(initialState, section)) {
            state[section] = deepMergeSection(state[section], initialState[section]);
          }
        }
      }
      const doc = {
        id,
        title,
        subtitle,
        controls,
        presets,
        currentVersion: 1,
        createdAt: now,
        updatedAt: now,
        versions: [
          {
            version: 1,
            savedAt: now,
            title,
            subtitle,
            controls,
            presets,
            note: version_note || "初始版本",
            blocks,
          },
        ],
        state,
      };
      writeAtomic(filePath, doc);
      this._upsertIndex(doc);
      return this.get(id, 1);
    }
    const nextVersion =
      Math.max(existing.currentVersion || 0, ...existing.versions.map((v) => v.version || 0)) + 1;
    const versions = [
      ...existing.versions,
      {
        version: nextVersion,
        savedAt: now,
        title,
        subtitle,
        controls,
        presets,
        note: version_note || `更新 v${nextVersion}`,
        blocks,
      },
    ];
    while (versions.length > MAX_VERSIONS) versions.shift();
    const doc = {
      ...existing,
      title,
      subtitle,
      controls,
      presets,
      currentVersion: nextVersion,
      updatedAt: now,
      versions,
      state: existing.state || emptyState(),
    };
    writeAtomic(filePath, doc);
    this._upsertIndex(doc);
    return this.get(id, nextVersion);
  }

  saveState(id, patch) {
    const existing = this._read(id);
    if (!existing) return null;
    const { path: filePath } = this._file(id);
    const nextState = { ...emptyState(), ...(existing.state || {}) };
    for (const section of STATE_SECTIONS) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, section)) {
        nextState[section] = deepMergeSection(nextState[section], patch[section]);
      }
    }
    const doc = {
      ...existing,
      updatedAt: new Date().toISOString(),
      state: nextState,
    };
    writeAtomic(filePath, doc);
    return nextState;
  }

  restoreVersion(id, version) {
    const existing = this._read(id);
    if (!existing) return null;
    const target = existing.versions.find((v) => v.version === Number(version));
    if (!target) return null;
    return this.save({
      board_id: existing.id,
      title: target.title || existing.title,
      subtitle: target.subtitle ?? existing.subtitle ?? "",
      controls: target.controls ?? null,
      presets: target.presets ?? null,
      blocks: target.blocks,
      version_note: `恢复自 v${target.version}`,
    });
  }

  remove(id) {
    const { path: filePath } = this._file(id);
    if (!fs.existsSync(filePath)) return false;
    fs.unlinkSync(filePath);
    this._removeFromIndex(id);
    return true;
  }
}
