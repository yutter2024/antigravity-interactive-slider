/**
 * Export a board (with persisted interactive state) to clean Markdown or CSV.
 */
import { evalFormula, formatValue } from "./formula.mjs";
import { checkCondition, evaluateDynamic, formatDynamic, interpolate, resolveVars } from "./reactive.mjs";

const PREFIX_CURRENCY_RE = /^[¥￥$€£₩]/;

function fmtUnitValue(val, unit = "") {
  if (val === null || val === undefined || val === "") return "—";
  const u = String(unit || "");
  if (typeof val === "number" && Number.isFinite(val) && PREFIX_CURRENCY_RE.test(u)) {
    return formatValue(val, "currency", u);
  }
  return `${val}${u}`;
}

function mdCell(v) {
  return String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function tableToCsv(block, vars = {}) {
  const cols = block.columns || [];
  const rows = block.rows || [];
  const esc = (v) => {
    let s = String(v ?? "");
    // Prevent spreadsheet formula injection while preserving plain signed numbers like -200 or "-12.5"
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s.trim()))) {
      s = `'${s}`;
    }
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = cols.map((c) => esc(c.label ?? c.key)).join(",");
  const body = rows.map((r) =>
    cols.map((c) => esc(evaluateDynamic(r[c.key], vars, r[c.key]))).join(",")
  );
  return [header, ...body].join("\r\n");
}

function formatMdImage(src, alt = "配图") {
  if (typeof src !== "string" || !src.trim()) return "";
  if (/^https:\/\//i.test(src.trim())) return `![${alt}](${src.trim()})`;
  return `_[${alt}：已内嵌于看板]_`;
}

function renderBlock(block, state, idx, vars = {}) {
  if (!block || typeof block !== "object") return "";
  const key = block.id || `b-${idx}`;
  const out = [];
  switch (block.type) {
    case "callout": {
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
      out.push(`> **${interpolate(title, vars) || variant.toUpperCase()}**：${interpolate(body, vars)}`);
      if (block.image) out.push(formatMdImage(block.image, block.imageCaption || block.imageAlt || title || "配图"));
      if (Array.isArray(block.specs) && block.specs.length) {
        out.push(block.specs.map((sp) => `- **${sp.label}**：${interpolate(sp.value, vars)}`).join("\n"));
      }
      break;
    }
    case "text":
      if (block.heading) out.push(`### ${interpolate(block.heading, vars)}`);
      if (block.image) out.push(formatMdImage(block.image, block.imageCaption || block.imageAlt || block.heading || "配图"));
      if (block.body) out.push(interpolate(block.body, vars));
      break;
    case "kpis":
      if (block.items?.length) {
        out.push(`| ${block.items.map((x) => mdCell(x.label)).join(" | ")} |`);
        out.push(`| ${block.items.map(() => "---").join(" | ")} |`);
        out.push(`| ${block.items.map((x) => {
          const dyn = typeof x.value === "string" && x.value.startsWith("=");
          const val = dyn ? formatDynamic(evaluateDynamic(x.value, vars, 0), x.format || "number", x.currency || "¥") : `${x.value ?? "—"}${x.unit || ""}`;
          const delta = x.deltaTpl ? interpolate(x.deltaTpl, vars, x.currency || "¥") : (x.delta || "");
          return mdCell(`${val}${delta ? ` (${delta})` : ""}`);
        }).join(" | ")} |`);
      }
      break;
    case "table": {
      if (block.title) out.push(`### ${block.title}`);
      const cols = block.columns || [];
      if (cols.length) {
        out.push(`| ${cols.map((c) => mdCell(c.label ?? c.key)).join(" | ")} |`);
        out.push(`| ${cols.map(() => "---").join(" | ")} |`);
        for (const r of block.rows || []) {
          out.push(`| ${cols.map((c) => mdCell(evaluateDynamic(r[c.key], vars, r[c.key]))).join(" | ")} |`);
        }
      }
      break;
    }
    case "checklist": {
      if (block.title) out.push(`### ${block.title}`);
      const saved = state?.checklists?.[key] || {};
      const extra = Array.isArray(saved._added) ? saved._added : [];
      for (const item of [...(block.items || []), ...extra]) {
        const id = item.id || item.text;
        const st = saved[id] ?? (item.done ? "done" : item.status || "todo");
        const mark = st === "done" ? "x" : st === "blocked" ? "!" : " ";
        out.push(`- [${mark}] ${item.text}${item.note ? ` — ${item.note}` : ""}`);
      }
      break;
    }
    case "list":
      if (block.title) out.push(`### ${block.title}`);
      (block.items || []).forEach((it, i) => {
        const prefix = block.ordered ? `${i + 1}.` : "-";
        out.push(`${prefix} **${it.title}**${it.value ? ` — ${it.value}` : ""}${it.subtitle ? ` (${it.subtitle})` : ""}`);
      });
      break;
    case "progress":
      if (block.title) out.push(`### ${block.title}`);
      for (const it of block.items || []) {
        const val = Number(evaluateDynamic(it.value, vars, 0));
        const max = Number(evaluateDynamic(it.max, vars, 0));
        const pct = max ? Math.round((val / max) * 100) : 0;
        out.push(`- **${it.label}**：${fmtUnitValue(val, it.unit)} / ${fmtUnitValue(max, it.unit)} (${pct}%)`);
      }
      break;
    case "timeline":
      if (block.title) out.push(`### ${block.title}`);
      for (const g of block.groups || []) {
        out.push(`#### ${g.label}${g.date ? ` (${g.date})` : ""}`);
        for (const it of g.items || []) {
          const tags = [it.tag, it.meta].filter(Boolean).map((t) => `\`${t}\``).join(" ");
          const imgMark = it.image ? ` (${it.imageCaption || "有配图"})` : "";
          out.push(`- ${it.time ? `**${it.time}** ` : ""}${it.title}${tags ? ` ${tags}` : ""}${it.detail ? ` — ${it.detail}` : ""}${imgMark}`);
        }
      }
      break;
    case "upnext":
      if (block.title) out.push(`### ${block.title}`);
      for (const it of block.items || []) {
        out.push(`- [${it.date}] **${it.title}**${it.subtitle ? ` — ${it.subtitle}` : ""}`);
      }
      break;
    case "flow":
      if (block.title) out.push(`### ${block.title}`);
      out.push((block.nodes || []).map((n) => `**${n.label}**`).join(" → "));
      break;
    case "steps":
      if (block.title) out.push(`### ${block.title}`);
      (block.items || []).forEach((it, i) => out.push(`${i + 1}. **${it.title}**：${it.body}`));
      break;
    case "layers":
      if (block.title) out.push(`### ${block.title}`);
      (block.items || []).forEach((it) => out.push(`- **${it.label}**${it.tag ? ` (${it.tag})` : ""}：${it.detail}`));
      break;
    case "flip": {
      if (block.title) out.push(`### ${block.title}`);
      const master = state?.flips?.[key] || {};
      (block.items || []).forEach((it) => {
        const mark = master[it.id || it.front] === "known" ? " [已掌握]" : "";
        out.push(`- **${it.front}**${mark}：${it.back}`);
      });
      break;
    }
    case "calculator": {
      if (block.title) out.push(`### ${block.title}`);
      const saved = state?.calcs?.[key] || {};
      const vars = {};
      for (const inp of block.inputs || []) {
        vars[inp.key] = saved[inp.key] ?? inp.value ?? 0;
      }
      out.push("参数：" + (block.inputs || []).map((inp) => `${inp.label}=${vars[inp.key]}${inp.unit || ""}`).join("，"));
      for (const o of block.outputs || []) {
        try {
          const val = evalFormula(o.formula, vars);
          out.push(`- **${o.label}**：${formatValue(val, o.format, block.currency || "¥")}`);
        } catch {
          out.push(`- **${o.label}**：计算错误`);
        }
      }
      break;
    }
    case "chart": {
      if (block.title) out.push(`### ${block.title}`);
      out.push(`_图表 (${block.kind || "line"})_`);
      if (block.items?.length) {
        out.push(block.items.map((x) => {
          const val = evaluateDynamic(x.value, vars, x.value);
          return `- ${x.label}: ${fmtUnitValue(val, block.unit)}`;
        }).join("\n"));
      } else if (Array.isArray(block.series) && block.series.length) {
        const steps = Number(block.steps) || (block.labels?.length || 12);
        const labels = block.labels?.length
          ? block.labels
          : Array.from({ length: steps }, (_, t) => `${block.xPrefix || ""}${t + 1}${block.xSuffix || ""}`);
        const resolvedSeries = block.series.map((s) => {
          if (s.formula) {
            return {
              ...s,
              values: Array.from({ length: steps }, (_, t) => {
                try { return evalFormula(s.formula, { ...vars, i: t + 1, t }); }
                catch { return null; }
              }),
            };
          }
          return {
            ...s,
            values: Array.isArray(s.values) ? s.values.map((v) => evaluateDynamic(v, vars, v)) : [],
          };
        });
        out.push(`| 项 | ${resolvedSeries.map((s) => mdCell(s.name)).join(" | ")} |`);
        out.push(`| --- | ${resolvedSeries.map(() => "---").join(" | ")} |`);
        labels.forEach((lbl, li) => {
          out.push(`| ${mdCell(lbl)} | ${resolvedSeries.map((s) => mdCell(s.values?.[li] ?? "—")).join(" | ")} |`);
        });
      }
      break;
    }
    case "source":
      if (block.title) out.push(`### ${block.title}`);
      (block.items || []).forEach((s, i) => {
        out.push(`${i + 1}. ${s.url ? `[${s.title}](${s.url})` : s.title}${s.type ? ` (${s.type})` : ""}${s.date ? ` · ${s.date}` : ""}`);
      });
      break;
    case "section":
    case "columns":
    case "row":
    case "grid":
      if (block.title) out.push(`### ${block.title}`);
      (block.blocks || []).forEach((b, bi) => {
        const sub = renderBlock(b, state, `${idx}-${bi}`, vars);
        if (sub) out.push(sub);
      });
      break;
    case "tabs":
      for (const tab of block.tabs || []) {
        out.push(`### ${tab.label}`);
        (tab.blocks || []).forEach((b, bi) => {
          const sub = renderBlock(b, state, `${idx}-${tab.label}-${bi}`, vars);
          if (sub) out.push(sub);
        });
      }
      break;
    default:
      break;
  }
  return out.filter(Boolean).join("\n");
}

export function boardToMarkdown(board, state = {}) {
  const { vars } = resolveVars(board, state);
  const parts = [`# ${board.title || "交互看板"}`];
  if (board.subtitle) parts.push(`> ${board.subtitle}`);
  if (board.controls?.inputs?.length) {
    const paramLine = board.controls.inputs
      .map((inp) => `${inp.label}=${vars[inp.key] ?? inp.value}${inp.unit || ""}`)
      .join("，");
    parts.push(`**当前参数**：${paramLine}`);
  }
  (board.blocks || []).forEach((b, i) => {
    const rendered = renderBlock(b, state, i, vars);
    if (rendered) parts.push(rendered);
  });
  return parts.join("\n\n");
}
