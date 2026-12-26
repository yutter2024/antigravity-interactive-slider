/**
 * Block renderers for antigravity-interactive-slider v0.2.
 * Supports reactive "=expr" bindings across KPIs, callouts, charts, progress, and tables
 * using safe evalFormula() — updating in place at 60fps without rebuilding sliders.
 */
import { tableToCsv } from "../shared/exportMd.mjs";
import { evalFormula, formatValue } from "../shared/formula.mjs";
import { checkCondition, evaluateDynamic, formatDynamic, interpolate } from "../shared/reactive.mjs";
import { renderChartBlock, renderSparkline } from "./charts.mjs";
import { downloadText, h, makeLink, makeSafeImg, safeImageSrc, svgEl, toast } from "./dom.mjs";

function blockKey(block, path) {
  return block.id || `b-${path}`;
}

function hasExpr(val) {
  return typeof val === "string" && val.startsWith("=");
}

export function createSliderControl(inp, value, onChange) {
  const min = Number(inp.min ?? 0);
  const max = Number(inp.max ?? 100);
  const step = Number(inp.step ?? 1);
  let cur = Number(value ?? min);

  const slider = h("input", { class: "slider", type: "range", min, max, step, value: cur });
  const editInp = h("input", { class: "val-edit-inp", type: "number", min, max, step, value: cur });
  const valWrap = h("span", { class: "val-edit", title: "点击可直接输入精确数值" }, editInp, inp.unit ? h("span", { style: { color: "var(--fg-dim)", fontWeight: 500 } }, inp.unit) : null);

  function syncUi(v, emit = true) {
    const clamped = Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
    cur = clamped;
    slider.value = String(clamped);
    editInp.value = String(clamped);
    const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
    slider.style.setProperty("--pct", `${pct.toFixed(1)}%`);
    if (emit) onChange(clamped);
  }

  slider.addEventListener("input", (e) => syncUi(Number(e.target.value), true));
  editInp.addEventListener("change", (e) => syncUi(Number(e.target.value), true));
  editInp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      syncUi(Number(e.target.value), true);
      editInp.blur();
    }
  });
  syncUi(cur, false);

  const el = h("div", { class: "calc-inp" },
    h("div", { class: "calc-inp-head" }, h("span", { style: { fontWeight: 550 } }, inp.label), valWrap),
    slider
  );
  return { el, setValue: (v) => syncUi(Number(v), false) };
}

function renderKpis(block, _path, ctx) {
  const items = block.items || [];
  const style = block.columns ? { gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, block.columns))}, minmax(0, 1fr))` } : null;
  const grid = h("div", { class: "kpi-grid", style });

  function draw() {
    const vars = ctx.vars || {};
    const defaults = ctx.defaults || {};
    grid.replaceChildren(
      ...items.map((it) => {
        const dynVal = hasExpr(it.value);
        const rawVal = evaluateDynamic(it.value, vars, 0);
        const displayVal = dynVal ? formatDynamic(rawVal, it.format || "number", it.currency || "¥") : (it.value ?? "—");
        let toneCls = "";
        if (it.thresholds && typeof rawVal === "number") {
          if (it.thresholds.dangerBelow !== undefined && rawVal < it.thresholds.dangerBelow) toneCls = "kpi-tone-err";
          else if (it.thresholds.warnBelow !== undefined && rawVal < it.thresholds.warnBelow) toneCls = "kpi-tone-warn";
          else if (it.thresholds.okAt !== undefined && rawVal >= it.thresholds.okAt) toneCls = "kpi-tone-ok";
        }
        let deltaText = it.delta || "";
        let trend = it.trend || (String(deltaText).startsWith("-") ? "down" : String(deltaText).startsWith("+") ? "up" : "flat");
        if (it.deltaTpl) {
          deltaText = interpolate(it.deltaTpl, vars);
        } else if (dynVal && it.showDiff !== false && Object.keys(defaults).length && typeof rawVal === "number") {
          const baseVal = evaluateDynamic(it.value, defaults, rawVal);
          const diff = rawVal - baseVal;
          if (Math.abs(diff) >= 0.01) {
            const fmtDiff = formatValue(Math.abs(diff), it.format || "number", it.currency || "¥");
            deltaText = `${diff > 0 ? "+" : "-"}${fmtDiff} 较默认`;
            trend = diff > 0 ? "up" : "down";
          }
        }
        const spark = Array.isArray(it.spark) ? renderSparkline(it.spark, trend === "down" ? "--err" : trend === "up" ? "--c2" : "--c1") : null;
        return h("div", { class: `kpi ${toneCls}` },
          h("div", { class: "kpi-label" }, it.label || ""),
          h("div", { class: "kpi-val-row" },
            h("div", null, h("span", { class: "kpi-val" }, displayVal), it.unit && !dynVal ? h("span", { class: "kpi-unit" }, it.unit) : null),
            spark
          ),
          h("div", { class: "kpi-foot" },
            deltaText ? h("span", { class: `kpi-delta ${trend}` }, deltaText) : h("span"),
            it.note ? h("span", { class: "card-sub" }, it.note) : null
          )
        );
      })
    );
  }

  draw();
  if (items.some((it) => hasExpr(it.value) || it.deltaTpl)) ctx.registerReactive?.(draw);
  return grid;
}

function renderCallout(block, _path, ctx) {
  const el = h("div", { class: "callout" });
  function draw() {
    const vars = ctx.vars || {};
    let variant = block.variant || "info";
    let title = block.title || "";
    let body = block.body || "";
    if (Array.isArray(block.rules)) {
      for (const r of block.rules) {
        if (checkCondition(r.when, vars)) {
          variant = r.variant || variant;
          title = r.title ?? title;
          body = r.body ?? body;
          break;
        }
      }
    }
    const imgSrc = safeImageSrc(block.image);
    const hasSpecs = Array.isArray(block.specs) && block.specs.length > 0;
    const isAvatar = block.imageShape === "circle";
    el.className = `callout callout-${variant}${imgSrc ? (isAvatar ? " callout-avatar" : " callout-hero") : ""}`;
    const textContent = h("div", { class: "callout-main" },
      title ? h("div", { class: "callout-title" }, interpolate(title, vars)) : null,
      body ? h("div", { class: "callout-body" }, interpolate(body, vars)) : null,
      hasSpecs
        ? h("div", { class: "callout-specs" },
            block.specs.map((sp) =>
              h("div", { class: `callout-spec${sp.wide ? " wide" : ""}` },
                h("span", { class: "callout-spec-k" }, sp.label),
                h("span", { class: "callout-spec-v" }, interpolate(sp.value, vars))
              )
            )
          )
        : null
    );
    if (!imgSrc) {
      el.replaceChildren(textContent);
      return;
    }
    const media = h("div", { class: isAvatar ? "callout-av-wrap" : "callout-media" },
      makeSafeImg(imgSrc, block.imageAlt || title || "image"),
      !isAvatar && (block.imageCaption || block.imageSub)
        ? h("div", { class: "callout-media-cap" },
            block.imageCaption ? h("div", { class: "callout-media-title" }, block.imageCaption) : null,
            block.imageSub ? h("div", { class: "callout-media-sub" }, block.imageSub) : null
          )
        : null
    );
    el.replaceChildren(media, textContent);
  }
  draw();
  if (block.rules?.length || /\{\{/.test(block.body || "") || /\{\{/.test(block.title || "")) {
    ctx.registerReactive?.(draw);
  }
  return el;
}

function renderText(block, _path, ctx) {
  const el = h("div", { style: { fontSize: "13px", color: "var(--fg-muted)" } });
  function draw() {
    const vars = ctx.vars || {};
    const imgSrc = safeImageSrc(block.image);
    el.replaceChildren(
      block.heading ? h("h3", { class: "card-title", style: { marginBottom: "4px", color: "var(--fg)" } }, interpolate(block.heading, vars)) : null,
      imgSrc
        ? h("figure", { class: "genui-figure" },
            makeSafeImg(imgSrc, block.imageAlt || block.heading || "image", { style: block.imageHeight ? { maxHeight: `${Number(block.imageHeight)}px` } : null }),
            block.imageCaption ? h("figcaption", null, block.imageCaption) : null
          )
        : null,
      block.body ? h("p", { style: { margin: 0, whiteSpace: "pre-wrap" } }, interpolate(block.body, vars)) : null
    );
  }
  draw();
  if (/\{\{/.test(block.body || "") || /\{\{/.test(block.heading || "")) ctx.registerReactive?.(draw);
  return el;
}

function resolveChartBlock(block, vars) {
  const resolved = { ...block };
  if (Array.isArray(block.items)) {
    resolved.items = block.items.map((it) => ({
      ...it,
      value: evaluateDynamic(it.value, vars, 0),
    }));
  }
  if (Array.isArray(block.series)) {
    const steps = Number(block.steps) || (block.labels?.length || 12);
    if (!resolved.labels?.length && block.series.some((s) => s.formula)) {
      resolved.labels = Array.from({ length: steps }, (_, t) => `${block.xPrefix || ""}${t + 1}${block.xSuffix || ""}`);
    }
    resolved.series = block.series.map((s) => {
      if (s.formula) {
        const vals = Array.from({ length: steps }, (_, t) => {
          try { return evalFormula(s.formula, { ...vars, i: t + 1, t }); }
          catch { return 0; }
        });
        return { ...s, values: vals };
      }
      if (Array.isArray(s.values)) {
        return { ...s, values: s.values.map((v) => evaluateDynamic(v, vars, v)) };
      }
      return s;
    });
  }
  if (Array.isArray(block.refLines)) {
    resolved.refLines = block.refLines.map((rl) => ({
      ...rl,
      value: evaluateDynamic(rl.value, vars, null),
    }));
  }
  return resolved;
}

function isChartReactive(block) {
  return Boolean(
    block.items?.some((it) => hasExpr(it.value)) ||
    block.series?.some((s) => s.formula || s.values?.some(hasExpr)) ||
    block.refLines?.some((rl) => hasExpr(rl.value))
  );
}

function renderReactiveChart(block, _path, ctx) {
  const slot = h("div", { class: "card-chart-slot" });
  function draw() {
    slot.replaceChildren(renderChartBlock(resolveChartBlock(block, ctx.vars || {})));
  }
  draw();
  if (isChartReactive(block)) ctx.registerReactive?.(draw);
  return slot;
}

function renderTable(block, path, ctx) {
  const key = blockKey(block, path);
  const cols = block.columns || [];
  const rawRows = block.rows || [];
  const pageSize = Math.max(3, Number(block.pageSize) || 10);
  const searchable = block.searchable ?? rawRows.length > 5;
  const selectable = Boolean(block.selectable);
  let query = "";
  let sortCol = null;
  let sortDir = 1;
  let page = 0;
  const savedSel = new Set(ctx.state.selectedRows?.[key] || []);

  const hasDynamic = rawRows.some((r) => cols.some((c) => hasExpr(r[c.key])));

  const searchInput = searchable
    ? h("input", {
        class: "ctrl",
        type: "search",
        placeholder: "搜索...",
        style: { width: "150px" },
        onInput: (e) => { query = e.target.value.trim().toLowerCase(); page = 0; draw(); },
      })
    : null;

  const tblWrap = h("div", { class: "tbl-scroll" });
  const foot = h("div", { class: "tbl-foot" });
  const selBtn = selectable
    ? h("button", {
        class: "btn btn-primary btn-sm hidden",
        onClick: async () => {
          const allRows = getResolvedRows();
          const picked = allRows.filter((_, idx) => savedSel.has(idx));
          if (!picked.length) return;
          const summary = picked.map((r) => cols.map((c) => `${c.label ?? c.key}:${r[c.key] ?? ""}`).join("，")).join("\n");
          await ctx.sendOrCopy(`关于「${block.title || "表格"}」中我选中的 ${picked.length} 项：\n${summary}`);
        },
      }, "发送选中行")
    : null;

  function getResolvedRows() {
    if (!hasDynamic) return rawRows;
    const vars = ctx.vars || {};
    return rawRows.map((r) => {
      const next = { ...r };
      for (const c of cols) {
        if (hasExpr(r[c.key])) next[c.key] = evaluateDynamic(r[c.key], vars, 0);
      }
      return next;
    });
  }

  function fmtCell(col, val, row) {
    if (val === null || val === undefined || val === "") return "—";
    if (col.type === "currency") return formatValue(val, "currency", block.currency || "¥");
    if (col.type === "percent") return formatValue(val, "percent");
    if (col.type === "number") return formatValue(val, "number");
    if (col.type === "badge") return h("span", { class: "badge badge-accent" }, String(val));
    if (col.type === "link") return makeLink(String(row?.linkLabel || val), String(val), ctx);
    return String(val);
  }

  function syncSelBtn() {
    if (selBtn) {
      selBtn.classList.toggle("hidden", savedSel.size === 0);
      selBtn.textContent = ctx.canMessage() ? `发送选中 (${savedSel.size})` : `复制选中 (${savedSel.size})`;
    }
  }

  function persistSel() {
    ctx.patchState("selectedRows", key, [...savedSel]);
    syncSelBtn();
  }

  function draw() {
    const allRows = getResolvedRows();
    const indexed = allRows.map((row, idx) => ({ row, idx }));
    const filtered = query
      ? indexed.filter(({ row }) => cols.some((c) => String(row[c.key] ?? "").toLowerCase().includes(query)))
      : indexed;
    if (sortCol !== null) {
      const col = cols[sortCol];
      filtered.sort((a, b) => {
        const av = a.row[col.key];
        const bv = b.row[col.key];
        const an = Number(av);
        const bn = Number(bv);
        if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * sortDir;
        return String(av ?? "").localeCompare(String(bv ?? ""), "zh-CN") * sortDir;
      });
    }
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    page = Math.min(page, totalPages - 1);
    const slice = filtered.slice(page * pageSize, (page + 1) * pageSize);

    const thead = h("thead", null, h("tr", null,
      selectable ? h("th", { style: { width: "30px" } }) : null,
      cols.map((col, ci) => {
        const arrow = sortCol === ci ? (sortDir > 0 ? " ↑" : " ↓") : "";
        const alignCls = col.align === "right" || ["number", "currency", "percent"].includes(col.type) ? "ta-right num" : col.align === "center" ? "ta-center" : "";
        return h("th", {
          class: alignCls,
          onClick: () => { if (sortCol === ci) sortDir *= -1; else { sortCol = ci; sortDir = 1; } draw(); },
        }, `${col.label ?? col.key}${arrow}`);
      })
    ));

    const tbody = h("tbody", null,
      slice.length
        ? slice.map(({ row, idx }) =>
            h("tr", null,
              selectable
                ? h("td", { class: "ta-center" },
                    h("input", {
                      type: "checkbox",
                      checked: savedSel.has(idx),
                      onChange: (e) => { if (e.target.checked) savedSel.add(idx); else savedSel.delete(idx); persistSel(); },
                    }))
                : null,
              cols.map((col) => {
                const alignCls = col.align === "right" || ["number", "currency", "percent"].includes(col.type) ? "ta-right num" : col.align === "center" ? "ta-center" : "";
                return h("td", { class: alignCls }, fmtCell(col, row[col.key], row));
              })
            )
          )
        : h("tr", null, h("td", { colspan: cols.length + (selectable ? 1 : 0), class: "ta-center", style: { color: "var(--fg-dim)", padding: "18px" } }, "无匹配结果"))
    );

    let tfoot = null;
    if (block.showTotals && filtered.length) {
      tfoot = h("tfoot", null, h("tr", null,
        selectable ? h("td") : null,
        cols.map((col, ci) => {
          if (["number", "currency", "percent"].includes(col.type)) {
            const sum = filtered.reduce((acc, { row }) => acc + (Number(row[col.key]) || 0), 0);
            return h("td", { class: "ta-right num" }, formatValue(sum, col.type, block.currency || "¥"));
          }
          return h("td", null, ci === 0 ? "合计" : "");
        })
      ));
    }

    tblWrap.replaceChildren(h("table", { class: "data-tbl" }, thead, tbody, tfoot));
    foot.replaceChildren(
      h("span", null, `显示 ${slice.length} / ${filtered.length} 条`),
      totalPages > 1
        ? h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
            h("button", { class: "btn btn-sm", disabled: page === 0, onClick: () => { page--; draw(); } }, "上一页"),
            h("span", { class: "num" }, `${page + 1} / ${totalPages}`),
            h("button", { class: "btn btn-sm", disabled: page >= totalPages - 1, onClick: () => { page++; draw(); } }, "下一页")
          )
        : null
    );
    syncSelBtn();
  }

  const csvBtn = h("button", {
    class: "btn btn-ghost btn-sm",
    onClick: () => {
      const csv = tableToCsv({ ...block, rows: getResolvedRows() });
      downloadText(`${(block.title || "table").replace(/\s+/g, "-")}.csv`, "\uFEFF" + csv, "text/csv;charset=utf-8");
      toast("已导出 CSV");
    },
  }, "CSV");

  draw();
  if (hasDynamic) ctx.registerReactive?.(draw);
  return h("div", { class: "card" },
    h("div", { class: "card-head" },
      h("h3", { class: "card-title" }, block.title || "数据表"),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" } }, searchInput, selBtn, csvBtn)
    ),
    tblWrap,
    foot
  );
}

function renderHeatmap(block) {
  const rows = block.rows || [];
  const cols = block.cols || [];
  const vals = block.values || [];
  const nums = vals.flat().filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  const lo = nums.length ? Math.min(...nums) : 0;
  const hi = nums.length ? Math.max(...nums) : 1;
  const span = hi - lo || 1;
  const table = h("table", { class: "hm-table" },
    h("thead", null, h("tr", null, h("th"), cols.map((c) => h("th", { class: "hm-lbl" }, c)))),
    h("tbody", null,
      rows.map((r, ri) =>
        h("tr", null,
          h("td", { class: "hm-lbl" }, r),
          cols.map((_, ci) => {
            const raw = vals[ri]?.[ci];
            if (raw === null || raw === undefined) return h("td", { class: "hm-cell", style: { background: "var(--bg-elev)", color: "var(--fg-dim)" } }, "—");
            const v = Number(raw);
            const pct = Math.round(((v - lo) / span) * 78) + 12;
            return h("td", {
              class: "hm-cell",
              title: `${r} / ${cols[ci]}: ${v}${block.unit || ""}`,
              style: { background: `color-mix(in srgb, var(--accent) ${pct}%, var(--bg-elev))`, color: pct > 55 ? "#fff" : "var(--fg)" },
            }, `${v}${block.unit || ""}`);
          })
        )
      )
    )
  );
  return h("div", { class: "card" }, block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null, h("div", { class: "tbl-scroll" }, table));
}

function renderProgress(block, _path, ctx) {
  const items = block.items || [];
  const reactive = items.some((it) => hasExpr(it.value) || hasExpr(it.max));
  const container = h("div", { class: "card" });

  function draw() {
    const vars = ctx.vars || {};
    if (block.variant === "ring") {
      container.replaceChildren(
        block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
        h("div", { class: "ring-grid" },
          items.map((it) => {
            const max = Math.max(0.01, Number(evaluateDynamic(it.max, vars, 100)));
            const val = Number(evaluateDynamic(it.value, vars, 0));
            const frac = Math.max(0, Math.min(1, val / max));
            const r = 34;
            const c = 2 * Math.PI * r;
            const col = it.color || (frac >= 1 ? "var(--ok)" : "var(--accent)");
            return h("div", { class: "ring-item" },
              svgEl("svg", { viewBox: "0 0 88 88", width: 84, height: 84 },
                svgEl("circle", { cx: 44, cy: 44, r, fill: "none", stroke: "var(--bg-elev)", "stroke-width": 8 }),
                svgEl("circle", { cx: 44, cy: 44, r, fill: "none", stroke: col, "stroke-width": 8, "stroke-linecap": "round", "stroke-dasharray": c.toFixed(1), "stroke-dashoffset": (c * (1 - frac)).toFixed(1), transform: "rotate(-90 44 44)", style: "transition: stroke-dashoffset 0.25s ease" }),
                svgEl("text", { x: 44, y: 49, "text-anchor": "middle", fill: "var(--fg)", "font-size": 14, "font-weight": 720 }, `${Math.round(frac * 100)}%`)
              ),
              h("div", { style: { fontWeight: 600, fontSize: "12.5px" } }, it.label),
              h("div", { class: "card-sub num" }, `${Math.round(val)}${it.unit || ""} / ${Math.round(max)}${it.unit || ""}`)
            );
          })
        )
      );
      return;
    }
    container.replaceChildren(
      block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
      h("div", { class: "prog-list" },
        items.map((it) => {
          const max = Math.max(0.01, Number(evaluateDynamic(it.max, vars, 100)));
          const val = Number(evaluateDynamic(it.value, vars, 0));
          const pct = Math.max(0, Math.min(100, (val / max) * 100));
          const over = val > max;
          const col = over ? "var(--err)" : (it.color || "var(--accent)");
          return h("div", null,
            h("div", { class: "prog-meta" },
              h("span", { style: { fontWeight: 550 } }, it.label),
              h("span", { class: "num", style: { color: over ? "var(--err)" : "var(--fg-muted)", fontWeight: over ? 650 : 500 } }, `${Math.round(val)}${it.unit || ""} / ${Math.round(max)}${it.unit || ""} (${Math.round((val / max) * 100)}%)`)
            ),
            h("div", { class: "prog-track" }, h("div", { class: "prog-fill", style: { width: `${pct}%`, background: col } })),
            it.note ? h("div", { class: "card-sub", style: { marginTop: "3px" } }, it.note) : null
          );
        })
      )
    );
  }

  draw();
  if (reactive) ctx.registerReactive?.(draw);
  return container;
}

function renderStreak(block, path, ctx) {
  const key = blockKey(block, path);
  const days = block.days || [];
  const saved = { ...(ctx.state.streaks?.[key] || {}) };
  const badge = h("span", { class: "badge badge-ok num" });
  const row = h("div", { class: "streak-days" });
  const isDone = (i) => (saved[i] !== undefined ? Boolean(saved[i]) : Boolean(days[i]?.done));
  function updateSummary() {
    let run = 0;
    for (let i = days.length - 1; i >= 0; i--) {
      if (isDone(i)) run++;
      else if (i < days.length - 1) break;
    }
    badge.textContent = `${days.filter((_, i) => isDone(i)).length}/${days.length} · 连续 ${run} 天`;
  }
  days.forEach((d, i) => {
    const btn = h("button", {
      class: `streak-dot ${isDone(i) ? "done" : ""}`,
      onClick: () => {
        saved[i] = !isDone(i);
        btn.classList.toggle("done", saved[i]);
        ctx.patchState("streaks", key, saved);
        updateSummary();
      },
    }, d.label);
    row.appendChild(btn);
  });
  updateSummary();
  return h("div", { class: "card" },
    h("div", { class: "card-head" },
      h("div", null, h("h3", { class: "card-title" }, block.title || "打卡"), block.goal ? h("p", { class: "card-sub" }, block.goal) : null),
      badge
    ),
    row
  );
}

function renderList(block, _path, ctx) {
  return h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
    h("div", { class: "list-items" },
      (block.items || []).map((it, i) => {
        const imgSrc = safeImageSrc(it.image);
        return h("div", { class: "list-row" },
          block.ordered ? h("span", { class: "list-rank num" }, `${i + 1}`) : null,
          imgSrc
            ? makeSafeImg(imgSrc, it.imageAlt || it.title || "image", {
                class: `list-thumb${it.imageShape === "circle" ? " is-circle" : ""}`,
              })
            : null,
          h("div", { class: "list-main" },
            h("div", { class: "list-title" }, it.url ? makeLink(it.title, it.url, ctx) : it.title),
            it.subtitle ? h("div", { class: "list-sub" }, it.subtitle) : null
          ),
          it.badge ? h("span", { class: "badge" }, it.badge) : null,
          it.value !== undefined && it.value !== "" ? h("span", { class: "num", style: { fontWeight: 600 } }, String(it.value)) : null
        );
      })
    )
  );
}

function renderChecklist(block, path, ctx) {
  const key = blockKey(block, path);
  const saved = { ...(ctx.state.checklists?.[key] || {}) };
  const added = Array.isArray(saved._added) ? [...saved._added] : [];
  const badge = h("span", { class: "badge num" });
  const listEl = h("div", { class: "chk-list" });
  const getStatus = (item) => saved[item.id || item.text] ?? (item.done ? "done" : item.status || "todo");
  const allItems = () => [...(block.items || []), ...added];
  const addedIds = () => new Set(added.map((it) => it.id || it.text));

  function draw() {
    const items = allItems();
    const userIds = addedIds();
    const doneCnt = items.filter((it) => getStatus(it) === "done").length;
    badge.textContent = `${doneCnt} / ${items.length} 完成`;
    badge.className = `badge num ${doneCnt === items.length && items.length ? "badge-ok" : "badge-accent"}`;
    listEl.replaceChildren(
      ...items.map((it) => {
        const id = it.id || it.text;
        const st = getStatus(it);
        const isAdded = userIds.has(id);
        const box = h("button", {
          class: `chk-box ${st}`,
          title: "点击切换完成；右键或点右侧 ! 标记阻塞",
          onClick: () => { saved[id] = st === "done" ? "todo" : "done"; ctx.patchState("checklists", key, saved); draw(); },
          onContextmenu: (e) => { e.preventDefault(); saved[id] = st === "blocked" ? "todo" : "blocked"; ctx.patchState("checklists", key, saved); draw(); },
        }, st === "done" ? "✓" : st === "blocked" ? "!" : "");
        const blockBtn = h("button", {
          class: `chk-act-btn${st === "blocked" ? " is-blocked" : ""}`,
          title: st === "blocked" ? "取消阻塞" : "标记为阻塞",
          "aria-label": st === "blocked" ? "取消阻塞" : "标记为阻塞",
          onClick: () => { saved[id] = st === "blocked" ? "todo" : "blocked"; ctx.patchState("checklists", key, saved); draw(); },
        }, "!");
        const delBtn = isAdded
          ? h("button", {
              class: "chk-act-btn is-del",
              title: "删除新增条目",
              "aria-label": "删除新增条目",
              onClick: () => {
                const idx = added.findIndex((x) => (x.id || x.text) === id);
                if (idx >= 0) added.splice(idx, 1);
                saved._added = [...added];
                delete saved[id];
                ctx.patchState("checklists", key, saved);
                draw();
              },
            }, "×")
          : null;
        return h("div", { class: "chk-row" },
          box,
          h("div", { style: { flex: 1, minWidth: 0 } },
            h("div", { class: `chk-text ${st === "done" ? "done" : ""}` }, it.text),
            it.note || it.group || it.owner ? h("div", { class: "list-sub" }, [it.group, it.owner, it.note].filter(Boolean).join(" · ")) : null
          ),
          h("div", { class: "chk-actions" }, blockBtn, delBtn)
        );
      })
    );
  }

  const sendOpenBtn = h("button", {
    class: "btn btn-ghost btn-sm",
    onClick: () => {
      const open = allItems().filter((it) => getStatus(it) !== "done").map((it) => `- ${it.text}`);
      if (!open.length) return toast("已全部完成");
      ctx.sendOrCopy(`关于「${block.title || "清单"}」剩余 ${open.length} 项：\n${open.join("\n")}\n请帮我推进下一步。`);
    },
  }, "发未完成项");

  let addRow = null;
  if (block.allowAdd !== false) {
    const inp = h("input", { class: "ctrl", type: "text", placeholder: "新增一条待办..." });
    const add = () => {
      const text = inp.value.trim();
      if (!text) return;
      added.push({ id: `u-${Date.now()}`, text, done: false });
      saved._added = added;
      inp.value = "";
      ctx.patchState("checklists", key, saved);
      draw();
    };
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
    addRow = h("div", { class: "chk-add" }, inp, h("button", { class: "btn btn-sm", onClick: add }, "添加"));
  }

  draw();
  return h("div", { class: "card" },
    h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title || "待办清单"), h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, badge, sendOpenBtn)),
    listEl,
    addRow
  );
}

function renderTimeline(block) {
  return h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
    (block.groups || []).map((g) =>
      h("div", { class: "tl-group" },
        h("div", { class: "tl-glabel" }, `${g.label}${g.date ? ` · ${g.date}` : ""}`),
        (g.items || []).map((it) => {
          const imgSrc = safeImageSrc(it.image);
          return h("div", { class: `tl-item${imgSrc ? " has-thumb" : ""}` },
            imgSrc
              ? h("div", { class: "tl-thumb-wrap" },
                  makeSafeImg(imgSrc, it.imageAlt || it.title || "image", { class: "tl-thumb" }),
                  it.imageCaption ? h("span", { class: "tl-thumb-cap" }, it.imageCaption) : null
                )
              : null,
            !imgSrc && it.time ? h("div", { class: "tl-time" }, it.time) : null,
            h("div", { class: "tl-content" },
              h("div", { class: "tl-head" },
                imgSrc && it.time ? h("span", { class: "tl-time-inline" }, it.time) : null,
                h("span", { class: "tl-title" }, it.title),
                it.tag ? h("span", { class: "badge" }, it.tag) : null,
                it.meta ? h("span", { class: "badge badge-accent" }, it.meta) : null
              ),
              it.detail ? h("div", { class: "tl-detail" }, it.detail) : null
            )
          );
        })
      )
    )
  );
}

function renderUpnext(block) {
  return h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
    h("div", { class: "upnext-grid" },
      (block.items || []).map((it) =>
        h("div", { class: `upnext-card ${it.status || "normal"}` },
          h("div", { class: "upnext-date" }, it.date, it.tag ? ` · ${it.tag}` : ""),
          h("div", { style: { fontWeight: 600 } }, it.title),
          it.subtitle ? h("div", { class: "list-sub" }, it.subtitle) : null
        )
      )
    )
  );
}

function renderCalendar(block) {
  const byDay = new Map();
  for (const ev of block.events || []) {
    const d = ev.day || "待定";
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(ev);
  }
  return h("div", { class: "card" },
    h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title || "日程"), block.monthLabel ? h("span", { class: "badge" }, block.monthLabel) : null),
    h("div", { class: "cal-grid" },
      [...byDay.entries()].map(([day, evs]) =>
        h("div", { class: "cal-day" }, h("div", { class: "cal-day-name" }, day), evs.map((ev) => h("div", { class: "cal-ev" }, ev.time ? h("strong", null, `${ev.time} `) : null, ev.title)))
      )
    )
  );
}

function renderFlow(block, _path, ctx) {
  const nodes = block.nodes || [];
  const flowId = block.id || "__last__";
  const track = h("div", { class: `flow-track ${block.direction === "col" ? "col" : ""}` });
  const nodeEls = new Map();
  nodes.forEach((n, i) => {
    const nid = n.id || `n${i}`;
    const btn = h("button", { class: "flow-node", onClick: () => { highlight(nid); ctx.flowBus?.onSelectNode?.(flowId, nid); } },
      n.badge ? h("div", { class: "badge badge-accent", style: { marginBottom: "3px" } }, n.badge) : null,
      h("div", { style: { fontWeight: 600, fontSize: "13px" } }, n.label),
      n.sub ? h("div", { class: "list-sub" }, n.sub) : null
    );
    nodeEls.set(nid, btn);
    track.appendChild(btn);
    if (i < nodes.length - 1) track.appendChild(h("span", { class: "flow-arrow" }, block.direction === "col" ? "↓" : "→"));
  });
  function highlight(nid) { nodeEls.forEach((el, id) => el.classList.toggle("active", id === nid)); }
  ctx.flowBus?.registerFlow?.(flowId, highlight);
  return h("div", { class: "card" }, block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null, track);
}

function renderSteps(block, _path, ctx) {
  const items = block.items || [];
  if (!items.length) return h("div");
  const flowId = block.flowId || "__last__";
  let idx = 0;
  const titleEl = h("div", { style: { fontWeight: 650, fontSize: "14px" } });
  const bodyEl = h("div", { style: { marginTop: "5px", color: "var(--fg-muted)", fontSize: "13px" } });
  const tipEl = h("div", { class: "callout callout-info hidden", style: { marginTop: "8px", padding: "7px 10px", fontSize: "12px" } });
  const counterEl = h("span", { class: "badge num" });
  const prevBtn = h("button", { class: "btn btn-sm", onClick: () => go(idx - 1) }, "← 上一步");
  const nextBtn = h("button", { class: "btn btn-primary btn-sm", onClick: () => go(idx + 1) }, "下一步 →");
  function go(next) {
    idx = Math.max(0, Math.min(items.length - 1, next));
    const cur = items[idx];
    titleEl.textContent = `${idx + 1}. ${cur.title}`;
    bodyEl.textContent = cur.body || "";
    tipEl.textContent = cur.tip || "";
    tipEl.classList.toggle("hidden", !cur.tip);
    counterEl.textContent = `${idx + 1} / ${items.length}`;
    prevBtn.disabled = idx === 0;
    nextBtn.disabled = idx === items.length - 1;
    if (cur.nodeId) ctx.flowBus?.highlight?.(flowId, cur.nodeId);
  }
  ctx.flowBus?.registerSteps?.(flowId, (nid) => { const found = items.findIndex((it) => it.nodeId === nid); if (found >= 0) go(found); });
  go(0);
  return h("div", { class: "card" },
    h("div", { class: "card-head" }, block.title ? h("h3", { class: "card-title" }, block.title) : h("span", { class: "card-sub" }, "分步讲解"), counterEl),
    h("div", { class: "steps-box" }, titleEl, bodyEl, tipEl),
    h("div", { class: "steps-nav" }, prevBtn, nextBtn)
  );
}

function renderLayers(block) {
  const items = block.items || [];
  let openIdx = 0;
  const nodes = [];
  const draw = () => nodes.forEach((n, i) => n.detail.classList.toggle("hidden", i !== openIdx));
  const wrap = h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
    items.map((it, i) => {
      const detail = h("div", { class: "layer-detail" }, it.detail || "");
      const el = h("div", { class: "layer-item" },
        h("button", { class: "layer-btn", onClick: () => { openIdx = openIdx === i ? -1 : i; draw(); } }, h("span", null, it.label), it.tag ? h("span", { class: "badge badge-accent" }, it.tag) : null),
        detail
      );
      nodes.push({ detail });
      return el;
    })
  );
  draw();
  return wrap;
}

function renderFlip(block, path, ctx) {
  const key = blockKey(block, path);
  const items = block.items || [];
  if (!items.length) return h("div");
  const cardKey = (x) => x.id || x.front;
  let saved = { ...(ctx.state.flips?.[key] || {}) };
  let onlyUnmastered = false;
  let idx = 0;
  let flipped = false;
  let confirmReset = false;
  let confirmTimer = null;

  const getDeck = () => (onlyUnmastered ? items.filter((x) => saved[cardKey(x)] !== "known") : items);
  const clearConfirm = () => {
    confirmReset = false;
    clearTimeout(confirmTimer);
    confirmTimer = null;
  };

  const badge = h("span", { class: "badge num" });
  const filterBtn = h("button", {
    class: "btn btn-sm",
    onClick: () => {
      onlyUnmastered = !onlyUnmastered;
      idx = 0;
      flipped = false;
      draw();
    },
  });
  const resetBtn = h("button", {
    class: "btn btn-ghost btn-sm",
    onClick: () => {
      if (!confirmReset) {
        confirmReset = true;
        resetBtn.textContent = "确认重置";
        resetBtn.classList.add("btn-danger");
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          clearConfirm();
          draw();
        }, 3000);
        return;
      }
      clearConfirm();
      const patch = {};
      for (const it of items) patch[cardKey(it)] = null;
      for (const k of Object.keys(saved)) patch[k] = null;
      saved = {};
      onlyUnmastered = false;
      idx = 0;
      flipped = false;
      ctx.patchState("flips", key, patch);
      draw();
      toast("已重置闪卡进度");
    },
  });
  const face = h("div", {
    class: "flip-card",
    onClick: () => {
      if (!getDeck().length) return;
      flipped = !flipped;
      draw();
    },
  });
  const prevBtn = h("button", { class: "btn btn-sm", onClick: () => step(-1) }, "←");
  const nextBtn = h("button", { class: "btn btn-sm", onClick: () => step(1) }, "→");
  const reviewBtn = h("button", {
    class: "btn btn-sm",
    onClick: () => {
      const deck = getDeck();
      if (!deck.length) return;
      const cur = deck[idx];
      saved[cardKey(cur)] = "review";
      ctx.patchState("flips", key, { ...saved });
      flipped = false;
      draw();
    },
  }, "再练练");
  const knownBtn = h("button", {
    class: "btn btn-primary btn-sm",
    onClick: () => {
      const deck = getDeck();
      if (!deck.length) return;
      const cur = deck[idx];
      saved[cardKey(cur)] = "known";
      ctx.patchState("flips", key, { ...saved });
      const nextDeck = getDeck();
      idx = onlyUnmastered
        ? (nextDeck.length ? idx % nextDeck.length : 0)
        : (idx + 1) % nextDeck.length;
      flipped = false;
      draw();
    },
  }, "✓ 已掌握");

  function step(delta) {
    const deck = getDeck();
    if (!deck.length) return;
    idx = (idx + delta + deck.length) % deck.length;
    flipped = false;
    draw();
  }

  function draw() {
    const knownCnt = items.filter((x) => saved[cardKey(x)] === "known").length;
    const hasProgress = items.some((x) => saved[cardKey(x)] === "known" || saved[cardKey(x)] === "review");
    const deck = getDeck();
    if (idx >= deck.length) idx = 0;

    filterBtn.textContent = onlyUnmastered ? "仅未掌握 ✓" : "只看未掌握";
    filterBtn.classList.toggle("btn-primary", onlyUnmastered);
    if (!confirmReset) {
      resetBtn.textContent = "重置";
      resetBtn.classList.remove("btn-danger");
    }
    resetBtn.disabled = !hasProgress;

    if (!deck.length) {
      badge.textContent = `已掌握 ${knownCnt}/${items.length} · 待复习 0`;
      face.replaceChildren(
        h("div", { class: "flip-front" }, "全部已掌握"),
        h("div", { class: "flip-hint" }, "可切回全部卡片，或点击「重置」再复习一轮")
      );
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      reviewBtn.disabled = true;
      knownBtn.disabled = true;
      return;
    }

    prevBtn.disabled = false;
    nextBtn.disabled = false;
    reviewBtn.disabled = false;
    knownBtn.disabled = false;
    const it = deck[idx];
    badge.textContent = onlyUnmastered
      ? `已掌握 ${knownCnt}/${items.length} · 待复习 ${idx + 1}/${deck.length}`
      : `已掌握 ${knownCnt}/${items.length} · 第 ${idx + 1} 张`;
    face.replaceChildren(...(!flipped
      ? [
          h("div", { class: "flip-front" }, it.front),
          it.hint ? h("div", { class: "flip-hint" }, it.hint) : null,
          h("div", { class: "flip-hint" }, "点击翻面 · Space 翻面 · ←/→ 切卡"),
        ]
      : [
          h("div", { class: "flip-back" }, it.back),
          it.example ? h("div", { class: "flip-hint", style: { fontStyle: "italic" } }, it.example) : null,
        ]
    ));
  }
  draw();
  return h("div", {
    class: "card flip-shell",
    tabIndex: 0,
    onKeydown: (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === " " || e.code === "Space") {
        if (!getDeck().length) return;
        e.preventDefault();
        flipped = !flipped;
        draw();
      } else if (e.key === "ArrowLeft") {
        if (!getDeck().length) return;
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        if (!getDeck().length) return;
        e.preventDefault();
        step(1);
      }
    },
  },
    h("div", { class: "card-head" },
      h("h3", { class: "card-title" }, block.title || "记忆闪卡"),
      h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } }, badge, filterBtn, resetBtn)
    ),
    face,
    h("div", { class: "flip-controls" },
      h("div", { style: { display: "flex", gap: "5px" } }, prevBtn, nextBtn),
      h("div", { style: { display: "flex", gap: "5px" } }, reviewBtn, knownBtn)
    )
  );
}

function renderCalculator(block, path, ctx) {
  const key = blockKey(block, path);
  const inputs = block.inputs || [];
  const outputs = block.outputs || [];
  const saved = { ...(ctx.state.calcs?.[key] || {}) };
  const vars = {};
  inputs.forEach((inp) => { vars[inp.key] = Number(saved[inp.key] ?? inp.value ?? 0); });

  const outWrap = h("div", { class: "calc-outs" });
  const chartSlot = h("div", { style: { marginTop: "12px", paddingTop: "12px", borderTop: "1px solid var(--bd-soft)" } });

  function recompute() {
    outWrap.replaceChildren(
      ...outputs.map((o) => {
        let text = "—";
        try { text = formatValue(evalFormula(o.formula, vars), o.format || "number", block.currency || "¥"); }
        catch { text = "ERR"; }
        return h("div", { class: `calc-out ${o.primary ? "primary" : ""}` }, h("div", { class: "kpi-label" }, o.label), h("div", { class: "calc-out-val" }, text));
      })
    );
    if (block.chart?.series?.length) {
      const steps = Math.max(2, Math.min(60, Number(block.chart.steps) || 12));
      const labels = Array.from({ length: steps }, (_, t) => `${t + 1}`);
      const series = block.chart.series.map((s) => ({
        name: s.name,
        values: labels.map((_, t) => {
          try { return evalFormula(s.formula, { ...vars, i: t + 1, t }); }
          catch { return 0; }
        }),
      }));
      const chartUnit = block.chart.unit !== undefined ? block.chart.unit : (block.currency || "¥");
      chartSlot.replaceChildren(renderChartBlock({ title: block.chart.title || "测算曲线", kind: block.chart.kind || "line", labels, series, unit: chartUnit, height: 200, embedded: true }));
    }
  }

  const inpCol = h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
    inputs.map((inp) => createSliderControl(inp, vars[inp.key], (val) => {
      vars[inp.key] = val;
      saved[inp.key] = val;
      recompute();
      ctx.patchState("calcs", key, saved);
    }).el)
  );

  recompute();
  return h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title), h("span", { class: "badge badge-accent" }, "可拖动 / 点击直编")) : null,
    h("div", { class: "calc-grid" }, inpCol, outWrap),
    block.chart?.series?.length ? chartSlot : null
  );
}

function renderForm(block, path, ctx) {
  const key = blockKey(block, path);
  const fields = block.fields || [];
  const draft = { ...(ctx.state.forms?.[key] || {}) };
  fields.forEach((f) => { if (draft[f.key] === undefined && f.value !== undefined) draft[f.key] = f.value; });
  const save = () => ctx.patchState("forms", key, draft);
  const grid = h("div", { class: "form-grid" },
    fields.map((f) => {
      if (f.type === "chips") {
        const picked = new Set(Array.isArray(draft[f.key]) ? draft[f.key] : []);
        const wrap = h("div", { class: "chips" });
        (f.options || []).forEach((opt) => {
          const b = h("button", {
            class: `chip ${picked.has(opt) ? "on" : ""}`, type: "button",
            onClick: () => { if (picked.has(opt)) picked.delete(opt); else picked.add(opt); b.classList.toggle("on", picked.has(opt)); draft[f.key] = [...picked]; save(); },
          }, opt);
          wrap.appendChild(b);
        });
        return h("div", { class: "form-field" }, h("label", null, f.label), wrap);
      }
      if (f.type === "select") {
        return h("div", { class: "form-field" }, h("label", null, f.label),
          h("select", { class: "ctrl", onChange: (e) => { draft[f.key] = e.target.value; save(); } },
            (f.options || []).map((opt) => h("option", { value: opt, selected: draft[f.key] === opt }, opt)))
        );
      }
      if (f.type === "toggle") {
        return h("div", { class: "form-field" },
          h("label", { style: { display: "flex", gap: "6px", alignItems: "center" } },
            h("input", { type: "checkbox", checked: Boolean(draft[f.key]), onChange: (e) => { draft[f.key] = e.target.checked; save(); } }), f.label)
        );
      }
      if (f.type === "slider") {
        return createSliderControl(f, draft[f.key] ?? f.min ?? 0, (v) => { draft[f.key] = v; save(); }).el;
      }
      if (f.type === "textarea") {
        return h("div", { class: "form-field", style: { gridColumn: "1 / -1" } }, h("label", null, f.label),
          h("textarea", { class: "ctrl", placeholder: f.placeholder || "", value: draft[f.key] ?? "", onInput: (e) => { draft[f.key] = e.target.value; save(); } }));
      }
      return h("div", { class: "form-field" }, h("label", null, f.label),
        h("input", { class: "ctrl", type: f.type === "number" ? "number" : "text", placeholder: f.placeholder || "", value: draft[f.key] ?? "", onInput: (e) => { draft[f.key] = f.type === "number" ? Number(e.target.value) : e.target.value; save(); } }));
    })
  );
  const submitBtn = h("button", {
    class: "btn btn-primary", type: "button",
    onClick: () => {
      const lines = fields.map((f) => `- ${f.label}: ${Array.isArray(draft[f.key]) ? draft[f.key].join(" / ") : (draft[f.key] ?? "")}`);
      ctx.sendOrCopy(`${block.promptPrefix || `表单「${block.title || "输入"}」提交：`}\n${lines.join("\n")}`);
    },
  }, ctx.canMessage() ? (block.submitLabel || "发送到对话") : "复制结果");
  return h("div", { class: "card" }, block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null, grid, h("div", { style: { marginTop: "11px", display: "flex", justifyContent: "flex-end" } }, submitBtn));
}

function renderActions(block, _path, ctx) {
  return h("div", { class: "actions-row" },
    (block.items || []).slice(0, 4).map((it) =>
      h("button", { class: `btn ${it.primary ? "btn-primary" : ""}`, onClick: () => ctx.sendOrCopy(it.prompt || it.label) }, it.label)
    )
  );
}

function renderTiles(block, _path, ctx) {
  return h("div", null,
    block.title ? h("h3", { class: "card-title", style: { marginBottom: "8px" } }, block.title) : null,
    h("div", { class: "tiles-grid" },
      (block.items || []).map((it) =>
        h("button", { class: "tile", onClick: () => ctx.sendOrCopy(it.prompt || it.title) },
          it.tag ? h("span", { class: "badge badge-accent" }, it.tag) : null,
          h("div", { class: "tile-title" }, it.title),
          it.subtitle ? h("div", { class: "tile-sub" }, it.subtitle) : null
        )
      )
    )
  );
}

function renderSource(block, _path, ctx) {
  return h("div", { class: "card" },
    block.title ? h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title)) : null,
    h("ol", { class: "src-list" },
      (block.items || []).map((s) => h("li", null, s.url ? makeLink(s.title, s.url, ctx) : s.title, s.type || s.date ? ` · ${[s.type, s.date].filter(Boolean).join(" ")}` : ""))
    )
  );
}

export function renderBlocks(blocks, ctx, prefix = "") {
  const wrap = h("div", { class: "blocks-stack" });
  (blocks || []).forEach((b, i) => wrap.appendChild(renderBlock(b, `${prefix}${i}`, ctx)));
  return wrap;
}

export function renderBlock(block, path, ctx) {
  if (!block || typeof block !== "object") return h("div");
  switch (block.type) {
    case "kpis": return renderKpis(block, path, ctx);
    case "chart": return renderReactiveChart(block, path, ctx);
    case "table": return renderTable(block, path, ctx);
    case "heatmap": return renderHeatmap(block);
    case "progress": return renderProgress(block, path, ctx);
    case "streak": return renderStreak(block, path, ctx);
    case "list": return renderList(block, path, ctx);
    case "timeline": return renderTimeline(block);
    case "checklist": return renderChecklist(block, path, ctx);
    case "upnext": return renderUpnext(block);
    case "calendar": return renderCalendar(block);
    case "flow": return renderFlow(block, path, ctx);
    case "steps": return renderSteps(block, path, ctx);
    case "layers": return renderLayers(block);
    case "flip": return renderFlip(block, path, ctx);
    case "calculator": return renderCalculator(block, path, ctx);
    case "form": return renderForm(block, path, ctx);
    case "actions": return renderActions(block, path, ctx);
    case "tiles": return renderTiles(block, path, ctx);
    case "callout": return renderCallout(block, path, ctx);
    case "source": return renderSource(block, path, ctx);
    case "text": return renderText(block, path, ctx);
    case "section": {
      const body = h("div", { class: `section-body ${block.collapsed ? "hidden" : ""}` }, renderBlocks(block.blocks, ctx, `${path}-`));
      const chevron = h("span", { style: { color: "var(--fg-dim)", fontSize: "12px" } }, block.collapsed ? "▸" : "▾");
      const head = block.collapsible
        ? h("button", { class: "section-toggle", onClick: () => { const hidden = body.classList.toggle("hidden"); chevron.textContent = hidden ? "▸" : "▾"; } },
            h("div", null, h("h3", { class: "card-title" }, block.title || ""), block.subtitle ? h("p", { class: "card-sub" }, block.subtitle) : null), chevron)
        : h("div", { class: "card-head" }, h("h3", { class: "card-title" }, block.title || ""), block.subtitle ? h("span", { class: "card-sub" }, block.subtitle) : null);
      return h("div", { class: "card" }, head, body);
    }
    case "columns":
    case "grid": {
      const cols = Math.min(3, Math.max(2, Number(block.columns) || Math.min(3, (block.blocks || []).length || 2)));
      return h("div", { class: "layout-cols", style: { "--cols": String(cols) } }, (block.blocks || []).map((c, ci) => renderBlock(c, `${path}-${ci}`, ctx)));
    }
    case "row":
      return h("div", { class: "layout-row" }, (block.blocks || []).map((c, ci) => renderBlock(c, `${path}-${ci}`, ctx)));
    case "tabs": {
      const key = blockKey(block, path);
      const tabs = block.tabs || [];
      let active = Math.min(Math.max(0, Number(ctx.state.tabs?.[key] ?? 0)), Math.max(0, tabs.length - 1));
      const bar = h("div", { class: "tabs-bar" });
      const body = h("div");
      function drawTabs() {
        bar.replaceChildren(...tabs.map((t, ti) => h("button", { class: `tab-btn ${ti === active ? "active" : ""}`, onClick: () => { active = ti; ctx.patchState("tabs", key, ti); drawTabs(); } }, t.label || `标签 ${ti + 1}`)));
        body.replaceChildren(renderBlocks(tabs[active]?.blocks || [], ctx, `${path}-t${active}-`));
      }
      drawTabs();
      return h("div", null, bar, body);
    }
    default:
      return h("div", { class: "callout callout-warning" }, `未支持的积木类型：${block.type}`);
  }
}
