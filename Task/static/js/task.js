/* ═══════════════════════════════════════════════════════════════
   Task Management Platform  –  task.js
   完整前端邏輯：CRUD / EditLock / Pagination / Filter / Sort /
   FullCalendar / Chart.js / Excel Import/Export / Role Control
═══════════════════════════════════════════════════════════════ */

'use strict';

/* ──────────────────────────────────────────
   設定
────────────────────────────────────────── */
const API_URL = `http://${location.hostname}:5000`;

/* ──────────────────────────────────────────
   全域狀態
────────────────────────────────────────── */
let currentUser  = { username: '', role: '' };
let taskState    = { page: 1, sort: 'ID', dir: 'ASC', filter: {} };
let logState     = { page: 1 };
let deleteTarget = null;
let pieChart     = null;
let calendar     = null;
let allTasks     = [];   // 全量資料 (Calendar / Chart 用)

/* ══════════════════════════════════════════
   Init
══════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  /* 驗證 Token */
  const token = localStorage.getItem('token');
  if (!token) { location.href = '/'; return; }

  currentUser.username = localStorage.getItem('username') || '';
  currentUser.role     = localStorage.getItem('role')     || '';

  initUI();
  checkDB();
  startClock();
  loadTasks();
});

/* ──────────────────────────────────────────
   UI 初始化（依 Role 顯示元素）
────────────────────────────────────────── */
function initUI() {
  const { username, role } = currentUser;
  document.getElementById('navUsername').textContent = username;
  document.getElementById('navRole').textContent     = role;

  const isAdmin = role === 'Admin';
  const isFSI   = role === 'FSI';
  const canEdit = isAdmin || isFSI;

  /* Sidebar 選單 */
  if (canEdit) {
    document.getElementById('menuExport').style.display    = '';
    document.getElementById('menuExportPdf').style.display = '';
  }
  if (isAdmin) {
    document.getElementById('menuImport').style.display = '';
    document.getElementById('menuLogs').style.display   = '';
    document.getElementById('menuUsers').style.display  = '';
  }

  /* 任務清單 新增按鈕 & 操作欄 */
  if (canEdit) {
    document.getElementById('btnAdd').style.display = '';
    document.getElementById('colActions').style.display = '';
  }
}

/* ──────────────────────────────────────────
   時鐘
────────────────────────────────────────── */
function startClock() {
  const el = document.getElementById('navClock');
  function tick() { el.textContent = new Date().toTimeString().slice(0, 8); }
  tick();
  setInterval(tick, 1000);
}

/* ════════════════════════════════════════════════════════════════
   Dashboard
════════════════════════════════════════════════════════════════ */
let dashPieChart   = null;
let dashBarChart   = null;
let dashOwnerChart = null;

async function loadDashboard() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks/all`);
    const data = await res.json();
    const tasks = data.tasks || [];
    renderDashboard(tasks);
  } catch(e) {
    showToast('Dashboard 載入失敗', 'error');
  } finally {
    hideLoading();
  }
}

function renderDashboard(tasks) {
  const today   = new Date(); today.setHours(0,0,0,0);
  const in7days = new Date(today); in7days.setDate(today.getDate() + 7);

  // ── KPI 計算 ──
  let green=0, yellow=0, red=0, finish=0, weekDue=0;
  const overdueList = [];
  const ownerMap    = {};  // { owner: { total, red, yellow, green } }
  const factoryMap  = {};  // { factory: { green, yellow, red } }

  tasks.forEach(t => {
    const light = calcLight(t.dueDate, t.progress);
    if (t.progress === 'Finish') finish++;
    if (light === 'green')  green++;
    if (light === 'yellow') yellow++;
    if (light === 'red')    red++;

    if (t.dueDate && t.progress !== 'Finish') {
      const due = new Date(t.dueDate);
      if (due < today) overdueList.push(t);
      if (due >= today && due <= in7days) weekDue++;
    }

    // Owner 工作量
    const owner = t.owner || '未指定';
    if (!ownerMap[owner]) ownerMap[owner] = { total:0, red:0, yellow:0, green:0 };
    ownerMap[owner].total++;
    ownerMap[owner][light] = (ownerMap[owner][light] || 0) + 1;

    // 廠別分佈
    const fac = t.factory || '未知';
    if (!factoryMap[fac]) factoryMap[fac] = { green:0, yellow:0, red:0 };
    factoryMap[fac][light] = (factoryMap[fac][light] || 0) + 1;
  });

  // ── KPI 卡片 ──
  document.getElementById('kpiTotal').textContent  = tasks.length;
  document.getElementById('kpiRed').textContent    = red;
  document.getElementById('kpiYellow').textContent = weekDue;
  document.getElementById('kpiGreen').textContent  = green;
  document.getElementById('kpiFinish').textContent = finish;
  document.getElementById('dashSubtitle').textContent =
    `任務總覽 – 更新時間：${new Date().toLocaleTimeString('zh-TW')}`;

  // ── 逾期清單 ──
  document.getElementById('dashOverdueCount').textContent = overdueList.length;
  const obody = document.getElementById('dashOverdueBody');
  if (overdueList.length === 0) {
    obody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">✅ 無逾期任務</td></tr>';
  } else {
    obody.innerHTML = overdueList
      .sort((a,b) => (a.dueDate||'') < (b.dueDate||'') ? -1 : 1)
      .map(t => `<tr>
        <td title="${esc(t.taskItem||'')}">${esc((t.taskItem||'').slice(0,25))}${(t.taskItem||'').length>25?'…':''}</td>
        <td>${esc(t.owner||'–')}</td>
        <td style="color:var(--red)">${t.dueDate||'–'}</td>
        <td>${esc(t.factory||'–')}</td>
      </tr>`).join('');
  }

  // ── 圓餅圖 ──
  const pieCtx = document.getElementById('dashPieChart').getContext('2d');
  if (dashPieChart) { dashPieChart.destroy(); dashPieChart = null; }
  dashPieChart = new Chart(pieCtx, {
    type: 'doughnut',
    data: {
      labels  : ['綠燈','黃燈','紅燈'],
      datasets: [{
        data           : [green, yellow, red],
        backgroundColor: ['#166534','#713f12','#7f1d1d'],
        borderColor    : ['#22c55e','#eab308','#ef4444'],
        borderWidth    : 2, hoverOffset: 6,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: '60%',
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor:'#111827', borderColor:'#1e3a5f', borderWidth:1,
          titleColor:'#e2e8f0', bodyColor:'#94a3b8',
          callbacks: { label: ctx => ` ${ctx.label}：${ctx.parsed} 筆` } },
      },
    },
  });
  document.getElementById('dashPieLegend').innerHTML =
    [['#22c55e','綠燈',green],['#eab308','黃燈',yellow],['#ef4444','紅燈',red]]
    .map(([c,n,v]) =>
      `<div class="legend-item"><span class="legend-dot" style="background:${c}"></span><span>${n} ${v}</span></div>`
    ).join('');

  // ── 廠別長條圖 ──
  const barCtx  = document.getElementById('dashBarChart').getContext('2d');
  if (dashBarChart) { dashBarChart.destroy(); dashBarChart = null; }
  const facLabels = Object.keys(factoryMap);
  dashBarChart = new Chart(barCtx, {
    type: 'bar',
    data: {
      labels  : facLabels,
      datasets: [
        { label:'綠燈', data: facLabels.map(f=>factoryMap[f].green||0),
          backgroundColor:'#166534', borderColor:'#22c55e', borderWidth:1, borderRadius:3 },
        { label:'黃燈', data: facLabels.map(f=>factoryMap[f].yellow||0),
          backgroundColor:'#713f12', borderColor:'#eab308', borderWidth:1, borderRadius:3 },
        { label:'紅燈', data: facLabels.map(f=>factoryMap[f].red||0),
          backgroundColor:'#7f1d1d', borderColor:'#ef4444', borderWidth:1, borderRadius:3 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { labels:{ color:'#94a3b8', font:{ size:11 } } },
        tooltip: { backgroundColor:'#111827', borderColor:'#1e3a5f', borderWidth:1,
                   titleColor:'#e2e8f0', bodyColor:'#94a3b8' },
      },
      scales: {
        x: { stacked:true, ticks:{color:'#64748b'}, grid:{color:'#1e3a5f'} },
        y: { stacked:true, ticks:{color:'#64748b', stepSize:1}, grid:{color:'#1e3a5f'}, beginAtZero:true },
      },
    },
  });

  // ── Owner 工作量水平長條圖 ──
  const ownerCtx = document.getElementById('dashOwnerChart').getContext('2d');
  if (dashOwnerChart) { dashOwnerChart.destroy(); dashOwnerChart = null; }
  const owners = Object.keys(ownerMap)
    .sort((a,b) => ownerMap[b].total - ownerMap[a].total)
    .slice(0, 10);
  dashOwnerChart = new Chart(ownerCtx, {
    type: 'bar',
    data: {
      labels  : owners,
      datasets: [
        { label:'綠燈', data: owners.map(o=>ownerMap[o].green||0),
          backgroundColor:'#166534', borderColor:'#22c55e', borderWidth:1, borderRadius:3 },
        { label:'黃燈', data: owners.map(o=>ownerMap[o].yellow||0),
          backgroundColor:'#713f12', borderColor:'#eab308', borderWidth:1, borderRadius:3 },
        { label:'紅燈', data: owners.map(o=>ownerMap[o].red||0),
          backgroundColor:'#7f1d1d', borderColor:'#ef4444', borderWidth:1, borderRadius:3 },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { labels:{ color:'#94a3b8', font:{ size:11 } } },
        tooltip: { backgroundColor:'#111827', borderColor:'#1e3a5f', borderWidth:1,
                   titleColor:'#e2e8f0', bodyColor:'#94a3b8' },
      },
      scales: {
        x: { stacked:true, ticks:{color:'#64748b', stepSize:1}, grid:{color:'#1e3a5f'}, beginAtZero:true },
        y: { stacked:true, ticks:{color:'#94a3b8', font:{size:11}}, grid:{color:'#1e3a5f'} },
      },
    },
  });
}

/* ════════════════════════════════════════════════════════════════
   Alert Banner（到期提醒）
════════════════════════════════════════════════════════════════ */
let bannerCollapsed = false;

async function loadAlertBanner() {
  try {
    const res  = await apiFetch(`${API_URL}/tasks/all`);
    const data = await res.json();
    const tasks = data.tasks || [];

    const today   = new Date(); today.setHours(0,0,0,0);
    const in7days = new Date(today); in7days.setDate(today.getDate() + 7);

    const overdue = [];
    const soon    = [];

    tasks.forEach(t => {
      if (t.progress === 'Finish' || !t.dueDate) return;
      const due = new Date(t.dueDate);
      if (due < today)           overdue.push(t);
      else if (due <= in7days)   soon.push(t);
    });

    const banner = document.getElementById('alertBanner');
    if (overdue.length === 0 && soon.length === 0) {
      banner.classList.add('d-none');
      return;
    }

    banner.classList.remove('d-none');

    // 逾期
    const overdueSection = document.getElementById('alertOverdue');
    if (overdue.length > 0) {
      overdueSection.style.display = '';
      document.getElementById('countOverdueBanner').textContent = overdue.length;
      document.getElementById('listOverdue').innerHTML = overdue.slice(0,5).map(t =>
        `<div class="alert-item">
           <span class="alert-item-name">${esc(t.taskItem)}</span>
           <span class="alert-item-meta">${esc(t.owner)} · 到期 ${t.dueDate}</span>
         </div>`
      ).join('') + (overdue.length > 5
        ? `<div class="alert-more">…還有 ${overdue.length - 5} 筆</div>` : '');
    }

    // 本週到期
    const soonSection = document.getElementById('alertSoon');
    if (soon.length > 0) {
      soonSection.style.display = '';
      document.getElementById('countSoonBanner').textContent = soon.length;
      document.getElementById('listSoon').innerHTML = soon.slice(0,5).map(t =>
        `<div class="alert-item">
           <span class="alert-item-name">${esc(t.taskItem)}</span>
           <span class="alert-item-meta">${esc(t.owner)} · 到期 ${t.dueDate}</span>
         </div>`
      ).join('') + (soon.length > 5
        ? `<div class="alert-more">…還有 ${soon.length - 5} 筆</div>` : '');
    }
  } catch(e) {
    console.warn('Banner load failed:', e);
  }
}

function toggleBanner() {
  bannerCollapsed = !bannerCollapsed;
  const body    = document.getElementById('alertBannerBody');
  const chevron = document.getElementById('bannerChevron');
  body.style.display    = bannerCollapsed ? 'none' : '';
  chevron.className     = bannerCollapsed ? 'bi bi-chevron-down' : 'bi bi-chevron-up';
}

/* ════════════════════════════════════════════════════════════════
   快速篩選
════════════════════════════════════════════════════════════════ */
let activeQuickFilter = 'all';

function quickFilter(type) {
  activeQuickFilter = type;

  // 更新按鈕 active 狀態
  document.querySelectorAll('.quick-btn').forEach(b => b.classList.remove('active'));
  event.currentTarget.classList.add('active');

  const today   = new Date(); today.setHours(0,0,0,0);
  const in7days = new Date(today); in7days.setDate(today.getDate() + 7);

  // 重置篩選
  taskState.filter  = {};
  taskState.page    = 1;

  if (type === 'all') {
    loadTasks();
    return;
  }

  if (type === 'mine') {
    taskState.filter.owner = currentUser.username;
    loadTasks();
    return;
  }

  if (type === 'ontrack') {
    taskState.filter.progress = 'On Track';
    loadTasks();
    return;
  }

  if (type === 'finish') {
    taskState.filter.progress = 'Finish';
    loadTasks();
    return;
  }

  // overdue / week：需要全量資料在前端過濾後顯示
  apiFetch(`${API_URL}/tasks/all`).then(r => r.json()).then(data => {
    let tasks = data.tasks || [];

    if (type === 'overdue') {
      tasks = tasks.filter(t => {
        if (t.progress === 'Finish' || !t.dueDate) return false;
        return new Date(t.dueDate) < today;
      });
    }
    if (type === 'week') {
      tasks = tasks.filter(t => {
        if (t.progress === 'Finish' || !t.dueDate) return false;
        const due = new Date(t.dueDate);
        return due >= today && due <= in7days;
      });
    }

    // 直接渲染（不經後端分頁）
    renderTaskTable(tasks);
    document.getElementById('paginationBar').innerHTML =
      `<span class="page-info">共 ${tasks.length} 筆（快速篩選模式）</span>`;
  }).catch(() => showToast('篩選失敗', 'error'));
}



/* ──────────────────────────────────────────
   DB Status
────────────────────────────────────────── */
async function checkDB() {
  const dot   = document.getElementById('sideDbDot');
  const label = document.getElementById('sideDbLabel');
  try {
    const res  = await fetch(`${API_URL}/dbstatus`);
    const data = await res.json();
    if (data.status === 'success') {
      dot.className   = 'db-dot online';
      label.textContent = 'DB 連線正常';
    } else { throw new Error(); }
  } catch {
    dot.className   = 'db-dot offline';
    label.textContent = 'DB 連線失敗';
  }
}

/* ══════════════════════════════════════════
   API Helper
══════════════════════════════════════════ */
function authHeaders() {
  return {
    'Content-Type' : 'application/json',
    'Authorization': `Bearer ${localStorage.getItem('token')}`,
  };
}

async function apiFetch(url, opts = {}) {
  opts.headers = { ...authHeaders(), ...(opts.headers || {}) };
  const res = await fetch(url, opts);
  if (res.status === 401) { doLogout(); throw new Error('Unauthorized'); }
  return res;
}

/* ══════════════════════════════════════════
   Loading / Toast
══════════════════════════════════════════ */
function showLoading()  { document.getElementById('loadingOverlay').classList.remove('d-none'); }
function hideLoading()  { document.getElementById('loadingOverlay').classList.add('d-none'); }

function showToast(msg, type = 'success') {
  const icons = { success: 'bi-check-circle-fill', error: 'bi-x-circle-fill',
                  warn: 'bi-exclamation-triangle-fill', info: 'bi-info-circle-fill' };
  const el = document.createElement('div');
  el.className = `toast-item toast-${type}`;
  el.innerHTML = `<i class="bi ${icons[type] || icons.info}"></i><span>${msg}</span>`;
  document.getElementById('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

/* ══════════════════════════════════════════
   View Switch
══════════════════════════════════════════ */
function switchView(view, el) {
  /* 隱藏全部 panel */
  document.querySelectorAll('.view-panel').forEach(p => p.classList.add('d-none'));
  /* 取消 sidebar active */
  document.querySelectorAll('.sidebar-item').forEach(i => i.classList.remove('active'));

  document.getElementById(`view-${view}`).classList.remove('d-none');
  if (el) el.classList.add('active');

  /* 依 view 載入資料 */
  if (view === 'dashboard') { loadDashboard(); }
  if (view === 'tasks')    { loadTasks(); }
  if (view === 'calendar') { loadCalendar(); }
  if (view === 'chart')    { loadChart(); }
  if (view === 'logs')     { loadLogs(); }
  if (view === 'users')    { loadUsers(); }

  return false;
}

/* ══════════════════════════════════════════
   Logout
══════════════════════════════════════════ */
function doLogout() {
  localStorage.clear();
  location.href = '/login.html';
}

/* ════════════════════════════════════════════════════════════════
   TASKS  –  Load / Render
════════════════════════════════════════════════════════════════ */
async function loadTasks() {
  showLoading();
  try {
    const { page, sort, dir, filter } = taskState;
    const params = new URLSearchParams({
      page,
      sort,
      dir,
      keyword : filter.keyword  || '',
      factory : filter.factory  || '',
      team    : filter.team     || '',
      owner   : filter.owner    || '',
      progress: filter.progress || '',
    });

    const res  = await apiFetch(`${API_URL}/tasks?${params}`);
    const data = await res.json();

    if (!res.ok) { showToast(data.msg || '載入失敗', 'error'); return; }

    renderTaskTable(data.tasks);
    renderPagination(data.page, data.total_pages, data.total, 'paginationBar', goTaskPage);
    loadAlertBanner();
  } catch (e) {
    showToast('連線失敗：' + e.message, 'error');
  } finally {
    hideLoading();
  }
}

/* ──────────────────────────────────────────
   燈號計算（前端動態）
────────────────────────────────────────── */
function calcLight(dueDate, progress) {
  if (progress === 'Finish') return 'green';
  if (!dueDate) return 'gray';

  const today = new Date(); today.setHours(0,0,0,0);
  const due   = new Date(dueDate);
  const warn  = new Date(due); warn.setDate(warn.getDate() - 30);

  if (today > due)               return 'red';
  if (today >= warn)             return 'yellow';
  return 'green';
}

function lightHTML(color) {
  const labels = { green: '正常', yellow: '注意', red: '逾期', gray: '–' };
  return `<span class="status-light">
    <span class="light-dot light-${color}"></span>
    <span>${labels[color] || ''}</span>
  </span>`;
}

function progressBadge(p) {
  const map = {
    'On Track'     : 'badge-ontrack',
    'Under Control': 'badge-underctrl',
    'Finish'       : 'badge-finish',
    'Overdue'      : 'badge-overdue',
  };
  return `<span class="progress-badge ${map[p] || ''}">${p || '–'}</span>`;
}

/* ──────────────────────────────────────────
   渲染 Table
────────────────────────────────────────── */
function renderTaskTable(tasks) {
  const canEdit = ['Admin','FSI'].includes(currentUser.role);
  const tbody   = document.getElementById('taskBody');

  // 切換頁面時清空已選
  selectedIds.clear();
  updateBulkDeleteBtn();
  const allChk = document.getElementById('checkAll');
  if (allChk) allChk.checked = false;

  if (!tasks.length) {
    tbody.innerHTML = `<tr><td colspan="10" class="text-center text-muted py-4">無資料</td></tr>`;
    return;
  }

  tbody.innerHTML = tasks.map(t => {
    const light   = calcLight(t.dueDate, t.progress);
    const lockTag = t.editLock
      ? `<span class="lock-badge"><i class="bi bi-lock-fill"></i>${t.lockUser}</span>`
      : '';

    const checkCol = canEdit
      ? `<td style="text-align:center">
           <input type="checkbox" class="row-check-item row-check"
                  data-id="${t.id}"
                  ${selectedIds.has(t.id) ? 'checked' : ''}
                  onclick="toggleRowCheck(this, ${t.id})" />
         </td>`
      : '<td></td>';

    const actionCol = canEdit ? `<td>
      <button class="tbl-btn tbl-btn-edit" onclick="openEditModal(${t.id})">
        <i class="bi bi-pencil"></i> 編輯
      </button>
      <button class="tbl-btn tbl-btn-delete" onclick="openDeleteModal(${t.id})">
        <i class="bi bi-trash3"></i> 刪除
      </button>
      ${lockTag}
    </td>` : '';

    const remarkShort = t.remark
      ? `<span title="${esc(t.remark)}" style="cursor:help">${esc(t.remark.slice(0,20))}${t.remark.length>20?'…':''}</span>`
      : '<span class="text-muted">–</span>';

    const historyBtn = canEdit
      ? `<button class="tbl-btn" style="border-color:#6366f1;background:rgba(99,102,241,.15);color:#a5b4fc"
                onclick="openHistoryModal(${t.id}, '${esc(t.taskItem||'')}')">
           <i class="bi bi-clock-history"></i>
         </button>`
      : '';

    return `<tr>
      ${checkCol}
      <td>${esc(t.factory  || '–')}</td>
      <td>${esc(t.team     || '–')}</td>
      <td title="${esc(t.taskItem || '')}">${esc(t.taskItem || '–')}</td>
      <td>${esc(t.owner    || '–')}</td>
      <td>${t.startDate || '–'}</td>
      <td>${t.dueDate   || '–'}</td>
      <td>${progressBadge(t.progress)}</td>
      <td>${lightHTML(light)}</td>
      <td>${remarkShort}</td>
      <td>${actionCol ? actionCol.replace('</td>','') + historyBtn + '</td>' : ''}</td>
    </tr>`;
  }).join('');

  /* 同步更新操作欄 header 顯示 */
  document.getElementById('colActions').style.display  = canEdit ? '' : 'none';
  document.getElementById('colCheckbox').style.display = canEdit ? '' : 'none';
}

/* ──────────────────────────────────────────
   Filter
────────────────────────────────────────── */
function applyFilter() {
  taskState.filter = {
    keyword : document.getElementById('filterKeyword').value.trim(),
    factory : document.getElementById('filterFactory').value.trim(),
    team    : document.getElementById('filterTeam').value.trim(),
    owner   : document.getElementById('filterOwner').value.trim(),
    progress: document.getElementById('filterProgress').value,
  };
  taskState.page = 1;
  loadTasks();
}

function resetFilter() {
  ['filterKeyword','filterFactory','filterTeam','filterOwner'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('filterProgress').value = '';
  taskState.filter = {};
  taskState.page   = 1;
  loadTasks();
}

/* ──────────────────────────────────────────
   Sort
────────────────────────────────────────── */
function sortBy(col) {
  if (taskState.sort === col) {
    taskState.dir = taskState.dir === 'ASC' ? 'DESC' : 'ASC';
  } else {
    taskState.sort = col;
    taskState.dir  = 'ASC';
  }
  taskState.page = 1;
  updateSortIcons();
  loadTasks();
}

function updateSortIcons() {
  document.querySelectorAll('.sort-icon').forEach(el => {
    el.classList.remove('active','asc','desc');
    el.className = 'bi bi-chevron-expand sort-icon';
  });
  const el = document.getElementById(`sort-${taskState.sort}`);
  if (el) {
    el.classList.add('active', taskState.dir === 'ASC' ? 'asc' : 'desc');
  }
}

/* ──────────────────────────────────────────
   Pagination
────────────────────────────────────────── */
function renderPagination(page, totalPages, total, barId, goFn) {
  const bar = document.getElementById(barId);
  if (!bar) return;
  if (totalPages <= 1) { bar.innerHTML = `<span class="page-info">共 ${total} 筆</span>`; return; }

  let html = '';

  /* 上一頁 */
  html += `<button class="page-btn" onclick="${goFn.name}(${page-1})" ${page===1?'disabled':''}>
    <i class="bi bi-chevron-left"></i>
  </button>`;

  /* 頁碼（最多顯示 7 個） */
  const pages = buildPageRange(page, totalPages);
  pages.forEach(p => {
    if (p === '...') {
      html += `<span class="page-info">…</span>`;
    } else {
      html += `<button class="page-btn ${p===page?'active':''}" onclick="${goFn.name}(${p})">${p}</button>`;
    }
  });

  /* 下一頁 */
  html += `<button class="page-btn" onclick="${goFn.name}(${page+1})" ${page===totalPages?'disabled':''}>
    <i class="bi bi-chevron-right"></i>
  </button>`;

  html += `<span class="page-info">共 ${total} 筆 / ${totalPages} 頁</span>`;
  bar.innerHTML = html;
}

function buildPageRange(cur, total) {
  if (total <= 7) return Array.from({length:total},(_,i)=>i+1);
  const pages = [];
  if (cur <= 4) {
    for (let i=1;i<=5;i++) pages.push(i);
    pages.push('...'); pages.push(total);
  } else if (cur >= total-3) {
    pages.push(1); pages.push('...');
    for (let i=total-4;i<=total;i++) pages.push(i);
  } else {
    pages.push(1); pages.push('...');
    for (let i=cur-1;i<=cur+1;i++) pages.push(i);
    pages.push('...'); pages.push(total);
  }
  return pages;
}

function goTaskPage(p) {
  taskState.page = p;
  loadTasks();
}

function goLogPage(p) {
  logState.page = p;
  loadLogs();
}

/* ════════════════════════════════════════════════════════════════
   CRUD  –  Add / Edit Modal
════════════════════════════════════════════════════════════════ */
function openAddModal() {
  document.getElementById('taskModalTitle').textContent = '新增任務';
  document.getElementById('editTaskId').value = '';
  clearTaskForm();
  hideModalError();
  document.getElementById('taskModalOverlay').classList.remove('d-none');
}

async function openEditModal(id) {
  /* 先 Lock */
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/lock_task/${id}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.msg || 'Lock 失敗', 'warn');
      return;
    }
  } catch (e) {
    showToast('連線失敗', 'error');
    return;
  } finally {
    hideLoading();
  }

  /* 取任務資料（從目前已渲染的 table row 取，或重新 fetch） */
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks?page=1&sort=ID&dir=ASC`);
    const data = await res.json();
    // 找出該 id
    const params = new URLSearchParams({ page:1, sort:'ID', dir:'ASC' });
    // 直接重新 fetch 單筆（利用 keyword 不精確，改用全量接口）
    const allRes  = await apiFetch(`${API_URL}/tasks/all`);
    const allData = await allRes.json();
    const task = allData.tasks.find(t => t.id === id);
    if (!task) { showToast('找不到任務', 'error'); return; }

    document.getElementById('taskModalTitle').textContent = '編輯任務';
    document.getElementById('editTaskId').value     = id;
    document.getElementById('mFactory').value       = task.factory  || '';
    document.getElementById('mTeam').value          = task.team     || '';
    document.getElementById('mTaskItem').value      = task.taskItem || '';
    document.getElementById('mOwner').value         = task.owner    || '';
    document.getElementById('mProgress').value      = task.progress || '';
    document.getElementById('mStartDate').value     = task.startDate || '';
    document.getElementById('mDueDate').value       = task.dueDate   || '';
    document.getElementById('mRemark').value        = task.remark    || '';
    hideModalError();
    document.getElementById('taskModalOverlay').classList.remove('d-none');
  } catch (e) {
    showToast('載入任務失敗', 'error');
    /* 若載入失敗，解鎖 */
    apiFetch(`${API_URL}/unlock_task/${id}`, { method: 'POST' }).catch(()=>{});
  } finally {
    hideLoading();
  }
}

function closeTaskModal() {
  const id = document.getElementById('editTaskId').value;
  /* 若是編輯模式，關閉時解鎖 */
  if (id) {
    apiFetch(`${API_URL}/unlock_task/${id}`, { method: 'POST' }).catch(()=>{});
  }
  document.getElementById('taskModalOverlay').classList.add('d-none');
  clearTaskForm();
}

function clearTaskForm() {
  ['mFactory','mTeam','mTaskItem','mOwner','mStartDate','mDueDate','mRemark'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('mProgress').value = '';
  document.getElementById('editTaskId').value = '';
}

function showModalError(msg) {
  const box = document.getElementById('taskModalError');
  document.getElementById('taskModalErrorMsg').textContent = msg;
  box.classList.remove('d-none');
}

function hideModalError() {
  document.getElementById('taskModalError').classList.add('d-none');
}

async function saveTask() {
  hideModalError();

  const id       = document.getElementById('editTaskId').value;
  const factory  = document.getElementById('mFactory').value.trim();
  const team     = document.getElementById('mTeam').value.trim();
  const taskItem = document.getElementById('mTaskItem').value.trim();
  const owner    = document.getElementById('mOwner').value.trim();
  const progress = document.getElementById('mProgress').value;
  const startDate= document.getElementById('mStartDate').value;
  const dueDate  = document.getElementById('mDueDate').value;

  if (!factory||!team||!taskItem||!owner||!progress||!startDate||!dueDate) {
    showModalError('請填寫所有必填欄位'); return;
  }
  if (startDate > dueDate) {
    showModalError('開始日期不可晚於完成日期'); return;
  }

  const remark  = document.getElementById('mRemark').value.trim();
  const body = { factory, team, taskItem, owner, progress, startDate, dueDate, remark };
  const isEdit = !!id;
  const url    = isEdit ? `${API_URL}/tasks/${id}` : `${API_URL}/tasks`;
  const method = isEdit ? 'PUT' : 'POST';

  showLoading();
  try {
    const res  = await apiFetch(url, { method, body: JSON.stringify(body) });
    const data = await res.json();
    if (res.ok) {
      showToast(data.msg || (isEdit ? '更新成功' : '新增成功'), 'success');
      document.getElementById('taskModalOverlay').classList.add('d-none');
      clearTaskForm();
      loadTasks();
    } else {
      showModalError(data.msg || '儲存失敗');
    }
  } catch (e) {
    showModalError('連線失敗：' + e.message);
  } finally {
    hideLoading();
  }
}

/* ════════════════════════════════════════════════════════════════
   Delete
════════════════════════════════════════════════════════════════ */
function openDeleteModal(id) {
  deleteTarget = id;
  document.getElementById('deleteModalOverlay').classList.remove('d-none');
}

function closeDeleteModal() {
  deleteTarget = null;
  document.getElementById('deleteModalOverlay').classList.add('d-none');
}

async function confirmDelete() {
  if (!deleteTarget) return;
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks/${deleteTarget}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok) {
      showToast(data.msg || '刪除成功', 'success');
      closeDeleteModal();
      loadTasks();
    } else {
      showToast(data.msg || '刪除失敗', 'error');
      closeDeleteModal();
    }
  } catch (e) {
    showToast('連線失敗', 'error');
  } finally {
    hideLoading();
  }
}
/* ════════════════════════════════════════════════════════════════
   Bulk Delete（大量刪除）
════════════════════════════════════════════════════════════════ */
let selectedIds = new Set();

function toggleCheckAll(chk) {
  const boxes = document.querySelectorAll('.row-check-item');
  boxes.forEach(b => {
    b.checked = chk.checked;
    const id = parseInt(b.dataset.id);
    if (chk.checked) selectedIds.add(id);
    else selectedIds.delete(id);
  });
  updateBulkDeleteBtn();
}

function toggleRowCheck(chk, id) {
  if (chk.checked) selectedIds.add(id);
  else selectedIds.delete(id);
  // 全選框狀態同步
  const all   = document.querySelectorAll('.row-check-item');
  const checked = document.querySelectorAll('.row-check-item:checked');
  const allChk = document.getElementById('checkAll');
  if (allChk) allChk.checked = all.length === checked.length && all.length > 0;
  updateBulkDeleteBtn();
}

function updateBulkDeleteBtn() {
  const btn   = document.getElementById('btnBulkDelete');
  const count = document.getElementById('selectedCount');
  const wrap  = document.getElementById('bulkProgressWrap');
  if (!btn) return;
  if (selectedIds.size > 0) {
    btn.classList.remove('d-none');
    if (wrap) wrap.classList.remove('d-none');
    count.textContent = selectedIds.size;
  } else {
    btn.classList.add('d-none');
    if (wrap) wrap.classList.add('d-none');
    count.textContent = 0;
  }
}

/* ════════════════════════════════════════════════════════════════
   批次修改 Progress
════════════════════════════════════════════════════════════════ */
function openBulkProgressModal() {
  if (selectedIds.size === 0) { showToast('請先勾選任務', 'warn'); return; }
  const val = document.getElementById('bulkProgressSelect').value;
  if (!val) { showToast('請選擇要套用的 Progress', 'warn'); return; }
  document.getElementById('bulkProgressCount').textContent  = selectedIds.size;
  document.getElementById('bulkProgressTarget').textContent = val;
  document.getElementById('bulkProgressModalOverlay').classList.remove('d-none');
}

function closeBulkProgressModal() {
  document.getElementById('bulkProgressModalOverlay').classList.add('d-none');
}

async function confirmBulkProgress() {
  const progress = document.getElementById('bulkProgressSelect').value;
  if (!progress) return;
  const ids = Array.from(selectedIds);

  showLoading();
  let successCount = 0;
  let failCount    = 0;

  for (const id of ids) {
    try {
      /* 先取該筆現有資料，只改 Progress */
      const getRes  = await apiFetch(`${API_URL}/tasks/all`);
      const getData = await getRes.json();
      const task    = getData.tasks.find(t => t.id === id);
      if (!task) { failCount++; continue; }

      const body = {
        factory  : task.factory,
        team     : task.team,
        taskItem : task.taskItem,
        owner    : task.owner,
        startDate: task.startDate,
        dueDate  : task.dueDate,
        progress : progress,
        remark   : task.remark || '',
      };

      const res = await apiFetch(`${API_URL}/tasks/${id}`, {
        method: 'PUT',
        body  : JSON.stringify(body),
      });
      if (res.ok) successCount++;
      else failCount++;
    } catch {
      failCount++;
    }
  }

  hideLoading();
  closeBulkProgressModal();
  selectedIds.clear();
  updateBulkDeleteBtn();
  document.getElementById('bulkProgressSelect').value = '';

  if (successCount > 0) showToast(`已將 ${successCount} 筆改為 ${progress}`, 'success');
  if (failCount    > 0) showToast(`${failCount} 筆修改失敗`, 'error');

  loadTasks();
}

function openBulkDeleteModal() {
  if (selectedIds.size === 0) return;
  document.getElementById('bulkDeleteCount').textContent = selectedIds.size;
  document.getElementById('bulkDeleteModalOverlay').classList.remove('d-none');
}

function closeBulkDeleteModal() {
  document.getElementById('bulkDeleteModalOverlay').classList.add('d-none');
}

async function confirmBulkDelete() {
  if (selectedIds.size === 0) return;
  const ids = Array.from(selectedIds);
  showLoading();
  let successCount = 0;
  let failCount    = 0;

  for (const id of ids) {
    try {
      const res = await apiFetch(`${API_URL}/tasks/${id}`, { method: 'DELETE' });
      if (res.ok) successCount++;
      else failCount++;
    } catch {
      failCount++;
    }
  }

  hideLoading();
  closeBulkDeleteModal();
  selectedIds.clear();
  updateBulkDeleteBtn();

  if (successCount > 0) showToast(`成功刪除 ${successCount} 筆`, 'success');
  if (failCount    > 0) showToast(`${failCount} 筆刪除失敗`, 'error');

  loadTasks();
}



/* ════════════════════════════════════════════════════════════════
   Excel Export
════════════════════════════════════════════════════════════════ */
async function doExport() {
  showLoading();
  try {
    const res = await fetch(`${API_URL}/export`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!res.ok) {
      const d = await res.json().catch(()=>({}));
      showToast(d.msg || '匯出失敗', 'error');
      return;
    }
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `tasks_${dateStr()}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Excel 匯出成功', 'success');
  } catch (e) {
    showToast('匯出失敗：' + e.message, 'error');
  } finally {
    hideLoading();
  }
}

/* ════════════════════════════════════════════════════════════════
   PDF Export（前端產生，使用 window.print）
════════════════════════════════════════════════════════════════ */
async function doExportPdf() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks/all`);
    const data = await res.json();
    const tasks = data.tasks || [];

    const today = new Date();
    const dateLabel = today.toLocaleDateString('zh-TW', {
      year: 'numeric', month: '2-digit', day: '2-digit'
    });

    // 統計燈號
    let green=0, yellow=0, red=0;
    tasks.forEach(t => {
      const l = calcLight(t.dueDate, t.progress);
      if (l==='green')  green++;
      if (l==='yellow') yellow++;
      if (l==='red')    red++;
    });

    const lightDot = c => ({
      green : '🟢', yellow: '🟡', red: '🔴', gray: '⚪'
    }[c] || '⚪');

    const rows = tasks.map(t => {
      const light = calcLight(t.dueDate, t.progress);
      return `<tr>
        <td>${esc(t.factory||'–')}</td>
        <td>${esc(t.team||'–')}</td>
        <td>${esc(t.taskItem||'–')}</td>
        <td>${esc(t.owner||'–')}</td>
        <td>${t.startDate||'–'}</td>
        <td>${t.dueDate||'–'}</td>
        <td>${esc(t.progress||'–')}</td>
        <td style="text-align:center">${lightDot(light)}</td>
        <td>${esc(t.remark||'')}</td>
      </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<title>任務管理報表 ${dateLabel}</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: 'Microsoft JhengHei', sans-serif; font-size: 11px; color: #1a1a1a; }
  .report-header { padding: 18px 24px 10px; border-bottom: 2px solid #1e3a5f; margin-bottom: 12px; }
  .report-title  { font-size: 18px; font-weight: 800; color: #0f172a; }
  .report-meta   { font-size: 10px; color: #64748b; margin-top: 4px; }
  .summary-row   { display: flex; gap: 24px; padding: 8px 24px 12px; }
  .summary-item  { font-size: 11px; }
  .summary-item b { font-size: 16px; font-weight: 800; }
  .c-green  { color: #166534; }
  .c-yellow { color: #854d0e; }
  .c-red    { color: #991b1b; }
  .c-total  { color: #1e3a5f; }
  table { width: 100%; border-collapse: collapse; margin: 0 24px; width: calc(100% - 48px); }
  th { background: #0f172a; color: #e2e8f0; font-size: 10px; padding: 6px 8px;
       text-align: left; letter-spacing: .04em; }
  td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  tr:nth-child(even) td { background: #f8fafc; }
  .footer { padding: 12px 24px; font-size: 9px; color: #94a3b8;
            border-top: 1px solid #e2e8f0; margin-top: 12px; }
  @media print {
    @page { margin: 10mm; size: A4 landscape; }
    body  { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
</head>
<body>
<div class="report-header">
  <div class="report-title">任務管理報表</div>
  <div class="report-meta">產製日期：${dateLabel} ｜ 產製者：${esc(currentUser.username)} ｜ 共 ${tasks.length} 筆任務</div>
</div>
<div class="summary-row">
  <div class="summary-item c-green"><b>${green}</b><br>綠燈（正常）</div>
  <div class="summary-item c-yellow"><b>${yellow}</b><br>黃燈（注意）</div>
  <div class="summary-item c-red"><b>${red}</b><br>紅燈（逾期）</div>
  <div class="summary-item c-total"><b>${tasks.length}</b><br>任務總計</div>
</div>
<table>
  <thead>
    <tr>
      <th>廠別</th><th>組別</th><th>任務項目</th><th>Owner</th>
      <th>開始日期</th><th>完成日期</th><th>Progress</th><th>燈號</th><th>備註</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
</table>
<div class="footer">Task Management Platform ｜ 本報表由系統自動產製，列印時間：${new Date().toLocaleString('zh-TW')}</div>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1200,height=800');
    win.document.write(html);
    win.document.close();
    win.onload = () => {
      setTimeout(() => {
        win.print();
        showToast('PDF 報表已開啟，請使用列印功能儲存為 PDF', 'info');
      }, 300);
    };
  } catch(e) {
    showToast('PDF 產生失敗：' + e.message, 'error');
  } finally {
    hideLoading();
  }
}

/* ════════════════════════════════════════════════════════════════
   Excel Import
════════════════════════════════════════════════════════════════ */
function openImportModal() {
  resetImportModal();
  document.getElementById('importModalOverlay').classList.remove('d-none');
}

function closeImportModal() {
  document.getElementById('importModalOverlay').classList.add('d-none');
  resetImportModal();
}

function resetImportModal() {
  document.getElementById('importStep1').classList.remove('d-none');
  document.getElementById('importStep2').classList.add('d-none');
  document.getElementById('btnCommitImport').classList.add('d-none');
  document.getElementById('importFile').value = '';
  document.getElementById('importErrors').style.display = 'none';
}

function handleDrop(e) {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (!file) return;
  document.getElementById('importFile').files = e.dataTransfer.files;
  previewExcel(file);
}

async function previewExcel(fileArg) {
  const input = document.getElementById('importFile');
  const file  = fileArg instanceof File ? fileArg : input.files[0];
  if (!file) return;

  const ext = file.name.split('.').pop().toLowerCase();
  if (!['xlsx','xls'].includes(ext)) {
    showToast('請上傳 .xlsx 或 .xls 檔案', 'warn'); return;
  }

  showLoading();
  try {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', 'preview');

    const res  = await fetch(`${API_URL}/import`, {
      method : 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      body   : fd,
    });
    const data = await res.json();

    if (!res.ok) { showToast(data.msg || '預覽失敗', 'error'); return; }

    /* 顯示 Step 2 */
    document.getElementById('importStep1').classList.add('d-none');
    document.getElementById('importStep2').classList.remove('d-none');

    document.getElementById('importSummary').textContent =
      `共 ${data.total} 筆資料可匯入`;

    const errBox = document.getElementById('importErrors');
    if (data.errors && data.errors.length) {
      errBox.style.display = '';
      errBox.innerHTML = `<b>格式警告 (${data.errors.length})：</b><br>` +
        data.errors.map(e => `• ${esc(e)}`).join('<br>');
    } else {
      errBox.style.display = 'none';
    }

    /* 預覽表格 */
    const tbody = document.getElementById('previewBody');
    tbody.innerHTML = data.records.slice(0, 50).map(r => `<tr>
      <td>${esc(r.factory)}</td>
      <td>${esc(r.team)}</td>
      <td>${esc(r.taskItem)}</td>
      <td>${esc(r.owner)}</td>
      <td>${esc(r.startDate)}</td>
      <td>${esc(r.dueDate)}</td>
      <td>${progressBadge(r.progress)}</td>
    </tr>`).join('');

    if (data.total > 0) {
      document.getElementById('btnCommitImport').classList.remove('d-none');
    }
  } catch (e) {
    showToast('預覽失敗：' + e.message, 'error');
  } finally {
    hideLoading();
  }
}

async function commitImport() {
  const input = document.getElementById('importFile');
  const file  = input.files[0];
  if (!file) { showToast('請重新選擇檔案', 'warn'); return; }

  showLoading();
  try {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', 'commit');

    const res  = await fetch(`${API_URL}/import`, {
      method : 'POST',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      body   : fd,
    });
    const data = await res.json();

    if (res.ok) {
      showToast(data.msg || '匯入成功', 'success');
      closeImportModal();
      loadTasks();
    } else {
      showToast(data.msg || '匯入失敗', 'error');
    }
  } catch (e) {
    showToast('匯入失敗：' + e.message, 'error');
  } finally {
    hideLoading();
  }
}

/* ════════════════════════════════════════════════════════════════
   FullCalendar
════════════════════════════════════════════════════════════════ */
async function loadCalendar() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks/all`);
    const data = await res.json();
    allTasks   = data.tasks || [];
    renderCalendar(allTasks);
  } catch (e) {
    showToast('行事曆載入失敗', 'error');
  } finally {
    hideLoading();
  }
}

function renderCalendar(tasks) {
  const el = document.getElementById('fullCalendar');

  if (calendar) { calendar.destroy(); calendar = null; }

  const events = tasks.map(t => {
    const light   = calcLight(t.dueDate, t.progress);
    const colorMap = {
      green : 'fc-event-green',
      yellow: 'fc-event-yellow',
      red   : 'fc-event-red',
      gray  : 'fc-event-finish',
    };
    return {
      id         : t.id,
      title      : `${t.taskItem} [${t.progress}]`,
      start      : t.startDate,
      end        : t.dueDate,
      classNames : [colorMap[light] || ''],
      extendedProps: { task: t, light },
    };
  });

  calendar = new FullCalendar.Calendar(el, {
    initialView : 'dayGridMonth',
    locale      : 'zh-tw',
    headerToolbar: {
      left  : 'prev,next today',
      center: 'title',
      right : 'dayGridMonth,dayGridYear,listMonth',
    },
    events,
    eventClick(info) {
      showCalEventModal(info.event.extendedProps.task, info.event.extendedProps.light);
    },
    height: 620,
  });

  calendar.render();
}

function showCalEventModal(task, light) {
  const lightLabel = { green:'🟢 正常', yellow:'🟡 注意', red:'🔴 逾期', gray:'⚪ –' };
  document.getElementById('calEventBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:.65rem;font-size:.85rem">
      <div><span style="color:var(--text-muted)">任務項目</span><br><b>${esc(task.taskItem||'–')}</b></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem">
        <div><span style="color:var(--text-muted)">廠別</span><br>${esc(task.factory||'–')}</div>
        <div><span style="color:var(--text-muted)">組別</span><br>${esc(task.team||'–')}</div>
        <div><span style="color:var(--text-muted)">Owner</span><br>${esc(task.owner||'–')}</div>
        <div><span style="color:var(--text-muted)">Progress</span><br>${progressBadge(task.progress)}</div>
        <div><span style="color:var(--text-muted)">開始日期</span><br>${task.startDate||'–'}</div>
        <div><span style="color:var(--text-muted)">完成日期</span><br>${task.dueDate||'–'}</div>
      </div>
      <div><span style="color:var(--text-muted)">燈號</span><br>${lightLabel[light]||'–'}</div>
    </div>`;
  document.getElementById('calEventModalOverlay').classList.remove('d-none');
}

function closeCalModal() {
  document.getElementById('calEventModalOverlay').classList.add('d-none');
}
/* ════════════════════════════════════════════════════════════════
   歷史紀錄 Modal
════════════════════════════════════════════════════════════════ */
async function openHistoryModal(taskId, taskName) {
  document.getElementById('historyTaskName').textContent = taskName || `Task #${taskId}`;
  document.getElementById('historyBody').innerHTML =
    '<tr><td colspan="4" class="text-center text-muted py-3">載入中…</td></tr>';
  document.getElementById('historyModalOverlay').classList.remove('d-none');

  try {
    const res  = await apiFetch(`${API_URL}/task_history/${taskId}`);
    const data = await res.json();
    const logs = data.logs || [];
    const badgeMap = { ADD:'log-add', UPDATE:'log-update', DELETE:'log-delete' };

    if (!logs.length) {
      document.getElementById('historyBody').innerHTML =
        '<tr><td colspan="4" class="text-center text-muted py-3">無歷史紀錄</td></tr>';
      return;
    }

    document.getElementById('historyBody').innerHTML = logs.map(l => `<tr>
      <td>${esc(l.actionTime)}</td>
      <td>${esc(l.username)}</td>
      <td><span class="log-badge ${badgeMap[l.actionType]||''}">${esc(l.actionType)}</span></td>
      <td>${esc(l.detail || '–')}</td>
    </tr>`).join('');
  } catch(e) {
    document.getElementById('historyBody').innerHTML =
      '<tr><td colspan="4" class="text-center text-muted py-3">載入失敗</td></tr>';
  }
}

function closeHistoryModal() {
  document.getElementById('historyModalOverlay').classList.add('d-none');
}



/* ════════════════════════════════════════════════════════════════
   Chart.js
════════════════════════════════════════════════════════════════ */
async function loadChart() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/tasks/all`);
    const data = await res.json();
    allTasks   = data.tasks || [];
    renderChart(allTasks);
  } catch (e) {
    showToast('圖表載入失敗', 'error');
  } finally {
    hideLoading();
  }
}

function renderChart(tasks) {
  let green=0, yellow=0, red=0;
  tasks.forEach(t => {
    const l = calcLight(t.dueDate, t.progress);
    if (l==='green')  green++;
    if (l==='yellow') yellow++;
    if (l==='red')    red++;
  });

  /* 統計卡 */
  document.getElementById('countGreen').textContent  = green;
  document.getElementById('countYellow').textContent = yellow;
  document.getElementById('countRed').textContent    = red;
  document.getElementById('countTotal').textContent  = tasks.length;

  /* ── 圓餅圖 ── */
  const pieCtx = document.getElementById('statusPieChart').getContext('2d');
  if (pieChart) { pieChart.destroy(); pieChart = null; }

  pieChart = new Chart(pieCtx, {
    type: 'doughnut',
    data: {
      labels  : ['綠燈', '黃燈', '紅燈'],
      datasets: [{
        data           : [green, yellow, red],
        backgroundColor: ['#166534','#713f12','#7f1d1d'],
        borderColor    : ['#22c55e','#eab308','#ef4444'],
        borderWidth    : 2,
        hoverOffset    : 8,
      }],
    },
    options: {
      responsive       : true,
      maintainAspectRatio: false,
      cutout           : '65%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#111827',
          borderColor    : '#1e3a5f',
          borderWidth    : 1,
          titleColor     : '#e2e8f0',
          bodyColor      : '#94a3b8',
          callbacks: {
            label: ctx => ` ${ctx.label}：${ctx.parsed} 筆`,
          },
        },
      },
    },
  });

  /* Legend */
  const colors  = ['#22c55e','#eab308','#ef4444'];
  const counts  = [green, yellow, red];
  const names   = ['綠燈','黃燈','紅燈'];
  document.getElementById('chartLegend').innerHTML = names.map((n,i) =>
    `<div class="legend-item">
       <span class="legend-dot" style="background:${colors[i]}"></span>
       <span>${n} ${counts[i]}</span>
     </div>`
  ).join('');

}

/* ════════════════════════════════════════════════════════════════
   Logs
════════════════════════════════════════════════════════════════ */
async function loadLogs() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/logs?page=${logState.page}`);
    const data = await res.json();
    if (!res.ok) { showToast(data.msg || '載入失敗', 'error'); return; }
    renderLogs(data.logs);
    renderPagination(data.page, data.total_pages, data.total, 'logPaginationBar', goLogPage);
  } catch (e) {
    showToast('Log 載入失敗', 'error');
  } finally {
    hideLoading();
  }
}

function renderLogs(logs) {
  const tbody = document.getElementById('logBody');
  if (!logs.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">無資料</td></tr>`;
    return;
  }
  const badgeMap = { ADD:'log-add', UPDATE:'log-update', DELETE:'log-delete', IMPORT:'log-import' };
  tbody.innerHTML = logs.map(l => `<tr>
    <td>${esc(l.actionTime)}</td>
    <td>${esc(l.username)}</td>
    <td><span class="log-badge ${badgeMap[l.actionType]||''}">${esc(l.actionType)}</span></td>
    <td>${l.taskId ?? '–'}</td>
    <td>${esc(l.detail || '–')}</td>
    <td>${esc(l.ip)}</td>
  </tr>`).join('');
}

/* ════════════════════════════════════════════════════════════════
   Users
════════════════════════════════════════════════════════════════ */
async function loadUsers() {
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/users`);
    const data = await res.json();
    if (!res.ok) { showToast(data.msg||'載入失敗','error'); return; }
    renderUsers(data.users);
  } catch (e) {
    showToast('載入使用者失敗','error');
  } finally {
    hideLoading();
  }
}

function renderUsers(users) {
  const tbody = document.getElementById('userBody');
  const roleClass = { Admin:'user-role-admin', FSI:'user-role-fsi', User:'user-role-user' };
  tbody.innerHTML = users.map(u => `<tr>
    <td>${esc(u.username)}</td>
    <td><span class="${roleClass[u.role]||''}">${esc(u.role)}</span></td>
    <td>
      ${u.username !== currentUser.username
        ? `<button class="tbl-btn tbl-btn-delete" onclick="deleteUser('${esc(u.username)}')">
             <i class="bi bi-trash3"></i> 刪除
           </button>`
        : '<span class="text-muted" style="font-size:.78rem">（自己）</span>'
      }
    </td>
  </tr>`).join('');
}

function openUserModal() {
  document.getElementById('newUsername').value = '';
  document.getElementById('newPassword').value = '';
  document.getElementById('newRole').value     = 'User';
  document.getElementById('userModalOverlay').classList.remove('d-none');
}

function closeUserModal() {
  document.getElementById('userModalOverlay').classList.add('d-none');
}

async function saveUser() {
  const username = document.getElementById('newUsername').value.trim();
  const password = document.getElementById('newPassword').value.trim();
  const role     = document.getElementById('newRole').value;

  if (!username || !password) { showToast('請填寫帳號與密碼','warn'); return; }

  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/users`, {
      method: 'POST',
      body  : JSON.stringify({ username, password, role }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast(data.msg || '建立成功', 'success');
      closeUserModal();
      loadUsers();
    } else {
      showToast(data.msg || '建立失敗', 'error');
    }
  } catch (e) {
    showToast('連線失敗','error');
  } finally {
    hideLoading();
  }
}

async function deleteUser(username) {
  if (!confirm(`確定要刪除使用者「${username}」嗎？`)) return;
  showLoading();
  try {
    const res  = await apiFetch(`${API_URL}/users/${encodeURIComponent(username)}`, { method:'DELETE' });
    const data = await res.json();
    if (res.ok) {
      showToast(data.msg || '刪除成功','success');
      loadUsers();
    } else {
      showToast(data.msg || '刪除失敗','error');
    }
  } catch {
    showToast('連線失敗','error');
  } finally {
    hideLoading();
  }
}

/* ════════════════════════════════════════════════════════════════
   Utility
════════════════════════════════════════════════════════════════ */
function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

function dateStr() {
  const n = new Date();
  return `${n.getFullYear()}${String(n.getMonth()+1).padStart(2,'0')}${String(n.getDate()).padStart(2,'0')}`;
}

/* ── 點擊 Overlay 關閉 Modal ── */
document.addEventListener('click', e => {
  if (e.target.id === 'taskModalOverlay')         closeTaskModal();
  if (e.target.id === 'deleteModalOverlay')       closeDeleteModal();
  if (e.target.id === 'bulkDeleteModalOverlay')   closeBulkDeleteModal();
  if (e.target.id === 'bulkProgressModalOverlay') closeBulkProgressModal();
  if (e.target.id === 'importModalOverlay')       closeImportModal();
  if (e.target.id === 'userModalOverlay')         closeUserModal();
  if (e.target.id === 'calEventModalOverlay')     closeCalModal();
  if (e.target.id === 'historyModalOverlay')      closeHistoryModal();
});

/* ── Enter 觸發篩選 ── */
['filterKeyword','filterFactory','filterTeam','filterOwner'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('keydown', e => { if (e.key==='Enter') applyFilter(); });
});
