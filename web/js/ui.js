/* ============================================================
 * ui.js — 组件模板与动效系统（UI Template Library）
 * 数智卫校 UI 模板体系 / JS 层
 * 职责：
 *   1. 可复用组件模板：指标卡、卡片、表格、空态、骨架屏、分区头
 *   2. 页面过渡：视图挂载 + 错峰入场（stagger reveal）
 *   3. 微交互：数字滚动（count-up）、按钮加载态、Toast 生命周期
 * 所有模板函数返回纯 HTML 字符串，调用方负责 esc 转义业务数据。
 * ============================================================ */
const UI = (() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- 组件模板 ---------------- */

  /** 指标卡模板：{ k, v, cls, note } */
  function statCard(c, i = 0) {
    return `<div class="stat ${c.cls} reveal" style="--ri:${i}">
      <div class="k">${c.k}</div>
      <div class="v" data-countup="${c.countUp ? c.v : ''}">${c.v}</div>
      <div class="k" style="margin-top:7px">${c.note}</div></div>`;
  }

  /** 分区头模板：标题 + 装饰线 + 右侧提示 */
  function sectionHead(title, hint = '') {
    return `<div class="section-head"><h3>${title}</h3><div class="line"></div>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  }

  /** 表格模板：headers[] + rowsHtml + 空态兜底 */
  function table(headers, rowsHtml, emptyTitle, emptyHint) {
    if (!rowsHtml) return emptyState(emptyTitle || '暂无数据', emptyHint || '');
    return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
  }

  /** 空态模板 */
  function emptyState(title, hint = '') {
    return `<div class="empty"><b>${title}</b>${hint}</div>`;
  }

  /** 骨架屏模板：cards=指标卡数量，rows=文本行数量 */
  function skeleton(cards = 0, rows = 5) {
    const cardPart = cards ? `<div class="sk-cards">${'<div class="sk-card"></div>'.repeat(cards)}</div>` : '';
    const rowWidths = ['w80', 'w60', 'w40', 'w80', 'w60', 'w40'];
    const rowPart = Array.from({ length: rows }, (_, i) => `<div class="sk-row ${rowWidths[i % rowWidths.length]}"></div>`).join('');
    return `<div class="skeleton">${cardPart}${rowPart}</div>`;
  }

  /* ---------------- 页面过渡 ---------------- */

  /**
   * 视图挂载：当前内容淡出 → 注入新内容 → 子元素错峰入场。
   * 配合 .reveal/.in 与 --ri 错峰变量实现。
   */
  function mountView(container, html) {
    const run = () => {
      container.innerHTML = html;
      // 未标记 reveal 的直接子级统一补入场动画
      Array.from(container.children).forEach((el, i) => {
        if (!el.classList.contains('reveal')) {
          el.classList.add('reveal');
          el.style.setProperty('--ri', i);
        }
      });
      requestAnimationFrame(() => {
        container.querySelectorAll('.reveal').forEach(el => el.classList.add('in'));
      });
      countUpAll(container);
    };
    if (reduceMotion || !container.firstElementChild) { run(); return; }
    container.classList.add('view-leaving');
    setTimeout(() => { container.classList.remove('view-leaving'); run(); }, 160);
  }

  /* ---------------- 微交互 ---------------- */

  /** 数字滚动：仅对纯数字文本生效，配合 data-countup 属性触发 */
  function countUp(el) {
    const target = parseFloat(el.dataset.countup);
    if (Number.isNaN(target) || reduceMotion) return;
    const dur = 620, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased);
      if (p < 1) requestAnimationFrame(step);
    };
    el.textContent = '0';
    requestAnimationFrame(step);
  }

  function countUpAll(root) {
    root.querySelectorAll('[data-countup]').forEach(el => {
      if (el.dataset.countup) countUp(el);
    });
  }

  /** 按钮进入加载态，返回恢复函数 */
  function btnLoading(btn, label) {
    const old = btn.innerHTML;
    btn.classList.add('loading');
    btn.innerHTML = label || btn.textContent;
    return () => { btn.classList.remove('loading'); btn.innerHTML = old; };
  }

  /** Toast：入场 → 进度条 → 滑出 */
  function toast(root, msg, type = 'ok', ms = 3200) {
    const node = document.createElement('div');
    node.className = 'toast ' + type;
    node.textContent = msg;
    root.appendChild(node);
    setTimeout(() => {
      node.classList.add('leaving');
      setTimeout(() => node.remove(), 220);
    }, ms - 220);
  }

  return { statCard, sectionHead, table, emptyState, skeleton,
           mountView, countUpAll, btnLoading, toast, reduceMotion };
})();
