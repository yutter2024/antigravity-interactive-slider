/**
 * Interactive offline SVG chart engine (v0.2):
 * - Line/Area: vertical crosshair snapping + multi-series frosted tooltip card
 * - Pie/Donut: sector hover expand + dynamic center readout + bidirectional legend highlight
 * - Bar/Hbar/Stacked/Scatter/Waterfall/Histogram + segmented kind toggle (line <-> bar)
 * - Supports embedded: true mode to avoid nested card boxes.
 */
import { exportSvgAsPng, h, hideTip, svgEl, toast } from "./dom.mjs";

const PALETTE_VARS = ["--c1", "--c2", "--c3", "--c4", "--c5", "--c6"];
let richTipEl = null;
let cachedPalette = null;

export function invalidatePaletteCache() {
  cachedPalette = null;
}

function readPalette() {
  if (cachedPalette) return cachedPalette;
  const cs = getComputedStyle(document.documentElement);
  cachedPalette = {
    fg: cs.getPropertyValue("--fg").trim() || "#111318",
    muted: cs.getPropertyValue("--fg-muted").trim() || "#4b5563",
    dim: cs.getPropertyValue("--fg-dim").trim() || "#6b7280",
    grid: cs.getPropertyValue("--bd-soft").trim() || "rgba(17,19,24,0.1)",
    bg: cs.getPropertyValue("--bg").trim() || "#ffffff",
    ok: cs.getPropertyValue("--ok").trim() || "#10b981",
    err: cs.getPropertyValue("--err").trim() || "#ef4444",
    colors: PALETTE_VARS.map((v, i) => cs.getPropertyValue(v).trim() || ["#0a84ff", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4"][i]),
  };
  return cachedPalette;
}

function showRichTip(e, title, rows) {
  if (!richTipEl) {
    richTipEl = h("div", { class: "chart-tip" });
    document.body.appendChild(richTipEl);
  }
  richTipEl.replaceChildren(
    title ? h("div", { class: "tip-title" }, title) : null,
    ...rows.map((r) =>
      h("div", { class: "tip-row" },
        h("span", { class: "tip-lbl" }, r.color ? h("span", { class: "tip-dot", style: { background: r.color } }) : null, r.label),
        h("span", { class: "tip-val" }, r.value)
      )
    )
  );
  richTipEl.style.opacity = "1";
  const x = Math.min(window.innerWidth - 260, e.clientX + 14);
  const y = Math.max(8, e.clientY - 40);
  richTipEl.style.left = `${Math.max(8, x)}px`;
  richTipEl.style.top = `${y}px`;
}

function hideRichTip() {
  if (richTipEl) richTipEl.style.opacity = "0";
  hideTip();
}

const PREFIX_CURRENCY_RE = /^[¥￥$€£₩]/;

export function niceFmt(n, unit = "") {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  let s;
  if (abs >= 1e8) s = `${(abs / 1e8).toFixed(1)}亿`;
  else if (abs >= 1e4) s = `${(abs / 1e4).toFixed(1)}万`;
  else if (abs >= 100 || Number.isInteger(abs)) s = Math.round(abs).toLocaleString("zh-CN");
  else s = abs.toFixed(1);
  const u = String(unit || "");
  if (!u) return `${sign}${s}`;
  if (PREFIX_CURRENCY_RE.test(u)) return `${sign}${u}${s}`;
  return `${sign}${s}${u}`;
}

function niceDomain(minVal, maxVal, tickCount = 4) {
  let lo = Number.isFinite(minVal) ? minVal : 0;
  let hi = Number.isFinite(maxVal) ? maxVal : 10;
  if (lo > 0) lo = 0;
  if (hi === lo) hi = lo + 10;
  const rawStep = (hi - lo) / tickCount;
  const mag = 10 ** Math.floor(Math.log10(rawStep || 1));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;
  const niceLo = Math.floor(lo / step) * step;
  const niceHi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = niceLo; v <= niceHi + step * 0.01; v += step) {
    ticks.push(Math.round(v * 1000) / 1000);
  }
  return [niceLo, niceHi, ticks];
}

export function renderSparkline(values, colorVar = "--c1") {
  const nums = (values || []).map(Number).filter(Number.isFinite);
  if (nums.length < 2) return null;
  const p = readPalette();
  const col = getComputedStyle(document.documentElement).getPropertyValue(colorVar).trim() || p.colors[0];
  const w = 78;
  const ht = 24;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const span = hi - lo || 1;
  const coords = nums.map((v, i) => [
    (i / (nums.length - 1)) * (w - 6) + 3,
    ht - 3 - ((v - lo) / span) * (ht - 6),
  ]);
  const lineD = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L${coords[coords.length - 1][0].toFixed(1)},${ht} L${coords[0][0].toFixed(1)},${ht} Z`;
  const last = coords[coords.length - 1];
  return svgEl("svg", { viewBox: `0 0 ${w} ${ht}`, width: w, height: ht, "aria-hidden": "true" },
    svgEl("path", { d: areaD, fill: col, "fill-opacity": 0.14 }),
    svgEl("path", { d: lineD, fill: "none", stroke: col, "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    svgEl("circle", { cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 2.5, fill: col })
  );
}

function renderPieOrDonut(block, pal) {
  const items = (block.items || []).filter((it) => Number(it.value) > 0);
  const total = items.reduce((a, b) => a + Number(b.value), 0) || 1;
  const isDonut = block.kind === "donut";
  const w = 440;
  const ht = 228;
  const cx = 118;
  const cy = ht / 2;
  const r = 84;
  const inner = isDonut ? 53 : 0;
  const svg = svgEl("svg", { class: "chart-svg", viewBox: `0 0 ${w} ${ht}` });

  const pathEls = [];
  const legendEls = [];
  const centerSub = isDonut
    ? svgEl("text", { x: cx, y: cy - 12, "text-anchor": "middle", fill: pal.dim, "font-size": 11.5 }, block.centerLabel || "总计")
    : null;
  const centerVal = isDonut
    ? svgEl("text", { x: cx, y: cy + 8, "text-anchor": "middle", fill: pal.fg, "font-size": 16, "font-weight": 720 }, niceFmt(total, block.unit))
    : null;
  const centerPct = isDonut
    ? svgEl("text", { x: cx, y: cy + 24, "text-anchor": "middle", fill: pal.dim, "font-size": 11 }, "")
    : null;

  function setActive(activeIdx) {
    pathEls.forEach((p, i) => {
      const on = activeIdx === i;
      p.el.classList.toggle("dimmed", activeIdx !== null && !on);
      if (on) {
        const dx = Math.cos(p.mid) * 5;
        const dy = Math.sin(p.mid) * 5;
        p.el.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      } else {
        p.el.style.transform = "translate(0, 0)";
      }
    });
    legendEls.forEach((el, i) => el.setAttribute("opacity", activeIdx === null || activeIdx === i ? "1" : "0.42"));
    if (isDonut) {
      if (activeIdx === null) {
        centerSub.textContent = block.centerLabel || "总计";
        centerVal.textContent = niceFmt(total, block.unit);
        centerPct.textContent = "";
      } else {
        const it = items[activeIdx];
        const frac = Number(it.value) / total;
        centerSub.textContent = String(it.label).slice(0, 10);
        centerVal.textContent = niceFmt(Number(it.value), block.unit);
        centerPct.textContent = `${(frac * 100).toFixed(1)}%`;
      }
    }
  }

  let ang = -Math.PI / 2;
  items.forEach((it, idx) => {
    const val = Number(it.value);
    const frac = val / total;
    const sweep = frac * Math.PI * 2;
    const mid = ang + sweep / 2;
    const col = it.color || pal.colors[idx % pal.colors.length];
    const x1 = cx + Math.cos(ang) * r;
    const y1 = cy + Math.sin(ang) * r;
    const x2 = cx + Math.cos(ang + sweep) * r;
    const y2 = cy + Math.sin(ang + sweep) * r;
    const large = sweep > Math.PI ? 1 : 0;
    let d;
    if (frac >= 0.9999) {
      d = `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`;
    } else if (isDonut) {
      const ix1 = cx + Math.cos(ang + sweep) * inner;
      const iy1 = cy + Math.sin(ang + sweep) * inner;
      const ix2 = cx + Math.cos(ang) * inner;
      const iy2 = cy + Math.sin(ang) * inner;
      d = `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${inner} ${inner} 0 ${large} 0 ${ix2} ${iy2} Z`;
    } else {
      d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
    }
    const path = svgEl("path", { class: "chart-slice", d, fill: col, stroke: pal.bg, "stroke-width": 2 });
    path.addEventListener("mouseenter", () => setActive(idx));
    path.addEventListener("mousemove", (e) => showRichTip(e, it.label, [
      { color: col, label: "金额/数值", value: niceFmt(val, block.unit) },
      { label: "占比", value: `${(frac * 100).toFixed(1)}%` },
    ]));
    path.addEventListener("mouseleave", () => { setActive(null); hideRichTip(); });
    svg.appendChild(path);
    pathEls.push({ el: path, mid });
    ang += sweep;
  });

  if (isDonut) {
    svg.appendChild(centerSub);
    svg.appendChild(centerVal);
    svg.appendChild(centerPct);
  }

  const fitLabel = (raw, maxPx) => {
    const s = String(raw || "");
    if (estTextWidth(s) <= maxPx) return s;
    let out = "";
    for (const ch of s) {
      if (estTextWidth(`${out}${ch}…`) > maxPx) break;
      out += ch;
    }
    return `${out}…`;
  };

  // Interactive right-side legend (aligned value & percent columns; fold >8 items into summary row)
  const hasOverflow = items.length > 8;
  const shown = hasOverflow ? items.slice(0, 7) : items;
  const rowCount = shown.length + (hasOverflow ? 1 : 0);
  const startY = Math.max(28, (ht - rowCount * 25) / 2 + 10);
  shown.forEach((it, idx) => {
    const ly = startY + idx * 25;
    const col = it.color || pal.colors[idx % pal.colors.length];
    const pct = `${((Number(it.value) / total) * 100).toFixed(1)}%`;
    const g = svgEl("g", { style: "cursor:pointer" },
      svgEl("rect", { x: 230, y: ly - 9, width: 10, height: 10, rx: 3, fill: col }),
      svgEl("text", { x: 247, y: ly, fill: pal.fg, "font-size": 12, "font-weight": 500 }, fitLabel(it.label, 84)),
      svgEl("text", { x: 378, y: ly, "text-anchor": "end", fill: pal.fg, "font-size": 12, "font-weight": 650, style: "font-variant-numeric:tabular-nums" }, niceFmt(it.value, block.unit)),
      svgEl("text", { x: w - 6, y: ly, "text-anchor": "end", fill: pal.dim, "font-size": 11.5, "font-weight": 550, style: "font-variant-numeric:tabular-nums" }, pct)
    );
    g.addEventListener("mouseenter", () => setActive(idx));
    g.addEventListener("mouseleave", () => setActive(null));
    svg.appendChild(g);
    legendEls.push(g);
  });
  if (hasOverflow) {
    const rest = items.slice(7);
    const restVal = rest.reduce((acc, it) => acc + Number(it.value), 0);
    const restPct = `${((restVal / total) * 100).toFixed(1)}%`;
    const ly = startY + shown.length * 25;
    const g = svgEl("g", { style: "cursor:help" },
      svgEl("rect", { x: 230, y: ly - 9, width: 10, height: 10, rx: 3, fill: pal.dim, opacity: 0.45 }),
      svgEl("text", { x: 247, y: ly, fill: pal.dim, "font-size": 12, "font-weight": 500 }, `其余 ${rest.length} 项`),
      svgEl("text", { x: 378, y: ly, "text-anchor": "end", fill: pal.muted, "font-size": 12, "font-weight": 600, style: "font-variant-numeric:tabular-nums" }, niceFmt(restVal, block.unit)),
      svgEl("text", { x: w - 6, y: ly, "text-anchor": "end", fill: pal.dim, "font-size": 11.5, "font-weight": 500, style: "font-variant-numeric:tabular-nums" }, restPct)
    );
    g.addEventListener("mousemove", (e) => showRichTip(e, `其余 ${rest.length} 项（悬停饼图查看单项）`, rest.slice(0, 6).map((it, i) => ({
      color: it.color || pal.colors[(7 + i) % pal.colors.length],
      label: it.label,
      value: niceFmt(it.value, block.unit),
    }))));
    g.addEventListener("mouseleave", hideRichTip);
    svg.appendChild(g);
  }

  if (!items.length) {
    svg.appendChild(svgEl("text", { x: w / 2, y: ht / 2, "text-anchor": "middle", fill: pal.dim, "font-size": 13 }, "暂无正数项"));
  }
  return { svg, legend: [] };
}

function estTextWidth(str) {
  let px = 0;
  for (const ch of String(str || "")) {
    px += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 12.2 : 6.8;
  }
  return px;
}

function renderHbar(block, pal) {
  const items = block.items?.length
    ? block.items
    : (block.labels || []).map((label, i) => ({ label, value: block.series?.[0]?.values?.[i] ?? 0 }));
  const w = 620;
  const rowH = 32;
  const ht = Math.max(92, items.length * rowH + 22);
  const longest = Math.max(0, ...items.map((x) => estTextWidth(x.label)));
  const padL = Math.min(200, Math.max(112, Math.ceil(longest + 18)));
  const padR = 72;
  const maxVal = Math.max(1, ...items.map((x) => Math.abs(Number(x.value) || 0)));
  const svg = svgEl("svg", { class: "chart-svg", viewBox: `0 0 ${w} ${ht}` });

  const fitLabel = (raw) => {
    const s = String(raw || "");
    const maxPx = padL - 18;
    if (estTextWidth(s) <= maxPx) return s;
    let out = "";
    for (const ch of s) {
      if (estTextWidth(`${out}${ch}…`) > maxPx) break;
      out += ch;
    }
    return `${out}…`;
  };

  items.forEach((it, idx) => {
    const y = 12 + idx * rowH;
    const val = Number(it.value) || 0;
    const bw = Math.max(3, (Math.abs(val) / maxVal) * (w - padL - padR));
    const col = it.color || pal.colors[idx % pal.colors.length];
    const nameTxt = svgEl("text", { x: padL - 10, y: y + 17, "text-anchor": "end", fill: pal.muted, "font-size": 12 }, fitLabel(it.label));
    const bgBar = svgEl("rect", { x: padL, y: y + 5, width: w - padL - padR, height: 17, rx: 5, fill: pal.grid });
    const bar = svgEl("rect", { class: "chart-bar", x: padL, y: y + 5, width: bw, height: 17, rx: 5, fill: col });
    bar.addEventListener("mousemove", (e) => showRichTip(e, it.label, [{ color: col, label: "数值", value: niceFmt(val, block.unit) }]));
    bar.addEventListener("mouseleave", hideRichTip);
    const valTxt = svgEl("text", { x: padL + bw + 8, y: y + 17, fill: pal.fg, "font-size": 12, "font-weight": 650 }, niceFmt(val, block.unit));
    svg.appendChild(nameTxt);
    svg.appendChild(bgBar);
    svg.appendChild(bar);
    svg.appendChild(valTxt);
  });
  return { svg, legend: [] };
}

function renderScatter(block, pal) {
  const pts = (block.points || []).filter((pt) => Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.y)));
  const w = 620;
  const ht = Number(block.height) || 250;
  const pad = { l: 50, r: 20, t: 18, b: 34 };
  const xs = pts.map((p) => Number(p.x));
  const ys = pts.map((p) => Number(p.y));
  const [x0, x1] = pts.length ? [Math.min(...xs), Math.max(...xs)] : [0, 10];
  const [y0, y1] = niceDomain(Math.min(...ys, 0), Math.max(...ys, 10));
  const sx = (v) => pad.l + ((v - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r);
  const sy = (v) => ht - pad.b - ((v - y0) / (y1 - y0 || 1)) * (ht - pad.t - pad.b);
  const svg = svgEl("svg", { class: "chart-svg", viewBox: `0 0 ${w} ${ht}` });

  for (let i = 0; i <= 4; i++) {
    const gv = y0 + ((y1 - y0) * i) / 4;
    const gy = sy(gv);
    svg.appendChild(svgEl("line", { x1: pad.l, x2: w - pad.r, y1: gy, y2: gy, stroke: pal.grid }));
    svg.appendChild(svgEl("text", { x: pad.l - 6, y: gy + 4, "text-anchor": "end", fill: pal.dim, "font-size": 11 }, niceFmt(gv)));
  }
  const groups = [];
  pts.forEach((pt) => {
    const g = pt.group || "数据";
    if (!groups.includes(g)) groups.push(g);
    const col = pal.colors[groups.indexOf(g) % pal.colors.length];
    const c = svgEl("circle", { cx: sx(Number(pt.x)), cy: sy(Number(pt.y)), r: 6, fill: col, "fill-opacity": 0.85, stroke: pal.bg, "stroke-width": 1.5, style: "cursor:pointer" });
    c.addEventListener("mousemove", (e) => showRichTip(e, pt.label || g, [{ color: col, label: "坐标", value: `(${pt.x}, ${pt.y})` }]));
    c.addEventListener("mouseleave", hideRichTip);
    svg.appendChild(c);
  });
  return { svg, legend: groups.length > 1 ? groups.map((name, i) => ({ name, color: pal.colors[i % pal.colors.length] })) : [] };
}

function renderWaterfall(block, pal) {
  const items = block.items || [];
  let running = 0;
  const steps = items.map((it, idx) => {
    const v = Number(it.value) || 0;
    const isTotal = Boolean(it.total) || (idx === items.length - 1 && it.isTotal);
    const start = isTotal ? 0 : running;
    const end = isTotal ? running : running + v;
    if (!isTotal) running = end;
    return { label: it.label, start, end, v: isTotal ? end : v, isTotal };
  });
  const w = 620;
  const ht = Number(block.height) || 250;
  const pad = { l: 54, r: 16, t: 22, b: 36 };
  const allVals = steps.flatMap((s) => [s.start, s.end]);
  const [y0, y1] = niceDomain(Math.min(...allVals, 0), Math.max(...allVals, 10));
  const sy = (v) => ht - pad.b - ((v - y0) / (y1 - y0 || 1)) * (ht - pad.t - pad.b);
  const svg = svgEl("svg", { class: "chart-svg", viewBox: `0 0 ${w} ${ht}` });

  for (let i = 0; i <= 4; i++) {
    const gv = y0 + ((y1 - y0) * i) / 4;
    const gy = sy(gv);
    svg.appendChild(svgEl("line", { x1: pad.l, x2: w - pad.r, y1: gy, y2: gy, stroke: pal.grid }));
    svg.appendChild(svgEl("text", { x: pad.l - 6, y: gy + 4, "text-anchor": "end", fill: pal.dim, "font-size": 11 }, niceFmt(gv)));
  }

  const slot = (w - pad.l - pad.r) / Math.max(steps.length, 1);
  const bw = Math.min(48, slot * 0.62);
  steps.forEach((s, i) => {
    const x = pad.l + i * slot + (slot - bw) / 2;
    const yTop = sy(Math.max(s.start, s.end));
    const yBot = sy(Math.min(s.start, s.end));
    const col = s.isTotal ? pal.colors[0] : s.v >= 0 ? pal.ok : pal.err;
    const rect = svgEl("rect", { class: "chart-bar", x, y: yTop, width: bw, height: Math.max(3, yBot - yTop), rx: 4, fill: col });
    rect.addEventListener("mousemove", (e) => showRichTip(e, s.label, [{ color: col, label: s.isTotal ? "合计" : "变动", value: `${s.v >= 0 && !s.isTotal ? "+" : ""}${niceFmt(s.v, block.unit)}` }]));
    rect.addEventListener("mouseleave", hideRichTip);
    svg.appendChild(rect);
    svg.appendChild(svgEl("text", { x: x + bw / 2, y: ht - pad.b + 17, "text-anchor": "middle", fill: pal.dim, "font-size": 11 }, String(s.label).slice(0, 8)));
  });
  return { svg, legend: [] };
}

function buildHistogramBlock(block) {
  const vals = (block.values || []).map(Number).filter(Number.isFinite);
  if (!vals.length) return { ...block, kind: "bar", labels: [], series: [] };
  const bins = Math.max(3, Math.min(20, Number(block.bins) || 8));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const step = (hi - lo || 1) / bins;
  const counts = new Array(bins).fill(0);
  vals.forEach((v) => {
    const idx = Math.min(bins - 1, Math.floor((v - lo) / step));
    counts[idx]++;
  });
  const labels = counts.map((_, i) => `${(lo + i * step).toFixed(0)}–${(lo + (i + 1) * step).toFixed(0)}`);
  return { ...block, kind: "bar", labels, series: [{ name: "频次", values: counts }] };
}

function renderCartesian(block, pal, kindOverride) {
  const kind = kindOverride || block.kind || "line";
  const labels = block.labels || [];
  const series = block.series || [];
  const refLines = Array.isArray(block.refLines)
    ? block.refLines.filter((rl) => rl && rl.value !== null && rl.value !== undefined && Number.isFinite(Number(rl.value)))
    : [];
  const tickUnit = PREFIX_CURRENCY_RE.test(String(block.unit || "")) ? block.unit : "";
  const w = 640;
  const ht = Number(block.height) || 240;

  let minV = 0;
  let maxV = 10;
  if (kind === "stacked") {
    const totals = labels.map((_, i) => series.reduce((a, s) => a + Math.max(0, Number(s.values?.[i] ?? 0)), 0));
    maxV = Math.max(10, ...totals);
  } else {
    const all = series.flatMap((s) => (s.values || []).filter((v) => v !== null && v !== undefined).map(Number).filter(Number.isFinite));
    if (all.length) {
      minV = Math.min(...all, 0);
      maxV = Math.max(...all, 1);
    }
  }
  if (refLines.length) {
    const refVals = refLines.map((rl) => Number(rl.value));
    minV = Math.min(minV, ...refVals);
    maxV = Math.max(maxV, ...refVals);
  }
  const [y0, y1, ticks] = niceDomain(minV, maxV, 4);
  const longestTick = Math.max(0, ...ticks.map((gv) => estTextWidth(niceFmt(gv, tickUnit))));
  const pad = { l: Math.min(78, Math.max(54, Math.ceil(longestTick + 14))), r: 18, t: 18, b: 34 };
  const plotW = w - pad.l - pad.r;
  const plotH = ht - pad.t - pad.b;
  const sy = (v) => pad.t + plotH - ((v - y0) / (y1 - y0 || 1)) * plotH;
  const svg = svgEl("svg", { class: "chart-svg", viewBox: `0 0 ${w} ${ht}` });

  ticks.forEach((gv, i) => {
    const gy = sy(gv);
    svg.appendChild(svgEl("line", { x1: pad.l, x2: w - pad.r, y1: gy, y2: gy, stroke: pal.grid, "stroke-dasharray": i === 0 ? "none" : "3 3" }));
    svg.appendChild(svgEl("text", { x: pad.l - 8, y: gy + 4, "text-anchor": "end", fill: pal.dim, "font-size": 11, style: "font-variant-numeric:tabular-nums" }, niceFmt(gv, tickUnit)));
  });

  const maxTicks = 6;
  const stride = Math.max(1, Math.ceil(labels.length / maxTicks));
  const xFor = (i) =>
    kind === "bar" || kind === "stacked"
      ? pad.l + (i + 0.5) * (plotW / Math.max(labels.length, 1))
      : pad.l + (labels.length > 1 ? (i / (labels.length - 1)) * plotW : plotW / 2);

  let lastShownX = -999;
  labels.forEach((lbl, i) => {
    const isLast = i === labels.length - 1;
    if (!isLast && i % stride !== 0) return;
    const x = xFor(i);
    if (!isLast && labels.length > 1 && Math.abs(xFor(labels.length - 1) - x) < 52) return;
    if (x - lastShownX < 46) return;
    lastShownX = x;
    svg.appendChild(svgEl("text", { x, y: ht - pad.b + 18, "text-anchor": "middle", fill: pal.dim, "font-size": 11 }, String(lbl).slice(0, 10)));
  });

  if (kind === "bar") {
    const slot = plotW / Math.max(labels.length, 1);
    const groupW = slot * 0.72;
    const bw = Math.max(5, groupW / Math.max(series.length, 1) - 3);
    series.forEach((s, si) => {
      const col = s.color || pal.colors[si % pal.colors.length];
      (s.values || []).forEach((raw, i) => {
        if (raw === null || raw === undefined) return;
        const v = Number(raw);
        const x = pad.l + i * slot + (slot - groupW) / 2 + si * (bw + 3);
        const yTop = sy(Math.max(0, v));
        const yBot = sy(Math.min(0, v));
        const r = svgEl("rect", { class: "chart-bar", x, y: yTop, width: bw, height: Math.max(2, yBot - yTop), rx: 4, fill: col });
        r.addEventListener("mousemove", (e) => {
          const rows = series.map((sr, sIdx) => ({
            color: sr.color || pal.colors[sIdx % pal.colors.length],
            label: sr.name,
            value: niceFmt(sr.values?.[i], block.unit),
          }));
          showRichTip(e, `${labels[i] ?? i + 1}`, rows);
        });
        r.addEventListener("mouseleave", hideRichTip);
        svg.appendChild(r);
      });
    });
  } else if (kind === "stacked") {
    const slot = plotW / Math.max(labels.length, 1);
    const bw = Math.min(44, slot * 0.62);
    labels.forEach((lbl, i) => {
      let acc = 0;
      series.forEach((s, si) => {
        const v = Math.max(0, Number(s.values?.[i] ?? 0));
        if (!v) return;
        const col = s.color || pal.colors[si % pal.colors.length];
        const yTop = sy(acc + v);
        const yBot = sy(acc);
        const r = svgEl("rect", { class: "chart-bar", x: pad.l + i * slot + (slot - bw) / 2, y: yTop, width: bw, height: Math.max(1, yBot - yTop), rx: 3, fill: col });
        r.addEventListener("mousemove", (e) => {
          const rows = series.map((sr, sIdx) => ({
            color: sr.color || pal.colors[sIdx % pal.colors.length],
            label: sr.name,
            value: niceFmt(sr.values?.[i], block.unit),
          }));
          showRichTip(e, `${lbl}`, rows);
        });
        r.addEventListener("mouseleave", hideRichTip);
        svg.appendChild(r);
        acc += v;
      });
    });
  } else {
    // Line / Area with snapping vertical crosshair + multi-series tooltip
    const defs = svgEl("defs");
    series.forEach((s, si) => {
      const col = s.color || pal.colors[si % pal.colors.length];
      const grad = svgEl("linearGradient", { id: `ag-grad-${si}-${Math.random().toString(36).slice(2, 6)}`, x1: 0, y1: 0, x2: 0, y2: 1 },
        svgEl("stop", { offset: "0%", "stop-color": col, "stop-opacity": kind === "area" ? "0.26" : "0.12" }),
        svgEl("stop", { offset: "100%", "stop-color": col, "stop-opacity": "0" })
      );
      defs.appendChild(grad);
      s._gradId = grad.getAttribute("id");
    });
    svg.appendChild(defs);

    series.forEach((s, si) => {
      const col = s.color || pal.colors[si % pal.colors.length];
      const pts = [];
      (s.values || []).forEach((raw, i) => {
        if (raw === null || raw === undefined) return;
        const v = Number(raw);
        if (!Number.isFinite(v)) return;
        pts.push({ x: xFor(i), y: sy(v), v, i });
      });
      if (!pts.length) return;
      const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
      if ((kind === "area" || si === 0) && pts.length > 1) {
        const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${sy(0).toFixed(1)} L ${pts[0].x.toFixed(1)} ${sy(0).toFixed(1)} Z`;
        svg.appendChild(svgEl("path", { d: areaD, fill: `url(#${s._gradId})` }));
      }
      svg.appendChild(svgEl("path", { d: lineD, fill: "none", stroke: col, "stroke-width": 2.4, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      pts.forEach((p) => {
        svg.appendChild(svgEl("circle", { cx: p.x, cy: p.y, r: 2.8, fill: col, stroke: pal.bg, "stroke-width": 1.2 }));
      });
    });

    // Crosshair overlay
    const crossLine = svgEl("line", { x1: 0, x2: 0, y1: pad.t, y2: ht - pad.b, stroke: pal.dim, "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0 });
    const activeDots = series.map((s, si) =>
      svgEl("circle", { cx: 0, cy: 0, r: 5.2, fill: s.color || pal.colors[si % pal.colors.length], stroke: pal.bg, "stroke-width": 2, opacity: 0 })
    );
    svg.appendChild(crossLine);
    activeDots.forEach((d) => svg.appendChild(d));

    const overlay = svgEl("rect", { x: pad.l, y: pad.t, width: plotW, height: plotH, fill: "transparent", style: "cursor:crosshair" });
    overlay.addEventListener("mousemove", (e) => {
      if (!labels.length) return;
      const rect = svg.getBoundingClientRect();
      const mx = ((e.clientX - rect.left) / rect.width) * w;
      const frac = Math.max(0, Math.min(1, (mx - pad.l) / (plotW || 1)));
      const idx = labels.length > 1 ? Math.round(frac * (labels.length - 1)) : 0;
      const cx = xFor(idx);
      crossLine.setAttribute("x1", cx);
      crossLine.setAttribute("x2", cx);
      crossLine.setAttribute("opacity", "0.85");
      const rows = [];
      series.forEach((s, si) => {
        const raw = s.values?.[idx];
        const col = s.color || pal.colors[si % pal.colors.length];
        if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
          activeDots[si].setAttribute("opacity", "0");
          return;
        }
        const v = Number(raw);
        activeDots[si].setAttribute("cx", cx);
        activeDots[si].setAttribute("cy", sy(v));
        activeDots[si].setAttribute("opacity", "1");
        rows.push({ color: col, label: s.name, value: niceFmt(v, block.unit) });
      });
      if (series.length === 2 && series[0].values?.[idx] != null && series[1].values?.[idx] != null) {
        const diff = Number(series[0].values[idx]) - Number(series[1].values[idx]);
        if (Number.isFinite(diff)) {
          rows.push({ label: "差额", value: `${diff >= 0 ? "+" : ""}${niceFmt(diff, block.unit)}` });
        }
      }
      showRichTip(e, `${labels[idx] ?? idx + 1}`, rows);
    });
    overlay.addEventListener("mouseleave", () => {
      crossLine.setAttribute("opacity", "0");
      activeDots.forEach((d) => d.setAttribute("opacity", "0"));
      hideRichTip();
    });
    svg.appendChild(overlay);
  }

  const drawRefLines = () => {
    refLines.forEach((rl) => {
      const rv = Number(rl.value);
      const ry = sy(rv);
      const col = rl.color || pal.colors[2] || "#f59e0b";
      const txt = rl.label ? String(rl.label) : niceFmt(rv, block.unit);
      const textW = Math.ceil(estTextWidth(txt)) + 10;
      const above = ry - pad.t >= 20;
      const lblY = above ? ry - 6 : ry + 14;
      // Place pill on the side with more vertical clearance from data series
      const endDist = (idx) => {
        const vals = series.map((s) => Number(s.values?.[idx])).filter(Number.isFinite);
        return vals.length ? Math.min(...vals.map((v) => Math.abs(v - rv))) : Infinity;
      };
      const putLeft = rl.align === "left" || (rl.align !== "right" && labels.length > 1 && endDist(0) > endDist(labels.length - 1));
      const rectX = putLeft ? pad.l + 4 : w - pad.r - textW - 2;
      const txtX = putLeft ? rectX + textW - 5 : w - pad.r - 7;
      svg.appendChild(
        svgEl("line", {
          x1: pad.l,
          x2: w - pad.r,
          y1: ry,
          y2: ry,
          stroke: col,
          "stroke-width": 1.6,
          "stroke-dasharray": rl.dashed === false ? "none" : "5 4",
          opacity: 0.92,
        })
      );
      svg.appendChild(
        svgEl("rect", {
          x: rectX,
          y: lblY - 12,
          width: textW,
          height: 16,
          rx: 4,
          fill: pal.bg,
          "fill-opacity": 0.92,
          stroke: col,
          "stroke-opacity": 0.35,
          "stroke-width": 0.8,
        })
      );
      svg.appendChild(
        svgEl(
          "text",
          {
            x: txtX,
            y: lblY,
            "text-anchor": "end",
            fill: col,
            "font-size": 10.5,
            "font-weight": 650,
            style: "font-variant-numeric:tabular-nums",
          },
          txt
        )
      );
    });
  };

  if (kind === "bar" || kind === "stacked") {
    drawRefLines();
  } else {
    // Draw ref lines below the crosshair overlay
    const overlayEl = svg.lastChild;
    const beforeOverlay = overlayEl && overlayEl.tagName === "rect" ? overlayEl : null;
    if (beforeOverlay) {
      svg.removeChild(beforeOverlay);
      drawRefLines();
      svg.appendChild(beforeOverlay);
    } else {
      drawRefLines();
    }
  }

  return { svg, legend: series.map((s, si) => ({ name: s.name, color: s.color || pal.colors[si % pal.colors.length] })) };
}

export function renderChartBlock(block) {
  const pal = readPalette();
  const baseKind = block.kind || "line";
  const canSwitch = ["line", "area", "bar"].includes(baseKind) && (block.labels?.length || 0) > 0 && (block.series?.length || 0) > 0;
  let activeKind = baseKind;
  let currentSvg = null;

  const wrap = h("div", { class: "chart-wrap" });
  const legendWrap = h("div", { class: "chart-legend" });

  function draw() {
    const effective = activeKind === "histogram" ? buildHistogramBlock(block) : block;
    let rendered;
    if (activeKind === "pie" || activeKind === "donut") rendered = renderPieOrDonut(effective, pal);
    else if (activeKind === "hbar") rendered = renderHbar(effective, pal);
    else if (activeKind === "scatter") rendered = renderScatter(effective, pal);
    else if (activeKind === "waterfall") rendered = renderWaterfall(effective, pal);
    else rendered = renderCartesian(effective, pal, activeKind);
    currentSvg = rendered.svg;
    wrap.replaceChildren(rendered.svg);
    legendWrap.replaceChildren(
      ...(rendered.legend || []).map((l) =>
        h("span", { class: "chart-legend-item" }, h("span", { class: "chart-swatch", style: { background: l.color } }), l.name)
      )
    );
    legendWrap.classList.toggle("hidden", !rendered.legend?.length);
  }

  const switchSeg = canSwitch
    ? h("div", { class: "seg" },
        ["line", "bar"].map((k) => {
          const btn = h("button", {
            class: `seg-btn ${(activeKind === k || (k === "line" && activeKind === "area")) ? "active" : ""}`,
            onClick: () => {
              activeKind = k === "line" && baseKind === "area" ? "area" : k;
              switchSeg.querySelectorAll(".seg-btn").forEach((el, idx) => el.classList.toggle("active", idx === (k === "line" ? 0 : 1)));
              draw();
            },
          }, k === "line" ? "折线" : "柱状");
          return btn;
        })
      )
    : null;

  const exportBtn = h(
    "button",
    {
      class: "btn btn-ghost btn-sm chart-export-btn",
      title: "导出为 PNG 图片",
      onClick: async () => {
        try {
          await exportSvgAsPng(currentSvg, `${(block.title || "chart").replace(/\s+/g, "-")}.png`);
          toast("已导出 PNG");
        } catch (err) {
          toast(`导出失败：${err.message || err}`);
        }
      },
    },
    "PNG"
  );

  draw();
  const cls = block.embedded ? "card card-embedded" : "card";
  return h(
    "div",
    { class: cls },
    h(
      "div",
      { class: "card-head" },
      h("div", null, block.title ? h("h3", { class: "card-title" }, block.title) : null, block.subtitle ? h("p", { class: "card-sub" }, block.subtitle) : null),
      h("div", { class: "chart-head-actions" }, switchSeg, exportBtn)
    ),
    wrap,
    legendWrap
  );
}
