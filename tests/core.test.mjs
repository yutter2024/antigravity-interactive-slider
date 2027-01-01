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
import { pruneDiskCache, resolveBoardImages, resolveBoardImagesAsync, resolveLocalImage } from "../src/server/media.mjs";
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
    assert.equal(showRes.structuredContent.boards, undefined, "Inline genui_show must omit redundant boards list");
    assert.equal(htmlRes.contents[0]._meta?.["com.google.antigravity/ui"]?.scrollable, false);
    const boardsTool = tools.tools.find((t) => t.name === "genui_boards");
    assert.match(boardsTool.description, /仅限打开看板库/);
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

test("v0.5 store index rebuilds cleanly and resolveBoardImagesAsync compresses & caches", async () => {
  // 1. Store _index.json sync & rebuild
  const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v05-store-"));
  try {
    const store = new BoardStore(tmpStore);
    const s1 = store.save({ title: "A", blocks: [{ type: "text", body: "1" }] });
    store.save({ title: "B", blocks: [{ type: "text", body: "2" }] });
    const indexPath = path.join(tmpStore, "boards", "_index.json");
    assert.ok(fs.existsSync(indexPath));
    assert.equal(store.list().length, 2);
    // Simulate missing index file -> must rebuild transparently
    fs.unlinkSync(indexPath);
    assert.equal(store.list().length, 2);
    assert.ok(fs.existsSync(indexPath));
    store.remove(s1.board.id);
    assert.equal(store.list().length, 1);
  } finally {
    fs.rmSync(tmpStore, { recursive: true, force: true });
  }

  // 2. Batch WebP compression + SHA-256 cache hit (via Pillow when installed)
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v05-media-"));
  try {
    const assetsDir = path.join(tmpData, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    // Generate a real 900x900 noisy PNG (~hundreds of KB) using Node zlib-free fallback: use python PIL if present
    const { execFileSync } = await import("node:child_process");
    const bigPng = path.join(assetsDir, "big-noisy.png");
    let hasPil = false;
    try {
      execFileSync("python", [
        "-c",
        `import os, sys; from PIL import Image; im = Image.frombytes('RGB', (900, 900), os.urandom(900*900*3)); im.save(sys.argv[1], 'PNG')`,
        bigPng,
      ], { timeout: 10000 });
      hasPil = fs.existsSync(bigPng);
    } catch {
      hasPil = false;
    }
    if (hasPil) {
      const rawSize = fs.statSync(bigPng).size;
      const first = await resolveBoardImagesAsync(
        [{ type: "callout", body: "hero", image: `file:///${bigPng.replace(/\\/g, "/")}` }],
        tmpData
      );
      assert.match(first.blocks[0].image, /^data:image\/webp;base64,/);
      assert.equal(first.stats.compressed, 1);
      assert.ok(first.stats.outBytes < rawSize, `Expected compressed < raw (${first.stats.outBytes} vs ${rawSize})`);

      const second = await resolveBoardImagesAsync(
        [{ type: "callout", body: "hero", image: `file:///${bigPng.replace(/\\/g, "/")}` }],
        tmpData
      );
      assert.equal(second.stats.cached, 1);
      assert.equal(second.blocks[0].image, first.blocks[0].image);
    }
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test("v0.5.1 pre-save payload limit blocks oversized board without persisting", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v051-cap-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist", "server.mjs"), "--data-dir", tmp],
  });
  const client = new Client({ name: "ais-v051-cap-client", version: "0.1.0" }, {});
  try {
    await client.connect(transport);
    const hugeRes = await client.callTool({
      name: "genui_show",
      arguments: {
        title: "超限看板",
        board_id: "too-big",
        blocks: [{ type: "text", body: "x".repeat(950 * 1024) }],
      },
    });
    assert.equal(hugeRes.isError, true);
    assert.match(hugeRes.content[0].text, /920 KB/);
    const listRes = await client.callTool({ name: "genui_list_boards", arguments: {} });
    assert.match(listRes.content[0].text, /暂无已保存看板/);
    assert.equal(fs.existsSync(path.join(tmp, "boards", "too-big.json")), false);
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v0.5.1 exportMd and tableToCsv evaluate reactive formulas, rules, and interpolation", () => {
  const board = {
    title: "响应式导出测试",
    controls: {
      inputs: [
        { key: "income", label: "收入", value: 2000 },
        { key: "food", label: "餐饮", value: 900 },
      ],
    },
    blocks: [
      {
        type: "callout",
        title: "默认标题",
        body: "默认文案",
        rules: [
          { when: "income - food >= 1000", title: "健康", body: "可存 {{income - food | currency}}" },
        ],
      },
      {
        type: "kpis",
        items: [{ label: "结余", value: "=income - food", format: "currency", deltaTpl: "占比 {{round((income - food)/income*100, 0) | percent}}" }],
      },
      {
        type: "table",
        title: "明细",
        columns: [{ key: "name", label: "项目" }, { key: "cost", label: "金额" }],
        rows: [{ name: "餐饮", cost: "=food" }, { name: "结余", cost: "=income - food" }],
      },
      {
        type: "progress",
        title: "目标",
        items: [{ label: "储蓄", value: "=income - food", max: 1200, unit: "元" }],
      },
      {
        type: "chart",
        title: "分配",
        kind: "donut",
        unit: "¥",
        items: [{ label: "餐饮", value: "=food" }, { label: "结余", value: "=income - food" }],
      },
      {
        type: "chart",
        title: "累计",
        kind: "line",
        steps: 3,
        xPrefix: "M",
        unit: "¥",
        series: [{ name: "累计", formula: "(income - food) * i" }],
      },
    ],
  };
  const state = { calcs: { __board__: { income: 2400, food: 1000 } } };
  const md = boardToMarkdown(board, state);
  assert.match(md, /\*\*健康\*\*：可存 ¥1,400/);
  assert.match(md, /¥1,400 \(占比 58%\)/);
  assert.match(md, /\| 结余 \| 1400 \|/);
  assert.match(md, /\*\*储蓄\*\*：1400元 \/ 1200元 \(117%\)/);
  assert.match(md, /- 餐饮: ¥1,000/);
  assert.match(md, /\| M3 \| 4200 \|/);
  assert.ok(!md.includes("=income - food"), "Must not leak raw formulas into Markdown");

  const csv = tableToCsv(board.blocks[2], { income: 2400, food: 1000 });
  assert.match(csv, /项目,金额\r\n餐饮,1000\r\n结余,1400/);
});

test("v0.6.0 tableToCsv neutralizes formula injection while preserving negative numbers", () => {
  const csv = tableToCsv({
    columns: [{ key: "a", label: "A" }, { key: "b", label: "B" }],
    rows: [
      { a: "=SUM(A1:A2)", b: -200 },
      { a: "+cmd|' /C calc'!A0", b: "-12.5" },
      { a: "@SUM(1+1)", b: "-1+1" },
      { a: "\t=1+1", b: "normal" },
    ],
  });
  assert.match(csv, /'=SUM\(A1:A2\),-200/);
  assert.match(csv, /'\+cmd\|' \/C calc'!A0,-12\.5/);
  assert.match(csv, /'@SUM\(1\+1\),'-1\+1/);
  assert.match(csv, /'\t=1\+1,normal/);
});

test("v0.6.0 pruneDiskCache evicts oldest cached webp files by count and byte limits", () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v060-lru-"));
  try {
    const dir = path.join(tmpData, "media-cache");
    fs.mkdirSync(dir, { recursive: true });
    const base = Date.now() - 10_000;
    for (let i = 0; i < 4; i++) {
      const f = path.join(dir, `img-${i}.webp`);
      fs.writeFileSync(f, Buffer.alloc(100, i));
      const t = new Date(base + i * 1000);
      fs.utimesSync(f, t, t);
    }
    const r1 = pruneDiskCache(tmpData, { maxFiles: 3, maxBytes: 10_000 });
    assert.equal(r1.removed, 1);
    assert.equal(r1.remaining, 3);
    assert.equal(fs.existsSync(path.join(dir, "img-0.webp")), false);
    assert.equal(fs.existsSync(path.join(dir, "img-3.webp")), true);

    const r2 = pruneDiskCache(tmpData, { maxFiles: 10, maxBytes: 200 });
    assert.equal(r2.removed, 1);
    assert.equal(r2.totalBytes, 200);
    assert.equal(fs.existsSync(path.join(dir, "img-1.webp")), false);
    assert.equal(fs.existsSync(path.join(dir, "img-2.webp")), true);
    assert.equal(fs.existsSync(path.join(dir, "img-3.webp")), true);
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test("v0.7.0 store.saveState skips rewriting _index.json and preserves null flip resets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v070-store-"));
  try {
    const store = new BoardStore(tmp);
    const created = store.save({
      title: "索引跳过测试",
      blocks: [{ type: "flip", id: "f1", items: [{ id: "w1", front: "apple", back: "苹果" }] }],
    });
    const indexPath = path.join(tmp, "boards", "_index.json");
    assert.equal(fs.existsSync(indexPath), true);
    const beforeRaw = fs.readFileSync(indexPath, "utf-8");
    const beforeStat = fs.statSync(indexPath);

    const s1 = store.saveState(created.board.id, { flips: { f1: { w1: "known" } } });
    assert.equal(s1.flips.f1.w1, "known");
    const afterRaw = fs.readFileSync(indexPath, "utf-8");
    const afterStat = fs.statSync(indexPath);
    assert.equal(afterRaw, beforeRaw, "_index.json content must not change on saveState");
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs, "_index.json mtime must not change on saveState");

    const s2 = store.saveState(created.board.id, { flips: { f1: { w1: null } } });
    assert.equal(s2.flips.f1.w1, null);
    const reloaded = store.get(created.board.id);
    assert.notEqual(reloaded.state.flips.f1.w1, "known");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v0.8.0 writeAtomic cleans up .tmp on failure and ignores prototype keys in saveState", async () => {
  const mod = await import("../src/server/store.mjs");
  assert.equal(typeof mod.writeAtomic, "function", "writeAtomic must be exported");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v080-atomic-"));
  try {
    const okPath = path.join(tmp, "ok.json");
    mod.writeAtomic(okPath, { ok: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(okPath, "utf-8")), { ok: true });
    assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.endsWith(".tmp")), []);

    const dirTarget = path.join(tmp, "is-a-dir");
    fs.mkdirSync(dirTarget);
    assert.throws(() => mod.writeAtomic(dirTarget, { fail: true }));
    assert.deepEqual(
      fs.readdirSync(tmp).filter((f) => f.endsWith(".tmp")),
      [],
      "writeAtomic must remove leftover .tmp file when rename fails"
    );

    const store = new mod.BoardStore(tmp);
    const created = store.save({ title: "防污染", blocks: [{ type: "text", body: "hi" }] });
    const malicious = JSON.parse('{"calcs":{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad2":1},"__board__":{"a":2,"nested":{"__proto__":{"deep":1},"ok":3}}}}');
    const s = store.saveState(created.board.id, malicious);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(s.calcs, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(s.calcs, "constructor"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(s.calcs, "prototype"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(s.calcs.__board__.nested, "__proto__"), false);
    assert.equal(s.calcs.__board__.a, 2);
    assert.equal(s.calcs.__board__.nested.ok, 3);

    let deep = { leaf: true };
    for (let i = 0; i < 18; i++) deep = { next: deep };
    assert.throws(() => mod.stripUnsafeKeys(deep), /嵌套层级过深/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v0.8.0 validateBoard handles null controls/presets and blocks local images on import", () => {
  const withNulls = validateBoard({
    title: "含 null 字段",
    controls: null,
    presets: null,
    blocks: [{ type: "text", body: "ok" }],
  });
  assert.equal(withNulls.valid, true, withNulls.errors.join("; "));

  for (const img of ["file:///C:/secret.png", "C:\\secret.png", "/etc/passwd"]) {
    const blocked = validateBoard(
      { title: "本地图", blocks: [{ type: "text", body: "x", image: img }] },
      { allowLocalImages: false }
    );
    assert.equal(blocked.valid, false, `Must block local image: ${img}`);
  }

  const nestedBlocked = validateBoard(
    {
      title: "嵌套图",
      blocks: [{ type: "tabs", tabs: [{ label: "T", blocks: [{ type: "timeline", groups: [{ label: "G", items: [{ title: "X", image: "file:///C:/a.png" }] }] }] }] }],
    },
    { allowLocalImages: false }
  );
  assert.equal(nestedBlocked.valid, false, "Must block local image nested in tabs/timeline");

  const allowed = validateBoard(
    {
      title: "安全图",
      blocks: [
        { type: "text", body: "a", image: "data:image/png;base64,iVBORw0KGgo=" },
        { type: "text", body: "b", image: "https://example.com/a.png" },
      ],
    },
    { allowLocalImages: false }
  );
  assert.equal(allowed.valid, true, allowed.errors.join("; "));
});

test("v0.8.0 starter templates all pass strict validateBoard", async () => {
  const { STARTER_TEMPLATES } = await import("../src/shared/templates.mjs");
  assert.ok(Array.isArray(STARTER_TEMPLATES) && STARTER_TEMPLATES.length >= 3);
  for (const tpl of STARTER_TEMPLATES) {
    assert.ok(tpl.id && tpl.name && tpl.desc);
    const check = validateBoard(tpl.board, { allowLocalImages: false });
    assert.equal(check.valid, true, `Template ${tpl.id} invalid: ${check.errors.join("; ")}`);
  }
});

test("v0.8.0 MCP app_import_board handles wrapper/raw JSON, state import, and rejects unsafe or oversized payloads", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ais-v080-import-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist", "server.mjs"), "--data-dir", tmp],
  });
  const client = new Client({ name: "ais-v080-test-client", version: "0.8.0" }, {});
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some((t) => t.name === "app_import_board"), "Missing app_import_board tool");

    const rawBoard = {
      title: "原始看板导入",
      subtitle: "raw json",
      controls: null,
      presets: null,
      blocks: [{ type: "checklist", id: "c1", items: [{ id: "i1", text: "测试", done: false }] }],
    };
    const r1 = await client.callTool({
      name: "app_import_board",
      arguments: { payload: "\uFEFF" + JSON.stringify(rawBoard) },
    });
    assert.ok(!r1.isError, r1.content?.[0]?.text);
    const id1 = r1.structuredContent.board.id;
    assert.equal(r1.structuredContent.board.title, "原始看板导入");

    const wrapped = {
      schema: "antigravity-interactive-slider-board",
      schemaVersion: 1,
      board: {
        id: id1,
        title: "导出包导入",
        subtitle: "wrapped json",
        blocks: [{ type: "checklist", id: "c1", items: [{ id: "i1", text: "测试", done: false }] }],
      },
      state: JSON.parse('{"checklists":{"c1":{"i1":"done"}},"evil":{"bad":1},"calcs":{"__proto__":{"polluted":true},"__board__":{"x":5}}}'),
    };
    const r2 = await client.callTool({
      name: "app_import_board",
      arguments: { payload: JSON.stringify(wrapped) },
    });
    assert.ok(!r2.isError, r2.content?.[0]?.text);
    assert.notEqual(r2.structuredContent.board.id, id1, "Import must always create a new board id");
    assert.equal(r2.structuredContent.state.checklists.c1.i1, "done");
    assert.equal(r2.structuredContent.state.calcs.__board__.x, 5);
    assert.equal(r2.structuredContent.state.evil, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(r2.structuredContent.state.calcs, "__proto__"), false);

    const badLocal = await client.callTool({
      name: "app_import_board",
      arguments: { payload: JSON.stringify({ title: "偷读", blocks: [{ type: "text", body: "x", image: "file:///C:/Windows/win.ini" }] }) },
    });
    assert.equal(badLocal.isError, true);

    const tooBig = await client.callTool({
      name: "app_import_board",
      arguments: { payload: JSON.stringify({ title: "超大", blocks: [{ type: "text", body: "x".repeat(940 * 1024) }] }) },
    });
    assert.equal(tooBig.isError, true);
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
