/**
 * Safe recursive-descent math expression evaluator for calculator blocks.
 * Supports numbers, variables, + - * / ^ %, unary +/-, parentheses, and
 * whitelisted math/finance functions. Never uses eval() or new Function().
 */

const FUNCTIONS = Object.assign(Object.create(null), {
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  abs: (x) => Math.abs(x),
  round: (x, d = 0) => {
    const f = 10 ** Math.round(d);
    return Math.round(x * f) / f;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  pow: (a, b) => a ** b,
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),
  sum: (...args) => args.reduce((a, b) => a + b, 0),
  avg: (...args) => (args.length ? args.reduce((a, b) => a + b, 0) / args.length : 0),
  if: (cond, a, b = 0) => (Math.abs(Number(cond)) > 1e-12 ? a : b),
  // Financial helpers: rate per period, number of periods, present value / payment
  pmt: (rate, nper, pv) => {
    if (nper <= 0) return 0;
    if (Math.abs(rate) < 1e-12) return pv / nper;
    return (pv * rate * (1 + rate) ** nper) / ((1 + rate) ** nper - 1);
  },
  fv: (rate, nper, pmt, pv = 0) => {
    if (nper <= 0) return pv;
    if (Math.abs(rate) < 1e-12) return pv + pmt * nper;
    return pv * (1 + rate) ** nper + pmt * (((1 + rate) ** nper - 1) / rate);
  },
});

function tokenize(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      let dot = false;
      while (i < expr.length && (/[0-9]/.test(expr[i]) || (!dot && expr[i] === "."))) {
        if (expr[i] === ".") dot = true;
        num += expr[i++];
      }
      const val = Number(num);
      if (!Number.isFinite(val)) throw new Error(`Invalid number: ${num}`);
      tokens.push({ type: "num", value: val });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = "";
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) id += expr[i++];
      tokens.push({ type: "id", value: id });
      continue;
    }
    if ((ch === "<" || ch === ">" || ch === "=" || ch === "!") && expr[i + 1] === "=") {
      tokens.push({ type: "op", value: ch + "=" });
      i += 2;
      continue;
    }
    if (ch === "<" || ch === ">") {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if ("+-*/^%(),".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected token: ${ch}`);
  }
  return tokens;
}

export function evalFormula(expr, vars = {}) {
  if (typeof expr === "number") return Number.isFinite(expr) ? expr : 0;
  if (typeof expr !== "string" || !expr.trim()) return 0;
  const tokens = tokenize(expr);
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr() {
    let left = parseAddSub();
    while (peek()?.type === "op" && ["<", "<=", ">", ">=", "==", "!="].includes(peek().value)) {
      const op = consume().value;
      const right = parseAddSub();
      if (op === "<") left = left < right ? 1 : 0;
      else if (op === "<=") left = left <= right ? 1 : 0;
      else if (op === ">") left = left > right ? 1 : 0;
      else if (op === ">=") left = left >= right ? 1 : 0;
      else if (op === "==") left = Math.abs(left - right) < 1e-9 ? 1 : 0;
      else left = Math.abs(left - right) >= 1e-9 ? 1 : 0;
    }
    return left;
  }

  function parseAddSub() {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek()?.type === "op" && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
      const op = consume().value;
      const right = parsePower();
      if (op === "*") left *= right;
      else if (op === "/") left = Math.abs(right) < 1e-12 ? 0 : left / right;
      else left = Math.abs(right) < 1e-12 ? 0 : left % right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek()?.type === "op" && peek().value === "^") {
      consume();
      const exp = parsePower();
      base = base ** exp;
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value;
      const v = parseUnary();
      return op === "-" ? -v : v;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error("Unexpected end of expression");
    if (t.type === "num") {
      consume();
      return t.value;
    }
    if (t.type === "id") {
      consume();
      if (peek()?.type === "op" && peek().value === "(") {
        consume(); // '('
        const args = [];
        if (!(peek()?.type === "op" && peek().value === ")")) {
          args.push(parseExpr());
          while (peek()?.type === "op" && peek().value === ",") {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.type !== "op" || peek().value !== ")") {
          throw new Error(`Missing ')' after ${t.value}`);
        }
        consume();
        const fn = FUNCTIONS[t.value.toLowerCase()];
        if (!fn) throw new Error(`Unknown function: ${t.value}`);
        return fn(...args);
      }
      if (Object.prototype.hasOwnProperty.call(vars, t.value)) {
        const val = Number(vars[t.value]);
        return Number.isFinite(val) ? val : 0;
      }
      throw new Error(`Unknown variable: ${t.value}`);
    }
    if (t.type === "op" && t.value === "(") {
      consume();
      const v = parseExpr();
      if (peek()?.type !== "op" || peek().value !== ")") throw new Error("Missing ')'");
      consume();
      return v;
    }
    throw new Error(`Unexpected token: ${t.value}`);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error(`Trailing token: ${tokens[pos].value}`);
  return Number.isFinite(result) ? result : 0;
}

export function formatValue(value, fmt = "number", currency = "¥") {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  if (fmt === "currency") {
    return `${currency}${n.toLocaleString("zh-CN", { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2 })}`;
  }
  if (fmt === "percent") {
    return `${n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}%`;
  }
  if (fmt === "integer") {
    return Math.round(n).toLocaleString("zh-CN");
  }
  return n.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}
