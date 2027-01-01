/**
 * Shared block catalog, concise menu, guide lookup, and validator for antigravity-interactive-slider.
 * Used by both the MCP server (validation + genui_guide) and UI renderer.
 */

export const APP_VERSION = "0.8.0";

export const VALID_TYPES = new Set([
  // Data
  "kpis", "chart", "table", "heatmap", "progress", "streak", "list",
  // Plans
  "timeline", "checklist", "upnext", "calendar",
  // Explain
  "flow", "steps", "layers", "flip",
  // Interactive
  "calculator", "form", "actions", "tiles",
  // Text & Layout
  "callout", "source", "section", "columns", "row", "grid", "tabs", "text",
]);

export const MENU_TEXT = `antigravity-interactive-slider — Antigravity 原生交互看板积木菜单（MCP App，离线秒开、默认内嵌对话框）
硬性规则：展示或更新任何看板一律调用 genui_show 直接内嵌发到对话框！严禁为了发看板而调用 genui_boards（那会把画板塞进插件侧边栏，仅在用户明确要求打开看板库时使用）。
快速出图：传本地图片（≤8MB PNG/JPG/WebP/GIF）到 genui_show 即可，服务端会自动单进程批量压缩为轻量 WebP（头像≤32KB/缩略图≤64KB/主图≤120KB）并缓存，无需提前手动跑脚本压缩！
工作流：先选积木 -> 若不熟字段再调 genui_guide({ blocks: [...] }) -> 调 genui_show({ title, blocks, board_id? }) 渲染并保存。
原位更新：传已有 board_id 会生成新版本（支持 UI 回滚与保留用户勾选/滑块状态）。
响应式联动（v0.4+）：在 genui_show 顶层传 controls: { inputs: [{key,label,min,max,step,value,unit}], currency? } 与 presets: [{label,values:{...}}]，任意积木的 KPI value/formula、chart 的 items[].value / series[].formula / refLines[].value、table 单元格 formula、progress value、callout 都可以用 "=表达式"（支持比较运算与 if(cond, a, b)）实时联动重算！用户在顶部还可保存快照并开启 A/B 方案对比表。

设计准则：
- 结论先行：把核心 KPI 或 verdict callout 放在最前面，细节和图表放在下面。
- 克制留白：能用 1 张表讲清的不要堆 4 个卡片；不要为装饰而装饰。
- 只用真实数据：未知值用 null，不要编造 0；来源放进 source 积木。
- 带图直接嵌看板（v0.5 自动压缩）：callout（左侧肖像+规格表或圆形头像）、timeline.items、list.items、text 均支持 image 字段；严禁手抄 base64，直接把本地图片（≤8MB）放到 ~/.gemini/antigravity/brain/<conv-id>/ 并传 file:///... 路径，服务端自动批量缩放压缩为轻量 WebP + 哈希缓存并内嵌为 data: URI！
- 图表标签精简：hbar / pie / donut 标签尽量 ≤ 8 个汉字，避免拥挤截断。

【数据】
- kpis: 2–4 个核心指标卡（大数字、单位、涨跌趋势、可选迷你折线 sparkline）
- chart: SVG 图表（line/bar/hbar/area/stacked/pie/donut/scatter/waterfall/histogram，可导出 PNG）
- table: 可排序/搜索/分页/总计/行勾选回聊/导出 CSV 的增强表格
- heatmap: 矩阵热力图（学习打卡、季度板块、时间分布）
- progress: 目标进度条或圆环仪表，支持多分类预算拆分
- streak: 连续打卡圆点条（适合英语/日语/备考习惯追踪）
- list: 排行或条目列表（序号、标题、副标题、右侧数值/标签/链接）

【计划与时间】
- timeline: 按天/阶段分组的时间线与行程卡片
- checklist: 可勾选、改状态、新增条目的持久化待办清单（支持一键发送未完成项）
- upnext: 近期事项/截稿/账单卡片（逾期与临近高亮）
- calendar: 单日/本周日程块视图

【讲解与记忆】
- flow: 横向/纵向流程节点图（与紧随其后的 steps 自动联动高亮）
- steps: 上一步/下一步交互讲解步进器
- layers: 分层架构栈（点击展开每层说明）
- flip: 可翻面记忆闪卡（已掌握/再练练进度持久化，适合背单词/刷题）

【交互与追问】
- calculator: 滑块/数字实时计算器 + 安全公式（pmt/fv/pow/round/...）+ 联动图表
- form: 多字段预填表单（提交后直接 sendMessage 回聊，草稿持久化）
- actions: 最多 4 个快捷追问按钮（点击直接 sendMessage）
- tiles: 2–6 张探索卡片（点击 sendMessage 深入展开）

【文本与排版】
- callout: verdict/提示/警告条（info/success/warning/danger）
- source: 带编号与日期的来源引用列表
- text: 轻量段落或小标题
- section: 可折叠标题卡片容器（含 blocks）
- columns: 2–3 列并排容器（适合看板仪表盘）
- row / grid: 紧凑水平排布或 2 列网格
- tabs: 顶部标签页容器（2–6 个标签，记住上次选中 tab）`;

export const BLOCK_CATALOG = {
  kpis: {
    summary: "2–4 个核心指标卡，可选涨跌 pill 与 sparkline 迷你折线",
    fields: {
      items: "Array<{ label, value, unit?, delta?, trend?: 'up'|'down'|'flat', spark?: number[], note? }>",
      columns: "optional number (2-4)",
    },
    example: {
      type: "kpis",
      items: [
        { label: "月预算余额", value: "¥680", delta: "+12%", trend: "up", spark: [420, 510, 490, 620, 680] },
        { label: "已打卡天数", value: "14", unit: "天", delta: "连续 6 天", trend: "up" },
      ],
    },
  },
  chart: {
    summary: "SVG 图表：line/bar/hbar/area/stacked/pie/donut/scatter/waterfall/histogram",
    fields: {
      title: "optional string",
      subtitle: "optional string",
      kind: "'line'|'bar'|'hbar'|'area'|'stacked'|'pie'|'donut'|'scatter'|'waterfall'|'histogram'",
      labels: "string[] (for line/bar/hbar/area/stacked/waterfall)",
      series: "Array<{ name: string, values: (number|null)[], color?: string }>",
      items: "Array<{ label: string, value: number }> (for pie/donut/waterfall/hbar)",
      points: "Array<{ x: number, y: number, label?: string, group?: string }> (for scatter)",
      values: "number[] (for histogram)",
      bins: "optional number (for histogram, default 8)",
      refLines: "optional Array<{ value: number | '=expr', label?: string, color?: string, dashed?: boolean }> (horizontal target lines for line/area/bar/stacked)",
      unit: "optional string",
      height: "optional number (px, default 260)",
    },
    example: {
      type: "chart",
      title: "近 4 周学习时长（小时）",
      kind: "bar",
      labels: ["W1", "W2", "W3", "W4"],
      series: [{ name: "英语", values: [4.5, 6, 5.5, 7] }, { name: "CAD", values: [3, 4, 6, 5] }],
      unit: "h",
    },
  },
  table: {
    summary: "交互数据表：排序、搜索、分页、总计、勾选行发送回聊、导出 CSV",
    fields: {
      title: "optional string",
      columns: "Array<{ key, label, type?: 'text'|'number'|'currency'|'percent'|'badge'|'link', align?: 'left'|'right'|'center' }>",
      rows: "Array<Record<string, any>>",
      searchable: "optional boolean (default true when rows > 5)",
      selectable: "optional boolean (勾选行后可一键发送到对话)",
      pageSize: "optional number (default 10)",
      showTotals: "optional boolean",
      currency: "optional string (default '¥')",
    },
    example: {
      type: "table",
      title: "订阅方案对比",
      selectable: true,
      columns: [
        { key: "name", label: "方案" },
        { key: "price", label: "月费($)", type: "currency" },
        { key: "tag", label: "特点", type: "badge" },
      ],
      rows: [
        { name: "方案 A", price: 10, tag: "性价比" },
        { name: "方案 B", price: 20, tag: "高额度" },
      ],
    },
  },
  heatmap: {
    summary: "矩阵热力图（如一周打卡、行业季度对比）",
    fields: {
      title: "optional string",
      rows: "string[]",
      cols: "string[]",
      values: "number[][] (rows x cols, null for empty)",
      unit: "optional string",
    },
    example: {
      type: "heatmap",
      title: "本周复习强度",
      rows: ["英语", "CAD", "Python"],
      cols: ["一", "二", "三", "四", "五"],
      values: [[2, 3, 1, 2, 3], [1, 2, 2, 0, 2], [0, 1, 2, 3, 1]],
      unit: "次",
    },
  },
  progress: {
    summary: "目标进度条 / 圆环仪表 / 多项预算拆分",
    fields: {
      title: "optional string",
      variant: "optional 'bar'|'ring' (default 'bar')",
      items: "Array<{ label, value, max, unit?, note?, color? }>",
    },
    example: {
      type: "progress",
      title: "本月进度",
      variant: "bar",
      items: [
        { label: "单词书", value: 320, max: 500, unit: "词" },
        { label: "AI 预算", value: 18, max: 30, unit: "$" },
      ],
    },
  },
  streak: {
    summary: "习惯连续打卡条（可点击切换今日/某日打卡并持久化）",
    fields: {
      id: "optional string (for state persistence)",
      title: "string",
      days: "Array<{ label: string, done: boolean }> (default 7 days)",
      goal: "optional string",
    },
    example: {
      type: "streak",
      id: "en-daily",
      title: "英语听力打卡",
      goal: "每天 15 分钟",
      days: [
        { label: "一", done: true }, { label: "二", done: true }, { label: "三", done: true },
        { label: "四", done: false }, { label: "五", done: true }, { label: "六", done: false }, { label: "日", done: false },
      ],
    },
  },
  list: {
    summary: "排行榜或简洁条目列表",
    fields: {
      title: "optional string",
      ordered: "optional boolean",
      items: "Array<{ title, subtitle?, value?, badge?, url?, image?, imageShape?: 'rounded'|'circle' }>",
    },
    example: {
      type: "list",
      title: "优先级清单",
      ordered: true,
      items: [{ title: "升级内存条", subtitle: "单条 16G -> 双通道 32G", value: "高" }],
    },
  },
  timeline: {
    summary: "按天/阶段分组的时间线行程",
    fields: {
      title: "optional string",
      groups: "Array<{ label: string, date?: string, items: Array<{ time?, title, detail?, tag?, meta?, image?, imageCaption? }> }>",
    },
    example: {
      type: "timeline",
      title: "周末学习计划",
      groups: [{ label: "周六", items: [{ time: "09:30", title: "英语精听", tag: "45m" }, { time: "14:00", title: "CAD 练习" }] }],
    },
  },
  checklist: {
    summary: "可勾选/切换状态/新增条目的持久化清单",
    fields: {
      id: "optional string (for persistence)",
      title: "optional string",
      allowAdd: "optional boolean (default true)",
      items: "Array<{ id?: string, text: string, done?: boolean, status?: 'todo'|'done'|'blocked', group?: string, owner?: string, note?: string }>",
    },
    example: {
      type: "checklist",
      id: "launch-check",
      title: "发布前检查",
      items: [
        { id: "c1", text: "检查 front matter", done: true },
        { id: "c2", text: "跑一遍 hugo --minify", done: false },
      ],
    },
  },
  upnext: {
    summary: "近期事项/截止日/续费提醒卡片",
    fields: {
      title: "optional string",
      items: "Array<{ title, date, status?: 'overdue'|'soon'|'normal', subtitle?, tag? }>",
    },
    example: {
      type: "upnext",
      title: "接下来 7 天",
      items: [{ title: "计算机二级报名确认", date: "12-22", status: "soon", tag: "考试" }],
    },
  },
  calendar: {
    summary: "单日/一周日程块概览",
    fields: {
      title: "optional string",
      monthLabel: "optional string",
      events: "Array<{ day: string, time?: string, title: string, tag?: string }>",
    },
    example: {
      type: "calendar",
      title: "本周安排",
      events: [{ day: "周一", time: "19:00", title: "英语口语", tag: "学习" }],
    },
  },
  flow: {
    summary: "流程节点图，点击节点可与紧随其后的 steps 联动高亮",
    fields: {
      id: "optional string (defaults to auto-link with following steps)",
      title: "optional string",
      direction: "optional 'row'|'col' (default 'row')",
      nodes: "Array<{ id?: string, label: string, sub?: string, badge?: string }>",
    },
    example: {
      type: "flow",
      id: "mcp-flow",
      title: "MCP App 调用链路",
      nodes: [
        { id: "n1", label: "模型选积木", sub: "genui_guide" },
        { id: "n2", label: "写入看板", sub: "genui_show" },
        { id: "n3", label: "交互回聊", sub: "sendMessage" },
      ],
    },
  },
  steps: {
    summary: "上一步/下一步讲解步进器（可联动 flow 节点高亮）",
    fields: {
      flowId: "optional string (match flow.id; auto-links preceding flow if omitted)",
      title: "optional string",
      items: "Array<{ title: string, body: string, nodeId?: string, tip?: string }>",
    },
    example: {
      type: "steps",
      flowId: "mcp-flow",
      items: [
        { nodeId: "n1", title: "按需读取 Schema", body: "只拿需要的积木字段，节省一半上下文 token。" },
        { nodeId: "n2", title: "结构化持久化", body: "服务端校验后存为版本化 JSON。" },
      ],
    },
  },
  layers: {
    summary: "分层架构栈（点击展开每层细节）",
    fields: {
      title: "optional string",
      items: "Array<{ label: string, tag?: string, detail: string }>",
    },
    example: {
      type: "layers",
      title: "插件三层结构",
      items: [
        { label: "UI 层", tag: "HTML/SVG", detail: "单文件自包含，实时跟随亮暗主题" },
        { label: "服务层", tag: "MCP stdio", detail: "校验 JSON、管理看板版本与状态" },
      ],
    },
  },
  flip: {
    summary: "可翻面记忆闪卡（掌握进度持久化，适合背单词/刷题）",
    fields: {
      id: "optional string",
      title: "optional string",
      items: "Array<{ id?: string, front: string, hint?: string, back: string, example?: string }>",
    },
    example: {
      type: "flip",
      id: "vocab-1",
      title: "高频词汇闪卡",
      items: [{ id: "w1", front: "resilient", hint: "adj.", back: "有弹性的；能迅速恢复的", example: "A resilient network handles outages smoothly." }],
    },
  },
  calculator: {
    summary: "滑块实时计算器 + 安全公式 + 可选图表（支持 if/比较运算/pmt/fv/pow/round/min/max/clamp）",
    fields: {
      id: "optional string",
      title: "optional string",
      currency: "optional string (default '¥')",
      inputs: "Array<{ key, label, min, max, step?, value, unit? }>",
      outputs: "Array<{ label, formula: string, format?: 'number'|'currency'|'percent'|'integer', primary?: boolean }>",
      chart: "optional { title?, kind?: 'line'|'bar', xLabel?: string, steps: number, series: Array<{ name: string, formula: string }> } // formula may use variable 'i' (1..steps) or 't' (0..steps-1)",
    },
    example: {
      type: "calculator",
      id: "savings-calc",
      title: "每月定存测算",
      inputs: [
        { key: "monthly", label: "每月存入", min: 100, max: 2000, step: 50, value: 500, unit: "¥" },
        { key: "months", label: "持续月数", min: 3, max: 36, step: 1, value: 12, unit: "月" },
        { key: "rate", label: "年化收益", min: 0, max: 10, step: 0.5, value: 2.5, unit: "%" },
      ],
      outputs: [
        { label: "预计总额", formula: "fv(rate/100/12, months, monthly)", format: "currency", primary: true },
        { label: "本金合计", formula: "monthly * months", format: "currency" },
      ],
      chart: {
        title: "逐月累计",
        kind: "line",
        steps: 12,
        series: [
          { name: "含收益", formula: "fv(rate/100/12, i, monthly)" },
          { name: "仅本金", formula: "monthly * i" },
        ],
      },
    },
  },
  form: {
    summary: "预填交互表单，支持直接 sendMessage 回聊",
    fields: {
      id: "optional string",
      title: "optional string",
      submitLabel: "optional string (default '发送给对话')",
      promptPrefix: "optional string (拼接在提交消息前)",
      fields: "Array<{ key, label, type: 'text'|'number'|'textarea'|'select'|'chips'|'toggle'|'slider', value?: any, placeholder?: string, options?: string[], min?: number, max?: number, step?: number }>",
    },
    example: {
      type: "form",
      id: "study-pref",
      title: "定制学习计划",
      submitLabel: "生成计划",
      promptPrefix: "请按以下条件给我排学习计划：",
      fields: [
        { key: "minutes", label: "每日时长(分钟)", type: "slider", min: 15, max: 180, step: 15, value: 60 },
        { key: "focus", label: "重点方向", type: "chips", options: ["听力", "阅读", "口语", "词汇"], value: ["听力"] },
      ],
    },
  },
  actions: {
    summary: "最多 4 个快捷追问按钮（点击发送 prompt 回当前对话）",
    fields: {
      items: "Array<{ label: string, prompt: string, primary?: boolean }>",
    },
    example: {
      type: "actions",
      items: [
        { label: "展开成详细周计划", prompt: "把上面的方案展开成每天的具体任务", primary: true },
        { label: "导出精简清单", prompt: "只保留 5 个最关键的步骤" },
      ],
    },
  },
  tiles: {
    summary: "2–6 个探索卡片，点击后发消息深入某主题",
    fields: {
      title: "optional string",
      items: "Array<{ title: string, subtitle?: string, tag?: string, prompt: string }>",
    },
    example: {
      type: "tiles",
      title: "继续探索",
      items: [{ title: "预算拆解", tag: "财务", subtitle: "按月查看固定与弹性开销", prompt: "帮我拆解 2000 元月预算" }],
    },
  },
  callout: {
    summary: "醒目提示/警告/结论条",
    fields: {
      variant: "optional 'info'|'success'|'warning'|'danger' (default 'info')",
      title: "optional string",
      body: "string",
      image: "optional string (data:image/jpeg|png|webp;base64,... or https:// URL)",
      imageShape: "optional 'card'|'circle'",
      imageCaption: "optional string",
      imageSub: "optional string",
      specs: "optional Array<{ label: string, value: string, wide?: boolean }>",
    },
    example: { type: "callout", variant: "success", title: "核心结论", body: "先升双通道内存，性价比高于换整机。" },
  },
  source: {
    summary: "带编号与日期的来源列表",
    fields: {
      title: "optional string",
      items: "Array<{ title: string, url?: string, type?: string, date?: string }>",
    },
    example: { type: "source", title: "参考来源", items: [{ title: "官方手册", url: "https://example.com", type: "文档", date: "2026-12" }] },
  },
  text: {
    summary: "轻量文本/说明段落（可选配图）",
    fields: { heading: "optional string", body: "string", image: "optional string (data URI or https)", imageCaption: "optional string", imageHeight: "optional number" },
    example: { type: "text", body: "以上数据为本地测算，参数可随时拖动调整。" },
  },
  section: {
    summary: "带标题的可折叠卡片容器",
    fields: { title: "string", subtitle: "optional string", collapsible: "optional boolean", collapsed: "optional boolean", blocks: "Block[]" },
    example: { type: "section", title: "详细分析", collapsible: true, collapsed: false, blocks: [{ type: "text", body: "内容..." }] },
  },
  columns: {
    summary: "2–3 列并排容器（适合看板仪表盘）",
    fields: { columns: "optional number (2-3)", blocks: "Block[]" },
    example: { type: "columns", columns: 2, blocks: [{ type: "text", body: "左栏" }, { type: "text", body: "右栏" }] },
  },
  row: {
    summary: "横向弹性排布容器",
    fields: { blocks: "Block[]" },
    example: { type: "row", blocks: [{ type: "text", body: "A" }, { type: "text", body: "B" }] },
  },
  grid: {
    summary: "2 列紧凑网格容器",
    fields: { columns: "optional number (2-3)", blocks: "Block[]" },
    example: { type: "grid", columns: 2, blocks: [{ type: "text", body: "1" }, { type: "text", body: "2" }] },
  },
  tabs: {
    summary: "顶部标签页容器（2–6 个 tab，状态持久化记住选中项）",
    fields: { id: "optional string", tabs: "Array<{ label: string, blocks: Block[] }>" },
    example: { type: "tabs", id: "main-tabs", tabs: [{ label: "总览", blocks: [] }, { label: "明细", blocks: [] }] },
  },
};

export function getGuideText(blockNames = []) {
  if (!Array.isArray(blockNames) || blockNames.length === 0) {
    return MENU_TEXT;
  }
  const sections = [];
  const unknown = [];
  for (const raw of blockNames) {
    const name = String(raw || "").trim().toLowerCase();
    const spec = BLOCK_CATALOG[name];
    if (!spec) {
      unknown.push(raw);
      continue;
    }
    sections.push(
      `### ${name}\n${spec.summary}\n字段：\n${Object.entries(spec.fields).map(([k, v]) => `- \`${k}\`: ${v}`).join("\n")}\n示例：\n\`\`\`json\n${JSON.stringify(spec.example, null, 2)}\n\`\`\``
    );
  }
  if (unknown.length) {
    sections.push(`未知积木：${unknown.join(", ")}（可用：${[...VALID_TYPES].join(", ")}）`);
  }
  return sections.join("\n\n");
}

export function sanitizeUrl(raw) {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
  return "";
}

function isValidImageInput(raw, allowLocalImages = true) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (!s) return true;
  if (/^https:\/\//i.test(s)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
  if (allowLocalImages && (/^file:\/\//i.test(s) || /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("/"))) return true;
  return false;
}

function checkImageField(val, path, errors, allowLocalImages = true) {
  if (val === undefined || val === null || val === "") return;
  if (!isValidImageInput(val, allowLocalImages)) {
    const hint = allowLocalImages
      ? "仅支持 https://、data:image/jpeg|png|webp|gif;base64、或白名单本地文件；禁用 http://、svg 和 javascript:"
      : "导入 JSON 仅支持 https:// 或 data:image/jpeg|png|webp|gif;base64；禁止本地文件路径、http://、svg 和 javascript:";
    errors.push(`${path}: 不支持的图片格式/协议 "${String(val).slice(0, 48)}"（${hint}）`);
  }
}

function validateBlock(block, path, errors, depth, allowLocalImages = true) {
  if (depth > 6) {
    errors.push(`${path}: 嵌套层级超过 6 层`);
    return;
  }
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    errors.push(`${path}: 必须是对象`);
    return;
  }
  const type = block.type;
  if (!type || !VALID_TYPES.has(type)) {
    errors.push(`${path}.type: 未知或缺失的积木类型 "${type}"（可选：${[...VALID_TYPES].join(", ")}）`);
    return;
  }
  if (type === "tabs") {
    if (!Array.isArray(block.tabs) || block.tabs.length < 1) {
      errors.push(`${path}.tabs: 至少需要 1 个标签页`);
      return;
    }
    block.tabs.forEach((tab, ti) => {
      if (!tab || typeof tab !== "object") {
        errors.push(`${path}.tabs[${ti}]: 必须是对象`);
        return;
      }
      if (!Array.isArray(tab.blocks)) {
        errors.push(`${path}.tabs[${ti}].blocks: 必须是数组`);
        return;
      }
      tab.blocks.forEach((b, bi) => validateBlock(b, `${path}.tabs[${ti}].blocks[${bi}]`, errors, depth + 1, allowLocalImages));
    });
    return;
  }
  if (["section", "columns", "row", "grid"].includes(type)) {
    if (!Array.isArray(block.blocks)) {
      errors.push(`${path}.blocks: 容器积木必须提供 blocks 数组`);
      return;
    }
    block.blocks.forEach((b, bi) => validateBlock(b, `${path}.blocks[${bi}]`, errors, depth + 1, allowLocalImages));
  }
  if (type === "table") {
    if (!Array.isArray(block.columns) || !Array.isArray(block.rows)) {
      errors.push(`${path}: table 需要 columns 和 rows 数组`);
    }
  }
  if (type === "calculator") {
    if (!Array.isArray(block.inputs) || !Array.isArray(block.outputs)) {
      errors.push(`${path}: calculator 需要 inputs 和 outputs 数组`);
    }
  }
  if (type === "kpis" && !Array.isArray(block.items)) {
    errors.push(`${path}: kpis 需要 items 数组`);
  }
  if (type === "checklist" && !Array.isArray(block.items)) {
    errors.push(`${path}: checklist 需要 items 数组`);
  }
  if (block.image !== undefined) {
    checkImageField(block.image, `${path}.image`, errors, allowLocalImages);
  }
  if (type === "list" && Array.isArray(block.items)) {
    block.items.forEach((it, i) => {
      if (it?.image !== undefined) checkImageField(it.image, `${path}.items[${i}].image`, errors, allowLocalImages);
    });
  }
  if (type === "timeline" && Array.isArray(block.groups)) {
    block.groups.forEach((g, gi) => {
      if (Array.isArray(g?.items)) {
        g.items.forEach((it, ii) => {
          if (it?.image !== undefined) checkImageField(it.image, `${path}.groups[${gi}].items[${ii}].image`, errors, allowLocalImages);
        });
      }
    });
  }
}

export function validateBoard(input, opts = {}) {
  const { allowLocalImages = true } = opts;
  const errors = [];
  if (!input || typeof input !== "object") {
    return { valid: false, errors: ["输入必须是对象"] };
  }
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) errors.push("title 不能为空");
  if (!Array.isArray(input.blocks) || input.blocks.length === 0) {
    errors.push("blocks 必须是非空数组");
  } else {
    input.blocks.forEach((b, i) => validateBlock(b, `blocks[${i}]`, errors, 0, allowLocalImages));
  }
  if (input.controls !== undefined && input.controls !== null) {
    if (!input.controls || typeof input.controls !== "object" || !Array.isArray(input.controls.inputs)) {
      errors.push("controls 必须包含 inputs 数组");
    }
  }
  if (input.presets !== undefined && input.presets !== null && !Array.isArray(input.presets)) {
    errors.push("presets 必须是数组");
  }
  return { valid: errors.length === 0, errors };
}

export function countBlocks(blocks) {
  if (!Array.isArray(blocks)) return 0;
  let total = 0;
  for (const b of blocks) {
    total += 1;
    if (Array.isArray(b?.blocks)) total += countBlocks(b.blocks);
    if (Array.isArray(b?.tabs)) {
      for (const t of b.tabs) total += countBlocks(t?.blocks);
    }
  }
  return total;
}
