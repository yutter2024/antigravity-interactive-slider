/**
 * Built-in offline starter templates shown when the board library is empty.
 */
export const STARTER_TEMPLATES = [
  {
    id: "monthly-budget",
    name: "月预算滑块测算",
    desc: "全局滑块 + 预设方案 + 联动 KPI 与环形图，适合快速体验响应式看板。",
    board: {
      title: "月度预算与储蓄测算",
      subtitle: "拖动滑块或切换预设，全看板指标与图表实时联动（示例数据）",
      controls: {
        title: "月度参数",
        currency: "¥",
        inputs: [
          { key: "income", label: "月收入", min: 1500, max: 15000, step: 100, value: 3000, unit: "¥" },
          { key: "food", label: "餐饮", min: 500, max: 4000, step: 50, value: 1100, unit: "¥" },
          { key: "fixed", label: "固定开销", min: 200, max: 6000, step: 50, value: 600, unit: "¥" },
          { key: "fun", label: "娱乐弹性", min: 0, max: 2000, step: 50, value: 400, unit: "¥" },
        ],
      },
      presets: [
        { label: "日常均衡", values: { income: 3000, food: 1100, fixed: 600, fun: 400 } },
        { label: "省钱冲刺", values: { income: 3000, food: 850, fixed: 600, fun: 150 } },
        { label: "宽松月", values: { income: 4000, food: 1400, fixed: 800, fun: 700 } },
      ],
      blocks: [
        {
          type: "kpis",
          columns: 3,
          items: [
            { label: "总支出", value: "=food + fixed + fun", unit: "¥" },
            { label: "月度结余", value: "=income - food - fixed - fun", unit: "¥" },
            { label: "储蓄率", value: "=round((income - food - fixed - fun) / max(1, income) * 100)", unit: "%" },
          ],
        },
        {
          type: "chart",
          title: "支出与结余构成",
          kind: "donut",
          unit: "¥",
          items: [
            { label: "餐饮", value: "=food" },
            { label: "固定开销", value: "=fixed" },
            { label: "娱乐弹性", value: "=fun" },
            { label: "结余", value: "=max(0, income - food - fixed - fun)" },
          ],
        },
        {
          type: "callout",
          variant: "info",
          title: "使用提示",
          body: "点击顶部「存快照」可保存当前参数组并展开 A/B 对比表；点右上角「导出 → JSON」可备份或分享。",
        },
      ],
    },
  },
  {
    id: "vocab-review",
    name: "单词闪卡与打卡",
    desc: "3D 翻面闪卡（支持快捷键与只看未掌握）+ 7 天连续打卡 + 复习清单。",
    board: {
      title: "高频词汇复习板",
      subtitle: "支持 Space 翻面、←/→ 切卡与进度持久化（示例卡片）",
      blocks: [
        {
          type: "flip",
          id: "tpl-vocab",
          title: "核心词汇闪卡",
          items: [
            { id: "w1", front: "resilient", hint: "adj.", back: "有韧性的；能迅速恢复的", example: "A resilient workflow recovers quickly from failures." },
            { id: "w2", front: "concise", hint: "adj.", back: "简明的；言简意赅的", example: "Keep release notes concise and verifiable." },
            { id: "w3", front: "atomic", hint: "adj.", back: "原子的；不可分割的", example: "Atomic file writes prevent half-written JSON." },
          ],
        },
        {
          type: "streak",
          id: "tpl-streak",
          title: "本周复习打卡",
          goal: "每天 10 分钟",
          days: [
            { label: "一", done: true },
            { label: "二", done: true },
            { label: "三", done: false },
            { label: "四", done: false },
            { label: "五", done: false },
            { label: "六", done: false },
            { label: "日", done: false },
          ],
        },
        {
          type: "checklist",
          id: "tpl-vocab-chk",
          title: "今日任务",
          items: [
            { id: "c1", text: "过一遍未掌握闪卡", done: false },
            { id: "c2", text: "用 2 个新词造句", done: false },
          ],
        },
      ],
    },
  },
  {
    id: "project-tracker",
    name: "项目进度跟踪",
    desc: "进度条 + 可排序/搜索/导出 CSV 表格 + 待办清单，适合学习或版本推进。",
    board: {
      title: "项目里程碑看板",
      subtitle: "表格支持排序、搜索、勾选回聊与导出 CSV（示例数据）",
      blocks: [
        {
          type: "progress",
          title: "阶段完成度",
          variant: "bar",
          items: [
            { label: "需求梳理", value: 100, max: 100, unit: "%" },
            { label: "核心实现", value: 65, max: 100, unit: "%" },
            { label: "测试发布", value: 20, max: 100, unit: "%" },
          ],
        },
        {
          type: "table",
          title: "任务明细",
          selectable: true,
          columns: [
            { key: "task", label: "任务" },
            { key: "owner", label: "阶段" },
            { key: "status", label: "状态", type: "badge" },
            { key: "hours", label: "预计工时", type: "number" },
          ],
          rows: [
            { task: "确定核心目标", owner: "准备", status: "已完成", hours: 1 },
            { task: "编写关键模块", owner: "开发", status: "进行中", hours: 4 },
            { task: "回归测试与打包", owner: "验收", status: "待办", hours: 2 },
          ],
        },
        {
          type: "checklist",
          id: "tpl-proj-chk",
          title: "上线检查",
          items: [
            { id: "p1", text: "核心用例通过", done: false },
            { id: "p2", text: "导出 JSON 备份", done: false },
          ],
        },
      ],
    },
  },
];
