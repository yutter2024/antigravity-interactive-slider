/**
 * antigravity-interactive-slider MCP App entrypoint (v0.2):
 * - Reactive board-level controls dock + scenario presets
 * - Zero-jank in-place updates (never rebuilds sliders while dragging)
 * - Ask-AI button carrying exact live slider parameters
 * - Library, version history/restore, export modal, live theme sync
 */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { APP_VERSION } from "../shared/catalog.mjs";
import { boardToMarkdown } from "../shared/exportMd.mjs";
import { evaluateDynamic, formatDynamic, resolveVars } from "../shared/reactive.mjs";
import { STARTER_TEMPLATES } from "../shared/templates.mjs";
import { createSliderControl, renderBlocks } from "./blocks.mjs";
import { invalidatePaletteCache } from "./charts.mjs";
import { copyText, downloadText, h, toast } from "./dom.mjs";

const app = new App({ name: "antigravity-interactive-slider", version: APP_VERSION }, {});

let hostCaps = {};
let lastTheme = "";
let lastVarsSig = "";
let currentView = { mode: "empty", board: null, state: {}, boards: [], serverVersion: "" };
const pendingByBoard = new Map();
let lastFlowId = null;

function applyTheme(ctx) {
  if (!ctx) return false;
  let changed = false;
  if (ctx.theme && ctx.theme !== lastTheme) {
    lastTheme = ctx.theme;
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
    changed = true;
  }
  if (ctx.styles?.variables) {
    const sig = JSON.stringify(ctx.styles.variables);
    if (sig !== lastVarsSig) {
      lastVarsSig = sig;
      applyHostStyleVariables(ctx.styles.variables);
      changed = true;
    }
  }
  if (changed) invalidatePaletteCache();
  return changed;
}

const canMessage = () => Boolean(hostCaps?.message);
const canUpdateContext = () => Boolean(hostCaps?.updateModelContext);

function openLink(url) {
  if (hostCaps?.openLinks && app.openLink) {
    app.openLink({ url }).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

async function sendOrCopy(text) {
  if (canMessage()) {
    try {
      await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      toast("已发送到对话");
      return;
    } catch {
      // Fallback below
    }
  }
  const ok = await copyText(text);
  toast(ok ? "已复制到剪贴板" : "复制失败");
}

function flushBoardSave(boardId) {
  const entry = pendingByBoard.get(boardId);
  if (!entry) return Promise.resolve();
  pendingByBoard.delete(boardId);
  clearTimeout(entry.timer);
  const patch = entry.patch;
  if (!Object.keys(patch).length) return Promise.resolve();
  return app
    .callServerTool({
      name: "app_save_state",
      arguments: { board_id: boardId, patch },
    })
    .catch(() => {
      // Ignore abort on reload
    });
}

function flushAllSaves() {
  const tasks = [];
  for (const boardId of [...pendingByBoard.keys()]) {
    tasks.push(flushBoardSave(boardId));
  }
  return Promise.all(tasks);
}

function cancelBoardSave(boardId) {
  const entry = pendingByBoard.get(boardId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingByBoard.delete(boardId);
}

function patchState(section, key, value) {
  const boardId = currentView.board?.id;
  if (!boardId) return;
  if (!currentView.state[section]) currentView.state[section] = {};
  currentView.state[section][key] = value;
  let entry = pendingByBoard.get(boardId);
  if (!entry) {
    entry = { patch: {}, timer: null };
    pendingByBoard.set(boardId, entry);
  }
  if (!entry.patch[section]) entry.patch[section] = {};
  entry.patch[section][key] = value;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    flushBoardSave(boardId);
  }, 180);
}

function makeFlowBus() {
  const flows = new Map();
  const steps = new Map();
  return {
    registerFlow(id, fn) { lastFlowId = id; flows.set(id, fn); flows.set("__last__", fn); },
    registerSteps(id, fn) { steps.set(id === "__last__" ? lastFlowId || "__last__" : id, fn); },
    highlight(id, nodeId) { const fn = flows.get(id) || flows.get("__last__"); if (fn) fn(nodeId); },
    onSelectNode(id, nodeId) { const fn = steps.get(id) || steps.get("__last__"); if (fn) fn(nodeId); },
  };
}

const BOARD_EXPORT_SCHEMA = "antigravity-interactive-slider-board";
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

function buildExportJson(board, state) {
  return JSON.stringify(
    {
      schema: BOARD_EXPORT_SCHEMA,
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      board: {
        title: board.title,
        subtitle: board.subtitle || "",
        controls: board.controls ?? null,
        presets: board.presets ?? null,
        blocks: board.blocks,
      },
      state: state || {},
    },
    null,
    2
  );
}

function openExportModal(board, state) {
  const md = boardToMarkdown(board, state);
  const json = buildExportJson(board, state);
  let mode = "md";
  const titleEl = h("h3", { class: "card-title" });
  const ta = h("textarea", { class: "ctrl mono", style: { minHeight: "220px", fontSize: "12px" }, readonly: "true" });
  const mdTab = h("button", { class: "btn btn-sm", onClick: () => { mode = "md"; sync(); } }, "Markdown");
  const jsonTab = h("button", { class: "btn btn-sm", onClick: () => { mode = "json"; sync(); } }, "JSON");
  const copyBtn = h("button", {
    class: "btn",
    onClick: async () => {
      const text = mode === "json" ? json : md;
      const label = mode === "json" ? "JSON" : "Markdown";
      toast((await copyText(text)) ? `已复制 ${label}` : "复制失败");
    },
  }, "复制文本");
  const dlBtn = h("button", {
    class: "btn btn-primary",
    onClick: () => {
      if (mode === "json") {
        downloadText(`${board.id || "board"}.json`, json, "application/json;charset=utf-8");
        toast("已下载 JSON");
      } else {
        downloadText(`${board.id || "board"}.md`, md, "text/markdown;charset=utf-8");
        toast("已下载 Markdown");
      }
    },
  });
  function sync() {
    const isJson = mode === "json";
    titleEl.textContent = isJson ? "导出看板 · JSON" : "导出看板 · Markdown";
    ta.value = isJson ? json : md;
    mdTab.classList.toggle("btn-primary", !isJson);
    jsonTab.classList.toggle("btn-primary", isJson);
    dlBtn.textContent = isJson ? "下载 .json" : "下载 .md";
  }
  sync();
  const backdrop = h("div", { class: "modal-backdrop", onClick: (e) => { if (e.target === backdrop) backdrop.remove(); } });
  const modal = h("div", { class: "modal" },
    h("div", { class: "card-head", style: { marginBottom: 0 } },
      titleEl,
      h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
        h("div", { class: "modal-tabs" }, mdTab, jsonTab),
        h("button", { class: "btn btn-ghost btn-sm", onClick: () => backdrop.remove() }, "关闭")
      )
    ),
    ta,
    h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, copyBtn, dlBtn)
  );
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
}

async function importBoardPayload(payload, versionNote) {
  await flushAllSaves();
  const args = { payload, ...(versionNote ? { version_note: versionNote } : {}) };
  const res = await app.callServerTool({ name: "app_import_board", arguments: args });
  if (res?.isError) {
    throw new Error(res.content?.[0]?.text || "导入失败");
  }
  if (!res?.structuredContent?.board) {
    throw new Error("未返回看板数据");
  }
  currentView = res.structuredContent;
  render();
  return res.structuredContent.board;
}

function openImportModal() {
  const errEl = h("div", { class: "modal-err", style: { display: "none" } });
  const ta = h("textarea", {
    class: "ctrl mono",
    style: { minHeight: "220px", fontSize: "12px" },
    placeholder: "粘贴导出的看板 JSON（支持完整导出包或纯 { title, blocks } 定义；禁止本地文件路径）",
  });
  const setErr = (msg) => {
    errEl.textContent = msg || "";
    errEl.style.display = msg ? "block" : "none";
  };
  const fileInput = h("input", {
    type: "file",
    accept: ".json,application/json",
    style: { display: "none" },
    onChange: async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) {
        setErr("JSON 文件超过 2 MB 安全上限，请检查后再试。");
        fileInput.value = "";
        return;
      }
      try {
        ta.value = await file.text();
        setErr("");
      } catch (err) {
        setErr(`读取文件失败：${err?.message || err}`);
      }
      fileInput.value = "";
    },
  });
  const submitBtn = h("button", {
    class: "btn btn-primary",
    onClick: async () => {
      const raw = ta.value.trim();
      if (!raw) {
        setErr("请先选择 .json 文件或粘贴看板 JSON。");
        return;
      }
      if (new Blob([raw]).size > MAX_IMPORT_BYTES) {
        setErr("JSON 内容超过 2 MB 安全上限，请检查后再试。");
        return;
      }
      setErr("");
      submitBtn.disabled = true;
      submitBtn.textContent = "导入中...";
      try {
        await importBoardPayload(raw);
        backdrop.remove();
        toast("已导入并打开看板");
      } catch (err) {
        setErr(err?.message || String(err));
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "导入并打开";
      }
    },
  }, "导入并打开");
  const backdrop = h("div", { class: "modal-backdrop", onClick: (e) => { if (e.target === backdrop) backdrop.remove(); } });
  const modal = h("div", { class: "modal" },
    h("div", { class: "card-head", style: { marginBottom: 0 } },
      h("h3", { class: "card-title" }, "导入看板 · JSON"),
      h("button", { class: "btn btn-ghost btn-sm", onClick: () => backdrop.remove() }, "关闭")
    ),
    h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" } },
      h("span", { class: "card-sub" }, "导入后会创建为新看板，不会覆盖已有历史版本。"),
      h("button", { class: "btn btn-sm", onClick: () => fileInput.click() }, "选择 .json 文件")
    ),
    fileInput,
    ta,
    errEl,
    h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } },
      h("button", { class: "btn", onClick: () => backdrop.remove() }, "取消"),
      submitBtn
    )
  );
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
}

async function openBoard(boardId, version) {
  try {
    await flushAllSaves();
    const res = await app.callServerTool({
      name: "app_get_board",
      arguments: { board_id: boardId, ...(version ? { version } : {}) },
    });
    if (res?.isError) {
      toast(`加载失败：${res.content?.[0]?.text || "未知错误"}`);
      return;
    }
    if (res?.structuredContent?.board) {
      currentView = res.structuredContent;
      render();
    } else {
      toast("加载失败：未返回看板数据");
    }
  } catch (err) {
    toast(`加载失败：${err.message || err}`);
  }
}

async function openLibrary() {
  try {
    await flushAllSaves();
    const res = await app.callServerTool({ name: "app_list_boards", arguments: {} });
    if (res?.isError) {
      toast(`加载看板库失败：${res.content?.[0]?.text || "未知错误"}`);
      return;
    }
    if (!Array.isArray(res?.structuredContent?.boards)) {
      toast("加载看板库失败：未返回看板列表");
      return;
    }
    currentView = { mode: "library", board: null, state: {}, boards: res.structuredContent.boards };
    render();
  } catch (err) {
    toast(`加载看板库失败：${err.message || err}`);
  }
}

async function deleteBoard(boardId) {
  try {
    const res = await app.callServerTool({ name: "app_delete_board", arguments: { board_id: boardId } });
    if (res?.isError) {
      toast(`删除失败：${res.content?.[0]?.text || "未知错误"}`);
      return false;
    }
    if (res?.structuredContent?.deleted !== true || !Array.isArray(res?.structuredContent?.boards)) {
      toast("删除失败：未找到目标看板或服务返回异常");
      return false;
    }
    cancelBoardSave(boardId);
    currentView.boards = res.structuredContent.boards;
    render();
    toast("已删除");
    return true;
  } catch (err) {
    toast(`删除失败：${err.message || err}`);
    return false;
  }
}

function collectReactiveKpis(blocks, out = []) {
  if (!Array.isArray(blocks)) return out;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "kpis" && Array.isArray(b.items)) {
      for (const it of b.items) {
        if (typeof it?.value === "string" && it.value.startsWith("=")) out.push(it);
      }
    }
    if (Array.isArray(b.blocks)) collectReactiveKpis(b.blocks, out);
    if (Array.isArray(b.tabs)) {
      for (const t of b.tabs) collectReactiveKpis(t?.blocks, out);
    }
  }
  return out;
}

function buildPresetsAndControls(board, ctx, notifyReactive) {
  const inputs = board.controls?.inputs || [];
  const presets = Array.isArray(board.presets) ? board.presets : [];
  if (!inputs.length && !presets.length) return null;

  const sliderRefs = new Map();
  const presetBtns = [];
  const reactiveKpis = collectReactiveKpis(board.blocks);
  const savedSnaps = Array.isArray(ctx.state?.calcs?.__snapshots__)
    ? ctx.state.calcs.__snapshots__.map((s) => ({ ...s, values: { ...(s.values || {}) } }))
    : [];
  const snapshots = savedSnaps.slice(0, 8);
  let showSaveForm = false;
  let showCompare = false;
  let compareA = snapshots[0]?.id || "__current__";
  let compareB = snapshots.length >= 2 ? snapshots[1].id : "__current__";

  const statusEl = h("span", { class: "card-sub num" });
  const snapBar = h("div", { class: "snap-bar hidden" });
  let snapPillRefs = [];
  const saveFormWrap = h("div", { class: "snap-save-row hidden" });
  const compareWrap = h("div", { class: "snap-compare hidden" });

  const resetBtn = h("button", {
    class: "btn btn-ghost btn-sm",
    onClick: () => {
      inputs.forEach((inp) => {
        const def = ctx.defaults[inp.key];
        ctx.vars[inp.key] = def;
        sliderRefs.get(inp.key)?.setValue(def);
      });
      patchState("calcs", "__board__", { ...ctx.vars });
      syncMeta();
      notifyReactive();
      toast("已恢复默认参数");
    },
  }, "重置默认");

  const persistSnapshots = () => {
    patchState("calcs", "__snapshots__", snapshots.map((s) => ({ ...s, values: { ...s.values } })));
  };

  const getCompareOptions = () => [
    { id: "__current__", label: "当前参数", values: ctx.vars },
    { id: "__default__", label: "默认基准", values: ctx.defaults },
    ...snapshots.map((s) => ({ id: s.id, label: s.label, values: s.values })),
  ];

  function drawCompare() {
    if (!showCompare || !inputs.length) {
      compareWrap.classList.add("hidden");
      compareWrap.replaceChildren();
      return;
    }
    const opts = getCompareOptions();
    const resolveOpt = (id, fallbackIdx) => opts.find((o) => o.id === id) || opts[fallbackIdx] || opts[0];
    const optA = resolveOpt(compareA, 2);
    const optB = resolveOpt(compareB, 0);
    compareA = optA.id;
    compareB = optB.id;

    const selA = h("select", { class: "ctrl snap-sel", onChange: (e) => { compareA = e.target.value; drawCompare(); } },
      opts.map((o) => h("option", { value: o.id, selected: o.id === optA.id }, o.label))
    );
    const selB = h("select", { class: "ctrl snap-sel", onChange: (e) => { compareB = e.target.value; drawCompare(); } },
      opts.map((o) => h("option", { value: o.id, selected: o.id === optB.id }, o.label))
    );

    const kpiRows = reactiveKpis.slice(0, 6).map((it) => {
      const aVal = Number(evaluateDynamic(it.value, optA.values, 0));
      const bVal = Number(evaluateDynamic(it.value, optB.values, 0));
      const diff = bVal - aVal;
      const fmt = it.format || "number";
      const cur = it.currency || "¥";
      const diffStr = Math.abs(diff) < 1e-6 ? "—" : `${diff > 0 ? "+" : "-"}${formatDynamic(Math.abs(diff), fmt, cur)}`;
      const diffCls = Math.abs(diff) < 1e-6 ? "flat" : diff > 0 ? "up" : "down";
      return h("tr", null,
        h("td", null, it.label || "指标"),
        h("td", { class: "ta-right num" }, formatDynamic(aVal, fmt, cur)),
        h("td", { class: "ta-right num" }, formatDynamic(bVal, fmt, cur)),
        h("td", { class: "ta-right num" }, h("span", { class: `delta-pill ${diffCls}` }, diffStr))
      );
    });

    const inputRows = inputs.map((inp) => {
      const aVal = Number(optA.values[inp.key] ?? ctx.defaults[inp.key] ?? 0);
      const bVal = Number(optB.values[inp.key] ?? ctx.defaults[inp.key] ?? 0);
      const diff = bVal - aVal;
      const u = inp.unit || "";
      const isPrefix = /^[¥￥$€£₩]/.test(u);
      const fmtInp = (v) => (isPrefix ? `${v < 0 ? "-" : ""}${u}${Math.abs(v).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}` : `${v.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}${u}`);
      const diffStr = Math.abs(diff) < 1e-6 ? "—" : `${diff > 0 ? "+" : ""}${fmtInp(Number(diff.toFixed(2)))}`;
      return h("tr", null,
        h("td", { style: { color: "var(--fg-muted)" } }, inp.label),
        h("td", { class: "ta-right num" }, fmtInp(aVal)),
        h("td", { class: "ta-right num" }, fmtInp(bVal)),
        h("td", { class: "ta-right num", style: { color: "var(--fg-dim)" } }, diffStr)
      );
    });

    compareWrap.classList.remove("hidden");
    compareWrap.replaceChildren(
      h("div", { class: "snap-compare-head" },
        h("span", { class: "preset-label" }, "方案对比"),
        h("div", { class: "snap-pickers" }, selA, h("span", { class: "card-sub" }, "vs"), selB),
        h("button", { class: "btn btn-ghost btn-sm", onClick: () => { showCompare = false; drawSnapshots(); drawCompare(); } }, "收起")
      ),
      h("div", { class: "tbl-scroll" },
        h("table", { class: "data-tbl snap-tbl" },
          h("thead", null, h("tr", null,
            h("th", null, "对比项"),
            h("th", { class: "ta-right" }, optA.label),
            h("th", { class: "ta-right" }, optB.label),
            h("th", { class: "ta-right" }, "差值 (B - A)")
          )),
          h("tbody", null, kpiRows, inputRows)
        )
      )
    );
  }

  function syncSnapshotActive() {
    for (const { el, sn } of snapPillRefs) {
      const match = inputs.every((inp) => Math.abs(Number(ctx.vars[inp.key]) - Number(sn.values?.[inp.key])) < 1e-6);
      el.classList.toggle("active", match);
    }
  }

  function drawSnapshots() {
    snapPillRefs = [];
    if (!snapshots.length) {
      snapBar.classList.add("hidden");
      snapBar.replaceChildren();
      return;
    }
    snapBar.classList.remove("hidden");
    snapBar.replaceChildren(
      h("span", { class: "preset-label" }, "我的快照"),
      ...snapshots.map((sn) => {
        const match = inputs.every((inp) => Math.abs(Number(ctx.vars[inp.key]) - Number(sn.values?.[inp.key])) < 1e-6);
        const pill = h("span", { class: `snap-pill${match ? " active" : ""}` },
          h("button", {
            class: "snap-load",
            title: "点击恢复这组参数",
            onClick: () => {
              inputs.forEach((inp) => {
                if (sn.values?.[inp.key] !== undefined) {
                  ctx.vars[inp.key] = Number(sn.values[inp.key]);
                  sliderRefs.get(inp.key)?.setValue(Number(sn.values[inp.key]));
                }
              });
              patchState("calcs", "__board__", { ...ctx.vars });
              syncMeta();
              notifyReactive();
              toast(`已载入「${sn.label}」`);
            },
          }, sn.label),
          h("button", {
            class: "snap-del",
            title: "删除此快照",
            "aria-label": `删除快照 ${sn.label}`,
            onClick: (e) => {
              e.stopPropagation();
              const idx = snapshots.findIndex((x) => x.id === sn.id);
              if (idx >= 0) snapshots.splice(idx, 1);
              if (compareA === sn.id) compareA = snapshots[0]?.id || "__default__";
              if (compareB === sn.id) compareB = "__current__";
              persistSnapshots();
              drawSnapshots();
              drawCompare();
            },
          }, "×")
        );
        snapPillRefs.push({ el: pill, sn });
        return pill;
      }),
      inputs.length
        ? h("button", {
            class: `btn btn-sm${showCompare ? " btn-primary" : ""}`,
            style: { marginLeft: "auto" },
            onClick: () => {
              if (!showCompare) {
                compareA = snapshots[0]?.id || "__default__";
                compareB = "__current__";
              }
              showCompare = !showCompare;
              drawSnapshots();
              drawCompare();
            },
          }, showCompare ? "隐藏对比" : "对比方案")
        : null
    );
  }

  function drawSaveForm() {
    if (!showSaveForm) {
      saveFormWrap.classList.add("hidden");
      saveFormWrap.replaceChildren();
      return;
    }
    const defaultName = `方案 ${String.fromCharCode(65 + (snapshots.length % 26))}`;
    const nameInp = h("input", { class: "ctrl", type: "text", placeholder: `输入快照名称（默认：${defaultName}）`, maxLength: 18 });
    const doSave = () => {
      const label = nameInp.value.trim() || defaultName;
      const snap = {
        id: `s-${Date.now().toString(36)}`,
        label,
        values: Object.fromEntries(inputs.map((inp) => [inp.key, ctx.vars[inp.key]])),
        savedAt: new Date().toISOString(),
      };
      snapshots.push(snap);
      if (snapshots.length > 8) snapshots.shift();
      compareA = snap.id;
      compareB = "__current__";
      showSaveForm = false;
      persistSnapshots();
      drawSaveForm();
      drawSnapshots();
      drawCompare();
      toast(`已保存快照「${label}」`);
    };
    nameInp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSave();
      else if (e.key === "Escape") { showSaveForm = false; drawSaveForm(); }
    });
    saveFormWrap.classList.remove("hidden");
    saveFormWrap.replaceChildren(
      nameInp,
      h("button", { class: "btn btn-primary btn-sm", onClick: doSave }, "保存"),
      h("button", { class: "btn btn-ghost btn-sm", onClick: () => { showSaveForm = false; drawSaveForm(); } }, "取消")
    );
    setTimeout(() => nameInp.focus(), 0);
  }

  const saveSnapBtn = inputs.length
    ? h("button", {
        class: "btn btn-sm",
        title: "保存当前参数为快照，方便 A/B 对比",
        onClick: () => {
          showSaveForm = !showSaveForm;
          drawSaveForm();
        },
      }, "存快照")
    : null;

  function syncMeta() {
    let changed = 0;
    for (const inp of inputs) {
      if (Math.abs(Number(ctx.vars[inp.key]) - Number(ctx.defaults[inp.key])) > 1e-6) changed++;
    }
    statusEl.textContent = changed ? `已调整 ${changed} 项参数（自动保存）` : "当前为默认基准参数";
    resetBtn.disabled = changed === 0;
    presetBtns.forEach(({ btn, values }) => {
      const match = Object.entries(values || {}).every(([k, v]) => Math.abs(Number(ctx.vars[k]) - Number(v)) < 1e-6);
      btn.classList.toggle("active", match);
    });
  }

  const presetBar = presets.length
    ? h("div", { class: "presets-bar" },
        h("span", { class: "preset-label" }, "方案预设"),
        presets.map((p) => {
          const btn = h("button", {
            class: "preset-pill",
            title: p.desc || "",
            onClick: () => {
              Object.entries(p.values || {}).forEach(([k, v]) => {
                ctx.vars[k] = Number(v);
                sliderRefs.get(k)?.setValue(Number(v));
              });
              patchState("calcs", "__board__", { ...ctx.vars });
              syncMeta();
              notifyReactive();
            },
          }, p.label);
          presetBtns.push({ btn, values: p.values });
          return btn;
        })
      )
    : null;

  const slidersGrid = inputs.length
    ? h("div", { class: "controls-grid" },
        inputs.map((inp) => {
          const ref = createSliderControl(inp, ctx.vars[inp.key], (val) => {
            ctx.vars[inp.key] = val;
            patchState("calcs", "__board__", { ...ctx.vars });
            syncMeta();
            notifyReactive();
          });
          sliderRefs.set(inp.key, ref);
          return ref.el;
        })
      )
    : null;

  const askBtn = h("button", {
    class: "btn btn-primary btn-sm",
    onClick: () => {
      const summary = inputs.map((inp) => `${inp.label}: ${ctx.vars[inp.key]}${inp.unit || ""}`).join("，");
      const prefix = board.controls?.askPrefix || `我调整了看板「${board.title}」的参数，请按这组新数值帮我点评并给具体执行建议：`;
      sendOrCopy(`${prefix}\n${summary}`);
    },
  }, canMessage() ? (board.controls?.askLabel || "按当前参数分析 →") : "复制当前参数");

  ctx.registerReactive?.(() => {
    if (snapPillRefs.length) syncSnapshotActive();
    if (showCompare) drawCompare();
  });

  syncMeta();
  drawSnapshots();
  return h("div", { class: "controls-dock" },
    presetBar,
    slidersGrid,
    snapBar,
    saveFormWrap,
    compareWrap,
    h("div", { class: "controls-foot" },
      statusEl,
      h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } }, resetBtn, saveSnapBtn, askBtn)
    )
  );
}

let libDeleteTimer = null;

function renderLibrary(root) {
  if (libDeleteTimer) {
    clearTimeout(libDeleteTimer);
    libDeleteTimer = null;
  }
  let query = "";
  let confirmDeleteId = null;
  const grid = h("div", { class: "lib-grid" });
  const search = h("input", {
    class: "ctrl", type: "search", placeholder: "搜索看板...", style: { width: "180px" },
    onInput: (e) => { query = e.target.value.trim().toLowerCase(); drawGrid(); },
  });
  function clearConfirm() {
    if (libDeleteTimer) {
      clearTimeout(libDeleteTimer);
      libDeleteTimer = null;
    }
    confirmDeleteId = null;
  }
  function drawGrid() {
    if (!grid.isConnected && grid.parentElement) return;
    const allBoards = currentView.boards || [];
    const list = allBoards.filter((b) => !query || `${b.title} ${b.subtitle} ${b.id}`.toLowerCase().includes(query));
    if (!allBoards.length && !query) {
      grid.replaceChildren(
        h("div", { class: "lib-empty-wrap" },
          h("div", { class: "lib-empty-head" },
            h("strong", { style: { color: "var(--fg)", fontSize: "14px" } }, "还没有已保存看板"),
            h("span", {}, "选一个内置示例模板立即体验，或点击右上角「导入 JSON」恢复备份。")
          ),
          h("div", { class: "lib-tpl-grid" },
            ...STARTER_TEMPLATES.map((tpl) => {
              const createBtn = h("button", {
                class: "btn btn-primary btn-sm",
                onClick: async () => {
                  createBtn.disabled = true;
                  createBtn.textContent = "创建中...";
                  try {
                    await importBoardPayload(JSON.stringify(tpl.board), `从模板创建：${tpl.name}`);
                    toast(`已创建「${tpl.name}」`);
                  } catch (err) {
                    toast(`创建模板失败：${err?.message || err}`);
                    createBtn.disabled = false;
                    createBtn.textContent = "一键创建";
                  }
                },
              }, "一键创建");
              return h("div", { class: "lib-card" },
                h("div", { style: { fontWeight: 650, fontSize: "14px" } }, tpl.name),
                h("div", { class: "card-sub" }, tpl.desc),
                h("div", { class: "lib-card-foot" },
                  h("span", { class: "card-sub num" }, `${tpl.board.blocks.length} 积木`),
                  createBtn
                )
              );
            })
          )
        )
      );
      return;
    }
    if (!list.length) {
      grid.replaceChildren(h("div", { class: "empty", style: { gridColumn: "1 / -1" } }, "没有匹配的看板"));
      return;
    }
    grid.replaceChildren(
      ...list.map((b) => {
        const confirming = confirmDeleteId === b.id;
        const delBtn = h("button", {
          class: `btn btn-danger btn-sm${confirming ? " is-confirming" : ""}`,
          title: confirming ? "再次点击确认删除（3 秒后取消）" : "删除看板",
          onClick: async () => {
            if (confirmDeleteId !== b.id) {
              clearConfirm();
              confirmDeleteId = b.id;
              libDeleteTimer = setTimeout(() => {
                clearConfirm();
                if (grid.isConnected) drawGrid();
              }, 3000);
              drawGrid();
              return;
            }
            clearConfirm();
            delBtn.disabled = true;
            const ok = await deleteBoard(b.id);
            if (!ok && grid.isConnected) drawGrid();
          },
        }, confirming ? "确认删除" : "删除");
        return h("div", { class: "lib-card" },
          h("div", { style: { fontWeight: 650, fontSize: "14px" } }, b.title),
          b.subtitle ? h("div", { class: "card-sub" }, b.subtitle) : null,
          h("div", { class: "lib-card-foot" },
            h("span", { class: "card-sub num" }, `v${b.currentVersion} · ${b.blockCount} 积木`),
            h("div", { style: { display: "flex", gap: "5px" } },
              delBtn,
              h("button", { class: "btn btn-primary btn-sm", onClick: () => openBoard(b.id) }, "打开")
            )
          )
        );
      })
    );
  }
  drawGrid();
  root.replaceChildren(
    h("div", { class: "shell" },
      h("header", { class: "board-header" },
        h("div", { class: "board-title-wrap" }, h("h1", { class: "board-title" }, "Interactive Slider 看板库"), h("p", { class: "board-sub" }, `已保存 ${(currentView.boards || []).length} 个持久化看板（纯本地存储）`)),
        h("div", { class: "toolbar" },
          search,
          h("button", { class: "btn", onClick: openImportModal }, "导入 JSON"),
          h("button", { class: "btn", onClick: openLibrary }, "刷新")
        )
      ),
      grid
    )
  );
}

function formatShortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatVersionOption(v, currentVersion) {
  const head = `v${v.version}${v.version === currentVersion ? " (最新)" : ""}`;
  const rawNote = String(v.note || "").trim();
  const shortNote = rawNote.length > 10 ? `${rawNote.slice(0, 10)}…` : rawNote;
  const time = formatShortTime(v.savedAt);
  return [head, shortNote, time].filter(Boolean).join(" · ");
}

function renderBoard(root) {
  const { board, state } = currentView;
  const { vars, defaults } = resolveVars(board, state);
  const listeners = [];
  const notifyReactive = () => listeners.forEach((fn) => fn());

  const ctx = {
    state: state || {},
    vars,
    defaults,
    patchState,
    openLink,
    sendOrCopy,
    canMessage,
    registerReactive: (fn) => listeners.push(fn),
    flowBus: makeFlowBus(),
  };

  const versionSelect =
    board.versions?.length > 1
      ? h("select", { class: "ctrl", title: "切换历史版本", style: { maxWidth: "380px" }, onChange: (e) => openBoard(board.id, Number(e.target.value)) },
          board.versions.slice().reverse().map((v) =>
            h("option", {
              value: v.version,
              selected: v.version === board.version,
              title: [`v${v.version}`, v.note || "", v.savedAt || ""].filter(Boolean).join(" · "),
            }, formatVersionOption(v, board.currentVersion))
          ))
      : h("span", { class: "badge num" }, `v${board.version}`);

  const restoreBtn =
    board.version !== board.currentVersion
      ? h("button", {
          class: "btn btn-primary btn-sm",
          onClick: async () => {
            try {
              await flushAllSaves();
              const res = await app.callServerTool({ name: "app_restore_version", arguments: { board_id: board.id, version: board.version } });
              if (res?.isError) {
                toast(`恢复失败：${res.content?.[0]?.text || "未知错误"}`);
                return;
              }
              if (res?.structuredContent?.board) {
                currentView = res.structuredContent;
                render();
                toast(`已恢复为新版本 v${currentView.board.version}`);
              } else {
                toast("恢复失败：未返回看板数据");
              }
            } catch (err) {
              toast(`恢复失败：${err.message || err}`);
            }
          },
        }, "恢复此版本")
      : null;

  const ctxBtn = canUpdateContext()
    ? h("button", {
        class: "btn btn-sm", title: "将当前看板状态附着到下一条消息",
        onClick: async () => {
          try {
            await app.updateModelContext({
              content: [{
                type: "text",
                text: `用户附着了看板「${board.title}」(board_id: ${board.id}, v${board.version}) 的当前状态：\n${boardToMarkdown(board, state)}`,
                _meta: { "com.google.antigravity/ui": { label: board.title } },
              }],
            });
            toast("已附着到下一条消息");
          } catch (err) { toast(`附着失败：${err?.message || err}`); }
        },
      }, "附为上下文")
    : null;

  const mismatchBanner =
    currentView.serverVersion && currentView.serverVersion !== APP_VERSION
      ? h("div", { class: "callout callout-warning", style: { marginBottom: "10px", fontSize: "12px" } },
          `检测到前后端版本不一致（UI v${APP_VERSION} vs Server v${currentView.serverVersion}），请在 Plugins Manager 重载 antigravity-interactive-slider 插件。`
        )
      : null;

  const dock = buildPresetsAndControls(board, ctx, notifyReactive);
  const blocksEl = renderBlocks(board.blocks, ctx);

  root.replaceChildren(
    h("div", { class: "shell" },
      mismatchBanner,
      h("header", { class: "board-header" },
        h("div", { class: "board-title-wrap" }, h("h1", { class: "board-title" }, board.title), board.subtitle ? h("p", { class: "board-sub" }, board.subtitle) : null),
        h("div", { class: "toolbar" },
          versionSelect,
          restoreBtn,
          ctxBtn,
          h("button", { class: "btn btn-sm", onClick: () => openExportModal(board, state), title: `Antigravity Interactive Slider v${APP_VERSION}` }, "导出"),
          h("button", { class: "btn btn-sm", onClick: openLibrary }, "看板库")
        )
      ),
      dock,
      blocksEl
    )
  );
}

function render() {
  if (libDeleteTimer) {
    clearTimeout(libDeleteTimer);
    libDeleteTimer = null;
  }
  const root = document.getElementById("root");
  if (currentView.mode === "board" && currentView.board) return renderBoard(root);
  if (currentView.mode === "library") return renderLibrary(root);
  root.replaceChildren(h("div", { class: "shell" }, h("div", { class: "empty" }, "等待看板数据...")));
}

function handleResult(result) {
  const sc = result?.structuredContent;
  if (!sc) return;
  currentView = {
    mode: sc.mode || (sc.board ? "board" : "library"),
    board: sc.board || null,
    state: sc.state || {},
    boards: sc.boards || currentView.boards || [],
    serverVersion: sc.serverVersion || "",
  };
  render();
}

app.ontoolinput = ({ arguments: args }) => {
  const root = document.getElementById("root");
  root.replaceChildren(h("div", { class: "shell" }, h("div", { class: "empty" }, args?.title ? `正在渲染「${args.title}」...` : "正在加载看板...")));
};
app.ontoolresult = handleResult;
app.ontoolcancelled = () => toast("工具调用已取消");
app.onhostcontextchanged = (ctx) => {
  if (applyTheme(ctx)) render();
};

async function boot() {
  window.addEventListener("beforeunload", () => { flushAllSaves(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAllSaves();
  });
  try {
    await app.connect();
    hostCaps = app.getHostCapabilities() || {};
    applyTheme(app.getHostContext());
    if (currentView.mode === "empty") render();
  } catch (err) {
    document.getElementById("root").replaceChildren(h("div", { class: "shell" }, h("div", { class: "callout callout-danger" }, `连接宿主失败：${err.message || err}`)));
  }
}

boot();
