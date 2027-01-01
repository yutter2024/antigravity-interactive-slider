#!/usr/bin/env node
/**
 * antigravity-interactive-slider MCP Server (stdio transport, SEP-1865 MCP App).
 * Exposes genui_* tools to the model and app_* persistence tools to the UI iframe.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { APP_VERSION, countBlocks, getGuideText, validateBoard } from "../shared/catalog.mjs";
import { boardToMarkdown } from "../shared/exportMd.mjs";
import { resolveBoardImagesAsync } from "./media.mjs";
import { BoardStore, STATE_SECTIONS, stripUnsafeKeys } from "./store.mjs";

const MAX_PAYLOAD_BYTES = 920 * 1024;
const MAX_IMPORT_RAW_BYTES = 2 * 1024 * 1024;

function estimateBoardPayloadBytes(boardObj, stateObj) {
  return (
    Buffer.byteLength(
      JSON.stringify({
        mode: "board",
        board: boardObj,
        state: stateObj || {},
        serverVersion: APP_VERSION,
      }),
      "utf-8"
    ) + 1024
  );
}

function sanitizeImportedState(rawState) {
  if (!rawState || typeof rawState !== "object" || Array.isArray(rawState)) return {};
  const clean = {};
  for (const section of STATE_SECTIONS) {
    const val = rawState[section];
    if (val && typeof val === "object" && !Array.isArray(val) && Object.keys(val).length > 0) {
      clean[section] = stripUnsafeKeys(val, 1);
    }
  }
  return clean;
}

function parseImportPayload(raw) {
  if (typeof raw !== "string") {
    throw new Error("导入内容不能为空");
  }
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new Error("导入内容不能为空");
  }
  if (Buffer.byteLength(cleaned, "utf-8") > MAX_IMPORT_RAW_BYTES) {
    throw new Error("导入 JSON 文件过大（超过 2 MB 安全上限）");
  }
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`JSON 解析失败：${err.message || err}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("导入内容必须是 JSON 对象");
  }
  if (parsed.board && typeof parsed.board === "object" && !Array.isArray(parsed.board)) {
    return { candidate: parsed.board, rawState: parsed.state };
  }
  return { candidate: parsed, rawState: parsed.state };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://antigravity-interactive-slider/app.html";

function parseArgs(argv) {
  let dataDir = process.env.AGY_GENUI_DATA_DIR || "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--data-dir" && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (argv[i].startsWith("--data-dir=")) {
      dataDir = argv[i].slice("--data-dir=".length);
    }
  }
  if (!dataDir) {
    dataDir = path.join(os.homedir(), ".gemini", "antigravity-interactive-slider-data");
  }
  return { dataDir };
}

let cachedHtml = { file: "", mtimeMs: -1, text: "" };

function loadAppHtml() {
  const override = process.env.AGY_GENUI_APP_HTML;
  const candidates = [
    override,
    path.join(__dirname, "app.html"),
    path.join(__dirname, "..", "..", "dist", "app.html"),
  ].filter(Boolean);
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (cachedHtml.file === file && cachedHtml.mtimeMs === st.mtimeMs && cachedHtml.text) {
        return cachedHtml.text;
      }
      const text = fs.readFileSync(file, "utf-8");
      cachedHtml = { file, mtimeMs: st.mtimeMs, text };
      return text;
    }
  }
  return `<!doctype html><html><body><p>antigravity-interactive-slider UI bundle (dist/app.html) not found. Run <code>npm run build</code>.</p></body></html>`;
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

function errorResult(text) {
  return { isError: true, content: [{ type: "text", text }] };
}

const { dataDir } = parseArgs(process.argv.slice(2));
const store = new BoardStore(dataDir);

const server = new McpServer({
  name: "antigravity-interactive-slider",
  version: APP_VERSION,
});

// 1. UI Resource (single self-contained HTML bundle, strict default CSP)
registerAppResource(
  server,
  "antigravity-interactive-slider-app",
  APP_URI,
  {
    title: "Interactive Slider",
    description: "Interactive board renderer for antigravity-interactive-slider",
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
      "com.google.antigravity/ui": {
        scrollable: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
          "com.google.antigravity/ui": {
            scrollable: false,
          },
        },
      },
    ],
  })
);

// 2. Model-only lightweight tools (guide, list, inspect, export)
server.registerTool(
  "genui_guide",
  {
    title: "查询交互积木菜单与 Schema",
    description:
      "按需查看 antigravity-interactive-slider 支持的交互积木。不传 blocks 返回精简总菜单；传 blocks 数组返回指定积木的字段与 JSON 示例。",
    inputSchema: {
      blocks: z
        .array(z.string())
        .optional()
        .describe("要查询详情的积木类型数组，如 ['kpis','chart','checklist']"),
    },
  },
  async ({ blocks }) => textResult(getGuideText(blocks || []))
);

server.registerTool(
  "genui_list_boards",
  {
    title: "列出已保存的交互看板",
    description: "返回所有已持久化保存的看板摘要（id、标题、当前版本、更新时间）。",
    inputSchema: {},
  },
  async () => {
    const boards = store.list();
    if (!boards.length) return textResult("暂无已保存看板。");
    const lines = boards.map(
      (b) => `- \`${b.id}\` | ${b.title} | v${b.currentVersion} (${b.blockCount} blocks) | ${b.updatedAt.slice(0, 16).replace("T", " ")}`
    );
    return textResult(`共 ${boards.length} 个看板：\n${lines.join("\n")}`);
  }
);

server.registerTool(
  "genui_get_board",
  {
    title: "读取交互看板内容与交互状态",
    description: "读取指定看板的 JSON 定义及用户已保存的勾选/滑块/闪卡/表单状态，便于原位更新。",
    inputSchema: {
      board_id: z.string().describe("看板 ID"),
      version: z.number().int().positive().optional().describe("可选历史版本号"),
    },
  },
  async ({ board_id, version }) => {
    try {
      const data = store.get(board_id, version);
      if (!data) return errorResult(`未找到看板：${board_id}`);
      return textResult(JSON.stringify(data, null, 2));
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

server.registerTool(
  "genui_export_markdown",
  {
    title: "导出交互看板为 Markdown",
    description: "将指定看板（含当前勾选状态与计算器参数）导出为 Markdown 文本。",
    inputSchema: {
      board_id: z.string().describe("看板 ID"),
    },
  },
  async ({ board_id }) => {
    try {
      const data = store.get(board_id);
      if (!data) return errorResult(`未找到看板：${board_id}`);
      return textResult(boardToMarkdown(data.board, data.state));
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

// 3. Inline interactive board tool (DEFAULT surface: conversation flow)
registerAppTool(
  server,
  "genui_show",
  {
    title: "在对话框渲染交互看板（默认）",
    description:
      "【默认唯一出图工具】直接在当前对话框内嵌渲染结构化交互看板（KPI、SVG 图表、目标参考线、表格、清单、时间线、闪卡、计算器、表单、流程图、追问按钮与滑块方案对比）。支持直接传入 ≤8 MB 本地图片路径，服务端自动批量压缩为轻量 WebP 并缓存。严禁为了发看板而改调 genui_boards（那会打开插件侧边栏）。传已有 board_id 可原位更新并保留状态。",
    inputSchema: {
      title: z.string().describe("看板标题"),
      subtitle: z.string().optional().describe("一句话副标题或核心结论"),
      controls: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("可选全局响应式参数栏 { title?, inputs: [{key,label,min,max,step?,value,unit?}], currency?, askLabel?, askPrefix? }；其他积木可用 '=表达式' 实时联动！"),
      presets: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .describe("可选场景预设药丸 [{ label, desc?, values: { [key]: number } }]"),
      blocks: z
        .array(z.record(z.string(), z.unknown()))
        .describe("积木 JSON 数组（请先用 genui_guide 查看所需积木的字段格式）"),
      board_id: z.string().optional().describe("已有看板 ID；传入则在原看板上新增版本并保留状态"),
      version_note: z.string().optional().describe("本版本的简短变更说明"),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
    },
  },
  async ({ title, subtitle, controls, presets, blocks, board_id, version_note }) => {
    const check = validateBoard({ title, controls, presets, blocks });
    if (!check.valid) {
      return errorResult(
        `看板 JSON 校验失败，请修正后重试：\n- ${check.errors.join("\n- ")}`
      );
    }
    try {
      const { blocks: resolvedBlocks, stats: imgStats } = await resolveBoardImagesAsync(blocks, dataDir);
      const prev = board_id ? store.get(board_id) : null;
      const cleanTitle = title.trim();
      const cleanSubtitle = (subtitle || "").trim();
      const cleanNote = String(version_note || "").slice(0, 500);
      const previewBytes = estimateBoardPayloadBytes(
        {
          id: prev?.board?.id || board_id || "x".repeat(32),
          title: cleanTitle,
          subtitle: cleanSubtitle,
          note: cleanNote,
          controls: controls || null,
          presets: presets || null,
          blocks: resolvedBlocks,
          versions: [
            ...(prev?.board?.versions || []),
            { version: (prev?.board?.currentVersion || 0) + 1, savedAt: new Date().toISOString(), note: cleanNote, blockCount: countBlocks(resolvedBlocks) },
          ],
        },
        prev?.state || {}
      );
      if (previewBytes > MAX_PAYLOAD_BYTES) {
        return errorResult(
          `看板数据体积过大（约 ${Math.round(previewBytes / 1024)} KB > 920 KB 安全阈值，接近宿主 1 MiB 上限），未写入磁盘。请减少单看板内嵌图片数量或改用更小图片后重试。`
        );
      }
      const saved = store.save({
        title: cleanTitle,
        subtitle: cleanSubtitle,
        controls: controls || null,
        presets: presets || null,
        blocks: resolvedBlocks,
        board_id,
        version_note: cleanNote,
      });
      const structuredContent = {
        mode: "board",
        board: saved.board,
        state: saved.state,
        serverVersion: APP_VERSION,
      };
      const total = countBlocks(saved.board.blocks);
      const imgNote = imgStats.count
        ? `；图片 ${imgStats.count} 张（${Math.round(imgStats.rawBytes / 1024)}KB→${Math.round(imgStats.outBytes / 1024)}KB${imgStats.cached ? `，缓存命中 ${imgStats.cached}` : ""}）`
        : "";
      return {
        content: [
          {
            type: "text",
            text: `已在对话框内嵌渲染看板「${saved.board.title}」（board_id: \`${saved.board.id}\`，v${saved.board.version}，${total} 积木${imgNote}）。需要原位修改时传同一 board_id。`,
          },
        ],
        structuredContent,
      };
    } catch (err) {
      return errorResult(`保存看板失败：${err.message || err}`);
    }
  }
);

// 4. Side-pane & global library entrypoint tool (supports empty args {})
registerAppTool(
  server,
  "genui_boards",
  {
    title: "Interactive Slider",
    description: "【仅限打开看板库】只有在用户明确要求「打开侧边栏 / 打开插件看板库 / 浏览历史看板」时才调用。日常生成或更新任何看板一律调用 genui_show 直接发到对话框，严禁调用此工具把新看板塞进插件侧边栏。",
    inputSchema: {
      board_id: z.string().optional().describe("可选：直接打开指定看板"),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Interactive Slider" },
          { type: "global", title: "Interactive Slider" },
        ],
      },
    },
  },
  async ({ board_id }) => {
    if (board_id) {
      const found = store.get(board_id);
      if (found) {
        return {
          content: [
            {
              type: "text",
              text: `已在看板视图打开「${found.board.title}」（${found.board.id}，v${found.board.version}）。`,
            },
          ],
          structuredContent: {
            mode: "board",
            board: found.board,
            state: found.state,
            serverVersion: APP_VERSION,
          },
        };
      }
    }
    const boards = store.list();
    return {
      content: [
        {
          type: "text",
          text: boards.length
            ? `已打开 Interactive Slider 看板库（共 ${boards.length} 个看板）。`
            : "已打开 Interactive Slider 看板库（当前暂无已保存看板）。",
        },
      ],
      structuredContent: {
        mode: "library",
        boards,
        serverVersion: APP_VERSION,
      },
    };
  }
);

// 5. App-only persistence tools (hidden from the model)
const APP_ONLY = { ui: { visibility: ["app"] } };

registerAppTool(
  server,
  "app_list_boards",
  {
    title: "List saved boards (app only)",
    inputSchema: {},
    _meta: APP_ONLY,
  },
  async () => {
    const boards = store.list();
    return {
      content: [{ type: "text", text: `${boards.length} boards` }],
      structuredContent: { boards },
    };
  }
);

registerAppTool(
  server,
  "app_get_board",
  {
    title: "Get board and version (app only)",
    inputSchema: {
      board_id: z.string(),
      version: z.number().int().positive().optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ board_id, version }) => {
    try {
      const data = store.get(board_id, version);
      if (!data) return errorResult("Board not found");
      return {
        content: [{ type: "text", text: data.board.title }],
        structuredContent: {
          mode: "board",
          board: data.board,
          state: data.state,
          serverVersion: APP_VERSION,
        },
      };
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

registerAppTool(
  server,
  "app_save_state",
  {
    title: "Save interactive state (app only)",
    inputSchema: {
      board_id: z.string(),
      patch: z.record(z.string(), z.unknown()),
    },
    _meta: APP_ONLY,
  },
  async ({ board_id, patch }) => {
    try {
      const state = store.saveState(board_id, patch);
      if (!state) return errorResult("Board not found");
      return {
        content: [{ type: "text", text: "saved" }],
        structuredContent: { ok: true, state },
      };
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

registerAppTool(
  server,
  "app_restore_version",
  {
    title: "Restore board version (app only)",
    inputSchema: {
      board_id: z.string(),
      version: z.number().int().positive(),
    },
    _meta: APP_ONLY,
  },
  async ({ board_id, version }) => {
    try {
      const saved = store.restoreVersion(board_id, version);
      if (!saved) return errorResult("Version not found");
      return {
        content: [{ type: "text", text: `restored v${version}` }],
        structuredContent: {
          mode: "board",
          board: saved.board,
          state: saved.state,
          serverVersion: APP_VERSION,
        },
      };
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

registerAppTool(
  server,
  "app_delete_board",
  {
    title: "Delete board (app only)",
    inputSchema: {
      board_id: z.string(),
    },
    _meta: APP_ONLY,
  },
  async ({ board_id }) => {
    try {
      const deleted = store.remove(board_id);
      return {
        content: [{ type: "text", text: deleted ? "deleted" : "not found" }],
        structuredContent: { deleted, boards: store.list() },
      };
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

registerAppTool(
  server,
  "app_import_board",
  {
    title: "Import board from JSON (app only)",
    inputSchema: {
      payload: z.string(),
      version_note: z.string().max(200).optional(),
    },
    _meta: APP_ONLY,
  },
  async ({ payload, version_note }) => {
    try {
      const { candidate, rawState } = parseImportPayload(payload);
      const check = validateBoard(candidate, { allowLocalImages: false });
      if (!check.valid) {
        return errorResult(`导入看板校验失败：\n- ${check.errors.join("\n- ")}`);
      }
      const cleanTitle = candidate.title.trim();
      const cleanSubtitle = typeof candidate.subtitle === "string" ? candidate.subtitle.trim() : "";
      const cleanState = sanitizeImportedState(rawState);
      const cleanBlocks = stripUnsafeKeys(candidate.blocks, 0);
      const cleanControls = candidate.controls ? stripUnsafeKeys(candidate.controls, 0) : null;
      const cleanPresets = Array.isArray(candidate.presets) ? stripUnsafeKeys(candidate.presets, 0) : null;
      const cleanNote = String(version_note || "从 JSON 导入").slice(0, 200);

      const previewBytes = estimateBoardPayloadBytes(
        {
          id: "x".repeat(32),
          title: cleanTitle,
          subtitle: cleanSubtitle,
          note: cleanNote,
          controls: cleanControls,
          presets: cleanPresets,
          blocks: cleanBlocks,
          versions: [{ version: 1, savedAt: new Date().toISOString(), note: cleanNote, blockCount: countBlocks(cleanBlocks) }],
        },
        cleanState
      );
      if (previewBytes > MAX_PAYLOAD_BYTES) {
        return errorResult(
          `导入看板体积过大（约 ${Math.round(previewBytes / 1024)} KB > 920 KB 安全阈值），未写入磁盘。`
        );
      }

      const saved = store.save({
        title: cleanTitle,
        subtitle: cleanSubtitle,
        controls: cleanControls,
        presets: cleanPresets,
        blocks: cleanBlocks,
        version_note: cleanNote,
        initialState: cleanState,
      });
      return {
        content: [{ type: "text", text: `imported ${saved.board.id}` }],
        structuredContent: {
          mode: "board",
          board: saved.board,
          state: saved.state,
          serverVersion: APP_VERSION,
        },
      };
    } catch (err) {
      return errorResult(String(err.message || err));
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[antigravity-interactive-slider] MCP server started (dataDir=${dataDir})`);
}

main().catch((err) => {
  console.error("[antigravity-interactive-slider] Fatal:", err);
  process.exit(1);
});
