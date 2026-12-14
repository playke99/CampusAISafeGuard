/* ============================================================
 * app.js — 应用逻辑层
 * 数智卫校 · 校园安全 AI 预警与干预系统
 * 职责：状态管理、接口调用、视图渲染、登录/登出流程。
 * 视觉模板与动效统一引用 js/ui.js，样式统一引用 css/ 模板层。
 * ============================================================ */

/* ================= 基础工具 ================= */
const API = '/api/v1';
const state = { user: null, view: 'overview', alerts: [], filters: { status:'', severity:'', alert_type:'', q:'' }, eventFilters: { type:'', severity:'' }, eventsTab: 'events', timer: null };

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTime = (ts) => ts ? new Date(ts * 1000).toLocaleString('zh-CN', {hour12:false}) : '-';
const hasPerm = (p) => (state.user?.permissions || []).includes(p);

/* 令牌存储：优先 sessionStorage（关闭标签页即失效），兼容迁移旧 localStorage 值 */
const TOKEN_KEY = 'campus_token';
function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';
}
function setToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token);
  localStorage.removeItem(TOKEN_KEY);
}
function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

/** 数值安全化：证据链中的坐标只允许有限数值，避免属性注入与 NaN 渲染 */
function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(-10000, Math.min(10000, n)) : fallback;
}

/** 按钮异步操作防重：执行期间禁用，结束后恢复 */
async function withBusy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; }
}

function toast(msg, type = 'ok') { UI.toast($('toast'), msg, type); }

/* 登入/登出开机扫描：青色光束自上而下扫屏一次 */
function bootScan(ms = 560) {
  const fx = $('bootFx');
  if (UI.reduceMotion) return;
  fx.classList.add('on');
  setTimeout(() => fx.classList.remove('on'), ms);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(API + path, { ...options, headers });
  let body = {};
  try { body = await res.json(); } catch (e) { body = {}; }
  if (res.status === 401) { logout(false); throw new Error(body.error || '登录已过期'); }
  if (!res.ok || body.code !== 0) throw new Error(body.error || ('请求失败 ' + res.status));
  return body.data;
}

/* ================= 登录 ================= */
document.querySelectorAll('.demo-user').forEach(el => {
  const pick = () => { $('username').value = el.dataset.u; $('password').value = el.dataset.p; };
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.addEventListener('click', pick);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
  });
});
/* 密码显隐切换 */
$('pwdToggle').addEventListener('click', () => {
  const wrap = document.querySelector('.pwd-wrap');
  const showing = wrap.classList.toggle('show');
  $('password').type = showing ? 'text' : 'password';
  $('pwdToggle').setAttribute('aria-label', showing ? '隐藏密码' : '显示密码');
});

/* 错误提示微动效：设置时淡入，输入时自动隐藏 */
function setLoginError(msg) {
  const el = $('loginError');
  el.textContent = msg;
  el.classList.toggle('show', Boolean(msg));
}
['username', 'password'].forEach(id => {
  $(id).addEventListener('input', () => {
    $(id).classList.remove('input-error');
    setLoginError('');
  });
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  setLoginError('');
  const btn = $('loginForm').querySelector('button[type="submit"]');
  const restore = UI.btnLoading(btn, '正在验证身份…');
  try {
    const data = await api('/auth/login', { method:'POST', body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value }) });
    setToken(data.token);
    state.user = data.user;
    bootScan();          // 开机扫描过渡后进入工作台
    setTimeout(enterApp, UI.reduceMotion ? 0 : 380);
  } catch (err) {
    setLoginError(err.message);
    // 错误反馈微交互：卡片抖动 + 输入框红框
    $('username').classList.add('input-error');
    $('password').classList.add('input-error');
    const card = document.querySelector('.login-card');
    card.classList.remove('shake');
    void card.offsetWidth;  // 重启动画
    card.classList.add('shake');
  } finally {
    restore();
  }
});

function logout(showMsg = true) {
  const token = getToken();
  if (token) api('/auth/logout', { method:'POST' }).catch(() => {});
  clearToken();
  state.user = null;
  state.seenAlerts = null;
  state.filters = { status:'', severity:'', alert_type:'', q:'' };
  if (state.timer) clearInterval(state.timer);
  const app = $('app');
  if (UI.reduceMotion) { finishLogout(); return; }
  bootScan();            // 关机扫描过渡
  app.classList.add('leaving');
  setTimeout(finishLogout, 300);
  function finishLogout() {
    app.classList.add('hidden');
    app.classList.remove('leaving');
    $('mobileTabs').classList.remove('on');
    $('login').classList.remove('hidden');
    $('login').classList.add('login-enter');
    if (showMsg) toast('已退出登录');
  }
}
$('logoutBtn').addEventListener('click', () => logout());
$('mobileMenu').addEventListener('click', () => {
  const open = $('sidebar').classList.toggle('open');
  $('mobileMenu').setAttribute('aria-expanded', String(open));
});

/* ================= 主题切换（深色指挥舱 / 浅色政务门户） ================= */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('campus_theme', theme);
  $('themeBtn').textContent = theme === 'light' ? '◑ 深色' : '◐ 主题';
}
$('themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(next);
  toast(next === 'light' ? '已切换至浅色政务门户主题' : '已切换至深色指挥舱主题');
});
applyTheme(localStorage.getItem('campus_theme') || 'dark');

/* ================= 预警提示音 ================= */
function syncSoundBtn() {
  const btn = $('soundBtn');
  btn.classList.toggle('muted', UI.SoundFX.muted);
  btn.setAttribute('aria-pressed', String(!UI.SoundFX.muted));
  btn.textContent = UI.SoundFX.muted ? '🔕 音效' : '🔔 音效';
}
$('soundBtn').addEventListener('click', () => {
  const muted = UI.SoundFX.toggle();
  syncSoundBtn();
  toast(muted ? '预警音效已关闭' : '预警音效已开启');
  if (!muted) UI.SoundFX.alert('yellow');   // 开启时试听
});
// 浏览器要求用户手势后解锁音频上下文：首次点击/按键时静默建立
['click', 'keydown'].forEach(evt => {
  document.addEventListener(evt, () => UI.SoundFX.unlock(), { once: true });
});
syncSoundBtn();

/* ================= 导航 ================= */
const ICONS = {
  overview:'<path d="M3 12h7V3H3v9Zm0 9h7v-6H3v6Zm11 0h7V12h-7v9Zm0-18v6h7V3h-7Z"/>',
  alerts:'<path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5m0 3v.5"/>',
  events:'<path d="M5 3h11l4 4v14H5V3Z"/><path d="M9 9h7M9 13h7M9 17h4"/>',
  orders:'<path d="M4 6h16v14H4z"/><path d="M8 3v5M16 3v5M8 12h8M8 16h5"/>',
  scenarios:'<path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="4.5"/>',
  devices:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/><path d="M8 5V3m8 2V3"/>',
  users:'<circle cx="9" cy="8" r="3.4"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.5a3.4 3.4 0 0 1 0 6.6M17 14c2.6.5 4 2.6 4 6"/>',
  audit:'<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  metrics:'<path d="M4 20V9m5 11V4m5 16v-7m5 7V7"/>',
  duty:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m10 15 2 2 4-4"/>',
  seat:'<path d="M5 10V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v5"/><path d="M3 10h18v6H3z"/><path d="M6 16v4m12-4v4"/>'
};
const NAV = [
  { id:'overview', label:'态势总览', perm:'event.view', sub:'校园安全运行状态', group:'监测预警' },
  { id:'alerts', label:'预警中心', perm:'alert.view', sub:'实时预警与分级处置', group:'监测预警' },
  { id:'events', label:'事件中心', perm:'event.view', sub:'事件归档与推送记录', group:'处置闭环' },
  { id:'orders', label:'工单闭环', perm:'order.view', sub:'工单受理与处置闭环', group:'处置闭环' },
  { id:'duty', label:'值班管理', perm:'duty.view', sub:'排班 · 签到 · 交接班', group:'处置闭环' },
  { id:'scenarios', label:'智能场景', perm:'event.view', sub:'AI 能力演示与验证', group:'智能能力' },
  { id:'devices', label:'设备管理', perm:'device.view', sub:'摄像头 / 对讲 / 报警设备', group:'系统管理' },
  { id:'users', label:'用户与权限', perm:'user.manage', sub:'账号与角色权限', group:'系统管理' },
  { id:'audit', label:'审计日志', perm:'audit.view', sub:'关键操作留痕', group:'系统管理' },
  { id:'metrics', label:'运行指标', perm:'metrics.view', sub:'服务与业务指标', group:'系统管理' }
];
const NAV_GROUPS = ['监测预警', '处置闭环', '智能能力', '系统管理'];

function navIcon(id) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[id] || ''}</svg>`;
}

function buildNav() {
  $('nav').innerHTML = NAV_GROUPS.map(group => {
    const items = NAV.filter(n => n.group === group && hasPerm(n.perm));
    if (!items.length) return '';
    return `<div class="nav-group"><div class="nav-group-label">${group}</div>${items.map(n =>
      `<div class="nav-item" role="button" tabindex="0" data-view="${n.id}">${navIcon(n.id)}${n.label}</div>`).join('')}</div>`;
  }).join('');
  document.querySelectorAll('.nav-item').forEach(el => {
    const activate = () => go(el.dataset.view);
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });
}

/* 移动端底部标签栏：按权限取前 5 个核心入口 */
function buildMobileTabs() {
  const ids = ['overview', 'alerts', 'events', 'duty', 'orders'];
  const items = ids.map(id => NAV.find(n => n.id === id)).filter(n => n && hasPerm(n.perm)).slice(0, 5);
  $('mobileTabs').innerHTML = items.map(n =>
    `<button class="mt-item" data-view="${n.id}">${navIcon(n.id)}<span>${n.label}</span></button>`).join('');
  document.querySelectorAll('.mt-item').forEach(el =>
    el.addEventListener('click', () => go(el.dataset.view)));
}

/* 顶栏时钟：本地时间秒级刷新 */
function startClock() {
  const el = $('clock');
  if (!el) return;
  const tick = () => {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    el.textContent = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  tick();
  setInterval(tick, 1000);
}

/* 卡片光标聚光灯：CSS 变量 --mx/--my 驱动径向高光（rAF 节流） */
function startSpotlight() {
  if (UI.reduceMotion) return;
  let raf = 0, pending = null;
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest && e.target.closest('.card,.stat,.scenario,.cam');
    if (!card) return;
    pending = { card, x: e.clientX, y: e.clientY };
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!pending) return;
      const r = pending.card.getBoundingClientRect();
      pending.card.style.setProperty('--mx', `${((pending.x - r.left) / r.width * 100).toFixed(1)}%`);
      pending.card.style.setProperty('--my', `${((pending.y - r.top) / r.height * 100).toFixed(1)}%`);
      pending = null;
    });
  }, { passive: true });
}

async function enterApp() {
  $('login').classList.add('hidden');
  $('login').classList.remove('login-enter');
  $('app').classList.remove('hidden');
  $('userName').textContent = state.user.name || state.user.username;
  $('userRole').textContent = state.user.role_label || state.user.role;
  $('avatar').textContent = (state.user.name || state.user.username).slice(0, 1);
  buildNav();
  buildMobileTabs();
  $('mobileTabs').classList.add('on');
  go('overview');
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => { if (state.view === 'overview') loadOverview(true); }, 20000);
}

/* ================= 视图路由 ================= */
async function go(view) {
  state.view = view;
  const meta = NAV.find(n => n.id === view) || NAV[0];
  // 标题切换过渡：移除再触发 fadeRise
  const titleEl = $('pageTitle');
  titleEl.textContent = meta.label;
  titleEl.classList.remove('swap');
  void titleEl.offsetWidth;
  titleEl.classList.add('swap');
  $('pageSub').textContent = meta.sub;
  document.querySelectorAll('.nav-item').forEach(el => {
    const active = el.dataset.view === view;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  document.querySelectorAll('.mt-item').forEach(el => el.classList.toggle('active', el.dataset.view === view));
  $('sidebar').classList.remove('open');
  $('mobileMenu').setAttribute('aria-expanded', 'false');
  UI.mountView($('view'), UI.skeleton(view === 'overview' ? 6 : 0, view === 'overview' ? 4 : 6));
  try {
    if (view === 'overview') await loadOverview();
    else if (view === 'alerts') await loadAlerts();
    else if (view === 'events') await loadEvents();
    else if (view === 'orders') await loadOrders();
    else if (view === 'duty') await loadDuty();
    else if (view === 'scenarios') await loadScenarios();
    else if (view === 'devices') await loadDevices();
    else if (view === 'users') await loadUsers();
    else if (view === 'audit') await loadAudit();
    else if (view === 'metrics') await loadMetrics();
  } catch (err) {
    UI.mountView($('view'), UI.emptyState('加载失败', esc(err.message)));
  }
}

/* ================= 态势总览 ================= */
async function loadOverview(quiet = false) {
  if (!quiet) UI.mountView($('view'), UI.skeleton(6, 4));
  const d = await api('/overview');
  const s = d.stats;
  const sev = d.severity;
  const cards = [
    { k:'今日预警', v:s.alerts_today, cls:'cyan', note:'24h 内新增', countUp:true },
    { k:'待处置', v:s.pending, cls:'orange', note:'含受理 / 干预中', countUp:true },
    { k:'红色预警', v:s.red_open, cls:'red', note:'未闭环紧急事件', countUp:true },
    { k:'干预记录', v:s.interventions, cls:'green', note:'人工 + 智能干预', countUp:true },
    { k:'待办工单', v:s.orders_pending, cls:'yellow', note:'图书馆占座等', countUp:true },
    { k:'在线设备', v:`${s.devices_online}/${s.devices_total}`, cls:'cyan', note:'摄像头/对讲/报警' }
  ];
  const trend = svgTrend(d.trend);
  const sevTotal = Object.values(sev).reduce((a,b)=>a+b,0) || 1;
  const sevRows = [['red','红色'],['orange','橙色'],['yellow','黄色'],['blue','蓝色']].map(([k,label]) =>
    `<div class="sev-row"><span class="name">${label}</span><div class="sev-bar"><i style="width:${(sev[k]/sevTotal*100).toFixed(1)}%;background:var(--${k})"></i></div><span class="num">${sev[k]}</span></div>`
  ).join('');
  const typeEntries = Object.entries(d.types).filter(([,v]) => v > 0).sort((a,b)=>b[1]-a[1]);
  const typeMax = Math.max(1, ...typeEntries.map(([,v])=>v));
  const typeRows = typeEntries.length ? typeEntries.map(([k,v]) =>
    `<div class="sev-row"><span class="name" style="width:78px">${esc(TYPE_CN[k]||k)}</span><div class="sev-bar"><i style="width:${(v/typeMax*100).toFixed(1)}%;background:linear-gradient(90deg,var(--cyan),var(--blue))"></i></div><span class="num">${v}</span></div>`
  ).join('') : UI.emptyState('暂无预警数据', '运行智能场景后生成');
  const cams = d.cameras.map(c => `
    <div class="cam">
      <div class="cam-top"><i class="status-dot ${c.status==='online'?'':'offline'}"></i><b>${esc(c.device_id)}</b></div>
      <div class="cam-loc">${esc(c.location)}</div>
      <div class="cam-meta"><span>今日 ${c.alerts_today} 条</span><span>${c.last_alert ? '最近 '+esc(c.last_alert) : '无预警'}</span></div>
    </div>`).join('');
  const latest = d.latest.length ? d.latest.map(a => `
    <div class="latest-item" role="button" tabindex="0" data-alert="${esc(a.alert_id)}">
      <div class="latest-time">${esc(a.occurred_text.slice(5,16))}</div>
      <div style="min-width:0"><div class="latest-sum">${esc(a.summary)}</div>
        <div class="latest-meta"><span class="badge ${esc(a.severity)}">${esc(a.severity_label)}</span> · ${esc(a.location)} · ${esc(a.status_label)}</div></div>
    </div>`).join('') : UI.emptyState('暂无预警记录', '');

  const html = `
    <div class="grid stats">${cards.map((c,i) => UI.statCard(c, i)).join('')}</div>
    <div class="overview-grid">
      <div class="card"><div class="card-head"><h4>24 小时预警趋势</h4><span class="sub">按小时聚合</span></div><div class="chart-wrap">${trend}</div></div>
      <div class="card"><div class="card-head"><h4>预警级别分布</h4><span class="sub">共 ${sevTotal} 条</span></div>${sevRows}
        <div class="card-head" style="margin-top:22px"><h4>事件类型分布</h4></div>${typeRows}</div>
    </div>
    <div class="overview-grid2">
      <div class="card"><div class="card-head"><h4>前端感知设备</h4><span class="sub">${s.devices_online}/${s.devices_total} 在线</span></div><div class="cam-grid">${cams}</div></div>
      <div class="card"><div class="card-head"><h4>最新预警</h4><span class="sub">点击查看处置</span></div>${latest}</div>
    </div>`;
  // 静默轮询刷新不打断当前视觉状态，直接替换无过渡
  const fresh = quiet ? detectNewAlerts(d.latest) : (state.seenAlerts = new Set(d.latest.map(a => a.alert_id)), []);
  if (quiet) { $('view').innerHTML = html; bindOverviewClicks(); }
  else { UI.mountView($('view'), html, bindOverviewClicks); }
  if (fresh.length) notifyNewAlerts(fresh);
}

/** 轮询新增预警检测：返回本轮新出现的预警（首轮仅建立基线） */
function detectNewAlerts(latest) {
  if (!state.seenAlerts) {
    state.seenAlerts = new Set(latest.map(a => a.alert_id));
    return [];
  }
  const fresh = latest.filter(a => !state.seenAlerts.has(a.alert_id));
  latest.forEach(a => state.seenAlerts.add(a.alert_id));
  return fresh;
}

/** 新预警多感官提示：红色高亮闪烁 + 分级提示音 + Toast */
function notifyNewAlerts(fresh) {
  fresh.forEach(a => {
    const node = document.querySelector(`[data-alert="${CSS.escape(a.alert_id)}"]`);
    if (node) node.classList.add('flash');
  });
  const rank = { red: 3, orange: 2, yellow: 1, blue: 0 };
  const top = fresh.reduce((best, a) =>
    (rank[a.severity] ?? 0) > (rank[best] ?? 0) ? a.severity : best, 'blue');
  UI.SoundFX.alert(top);
  const topLabel = fresh.find(a => a.severity === top)?.severity_label || '';
  toast(`新增 ${fresh.length} 条预警${topLabel ? '（最高 ' + topLabel + '）' : ''}`,
        top === 'red' ? 'err' : 'ok');
}

function bindOverviewClicks() {
  document.querySelectorAll('[data-alert]').forEach(el => {
    const open = () => openAlert(el.dataset.alert);
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });
}

const TYPE_CN = { attack:'暴力攻击', fall:'人员摔倒', surround:'多人围堵', bullying:'霸凌冲突', danger_word:'危险言语', seat:'占座事件', behavior:'行为违规' };

function svgTrend(points) {
  const W = 720, H = 200, P = 26;
  const max = Math.max(3, ...points.map(p => p.count));
  const stepX = (W - P * 2) / Math.max(1, points.length - 1);
  const coords = points.map((p, i) => [P + i * stepX, H - P - (p.count / max) * (H - P * 2)]);
  const line = coords.map(([x,y],i) => `${i?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${coords[coords.length-1][0].toFixed(1)} ${H-P} L${P} ${H-P} Z`;
  const grid = [0,.25,.5,.75,1].map(r => `<line x1="${P}" y1="${(P+(H-2*P)*r).toFixed(1)}" x2="${W-P}" y2="${(P+(H-2*P)*r).toFixed(1)}" stroke="rgba(80,180,255,.09)" stroke-dasharray="3 5"/>`).join('');
  const labels = points.map((p,i) => (i % 4 === 0) ? `<text x="${coords[i][0]}" y="${H-7}" fill="#5c7895" font-size="10" text-anchor="middle">${p.label}</text>` : '').join('');
  const dots = coords.map(([x,y],i) => points[i].count ? `<circle cx="${x}" cy="${y}" r="3.2" fill="#3dd8ff"/>` : '').join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:200px">
    <defs><linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="rgba(61,216,255,.34)"/><stop offset="100%" stop-color="rgba(61,216,255,0)"/></linearGradient></defs>
    ${grid}<path d="${area}" fill="url(#areaFill)"/><path class="chart-draw" d="${line}" fill="none" stroke="#3dd8ff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labels}
  </svg>`;
}

/* ================= 预警中心 ================= */
async function loadAlerts() {
  const qs = new URLSearchParams();
  if (state.filters.status) qs.set('status', state.filters.status);
  if (state.filters.severity) qs.set('severity', state.filters.severity);
  if (state.filters.alert_type) qs.set('alert_type', state.filters.alert_type);
  if (state.filters.q) qs.set('q', state.filters.q);
  qs.set('limit', '100');
  const d = await api('/alerts?' + qs.toString());
  const rows = d.records.map(a => `
    <tr class="clickable" tabindex="0" aria-label="查看预警 ${esc(a.alert_id)}" data-alert="${esc(a.alert_id)}">
      <td><span class="badge ${esc(a.severity)}">${esc(a.severity_label)}</span></td>
      <td><div class="cell-main">${esc(a.type_label)}</div><div class="cell-sub">${esc(a.alert_id)}</div></td>
      <td><div class="cell-main" style="font-weight:500">${esc(a.summary)}</div><div class="cell-sub">${esc(a.location)} · ${esc(a.camera_id)}</div></td>
      <td>${(a.confidence*100).toFixed(0)}%</td>
      <td><span class="badge ${a.status==='closed'?'gray':'blue'}">${esc(a.status_label)}</span></td>
      <td style="white-space:nowrap">${esc(a.occurred_text)}</td>
    </tr>`).join('');
  const html = `
    <div class="toolbar">
      <select id="fSeverity"><option value="">全部级别</option><option value="red">红色</option><option value="orange">橙色</option><option value="yellow">黄色</option><option value="blue">蓝色</option></select>
      <select id="fStatus"><option value="">全部状态</option><option value="pending">待受理</option><option value="acknowledged">已受理</option><option value="intervening">干预中</option><option value="closed">已闭环</option></select>
      <select id="fType"><option value="">全部类型</option>${Object.entries(TYPE_CN).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
      <input id="fQ" placeholder="搜索摘要 / 地点" value="${esc(state.filters.q)}" style="width:200px">
      <button class="btn small" data-act="filter">筛选</button>
      <button class="btn small" data-act="reset">重置</button>
      <span class="spacer"></span>
      <span class="hint" style="font-size:11.5px;color:var(--muted)">共 ${d.total} 条预警</span>
      <button class="btn small" data-act="refresh">刷新</button>
    </div>
    ${UI.table(['级别','类型','摘要','置信度','状态','发生时间'], rows, '暂无预警', '可前往「智能场景」运行视觉预警演示')}`;
  UI.mountView($('view'), html, () => {
    ['fSeverity','fStatus','fType'].forEach(id => { const el = $(id); if (el) el.value = state.filters[id === 'fSeverity' ? 'severity' : id === 'fStatus' ? 'status' : 'alert_type'] || ''; });
    document.querySelectorAll('[data-alert]').forEach(el => {
      const open = () => openAlert(el.dataset.alert);
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
    if ($('fQ')) $('fQ').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); document.querySelector('[data-act="filter"]')?.click(); }
    });
    document.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
      if (el.dataset.act === 'filter') {
        state.filters.severity = $('fSeverity').value; state.filters.status = $('fStatus').value;
        state.filters.alert_type = $('fType').value; state.filters.q = $('fQ').value.trim();
        loadAlerts();
      } else if (el.dataset.act === 'reset') { state.filters = { status:'', severity:'', alert_type:'', q:'' }; loadAlerts(); }
      else loadAlerts();
    }));
  });
}

/* ================= 预警详情 / 处置 ================= */
async function openAlert(alertId) {
  openModal('预警详情', UI.skeleton(0, 6), '');
  try {
    const a = await api('/alerts/' + encodeURIComponent(alertId));
    const ev = a.evidence || {};
    const persons = Array.isArray(ev.snapshot?.persons) ? ev.snapshot.persons : [];
    const signals = (Array.isArray(ev.signals) ? ev.signals : []).map(s => `<span class="chip">${esc(s.signal_type)} · P${esc(num(s.person))} · ${Math.round(num(s.confidence) * 100)}%</span>`).join('') || '<span class="chip">无</span>';
    const advice = (Array.isArray(ev.advice) ? ev.advice : []).map((x,i) => `<div class="tl-item"><span class="t">建议 ${i+1}</span><span class="c">${esc(x)}</span></div>`).join('');
    const interventions = (a.interventions || []).map(it => `<div class="tl-item"><span class="t">${fmtTime(it.created_at)}</span><span class="c">${esc(it.operator)} · ${esc(ACTION_CN[it.kind]||it.kind)}${it.content ? '：'+esc(it.content) : ''}</span></div>`).join('') || '<div class="tl-item"><span class="t">-</span><span class="c">暂无干预记录</span></div>';
    const body = `
      <div class="notice" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <span class="badge ${esc(a.severity)}">${esc(a.severity_label)}</span>
        <span class="badge blue">${esc(a.type_label)}</span>
        <span class="badge gray">${esc(a.status_label)}</span>
        <span style="font-size:12px;color:var(--muted)">置信度 ${(a.confidence*100).toFixed(0)}% · ${esc(a.occurred_text)}</span>
      </div>
      <dl class="kv">
        <dt>预警编号</dt><dd>${esc(a.alert_id)}</dd>
        <dt>事件编号</dt><dd>${esc(a.event_id)}</dd>
        <dt>发生地点</dt><dd>${esc(a.location)}</dd>
        <dt>设备编号</dt><dd>${esc(a.camera_id)}</dd>
        <dt>事件摘要</dt><dd>${esc(a.summary)}</dd>
        <dt>检测信号</dt><dd>${signals}</dd>
      </dl>
      ${persons.length ? `<div class="pose-box">${poseSvg(persons)}<div style="font-size:11px;color:var(--muted);margin-top:6px">末帧姿态关键点还原（COCO-17）</div></div>` : ''}
      <div class="card-head" style="margin:20px 0 6px"><h4>智能处置建议</h4></div>
      <div class="timeline">${advice || '<div class="tl-item"><span class="t">-</span><span class="c">暂无建议</span></div>'}</div>
      <div class="card-head" style="margin:20px 0 6px"><h4>干预记录</h4></div>
      <div class="timeline">${interventions}</div>
      <div class="card-head" style="margin:20px 0 6px"><h4>结构化研判报告</h4></div>
      <div class="report">${esc(a.report_text || '')}</div>`;
    const canHandle = hasPerm('alert.handle');
    const foot = canHandle && a.status !== 'closed' ? `
      ${a.status === 'pending' ? `<button class="btn" data-ack="${esc(a.alert_id)}">受理预警</button>` : ''}
      <button class="btn" data-intervene="${esc(a.alert_id)}">记录干预</button>
      <button class="btn danger" data-close-alert="${esc(a.alert_id)}">闭环归档</button>` : `<button class="btn" data-close>关闭</button>`;
    openModal(`预警详情 · ${a.alert_id}`, body, foot, false);
    bindAlertActions(a.alert_id);
  } catch (err) {
    openModal('预警详情', UI.emptyState('加载失败', esc(err.message)), '<button class="btn" data-close>关闭</button>');
  }
}

const ACTION_CN = { ack:'受理', voice:'语音震慑', dispatch:'调度安保', notify:'通知领导', onsite:'现场处置', close:'闭环归档' };

function poseSvg(persons) {
  const EDGES = [[5,7],[7,9],[6,8],[8,10],[5,6],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16],[0,1],[0,2],[1,3],[2,4],[0,5],[0,6]];
  const colors = ['#3dd8ff','#ff9f43','#a78bfa','#32d583'];
  // 证据坐标统一数值化并限幅：即使证据链被写入异常值，也不会突破 SVG 属性边界
  const parts = persons.map((p, idx) => {
    if (!Array.isArray(p) || p.length < 17) return '';
    const c = colors[idx % colors.length];
    const pt = (i) => [num(p[i]?.[0]), num(p[i]?.[1])];
    const lines = EDGES.map(([a,b]) => {
      const [x1, y1] = pt(a), [x2, y2] = pt(b);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="2.4" opacity=".9"/>`;
    }).join('');
    const dots = Array.from({ length: 17 }, (_, i) => {
      const [x, y] = pt(i);
      return `<circle cx="${x}" cy="${y}" r="3.4" fill="#07162a" stroke="${c}" stroke-width="2"/>`;
    }).join('');
    const [nx, ny] = pt(0);
    return `<g>${lines}${dots}<text x="${nx}" y="${ny - 14}" fill="${c}" font-size="12" text-anchor="middle">P${idx}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 640 420" preserveAspectRatio="xMidYMid meet"><rect width="640" height="420" fill="rgba(4,14,28,.5)" rx="10"/><g transform="translate(0,-20)">${parts}</g></svg>`;
}

function bindAlertActions(alertId) {
  const ack = document.querySelector('[data-ack]');
  if (ack) ack.addEventListener('click', () => withBusy(ack, async () => {
    try { await api('/alerts/' + alertId + '/ack', { method:'POST' }); toast('预警已受理'); openAlert(alertId); loadAlerts(); }
    catch (e) { toast(e.message, 'err'); }
  }));
  const iv = document.querySelector('[data-intervene]');
  if (iv) iv.addEventListener('click', () => openIntervene(alertId));
  const cl = document.querySelector('[data-close-alert]');
  if (cl) cl.addEventListener('click', () => openCloseAlert(alertId));
}

function openIntervene(alertId) {
  const body = `
    <p style="font-size:12.5px;color:var(--muted);line-height:1.7;margin-bottom:14px">选择干预方式并填写处置说明，记录将写入干预时间线与审计日志。</p>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
      ${[['voice','语音震慑','现场播放制止话术'],['dispatch','调度安保','派员赶赴现场'],['notify','通知领导','推送班主任/值班领导'],['onsite','现场处置','值班人员现场处理']].map(([k,t,d]) =>
        `<button class="btn" data-kind="${k}" style="flex-direction:column;align-items:flex-start;padding:14px"><b>${t}</b><small style="color:var(--muted);font-weight:400;margin-top:4px">${d}</small></button>`).join('')}
    </div>
    <div class="field" style="margin-top:14px"><label>处置说明</label><textarea id="ivContent" rows="3" placeholder="例如：已调度 2 名安保人员前往现场"></textarea></div>`;
  openModal('记录干预', body, `<button class="btn" data-close>取消</button>`, false);
  document.querySelectorAll('[data-kind]').forEach(btn => btn.addEventListener('click', () => withBusy(btn, async () => {
    try {
      await api('/alerts/' + alertId + '/intervene', { method:'POST', body: JSON.stringify({ kind: btn.dataset.kind, content: $('ivContent').value.trim() }) });
      toast('干预已记录'); closeModal(); openAlert(alertId);
    } catch (e) { toast(e.message, 'err'); }
  })));
}

function openCloseAlert(alertId) {
  openModal('闭环归档', `
    <p style="font-size:12.5px;color:var(--muted);line-height:1.7;margin-bottom:14px">确认现场处置完成后闭环该预警，闭环记录不可撤回。</p>
    <div class="field"><label>处置结果</label><textarea id="closeResult" rows="3" placeholder="例如：现场已隔离涉事学生，通知家长，完成教育谈话"></textarea></div>`,
    `<button class="btn" data-close>取消</button><button class="btn primary" id="doClose">确认闭环</button>`, false);
  $('doClose').addEventListener('click', () => withBusy($('doClose'), async () => {
    try {
      await api('/alerts/' + alertId + '/close', { method:'POST', body: JSON.stringify({ result: $('closeResult').value.trim() || '现场处置完成' }) });
      toast('预警已闭环'); closeModal(); loadAlerts();
    } catch (e) { toast(e.message, 'err'); }
  }));
}

/* ================= 事件中心 ================= */
async function loadEvents() {
  const tab = state.eventsTab;
  const content = tab === 'events'
    ? await renderEventsTable(state.eventFilters.type, state.eventFilters.severity)
    : await renderPushesTable();
  const html = `
    <div class="tabs">
      <div class="tab ${tab==='events'?'active':''}" data-tab="events">事件归档</div>
      <div class="tab ${tab==='pushes'?'active':''}" data-tab="pushes">推送记录</div>
    </div>${content}`;
  UI.mountView($('view'), html, () => {
    document.querySelectorAll('[data-tab]').forEach(el => el.addEventListener('click', () => { state.eventsTab = el.dataset.tab; loadEvents(); }));
    document.querySelectorAll('[data-trace]').forEach(b => b.addEventListener('click', () => openTrace(b.dataset.trace)));
    if (tab === 'events' && $('eFilter')) {
      $('eFilter').addEventListener('click', () => {
        state.eventFilters = { type: $('eType').value, severity: $('eSev').value };
        loadEvents();
      });
    }
  });
}

async function renderEventsTable(type = '', severity = '') {
  const qs = new URLSearchParams({ limit:'100' });
  if (type) qs.set('event_type', type);
  if (severity) qs.set('severity', severity);
  const d = await api('/events?' + qs.toString());
  const rows = d.records.map(e => `<tr>
    <td><span class="badge ${esc(e.severity)}">${esc(e.severity)}</span></td>
    <td><span class="badge gray">${esc(EVENT_CN[e.event_type]||e.event_type)}</span></td>
    <td><div class="cell-main" style="font-weight:500">${esc(e.summary)}</div><div class="cell-sub">${esc(e.location)}</div></td>
    <td>${esc(e.source)}</td><td style="white-space:nowrap">${esc(e.created_text)}</td>
    <td><button class="btn small" data-trace="${esc(e.event_id)}">溯源</button></td></tr>`).join('');
  return `<div class="toolbar">
      <select id="eType"><option value="">全部类型</option>${Object.entries(EVENT_CN).map(([k,v])=>`<option value="${k}" ${type===k?'selected':''}>${v}</option>`).join('')}</select>
      <select id="eSev"><option value="">全部级别</option>${['red','orange','yellow','blue'].map(v=>`<option value="${v}" ${severity===v?'selected':''}>${v}</option>`).join('')}</select>
      <button class="btn small" id="eFilter">筛选</button><span class="spacer"></span>
      <span style="font-size:11.5px;color:var(--muted)">共 ${d.total} 条</span></div>
    ${UI.table(['级别','类型','摘要','来源','时间','操作'], rows, '暂无事件', '事件将在预警与场景运行后自动归档')}`;
}
const EVENT_CN = { alert:'预警事件', work_order:'占座工单', violation:'行为违规', report:'研判报告', deterrence:'口头制止' };

/* 事件溯源：全链路时间轴（事件→预警→干预→推送→工单→违规） */
async function openTrace(eventId) {
  openModal('事件溯源', UI.skeleton(0, 5), '');
  try {
    const d = await api('/events/' + encodeURIComponent(eventId) + '/trace');
    const nodes = d.timeline.map(n => `
      <div class="trace-node kind-${esc(n.kind)}">
        <div class="tn-head"><span class="tn-time">${esc(n.at_text)}</span>
          <span class="tn-label">${esc(n.label)}</span></div>
        <div class="tn-detail">${esc(n.detail || '')}</div>
      </div>`).join('');
    const body = `
      <dl class="kv" style="margin-bottom:18px">
        <dt>事件编号</dt><dd>${esc(d.event.event_id)}</dd>
        <dt>事件摘要</dt><dd>${esc(d.event.summary || '')}</dd>
        <dt>发生地点</dt><dd>${esc(d.event.location || '')}</dd>
        <dt>来源</dt><dd>${esc(d.event.source || '')}</dd>
      </dl>
      <div class="card-head" style="margin:0 0 6px"><h4>全链路时间轴</h4>
        <span class="sub">${d.timeline.length} 个节点</span></div>
      ${nodes || UI.emptyState('暂无链路节点', '')}`;
    openModal('事件溯源 · ' + d.event.event_id, body,
              '<button class="btn" data-close>关闭</button>');
  } catch (err) {
    openModal('事件溯源', UI.emptyState('加载失败', esc(err.message)),
              '<button class="btn" data-close>关闭</button>');
  }
}

async function renderPushesTable() {
  const d = await api('/pushes');
  const rows = d.records.map(p => `<tr>
    <td><span class="badge ${esc(p.severity)}">${esc(p.severity)}</span></td>
    <td>${esc(p.summary)}</td>
    <td>${(p.targets||[]).map(t=>`<span class="chip">${esc(t)}</span>`).join('') || '-'}</td>
    <td style="white-space:nowrap">${esc(p.created_text)}</td></tr>`).join('');
  return UI.table(['级别','推送摘要','推送对象','时间'], rows, '暂无推送记录', '告警触发后自动生成定向推送');
}

/* ================= 工单闭环 ================= */
async function loadOrders() {
  const d = await api('/orders');
  const rows = d.records.map(o => `<tr>
    <td><div class="cell-main">${esc(o.seat_id)}</div><div class="cell-sub">${esc(o.event_id)}</div></td>
    <td>${esc(o.location)}</td>
    <td><span class="badge ${o.status==='pending'?'yellow':'green'}">${o.status==='pending'?'待处理':'已闭环'}</span></td>
    <td style="white-space:nowrap">${esc(o.created_text)}</td>
    <td>${o.status==='pending' && hasPerm('order.close') ? `<button class="btn small" data-order="${esc(o.event_id)}">闭环</button>` : '-'}</td>
  </tr>`).join('');
  const html = `
    <div class="toolbar"><span class="badge blue">图书馆占座扩展场景</span><span class="spacer"></span>
      ${hasPerm('scenario.run')?`<button class="btn small" data-run-seat>运行占座演示</button>`:''}
      <button class="btn small" data-refresh-order>刷新</button></div>
    ${UI.table(['座位 / 工单','区域','状态','创建时间','操作'], rows, '暂无工单', '运行占座演示后自动生成待处理工单')}`;
  UI.mountView($('view'), html, () => {
    document.querySelectorAll('[data-order]').forEach(btn => btn.addEventListener('click', () => withBusy(btn, async () => {
      try { await api('/orders/' + encodeURIComponent(btn.dataset.order) + '/close', { method:'POST' }); toast('工单已闭环'); loadOrders(); }
      catch (e) { toast(e.message, 'err'); }
    })));
    document.querySelectorAll('[data-refresh-order]').forEach(b => b.addEventListener('click', loadOrders));
    document.querySelectorAll('[data-run-seat]').forEach(b => b.addEventListener('click', () => runScenario('seat')));
  });
}

/* ================= 值班管理 ================= */
const DUTY_STATUS_BADGE = { scheduled:'yellow', checked_in:'blue', completed:'green', missed:'red' };
async function loadDuty() {
  const qs = new URLSearchParams();
  if (state.dutyFilters?.date_from) qs.set('date_from', state.dutyFilters.date_from);
  if (state.dutyFilters?.date_to) qs.set('date_to', state.dutyFilters.date_to);
  if (state.dutyFilters?.staff) qs.set('staff', state.dutyFilters.staff);
  const d = await api('/duty/schedules?' + qs.toString());
  state.dutyOptions = d.staff_options;
  const ts = d.today_stats;
  const cards = [
    { k:'今日待签到', v:ts.scheduled, cls:'yellow', note:'scheduled', countUp:true },
    { k:'今日值班中', v:ts.checked_in, cls:'cyan', note:'checked_in', countUp:true },
    { k:'今日已完成', v:ts.completed, cls:'green', note:'completed', countUp:true },
    { k:'今日漏签', v:ts.missed, cls:'red', note:'missed', countUp:true }
  ];
  const statusBadge = (s) => `<span class="badge ${DUTY_STATUS_BADGE[s.status]||'gray'}">${esc(s.status_label)}</span>`;
  const rows = d.records.map(s => {
    const mine = d.can_checkin && s.staff_username === d.current_user;
    const ops = [];
    if (mine && s.status === 'scheduled') ops.push(`<button class="btn small" data-check-in="${s.id}">签到</button>`);
    if (mine && s.status === 'checked_in') ops.push(`<button class="btn small" data-check-out="${s.id}">签退</button>`);
    if (d.can_checkin) ops.push(`<button class="btn small" data-handover="${s.id}">交接</button>`);
    return `<tr>
      <td style="white-space:nowrap">${esc(s.duty_date)}</td>
      <td><span class="badge gray">${esc(s.shift_label)}</span></td>
      <td><div class="cell-main">${esc(s.staff_name || s.staff_username)}</div><div class="cell-sub">${esc(s.staff_username)}</div></td>
      <td>${esc(s.location)}</td>
      <td>${statusBadge(s)}${s.note ? `<div class="cell-sub">${esc(s.note)}</div>` : ''}</td>
      <td style="white-space:nowrap">${esc(s.check_in_text)}</td>
      <td style="white-space:nowrap">${esc(s.check_out_text)}</td>
      <td><div class="actions">${ops.join('') || '-'}</div></td>
    </tr>`;
  }).join('');
  const manageForm = d.can_manage ? `
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h4>新增排班</h4><span class="sub">同人同日同班次唯一</span></div>
      <div class="form-row">
        <div class="field"><label>值班人员</label><select id="dStaff">${d.staff_options.map(o => `<option value="${esc(o.username)}">${esc(o.name)}（${esc(o.username)}）</option>`).join('')}</select></div>
        <div class="field"><label>日期</label><input id="dDate" type="date"></div>
        <div class="field"><label>班次</label><select id="dShift"><option value="morning">早班 08:00-16:00</option><option value="evening">中班 16:00-24:00</option><option value="night">夜班 00:00-08:00</option></select></div>
        <div class="field"><label>值班区域</label><input id="dLoc" placeholder="校门岗 / 监控中心 / 宿舍巡查"></div>
      </div>
      <div class="field"><label>备注（可选）</label><input id="dNote" placeholder="如：重点关注宿舍楼巡查"></div>
      <button class="btn primary" id="dAdd">创建排班</button></div>` : '';
  const html = `
    <div class="grid stats quad">${cards.map((c,i) => UI.statCard(c, i)).join('')}</div>
    ${manageForm}
    <div class="toolbar">
      <input id="dFrom" type="date" value="${esc(state.dutyFilters?.date_from || '')}">
      <input id="dTo" type="date" value="${esc(state.dutyFilters?.date_to || '')}">
      <select id="dFilterStaff"><option value="">全部人员</option>${d.staff_options.map(o => `<option value="${esc(o.username)}" ${state.dutyFilters?.staff === o.username ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>
      <button class="btn small" data-act="duty-filter">筛选</button>
      <button class="btn small" data-act="duty-reset">重置</button>
      <span class="spacer"></span>
      <span style="font-size:11.5px;color:var(--muted)">共 ${d.records.length} 条</span>
      <button class="btn small" data-act="duty-refresh">刷新</button>
    </div>
    ${UI.table(['日期','班次','值班人','区域','状态','签到','签退','操作'], rows, '暂无排班', '由安保负责人创建排班后展示')}`;
  UI.mountView($('view'), html, () => {
    document.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
      if (el.dataset.act === 'duty-filter') {
        state.dutyFilters = { date_from: $('dFrom').value, date_to: $('dTo').value, staff: $('dFilterStaff').value };
        loadDuty();
      } else if (el.dataset.act === 'duty-reset') { state.dutyFilters = {}; loadDuty(); }
      else loadDuty();
    }));
    const act = async (id, action, btn) => withBusy(btn, async () => {
      try { await api(`/duty/schedules/${id}/${action}`, { method:'POST' });
        toast(action === 'check_in' ? '已签到' : '已签退'); loadDuty(); }
      catch (e) { toast(e.message, 'err'); }
    });
    document.querySelectorAll('[data-check-in]').forEach(b => b.addEventListener('click', () => act(b.dataset.checkIn, 'check_in', b)));
    document.querySelectorAll('[data-check-out]').forEach(b => b.addEventListener('click', () => act(b.dataset.checkOut, 'check_out', b)));
    document.querySelectorAll('[data-handover]').forEach(b => b.addEventListener('click', () => openHandover(b.dataset.handover)));
    if (d.can_manage) {
      $('dAdd').addEventListener('click', () => withBusy($('dAdd'), async () => {
        try {
          await api('/duty/schedules', { method:'POST', body: JSON.stringify({
            staff_username: $('dStaff').value, duty_date: $('dDate').value,
            shift: $('dShift').value, location: $('dLoc').value.trim(),
            note: $('dNote').value.trim() }) });
          toast('排班已创建'); loadDuty();
        } catch (e) { toast(e.message, 'err'); }
      }));
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (!$('dDate').value) $('dDate').value = today;
    }
  });
}

async function openHandover(scheduleId) {
  openModal('交接班', UI.skeleton(0, 4), '');
  try {
    const d = await api('/duty/handovers?schedule_id=' + scheduleId);
    const tl = d.records.length ? d.records.map(h => `
      <div class="tl-item"><span class="t">${esc(h.created_text)}</span>
        <span class="c">${esc(h.from_user)} → ${esc(h.to_user)}：${esc(h.content)}</span></div>`).join('')
      : '<div class="tl-item"><span class="t">-</span><span class="c">暂无交接记录</span></div>';
    const options = (state.dutyOptions || []).filter(o => o.username !== state.user.username)
      .map(o => `<option value="${esc(o.username)}">${esc(o.name)}（${esc(o.username)}）</option>`).join('');
    const body = `
      <div class="card-head" style="margin-bottom:8px"><h4>交接记录</h4></div>
      <div class="timeline" style="max-height:200px;overflow:auto">${tl}</div>
      <div class="card-head" style="margin:20px 0 8px"><h4>发起交接</h4></div>
      <div class="field"><label>接班人</label><select id="hTo">${options}</select></div>
      <div class="field"><label>交接事项</label><textarea id="hContent" rows="3" placeholder="例：巡查无异常，设备运行正常，注意夜间宿舍楼道"></textarea></div>`;
    openModal('交接班', body, `<button class="btn" data-close>取消</button><button class="btn primary" id="hSubmit">确认交接</button>`, false);
    $('hSubmit').addEventListener('click', () => withBusy($('hSubmit'), async () => {
      try {
        await api('/duty/handovers', { method:'POST', body: JSON.stringify({
          schedule_id: Number(scheduleId), to_user: $('hTo').value,
          content: $('hContent').value.trim() }) });
        toast('交接已记录'); closeModal();
      } catch (e) { toast(e.message, 'err'); }
    }));
  } catch (err) {
    openModal('交接班', UI.emptyState('加载失败', esc(err.message)), '<button class="btn" data-close>关闭</button>');
  }
}

/* ================= 智能场景 ================= */
async function loadScenarios() {
  const d = await api('/scenarios');
  const groups = {};
  d.scenarios.forEach(s => (groups[s.group] = groups[s.group] || []).push(s));
  const html = Object.entries(groups).map(([g, items], gi) => `
    <div class="section-head" style="margin-top:8px"><h3>${esc(g)}</h3><div class="line"></div></div>
    <div class="scenario-grid">${items.map((s, i) => `
      <div class="scenario reveal" style="--ri:${gi * 2 + i}"><div class="group">${esc(s.group)}</div><h4>${esc(s.title)}</h4><p>${esc(s.desc)}</p>
        <div class="run"><button class="btn primary" data-run="${esc(s.name)}" ${hasPerm('scenario.run')?'':'disabled'}>运行场景</button><small>${s.name}</small></div>
      </div>`).join('')}</div>`).join('');
  UI.mountView($('view'), `<div class="notice">场景演示基于真实算法链路：视觉场景由姿态关键点实时判定，语音场景读取 audio_assets 真实音频，结果自动写入预警中心与事件归档。</div>${html}`, () => {
    document.querySelectorAll('[data-run]').forEach(btn => btn.addEventListener('click', () => runScenario(btn.dataset.run)));
  });
}

async function runScenario(name) {
  openModal('场景运行中', UI.skeleton(0, 5), '', true);
  try {
    const r = await api('/scenarios/' + encodeURIComponent(name), { method:'POST' });
    const steps = r.steps.map((s,i) => `<div class="step ${s.ok?'':'fail'}"><div class="idx">${i+1}</div><div><b>${esc(s.label)}</b><p>${esc(s.detail)}</p></div></div>`).join('');
    const counts = `<div class="result-stats"><span>预警<b>${r.alerts.length}</b></span><span>事件<b>${r.events.length}</b></span><span>推送<b>${r.pushes.length}</b></span><span>工单<b>${r.orders.length}</b></span><span>违规<b>${r.violations.length}</b></span></div>`;
    const audio = (r.audio||[]).map(a => `<div style="margin-top:8px"><div style="font-size:11.5px;color:var(--muted);margin-bottom:5px">${esc(a.label)}</div><audio controls src="${esc(a.src)}"></audio></div>`).join('');
    const report = r.report_text ? `<div class="card-head" style="margin:20px 0 8px"><h4>生成报告</h4></div><div class="report">${esc(r.report_text)}</div>` : '';
    openModal(r.title || '场景结果', `${counts}<div class="steps">${steps}</div>${audio}${report}`,
      `${r.alerts.length ? `<button class="btn primary" data-open-alert="${esc(r.alerts[0].alert_id)}">查看预警详情</button>` : ''}<button class="btn" data-close>关闭</button>`);
    const openBtn = document.querySelector('[data-open-alert]');
    if (openBtn) openBtn.addEventListener('click', () => openAlert(openBtn.dataset.openAlert));
    toast('场景执行完成');
    if (state.view === 'overview') loadOverview(true);
  } catch (err) {
    openModal('场景执行失败', UI.emptyState('执行失败', esc(err.message)), '<button class="btn" data-close>关闭</button>');
  }
}

/* ================= 设备 ================= */
async function loadDevices() {
  const d = await api('/devices');
  const rows = d.records.map(v => `<tr>
    <td><div class="cell-main">${esc(v.device_id)}</div></td>
    <td><span class="badge gray">${esc(TYPE_DEV[v.dtype]||v.dtype)}</span></td>
    <td>${esc(v.location)}</td>
    <td><i class="status-dot ${v.status==='online'?'':'offline'}" style="display:inline-block;margin-right:6px"></i>${v.status==='online'?'在线':'离线'}</td></tr>`).join('');
  const form = hasPerm('device.manage') ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h4>新增设备</h4></div>
    <div class="form-row"><div class="field"><label>设备编号</label><input id="dId" placeholder="dorm-cam-03"></div>
    <div class="field"><label>类型</label><select id="dType"><option value="camera">摄像头</option><option value="intercom">对讲</option><option value="alarm">报警器</option></select></div>
    <div class="field"><label>安装位置</label><input id="dLoc" placeholder="宿舍楼B座3层楼道"></div>
    <div class="field" style="display:flex;align-items:flex-end"><button class="btn primary block" id="dAdd">添加设备</button></div></div></div>` : '';
  UI.mountView($('view'), `${form}<div class="table-wrap"><table><thead><tr><th>设备编号</th><th>类型</th><th>位置</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table></div>`, () => {
    if (hasPerm('device.manage')) $('dAdd').addEventListener('click', () => withBusy($('dAdd'), async () => {
      try {
        await api('/devices', { method:'POST', body: JSON.stringify({ device_id:$('dId').value.trim(), dtype:$('dType').value, location:$('dLoc').value.trim() }) });
        toast('设备已添加'); loadDevices();
      } catch (e) { toast(e.message, 'err'); }
    }));
  });
}
const TYPE_DEV = { camera:'摄像头', intercom:'对讲设备', alarm:'报警装置' };

/* ================= 用户 ================= */
async function loadUsers() {
  const d = await api('/users');
  const rows = d.records.map(u => `<tr>
    <td><div class="cell-main">${esc(u.username)}</div><div class="cell-sub">${esc(u.name)}</div></td>
    <td><span class="badge blue">${esc(u.role_label)}</span></td>
    <td>${u.enabled ? '<span class="badge green">启用</span>' : '<span class="badge gray">停用</span>'}</td>
    <td style="white-space:nowrap">${fmtTime(u.created_at)}</td></tr>`).join('');
  const html = `
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h4>新增账号</h4><span class="sub">密码至少 8 位</span></div>
      <div class="form-row"><div class="field"><label>账号</label><input id="uName" placeholder="3-32 位字母/数字/下划线"></div>
      <div class="field"><label>姓名</label><input id="uReal" placeholder="真实姓名"></div>
      <div class="field"><label>密码</label><input id="uPass" type="password" placeholder="至少 8 位"></div>
      <div class="field"><label>角色</label><select id="uRole">${Object.entries(ROLE_CN).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div></div>
      <button class="btn primary" id="uAdd">创建账号</button></div>
    <div class="table-wrap"><table><thead><tr><th>账号 / 姓名</th><th>角色</th><th>状态</th><th>创建时间</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  UI.mountView($('view'), html, () => {
    $('uAdd').addEventListener('click', () => withBusy($('uAdd'), async () => {
      try {
        await api('/users', { method:'POST', body: JSON.stringify({ username:$('uName').value.trim(), name:$('uReal').value.trim(), password:$('uPass').value, role:$('uRole').value }) });
        toast('账号已创建'); loadUsers();
      } catch (e) { toast(e.message, 'err'); }
    }));
  });
}
const ROLE_CN = { admin:'系统管理员', security_leader:'安保负责人', security_staff:'安保值班员', duty_principal:'值班领导', head_teacher:'班主任', viewer:'演示访客' };

/* ================= 审计 ================= */
async function loadAudit() {
  const d = await api('/audit');
  const rows = d.records.map(a => `<tr><td style="white-space:nowrap">${esc(a.created_text)}</td><td><b>${esc(a.username)}</b></td>
    <td><span class="badge gray">${esc(a.action)}</span></td><td>${esc(a.detail)}</td></tr>`).join('');
  UI.mountView($('view'), `<div class="table-wrap"><table><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>详情</th></tr></thead><tbody>${rows}</tbody></table></div>`);
}

/* ================= 指标 ================= */
async function loadMetrics() {
  const d = await api('/metrics');
  const counters = Object.entries(d.counters || {}).map(([k,v]) => `<div class="cam"><div class="cam-loc">${esc(k)}</div><div class="cell-main" style="font-size:20px;margin-top:6px">${v}</div></div>`).join('');
  const dbRows = Object.entries(d.db || {}).map(([k,v]) => `<div class="cam"><div class="cam-loc">${esc(DB_CN[k]||k)}</div><div class="cell-main" style="font-size:20px;margin-top:6px">${v}</div></div>`).join('');
  const html = `
    <div class="stats" style="grid-template-columns:repeat(3,1fr)">
      <div class="stat cyan reveal" style="--ri:0"><div class="k">服务运行时长</div><div class="v">${Math.floor(d.uptime_sec/60)}<small>分钟</small></div></div>
      ${UI.statCard({ k:'接口调用计数', v:Object.values(d.counters||{}).reduce((a,b)=>a+b,0), cls:'green', note:'', countUp:true }, 1)}
      ${UI.statCard({ k:'业务记录总量', v:Object.values(d.db||{}).reduce((a,b)=>a+b,0), cls:'yellow', note:'', countUp:true }, 2)}
    </div>
    ${UI.sectionHead('业务数据')}
    <div class="cam-grid">${dbRows}</div>
    ${UI.sectionHead('接口计数')}
    <div class="cam-grid">${counters || UI.emptyState('暂无调用', '')}</div>`;
  UI.mountView($('view'), html);
}
const DB_CN = { alerts:'预警记录', events:'事件归档', orders_pending:'待办工单', violations:'违规记录', pushes:'推送记录', interventions:'干预记录' };

/* ================= 弹窗 ================= */
let _modalReturnFocus = null;

function openModal(title, body, foot = '', small = true) {
  _modalReturnFocus = document.activeElement;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = body;
  $('modalFoot').innerHTML = foot;
  const modal = $('modal');
  modal.classList.remove('hidden', 'closing');
  modal.setAttribute('aria-hidden', 'false');
  modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
  // 焦点移入弹窗，键盘用户不会在背景页面中迷失
  requestAnimationFrame(() => {
    const target = modal.querySelector('.modal-card');
    if (target) target.focus();
  });
}
function closeModal() {
  const modal = $('modal');
  if (modal.classList.contains('hidden')) return;
  modal.setAttribute('aria-hidden', 'true');
  modal.classList.add('hidden');
  modal.classList.remove('closing');
  if (_modalReturnFocus && _modalReturnFocus.focus) _modalReturnFocus.focus();
  _modalReturnFocus = null;
}
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', (e) => {
  const modal = $('modal');
  if (modal.classList.contains('hidden')) return;
  if (e.key === 'Escape') { closeModal(); return; }
  if (e.key !== 'Tab') return;
  const nodes = modal.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])');
  if (!nodes.length) return;
  const first = nodes[0], last = nodes[nodes.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ================= 启动 ================= */
$('login').classList.add('login-enter');
startClock();
startSpotlight();
(async function bootstrap() {
  const token = getToken();
  if (!token) return;
  try {
    state.user = await api('/auth/me');
    enterApp();
  } catch (e) {
    clearToken();
  }
})();
