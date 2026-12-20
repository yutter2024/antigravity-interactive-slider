/**
 * Safe DOM / SVG builders, clipboard + download helpers, and tooltip manager.
 * Never uses innerHTML for untrusted text.
 */

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = String(v);
      else if (k === "style" && typeof v === "object") {
        for (const [sk, sv] of Object.entries(v)) {
          if (sv === undefined || sv === null || sv === false) continue;
          if (sk.startsWith("--")) el.style.setProperty(sk, String(sv));
          else el.style[sk] = sv;
        }
      }
      else if (k === "dataset" && typeof v === "object") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "checked" || k === "disabled" || k === "selected") el[k] = Boolean(v);
      else if (k === "value") el.value = String(v);
      else el.setAttribute(k, String(v));
    }
  }
  appendChildren(el, children);
  return el;
}

export function svgEl(tag, attrs, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      el.setAttribute(k, String(v));
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(parent, children) {
  for (const ch of children.flat(Infinity)) {
    if (ch === undefined || ch === null || ch === false) continue;
    if (ch instanceof Node) parent.appendChild(ch);
    else parent.appendChild(document.createTextNode(String(ch)));
  }
}

export function safeUrl(raw) {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  return /^(https?:\/\/|mailto:)/i.test(s) ? s : "";
}

export function safeImageSrc(raw) {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
  if (/^https:\/\//i.test(s)) return s;
  return "";
}

export function makeSafeImg(src, alt = "image", props = {}) {
  const safe = safeImageSrc(src);
  if (!safe) return null;
  const img = h("img", { ...props, src: safe, alt, loading: "lazy", decoding: "async" });
  img.addEventListener("error", () => {
    const fb = h("div", { class: "img-fallback", title: "图片加载失败（可能被 CSP 拦截或格式不兼容）" }, "图片未加载");
    img.replaceWith(fb);
  }, { once: true });
  return img;
}

export function makeLink(text, url, ctx, cls = "link") {
  const safe = safeUrl(url);
  if (!safe) return h("span", null, text);
  return h(
    "a",
    {
      class: cls,
      href: safe,
      target: "_blank",
      rel: "noopener noreferrer",
      onClick: (e) => {
        if (ctx?.openLink) {
          e.preventDefault();
          ctx.openLink(safe);
        }
      },
    },
    text
  );
}

let tipEl = null;
function ensureTip() {
  if (!tipEl) {
    tipEl = h("div", { class: "chart-tip" });
    document.body.appendChild(tipEl);
  }
  return tipEl;
}

export function showTip(e, text) {
  const t = ensureTip();
  t.textContent = text;
  t.style.opacity = "1";
  const x = Math.min(window.innerWidth - 250, e.clientX + 12);
  const y = Math.max(8, e.clientY - 34);
  t.style.left = `${Math.max(8, x)}px`;
  t.style.top = `${y}px`;
}

export function hideTip() {
  if (tipEl) tipEl.style.opacity = "0";
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = h("textarea", {
      style: { position: "fixed", left: "-9999px", top: "0" },
    });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSvgAsPng(svgNode, filename = "chart.png") {
  return new Promise((resolve, reject) => {
    try {
      const vb = (svgNode.getAttribute("viewBox") || "0 0 640 280").split(/\s+/).map(Number);
      const w = vb[2] || 640;
      const ht = vb[3] || 280;
      const scale = 2;
      const clone = svgNode.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(w));
      clone.setAttribute("height", String(ht));
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#ffffff";
      const serialized = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = w * scale;
        canvas.height = ht * scale;
        const c = canvas.getContext("2d");
        c.fillStyle = bg;
        c.fillRect(0, 0, canvas.width, canvas.height);
        c.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return reject(new Error("PNG encode failed"));
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = h("a", { href: pngUrl, download: filename });
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
          resolve(true);
        }, "image/png");
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("SVG render failed"));
      };
      img.src = url;
    } catch (err) {
      reject(err);
    }
  });
}

let toastTimer = null;
export function toast(msg) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = h("div", { class: "toast" });
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
}
