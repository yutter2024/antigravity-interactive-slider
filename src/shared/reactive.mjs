/**
 * Shared reactive expression helpers for antigravity-interactive-slider v0.2.
 * Allows KPIs, charts, progress, callouts, and tables to react live to board-level vars
 * using the safe recursive-descent evalFormula() (never eval / new Function).
 */
import { evalFormula, formatValue } from "./formula.mjs";

export function evaluateDynamic(spec, vars, fallback = 0) {
  if (spec === null || spec === undefined) return fallback;
  if (typeof spec === "number") return Number.isFinite(spec) ? spec : fallback;
  if (typeof spec === "string") {
    if (spec.startsWith("=")) {
      try {
        return evalFormula(spec.slice(1), vars);
      } catch {
        return fallback;
      }
    }
    return spec;
  }
  return spec;
}

export function resolveVars(board, state) {
  const vars = {};
  const defaults = {};
  const defs = board?.controls?.inputs || [];
  const saved = state?.calcs?.__board__ || {};
  for (const inp of defs) {
    const def = Number(inp.value ?? 0);
    defaults[inp.key] = def;
    vars[inp.key] = saved[inp.key] !== undefined ? Number(saved[inp.key]) : def;
  }
  // Also merge any calculator block defaults for standalone formulas
  for (const b of board?.blocks || []) {
    if (b?.type === "calculator" && Array.isArray(b.inputs)) {
      const bs = state?.calcs?.[b.id || ""] || {};
      for (const inp of b.inputs) {
        if (!(inp.key in vars)) {
          const def = Number(inp.value ?? 0);
          defaults[inp.key] = def;
          vars[inp.key] = bs[inp.key] !== undefined ? Number(bs[inp.key]) : def;
        }
      }
    }
  }
  return { vars, defaults };
}

export function formatDynamic(val, fmt = "number", currency = "¥") {
  if (typeof val === "string") return val;
  return formatValue(val, fmt, currency);
}
