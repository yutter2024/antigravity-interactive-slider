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

function writeAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
}

function deepMergeSection(target, patch) {
  const next = { ...(target || {}) };
  if (!patch || typeof patch !== "object") return next;
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      next[k] = { ...(next[k] || {}), ...v };
    } else {
      next[k] = v;
    }
  }
  return next;
}

export class BoardStore {
  constructor(dataDir) {
    this.root = path.resolve(dataDir);
    this.boardsDir = path.join(this.root, "boards");
    fs.mkdirSync(this.boardsDir, { recursive: true });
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
    if (!fs.existsSync(this.boardsDir)) return [];
    const items = [];
    for (const file of fs.readdirSync(this.boardsDir)) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -5);
      const doc = this._read(id);
      if (!doc) continue;
      const latest = doc.versions[doc.versions.length - 1];
      items.push({
        id: doc.id,
        title: doc.title,
        subtitle: doc.subtitle || "",
        currentVersion: doc.currentVersion,
        versionCount: doc.versions.length,
        blockCount: countBlocks(latest?.blocks || []),
        updatedAt: doc.updatedAt,
        createdAt: doc.createdAt,
      });
    }
    items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return items;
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

  save({ title, subtitle = "", blocks, controls = null, presets = null, board_id, version_note = "" }) {
    const now = new Date().toISOString();
    const id = board_id ? sanitizeId(board_id) || makeId(title) : makeId(title);
    const { path: filePath } = this._file(id);
    const existing = this._read(id);
    if (!existing) {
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
        state: emptyState(),
      };
      writeAtomic(filePath, doc);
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
    return this.get(id, nextVersion);
  }

  saveState(id, patch) {
    const existing = this._read(id);
    if (!existing) return null;
    const { path: filePath } = this._file(id);
    const nextState = { ...emptyState(), ...(existing.state || {}) };
    for (const section of ["checklists", "flips", "calcs", "forms", "streaks", "tabs", "selectedRows"]) {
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
    return true;
  }
}
