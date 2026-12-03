/* 경비정산 PWA — 상태, 네비게이션, 화면 렌더링 */

const State = {
  boot: null,          // bootstrap 응답
  year: new Date().getFullYear(),
  view: 'dashboard',
  dashMode: 'projected',   // 'projected' = 정기구독 포함, 'actual' = 실사용만
  pastoralView: 'amount',  // 'amount' = 총액(게이지), 'ratio' = 구성비(원그래프)
  showAllSub: false,
  showProjection: false,   // 정기구독 예상 내역 펼침 여부
  listSelect: { on: false, ids: {}, date: '', prevFilters: null },   // 영수증 일괄 제출 선택
  budgetYear: null,        // 설정 화면에서 보고 있는 예산 연도
  listFilters: { 항목: '전체', 세부: '전체', 기간: '올해', 상태: '전체', from: '', to: '', 검색: '' },
  upload: null,        // { dataUrl, base64, mimeType, form, analysis }
  settle: { tab: '목회비정산', selected: {}, method: '수기입력', capture: null, deposit: '', depositDate: '', requestId: null }
};

const VIEW_TITLE = {
  dashboard: '대시보드', list: '지출 목록', upload: '영수증 등록',
  settle: '정산 대사', settings: '설정'
};

const $ = sel => document.querySelector(sel);
const el = id => document.getElementById(id);

/* ---------------- 부팅 ---------------- */

/**
 * 지난번에 받은 데이터를 이 기기에 남겨 둡니다.
 *
 * Apps Script 응답은 서버 처리에만 2~4초가 걸려, 앱을 열 때마다 빈 화면을
 * 그만큼 봐야 했습니다. 저장해 둔 값으로 먼저 그리고 뒤에서 새로 받아 옵니다.
 */
const CACHE_KEY = 'exp.snapshot';
const CACHE_MAX_AGE = 1000 * 60 * 60 * 24 * 14;   // 2주 지난 값은 쓰지 않습니다

function saveSnapshot(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), year: State.year, data }));
  } catch (e) { /* 저장 공간이 없으면 그냥 넘어갑니다 */ }
}

function loadSnapshot() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (!snap || !snap.data || Date.now() - snap.at > CACHE_MAX_AGE) return null;
    return snap;
  } catch (e) { return null; }
}

function clearSnapshot() {
  try { localStorage.removeItem(CACHE_KEY); } catch (e) {}
}

async function boot() {
  if (!API.isConfigured()) { showOnboarding(); return; }
  el('onboarding').hidden = true;
  el('app').hidden = false;

  const snap = loadSnapshot();
  if (snap) {
    // 저장해 둔 값으로 즉시 그리고, 최신 값은 뒤에서 받아 옵니다.
    State.boot = snap.data;
    State.year = snap.year || State.boot.meta.year;
    renderYearSelect();
    render();
    setStale(true);
    reload({ silent: true });
    return;
  }
  await reload();
}

/** 갱신 중임을 새로고침 아이콘으로 알립니다. */
function setStale(on) {
  el('refresh-btn').classList.toggle('is-busy', !!on);
}

async function reload(opts = {}) {
  const silent = !!opts.silent;
  if (silent) setStale(true);
  else UI.loading(true, '불러오는 중…');
  try {
    const data = await API.call('bootstrap', { year: State.year });
    // 뒤에서 저장 중인 변경이 있으면, 그 저장이 끝난 뒤 다시 받아 옵니다.
    if (silent && pendingWrites > 0) return;
    State.boot = data;
    State.year = data.meta.year;
    saveSnapshot(data);
    renderYearSelect();
    render();
  } catch (e) {
    if (silent) {
      // 저장해 둔 값이 이미 화면에 있으므로 조용히 알리기만 합니다.
      UI.toast('최신 내용을 받지 못했습니다. 저장된 내용을 보고 계십니다.', 'danger');
    } else {
      UI.toast(e.message, 'danger');
      if (/토큰|URL|연결하지/.test(e.message)) showOnboarding(e.message);
    }
  } finally {
    setStale(pendingWrites > 0);
    if (!silent) UI.loading(false);
  }
}

function showOnboarding(message) {
  const cfg = API.getConfig();
  el('app').hidden = true;
  el('onboarding').hidden = false;
  el('ob-url').value = cfg.url;
  el('ob-token').value = cfg.token;
  const err = el('ob-error');
  err.hidden = !message;
  if (message) err.textContent = message;
  UI.refreshIcons(el('onboarding'));
}

el('ob-save').onclick = async () => {
  const url = el('ob-url').value.trim();
  const token = el('ob-token').value.trim();
  if (!url || !token) { el('ob-error').hidden = false; el('ob-error').textContent = '두 값을 모두 입력하세요.'; return; }
  API.setConfig(url, token);
  clearSnapshot();
  UI.loading(true, '연결 확인 중…');
  try {
    await API.call('ping');
    el('onboarding').hidden = true;
    el('app').hidden = false;
    await reload();
  } catch (e) {
    el('ob-error').hidden = false;
    el('ob-error').textContent = e.message;
  } finally {
    UI.loading(false);
  }
};

/* ---------------- 네비게이션 ---------------- */

function go(view) {
  State.view = view;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('is-active', t.dataset.view === view));
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  el('topbar-title').textContent = VIEW_TITLE[view];
  el('year-select').hidden = !(view === 'dashboard' || view === 'list');
  window.scrollTo({ top: 0 });
  render();
  syncSubnav();
}

el('tabbar').addEventListener('click', ev => {
  const tab = ev.target.closest('.tab');
  if (!tab) return;
  if (tab.dataset.view === 'upload') resetUpload();
  go(tab.dataset.view);
});

el('refresh-btn').onclick = reload;

document.addEventListener('click', ev => {
  if (ev.target.closest('[data-close-sheet]')) UI.closeSheet();
});

function renderYearSelect() {
  const sel = el('year-select');
  const years = new Set([State.year, new Date().getFullYear()]);
  (State.boot?.expenses || []).forEach(e => {
    const y = Number(String(e.사용일자).slice(0, 4));
    if (y) years.add(y);
  });
  const sorted = [...years].sort((a, b) => b - a);
  sel.innerHTML = sorted.map(y => `<option value="${y}"${y === State.year ? ' selected' : ''}>${y}년</option>`).join('');
  sel.onchange = async () => { State.year = Number(sel.value); await reload(); };
}

function render() {
  const map = {
    dashboard: renderDashboard, list: renderList, upload: renderUpload,
    settle: renderSettle, settings: renderSettings
  };
  const fn = map[State.view];
  if (!fn) return;
  try {
    fn();
  } catch (e) {
    // 화면이 통째로 비어 버리는 것보다, 무엇이 잘못됐는지 보여 주는 편이 낫습니다.
    renderCrash(State.view, e);
  }
}

function renderCrash(view, error) {
  console.error('[' + view + '] 렌더링 실패', error);
  const root = el('view-' + view);
  if (!root) return;
  root.innerHTML = `
    <div class="card tone-danger">
      <div class="card-head"><div class="card-title">${UI.icon('triangle-alert')} 화면을 그리지 못했습니다</div></div>
      <p class="form-note" style="margin-top:0">앱과 서버 버전이 어긋났을 때 주로 생깁니다.
        아래 버튼으로 최신 파일을 다시 받아 보십시오.</p>
      <pre class="crash-detail">${UI.esc(String(error && error.message || error))}</pre>
      <button class="btn btn-primary btn-block" id="crash-reload">${UI.icon('refresh-cw')} 최신 버전으로 새로고침</button>
    </div>`;
  UI.refreshIcons(root);
  root.querySelector('#crash-reload').onclick = hardReload;
}

/** 서비스 워커 캐시를 비우고 다시 받아옵니다. */
async function hardReload() {
  UI.loading(true, '최신 버전을 받는 중…');
  clearSnapshot();
  try {
    if ('serviceWorker' in navigator) {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    }
    if (window.caches) {
      for (const k of await caches.keys()) await caches.delete(k);
    }
  } catch (e) { /* 캐시를 못 지워도 새로고침은 시도합니다 */ }
  location.reload();
}

/* ---------------- 화면 B. 대시보드 ---------------- */

function renderDashboard() {
  const d = State.boot?.dashboard;
  const root = el('view-dashboard');
  if (!d) { root.innerHTML = ''; return; }

  const projected = State.dashMode === 'projected';
  const p = d.목회비;
  const used = projected ? p.예상포함 : p.실사용;
  const remain = Math.max(0, p.한도 - used);
  const t = UI.tone(used, p.한도);

  // 세부항목: 건강관리 + 사용액 상위 2개를 기본 노출
  const subs = p.세부항목.map(s => ({ ...s, 표시액: projected ? s.예상포함 : s.실사용 }));
  const health = subs.find(s => s.이름 === '건강관리');
  const others = subs.filter(s => s.이름 !== '건강관리').sort((a, b) => b.표시액 - a.표시액);
  const shown = State.showAllSub ? [health, ...others] : [health, ...others.slice(0, 2)];

  const bdRow = s => {
    const hasLimit = !!s.한도;
    const extra = projected && s.예상포함 > s.실사용
      ? `<div class="projected">실사용 ${UI.num(s.실사용)}</div>` : '';
    return `
      <div class="bd-row">
        <span class="bd-ico">${UI.icon(UI.SUB_ICON[s.이름] || 'circle-ellipsis')}</span>
        <div class="bd-name">${UI.esc(s.이름)}</div>
        <div class="bd-bar">${hasLimit ? UI.gauge(s.실사용, s.한도, projected ? s.예상포함 : 0) : ''}</div>
        <div class="bd-amt">${UI.num(s.표시액)}${hasLimit ? ` <span class="projected">/ ${UI.num(s.한도)}</span>` : ''}${extra}</div>
      </div>`;
  };

  const fuel = d.주유비;
  const fuelTone = UI.tone(fuel.실사용, fuel.한도);
  const b = d.배지;

  const alerts = [];
  if (b.금액불일치) alerts.push(alertRow('triangle-alert', '금액 불일치', b.금액불일치, 'danger', '금액불일치'));
  if (b.미제출) alerts.push(alertRow('circle-alert', '미제출 영수증', b.미제출, 'warn', '미제출'));
  // 정산 대기는 제출했지만 아직 입금되지 않은 것만 셉니다(미제출과 겹치지 않음).
  const awaitingCount = b.정산대기 ?? (State.boot.expenses || []).filter(isAwaitingSettlement).length;
  if (awaitingCount) alerts.push(alertRow('clock', '정산 대기', awaitingCount, '', '정산 대기'));

  const isRatio = State.pastoralView === 'ratio';

  root.innerHTML = `
    <div class="card card-hero ${t ? 'tone-' + t : ''}">
      <div class="card-head">
        <div class="card-title">${UI.icon('heart-handshake')} 목회비</div>
        <div class="segmented" id="pastoral-view">
          <button data-pview="amount" class="${isRatio ? '' : 'is-active'}">총액</button>
          <button data-pview="ratio" class="${isRatio ? 'is-active' : ''}">비율</button>
        </div>
      </div>

      <div class="segmented is-block" id="dash-mode">
        <button data-mode="projected" class="${projected ? 'is-active' : ''}">정기구독 포함</button>
        <button data-mode="actual" class="${projected ? '' : 'is-active'}">실사용만</button>
      </div>

      <div class="amount-row" style="margin-top:14px">
        <div class="amount-main">${UI.won(used)}</div>
        <div class="amount-sub">/ ${UI.won(p.한도)}</div>
      </div>

      ${isRatio ? ratioBody(subs, used) : `
        <div class="hero-ring">
          ${UI.ring(p.실사용, projected ? p.예상포함 : 0, p.한도, t)}
          <div class="ring-center"><small>사용액</small><b>${UI.won(used)}</b><small>/ ${UI.won(p.한도)}</small></div>
        </div>
        ${UI.ticks(p.실사용, projected ? p.예상포함 : 0, p.한도)}
        ${UI.gauge(p.실사용, p.한도, projected ? p.예상포함 : 0)}
        <div class="gauge-meta">
          <span>${UI.pct(used, p.한도)}%</span>
          <span>잔액 ${UI.won(remain)}</span>
        </div>
        ${projected ? projectionDetail(p) : ''}
        <div class="breakdown">
          ${shown.map(bdRow).join('')}
          <button class="link-btn" id="toggle-sub" style="align-self:flex-start;font-size:13px">
            ${State.showAllSub ? '접기' : '더보기'}
          </button>
        </div>`}
    </div>

    <div class="card-pair">
    <div class="card ${fuelTone ? 'tone-' + fuelTone : ''}">
      <div class="card-head"><div class="card-title">${UI.icon('fuel')} 주유비</div></div>
      <div class="amount-row">
        <div class="amount-main">${UI.won(fuel.실사용)}</div>
        <div class="amount-sub">/ ${UI.won(fuel.한도)}</div>
      </div>
      ${UI.gauge(fuel.실사용, fuel.한도)}
      <div class="gauge-meta">
        <span>${UI.pct(fuel.실사용, fuel.한도)}%</span>
        <span>잔액 ${UI.won(Math.max(0, fuel.한도 - fuel.실사용))}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title">${UI.icon('receipt')} 경비</div>
        <span class="badge">한도 없음</span>
      </div>
      <div class="kv"><span class="k">이번 달 누적</span><span class="v">${UI.won(d.경비.이번달누적)}</span></div>
      <div class="kv"><span class="k">${State.year}년 누적</span><span class="v">${UI.won(d.경비.올해누적)}</span></div>
      <div class="kv">
        <span class="k">정산 대기</span>
        <span class="v ${d.경비.정산대기건수 ? 'warn-text' : ''}">
          ${d.경비.정산대기건수}건 (${UI.won(d.경비.정산대기금액)})
          ${d.경비.정산대기건수 ? `<span class="badge warn" style="margin-left:6px">${UI.icon('circle-alert')}확인 필요</span>` : ''}
        </span>
      </div>
    </div>

    </div>

    ${alerts.length ? `<div class="section-title">확인할 항목</div><div class="list">${alerts.join('')}</div>` : ''}

    <div class="section-title">최근 등록</div>
    <div class="list">
      ${d.최근등록.length
        ? d.최근등록.map(expenseCard).join('')
        : `<div class="empty">${UI.icon('inbox')}아직 등록된 지출이 없습니다.</div>`}
    </div>`;

  UI.refreshIcons(root);

  root.querySelector('#dash-mode').onclick = ev => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    State.dashMode = btn.dataset.mode;
    renderDashboard();
  };
  root.querySelector('#pastoral-view').onclick = ev => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    State.pastoralView = btn.dataset.pview;
    renderDashboard();
  };
  const projToggle = root.querySelector('#proj-toggle');
  if (projToggle) projToggle.onclick = () => { State.showProjection = !State.showProjection; renderDashboard(); };

  const toggleSub = root.querySelector('#toggle-sub');
  if (toggleSub) toggleSub.onclick = () => { State.showAllSub = !State.showAllSub; renderDashboard(); };
  root.querySelectorAll('[data-alert]').forEach(btn => {
    btn.onclick = () => {
      State.listFilters = { ...State.listFilters, 상태: btn.dataset.alert, 기간: '전체' };
      go('list');
    };
  });
  bindExpenseCards(root);
}

/** 목회비 세부항목 구성비 — 원그래프와 범례. 금액이 0인 항목은 빼서 읽기 쉽게 둡니다. */
function ratioBody(subs, total) {
  const slices = subs
    .filter(s => s.표시액 > 0)
    .sort((a, b) => b.표시액 - a.표시액)
    .map((s, i) => ({ 이름: s.이름, 금액: s.표시액, 한도: s.한도, 색: `var(--cat-${(i % 7) + 1})` }));

  if (!slices.length) {
    return `<div class="empty" style="padding:26px 10px">${UI.icon('chart-pie')}아직 집계할 목회비 지출이 없습니다.</div>`;
  }

  const sum = slices.reduce((a, s) => a + s.금액, 0);
  const legend = slices.map(s => {
    const over = s.한도 && s.금액 > s.한도;
    return `
      <div class="legend-row${over ? ' is-over' : ''}">
        <span class="dot" style="background:${s.색}"></span>
        <span class="legend-name">${UI.esc(s.이름)}${over ? ' · 한도 초과' : ''}</span>
        <span class="legend-amt">${UI.num(s.금액)}</span>
        <span class="legend-pct">${(s.금액 / sum * 100).toFixed(1)}%</span>
      </div>`;
  }).join('');

  return `
    ${UI.donut(slices)}
    <div class="legend">${legend}</div>
    <p class="form-note" style="margin:12px 0 0">세부항목 합계 ${UI.won(sum)} 기준 구성비입니다.</p>`;
}

/**
 * 정기구독 예상액 내역.
 * "예상 포함" 이 얼마인지만 보여 주면 어느 구독이 얼마나 남았는지 알 수 없어,
 * 구독별로 남은 달과 금액을 펼쳐 볼 수 있게 합니다.
 */
function projectionDetail(p) {
  const items = Object.values(p.구독예상 || {});
  const pending = p.예상포함 - p.실사용;
  if (!items.length || pending <= 0) return '';

  // 연속한 달은 묶어서 짧게 적습니다. [1,2,3,7] → "1~3월, 7월"
  const monthLabel = list => {
    const nums = (list || []).map(m => Number(m.slice(5, 7))).sort((a, b) => a - b);
    if (!nums.length) return '';
    const parts = [];
    let start = nums[0], prev = nums[0];
    for (let i = 1; i <= nums.length; i++) {
      if (nums[i] === prev + 1) { prev = nums[i]; continue; }
      parts.push(start === prev ? `${start}월` : `${start}~${prev}월`);
      start = prev = nums[i];
    }
    return parts.join(', ');
  };

  const rows = items
    .sort((a, b) => b.금액 - a.금액)
    .map(s => `
      <div class="proj-row">
        ${UI.icon(UI.SUB_ICON[s.목회비세부항목] || 'repeat')}
        <div class="proj-body">
          <div class="proj-name">${UI.esc(s.구독명)}</div>
          <div class="proj-months">${UI.esc(monthLabel(s.예상월목록))} · ${s.개월수}개월 × ${UI.num(s.월예상금액)}원${
            s.실제등록월.length ? ` <span class="proj-done">(${UI.esc(monthLabel(s.실제등록월))} 영수증 등록됨)</span>` : ''}</div>
        </div>
        <div class="proj-amt">${UI.num(s.금액)}</div>
      </div>`).join('');

  return `
    <div class="projection">
      <button class="proj-toggle" id="proj-toggle" aria-expanded="${State.showProjection}">
        ${UI.icon(State.showProjection ? 'chevron-down' : 'chevron-right')}
        <span>정기구독 예상액</span>
        <span class="proj-total">${UI.won(pending)}</span>
      </button>
      ${State.showProjection ? `<div class="proj-list">${rows}
        <p class="form-note" style="margin:10px 0 0">영수증을 등록하고 그 구독에 연결하면 해당 달은 실제 금액으로 바뀝니다.</p>
      </div>` : ''}
    </div>`;
}

function alertRow(iconName, label, count, variant, filter) {
  return `<button class="alert-row ${variant}" data-alert="${filter}">
    <span class="al-ico">${UI.icon(iconName)}</span><span class="grow">${label}</span>
    <span class="count">${count}건</span>${UI.icon('chevron-right')}
  </button>`;
}

/* ---------------- 화면 먼저 반영, 저장은 뒤에서 ---------------- */

/*
 * 저장 버튼을 누르면 서버 저장(~3초)과 전체 다시 불러오기(~3초)가 끝날 때까지
 * 화면이 막혀 있었습니다. 이제 이 기기의 데이터를 먼저 고쳐 바로 보여 주고,
 * 서버 저장과 합계 재계산은 뒤에서 합니다. 실패하면 알리고 서버 값으로 되돌립니다.
 */
let pendingWrites = 0;

async function backgroundWrite(task, failMessage) {
  pendingWrites++;
  setStale(true);
  try {
    await task();
  } catch (e) {
    UI.toast(`${failMessage} ${e.message}`, 'danger');
  } finally {
    pendingWrites--;
    if (pendingWrites === 0) reload({ silent: true });
  }
}

/** 이 기기에 들고 있는 지출 데이터를 고칩니다(목록·최근 등록 모두). */
function patchExpensesLocal(ids, fn) {
  const b = State.boot;
  if (!b) return;
  const set = new Set(ids);
  (b.expenses || []).forEach(e => { if (set.has(e.지출ID)) fn(e); });
  (b.dashboard?.최근등록 || []).forEach(e => { if (set.has(e.지출ID)) fn(e); });
  recomputeBadges();
  saveSnapshot(b);
}

/** 정산 대기 = 제출은 했고 아직 정산되지 않은 것. 서버 Dashboard.gs 와 같은 기준입니다. */
function isAwaitingSettlement(e) {
  // 영수증이 없는 지출(경조사비 등)은 낼 것이 없으므로 제출완료와 같이 봅니다.
  return (e.영수증제출상태 === '제출완료' || e.영수증제출상태 === '영수증없음')
    && e.정산상태 === '미정산';
}

/** 서버와 같은 기준으로 상태 배지 수를 다시 셉니다. */
function recomputeBadges() {
  const b = State.boot;
  if (!b?.dashboard) return;
  const ex = b.expenses || [];
  b.dashboard.배지 = {
    미제출: ex.filter(e => e.영수증제출상태 === '미제출').length,
    정산대기: ex.filter(isAwaitingSettlement).length,
    미정산: ex.filter(e => e.정산상태 === '미정산').length,
    금액불일치: ex.filter(e => e.정산상태 === '금액불일치').length
  };
  if (b.dashboard.경비) {
    const etc = ex.filter(e => e.항목 === '경비' && isAwaitingSettlement(e));
    b.dashboard.경비.정산대기건수 = etc.length;
    b.dashboard.경비.정산대기금액 = etc.reduce((a, e) => a + e.금액, 0);
  }
}

/** 서버의 validateExpense_ 와 같은 규칙. 화면에서 먼저 걸러 되돌릴 일을 줄입니다. */
function validateExpenseLocal(p) {
  const meta = State.boot.meta;
  if (!meta.categories.includes(p.항목)) return '항목을 선택하세요.';
  if (!p.사용일자) return '사용일자를 입력하세요.';
  if (!(Number(p.금액) > 0)) return '금액을 입력하세요.';
  if (p.항목 === '목회비' && !meta.subcategories.includes(p.목회비세부항목)) return '목회비 세부항목을 선택하세요.';
  if ((p.항목 === '목회비' || p.항목 === '경비') && !String(p.인원_내용 || '').trim()) return '인원/내용을 입력하세요.';
  return '';
}

/* ---------------- 지출 카드 ---------------- */

function expenseCard(e) {
  const iconName = e.항목 === '목회비'
    ? (UI.SUB_ICON[e.목회비세부항목] || UI.CATEGORY_ICON['목회비'])
    : UI.CATEGORY_ICON[e.항목] || 'receipt';
  const desc = e.인원_내용 || (e.항목 === '주유비' ? '주유' : '(내용 없음)');
  return `
    <button class="item-card" data-expense="${UI.esc(e.지출ID)}">
      <div class="item-icon">${UI.icon(iconName)}</div>
      <div class="item-body">
        <div class="item-top">
          <span>${UI.dateLabel(e.사용일자)}</span>
          <span>·</span>
          <span>${UI.esc(e.항목)}${e.목회비세부항목 ? ' · ' + UI.esc(e.목회비세부항목) : ''}</span>
        </div>
        <div class="item-desc">${UI.esc(desc)}</div>
        <div class="item-amt">${UI.won(e.금액)}</div>
        <div class="item-badges">${UI.statusBadges(e)}</div>
      </div>
    </button>`;
}

function bindExpenseCards(root) {
  root.querySelectorAll('[data-expense]').forEach(btn => {
    btn.onclick = () => openExpenseDetail(btn.dataset.expense);
  });
}

/* ---------------- 화면 C. 지출 목록 ---------------- */

/**
 * 검색어 쪼개기.
 * 띄어쓴 낱말은 모두 들어 있어야 합니다("심방 9월" → 심방이면서 9월).
 * 금액은 쉼표를 빼고 견줍니다("12,000" 으로 찾아도 12000 을 찾도록).
 */
function searchTerms(q) {
  return String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** 내용·비고·항목·세부항목·날짜·금액·지출ID 어디든 걸리면 찾은 것으로 봅니다. */
function matchesSearch(e, terms) {
  const haystack = [
    e.인원_내용, e.비고, e.항목, e.목회비세부항목, e.사용일자, e.지출ID,
    String(e.금액), Number(e.금액).toLocaleString('ko-KR')
  ].join(' ').toLowerCase();
  const plain = haystack.replace(/,/g, '');
  return terms.every(t => haystack.includes(t) || plain.includes(t.replace(/,/g, '')));
}

function filteredExpenses() {
  const f = State.listFilters;
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonth = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

  const terms = searchTerms(f.검색);

  return (State.boot?.expenses || []).filter(e => {
    if (terms.length && !matchesSearch(e, terms)) return false;
    if (f.항목 !== '전체' && e.항목 !== f.항목) return false;
    if (f.항목 === '목회비' && f.세부 !== '전체' && e.목회비세부항목 !== f.세부) return false;

    const ym = String(e.사용일자).slice(0, 7);
    if (f.기간 === '이번 달' && ym !== thisMonth) return false;
    if (f.기간 === '지난 달' && ym !== lastMonth) return false;
    if (f.기간 === '올해' && String(e.사용일자).slice(0, 4) !== String(State.year)) return false;
    if (f.기간 === '사용자 지정') {
      if (f.from && e.사용일자 < f.from) return false;
      if (f.to && e.사용일자 > f.to) return false;
    }

    if (f.상태 !== '전체') {
      if (f.상태 === '미제출') { if (e.영수증제출상태 !== '미제출') return false; }
      else if (f.상태 === '정산 대기') { if (!isAwaitingSettlement(e)) return false; }
      else if (e.정산상태 !== f.상태) return false;
    }
    return true;
  }).sort((a, b) => (a.사용일자 === b.사용일자 ? (a.지출ID < b.지출ID ? 1 : -1) : (a.사용일자 < b.사용일자 ? 1 : -1)));
}

function renderList() {
  const root = el('view-list');
  const f = State.listFilters;
  const meta = State.boot?.meta;
  if (!meta) { root.innerHTML = ''; return; }

  const rows = filteredExpenses();
  if (State.listSelect.on) { renderSelectList(root, rows); return; }

  // 일괄 제출은 '미제출' 을 보고 있을 때만 둡니다. 정산 대기 등 다른 목록에서는
  // 제출과 무관하므로 보이지 않게 합니다.
  const unsubmitted = f.상태 === '미제출'
    ? (State.boot.expenses || []).filter(e => e.영수증제출상태 === '미제출').length
    : 0;

  const chips = (name, values, current) => `
    <div class="chip-group">
      ${values.map(v => `<button class="chip ${v === current ? 'is-active' : ''}" data-filter="${name}" data-value="${UI.esc(v)}">${UI.esc(v)}</button>`).join('')}
    </div>`;

  root.innerHTML = `
    ${unsubmitted ? `
      <button class="btn btn-block bulk-entry" id="sel-start">
        ${UI.icon('list-checks')}<span>영수증 일괄 제출</span>
        <span class="badge warn">미제출 ${unsubmitted}건</span>
      </button>` : ''}

    <div class="card">
      <div class="field search-field">
        ${UI.icon('search')}
        <input type="search" id="list-search" placeholder="내용 · 비고 · 금액 검색"
          value="${UI.esc(f.검색)}" autocomplete="off" enterkeyhint="search">
        <button class="icon-btn" id="search-clear" aria-label="검색어 지우기" ${f.검색 ? '' : 'hidden'}>${UI.icon('x')}</button>
      </div>
      <div class="field"><span>항목</span>${chips('항목', ['전체', ...meta.categories], f.항목)}</div>
      ${f.항목 === '목회비'
        ? `<div class="field"><span>목회비 세부항목</span>
             <select data-filter-select="세부">
               ${['전체', ...meta.subcategories].map(s => `<option${s === f.세부 ? ' selected' : ''}>${UI.esc(s)}</option>`).join('')}
             </select></div>` : ''}
      <div class="field"><span>기간</span>${chips('기간', ['이번 달', '지난 달', '올해', '전체', '사용자 지정'], f.기간)}</div>
      ${f.기간 === '사용자 지정'
        ? `<div class="row">
             <label class="field"><span>시작</span><input type="date" data-filter-date="from" value="${f.from}"></label>
             <label class="field"><span>종료</span><input type="date" data-filter-date="to" value="${f.to}"></label>
           </div>` : ''}
      <div class="field field-status" style="margin-bottom:0"><span>상태</span>
        ${chips('상태', ['전체', '미제출', '정산 대기', '정산완료', '금액불일치'], f.상태)}
      </div>
    </div>

    <div id="list-results">${listResults(rows)}</div>`;

  UI.refreshIcons(root);
  syncSubnav();

  root.querySelectorAll('[data-filter]').forEach(btn => {
    btn.onclick = () => {
      State.listFilters[btn.dataset.filter] = btn.dataset.value;
      if (btn.dataset.filter === '항목' && btn.dataset.value !== '목회비') State.listFilters.세부 = '전체';
      renderList();
    };
  });
  root.querySelectorAll('[data-filter-select]').forEach(sel => {
    sel.onchange = () => { State.listFilters[sel.dataset.filterSelect] = sel.value; renderList(); };
  });
  root.querySelectorAll('[data-filter-date]').forEach(inp => {
    inp.onchange = () => { State.listFilters[inp.dataset.filterDate] = inp.value; renderList(); };
  });
  const startBtn = root.querySelector('#sel-start');
  if (startBtn) startBtn.onclick = enterSelect;

  // 검색은 글자를 칠 때마다 결과만 갈아 끼웁니다(전체를 다시 그리면 입력칸이 풀립니다).
  const search = root.querySelector('#list-search');
  search.oninput = () => {
    State.listFilters.검색 = search.value;
    root.querySelector('#search-clear').hidden = !search.value;
    refreshListResults();
  };
  root.querySelector('#search-clear').onclick = () => {
    State.listFilters.검색 = '';
    search.value = '';
    root.querySelector('#search-clear').hidden = true;
    refreshListResults();
    search.focus();
  };

  bindExpenseCards(root);
}

/** 건수·합계·카드 목록 */
function listResults(rows) {
  const total = rows.reduce((a, e) => a + e.금액, 0);
  const q = State.listFilters.검색;
  return `
    <div class="total-row"><span>${rows.length}건</span><span>${UI.won(total)}</span></div>
    <div class="list">
      ${rows.length ? rows.map(expenseCard).join('')
        : `<div class="empty">${UI.icon('search-x')}${q ? `“${UI.esc(q)}” 에 맞는 지출이 없습니다.` : '조건에 맞는 지출이 없습니다.'}</div>`}
    </div>`;
}

function refreshListResults() {
  const box = el('view-list').querySelector('#list-results');
  if (!box) return;
  box.innerHTML = listResults(filteredExpenses());
  UI.refreshIcons(box);
  bindExpenseCards(box);
}

/* ---------------- 영수증 일괄 제출 ---------------- */

/** 선택 모드로 들어갑니다. 제출할 것만 보이도록 미제출 전체로 목록을 바꿉니다. */
function enterSelect() {
  State.listSelect = { on: true, ids: {}, date: todayStr(), prevFilters: { ...State.listFilters } };
  State.listFilters = { ...State.listFilters, 항목: '전체', 세부: '전체', 기간: '전체', 상태: '미제출' };
  window.scrollTo({ top: 0 });
  renderList();
}

/** 선택 모드를 끝내고 들어오기 전의 필터로 돌려놓습니다. */
function exitSelect() {
  const prev = State.listSelect.prevFilters;
  State.listSelect = { on: false, ids: {}, date: '', prevFilters: null };
  if (prev) State.listFilters = prev;
}

function selectRow(e, checked) {
  const desc = e.인원_내용 || (e.항목 === '주유비' ? '주유' : '(내용 없음)');
  return `
    <label class="check-row ${checked ? 'is-checked' : ''}">
      <input type="checkbox" data-pick-exp="${UI.esc(e.지출ID)}" ${checked ? 'checked' : ''}>
      <div class="cr-body">
        <div class="cr-top">${UI.dateLabel(e.사용일자)} · ${UI.esc(e.항목)}${e.목회비세부항목 ? ' · ' + UI.esc(e.목회비세부항목) : ''}</div>
        <div class="cr-desc">${UI.esc(desc)}</div>
      </div>
      <div class="cr-amt">${UI.won(e.금액)}</div>
    </label>`;
}

function renderSelectList(root, rows) {
  const sel = State.listSelect;
  const summary = () => {
    const picked = rows.filter(e => sel.ids[e.지출ID]);
    return { count: picked.length, sum: picked.reduce((a, e) => a + e.금액, 0) };
  };
  // 건수는 크게, 합계는 작은 둘째 줄로 둡니다(한 줄에 넣으면 좁은 화면에서 꺾입니다).
  const label = ({ count, sum }) => count
    ? `<span class="sel-main">${count}건 제출완료</span><span class="sel-sub">${UI.won(sum)}</span>`
    : `<span class="sel-main">제출할 영수증을 고르세요</span>`;
  const allOn = () => rows.length > 0 && rows.every(e => sel.ids[e.지출ID]);
  const first = summary();

  root.innerHTML = `
    <div class="card">
      <div class="card-head" style="margin-bottom:6px">
        <div class="card-title">${UI.icon('list-checks')} 영수증 일괄 제출</div>
        ${rows.length ? `<button class="link-btn" id="sel-all">${allOn() ? '전체 해제' : '전체 선택'}</button>` : ''}
      </div>
      <p class="form-note" style="margin:0">회계간사님께 낸 영수증을 고르십시오. 미제출 ${rows.length}건이 있습니다.</p>
    </div>

    <div class="list">
      ${rows.length ? rows.map(e => selectRow(e, !!sel.ids[e.지출ID])).join('')
        : `<div class="empty">${UI.icon('circle-check')}미제출 영수증이 없습니다.</div>`}
    </div>

    <div class="sticky-actions select-bar">
      <label class="sel-date"><span>제출일</span>
        <input type="date" id="sel-date" value="${UI.esc(sel.date)}"></label>
      <div class="row">
        <button class="btn" id="sel-cancel">취소</button>
        <button class="btn btn-primary sel-submit" id="sel-submit" ${first.count ? '' : 'disabled'}>${label(first)}</button>
      </div>
    </div>`;

  UI.refreshIcons(root);

  // 체크할 때마다 목록 전체를 다시 그리지 않고 필요한 곳만 고칩니다(스크롤 위치 유지).
  const refresh = () => {
    const now = summary();
    root.querySelector('#sel-submit').innerHTML = label(now);
    root.querySelector('#sel-submit').disabled = !now.count;
    const all = root.querySelector('#sel-all');
    if (all) all.textContent = allOn() ? '전체 해제' : '전체 선택';
  };

  root.querySelectorAll('[data-pick-exp]').forEach(cb => {
    cb.onchange = () => {
      sel.ids[cb.dataset.pickExp] = cb.checked;
      cb.closest('.check-row').classList.toggle('is-checked', cb.checked);
      refresh();
    };
  });
  const all = root.querySelector('#sel-all');
  if (all) all.onclick = () => {
    const turnOn = !allOn();
    rows.forEach(e => { sel.ids[e.지출ID] = turnOn; });
    root.querySelectorAll('[data-pick-exp]').forEach(cb => {
      cb.checked = turnOn;
      cb.closest('.check-row').classList.toggle('is-checked', turnOn);
    });
    refresh();
  };
  root.querySelector('#sel-date').onchange = ev => { sel.date = ev.target.value; };
  root.querySelector('#sel-cancel').onclick = () => { exitSelect(); renderList(); };
  root.querySelector('#sel-submit').onclick = bulkSubmit;
}

function bulkSubmit() {
  const sel = State.listSelect;
  const ids = Object.keys(sel.ids).filter(id => sel.ids[id]);
  if (!ids.length) return;
  const date = sel.date || todayStr();

  patchExpensesLocal(ids, e => { e.영수증제출상태 = '제출완료'; e.제출일 = date; });
  exitSelect();
  renderList();
  UI.toast(`${ids.length}건을 제출완료로 바꿨습니다.`);

  backgroundWrite(
    () => API.call('bulkSetSubmitted', { 지출ID목록: ids, 상태: '제출완료', 제출일: date }, { retries: 2 }),
    '제출 상태를 서버에 저장하지 못했습니다.'
  );
}

/* ---------------- 지출 상세 (바텀시트) ---------------- */

async function openExpenseDetail(id) {
  const e = (State.boot?.expenses || []).find(x => x.지출ID === id);
  if (!e) return;
  const meta = State.boot.meta;

  const body = UI.openSheet(`
    <h2 class="sheet-title">${UI.esc(e.지출ID)}</h2>
    <div id="detail-image"></div>
    <div class="spacer"></div>
    <label class="field"><span>항목</span>
      <select id="d-cat">${meta.categories.map(c => `<option${c === e.항목 ? ' selected' : ''}>${c}</option>`).join('')}</select>
    </label>
    <label class="field" id="d-subwrap"><span>목회비 세부항목</span>
      <select id="d-sub">${meta.subcategories.map(s => `<option${s === e.목회비세부항목 ? ' selected' : ''}>${s}</option>`).join('')}</select>
    </label>
    <label class="field"><span>사용일자</span><input type="date" id="d-date" value="${UI.esc(e.사용일자)}"></label>
    <label class="field"><span>금액</span><input type="number" id="d-amt" inputmode="numeric" value="${e.금액}"></label>
    <label class="field" id="d-descwrap"><span>인원/내용</span><input type="text" id="d-desc" value="${UI.esc(e.인원_내용)}"></label>
    <label class="field" id="d-subwrap2"><span>정기구독 연결
        <span class="hint">연결하면 그 달 예상액이 실제 금액으로 바뀝니다.</span></span>
      <select id="d-sublink">
        <option value="">연결 안 함</option>
        ${(State.boot.subscriptions || []).map(su => `<option value="${UI.esc(su.구독ID)}"${su.구독ID === e.연결구독ID ? ' selected' : ''}>${UI.esc(su.구독명)}${su.활성상태 === '해지' ? ' · 해지' : ''}</option>`).join('')}
      </select>
    </label>
    <label class="field"><span>비고</span><textarea id="d-note">${UI.esc(e.비고)}</textarea></label>
    <label class="field"><span>영수증 제출상태</span>
      <select id="d-submitted">
        <option${e.영수증제출상태 === '미제출' ? ' selected' : ''}>미제출</option>
        <option${e.영수증제출상태 === '제출완료' ? ' selected' : ''}>제출완료</option>
        <option value="영수증없음"${e.영수증제출상태 === '영수증없음' ? ' selected' : ''}>영수증없음</option>
      </select>
      ${e.제출일 ? `<span class="hint">제출일 ${UI.dateLabel(e.제출일)}</span>` : ''}
    </label>
    <div class="kv"><span class="k">정산상태</span><span class="v">${UI.esc(e.정산상태)}${e.정산기록ID ? ' · ' + UI.esc(e.정산기록ID) : ''}</span></div>
    <div class="spacer"></div>
    <p class="form-error" id="d-error" hidden></p>
    <div class="row">
      <button class="btn btn-danger" id="d-delete">${UI.icon('trash-2')} 삭제</button>
      <button class="btn btn-primary" id="d-save">저장</button>
    </div>`);

  const syncVisibility = () => {
    const cat = body.querySelector('#d-cat').value;
    body.querySelector('#d-subwrap').hidden = cat !== '목회비';
    body.querySelector('#d-subwrap2').hidden = cat !== '목회비';
    body.querySelector('#d-descwrap').hidden = cat === '주유비';
  };
  body.querySelector('#d-cat').onchange = syncVisibility;
  body.querySelector('#d-sublink').onchange = ev => {
    const sub = (State.boot.subscriptions || []).find(x => x.구독ID === ev.target.value);
    if (sub) body.querySelector('#d-sub').value = sub.목회비세부항목;
  };
  syncVisibility();
  UI.refreshIcons(body);

  if (!e.영수증이미지URL) {
    body.querySelector('#detail-image').innerHTML =
      `<p class="form-note" style="margin:0 0 6px">${e.영수증제출상태 === '영수증없음'
        ? '영수증 없이 등록한 지출입니다.' : '영수증 파일이 없습니다.'}</p>`;
  }

  // 영수증 이미지는 Drive 비공개 파일이라 서버를 거쳐 가져옵니다.
  if (e.영수증이미지URL) {
    const frame = body.querySelector('#detail-image');
    frame.innerHTML = `<p class="form-note">영수증 불러오는 중…</p>`;
    API.call('receiptImage', { url: e.영수증이미지URL })
      .then(img => {
        frame.innerHTML = img && img.mimeType === 'application/pdf'
          ? `${pdfCard('PDF 영수증', img.data ? Math.floor(img.data.length * 3 / 4) : 0)}
             <p class="form-note" style="margin-top:8px"><a href="${UI.esc(e.영수증이미지URL)}" target="_blank" rel="noopener">Drive 에서 PDF 열기</a></p>`
          : img
          ? `<div class="receipt-frame"><img src="data:${img.mimeType};base64,${img.data}" alt="영수증"></div>
             <p class="form-note" style="margin-top:8px"><a href="${UI.esc(e.영수증이미지URL)}" target="_blank" rel="noopener">Drive 에서 열기</a></p>`
          : `<p class="form-note">영수증 이미지를 찾지 못했습니다.</p>`;
      })
      .catch(() => { frame.innerHTML = `<p class="form-note">영수증을 불러오지 못했습니다.</p>`; });
  }

  body.querySelector('#d-save').onclick = async () => {
    const err = body.querySelector('#d-error');
    err.hidden = true;
    const payload = {
      지출ID: e.지출ID,
      항목: body.querySelector('#d-cat').value,
      목회비세부항목: body.querySelector('#d-sub').value,
      사용일자: body.querySelector('#d-date').value,
      금액: Number(body.querySelector('#d-amt').value),
      인원_내용: body.querySelector('#d-desc').value,
      비고: body.querySelector('#d-note').value,
      영수증제출상태: body.querySelector('#d-submitted').value,
      연결구독ID: body.querySelector('#d-cat').value === '목회비'
        ? body.querySelector('#d-sublink').value : ''
    };
    const problem = validateExpenseLocal(payload);
    if (problem) { err.hidden = false; err.textContent = problem; return; }

    // 화면에는 바로 반영하고, 서버 저장은 뒤에서 합니다.
    patchExpensesLocal([e.지출ID], x => {
      x.항목 = payload.항목;
      x.목회비세부항목 = payload.항목 === '목회비' ? payload.목회비세부항목 : '';
      x.사용일자 = payload.사용일자;
      x.금액 = Number(payload.금액);
      x.인원_내용 = payload.항목 === '주유비' ? '' : String(payload.인원_내용 || '').trim();
      x.비고 = payload.비고;
      if (x.영수증제출상태 !== payload.영수증제출상태) {
        x.제출일 = payload.영수증제출상태 === '제출완료' ? todayStr() : '';
      }
      x.영수증제출상태 = payload.영수증제출상태;
      x.연결구독ID = payload.연결구독ID || '';
    });
    UI.closeSheet(true);
    render();
    UI.toast('수정했습니다.');
    backgroundWrite(
      () => API.call('updateExpense', payload, { retries: 2 }),
      '수정 내용을 서버에 저장하지 못했습니다.'
    );
  };

  body.querySelector('#d-delete').onclick = async () => {
    const warn = e.정산기록ID
      ? `이 지출은 정산기록 ${e.정산기록ID} 에 연결되어 있습니다.\n삭제하면 해당 정산의 합계와 차액이 다시 계산됩니다.`
      : '이 지출을 삭제합니다. 되돌릴 수 없습니다.';
    if (!await UI.confirmSheet('지출 삭제', warn, '삭제', true)) { openExpenseDetail(id); return; }
    UI.loading(true, '삭제 중…');
    try {
      await API.call('deleteExpense', { 지출ID: e.지출ID, force: true });
      UI.closeSheet();
      UI.toast('삭제했습니다.');
      await reload();
    } catch (ex) {
      UI.toast(ex.message, 'danger');
    } finally { UI.loading(false); }
  };
}

/* ---------------- 화면 A. 영수증 업로드 ---------------- */

function resetUpload() {
  State.upload = null;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function renderUpload() {
  const root = el('view-upload');
  const u = State.upload;

  if (!u) {
    root.innerHTML = `
      <div class="card">
        <div class="card-head"><div class="card-title">${UI.icon('receipt-text')} 영수증 등록</div></div>
        <p class="form-note" style="margin-top:0">사진이나 PDF 를 올리면 날짜·금액·항목을 자동으로 읽어 초안을 채웁니다. 저장 전에 직접 확인하고 고치실 수 있습니다.</p>
        <div class="uploader">
          <button class="btn" id="btn-camera">${UI.icon('camera')} 카메라 촬영</button>
          <button class="btn" id="btn-file">${UI.icon('file-image')} 파일 선택<span class="btn-hint">사진 · PDF</span></button>
        </div>
        <button class="btn btn-block" id="btn-noreceipt" style="margin-top:10px">
          ${UI.icon('file-x')} 영수증 없이 입력<span class="btn-hint">경조사비 등</span></button>
        <input type="file" accept="image/*" capture="environment" id="input-camera" hidden>
        <input type="file" accept="image/*,application/pdf,.pdf" id="input-file" hidden>
      </div>`;
    UI.refreshIcons(root);
    root.querySelector('#btn-camera').onclick = () => root.querySelector('#input-camera').click();
    root.querySelector('#btn-file').onclick = () => root.querySelector('#input-file').click();
    root.querySelector('#btn-noreceipt').onclick = startWithoutReceipt;
    root.querySelectorAll('input[type=file]').forEach(inp => { inp.onchange = () => handleReceiptFile(inp.files[0]); });
    return;
  }

  if (u.analyzing) {
    root.innerHTML = `
      ${receiptPreview(u)}
      <div class="card" style="text-align:center">
        <div class="spinner" style="margin:6px auto 14px"></div>
        <p class="muted" style="margin:0 0 6px">영수증을 분석하고 있습니다… <span id="analysis-elapsed">0초</span></p>
        <p class="form-note" id="analysis-slow" style="margin:0 0 14px" hidden>
          평소보다 늦어지고 있습니다. 기다리지 않고 직접 입력하셔도 됩니다.</p>
        <button class="btn btn-sm" id="skip-analysis">건너뛰고 직접 입력</button>
      </div>`;
    UI.refreshIcons(root);
    root.querySelector('#skip-analysis').onclick = skipAnalysis;
    startAnalysisTicker();
    return;
  }

  const f = u.form;
  const meta = State.boot.meta;
  const isPastoral = f.항목 === '목회비';
  const needsDesc = f.항목 === '목회비' || f.항목 === '경비';

  const missing = [];
  if (!f.사용일자) missing.push('사용일자');
  if (!Number(f.금액)) missing.push('금액');
  if (isPastoral && !f.목회비세부항목) missing.push('목회비 세부항목');
  if (needsDesc && !String(f.인원_내용).trim()) missing.push('인원/내용');

  root.innerHTML = `
    ${receiptPreview(u)}

    <div class="card">
      ${u.analysisError ? `<p class="form-note" style="margin-top:0">${UI.esc(u.analysisError)}</p>` : ''}
      ${u.analysisSkipped ? `<p class="form-note" style="margin-top:0">자동 분석을 건너뛰었습니다. 값을 직접 입력해 주세요.</p>` : ''}
      ${analysisNote(u.analysis)}
      ${u.kind === 'pdf'
        ? `<p class="form-note" style="margin-top:0">PDF · ${UI.fileSize(u.bytes)} · 원본 그대로 보관합니다</p>`
        : u.bytes ? `<p class="form-note" style="margin-top:0">저장 크기 ${UI.fileSize(u.bytes)}${u.originalBytes > u.bytes ? ` (원본 ${UI.fileSize(u.originalBytes)} 에서 줄임)` : ''} · ${u.width}×${u.height}</p>` : ''}

      <div class="field"><span>항목</span>
        <div class="chip-group">
          ${meta.categories.map(c => `<button class="chip ${c === f.항목 ? 'is-active' : ''}" data-cat="${c}">${c}</button>`).join('')}
        </div>
      </div>

      ${isPastoral ? subscriptionField(f, u.subscriptionMatch) : ''}

      ${isPastoral ? `
        <div class="field"><span>목회비 세부항목 <span class="hint">필수</span></span>
          <div class="chip-group">
            ${meta.subcategories.map(s => `<button class="chip ${s === f.목회비세부항목 ? 'is-active' : ''}" data-sub="${UI.esc(s)}">${UI.esc(s)}</button>`).join('')}
          </div>
        </div>
        <div id="health-gauge">${healthGaugeHtml(f)}</div>` : ''}

      <label class="field"><span>사용일자</span>
        <input type="date" id="f-date" value="${UI.esc(f.사용일자)}">
      </label>

      <label class="field"><span>금액${u.analysis?.amount_source
        ? ` <span class="hint">영수증의 “${UI.esc(u.analysis.amount_source)}” 에서 읽었습니다</span>` : ''}</span>
        <input type="number" id="f-amt" inputmode="numeric" placeholder="0" value="${f.금액 || ''}">
      </label>

      ${needsDesc ? `
        <label class="field"><span>인원/내용 <span class="hint">필수 — 예: 청년부 리더 3명 심방 식사</span></span>
          <input type="text" id="f-desc" value="${UI.esc(f.인원_내용)}">
        </label>` : ''}

      <div class="collapse-toggle">
        <button class="link-btn" id="toggle-note">${f.noteOpen ? '비고 접기' : '비고 추가'}</button>
      </div>
      ${f.noteOpen ? `<label class="field"><textarea id="f-note" placeholder="자유 메모">${UI.esc(f.비고)}</textarea></label>` : ''}
    </div>

    <div class="sticky-actions">
      ${missing.length ? `<p class="form-error">${UI.esc(missing.join(' · '))} 을(를) 입력해야 저장할 수 있습니다.</p>` : ''}
      <div class="row">
        <button class="btn" id="f-cancel">다시 찍기</button>
        <button class="btn btn-primary" id="f-save" ${missing.length ? 'disabled' : ''}>저장</button>
      </div>
    </div>`;

  UI.refreshIcons(root);
  bindUploadForm(root);
}

/**
 * 정기구독 연결 필드.
 * 자동으로 찾았으면 미리 골라 두고, 못 찾았어도 직접 고를 수 있게 항상 보여 줍니다.
 * (온라인 결제 전표는 상호가 결제대행사로 찍혀 자동 매칭이 빗나갈 수 있습니다.)
 */
function subscriptionField(f, match) {
  const subs = State.boot.subscriptions || [];
  if (!subs.length) return '';

  const month = String(f.사용일자 || '').slice(0, 7);
  const inRange = s => (!s.시작월 || month >= s.시작월) && (!s.종료월 || month <= s.종료월);
  const sorted = subs.slice().sort((a, b) => {
    const ar = inRange(a) ? 0 : 1, br = inRange(b) ? 0 : 1;
    return ar - br || a.구독명.localeCompare(b.구독명, 'ko');
  });

  const auto = match && f.연결구독ID === match.구독ID;
  return `
    <div class="field">
      <span>정기구독 연결 <span class="hint">해당하면 고르십시오. 그 달 예상액이 실제 금액으로 바뀝니다.</span></span>
      <select id="f-sub">
        <option value="">연결 안 함</option>
        ${sorted.map(s => `<option value="${UI.esc(s.구독ID)}"${s.구독ID === f.연결구독ID ? ' selected' : ''}>
          ${UI.esc(s.구독명)}${inRange(s) ? '' : ' · 기간 밖'}${s.활성상태 === '해지' ? ' · 해지' : ''}
        </option>`).join('')}
      </select>
      ${auto ? `<span class="hint" style="color:var(--accent)">영수증에서 자동으로 찾았습니다.</span>` : ''}
    </div>`;
}

/**
 * 영수증에서 무엇을 읽었고 무엇을 못 읽었는지 알려 줍니다.
 * 일부만 읽혀도 읽은 값은 그대로 채워 두고, 빈칸만 짚어 줍니다.
 * (금액만 읽히고 상호·분류를 못 찾아도 그대로 쓰실 수 있도록)
 */
function analysisNote(a) {
  if (!a) return '';
  const name = a.vendor || a.product;
  const missing = [];
  if (!Number(a.amount)) missing.push('금액');
  if (!a.date) missing.push('사용일자');
  if (!name) missing.push('상호');

  const conf = { high: '또렷하게 읽음', medium: '읽었지만 확인 권장', low: '흐릿함 — 꼭 확인하세요' };
  const lines = [];
  if (name) {
    lines.push(`<p class="${a.confidence === 'low' ? 'form-error' : 'form-note'}" style="margin-top:0">`
      + `인식한 상호: <b>${UI.esc(name)}</b>`
      + `${a.product && a.product !== name ? ` · ${UI.esc(a.product)}` : ''}`
      + ` · ${conf[a.confidence] || a.confidence || ''}</p>`);
  }
  if (missing.length) {
    lines.push(`<p class="form-note" style="margin-top:0">${missing.join(' · ')}은(는) 읽지 못했습니다. 직접 채워 주세요.</p>`);
  }
  const cls = classifyNote(a.classify);
  if (cls) lines.push(cls);
  return lines.join('');
}

/** Jev 항목 분류 결과 한 줄. 애매하면 무엇과 헷갈렸는지 함께 보여 줍니다. */
function classifyNote(c) {
  if (!c || (c.by !== 'jev' && c.by !== 'memory')) return '';
  const pct = x => `${Math.round((x || 0) * 100)}%`;
  const label = c.category + (c.category === '목회비' && c.subcategory ? ` · ${c.subcategory}` : '');
  if (c.by === 'memory') {
    return `<p class="form-note" style="margin-top:0">자동 분류: <b>${UI.esc(label)}</b> (지난번에 직접 고치신 대로)</p>`;
  }
  if (!c.check) {
    return `<p class="form-note" style="margin-top:0">자동 분류: <b>${UI.esc(label)}</b> (확신 ${pct(c.confidence)})</p>`;
  }
  const alt = [];
  const second = (c.top || [])[1];
  if (second && second.확률 >= 0.15) alt.push(`${second.이름} ${pct(second.확률)}`);
  const subSecond = (c.subTop || [])[1];
  if (c.category === '목회비' && subSecond && subSecond.확률 >= 0.15) alt.push(`${subSecond.이름} ${pct(subSecond.확률)}`);
  if (c.claudeCategory && c.claudeCategory !== c.category && !alt.some(s => s.startsWith(c.claudeCategory))) {
    alt.push(`${c.claudeCategory}일 수도`);
  }
  return `<p class="form-error" style="margin-top:0">분류 확인 필요: <b>${UI.esc(label)}</b>`
    + ` (확신 ${pct(c.category === '목회비' && c.subConfidence != null ? Math.min(c.confidence, c.subConfidence) : c.confidence)})`
    + `${alt.length ? ` · ${UI.esc(alt.join(', '))}` : ''} — 항목을 한 번 확인해 주세요.</p>`;
}

/** 건강관리 미니 게이지 — 저장 전에 한도 초과 여부를 바로 확인합니다. */
function healthGaugeHtml(f) {
  if (f.목회비세부항목 !== '건강관리') return '';
  const d = State.boot.dashboard;
  const health = d.목회비.세부항목.find(s => s.이름 === '건강관리');
  const limit = health?.한도 || 0;
  const used = (health?.실사용 || 0) + (Number(f.금액) || 0);
  const over = used - limit;
  return `
    <div class="mini-gauge">
      <div class="gauge-meta"><span>건강관리 사용액</span><span>${UI.num(used)} / ${UI.num(limit)}원</span></div>
      ${UI.gauge(used, limit)}
      ${over > 0 ? `<p class="form-error" style="margin:4px 0 12px">한도를 ${UI.won(over)} 초과합니다. 저장은 가능합니다.</p>` : '<div class="spacer"></div>'}
    </div>`;
}

/** 분석 결과(없으면 빈 초안)로 입력 폼 기본값을 만듭니다. */
function buildUploadForm(analysis, subscriptionMatch) {
  const cat = analysis?.suggested_category || '경비';
  return {
    항목: subscriptionMatch ? '목회비' : cat,
    // 정기구독을 찾았으면 세부항목은 구독 설정을 따릅니다(영수증 추론보다 정확합니다).
    목회비세부항목: subscriptionMatch
      ? subscriptionMatch.목회비세부항목
      : (cat === '목회비' ? (analysis?.suggested_subcategory || '') : ''),
    사용일자: analysis?.date || todayStr(),
    금액: analysis?.amount || '',
    인원_내용: subscriptionMatch ? subscriptionMatch.구독명 : '',
    비고: '',
    연결구독ID: subscriptionMatch ? subscriptionMatch.구독ID : '',
    noteOpen: false
  };
}

/**
 * 분석이 안 됐을 때 화면에 띄울 한 줄.
 * API 응답 원문(400 본문, 스택 등)은 읽어도 도움이 안 되고 겁만 주므로
 * 콘솔에만 남기고, 화면에는 무엇을 하면 되는지만 적습니다.
 */
function failureNote(detail) {
  if (detail) console.warn('영수증 분석 실패:', detail);
  const d = String(detail || '');
  if (/크레딧|credit/i.test(d)) return 'Claude 크레딧이 부족해 자동 인식을 쓸 수 없습니다. 값을 직접 입력해 주세요.';
  if (/API 키|401/.test(d)) return 'Claude API 키 설정을 확인해 주세요. 값은 직접 입력하실 수 있습니다.';
  if (/혼잡|529|한도|429/.test(d)) return '지금은 인식 서버가 혼잡합니다. 값을 직접 입력하시거나 잠시 뒤 다시 올려 주세요.';
  return '영수증을 자동으로 읽지 못했습니다. 값을 직접 입력해 주세요.';
}

async function handleReceiptFile(file) {
  if (!file) return;
  let picked;
  try {
    picked = await UI.readReceiptFile(file);
  } catch (e) {
    UI.toast(e.message, 'danger');
    resetUpload();
    renderUpload();
    return;
  }

  const requestId = API.newRequestId();
  State.upload = { ...picked, analyzing: true, form: null, requestId, startedAt: Date.now() };
  renderUpload();

  let analysis = null, subscriptionMatch = null, analysisError = '';
  try {
    // 일시적 통신 오류는 API.call 이 한 번 더 보내고, Claude 혼잡은 서버가 다시 시도합니다.
    const res = await API.call('analyzeReceipt', { imageBase64: picked.base64, mimeType: picked.mimeType }, { retries: 2 });
    if (res.ok) { analysis = res.data; subscriptionMatch = res.subscriptionMatch; }
    else analysisError = failureNote(res.error);
  } catch (e) {
    analysisError = failureNote(e.message);
  }

  // 그사이 건너뛰었거나 다른 파일을 골랐으면 늦게 온 결과는 버립니다.
  const u = State.upload;
  if (!u || u.requestId !== requestId || !u.analyzing) return;

  State.upload = {
    ...u, analyzing: false, analysis, analysisError, subscriptionMatch,
    form: buildUploadForm(analysis, subscriptionMatch)
  };
  if (State.view === 'upload') renderUpload();
}

/** 분석이 몇 초째인지 보여 줍니다. 멈춘 것처럼 보이지 않도록. */
let analysisTimer = null;
function startAnalysisTicker() {
  clearInterval(analysisTimer);
  analysisTimer = setInterval(() => {
    const label = document.getElementById('analysis-elapsed');
    if (!label || !State.upload?.analyzing) { clearInterval(analysisTimer); return; }
    const sec = Math.round((Date.now() - (State.upload.startedAt || Date.now())) / 1000);
    label.textContent = `${sec}초`;
    const slow = document.getElementById('analysis-slow');
    if (slow && sec >= 12) slow.hidden = false;
  }, 1000);
}

/** 영수증이 없는 지출(경조사비 등)을 곧바로 입력합니다. */
function startWithoutReceipt() {
  State.upload = {
    kind: 'none', base64: '', mimeType: '', dataUrl: '', bytes: 0, originalBytes: 0,
    analyzing: false, analysis: null, subscriptionMatch: null, analysisError: '',
    requestId: API.newRequestId(), form: { ...buildUploadForm(null, null), 항목: '목회비' }
  };
  renderUpload();
}

/** 분석을 기다리지 않고 바로 직접 입력으로 넘어갑니다. */
function skipAnalysis() {
  const u = State.upload;
  if (!u || !u.analyzing) return;
  State.upload = {
    ...u, analyzing: false, analysis: null, subscriptionMatch: null,
    analysisError: '', analysisSkipped: true, form: buildUploadForm(null, null)
  };
  renderUpload();
}

/** 올린 파일 미리보기. 사진은 이미지로, PDF 는 파일 카드로 보여 줍니다. */
function receiptPreview(u) {
  if (u.kind === 'none') return `
    <div class="receipt-frame pdf-card">
      <div class="pdf-icon no-receipt">${UI.icon('file-x')}</div>
      <div class="pdf-meta">
        <div class="pdf-name">영수증 없음</div>
        <div class="pdf-size">직접 입력한 지출입니다</div>
      </div>
    </div>`;
  if (u.kind === 'pdf') return pdfCard(u.fileName, u.bytes);
  return `<div class="receipt-frame"><img src="${u.dataUrl}" alt="영수증"></div>`;
}

function pdfCard(name, bytes) {
  return `
    <div class="receipt-frame pdf-card">
      <div class="pdf-icon">${UI.icon('file-text')}</div>
      <div class="pdf-meta">
        <div class="pdf-name">${UI.esc(name || 'PDF 영수증')}</div>
        <div class="pdf-size">PDF${bytes ? ' · ' + UI.fileSize(bytes) : ''}</div>
      </div>
    </div>`;
}

function bindUploadForm(root) {
  const u = State.upload, f = u.form;

  root.querySelectorAll('[data-cat]').forEach(btn => {
    btn.onclick = () => {
      f.항목 = btn.dataset.cat;
      if (f.항목 !== '목회비') { f.목회비세부항목 = ''; f.연결구독ID = ''; }
      if (f.항목 === '주유비') f.인원_내용 = '';
      renderUpload();
    };
  });

  root.querySelectorAll('[data-sub]').forEach(btn => {
    btn.onclick = () => { f.목회비세부항목 = btn.dataset.sub; renderUpload(); };
  });

  const subSel = root.querySelector('#f-sub');
  if (subSel) subSel.onchange = () => {
    f.연결구독ID = subSel.value;
    const sub = (State.boot.subscriptions || []).find(x => x.구독ID === f.연결구독ID);
    if (sub) {
      // 구독을 고르면 세부항목과 내용을 구독 설정에 맞춥니다.
      f.목회비세부항목 = sub.목회비세부항목 || f.목회비세부항목;
      if (!String(f.인원_내용).trim()) f.인원_내용 = sub.구독명;
    }
    renderUpload();
  };

  const date = root.querySelector('#f-date');
  if (date) date.onchange = () => { f.사용일자 = date.value; };

  const amt = root.querySelector('#f-amt');
  if (amt) amt.oninput = () => {
    f.금액 = amt.value;
    const g = root.querySelector('#health-gauge');
    if (g) { g.innerHTML = healthGaugeHtml(f); UI.refreshIcons(g); }
    root.querySelector('#f-save').disabled = !canSaveUpload(f);
  };

  const desc = root.querySelector('#f-desc');
  if (desc) desc.oninput = () => {
    f.인원_내용 = desc.value;
    root.querySelector('#f-save').disabled = !canSaveUpload(f);
  };

  const note = root.querySelector('#f-note');
  if (note) note.oninput = () => { f.비고 = note.value; };

  root.querySelector('#toggle-note').onclick = () => { f.noteOpen = !f.noteOpen; renderUpload(); };
  root.querySelector('#f-cancel').onclick = () => { resetUpload(); renderUpload(); };
  root.querySelector('#f-save').onclick = saveUpload;
}

function canSaveUpload(f) {
  if (!f.사용일자 || !Number(f.금액)) return false;
  if (f.항목 === '목회비' && !f.목회비세부항목) return false;
  if ((f.항목 === '목회비' || f.항목 === '경비') && !String(f.인원_내용).trim()) return false;
  return true;
}

/**
 * 영수증 저장.
 *
 * 예전에는 서버 저장(2~8초, 가끔 더)과 전체 다시 불러오기(4~8초)를 화면을 막은 채
 * 차례로 기다렸습니다. 둘 중 하나만 늦어도 한참 멈춘 것처럼 보였습니다.
 * 이제 이 기기에 먼저 반영해 바로 보여 주고, 서버 저장은 뒤에서 합니다.
 * 요청ID 가 붙어 있어 다시 보내도 중복 저장되지 않습니다.
 */
function saveUpload() {
  const u = State.upload, f = u.form;
  if (!canSaveUpload(f)) return;

  const payload = {
    항목: f.항목,
    목회비세부항목: f.항목 === '목회비' ? f.목회비세부항목 : '',
    사용일자: f.사용일자,
    금액: Number(f.금액),
    인원_내용: f.항목 === '주유비' ? '' : String(f.인원_내용 || '').trim(),
    비고: f.비고,
    연결구독ID: f.연결구독ID,
    imageBase64: u.base64 || '',
    mimeType: u.mimeType || '',
    영수증제출상태: u.kind === 'none' ? '영수증없음' : '미제출',
    요청ID: u.requestId
  };
  // 자동 분류를 고쳤는지 서버가 알 수 있도록 처음 제안을 함께 보냅니다(다음 분류 때 참고).
  const a = u.analysis;
  if (a && a.classify) {
    payload.분류제안 = {
      상호: a.vendor || '', 상품: a.product || '',
      항목: a.suggested_category || '', 세부: a.suggested_subcategory || '',
      확인필요: !!a.classify.check
    };
  }

  addExpenseLocal({
    지출ID: '등록중-' + u.requestId.slice(0, 8),
    등록일시: new Date().toISOString(),
    사용일자: payload.사용일자,
    항목: payload.항목,
    목회비세부항목: payload.목회비세부항목,
    인원_내용: payload.인원_내용,
    금액: payload.금액,
    영수증이미지URL: '',
    영수증제출상태: payload.영수증제출상태,
    제출일: '',
    정산기록ID: '',
    정산상태: '미정산',
    연결구독ID: payload.연결구독ID,
    비고: payload.비고
  });

  resetUpload();
  go('dashboard');
  UI.toast(payload.영수증제출상태 === '영수증없음'
    ? '등록했습니다. 영수증이 없는 지출이라 바로 정산 대기로 올라갑니다.'
    : '등록했습니다. 영수증 제출상태는 “미제출”입니다.');

  backgroundWrite(
    () => API.call('createExpense', payload),
    '영수증을 서버에 저장하지 못했습니다.'
  );
}

/** 새 지출을 이 기기 데이터에 더합니다(서버 응답을 기다리지 않고 화면에 보이도록). */
function addExpenseLocal(e) {
  const b = State.boot;
  if (!b) return;
  b.expenses = [e, ...(b.expenses || [])];

  const d = b.dashboard;
  if (d && e.사용일자.slice(0, 4) === String(b.meta.year)) {
    if (e.항목 === '목회비') {
      d.목회비.실사용 += e.금액;
      // 정기구독에 연결된 건은 예상액이 이미 잡혀 있으므로 예상 합계는 그대로 둡니다.
      if (!e.연결구독ID) d.목회비.예상포함 += e.금액;
      const sub = (d.목회비.세부항목 || []).find(x => x.이름 === e.목회비세부항목);
      if (sub) { sub.실사용 += e.금액; if (!e.연결구독ID) sub.예상포함 += e.금액; }
    } else if (e.항목 === '주유비') {
      d.주유비.실사용 += e.금액;
    } else {
      d.경비.올해누적 += e.금액;
      if (e.사용일자.slice(0, 7) === d.이번달) d.경비.이번달누적 += e.금액;
    }
    d.최근등록 = [e, ...(d.최근등록 || [])].slice(0, 5);
  }
  recomputeBadges();
  saveSnapshot(b);
}

/* ---------------- 화면 D. 정산 대사 ---------------- */

function currentMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 이 탭에서 정산할 수 있는 지출(정산 대기)을 최근 날짜부터. 서버를 부르지 않습니다. */
function pendingForSettlement(tab) {
  return (State.boot?.expenses || [])
    .filter(e => inSettlementTab(e, tab) && isAwaitingSettlement(e))
    .sort((a, b) => (a.사용일자 === b.사용일자
      ? (a.지출ID < b.지출ID ? 1 : -1)
      : (a.사용일자 < b.사용일자 ? 1 : -1)));
}

function inSettlementTab(e, tab) {
  return tab === '목회비정산' ? e.항목 === '목회비' : (e.항목 === '주유비' || e.항목 === '경비');
}

/** 아직 내지 않아 정산 목록에 나오지 못하는 건수 */
function unsubmittedForSettlement(tab) {
  return (State.boot?.expenses || [])
    .filter(e => inSettlementTab(e, tab) && e.영수증제출상태 === '미제출' && e.정산상태 === '미정산')
    .length;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
function dayLabel(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')} (${WEEKDAYS[new Date(y, m - 1, d).getDay()]})`;
}

/** 날짜가 같은 것끼리 묶습니다(이미 날짜순으로 정렬된 목록). */
function groupByDay(list) {
  const groups = [];
  list.forEach(e => {
    const last = groups[groups.length - 1];
    if (last && last.date === e.사용일자) last.items.push(e);
    else groups.push({ date: e.사용일자, items: [e] });
  });
  return groups;
}

/*
 * 정산 대사.
 *
 * 예전에는 "몇 월 몇 주차" 를 고르고 그 주에 쓴 지출만 보여 줬습니다. 그런데 영수증은
 * 쓴 주가 지나서 내는 일이 많아, 실제로 입금받은 묶음과 주차가 맞지 않았습니다.
 * 이제 기간을 나누지 않고 정산 대기 전부를 날짜별로 보여 주고, 이번에 입금받은 건만
 * 직접 고르게 합니다. 대상기간은 고른 지출의 날짜 범위로 자동으로 적힙니다.
 */
function renderSettle() {
  const root = el('view-settle');
  const s = State.settle;
  if (!State.boot) { root.innerHTML = ''; return; }

  const isPastoral = s.tab === '목회비정산';
  const pending = pendingForSettlement(s.tab);
  const picked = pending.filter(e => s.selected[e.지출ID]);
  const sum = picked.reduce((a, e) => a + e.금액, 0);
  const unsubmitted = unsubmittedForSettlement(s.tab);
  const allOn = pending.length > 0 && picked.length === pending.length;

  const row = e => `
    <label class="check-row ${s.selected[e.지출ID] ? 'is-checked' : ''}">
      <input type="checkbox" data-pick="${UI.esc(e.지출ID)}" ${s.selected[e.지출ID] ? 'checked' : ''}>
      <div class="cr-body">
        <div class="cr-top">${UI.esc(e.항목)}${e.목회비세부항목 ? ' · ' + UI.esc(e.목회비세부항목) : ''}</div>
        <div class="cr-desc">${UI.esc(e.인원_내용 || '주유')}</div>
      </div>
      <div class="cr-amt">${UI.won(e.금액)}</div>
    </label>`;

  root.innerHTML = `
    <div class="segmented" id="settle-tabs" style="align-self:center">
      <button data-tab="목회비정산" class="${isPastoral ? 'is-active' : ''}">목회비 정산</button>
      <button data-tab="경비정산" class="${isPastoral ? '' : 'is-active'}">경비 정산 (주유비+경비)</button>
    </div>

    <div class="card">
      <div class="card-head" style="margin-bottom:6px">
        <div class="card-title">${UI.icon('scale')} 정산 대기 ${pending.length}건</div>
        ${pending.length ? `<button class="link-btn" id="s-all">${allOn ? '전체 해제' : '전체 선택'}</button>` : ''}
      </div>
      <p class="form-note" style="margin:0">이번에 입금받은 영수증을 고르십시오. 쓴 날짜와 정산 시기가 달라도 됩니다.</p>
      ${unsubmitted ? `<p class="form-note settle-hint" style="margin:10px 0 0">${UI.icon('circle-alert')} 미제출 ${unsubmitted}건은 제출완료로 바꾸면 여기에 나타납니다.</p>` : ''}
    </div>

    ${pending.length ? groupByDay(pending).map(g => `
      <div class="day-group">
        <button class="day-head" data-day="${g.date}">
          ${UI.icon('calendar-days')}
          <span class="day-date">${dayLabel(g.date)}</span>
          <span class="day-count">${g.items.length}건</span>
          <span class="day-sum">${UI.won(g.items.reduce((a, e) => a + e.금액, 0))}</span>
        </button>
        <div class="list">${g.items.map(row).join('')}</div>
      </div>`).join('')
      : `<div class="empty">${UI.icon('circle-check')}정산 대기 중인 지출이 없습니다.</div>`}

    ${pending.length ? `
      <div class="total-row"><span id="s-count">선택 ${picked.length}건</span><span id="s-sum">${UI.won(sum)}</span></div>

      <div class="card">
        <div class="field"><span>입금 확인 방식</span>
          <div class="segmented is-block" id="s-method">
            <button data-method="수기입력" class="${s.method === '수기입력' ? 'is-active' : ''}">직접 금액 입력</button>
            <button data-method="캡처이미지" class="${s.method === '캡처이미지' ? 'is-active' : ''}">캡처 이미지</button>
          </div>
        </div>

        ${s.method === '캡처이미지' ? `
          <div class="field">
            ${s.capture ? `<div class="receipt-frame"><img src="${s.capture.dataUrl}" alt="입금 캡처"></div>` : ''}
            <button class="btn" id="s-capture-btn">${UI.icon('image')} ${s.capture ? '캡처 다시 선택' : '입금 캡처 이미지 선택'}</button>
            <input type="file" accept="image/*" id="s-capture-input" hidden>
          </div>` : ''}

        <label class="field"><span>입금액</span>
          <input type="number" id="s-deposit" inputmode="numeric" placeholder="${sum}" value="${s.deposit ?? ''}">
          <span class="hint">비워두면 선택 합계와 같은 금액으로 저장합니다.</span>
        </label>
        <label class="field" style="margin-bottom:0"><span>입금일</span>
          <input type="date" id="s-depositdate" value="${s.depositDate || State.boot.meta.today}">
        </label>
      </div>

      <div class="sticky-actions">
        <button class="btn btn-primary btn-block" id="s-save" ${picked.length ? '' : 'disabled'}>정산 저장</button>
      </div>` : ''}

    <div class="section-title">정산 기록</div>
    <div class="list" id="settle-history"></div>`;

  UI.refreshIcons(root);
  bindSettle(root, pending);
  renderSettleHistory();
}

function bindSettle(root, pending) {
  const s = State.settle;

  // 체크할 때마다 전체를 다시 그리지 않고 합계와 버튼만 고칩니다(스크롤 유지).
  const refresh = () => {
    const picked = pending.filter(e => s.selected[e.지출ID]);
    const sum = picked.reduce((a, e) => a + e.금액, 0);
    root.querySelector('#s-count').textContent = `선택 ${picked.length}건`;
    root.querySelector('#s-sum').textContent = UI.won(sum);
    root.querySelector('#s-save').disabled = !picked.length;
    const dep = root.querySelector('#s-deposit');
    if (dep) dep.placeholder = sum;
    const all = root.querySelector('#s-all');
    if (all) all.textContent = picked.length === pending.length ? '전체 해제' : '전체 선택';
  };
  const setChecked = (id, on) => {
    s.selected[id] = on;
    const cb = root.querySelector(`[data-pick="${id}"]`);
    if (cb) { cb.checked = on; cb.closest('.check-row').classList.toggle('is-checked', on); }
  };

  root.querySelector('#settle-tabs').onclick = ev => {
    const btn = ev.target.closest('button');
    if (!btn || btn.dataset.tab === s.tab) return;
    State.settle = { ...s, tab: btn.dataset.tab, selected: {}, capture: null, deposit: '', requestId: null };
    renderSettle();
  };

  root.querySelectorAll('[data-pick]').forEach(cb => {
    cb.onchange = () => { setChecked(cb.dataset.pick, cb.checked); refresh(); };
  });

  // 날짜 줄을 누르면 그날 것을 한꺼번에 고르거나 풉니다.
  root.querySelectorAll('[data-day]').forEach(head => {
    head.onclick = () => {
      const items = pending.filter(e => e.사용일자 === head.dataset.day);
      const turnOn = !items.every(e => s.selected[e.지출ID]);
      items.forEach(e => setChecked(e.지출ID, turnOn));
      refresh();
    };
  });

  const all = root.querySelector('#s-all');
  if (all) all.onclick = () => {
    const turnOn = !pending.every(e => s.selected[e.지출ID]);
    pending.forEach(e => setChecked(e.지출ID, turnOn));
    refresh();
  };

  const method = root.querySelector('#s-method');
  if (method) method.onclick = ev => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    s.method = btn.dataset.method;
    renderSettle();
  };

  const capBtn = root.querySelector('#s-capture-btn');
  if (capBtn) {
    const input = root.querySelector('#s-capture-input');
    capBtn.onclick = () => input.click();
    input.onchange = async () => {
      if (!input.files[0]) return;
      try { s.capture = await UI.readImage(input.files[0]); renderSettle(); }
      catch (e) { UI.toast(e.message, 'danger'); }
    };
  }

  const dep = root.querySelector('#s-deposit');
  if (dep) dep.oninput = () => { s.deposit = dep.value; };
  const depDate = root.querySelector('#s-depositdate');
  if (depDate) depDate.onchange = () => { s.depositDate = depDate.value; };

  const save = root.querySelector('#s-save');
  if (save) save.onclick = () => submitSettlement(pending);
}

function submitSettlement(pending) {
  const s = State.settle;
  const picked = pending.filter(e => s.selected[e.지출ID]);
  if (!picked.length) return;

  const ids = picked.map(e => e.지출ID);
  const sum = picked.reduce((a, e) => a + e.금액, 0);
  const deposit = Number(s.deposit) || sum;
  const depositDate = s.depositDate || State.boot.meta.today;
  const diff = deposit - sum;

  // 대상기간은 고른 지출의 날짜 범위로 적습니다.
  const dates = picked.map(e => e.사용일자).sort();
  const period = dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]}~${dates[dates.length - 1]}`;
  const 요청ID = s.requestId || API.newRequestId();

  // 화면에는 바로 반영하고, 저장은 뒤에서 합니다(서버와 같은 규칙).
  patchExpensesLocal(ids, e => { e.정산상태 = diff === 0 ? '정산완료' : '금액불일치'; });
  State.settle = { ...s, selected: {}, capture: null, deposit: '', depositDate: '', requestId: null };
  renderSettle();
  UI.toast(diff === 0
    ? `정산 완료 — ${ids.length}건 ${UI.won(deposit)}`
    : `차액 ${UI.won(Math.abs(diff))} — 확인이 필요합니다`, diff === 0 ? '' : 'danger');

  backgroundWrite(
    () => API.call('createSettlement', {
      정산유형: s.tab, 대상기간: period, 입금액: deposit, 입금일: depositDate,
      입금확인방식: s.method,
      imageBase64: s.method === '캡처이미지' ? s.capture?.base64 : '',
      mimeType: s.capture?.mimeType || '',
      연결된지출ID목록: ids, 요청ID
    }),
    '정산을 서버에 저장하지 못했습니다.'
  );
}

function renderSettleHistory() {
  const box = el('view-settle').querySelector('#settle-history');
  if (!box) return;
  const all = (State.boot?.settlements || []).slice();
  // 불일치 건을 최상단에 고정합니다.
  all.sort((a, b) => {
    const am = a.차액 !== 0 ? 0 : 1, bm = b.차액 !== 0 ? 0 : 1;
    if (am !== bm) return am - bm;
    return a.입금일 < b.입금일 ? 1 : -1;
  });

  if (!all.length) {
    box.innerHTML = `<div class="empty">${UI.icon('inbox')}아직 정산 기록이 없습니다.</div>`;
    UI.refreshIcons(box);
    return;
  }

  box.innerHTML = all.map(st => `
    <button class="item-card" data-settlement="${UI.esc(st.정산ID)}">
      <div class="item-icon">${UI.icon(st.차액 === 0 ? 'circle-check' : 'triangle-alert')}</div>
      <div class="item-body">
        <div class="item-top">${UI.dateLabel(st.입금일)} · ${UI.esc(st.정산유형)} · ${UI.esc(st.대상기간)}</div>
        <div class="item-desc">입금 ${UI.won(st.입금액)} · 지출 ${UI.won(st.연결지출합계)} · ${st.연결된지출ID목록.length}건</div>
        <div class="item-badges">
          ${st.차액 === 0
            ? `<span class="badge ok">${UI.icon('circle-check')}일치</span>`
            : `<span class="badge danger">${UI.icon('triangle-alert')}차액 ${UI.won(Math.abs(st.차액))} ${st.차액 > 0 ? '더 입금' : '덜 입금'}</span>`}
        </div>
      </div>
    </button>`).join('');

  UI.refreshIcons(box);
  box.querySelectorAll('[data-settlement]').forEach(btn => {
    btn.onclick = () => openSettlementDetail(btn.dataset.settlement);
  });
}

function openSettlementDetail(id) {
  const st = (State.boot?.settlements || []).find(x => x.정산ID === id);
  if (!st) return;
  const byId = {};
  (State.boot.expenses || []).forEach(e => { byId[e.지출ID] = e; });

  const body = UI.openSheet(`
    <h2 class="sheet-title">${UI.esc(st.정산ID)}</h2>
    <div class="kv"><span class="k">정산유형</span><span class="v">${UI.esc(st.정산유형)}</span></div>
    <div class="kv"><span class="k">대상기간</span><span class="v">${UI.esc(st.대상기간)}</span></div>
    <div class="kv"><span class="k">입금일</span><span class="v">${UI.dateLabel(st.입금일)}</span></div>
    <div class="kv"><span class="k">입금액</span><span class="v">${UI.won(st.입금액)}</span></div>
    <div class="kv"><span class="k">연결지출 합계</span><span class="v">${UI.won(st.연결지출합계)}</span></div>
    <div class="kv"><span class="k">차액</span><span class="v" style="color:${st.차액 === 0 ? 'var(--ok)' : 'var(--danger)'}">${st.차액 === 0 ? '없음 (일치)' : UI.won(st.차액)}</span></div>
    <div class="kv"><span class="k">입금 확인</span><span class="v">${UI.esc(st.입금확인방식)}${st.입금캡처이미지URL ? ` · <a href="${UI.esc(st.입금캡처이미지URL)}" target="_blank" rel="noopener">캡처 보기</a>` : ''}</span></div>

    <div class="section-title" style="margin:18px 0 8px">연결된 지출 ${st.연결된지출ID목록.length}건</div>
    <div class="list">
      ${st.연결된지출ID목록.map(eid => {
        const e = byId[eid];
        return e ? expenseCard(e) : `<div class="empty">${UI.esc(eid)} (삭제됨)</div>`;
      }).join('')}
    </div>

    <div class="spacer"></div>
    <button class="btn btn-danger btn-block" id="st-delete">${UI.icon('trash-2')} 정산 기록 삭제</button>
    <p class="form-note" style="margin-top:10px">삭제하면 연결된 지출이 모두 “미정산”으로 되돌아갑니다.</p>`);

  UI.refreshIcons(body);
  bindExpenseCards(body);

  body.querySelector('#st-delete').onclick = async () => {
    if (!await UI.confirmSheet('정산 기록 삭제', '연결된 지출이 모두 미정산으로 되돌아갑니다.', '삭제', true)) return;
    UI.loading(true, '삭제 중…');
    try {
      await API.call('deleteSettlement', { 정산ID: id });
      UI.closeSheet();
      UI.toast('정산 기록을 삭제했습니다.');
      await reload();
      go('settle');
    } catch (e) { UI.toast(e.message, 'danger'); }
    finally { UI.loading(false); }
  };
}

/* ---------------- 화면 E. 설정 ---------------- */

/**
 * 예산 응답 정규화.
 * 세부 한도를 지원하지 않는 이전 버전 백엔드가 응답해도 화면이 죽지 않도록,
 * 빠진 필드를 채워 넣습니다.
 */
function normalizeBudget(raw) {
  const b = Object.assign({}, raw);
  b.연도 = Number(b.연도) || new Date().getFullYear();
  b.목회비연간한도 = Number(b.목회비연간한도) || 0;
  b.주유비연간한도 = Number(b.주유비연간한도) || 0;

  if (!b.세부한도 || typeof b.세부한도 !== 'object') {
    b.세부한도 = {};
    const legacy = Number(b.목회비_건강관리한도) || 0;
    if (legacy) b.세부한도['건강관리'] = legacy;
  }
  if (b.건강관리자동 === undefined) b.건강관리자동 = !b.세부한도['건강관리'];
  return b;
}

function renderSettings() {
  const root = el('view-settings');
  const b = State.boot;
  if (!b) { root.innerHTML = ''; return; }

  const budgets = (b.budgets && b.budgets.length ? b.budgets : [b.budget]).map(normalizeBudget);
  if (!State.budgetYear || !budgets.some(x => x.연도 === State.budgetYear)) {
    State.budgetYear = (budgets.find(x => x.연도 === b.budget.연도) || budgets[0]).연도;
  }
  const budget = budgets.find(x => x.연도 === State.budgetYear) || normalizeBudget(b.budget);
  const cfg = API.getConfig();

  // 세부 한도: 설정된 것만 목록에 보여 주고, 나머지는 "한도 추가" 에서 고릅니다.
  const meta = b.meta;
  const limitNames = meta.subcategories.filter(n => budget.세부한도[n]);
  const addable = meta.subcategories.filter(n => !budget.세부한도[n]);

  const limitRow = n => {
    const auto = n === '건강관리' && budget.건강관리자동;
    return `
      <div class="limit-row">
        ${UI.icon(UI.SUB_ICON[n] || 'circle-ellipsis')}
        <span class="limit-name">${UI.esc(n)}${auto ? '<span class="hint"> 자동 20%</span>' : ''}</span>
        <input type="number" inputmode="numeric" data-limit="${UI.esc(n)}" value="${budget.세부한도[n]}">
        <button class="icon-btn danger" data-limit-del="${UI.esc(n)}" aria-label="${UI.esc(n)} 한도 삭제">${UI.icon('trash-2')}</button>
      </div>`;
  };

  root.innerHTML = `
    <div class="card">
      <div class="card-head"><div class="card-title">${UI.icon('palette')} 화면 테마</div></div>
      <div class="theme-grid" id="theme-grid">
        ${UI.THEMES.map(th => `
          <button class="theme-opt ${th.id === UI.getTheme() ? 'is-active' : ''}" data-theme-pick="${th.id}" aria-pressed="${th.id === UI.getTheme()}">
            ${themeSwatch(th.id)}
            <span>${th.name}</span><small>${th.desc}</small>
          </button>`).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title">${UI.icon('wallet')} 예산 한도</div>
        <div style="display:flex;gap:6px;align-items:center">
          <select class="year-select" id="budget-year">
            ${budgets.map(x => `<option value="${x.연도}"${x.연도 === State.budgetYear ? ' selected' : ''}>${x.연도}년</option>`).join('')}
          </select>
          <button class="icon-btn" id="year-add" aria-label="연도 추가">${UI.icon('plus')}</button>
        </div>
      </div>

      <label class="field"><span>목회비 연간 한도</span>
        <input type="number" id="b-pastoral" inputmode="numeric" value="${budget.목회비연간한도}"></label>
      <label class="field"><span>주유비 연간 한도</span>
        <input type="number" id="b-fuel" inputmode="numeric" value="${budget.주유비연간한도}"></label>

      <div class="field">
        <span>목회비 세부 한도
          <span class="hint">필요한 항목에만 겁니다. 건강관리는 비워 두면 목회비 한도의 20% 로 자동 계산합니다.</span></span>
        <div class="limit-list">
          ${limitNames.length ? limitNames.map(limitRow).join('')
            : `<p class="form-note" style="margin:2px 0">설정된 세부 한도가 없습니다.</p>`}
        </div>
        ${addable.length ? `<button class="btn btn-sm" id="limit-add" style="margin-top:10px">${UI.icon('plus')} 세부 한도 추가</button>` : ''}
      </div>

      <button class="btn btn-primary btn-block" id="b-save">예산 저장</button>
      <div class="row" style="margin-top:10px">
        <button class="btn btn-danger btn-sm" id="year-del">${UI.icon('trash-2')} ${budget.연도}년 예산 삭제</button>
      </div>
      <p class="form-note" style="margin:12px 0 0">매년 1월 1일에 전년도 값이 자동 복사됩니다(Apps Script 트리거).</p>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title">${UI.icon('repeat')} 정기구독</div>
        <button class="btn btn-sm" id="sub-add">${UI.icon('plus')} 추가</button></div>
      <p class="form-note" style="margin:-6px 0 12px">항목을 탭하면 수정하거나 삭제할 수 있습니다.</p>
      <div class="list">
        ${b.subscriptions.length ? b.subscriptions.map(s => `
          <button class="item-card" data-sub-edit="${UI.esc(s.구독ID)}">
            <div class="item-icon">${UI.icon(UI.SUB_ICON[s.목회비세부항목] || 'repeat')}</div>
            <div class="item-body">
              <div class="item-top">${UI.esc(s.구독ID)} · ${UI.esc(s.목회비세부항목)}</div>
              <div class="item-desc">${UI.esc(s.구독명)}</div>
              <div class="item-amt">${UI.won(s.월예상금액)} / 월</div>
              <div class="item-badges">
                <span class="badge ${s.활성상태 === '사용중' ? 'ok' : ''}">${UI.esc(s.활성상태)}</span>
                <span class="badge">${UI.esc(s.시작월)} ~ ${UI.esc(s.종료월 || '계속')}</span>
                ${s.연결지출건수 ? `<span class="badge accent">지출 ${s.연결지출건수}건 연결</span>` : ''}
              </div>
            </div>
            ${UI.icon('chevron-right')}
          </button>`).join('')
          : `<div class="empty">${UI.icon('inbox')}등록된 정기구독이 없습니다.</div>`}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title">${UI.icon('hard-drive')} 연결 상태</div></div>
      <div id="drive-status"><p class="form-note" style="margin:0">확인 중…</p></div>
      <div class="spacer"></div>
      <div class="kv"><span class="k">앱 버전</span><span class="v">${APP_VERSION}</span></div>
      <div class="kv"><span class="k">웹앱 URL</span><span class="v" style="font-size:12px">${UI.esc(cfg.url)}</span></div>
      <button class="btn btn-block" id="app-refresh" style="margin-top:12px">${UI.icon('refresh-cw')} 최신 버전으로 새로고침</button>
      <button class="btn btn-block" id="reset-conn" style="margin-top:8px">${UI.icon('unplug')} 연결 정보 다시 입력</button>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title">${UI.icon('download')} 데이터 내보내기</div></div>
      <div class="chip-group">
        ${['지출기록', '정산기록', '정기구독설정', '예산설정'].map(n => `<button class="chip" data-export="${n}">${n} CSV</button>`).join('')}
      </div>
    </div>`;

  UI.refreshIcons(root);
  bindSettings(root, budget, addable);
}

/** 테마를 바꾸고, 사이드바 바로가기와 현재 화면을 함께 갱신합니다. */
/* 넓은 화면: 사이드바의 '지출' 아래에 상태 필터를 펼칩니다(좁은 화면에서는 CSS 로 숨김). */
const SUBNAV_STATUS = ['전체', '미제출', '정산 대기', '정산완료', '금액불일치'];
function syncSubnav() {
  const group = el('tab-group-list');
  const box = el('subnav-list');
  if (!group || !box) return;
  const open = State.view === 'list' && !!State.boot?.meta;
  group.classList.toggle('is-open', open);
  if (!open) return;
  const rows = State.boot.expenses || [];
  const count = {
    '전체': rows.length,
    '미제출': rows.filter(e => e.영수증제출상태 === '미제출').length,
    '정산 대기': rows.filter(isAwaitingSettlement).length,
    '정산완료': rows.filter(e => e.정산상태 === '정산완료').length,
    '금액불일치': rows.filter(e => e.정산상태 === '금액불일치').length
  };
  const cur = State.listFilters.상태;
  box.innerHTML = SUBNAV_STATUS.map(v => `
    <button class="subnav-item ${v === cur ? 'is-active' : ''}" data-sub-status="${UI.esc(v)}" aria-pressed="${v === cur}">
      <span>${UI.esc(v)}</span><em>${count[v]}</em>
    </button>`).join('');
  box.querySelectorAll('[data-sub-status]').forEach(b => {
    b.onclick = () => { State.listFilters.상태 = b.dataset.subStatus; renderList(); };
  });
}

function applyTheme(id) {
  UI.setTheme(id);
  syncSideThemes();
  if (State.view === 'settings') renderSettings();
}

/** 넓은 화면 사이드바 아래의 테마 바로가기. */
function syncSideThemes() {
  const box = el('side-themes');
  if (!box) return;
  const cur = UI.getTheme();
  box.innerHTML = UI.THEMES.map(t => `
    <button class="side-theme ${t.id === cur ? 'is-active' : ''}" data-side-theme="${t.id}"
      aria-label="${t.name} 테마" aria-pressed="${t.id === cur}" title="${t.name}">${themeSwatchDot(t.id)}</button>`).join('');
  box.querySelectorAll('[data-side-theme]').forEach(b => { b.onclick = () => applyTheme(b.dataset.sideTheme); });
}

function themeSwatchDot(id) {
  const c = { a: 'linear-gradient(135deg,#6aa8f7,#2f6be6)', b: 'linear-gradient(135deg,#4fe3a6,#0b0f14)',
    c: 'linear-gradient(135deg,#ffffff 45%,#ff5a1f 55%)', d: 'linear-gradient(135deg,#ffffff,#7db4ff)', e: 'linear-gradient(135deg,#fff3dc,#e0782f)' }[id];
  return `<i style="background:${c}"></i>`;
}

/** 테마 선택 칸의 미리보기 그림. */
function themeSwatch(id) {
  const m = {
    a: ['#f3f5fa', 'linear-gradient(180deg,#6aa8f7,#2f6be6)', '#dfe4f0'],
    b: ['#0b0f14', '#4fe3a6', '#263240'],
    c: ['#ffffff', '#ff5a1f', '#e6e6e6'],
    d: ['linear-gradient(135deg,#bcd7ff,#f2f7ff)', 'linear-gradient(160deg,#7db4ff,#2563eb)', 'rgba(255,255,255,.85)'],
    e: ['linear-gradient(135deg,#f6c98f,#fff1d9)', 'linear-gradient(160deg,#f2a15a,#b5521b)', 'rgba(255,255,255,.85)']
  }[id];
  return `<div class="theme-swatch" style="background:${m[0]};border:1px solid #d5d9e2">
    <i style="background:${m[1]}"></i><i style="background:${m[2]}"></i><i style="background:${m[2]};width:60%"></i></div>`;
}

function bindSettings(root, budget, addable) {
  const b = State.boot;

  root.querySelectorAll('[data-theme-pick]').forEach(btn => {
    btn.onclick = () => applyTheme(btn.dataset.themePick);
  });

  root.querySelector('#budget-year').onchange = ev => {
    State.budgetYear = Number(ev.target.value);
    renderSettings();
  };

  root.querySelector('#year-add').onclick = () => openYearSheet();

  root.querySelector('#b-save').onclick = async () => {
    const limits = {};
    root.querySelectorAll('[data-limit]').forEach(inp => { limits[inp.dataset.limit] = inp.value; });
    UI.loading(true, '저장 중…');
    try {
      await API.call('updateBudget', {
        연도: budget.연도,
        목회비연간한도: Number(root.querySelector('#b-pastoral').value),
        주유비연간한도: Number(root.querySelector('#b-fuel').value),
        세부한도: limits
      });
      UI.toast('예산을 저장했습니다.');
      await reload();
    } catch (e) { UI.toast(e.message, 'danger'); }
    finally { UI.loading(false); }
  };

  const addLimit = root.querySelector('#limit-add');
  if (addLimit) addLimit.onclick = () => openLimitSheet(budget.연도, addable);

  root.querySelectorAll('[data-limit-del]').forEach(btn => {
    btn.onclick = async () => {
      const name = btn.dataset.limitDel;
      const extra = name === '건강관리'
        ? '\n삭제하면 목회비 한도의 20% 자동 계산으로 돌아갑니다.'
        : '';
      if (!await UI.confirmSheet('세부 한도 삭제',
        `${budget.연도}년 ${name} 한도를 없앱니다.${extra}`, '삭제', true)) return;
      UI.loading(true, '삭제 중…');
      try {
        await API.call('deleteSubLimit', { 연도: budget.연도, 세부항목: name });
        UI.toast(`${name} 한도를 없앴습니다.`);
        await reload();
      } catch (e) { UI.toast(e.message, 'danger'); }
      finally { UI.loading(false); }
    };
  });

  root.querySelector('#year-del').onclick = async () => {
    const del = async force => API.call('deleteBudgetYear', { 연도: budget.연도, force });
    UI.loading(true, '삭제 중…');
    try {
      await del(false);
      UI.toast(`${budget.연도}년 예산을 삭제했습니다.`);
      State.budgetYear = null;
      await reload();
    } catch (e) {
      UI.loading(false);
      // 그 해에 지출이 있으면 서버가 막습니다. 내용을 그대로 보여 주고 다시 묻습니다.
      if (!/계속하시겠습니까/.test(e.message)) { UI.toast(e.message, 'danger'); return; }
      if (!await UI.confirmSheet('예산 연도 삭제', e.message, '삭제', true)) return;
      UI.loading(true, '삭제 중…');
      try {
        await del(true);
        UI.toast(`${budget.연도}년 예산을 삭제했습니다.`);
        State.budgetYear = null;
        await reload();
      } catch (e2) { UI.toast(e2.message, 'danger'); }
    } finally { UI.loading(false); }
  };

  root.querySelector('#sub-add').onclick = () => openSubscriptionSheet(null);
  root.querySelectorAll('[data-sub-edit]').forEach(btn => {
    btn.onclick = () => openSubscriptionSheet(b.subscriptions.find(s => s.구독ID === btn.dataset.subEdit));
  });

  root.querySelector('#app-refresh').onclick = hardReload;
  root.querySelector('#reset-conn').onclick = () => showOnboarding();

  root.querySelectorAll('[data-export]').forEach(btn => {
    btn.onclick = async () => {
      UI.loading(true, '내보내는 중…');
      try {
        const res = await API.call('exportCsv', { sheet: btn.dataset.export });
        const blob = new Blob(['\ufeff' + res.csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = res.filename;
        a.click();
        URL.revokeObjectURL(a.href);
        UI.toast(res.filename + ' 을(를) 내려받았습니다.');
      } catch (e) { UI.toast(e.message, 'danger'); }
      finally { UI.loading(false); }
    };
  });

  API.call('driveStatus').then(st => {
    const box = root.querySelector('#drive-status');
    if (!box) return;
    box.innerHTML = `
      <div class="kv"><span class="k">Drive 폴더</span><span class="v"><a href="${UI.esc(st.폴더URL)}" target="_blank" rel="noopener">${UI.esc(st.폴더명)}</a></span></div>
      <div class="kv"><span class="k">공유 상태</span><span class="v">${UI.esc(st.공유상태)}</span></div>
      <div class="kv"><span class="k">데이터 시트</span><span class="v"><a href="${UI.esc(st.시트URL)}" target="_blank" rel="noopener">열기</a></span></div>
      <div class="kv"><span class="k">Claude API 키</span><span class="v">${UI.esc(st.ANTHROPIC_API_KEY)}</span></div>
      <div class="kv"><span class="k">Jev 분류 키</span><span class="v">${UI.esc(st.TYPESAFE_API_KEY || '미설정')}</span></div>`;
  }).catch(() => {});
}

/** 세부 한도 추가 시트 */
function openLimitSheet(year, addable) {
  const body = UI.openSheet(`
    <h2 class="sheet-title">${year}년 세부 한도 추가</h2>
    <label class="field"><span>목회비 세부항목</span>
      <select id="lm-name">${addable.map(n => `<option>${UI.esc(n)}</option>`).join('')}</select></label>
    <label class="field"><span>연간 한도</span>
      <input type="number" id="lm-amt" inputmode="numeric" placeholder="300000"></label>
    <p class="form-note">연간 누적 기준입니다. 연중에 새로 걸어도 그 해 전체 사용액과 비교합니다.</p>
    <p class="form-error" id="lm-error" hidden></p>
    <button class="btn btn-primary btn-block" id="lm-save">추가</button>`);

  UI.refreshIcons(body);
  body.querySelector('#lm-save').onclick = async () => {
    const err = body.querySelector('#lm-error');
    err.hidden = true;
    UI.loading(true, '저장 중…');
    try {
      await API.call('addSubLimit', {
        연도: year,
        세부항목: body.querySelector('#lm-name').value,
        한도: Number(body.querySelector('#lm-amt').value)
      });
      UI.closeSheet();
      UI.toast('세부 한도를 추가했습니다.');
      await reload();
    } catch (e) { err.hidden = false; err.textContent = e.message; }
    finally { UI.loading(false); }
  };
}

/** 예산 연도 추가 시트 */
function openYearSheet() {
  const exists = (State.boot.budgets || []).map(x => x.연도);
  const suggest = Math.max(...exists, new Date().getFullYear()) + 1;

  const body = UI.openSheet(`
    <h2 class="sheet-title">예산 연도 추가</h2>
    <label class="field"><span>연도</span>
      <input type="number" id="yr-value" inputmode="numeric" value="${suggest}"></label>
    <p class="form-note">전년도 한도를 복사해 만듭니다. 만든 뒤 값을 고치시면 됩니다.</p>
    <p class="form-error" id="yr-error" hidden></p>
    <button class="btn btn-primary btn-block" id="yr-save">추가</button>`);

  UI.refreshIcons(body);
  body.querySelector('#yr-save').onclick = async () => {
    const err = body.querySelector('#yr-error');
    err.hidden = true;
    const year = Number(body.querySelector('#yr-value').value);
    UI.loading(true, '저장 중…');
    try {
      await API.call('addBudgetYear', { 연도: year });
      UI.closeSheet();
      State.budgetYear = year;
      UI.toast(`${year}년 예산을 추가했습니다.`);
      await reload();
    } catch (e) { err.hidden = false; err.textContent = e.message; }
    finally { UI.loading(false); }
  };
}

function openSubscriptionSheet(sub) {
  const meta = State.boot.meta;
  const s = sub || { 구독ID: '', 구독명: '', 목회비세부항목: '사역도구', 월예상금액: '', 시작월: currentMonthStr(), 종료월: '', 활성상태: '사용중' };

  const body = UI.openSheet(`
    <h2 class="sheet-title">${sub ? '정기구독 수정' : '정기구독 추가'}</h2>
    <label class="field"><span>구독명</span><input type="text" id="su-name" value="${UI.esc(s.구독명)}" placeholder="예: 클로드 구독"></label>
    <label class="field"><span>목회비 세부항목</span>
      <select id="su-cat">${meta.subcategories.map(c => `<option${c === s.목회비세부항목 ? ' selected' : ''}>${UI.esc(c)}</option>`).join('')}</select></label>
    <label class="field"><span>월 예상금액</span><input type="number" id="su-amt" inputmode="numeric" value="${s.월예상금액}"></label>
    <div class="row">
      <label class="field"><span>시작월</span><input type="month" id="su-start" value="${UI.esc(s.시작월)}"></label>
      <label class="field"><span>종료월 <span class="hint">비우면 계속</span></span><input type="month" id="su-end" value="${UI.esc(s.종료월)}"></label>
    </div>
    <label class="field"><span>활성상태</span>
      <select id="su-status">
        <option${s.활성상태 === '사용중' ? ' selected' : ''}>사용중</option>
        <option${s.활성상태 === '해지' ? ' selected' : ''}>해지</option>
      </select>
      <span class="hint">"해지"로 두면 예상액 계산에서는 빠지고 기록은 남습니다.
        다시 쓸 일이 없으면 아래에서 삭제하십시오.</span></label>
    <p class="form-error" id="su-error" hidden></p>
    <div class="row">
      ${sub ? `<button class="btn btn-danger" id="su-delete">삭제</button>` : ''}
      <button class="btn btn-primary" id="su-save">저장</button>
    </div>`);

  UI.refreshIcons(body);

  body.querySelector('#su-save').onclick = async () => {
    const err = body.querySelector('#su-error');
    err.hidden = true;
    UI.loading(true, '저장 중…');
    try {
      await API.call('saveSubscription', {
        구독ID: s.구독ID,
        구독명: body.querySelector('#su-name').value,
        목회비세부항목: body.querySelector('#su-cat').value,
        월예상금액: Number(body.querySelector('#su-amt').value),
        시작월: body.querySelector('#su-start').value,
        종료월: body.querySelector('#su-end').value,
        활성상태: body.querySelector('#su-status').value
      });
      UI.closeSheet();
      UI.toast('저장했습니다.');
      await reload();
    } catch (e) { err.hidden = false; err.textContent = e.message; }
    finally { UI.loading(false); }
  };

  const del = body.querySelector('#su-delete');
  if (del) del.onclick = async () => {
    const linked = s.연결지출건수
      ? `\n이 구독에 연결된 지출 ${s.연결지출건수}건은 그대로 남습니다(금액·내역 보존).`
      : '';
    const msg = `${s.구독명} 을(를) 목록에서 없앱니다.${linked}\n앞으로 대시보드의 "정기구독 포함" 예상액에서 빠집니다.`;
    if (!await UI.confirmSheet('정기구독 삭제', msg, '삭제', true)) return;
    UI.loading(true, '삭제 중…');
    try {
      await API.call('deleteSubscription', { 구독ID: s.구독ID });
      UI.closeSheet();
      UI.toast('삭제했습니다.');
      await reload();
    } catch (e) { UI.toast(e.message, 'danger'); }
    finally { UI.loading(false); }
  };
}

/* ---------------- 시작 ---------------- */

/** 앱 버전 — 배포마다 올립니다. 설정 화면에 표시해 무엇이 돌고 있는지 확인합니다. */
const APP_VERSION = '2026.11.03-5';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // updateViaCache:'none' — sw.js 자체도 HTTP 캐시에서 꺼내 쓰지 않습니다.
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => {
        reg.update().catch(() => {});
        // 새 워커가 대기 중이면 바로 넘겨받게 합니다.
        if (reg.waiting) reg.waiting.postMessage('skipWaiting');
      })
      .catch(() => {});

    // 새 파일이 확인되면 알려 주고, 새로고침은 사용자가 고르게 둡니다.
    navigator.serviceWorker.addEventListener('message', ev => {
      if (ev.data && ev.data.type === 'shell-updated') showUpdateToast();
    });
  });
}

let updateToastShown = false;
function showUpdateToast() {
  if (updateToastShown) return;
  updateToastShown = true;
  const el = document.createElement('div');
  el.className = 'toast toast-action';
  el.innerHTML = '새 버전이 준비됐습니다 <button type="button">새로고침</button>';
  el.querySelector('button').onclick = () => location.reload();
  document.getElementById('toasts').appendChild(el);
}

UI.setTheme(UI.getTheme(), false);
syncSideThemes();
UI.refreshIcons(document.body);
UI.initSheetDrag();
boot();
