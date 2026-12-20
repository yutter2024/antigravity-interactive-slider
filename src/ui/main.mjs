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
import { resolveVars } from "../shared/reactive.mjs";
import { createSliderControl, renderBlocks } from "./blocks.mjs";
import { copyText, downloadText, h, toast } from "./dom.mjs";

const app = new App({ name: "antigravity-interactive-slider", version: APP_VERSION }, {});

let hostCaps = {};
let currentView = { mode: "empty", board: null, state: {}, boards: [], serverVersion: "" };
let pendingPatch = {};
let patchTimer = null;
let lastFlowId = null;

function applyTheme(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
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

function scheduleSave(boardId) {
  clearTimeout(patchTimer);
  patchTimer = setTimeout(async () => {
    const patch = pendingPatch;
    pendingPatch = {};
    if (!boardId || !Object.keys(patch).length) return;
    try {
      await app.callServerTool({
        name: "app_save_state",
        arguments: { board_id: boardId, patch },
      });
    } catch {
      // Ignore abort on reload
    }
  }, 180);
}

function patchState(section, key, value) {
  const boardId = currentView.board?.id;
  if (!boardId) return;
  if (!currentView.state[section]) currentView.state[section] = {};
  currentView.state[section][key] = value;
  if (!pendingPatch[section]) pendingPatch[section] = {};
  pendingPatch[section][key] = value;
  scheduleSave(boardId);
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

function openExportModal(board, state) {
  const md = boardToMarkdown(board, state);
  const ta = h("textarea", { class: "ctrl mono", style: { minHeight: "220px", fontSize: "12px" }, readonly: "true" });
  ta.value = md;
  const backdrop = h("div", { class: "modal-backdrop", onClick: (e) => { if (e.target === backdrop) backdrop.remove(); } });
  const modal = h("div", { class: "modal" },
    h("div", { class: "card-head", style: { marginBottom: 0 } },
      h("h3", { class: "card-title" }, "导出看板 · Markdown"),
      h("button", { class: "btn btn-ghost btn-sm", onClick: () => backdrop.remove() }, "关闭")
    ),
    ta,
    h("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } },
      h("button", { class: "btn", onClick: async () => toast((await copyText(md)) ? "已复制 Markdown" : "复制失败") }, "复制文本"),
      h("button", { class: "btn btn-primary", onClick: () => { downloadText(`${board.id || "board"}.md`, md, "text/markdown;charset=utf-8"); toast("已下载 Markdown"); } }, "下载 .md")
    )
  );
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
}

async function openBoard(boardId, version) {
  try {
    const res = await app.callServerTool({
      name: "app_get_board",
      arguments: { board_id: boardId, ...(version ? { version } : {}) },
    });
    if (res?.structuredContent) {
      currentView = res.structuredContent;
      render();
    }
  } catch (err) {
    toast(`加载失败：${err.message || err}`);
  }
}

async function openLibrary() {
  try {
    const res = await app.callServerTool({ name: "app_list_boards", arguments: {} });
    currentView = { mode: "library", board: null, state: {}, boards: res?.structuredContent?.boards || [] };
    render();
  } catch (err) {
    toast(`加载看板库失败：${err.message || err}`);
  }
}

async function deleteBoard(boardId, title) {
  if (!window.confirm(`确定删除看板「${title}」吗？此操作不可撤销。`)) return;
  try {
    const res = await app.callServerTool({ name: "app_delete_board", arguments: { board_id: boardId } });
    currentView.boards = res?.structuredContent?.boards || [];
    render();
    toast("已删除");
  } catch (err) {
    toast(`删除失败：${err.message || err}`);
  }
}

function buildPresetsAndControls(board, ctx, notifyReactive) {
  const inputs = board.controls?.inputs || [];
  const presets = Array.isArray(board.presets) ? board.presets : [];
  if (!inputs.length && !presets.length) return null;

  const sliderRefs = new Map();
  const presetBtns = [];
  const statusEl = h("span", { class: "card-sub num" });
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

  syncMeta();
  return h("div", { class: "controls-dock" },
    presetBar,
    slidersGrid,
    h("div", { class: "controls-foot" },
      statusEl,
      h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, resetBtn, askBtn)
    )
  );
}

function renderLibrary(root) {
  let query = "";
  const grid = h("div", { class: "lib-grid" });
  const search = h("input", {
    class: "ctrl", type: "search", placeholder: "搜索看板...", style: { width: "180px" },
    onInput: (e) => { query = e.target.value.trim().toLowerCase(); drawGrid(); },
  });
  function drawGrid() {
    const list = (currentView.boards || []).filter((b) => !query || `${b.title} ${b.subtitle} ${b.id}`.toLowerCase().includes(query));
    if (!list.length) {
      grid.replaceChildren(h("div", { class: "empty", style: { gridColumn: "1 / -1" } }, query ? "没有匹配的看板" : "暂无已保存看板。"));
      return;
    }
    grid.replaceChildren(
      ...list.map((b) =>
        h("div", { class: "lib-card" },
          h("div", { style: { fontWeight: 650, fontSize: "14px" } }, b.title),
          b.subtitle ? h("div", { class: "card-sub" }, b.subtitle) : null,
          h("div", { class: "lib-card-foot" },
            h("span", { class: "card-sub num" }, `v${b.currentVersion} · ${b.blockCount} 积木`),
            h("div", { style: { display: "flex", gap: "5px" } },
              h("button", { class: "btn btn-danger btn-sm", onClick: () => deleteBoard(b.id, b.title) }, "删除"),
              h("button", { class: "btn btn-primary btn-sm", onClick: () => openBoard(b.id) }, "打开")
            )
          )
        )
      )
    );
  }
  drawGrid();
  root.replaceChildren(
    h("div", { class: "shell" },
      h("header", { class: "board-header" },
        h("div", { class: "board-title-wrap" }, h("h1", { class: "board-title" }, "Interactive Slider 看板库"), h("p", { class: "board-sub" }, `已保存 ${(currentView.boards || []).length} 个持久化看板（纯本地存储）`)),
        h("div", { class: "toolbar" }, search, h("button", { class: "btn", onClick: openLibrary }, "刷新"))
      ),
      grid
    )
  );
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
      ? h("select", { class: "ctrl", title: "切换历史版本", onChange: (e) => openBoard(board.id, Number(e.target.value)) },
          board.versions.slice().reverse().map((v) =>
            h("option", { value: v.version, selected: v.version === board.version }, `v${v.version}${v.version === board.currentVersion ? " (最新)" : ""}`)
          ))
      : h("span", { class: "badge num" }, `v${board.version}`);

  const restoreBtn =
    board.version !== board.currentVersion
      ? h("button", {
          class: "btn btn-primary btn-sm",
          onClick: async () => {
            const res = await app.callServerTool({ name: "app_restore_version", arguments: { board_id: board.id, version: board.version } });
            if (res?.structuredContent) { currentView = res.structuredContent; render(); toast(`已恢复为新版本 v${currentView.board.version}`); }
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
          } catch { toast("附着失败"); }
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
app.onhostcontextchanged = (ctx) => { applyTheme(ctx); render(); };

async function boot() {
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
