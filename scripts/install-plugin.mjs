import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const target = path.join(os.homedir(), ".gemini", "config", "plugins", "antigravity-interactive-slider");

const required = ["plugin.json", "mcp_config.json", "dist/server.mjs", "dist/app.html", "assets/logo.svg", "skills/antigravity-interactive-slider/SKILL.md"];
for (const rel of required) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error(`Missing build artifact: ${rel}. Run npm run build first.`);
    process.exit(1);
  }
}

fs.mkdirSync(target, { recursive: true });
for (const rel of ["plugin.json", "mcp_config.json", "README.md", "LICENSE"]) {
  const src = path.join(root, rel);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(target, rel));
}
for (const dir of ["dist", "assets", "skills"]) {
  const dstDir = path.join(target, dir);
  fs.rmSync(dstDir, { recursive: true, force: true });
  fs.cpSync(path.join(root, dir), dstDir, { recursive: true });
}

console.log(`Installed antigravity-interactive-slider plugin to: ${target}`);
