---
name: antigravity-interactive-slider
description: Render consistent, interactive, persistent boards in Antigravity via the antigravity-interactive-slider MCP App (charts, KPIs, sortable tables, checklists, flashcards, calculators, forms, flows, and follow-up actions). Use when structured visual UI beats plain prose, especially when state persistence, versioned updates, exports, or click-to-message buttons add value.
---

# Antigravity Interactive Slider 使用指南

`antigravity-interactive-slider` 是为 Antigravity 打造的原生 **MCP App** 插件（完全离线、零外部 CDN、亮暗主题实时同步）。

## 什么时候优先用 `antigravity-interactive-slider`（而不是纯文本或手写 HTML）

- **对比与数据**：KPI 卡片、多系列折线/柱状/面积/堆叠/饼/环/散点/瀑布/直方图、可排序/搜索/勾选回聊/导出 CSV 的表格
- **需要保存状态**：可勾选待办清单（`checklist`）、连续打卡（`streak`）、背单词/刷题记忆闪卡（`flip`）、滑块参数记忆（`calculator`）
- **需要交互回聊**：收集多个条件的预填表单（`form`）、一键追问按钮（`actions`）、主题探索卡（`tiles`）
- **需要原位迭代**：用户说“在刚才那个看板里加一项 / 把图表放前面 / 查我刚才勾了什么”，先调 `genui_get_board` 读出 JSON 与 `state`，再用同一 `board_id` 调 `genui_show` 更新（自动保存历史版本并保留用户进度）

纯文字一两句能说清的答案，直接文字回复即可，不要滥用看板。

## 硬性展示规则（v0.5.0）

- **默认一律发到对话框**：展示、创建或更新任何看板时，**必须调用 `genui_show`** 直接内嵌渲染到当前对话框（资源已开启 `scrollable: false`，会在对话流中自然展开）。
- **不要把画板塞进插件侧边栏**：**严禁**为了发新看板而调用 `genui_boards`；只有在用户**明确说「打开看板库 / 在侧边栏查看历史看板」**时才调用 `genui_boards`。

## 标准两步调用流程（加快出图）

1. **按需查积木 Schema（省上下文，已熟悉字段可直接跳过）**
   - 不熟悉积木时先调用 `genui_guide`（不传参返回精简总菜单）
   - 确定要用的积木后调用 `genui_guide({ blocks: ["kpis", "chart", "checklist"] })` 获取精确字段与示例
2. **渲染并保存看板（一步到位）**
   - 调用 `genui_show({ title, subtitle?, blocks, board_id?, version_note? })`
   - 在回复中**不要重复把看板里的所有表格/条目再抄一遍**，只用 1–2 句给出核心结论并提示用户可直接在看板内交互（勾选、拖动滑块、翻卡、导出 Markdown/CSV/PNG 或点按追问）

## 常用积木设计约定

- **结论先行**：核心 `kpis` 或 verdict `callout` 放在顶部，细节放在下面或放进 `section`（可折叠）/ `tabs`
- **不编造数据**：未知数值传 `null`（不要写 `0` 冒充无数据），有外部依据时补 `source`
- **计算与模拟优先用全局响应式联动（v0.4 推荐）**：在 `genui_show` 顶层传 `controls: { inputs: [...], currency?, askLabel?, askPrefix? }` 和 `presets: [{ label, desc?, values }]`，任意积木的 KPI `value`、chart `items[].value`/`series[].formula`/`refLines[].value`、progress `value`、table 单元格均可用 `"=表达式"`（支持比较运算与 `if(cond, a, b)`，配合 `callout.rules` 与 `kpis.thresholds` 自动红/黄/绿变色），拖动滑块全看板 60fps 联动，用户还可存快照做 A/B 对比！
- **人物/事件/攻略配真实图片（v0.5 自动批量压缩）**：
  - 图片必须**直接内嵌在看板积木里**（`callout.image` 肖像+规格表或圆形头像、`timeline.items[].image` 缩略图、`list.items[].image` 头像、`text.image` 配图），不要另起一张孤立海报或往正文堆外链图。
  - **无需提前手动写脚本压缩图片**：直接把真实公开图（≤ 8 MB 的 WebP/JPEG/PNG/GIF）下载到 `~/.gemini/antigravity/brain/<conv-id>/` 或 `plugin_data/antigravity-interactive-slider/assets/`，在 `genui_show` 中直接传 `file:///...` 路径；服务端会**单进程批量缩放并压缩为轻量 WebP**（头像 ≤ 32 KB、缩略图 ≤ 64 KB、主图 ≤ 120 KB）并做 SHA-256 内存/磁盘缓存，大幅加快出图并防止突破宿主 1 MiB 限制。
  - **严禁手抄 base64 字符串**（禁用 `.svg` / `http://` / `javascript:`）。
  - 图表标签保持简洁：`hbar` / `pie` / `donut` 标签尽量 ≤ 8 个汉字。
- **插件更新提醒**：Antigravity 宿主会缓存 `ui://antigravity-interactive-slider/app.html`；升级并重新安装 `antigravity-interactive-slider` 后，**必须提示用户关闭再开启插件或重载窗口**（UI 在检测到前后端版本不一致时也会顶部黄条提示）。
- **看板管理**：
  - `genui_boards`：在右侧边栏或全局栏打开 **Interactive Slider** 看板库
  - `genui_list_boards` / `genui_get_board` / `genui_export_markdown`：查询与导出纯文本状态
