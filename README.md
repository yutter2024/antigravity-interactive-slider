# Antigravity Interactive Slider

[![Version](https://img.shields.io/badge/version-0.8.0-blue.svg)](https://github.com/yutter2024/antigravity-interactive-slider/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/yutter2024/antigravity-interactive-slider/actions/workflows/ci.yml/badge.svg)](https://github.com/yutter2024/antigravity-interactive-slider/actions/workflows/ci.yml)

**中文** | [English](README.en.md)

### 为 Google Antigravity 打造的原生 MCP App 插件（SEP-1865 + Skill）

完全离线运行、零外部 CDN、亮暗主题实时同步，在对话内或侧边栏渲染可交互、可持久化、支持版本回滚与内嵌真实图片的看板。

![Antigravity Interactive Slider 演示看板：月度预算与学习看板（示例数据）](assets/demo-preview.png)

> *示例数据实机渲染截图（深色主题，同步支持宿主浅色主题）；滑块、预设、图表、打卡与清单均可实时交互并本地持久化。*

## 核心特性（v0.8.0）

- **零外网依赖、开箱秒开**：仓库已预构建单文件自包含 HTML（`dist/app.html`）+ 单文件 Node MCP Server（`dist/server.mjs`），无需任何外部 CDN，普通用户安装免 `npm install`。
- **亮暗主题实时同步**：跟随宿主 `styles.variables` 与 `theme` 自动切换，包含 SVG 图表配色。
- **27 种交互积木**：
  - **数据**：`kpis`、`chart`（line / bar / hbar / area / stacked / pie / donut / scatter / waterfall / histogram）、`table`（排序 / 搜索 / 分页 / 总计 / 勾选回聊 / 导出 CSV）、`heatmap`、`progress`（条形 / 圆环）、`streak`、`list`
  - **计划**：`timeline`、`checklist`（完成 / 阻塞 / 新增持久化）、`upnext`、`calendar`
  - **讲解**：`flow` + `steps`（双向节点高亮联动）、`layers`、`flip`（3D 翻面闪卡 + 已掌握进度持久化）
  - **交互**：`calculator`（安全公式引擎，禁用 `eval`，滑块 + 联动曲线）、`form`（草稿持久化 + 回聊提交）、`actions`、`tiles`
  - **排版**：`callout`、`source`、`text`、`section`（可折叠）、`columns`、`row`、`grid`、`tabs`
- **全局响应式联动 & 方案快照对比（v0.4.0 增强）**：在 `genui_show` 顶层传入 `controls` 与 `presets`，任意 KPI、图表（含 `refLines` 目标参考虚线）、表格、进度条、提示条均可使用 `"=表达式"`（支持比较运算与 `if(cond, a, b)`）随滑块 60fps 联动重算；用户可在顶部一键「存快照」并展开 **A/B 方案对比表**。
- **看板导入导出、模板与容错加固（v0.8.0）**：
  - 支持在「导出」弹窗切换 **Markdown / JSON** 复制或下载（带 `schema` 与完整交互状态）；看板库新增「导入 JSON」（支持完整导出包与纯 `{ title, blocks }` 定义、BOM 容错、2 MB / 920 KB 上限前置、禁本地图片路径、递归过滤原型键并单次原子创建新看板 ID）。
  - 空看板库内置 3 个离线示例模板（**月预算滑块测算** / **单词闪卡与打卡** / **项目进度跟踪**），一键创建即可体验。
  - 删除看板改为 iframe 友好的**两步内联确认**（3 秒自动取消，暗色对比度满足 WCAG AA）；`openBoard` / `openLibrary` / `deleteBoard` / `restoreBtn` / `附为上下文` 补齐 `isError` 与缺失数据兜底，失败保留当前列表与错误详情；`writeAtomic` 加入随机后缀与失败清理 `.tmp`。
- **状态一致性与体验打磨（v0.7.0）**：
  - 防抖保存按 `board_id` 隔离，切看板 / 切版本 / 退场前自动 flush，杜绝快速切换时的跨看板串写；删除看板前自动取消待写任务。
  - 版本恢复补齐异常与错误响应 toast 兜底；`saveState` 不再重写 `_index.json`，减少滑块/勾选高频写盘。
  - 闪卡 `flip` 支持「只看未掌握」筛选、完成态提示、iframe 友好的二次确认重置（以 `null` 持久清零）以及 `Space` / `←` / `→` 快捷键（不劫持输入框）。
  - 版本切换下拉直接展示变更说明（超长自动截断）与本地时间，完整信息悬停可见。
- **安全导出与稳健收口（v0.6.0）**：
  - `tableToCsv` 内置电子表格公式注入防护（自动转义 `=`/`+`/`-`/`@`/制表符开头单元格，同时保留 `-200` 等合法负数）；`boardToMarkdown` / `tableToCsv` 导出实时求值响应式表达式与 `callout.rules`。
  - `media.mjs` 磁盘缓存支持 **LRU 自动淘汰**（上限 200 文件 / 20 MB，按最近使用时间清理）；`calculator` 联动曲线自动携带货币单位；`pie` / `donut` 超过 8 项时自动汇总为「其余 N 项」并支持悬停查看；CI 接入 `npm run package` 打包完整性校验。
- **细节与触控优化（v0.4.0）**：图表货币符号自动前置（如 `¥960` / `-¥200`）；`checklist` 支持触控友好的阻塞按钮（`!`）与新增条目删除（`×`）；新增跨平台纯 Node 打包脚本 `npm run package`。
- **极速渲染与默认内嵌对话（v0.5.0）**：
  - `genui_show` 默认直接内嵌渲染到对话框（`scrollable: false` 自然展开，不把画板塞进插件侧边栏；`genui_boards` 仅用于用户主动打开看板库）。
  - 看板索引 `_index.json` + 紧凑 JSON 持久化 + 精简 `structuredContent` + `app.html` `mtime` 内存缓存 + `server.mjs` 压缩打包 + 前端色板缓存与卡片 `contain: layout style` + 图片 `decoding="async"`，显著缩短渲染与拖拽响应耗时。
- **自动批量图片压缩与缓存（v0.5.0 升级）**：
  - 服务端 `media.mjs` 支持直接传入白名单目录内的本地图片（最高 **8 MB** PNG/JPG/WebP/GIF），若环境装有 Python Pillow，自动在**单进程批量**缩放并压缩为轻量 WebP（头像 ≤ 32 KB / 缩略图 ≤ 64 KB / 主图 ≤ 120 KB），配 SHA-256 内存与磁盘双缓存，重复出图 < 1 ms；无 Pillow 环境自动优雅回退为原图校验（≤ 512 KB）。
  - `callout`（左侧肖像 + 双栏规格表 / 圆形头像）、`timeline`（缩略图 + 角标 + 比分/元数据）、`list`（头像/缩略图）、`text`（带图注配图）均支持 `image` 字段；加载失败优雅降级为「图片未加载」。
- **版本历史与前后端一致性检测**：交互状态与最多 20 个历史版本原子写入 `${PLUGIN_DATA}/boards/`；若宿主缓存了旧版前端界面与新版 Server 不一致，看板顶部会自动提示重载插件。
- **图表防截断（v0.3.0 修复）**：`hbar` 根据标签宽度动态调整左侧留白并按宽度省略，`pie` / `donut` 右侧图例自动避免撞上数值列。
- **双入口**：对话内嵌（`genui_show`）+ 右侧边栏 / 左侧全局看板库（`Interactive Slider`）。

## 环境要求

- **Google Antigravity**（支持 MCP App / Plugins）
- **Node.js ≥ 20**（MCP Server 使用 `node` 启动）

## 安装方式（任选其一）

### 方式一：下载 Release 压缩包（最简单，推荐普通用户）

1. 前往 [Releases](https://github.com/yutter2024/antigravity-interactive-slider/releases/latest) 下载 `antigravity-interactive-slider-v0.8.0.zip`
2. 解压到你的 Antigravity 插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\antigravity-interactive-slider`
   - **macOS / Linux**：`~/.gemini/config/plugins/antigravity-interactive-slider`
   （确认解压后该目录下直接包含 `plugin.json`、`mcp_config.json`、`dist/`、`assets/`、`skills/`）
3. 打开 Antigravity 的 **Plugins Manager**，启用 **`Antigravity Interactive Slider`**（升级后请**关闭再重新开启**或重载窗口）。

### 方式二：Git 克隆一键安装（免编译）

仓库已包含构建好的 `dist/`，直接克隆并运行安装脚本即可：

```bash
git clone https://github.com/yutter2024/antigravity-interactive-slider.git
cd antigravity-interactive-slider
node scripts/install-plugin.mjs
```

### 方式三：开发者从源码构建与测试

```bash
git clone https://github.com/yutter2024/antigravity-interactive-slider.git
cd antigravity-interactive-slider
npm install
npm run build
npm test
npm run package
npm run install-plugin
```

开发调试时可设置环境变量 `AGY_GENUI_APP_HTML` 指向 `dist/app.html`，无需重启 Server 即可读取最新前端资源；注意 Antigravity 宿主可能会缓存 `ui://antigravity-interactive-slider/app.html`，更新安装后建议在 **Plugins Manager** 中关开一次插件或重载窗口。

## 安全设计

- **默认严格 CSP**：无外部脚本、样式、字体或 CDN 请求
- **防 XSS**：前端全部使用安全 DOM API 与 SVG `createElementNS`，不拼装 `innerHTML`
- **安全公式引擎**：`calculator` 与响应式表达式使用手写递归下降求值器，禁用 `eval` / `new Function`
- **链接与路径校验**：仅放行 `http:` / `https:` / `mailto:` 链接；`board_id` 严格过滤防止路径穿越
- **图片安全沙箱**：`safeImageSrc` 与 `media.mjs` 禁用 `http://`、`javascript:` 与 `.svg`；本地路径通过 `realpath` 限制在白名单目录内，并执行魔数校验与 512 KB 单图大小上限

## 开源协议

[MIT License](LICENSE)
