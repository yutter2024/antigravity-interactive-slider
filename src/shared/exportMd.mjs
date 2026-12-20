/**
 * Export a board (with persisted interactive state) to clean Markdown or CSV.
 */
import { evalFormula, formatValue } from "./formula.mjs";

function mdCell(v) {
  return String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function tableToCsv(block) {
  const cols = block.columns || [];
  const rows = block.rows || [];
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = cols.map((c) => esc(c.label ?? c.key)).join(",");
  const body = rows.map((r) => cols.map((c) => esc(r[c.key])).join(","));
  return [header, ...body].join("\r\n");
}

function formatMdImage(src, alt = "配图") {
  if (typeof src !== "string" || !src.trim()) return "";
  if (/^https:\/\//i.test(src.trim())) return `![${alt}](${src.trim()})`;
  return `_[${alt}：已内嵌于看板]_`;
}

function renderBlock(block, state, idx) {
  if (!block || typeof block !== "object") return "";
  const key = block.id || `b-${idx}`;
  const out = [];
  switch (block.type) {
    case "callout":
      out.push(`> **${block.title || (block.variant || "提示").toUpperCase()}**：${block.body || ""}`);
      if (block.image) out.push(formatMdImage(block.image, block.imageCaption || block.imageAlt || block.title || "配图"));
      if (Array.isArray(block.specs) && block.specs.length) {
        out.push(block.specs.map((sp) => `- **${sp.label}**：${sp.value}`).join("\n"));
      }
      break;
    case "text":
      if (block.heading) out.push(`### ${block.heading}`);
      if (block.image) out.push(formatMdImage(block.image, block.imageCaption || block.imageAlt || block.heading || "配图"));
      if (block.body) out.push(block.body);
      break;
    case "kpis":
      if (block.items?.length) {
        out.push(`| ${block.items.map((x) => mdCell(x.label)).join(" | ")} |`);
        out.push(`| ${block.items.map(() => "---").join(" | ")} |`);
        out.push(`| ${block.items.map((x) => mdCell(`${x.value ?? "—"}${x.unit || ""}${x.delta ? ` (${x.delta})` : ""}`)).join(" | ")} |`);
      }
      break;
    case "table": {
      if (block.title) out.push(`### ${block.title}`);
      const cols = block.columns || [];
      if (cols.length) {
        out.push(`| ${cols.map((c) => mdCell(c.label ?? c.key)).join(" | ")} |`);
        out.push(`| ${cols.map(() => "---").join(" | ")} |`);
        for (const r of block.rows || []) {
          out.push(`| ${cols.map((c) => mdCell(r[c.key])).join(" | ")} |`);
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
        const pct = it.max ? Math.round((Number(it.value || 0) / Number(it.max)) * 100) : 0;
        out.push(`- **${it.label}**：${it.value}${it.unit || ""} / ${it.max}${it.unit || ""} (${pct}%)`);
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
    case "chart":
      if (block.title) out.push(`### ${block.title}`);
      out.push(`_图表 (${block.kind || "line"})_`);
      if (block.items?.length) {
        out.push(block.items.map((x) => `- ${x.label}: ${x.value}${block.unit || ""}`).join("\n"));
      } else if (block.labels?.length && block.series?.length) {
        out.push(`| 项 | ${block.series.map((s) => mdCell(s.name)).join(" | ")} |`);
        out.push(`| --- | ${block.series.map(() => "---").join(" | ")} |`);
        block.labels.forEach((lbl, li) => {
          out.push(`| ${mdCell(lbl)} | ${block.series.map((s) => mdCell(s.values?.[li] ?? "—")).join(" | ")} |`);
        });
      }
      break;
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
        const sub = renderBlock(b, state, `${idx}-${bi}`);
        if (sub) out.push(sub);
      });
      break;
    case "tabs":
      for (const tab of block.tabs || []) {
        out.push(`### ${tab.label}`);
        (tab.blocks || []).forEach((b, bi) => {
          const sub = renderBlock(b, state, `${idx}-${tab.label}-${bi}`);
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
  const parts = [`# ${board.title || "GenUI 看板"}`];
  if (board.subtitle) parts.push(`> ${board.subtitle}`);
  if (board.controls?.inputs?.length) {
    const saved = state?.calcs?.__board__ || {};
    const paramLine = board.controls.inputs
      .map((inp) => `${inp.label}=${saved[inp.key] ?? inp.value}${inp.unit || ""}`)
      .join("，");
    parts.push(`**当前参数**：${paramLine}`);
  }
  (board.blocks || []).forEach((b, i) => {
    const rendered = renderBlock(b, state, i);
    if (rendered) parts.push(rendered);
  });
  return parts.join("\n\n");
}
