import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { APP_VERSION, getGuideText, validateBoard } from "../src/shared/catalog.mjs";
import { boardToMarkdown, tableToCsv } from "../src/shared/exportMd.mjs";
import { evalFormula } from "../src/shared/formula.mjs";
import { resolveBoardImages, resolveLocalImage } from "../src/server/media.mjs";
import { BoardStore } from "../src/server/store.mjs";
import { h } from "../src/ui/dom.mjs";
import { niceFmt } from "../src/ui/charts.mjs";
import { evaluateDynamic } from "../src/shared/reactive.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

test("safe formula evaluator handles arithmetic, finance helpers, and blocks injection", () => {
  assert.equal(evalFormula("2 + 3 * 4"), 14);
  assert.equal(evalFormula("round(pmt(0.05/12, 12, 12000), 2)"), 1027.29);
  assert.equal(Math.round(evalFormula("fv(rate/100/12, i, monthly)", { rate: 0, i: 6, monthly: 500 })), 3000);
  assert.equal(evalFormula("clamp(150, 0, 100)"), 100);
  assert.throws(() => evalFormula("process.exit(1)"));
  assert.throws(() => evalFormula("constructor()"));
});

test("catalog validation and guide lookup", () => {
  const menu = getGuideText([]);
  assert.match(menu, /calculator/);
  assert.match(getGuideText(["kpis", "checklist"]), /### kpis/);

  const good = validateBoard({
    title: "测试看板",
    blocks: [
      { type: "kpis", items: [{ label: "预算", value: "2000" }] },
      { type: "section", title: "细节", blocks: [{ type: "text", body: "ok" }] },
    ],
  });
  assert.equal(good.valid, true);

  const bad = validateBoard({ title: "", blocks: [{ type: "unknown_widget" }] });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);
});

test("store versions, persists state, prevents traversal, and exports markdown/csv", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-interactive-slider-test-"));
  try {
    const store = new BoardStore(tmp);
    const v1 = store.save({
      title: "月预算",
      board_id: "../evil/id",
      controls: { inputs: [{ key: "food", label: "餐费", min: 20, max: 50, value: 35 }] },
      presets: [{ label: "省钱", values: { food: 28 } }],
      blocks: [
        { type: "checklist", id: "ck1", title: "待办", items: [{ id: "a", text: "交房租", done: false }] },
        { type: "table", title: "开销", columns: [{ key: "name", label: "项目" }, { key: "cost", label: "金额" }], rows: [{ name: "餐费", cost: 900 }] },
      ],
    });
    assert.ok(!v1.board.id.includes(".."));
    assert.equal(v1.board.version, 1);
    assert.equal(v1.board.presets[0].label, "省钱");
    assert.equal(v1.board.controls.inputs[0].key, "food");

    const state = store.saveState(v1.board.id, { checklists: { ck1: { a: "done" } } });
    assert.equal(state.checklists.ck1.a, "done");

    const v2 = store.save({
      board_id: v1.board.id,
      title: "月预算 v2",
      blocks: [{ type: "text", body: "updated" }],
    });
    assert.equal(v2.board.version, 2);
    assert.equal(v2.state.checklists.ck1.a, "done");

    const restored = store.restoreVersion(v1.board.id, 1);
    assert.equal(restored.board.version, 3);
    assert.equal(restored.board.blocks[0].type, "checklist");

    const md = boardToMarkdown(restored.board, restored.state);
    assert.match(md, /- \[x\] 交房租/);
    const csv = tableToCsv(restored.board.blocks[1]);
    assert.match(csv, /项目,金额\r\n餐费,900/);

    assert.equal(store.remove(v1.board.id), true);
    assert.equal(store.list().length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("MCP server bundle responds cleanly over stdio (tools, ui resource, persistence)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-interactive-slider-mcp-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist", "server.mjs"), "--data-dir", tmp],
  });
  const client = new Client({ name: "antigravity-interactive-slider-test-client", version: "0.1.0" }, {});
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    for (const req of ["genui_guide", "genui_show", "genui_boards", "genui_get_board", "app_save_state", "app_restore_version", "app_delete_board"]) {
      assert.ok(names.includes(req), `Missing tool: ${req}`);
    }

    const resList = await client.listResources();
    const appRes = resList.resources.find((r) => r.uri === "ui://antigravity-interactive-slider/app.html");
    assert.ok(appRes, "Missing ui://antigravity-interactive-slider/app.html resource");
    assert.equal(appRes.mimeType, "text/html;profile=mcp-app");

    const htmlRes = await client.readResource({ uri: "ui://antigravity-interactive-slider/app.html" });
    const html = htmlRes.contents[0].text;
    assert.match(html, /<!doctype html>/i);
    assert.ok(html.length > 5000 && html.length < 10 * 1024 * 1024);
    assert.ok(!/https?:\/\/cdn\.|unpkg\.com|googleapis\.com/i.test(html), "Bundle must have zero external CDN refs");

    const showRes = await client.callTool({
      name: "genui_show",
      arguments: {
        title: "E2E 看板",
        blocks: [
          { type: "kpis", items: [{ label: "完成率", value: "80%" }] },
          { type: "checklist", id: "e2e-chk", items: [{ id: "t1", text: "验证 MCP App", done: false }] },
        ],
      },
    });
    assert.ok(!showRes.isError);
    assert.equal(showRes.structuredContent.serverVersion, APP_VERSION);
    const boardId = showRes.structuredContent.board.id;
    assert.ok(boardId);

    const saveRes = await client.callTool({
      name: "app_save_state",
      arguments: { board_id: boardId, patch: { checklists: { "e2e-chk": { t1: "done" } } } },
    });
    assert.equal(saveRes.structuredContent.state.checklists["e2e-chk"].t1, "done");

    const libRes = await client.callTool({ name: "genui_boards", arguments: {} });
    assert.equal(libRes.structuredContent.mode, "library");
    assert.equal(libRes.structuredContent.boards.length, 1);

    const badRes = await client.callTool({
      name: "genui_show",
      arguments: { title: "坏看板", blocks: [{ type: "nope" }] },
    });
    assert.equal(badRes.isError, true);

    await client.callTool({ name: "app_delete_board", arguments: { board_id: boardId } });
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v0.3 image validation, safe resolver, and markdown export", () => {
  // 1. Catalog image protocol validation
  const okBoard = validateBoard({
    title: "带图测试",
    blocks: [
      { type: "callout", title: "肖像", body: "说明", image: "https://example.com/a.jpg" },
      { type: "text", body: "base64", image: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=" },
      { type: "timeline", groups: [{ label: "阶段", items: [{ title: "节点", image: "file:///C:/tmp/a.png" }] }] },
    ],
  });
  assert.equal(okBoard.valid, true);

  const badImgBoard = validateBoard({
    title: "坏图测试",
    blocks: [
      { type: "callout", body: "svg", image: "data:image/svg+xml;base64,PHN2Zz4=" },
      { type: "callout", body: "http", image: "http://example.com/a.png" },
      { type: "list", items: [{ title: "js", image: "javascript:alert(1)" }] },
    ],
  });
  assert.equal(badImgBoard.valid, false);
  assert.equal(badImgBoard.errors.length, 3);

  // 2. Media resolver allowlist, magic-byte check, and size limit
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-interactive-slider-media-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-interactive-slider-out-"));
  try {
    const assetsDir = path.join(tmpData, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    // Minimal valid 1x1 PNG bytes
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const validPng = path.join(assetsDir, "ok.png");
    fs.writeFileSync(validPng, pngBytes);
    const resolved = resolveLocalImage(validPng, tmpData, "test");
    assert.match(resolved, /^data:image\/png;base64,/);

    // Block path outside allowlist
    const outsidePng = path.join(outside, "secret.png");
    fs.writeFileSync(outsidePng, pngBytes);
    assert.throws(() => resolveLocalImage(outsidePng, tmpData, "out"), /安全限制/);

    // Block disguised non-image file
    const fakePng = path.join(assetsDir, "fake.png");
    fs.writeFileSync(fakePng, Buffer.from("not actually a png file"));
    assert.throws(() => resolveLocalImage(fakePng, tmpData, "fake"), /魔数校验/);

    // Block SVG extension
    const badSvg = path.join(assetsDir, "xss.svg");
    fs.writeFileSync(badSvg, "<svg></svg>");
    assert.throws(() => resolveLocalImage(badSvg, tmpData, "svg"), /不支持的图片格式/);

    // Block oversized image (> 512 KB)
    const bigPng = path.join(assetsDir, "big.png");
    fs.writeFileSync(bigPng, Buffer.concat([pngBytes, Buffer.alloc(600 * 1024)]));
    assert.throws(() => resolveLocalImage(bigPng, tmpData, "big"), /图片过大/);

    // Recursive resolution across tabs + timeline
    const blocks = resolveBoardImages([
      {
        type: "tabs",
        tabs: [
          {
            label: "T",
            blocks: [{ type: "timeline", groups: [{ label: "G", items: [{ title: "Item", image: `file:///${validPng.replace(/\\/g, "/")}` }] }] }],
          },
        ],
      },
    ], tmpData);
    assert.match(blocks[0].tabs[0].blocks[0].groups[0].items[0].image, /^data:image\/png;base64,/);
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }

  // 3. Markdown export preserves specs/meta and avoids dumping raw base64
  const md = boardToMarkdown({
    title: "人物卡",
    blocks: [
      {
        type: "callout",
        title: "主角",
        body: "简介",
        image: "data:image/webp;base64,AAAA",
        imageCaption: "肖像",
        specs: [{ label: "战队", value: "T1" }],
      },
      {
        type: "timeline",
        groups: [{ label: "阶段", items: [{ time: "2025", title: "夺冠", tag: "3:2", meta: "加里奥", image: "data:image/webp;base64,BBBB", imageCaption: "赛后" }] }],
      },
    ],
  });
  assert.match(md, /- \*\*战队\*\*：T1/);
  assert.match(md, /\[肖像：已内嵌于看板\]/);
  assert.match(md, /`3:2` `加里奥`/);
  assert.ok(!md.includes("data:image/webp;base64,AAAA"), "Must not dump raw base64 into Markdown");
});

test("h() sets CSS custom properties via setProperty while assigning regular styles", () => {
  const prevDoc = globalThis.document;
  const setCalls = [];
  globalThis.document = {
    createElement: (tag) => ({
      tag,
      style: {
        setProperty(name, value) {
          setCalls.push([name, value]);
        },
      },
      appendChild() {},
      setAttribute() {},
      addEventListener() {},
    }),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
  };
  try {
    const el = h("div", { style: { "--cols": "3", gap: "12px", "--empty": null } });
    assert.deepEqual(setCalls, [["--cols", "3"]]);
    assert.equal(el.style.gap, "12px");
    assert.equal(el.style["--cols"], undefined);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("v0.4 formula supports comparisons and if(), and niceFmt prefixes currency symbols", () => {
  assert.equal(evalFormula("if(income - spend >= 500, 1, 0)", { income: 2000, spend: 1340 }), 1);
  assert.equal(evalFormula("if(savings < 0, 0, savings)", { savings: -120 }), 0);
  assert.equal(evalFormula("if(x == 10, 100, if(x != 5, 50, 0))", { x: 10 }), 100);
  assert.equal(evalFormula("if(x <= 5, 1, 2)", { x: 5 }), 1);
  assert.equal(evalFormula("if(x > 5, 1, 2)", { x: 5 }), 2);
  assert.equal(evaluateDynamic("=if(a > b, a, b)", { a: 600, b: 500 }), 600);
  assert.throws(() => evalFormula("if(1, process.exit(1), 0)"));

  assert.equal(niceFmt(960, "¥"), "¥960");
  assert.equal(niceFmt(-200, "¥"), "-¥200");
  assert.equal(niceFmt(12000, "$"), "$1.2万");
  assert.equal(niceFmt(48, "%"), "48%");
  assert.equal(niceFmt(6.5, "h"), "6.5h");
  assert.equal(niceFmt(null, "¥"), "—");
});
