/* build_deck.js — 数智卫校 · 校园安全 AI 预警与干预系统 汇报 PPT（16:9）
 * 运行：node build_deck.js
 * 输出：数智卫校_校园安全AI预警与干预系统_汇报.pptx
 */
"use strict";
const pptxgen = require("pptxgenjs");
const { warnIfSlideHasOverlaps, warnIfSlideElementsOutOfBounds } = require("./helpers/layout");

const pptx = new pptxgen();
pptx.layout = "LAYOUT_WIDE";
pptx.author = "数智卫校项目组";
pptx.company = "数智卫校";
pptx.subject = "校园安全 AI 预警与干预系统汇报";
pptx.title = "数智卫校 · 校园安全 AI 预警与干预系统";
pptx.theme = { headFontFace: "Microsoft YaHei", bodyFontFace: "Microsoft YaHei", lang: "zh-CN" };

const W = 13.333, H = 7.5;
const F = { d: "Bahnschrift", b: "Microsoft YaHei" };
const C = {
  bg: "040A14", bg2: "071526", panel: "0A1A30", panel2: "0D2138",
  line: "1C3A58", cyan: "3DD8FF", blue: "3B82F6", red: "FF4D6D",
  orange: "FF9F43", yellow: "FFD93D", green: "32D583", violet: "A78BFA",
  text: "EAF4FF", muted: "8BA3C2", faint: "4D6884"
};
const total = 12;
let pageNo = 0;

/* ---------- 通用装饰 ---------- */
function bg(slide, variant = "default") {
  slide.background = { color: C.bg };
  // 顶部冷光细线：纯装饰，避免与内容区产生包含关系告警
  slide.addShape(pptx.ShapeType.rect, {
    x: 0, y: 0, w: W, h: 0.035,
    fill: { color: C.cyan, transparency: 72 }, line: { color: C.cyan, transparency: 100 }
  });
  if (variant === "cover") {
    // 雷达扫描：同心圆 + 十字线（纯描边装饰）
    const cx = 11.30, cy = 5.00, r = 1.95;
    [1.95, 1.45, 0.95, 0.45].forEach((rr) => {
      slide.addShape(pptx.ShapeType.ellipse, {
        x: cx - rr, y: cy - rr, w: rr * 2, h: rr * 2,
        fill: { color: C.bg, transparency: 100 },
        line: { color: C.cyan, width: 0.6, transparency: 80 }
      });
    });
    slide.addShape(pptx.ShapeType.line, {
      x: cx - r, y: cy, w: r * 2, h: 0, line: { color: C.cyan, width: 0.5, transparency: 82 }
    });
    slide.addShape(pptx.ShapeType.line, {
      x: cx, y: cy - r, w: 0, h: r * 2, line: { color: C.cyan, width: 0.5, transparency: 82 }
    });
    [[cx + 1.05, cy - 2.25, C.red], [cx - 2.31, cy + 1.55, C.orange], [cx + 0.25, cy + 2.12, C.green]].forEach(([x, y, col]) => {
      slide.addShape(pptx.ShapeType.ellipse, {
        x, y, w: 0.12, h: 0.12, fill: { color: col }, line: { color: col, transparency: 100 }
      });
    });
  }
}

function header(slide, kicker, title, sub) {
  slide.addText(kicker, {
    x: 0.65, y: 0.40, w: 11.8, h: 0.26, fontFace: F.d, fontSize: 10.5,
    color: C.cyan, bold: true, charSpacing: 3
  });
  slide.addText(title, {
    x: 0.65, y: 0.66, w: 11.8, h: 0.55, fontSize: 26, bold: true, color: C.text
  });
  if (sub) {
    slide.addText(sub, {
      x: 0.65, y: 1.22, w: 11.8, h: 0.28, fontSize: 11.5, color: C.muted
    });
  }
  slide.addShape(pptx.ShapeType.rect, {
    x: 0.65, y: 1.54, w: 12.03, h: 0.012,
    fill: { color: C.line }, line: { color: C.line, transparency: 100 }
  });
}

function footer(slide) {
  pageNo += 1;
  slide.addShape(pptx.ShapeType.line, {
    x: 0.65, y: 7.03, w: 12.03, h: 0,
    line: { color: C.line, width: 0.6, transparency: 30 }
  });
  slide.addText("数智卫校 · 校园安全 AI 预警与干预系统", {
    x: 0.65, y: 7.10, w: 8, h: 0.24, fontSize: 9, color: C.faint
  });
  slide.addText(`${String(pageNo).padStart(2, "0")} / ${total}`, {
    x: 11.4, y: 7.10, w: 1.28, h: 0.24, fontSize: 9, color: C.faint,
    align: "right", fontFace: F.d
  });
}

function card(slide, x, y, w, h, opts = {}) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h, rectRadius: 0.1,
    fill: { color: opts.fill || C.panel, transparency: opts.transparency || 0 },
    line: { color: opts.line || C.line, width: opts.width || 0.75 }
  });
}

function chip(slide, text, x, y, w, color = C.cyan) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h: 0.30, rectRadius: 0.15,
    fill: { color, transparency: 88 }, line: { color, width: 0.5, transparency: 55 }
  });
  slide.addText(text, {
    x, y: y + 0.015, w, h: 0.27, fontSize: 9, color, align: "center", bold: true
  });
}

function newSlide(kicker, title, sub) {
  const slide = pptx.addSlide();
  bg(slide);
  if (kicker) header(slide, kicker, title, sub);
  footer(slide);
  return slide;
}

/* ============================================================
 * P1 封面
 * ============================================================ */
{
  const s = pptx.addSlide();
  bg(s, "cover");
  pageNo += 1;
  s.addShape(pptx.ShapeType.roundRect, {
    x: 0.85, y: 0.85, w: 0.52, h: 0.52, rectRadius: 0.12,
    fill: { color: C.cyan, transparency: 86 }, line: { color: C.cyan, width: 1 }
  });
  s.addText("S", {
    x: 0.85, y: 0.95, w: 0.52, h: 0.34, fontFace: F.d, fontSize: 18,
    bold: true, color: C.cyan, align: "center"
  });
  s.addText("数智卫校  ·  CAMPUS SHIELD", {
    x: 1.52, y: 0.82, w: 6.4, h: 0.30, fontFace: F.d, fontSize: 12.5,
    color: C.cyan, bold: true, charSpacing: 2.5
  });
  s.addText("校园安全治理数字化平台", {
    x: 1.52, y: 1.12, w: 6.4, h: 0.26, fontSize: 10.5, color: C.muted
  });
  s.addText("校园安全", {
    x: 0.85, y: 2.05, w: 8.4, h: 0.78, fontSize: 44, bold: true, color: C.text
  });
  s.addText("AI 预警与干预系统", {
    x: 0.85, y: 2.86, w: 8.6, h: 0.78, fontSize: 44, bold: true, color: C.cyan
  });
  s.addText("检测 · 预警 · 干预 · 溯源 —— 校园安全全链路闭环", {
    x: 0.87, y: 3.95, w: 8.2, h: 0.36, fontSize: 14, color: C.muted
  });
  s.addShape(pptx.ShapeType.line, {
    x: 0.87, y: 4.62, w: 5.4, h: 0,
    line: { color: C.cyan, width: 0.8, transparency: 40 }
  });
  const tags = ["视觉行为识别", "分级预警", "智能干预", "全流程留痕"];
  tags.forEach((t, i) => chip(s, t, 0.87 + i * 1.72, 4.86, 1.55, i === 0 ? C.cyan : C.blue));
  s.addText("汇报演示 · 2026.12", {
    x: 0.87, y: 6.55, w: 5.2, h: 0.3, fontSize: 11, color: C.faint
  });
}

/* ============================================================
 * P2 目录
 * ============================================================ */
{
  const s = newSlide("CONTENTS", "汇报目录", "从系统定位到落地验证，完整呈现项目建设成果");
  const items = [
    ["01", "系统概述", "建设背景 · 定位 · 目标"],
    ["02", "核心功能", "六大能力 · 业务价值"],
    ["03", "技术架构", "五层架构 · 关键技术"],
    ["04", "应用场景", "校园全域 · 多端协同"],
    ["05", "预警能力", "四级分级 · 识别规则"],
    ["06", "干预流程", "处置闭环 · 事件溯源"],
    ["07", "质量验证", "测试 · 安全 · 性能"],
    ["08", "优势与规划", "亮点总结 · 演进路线"]
  ];
  items.forEach(([no, title, desc], i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.65 + col * 6.15, y = 1.80 + row * 1.24;
    card(s, x, y, 5.85, 1.04);
    s.addText(no, {
      x: x + 0.22, y: y + 0.18, w: 0.75, h: 0.55, fontFace: F.d, fontSize: 22,
      bold: true, color: C.cyan
    });
    s.addText(title, {
      x: x + 1.02, y: y + 0.17, w: 2.6, h: 0.36, fontSize: 15.5, bold: true, color: C.text
    });
    s.addText(desc, {
      x: x + 1.02, y: y + 0.55, w: 4.4, h: 0.3, fontSize: 10.5, color: C.muted
    });
  });
}

/* ============================================================
 * P3 系统概述
 * ============================================================ */
{
  const s = newSlide("01 / OVERVIEW", "系统概述", "面向中职 / 高职校园安全治理的 AI 全天候值守平台");
  card(s, 0.65, 1.78, 7.55, 2.05);
  s.addText("建设背景", { x: 0.95, y: 1.96, w: 3, h: 0.32, fontSize: 14, bold: true, color: C.cyan });
  s.addText([
    { text: "校园欺凌、人员摔倒、聚集冲突等风险发现滞后，传统人工盯屏难以持续；", options: { bullet: { code: "2022" } } },
    { text: "事后回看缺少结构化证据，责任界定与家校沟通缺少抓手；", options: { bullet: { code: "2022" } } },
    { text: "亟需一套「早发现、快处置、可追溯」的数字化安全治理底座。", options: { bullet: { code: "2022" } } }
  ], {
    x: 0.95, y: 2.34, w: 6.95, h: 1.32, fontSize: 11.5, color: C.muted,
    valign: "top", breakLine: false, paraSpaceAfter: 5
  });
  card(s, 0.65, 4.02, 7.55, 2.62);
  s.addText("系统定位", { x: 0.95, y: 4.20, w: 3, h: 0.32, fontSize: 14, bold: true, color: C.cyan });
  s.addText("以计算机视觉 + 多模态 AI 为核心，对校园监控与对讲音频实时分析，自动识别风险并触发红 / 橙 / 黄 / 蓝四级预警，联动语音震慑、安保调度、班主任通知与现场处置，形成「检测 — 预警 — 干预 — 归档 — 溯源」完整闭环。", {
    x: 0.95, y: 4.58, w: 6.95, h: 1.55, fontSize: 11.5, color: C.muted, valign: "top", lineSpacingMultiple: 1.25
  });
  const stats = [
    ["4 级", "预警分级", C.red],
    ["6 类", "角色权限", C.cyan],
    ["18 项", "权限点管控", C.blue],
    ["全链路", "六类数据留痕", C.green]
  ];
  stats.forEach(([v, k, col], i) => {
    const y = 1.78 + i * 1.24;
    card(s, 8.5, y, 4.18, 1.06);
    s.addText(v, {
      x: 8.72, y: y + 0.16, w: 1.45, h: 0.52, fontFace: F.d, fontSize: 22, bold: true, color: col
    });
    s.addText(k, {
      x: 10.20, y: y + 0.30, w: 2.30, h: 0.34, fontSize: 12, color: C.text, align: "right"
    });
  });
}

/* ============================================================
 * P4 核心功能
 * ============================================================ */
{
  const s = newSlide("02 / CAPABILITIES", "核心功能", "从感知到闭环的六大能力，覆盖校园安全治理全流程");
  const feats = [
    ["视觉行为识别", "COCO-17 姿态关键点实时分析", "摔倒 / 攻击 / 围堵", C.cyan],
    ["多模态研判", "音频转写 + 危险词分级 + 规则深判", "结构化研判报告", C.violet],
    ["分级预警", "红 / 橙 / 黄 / 蓝四级，自动升级", "霸凌识别升级红色", C.red],
    ["智能干预", "语音震慑 / 安保调度 / 领导通知 / 现场处置", "四类干预全程留痕", C.orange],
    ["闭环归档", "预警 · 事件 · 工单 · 推送 · 干预 · 审计", "统一时间轴溯源", C.green],
    ["扩展场景", "图书馆占座工单 · 违规识别 · 人脸定位", "同一底座复用", C.blue]
  ];
  feats.forEach(([name, desc, tag, col], i) => {
    const x = 0.65 + (i % 3) * 4.06, y = 1.80 + Math.floor(i / 3) * 2.35;
    card(s, x, y, 3.82, 2.12);
    s.addShape(pptx.ShapeType.roundRect, {
      x: x + 0.24, y: y + 0.24, w: 0.42, h: 0.42, rectRadius: 0.1,
      fill: { color: col, transparency: 84 }, line: { color: col, width: 0.8, transparency: 45 }
    });
    s.addText(String(i + 1), {
      x: x + 0.24, y: y + 0.31, w: 0.42, h: 0.28, fontFace: F.d, fontSize: 12.5,
      bold: true, color: col, align: "center"
    });
    s.addText(name, {
      x: x + 0.80, y: y + 0.28, w: 2.8, h: 0.38, fontSize: 15, bold: true, color: C.text
    });
    s.addText(desc, {
      x: x + 0.26, y: y + 0.86, w: 3.3, h: 0.72, fontSize: 10.5, color: C.muted,
      valign: "top", lineSpacingMultiple: 1.2
    });
    chip(s, tag, x + 0.26, y + 1.62, 2.5, col);
  });
}

/* ============================================================
 * P5 技术架构
 * ============================================================ */
{
  const s = newSlide("03 / ARCHITECTURE", "技术架构", "五层分层架构，前后端分离、算法可插拔、数据可追溯");
  const layers = [
    ["应用层", ["Web 安全工作台", "移动端小程序", "大屏指挥舱"], C.cyan],
    ["业务层", ["预警状态机", "干预与工单", "值班 / 权限", "审计与溯源"], C.blue],
    ["算法层", ["姿态时序分析", "危险词匹配", "VAD 端点检测", "规则化研判"], C.violet],
    ["感知层", ["摄像头视频", "对讲音频", "报警设备", "占座检测"], C.orange],
    ["数据层", ["SQLite WAL", "UTC 时间基准", "审计留痕", "备份恢复"], C.green]
  ];
  layers.forEach(([name, items, col], i) => {
    const y = 1.80 + i * 1.00;
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.65, y, w: 1.42, h: 0.82, rectRadius: 0.08,
      fill: { color: col, transparency: 86 }, line: { color: col, width: 0.8, transparency: 40 }
    });
    s.addText(name, {
      x: 0.65, y: y + 0.26, w: 1.42, h: 0.32, fontSize: 12.5, bold: true,
      color: col, align: "center"
    });
    card(s, 2.18, y, 6.55, 0.82, { transparency: 10 });
    items.forEach((it, j) => {
      const cx = 2.38 + j * 1.58;
      s.addText(it, {
        x: cx, y: y + 0.16, w: 1.50, h: 0.5, fontSize: 9.8, color: C.text,
        align: "center", valign: "middle",
        fill: { color: C.panel2, transparency: 20 }, line: { color: C.line, width: 0.5 }
      });
    });
    if (i < layers.length - 1) {
      s.addShape(pptx.ShapeType.line, {
        x: 1.36, y: y + 0.82, w: 0, h: 0.18,
        line: { color: C.cyan, width: 1.2, transparency: 45, endArrowType: "triangle" }
      });
    }
  });
  card(s, 9.05, 1.80, 3.63, 4.82);
  s.addText("关键技术", { x: 9.30, y: 1.98, w: 3.1, h: 0.32, fontSize: 14, bold: true, color: C.cyan });
  const techs = [
    ["FastAPI", "异步服务框架"],
    ["SQLite WAL", "本地高可靠存储"],
    ["RBAC", "PBKDF2 + 会话 Token"],
    ["Web Audio", "分级预警提示音"],
    ["GZip / 缓存", "首屏性能优化"],
    ["UTC 时间", "跨端一致的时间基准"]
  ];
  techs.forEach(([k, v], i) => {
    const y = 2.42 + i * 0.68;
    s.addText(k, { x: 9.30, y, w: 1.45, h: 0.28, fontFace: F.d, fontSize: 10.5, bold: true, color: C.cyan });
    s.addText(v, { x: 10.75, y: y + 0.02, w: 1.75, h: 0.26, fontSize: 9.3, color: C.muted, align: "right" });
    s.addShape(pptx.ShapeType.line, {
      x: 9.30, y: y + 0.40, w: 3.15, h: 0, line: { color: C.line, width: 0.4, transparency: 60 }
    });
  });
}

/* ============================================================
 * P6 应用场景
 * ============================================================ */
{
  const s = newSlide("04 / SCENARIOS", "应用场景", "宿舍、教学楼、图书馆、校门全域覆盖，按场景匹配监测能力");
  const scenes = [
    ["宿", "宿舍楼道", "夜间霸凌、聚集围堵、人员摔倒", "红色预警 + 语音震慑 + 值班领导", C.red],
    ["教", "教学楼走廊", "课间冲突、攻击行为、危险词呼救", "橙色预警 + 班主任通知", C.orange],
    ["馆", "图书馆自习区", "超时占座、物品遗留、异常行为", "占座工单 + 现场处置", C.cyan],
    ["门", "校门 / 食堂", "人员摔倒、异常聚集、设备离线", "设备告警 + 安保调度", C.green]
  ];
  scenes.forEach(([glyph, name, risks, action, col], i) => {
    const x = 0.65 + (i % 2) * 6.10, y = 1.80 + Math.floor(i / 2) * 2.10;
    card(s, x, y, 5.86, 1.86);
    s.addShape(pptx.ShapeType.roundRect, {
      x: x + 0.26, y: y + 0.28, w: 0.62, h: 0.62, rectRadius: 0.14,
      fill: { color: col, transparency: 84 }, line: { color: col, width: 0.8, transparency: 40 }
    });
    s.addText(glyph, {
      x: x + 0.26, y: y + 0.37, w: 0.62, h: 0.4, fontSize: 17, bold: true,
      color: col, align: "center"
    });
    s.addText(name, { x: x + 1.06, y: y + 0.26, w: 3, h: 0.34, fontSize: 15, bold: true, color: C.text });
    s.addText(`风险：${risks}`, { x: x + 1.06, y: y + 0.64, w: 4.55, h: 0.3, fontSize: 10, color: C.muted });
    s.addText(`联动：${action}`, { x: x + 1.06, y: y + 0.98, w: 4.55, h: 0.3, fontSize: 10, color: col });
    s.addShape(pptx.ShapeType.line, {
      x: x + 0.26, y: y + 1.46, w: 5.34, h: 0,
      line: { color: col, width: 0.6, transparency: 60 }
    });
    s.addText("7×24 实时监测", { x: x + 0.26, y: y + 1.55, w: 2.4, h: 0.24, fontSize: 8.8, color: C.faint });
  });
  card(s, 0.65, 6.10, 12.03, 0.62, { fill: C.panel2, transparency: 15 });
  s.addText("多端协同：PC 安全工作台 · 移动端小程序（预警接收 / 事件上报 / 快速干预）· 大屏指挥舱 · 值班管理", {
    x: 0.90, y: 6.26, w: 11.55, h: 0.30, fontSize: 10.5, color: C.cyan, align: "center"
  });
}

/* ============================================================
 * P7 预警能力
 * ============================================================ */
{
  const s = newSlide("05 / ALERT ENGINE", "预警能力", "四级预警分级 + 可解释识别规则 + 自动升级，降低漏报与误报");
  const levels = [
    ["红色 · 紧急", "霸凌 / 攻击 / 危及人身安全", "工作台 + 语音震慑 + 值班领导 + 班主任", C.red],
    ["橙色 · 重要", "人员摔倒 / 持续冲突", "工作台 + 安保调度 + 班主任", C.orange],
    ["黄色 · 关注", "多人围堵 / 异常聚集", "工作台 + 现场核查", C.yellow],
    ["蓝色 · 提示", "占座 / 设备异常等一般事件", "工作台 + 工单流转", C.blue]
  ];
  levels.forEach(([name, desc, push, col], i) => {
    const y = 1.80 + i * 1.13;
    card(s, 0.65, y, 7.55, 0.98);
    s.addShape(pptx.ShapeType.rect, {
      x: 0.65, y: y + 0.18, w: 0.07, h: 0.62,
      fill: { color: col }, line: { color: col, transparency: 100 }
    });
    s.addText(name, { x: 0.88, y: y + 0.14, w: 2.2, h: 0.32, fontSize: 12.5, bold: true, color: col });
    s.addText(desc, { x: 0.88, y: y + 0.50, w: 3.1, h: 0.28, fontSize: 9.6, color: C.muted });
    s.addText(push, { x: 4.10, y: y + 0.34, w: 3.95, h: 0.28, fontSize: 9.3, color: C.text, align: "right" });
  });
  card(s, 8.55, 1.80, 4.13, 2.44);
  s.addText("识别规则（可解释）", { x: 8.80, y: 1.96, w: 3.4, h: 0.30, fontSize: 13, bold: true, color: C.cyan });
  const rules = [
    ["摔倒", "躯干倾角 > 65° 且持续窗口"],
    ["攻击", "手腕位移 Z-Score > 3"],
    ["围堵", "人员间距 < 3.5 × 肩宽"],
    ["升级", "围堵 + 攻击 → 疑似霸凌（红色）"]
  ];
  rules.forEach(([k, v], i) => {
    const y = 2.34 + i * 0.46;
    s.addText(k, { x: 8.80, y, w: 0.62, h: 0.3, fontSize: 9.8, bold: true, color: C.text });
    s.addText(v, { x: 9.48, y: y + 0.01, w: 2.9, h: 0.28, fontSize: 9.2, color: C.muted });
  });
  card(s, 8.55, 4.42, 4.13, 1.95);
  s.addText("降噪与时效", { x: 8.80, y: 4.58, w: 3.4, h: 0.30, fontSize: 13, bold: true, color: C.cyan });
  s.addText([
    { text: "同设备同类型 60 秒窗口去重", options: { bullet: { code: "2022" } } },
    { text: "多信号交叉验证，减少单帧误判", options: { bullet: { code: "2022" } } },
    { text: "置信度分级展示，辅助人工复核", options: { bullet: { code: "2022" } } },
    { text: "告警与处置全量写入审计日志", options: { bullet: { code: "2022" } } }
  ], {
    x: 8.80, y: 4.94, w: 3.65, h: 1.30, fontSize: 9.5, color: C.muted,
    valign: "top", paraSpaceAfter: 4
  });
  card(s, 0.65, 6.55, 12.03, 0.36, { fill: C.panel2, transparency: 20 });
  s.addText("算法可配置：阈值、窗口、派发角色均在配置文件中维护，支持按校情调优", {
    x: 0.90, y: 6.62, w: 11.55, h: 0.24, fontSize: 9.8, color: C.cyan, align: "center"
  });
}

/* ============================================================
 * P8 干预流程
 * ============================================================ */
{
  const s = newSlide("06 / CLOSED LOOP", "干预流程", "从风险发生到责任可溯，六步闭环不断点");
  const steps = [
    ["检测", "视觉 / 音频实时分析"],
    ["定级", "四级预警 + 自动升级"],
    ["推送", "工作台 / 短信 / 语音"],
    ["干预", "四类手段过程留痕"],
    ["归档", "预警 → 事件 → 工单"],
    ["溯源", "六节点统一时间轴"]
  ];
  steps.forEach(([name, desc], i) => {
    const x = 0.65 + i * 2.06;
    s.addShape(pptx.ShapeType.chevron, {
      x, y: 1.85, w: 1.92, h: 0.78,
      fill: { color: i >= 4 ? C.green : C.cyan, transparency: 86 },
      line: { color: i >= 4 ? C.green : C.cyan, width: 1, transparency: 40 }
    });
    s.addText(name, {
      x: x + 0.22, y: 1.96, w: 1.5, h: 0.3, fontSize: 12, bold: true,
      color: i >= 4 ? C.green : C.cyan, align: "center"
    });
    s.addText(desc, {
      x: x + 0.05, y: 2.28, w: 1.6, h: 0.28, fontSize: 8.2, color: C.muted, align: "center"
    });
  });
  card(s, 0.65, 3.00, 5.86, 3.55);
  s.addText("四类干预手段", { x: 0.92, y: 3.18, w: 4, h: 0.32, fontSize: 14, bold: true, color: C.cyan });
  const means = [
    ["语音震慑", "现场喇叭即时播报，第一时间制止"],
    ["安保调度", "就近值班员到场处置并回传进度"],
    ["领导通知", "红色预警直达值班领导与负责人"],
    ["现场处置", "记录处置动作、结果与佐证材料"]
  ];
  means.forEach(([k, v], i) => {
    const y = 3.62 + i * 0.68;
    s.addText(k, { x: 0.95, y, w: 1.2, h: 0.3, fontSize: 11, bold: true, color: C.text });
    s.addText(v, { x: 2.18, y: y + 0.01, w: 4.1, h: 0.28, fontSize: 9.6, color: C.muted });
    s.addShape(pptx.ShapeType.line, {
      x: 0.95, y: y + 0.46, w: 5.2, h: 0, line: { color: C.line, width: 0.4, transparency: 60 }
    });
  });
  card(s, 6.78, 3.00, 5.90, 3.55);
  s.addText("事件溯源 · 六节点时间轴", { x: 7.05, y: 3.18, w: 4.5, h: 0.32, fontSize: 14, bold: true, color: C.green });
  const nodes = [
    ["事件归档", C.green], ["触警记录", C.red], ["干预过程", C.cyan],
    ["推送回执", C.violet], ["工单闭环", C.yellow], ["违规处理", C.orange]
  ];
  nodes.forEach(([n, col], i) => {
    const x = 7.20 + i * 0.88;
    s.addShape(pptx.ShapeType.ellipse, {
      x, y: 3.85, w: 0.16, h: 0.16, fill: { color: col }, line: { color: col, transparency: 100 }
    });
    s.addText(n, {
      x: x - 0.34, y: 4.10, w: 0.84, h: 0.62, fontSize: 8, color: C.muted,
      align: "center", valign: "top"
    });
    if (i < nodes.length - 1) {
      s.addShape(pptx.ShapeType.line, {
        x: x + 0.16, y: 3.93, w: 0.72, h: 0,
        line: { color: C.line, width: 1 }
      });
    }
  });
  s.addText("完整记录「谁在什么时间做了什么」，支撑复盘、审计与家校沟通", {
    x: 7.05, y: 4.95, w: 5.4, h: 0.6, fontSize: 10, color: C.text, valign: "top", lineSpacingMultiple: 1.3
  });
  s.addText("状态机：待处置 → 已受理 → 干预中 → 已闭环", {
    x: 7.05, y: 5.72, w: 5.4, h: 0.32, fontSize: 9.5, color: C.cyan
  });
}

/* ============================================================
 * P9 质量验证
 * ============================================================ */
{
  const s = newSlide("07 / QUALITY", "质量与验证", "自动化测试、权限矩阵、安全防护与性能优化全部通过");
  const metrics = [
    ["120", "自动化测试通过", "1 项按环境跳过", C.green],
    ["18", "权限点矩阵校验", "6 角色全覆盖", C.cyan],
    ["6", "角色最小权限验证", "越权访问被拦截", C.blue],
    ["4", "端响应式适配", "PC / 平板 / 手机 / 大屏", C.violet]
  ];
  metrics.forEach(([v, k, note, col], i) => {
    const x = 0.65 + (i % 2) * 6.10, y = 1.80 + Math.floor(i / 2) * 1.28;
    card(s, x, y, 5.86, 1.10);
    s.addText(v, {
      x: x + 0.28, y: y + 0.18, w: 1.25, h: 0.60, fontFace: F.d, fontSize: 26, bold: true, color: col
    });
    s.addText(k, { x: x + 1.62, y: y + 0.22, w: 3.9, h: 0.30, fontSize: 12.5, bold: true, color: C.text });
    s.addText(note, { x: x + 1.62, y: y + 0.56, w: 3.9, h: 0.26, fontSize: 9.5, color: C.muted });
  });
  card(s, 0.65, 4.52, 5.86, 2.00);
  s.addText("安全防护", { x: 0.92, y: 4.68, w: 3, h: 0.30, fontSize: 13.5, bold: true, color: C.red });
  s.addText([
    { text: "PBKDF2 密码哈希 + 会话 Token 鉴权", options: { bullet: { code: "2022" } } },
    { text: "全部业务接口按权限点校验，越权即拒绝", options: { bullet: { code: "2022" } } },
    { text: "关键操作写入审计日志，不可静默篡改", options: { bullet: { code: "2022" } } },
    { text: "输入校验、错误码统一、敏感信息不外泄", options: { bullet: { code: "2022" } } }
  ], { x: 0.92, y: 5.04, w: 5.3, h: 1.35, fontSize: 9.6, color: C.muted, valign: "top", paraSpaceAfter: 3 });
  card(s, 6.78, 4.52, 5.90, 2.00);
  s.addText("性能与稳定", { x: 7.05, y: 4.68, w: 3, h: 0.30, fontSize: 13.5, bold: true, color: C.cyan });
  s.addText([
    { text: "GZip 响应压缩 + 静态资源分级缓存", options: { bullet: { code: "2022" } } },
    { text: "SQLite WAL 模式，读写并发不阻塞", options: { bullet: { code: "2022" } } },
    { text: "前端按需轮询 + 静默刷新，降低负载", options: { bullet: { code: "2022" } } },
    { text: "多模态服务缺失时自动降级，不中断主流程", options: { bullet: { code: "2022" } } }
  ], { x: 7.05, y: 5.04, w: 5.3, h: 1.35, fontSize: 9.6, color: C.muted, valign: "top", paraSpaceAfter: 3 });
  s.addText("验证口径：python -m pytest tests（120 passed / 1 skipped）· pyflakes 零告警 · 前端 JS 语法校验通过", {
    x: 0.65, y: 6.66, w: 12.03, h: 0.28, fontSize: 9, color: C.faint, align: "center"
  });
}

/* ============================================================
 * P10 优势亮点
 * ============================================================ */
{
  const s = newSlide("08 / ADVANTAGES", "优势亮点", "主动、精准、闭环、可控 —— 面向校园治理真实场景设计");
  const adv = [
    ["主动预警", "由事后回看转为事中干预，风险更早被看见", C.cyan],
    ["多模态降误报", "视觉 + 音频 + 规则交叉验证，判断更可信", C.violet],
    ["全流程闭环", "预警到归档不断点，处置责任清晰", C.green],
    ["角色化权限", "六类角色、十八项权限点，最小可用", C.blue],
    ["低依赖易部署", "单机可运行，缺失算法依赖自动降级", C.orange],
    ["可扩展底座", "占座、违规、值班等场景快速复用", C.red]
  ];
  adv.forEach(([k, v, col], i) => {
    const x = 0.65 + (i % 3) * 4.06, y = 1.80 + Math.floor(i / 3) * 1.62;
    card(s, x, y, 3.82, 1.42);
    s.addShape(pptx.ShapeType.rect, {
      x: x + 0.24, y: y + 0.26, w: 0.34, h: 0.04, fill: { color: col }, line: { color: col, transparency: 100 }
    });
    s.addText(k, { x: x + 0.24, y: y + 0.42, w: 3.3, h: 0.34, fontSize: 13.5, bold: true, color: C.text });
    s.addText(v, {
      x: x + 0.24, y: y + 0.82, w: 3.35, h: 0.48, fontSize: 9.5, color: C.muted,
      valign: "top", lineSpacingMultiple: 1.15
    });
  });
  card(s, 0.65, 5.30, 12.03, 1.36);
  s.addText("传统方案 vs 本系统", { x: 0.92, y: 5.42, w: 3, h: 0.28, fontSize: 12, bold: true, color: C.cyan });
  const rows = [
    ["发现方式", "人工盯屏、事后回看", "AI 全天候自动检测"],
    ["处置链路", "口头通知、记录分散", "系统派发、闭环留痕"],
    ["责任追溯", "录像翻查耗时", "六节点时间轴一键溯源"]
  ];
  rows.forEach(([k, a, b], i) => {
    const y = 5.74 + i * 0.30;
    s.addText(k, { x: 0.92, y, w: 1.2, h: 0.24, fontSize: 9, color: C.faint });
    s.addText(a, { x: 2.20, y, w: 3.5, h: 0.24, fontSize: 9, color: C.muted });
    s.addText(b, { x: 6.10, y, w: 4.6, h: 0.24, fontSize: 9, color: C.green });
  });
}

/* ============================================================
 * P11 未来规划
 * ============================================================ */
{
  const s = newSlide("09 / ROADMAP", "未来规划", "从单校闭环走向区域协同，持续提升预警与治理能力");
  const phases = [
    ["近期 · 夯实", C.cyan, [
      "移动端小程序正式上线（预警接收 / 上报 / 干预）",
      "预警阈值按校情持续调优，完善误报反馈闭环",
      "消息推送通道扩展（短信 / 企业微信 / 飞书）"
    ]],
    ["中期 · 扩展", C.blue, [
      "多校区统一纳管与分级授权",
      "接入实时视频流与更多感知设备",
      "模型增量训练与场景模板沉淀"
    ]],
    ["远期 · 协同", C.violet, [
      "区域级校园安全数据平台",
      "与心理健康、德育档案联动",
      "开放接口，构建校园安全生态"
    ]]
  ];
  phases.forEach(([name, col, items], i) => {
    const x = 0.65 + i * 4.06;
    card(s, x, 1.85, 3.82, 4.55);
    s.addShape(pptx.ShapeType.roundRect, {
      x: x + 0.24, y: 2.08, w: 1.55, h: 0.40, rectRadius: 0.2,
      fill: { color: col, transparency: 84 }, line: { color: col, width: 0.8, transparency: 40 }
    });
    s.addText(name, {
      x: x + 0.24, y: 2.15, w: 1.55, h: 0.28, fontSize: 10.5, bold: true, color: col, align: "center"
    });
    s.addShape(pptx.ShapeType.line, {
      x: x + 0.24, y: 2.72, w: 3.3, h: 0, line: { color: col, width: 0.8, transparency: 50 }
    });
    s.addText(items.map((t) => ({ text: t, options: { bullet: { code: "2022" } } })), {
      x: x + 0.24, y: 2.90, w: 3.35, h: 3.1, fontSize: 10, color: C.muted,
      valign: "top", paraSpaceAfter: 10, lineSpacingMultiple: 1.2
    });
    s.addText(`PHASE 0${i + 1}`, {
      x: x + 2.55, y: 4.90, w: 1.0, h: 0.3, fontFace: F.d, fontSize: 10,
      color: C.faint, align: "right"
    });
  });
  card(s, 0.65, 6.55, 12.03, 0.36, { fill: C.panel2, transparency: 25 });
  s.addText("坚持「安全第一、隐私最小化、数据可审计」的建设原则，稳步推进平台演进", {
    x: 0.90, y: 6.62, w: 11.55, h: 0.24, fontSize: 9.5, color: C.cyan, align: "center"
  });
}

/* ============================================================
 * P12 致谢
 * ============================================================ */
{
  const s = pptx.addSlide();
  bg(s, "cover");
  pageNo += 1;
  s.addText("THANKS", {
    x: 0.85, y: 1.55, w: 6, h: 0.4, fontFace: F.d, fontSize: 13,
    color: C.cyan, bold: true, charSpacing: 5
  });
  s.addText("感谢聆听", {
    x: 0.85, y: 2.05, w: 7.6, h: 1.0, fontSize: 46, bold: true, color: C.text
  });
  s.addText("让每一次风险，都被更早看见。", {
    x: 0.87, y: 3.20, w: 7.6, h: 0.45, fontSize: 16, color: C.cyan
  });
  s.addText("数智卫校 · 校园安全 AI 预警与干预系统", {
    x: 0.87, y: 3.80, w: 7.6, h: 0.32, fontSize: 11.5, color: C.muted
  });
  s.addShape(pptx.ShapeType.line, {
    x: 0.87, y: 4.42, w: 5.2, h: 0, line: { color: C.cyan, width: 0.8, transparency: 45 }
  });
  s.addText("汇报单位：数智卫校项目组        演示入口：http://127.0.0.1:8100", {
    x: 0.87, y: 4.66, w: 8.4, h: 0.30, fontSize: 10, color: C.faint
  });
  s.addText("2026 年 12 月", {
    x: 0.87, y: 5.02, w: 4, h: 0.30, fontSize: 10, color: C.faint
  });
}

/* ---------- 布局告警检查 ---------- */
pptx._slides.forEach((s) => {
  warnIfSlideHasOverlaps(s, pptx, { muteContainment: true, ignoreDecorativeShapes: true });
  warnIfSlideElementsOutOfBounds(s, pptx);
});

/* ---------- 输出 ---------- */
pptx.writeFile({ fileName: "数智卫校_校园安全AI预警与干预系统_汇报.pptx" })
  .then((f) => console.log("生成完成:", f))
  .catch((e) => { console.error("生成失败:", e); process.exit(1); });
