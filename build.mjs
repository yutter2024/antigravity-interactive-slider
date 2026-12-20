import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle UI JS (ESM -> minified IIFE)
const uiResult = await esbuild.build({
  entryPoints: [path.join(__dirname, "src/ui/main.mjs")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  legalComments: "none",
  write: false,
});
const uiJs = uiResult.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

// 2. Minify CSS
const cssRaw = fs.readFileSync(path.join(__dirname, "src/ui/styles.css"), "utf-8");
const cssResult = await esbuild.transform(cssRaw, { loader: "css", minify: true });
const uiCss = cssResult.code.replace(/<\/style/gi, "<\\/style");

// 3. Emit single self-contained HTML bundle (strict default CSP compliant, zero external CDN)
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Antigravity Interactive Slider</title>
<style>${uiCss}</style>
</head>
<body>
<div id="root"></div>
<script>${uiJs}</script>
</body>
</html>
`;
const appHtmlPath = path.join(distDir, "app.html");
fs.writeFileSync(appHtmlPath, html, "utf-8");

// 4. Bundle MCP server into single self-contained ESM file (no node_modules needed in plugin dir)
await esbuild.build({
  entryPoints: [path.join(__dirname, "src/server/index.mjs")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: ["node20"],
  outfile: path.join(distDir, "server.mjs"),
  banner: {
    js: 'import { createRequire as __agyCreateRequire } from "node:module"; const require = __agyCreateRequire(import.meta.url);',
  },
  minify: true,
  legalComments: "none",
});

const appKb = (fs.statSync(appHtmlPath).size / 1024).toFixed(1);
const srvKb = (fs.statSync(path.join(distDir, "server.mjs")).size / 1024).toFixed(1);
console.log(`Built dist/app.html (${appKb} KB) & dist/server.mjs (${srvKb} KB)`);
