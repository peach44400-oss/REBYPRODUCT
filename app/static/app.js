/* REBYPRODUCT 재고관리 프론트엔드 */
"use strict";

const $ = (id) => document.getElementById(id);
const NF = (n) => (n == null ? "—" : Number(Math.round(n * 1000) / 1000).toLocaleString("ko-KR"));
/* ── 숫자 입력칸 쉼표 표시 — 화면에만 쉼표, 코드가 읽는 .value는 항상 쉼표 없는 원본 (저장·계산·수식 45*3 그대로).
   대상: 숫자칸(.num·inputmode). 날짜·메모·운송장·포트·검색칸은 제외. innerHTML로 그려진 칸은 MutationObserver가 바로 포맷 */
const NUM_INPUT_SEL = 'input:is(.num,[inputmode="decimal"],[inputmode="numeric"]):not(.datepick,[type="date"],[type="number"],[type="checkbox"],[type="radio"],[type="file"],[type="hidden"],[type="password"],[list],[data-f="order_date"],[data-f="note"],[data-bf="note"],[data-ff="waybill"],#smtpPort)';
function numFmtText(v) {   // "1234.5" → "1,234.5" — 숫자가 아니거나(수식 등) 0으로 시작하는 코드형은 그대로
  const t = String(v ?? ""), m = t.replace(/,/g, "").match(/^(-?)(\d+)(\.\d*)?$/);
  if (!m || (m[2].length > 1 && m[2][0] === "0")) return t;
  return m[1] + m[2].replace(/\B(?=(\d{3})+$)/g, ",") + (m[3] || "");
}
const _inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
Object.defineProperty(HTMLInputElement.prototype, "value", {
  configurable: true, enumerable: true,
  get() { const v = _inputValue.get.call(this); return v.includes(",") && this.matches(NUM_INPUT_SEL) ? v.replace(/,/g, "") : v; },
  set(v) { _inputValue.set.call(this, this.matches(NUM_INPUT_SEL) ? numFmtText(v) : v); },
});
function fmtNumInputs(root) {
  const list = [...root.querySelectorAll(NUM_INPUT_SEL)];
  if (root.matches && root.matches(NUM_INPUT_SEL)) list.push(root);
  list.forEach(el => { const v = _inputValue.get.call(el), f = numFmtText(v); if (f !== v) _inputValue.set.call(el, f); });
}
new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) fmtNumInputs(n); })))
  .observe(document.documentElement, { childList: true, subtree: true });
fmtNumInputs(document);
document.addEventListener("input", e => {   // 타이핑 중 쉼표 넣기 — 커서는 같은 숫자 뒤에 유지
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || e.isComposing || !el.matches(NUM_INPUT_SEL)) return;
  const raw = _inputValue.get.call(el), next = numFmtText(raw);
  if (raw === next) return;
  const keep = raw.slice(0, el.selectionStart ?? raw.length).replace(/,/g, "").length;
  _inputValue.set.call(el, next);
  if (document.activeElement !== el) return;
  let i = 0, n = 0;
  while (i < next.length && n < keep) { if (next[i] !== ",") n++; i++; }
  el.setSelectionRange(i, i);
}, true);
const PCT = (a, b) => (b > 0 ? (a / b * 100).toFixed(1) + "%" : "—");
// 로컬 시간대 기준 YYYY-MM-DD (toISOString은 UTC라 KST에서 날짜가 밀림 — 사용 금지)
const fmtISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayISO = () => fmtISO(new Date());
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const dowOf = (iso) => DOW[new Date(iso + "T00:00:00").getDay()];

let ROLE = null, USERNAME = null, DUTY = "all", MYDUTY = new Set();   // MYDUTY = 내 담당 코드 Set
const MYSIGN = { img: "" };   // 내 사인 이미지 (발주서 서명란 — 없으면 이름 도장)
// 금액 열람 권한 — 항목별로 세분화. admin은 서버가 전체를 내려줌.
// 옛 4종(mat/prod/labor/cost)은 하위 세부 키 전체로 확장(하위호환) — 기존 사용자가 권한을 잃지 않게.
const MONEY_GROUPS = [
  { g: "자재(원부자재)", keys: [["mat_price", "자재 단가"], ["mat_amt", "자재 사용·발주 금액"]] },
  { g: "제품·생산·출고", keys: [["prod_price", "제품 단가"], ["prod_amt", "생산 금액"], ["ship_amt", "출고 금액"], ["stock_amt", "재고 금액"]] },
  { g: "인건비", keys: [["wage", "시급"], ["labor_amt", "노무비"]] },
  { g: "원가", keys: [["cost", "원가·수익성"]] },
];
const MONEY_COARSE = { mat: ["mat_price", "mat_amt"], prod: ["prod_price", "prod_amt", "ship_amt", "stock_amt"], labor: ["wage", "labor_amt"], cost: ["cost"] };
const MONEY_FINE = MONEY_GROUPS.flatMap(s => s.keys.map(k => k[0]));
const MONEY_LABELS = Object.fromEntries(MONEY_GROUPS.flatMap(s => s.keys));
let MPERM = new Set();
// 세부 키 열람 가능? admin이거나, 그 세부 키를 가졌거나, 옛 상위 키를 가진 경우(하위호환)
function canM(key) {
  if (ROLE === "admin" || MPERM.has(key)) return true;
  for (const c in MONEY_COARSE) if (MONEY_COARSE[c].includes(key) && MPERM.has(c)) return true;
  return false;
}
// 사용자의 현재 권한을 세부 키 집합으로 펼침 (옛 상위 키 → 하위 전체) — 팝업 체크 표시·저장용
function moneyExpand(perms) {
  const set = new Set();
  (perms || []).forEach(k => { if (MONEY_FINE.includes(k)) set.add(k); else if (MONEY_COARSE[k]) MONEY_COARSE[k].forEach(f => set.add(f)); });
  return set;
}
// 담당 — 사용자마다 여러 개 지정 가능. 전부 체크하면 '전체'(앞으로 담당이 늘어도 자동 포함)
const DUTY_LABELS = { production: "생산실적", shipment: "완제품 출고", usage: "자재 사용",
  staffing: "인원·가동", stock: "재고·입고", lot: "LOT 관리" };
const DUTY_KEYS = Object.keys(DUTY_LABELS);
/** 저장값('all'/'none'/'a,b') → 체크된 담당 Set */
function dutySet(duty) {
  const d = (duty || "all").trim();
  if (d === "all") return new Set(DUTY_KEYS);
  if (d === "none" || !d) return new Set();
  return new Set(d.split(",").filter(k => DUTY_KEYS.includes(k)));
}
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) {
    let m = ""; try { m = (await r.json()).detail; } catch (e) {}
    showLogin(typeof m === "string" ? m : "");
    throw new Error("unauthorized");
  }
  if (!r.ok) {
    let msg = await r.text();
    try { msg = JSON.parse(msg).detail || msg; } catch (e) { /* raw text */ }
    toast(String(msg).slice(0, 180));
    throw new Error(path);
  }
  return r.json();
}
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(t._h); t._h = setTimeout(() => (t.style.display = "none"), 2600);
}
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

/* ── 마스터 캐시 ─────────────────────── */
const M = { product: [], raw: [], sub: [], cons: [], equip: [], semi: [], partner: [], staff: [], line: [] };
// 포장 세트 (다대다) — [{name, members:[{id,name,pack_count}]}]. 한 자재가 여러 세트에 속할 수 있다.
let PACKSETS = [];
async function loadPackSets() {
  try { PACKSETS = await api("/api/packsets"); } catch (e) { PACKSETS = []; }
}
const packSetMembers = name => (PACKSETS.find(s => s.name === name) || {}).members || [];
const packSetsOf = mid => PACKSETS.filter(s => s.members.some(m => m.id === mid)).map(s => s.name);
async function loadMasters() {
  const keys = Object.keys(M);
  const res = await Promise.all(keys.map(k => api("/api/masters/" + k)));
  keys.forEach((k, i) => (M[k] = res[i]));
  // 라인 표시명: 번호 + 라인명 / 공정 (동명 라인 구분용)
  M.line.forEach((l, i) => (l.disp = `${i + 1}. ${l.name}${l.process ? " / " + l.process : ""}`));
  await loadPackSets();
  await loadAgencyRules();   // 용역 시급 규칙(시급 권한 있을 때만 내용)
  loadSchedToday();          // 오늘 수정된 스케줄 배지
}
const productById = (id) => M.product.find(p => p.id === id);   // 완제품만 (반제품은 자재)
const materialById = (id) => M.raw.concat(M.sub, M.cons || [], M.equip || [], M.semi || []).find(m => m.id === id);   // 반제품(is_semi 자재)·소모품·비품도 자재로 취급
const KIND_KO = { raw: "원재료", sub: "부재료", cons: "소모품", equip: "비품" };
const isSupKind = k => k === "cons" || k === "equip";   // 소모품·비품 = 생산 원료가 아닌 자재
const supItems = () => (M.cons || []).concat(M.equip || []).filter(c => c.status !== "중단");
const kindKo = k => KIND_KO[k] || "원재료";
async function reloadMaster(t) {
  M[t] = await api("/api/masters/" + t);
  if (t === "line")
    M.line.forEach((l, i) => (l.disp = `${i + 1}. ${l.name}${l.process ? " / " + l.process : ""}`));
  if (t === "product") { try { ANA.raw = null; } catch (e) {} }   // 분석 캐시 무효화
  if (t === "product" || t === "raw" || t === "sub") { try { COSTS = null; } catch (e) {} }   // 원가 캐시 무효화
  // 안전재고·재고를 바꾸면 사이드바 '발주 필요' 알림도 따라 갱신
  if (t === "raw" || t === "sub" || t === "cons" || t === "equip") { try { loadLowStock(); } catch (e) {} }
}

/* ── 네비게이션 ─────────────────────── */
const TITLES = { dash: "대시보드", prod: "생산 현황", workorder: "작업지시서", ship: "출고 현황", invoice: "거래명세서", recv: "미수금", salesrep: "매출 통계", pcard: "거래처 원장", postat: "발주 현황", purchrep: "매입 통계", salesorder: "수주 관리", entry: "일일 입력", entprod: "생산 입력", entship: "출고 입력", entstock: "재고·입고 입력", lot: "LOT 관리", matstat: "자재 현황", sched: "출고 스케줄", prodsched: "생산 스케줄", items: "기준정보 관리", ana: "분석", lookup: "기록 조회", memos: "특이사항", staff: "인원 관리", pnl: "손익 요약", quote: "견적 계산", pallet: "파렛트·빵상자 관리", freight: "운송 현황", samples: "샘플 생산" };
/* 표 검색(필터)은 화면·탭을 옮기면 초기화한다.
   남아 있으면 다른 화면에서 '등록된 항목이 없습니다'만 보여 데이터가 없는 것처럼 오해하게 된다.
   ※ 행 추가용 검색(qaProd 등)은 필터가 아니라 입력칸이므로 대상 아님. */
function resetSearches() {
  // [입력칸 id, 함께 비울 상태] — prodFilter·anaRotFilter는 DOM 값을 직접 읽으므로 상태 없음
  [["mFilter", () => { mFilter = ""; }],
   ["bomProdSearch", () => { BOM.q = ""; }],
   ["lotFilter", () => { LOT.q = ""; }],
   ["shipHistFilter", () => { LOT.shipQ = ""; }],
   ["dispHistFilter", () => { LOT.dispQ = ""; }],
   ["shipFilter", () => { SHIP.q = ""; }],
   ["staffFilter", () => { STAFF.q = ""; }],
   ["postFilter", () => { POSTAT.q = ""; }],
   ["prodFilter", null], ["anaRotFilter", null],
  ].forEach(([id, clear]) => {
    const el = $(id);
    if (el) el.value = "";
    if (clear) clear();
  });
}
let _navBypass = false;
/* 일일 입력은 화면 1개(scr-entry)를 메뉴 3개가 나눠 씀 — 생산 입력 / 출고 입력 / 재고·입고 입력 (각자 자기 항목만 저장) */
const ENTRY_SCR = { entprod: "prod", entship: "ship", entstock: "stock" };
function entryNavBtn(tab) { return document.querySelector(`#nav button[data-scr="ent${tab || entryTab}"]`); }
$("nav").addEventListener("click", e => {
  const b = e.target.closest("button[data-scr]"); if (!b) return;
  // 일일 입력에서 저장 안 한 변경이 있으면, 다른 화면(다른 입력 메뉴 포함)으로 넘어가기 전에 확인
  const curScr = document.querySelector(".screen.on")?.id;
  if (!_navBypass && curScr === "scr-entry" && ENTRY_SCR[b.dataset.scr] !== entryTab && E.dirty) {
    openLeaveGuard(b.dataset.scr);
    return;
  }
  // 출고/생산 스케줄에서 저장 안 한 변경이 있으면, 다른 화면(또는 다른 종류)로 넘어가기 전에 확인
  const _schedSelf = SCHED.kind === "prod" ? "prodsched" : "sched";
  if (!_navBypass && curScr === "scr-sched" && b.dataset.scr !== _schedSelf && SCHED.dirty) {
    _schedGuard(() => navGoScr(b.dataset.scr));
    return;
  }
  _navBypass = false;
  document.querySelectorAll("#nav button").forEach(x => x.classList.toggle("on", x === b));
  navEnsureGroupOpen(b.dataset.scr);
  const scrId = ENTRY_SCR[b.dataset.scr] ? "entry" : b.dataset.scr;
  if (ENTRY_SCR[b.dataset.scr]) { entryTab = ENTRY_SCR[b.dataset.scr]; renderEntryTabs(); }
  document.querySelectorAll(".screen").forEach(s => s.classList.toggle("on", s.id === "scr-" + scrId));
  $("scrTitle").textContent = TITLES[b.dataset.scr];
  resetSearches();
  const fn = { dash: loadDash, prod: loadProd, ship: loadShip, entprod: openEntry, entship: openEntry, entstock: openEntry, lot: loadLot, items: renderMasters, ana: loadAna, lookup: () => lkCal.render(),
    postat: loadPoStat, memos: loadMemos, matstat: loadMatStatus, sched: () => { SCHED.kind = "ship"; _schedApplyKindUI(); loadSchedule(); }, prodsched: () => loadProdSched(), invoice: loadInvoice, recv: loadReceivables, salesorder: loadSalesOrders, pcard: loadPCard, pnl: loadPnl, quote: loadQuote, pallet: loadPallet, workorder: loadWorkorder, salesrep: loadSalesRep, purchrep: loadPurchRep, freight: loadFreightRep, samples: loadSamples,
    staff: () => { STAFF.mode = "d"; STAFF.date = todayISO();   // 진입 시 항상 일별·오늘로 초기화
      document.querySelectorAll("#staffTabs button").forEach(x => x.classList.toggle("on", x.dataset.sh === "d"));
      loadStaff(); } }[b.dataset.scr];
  if (fn) fn();
});
// 화면 내 버튼(예: 대시보드 배너)에서 다른 화면으로 이동
document.addEventListener("click", e => {
  const g = e.target.closest("[data-goscr]"); if (!g) return;
  const nb = document.querySelector(`#nav button[data-scr="${g.dataset.goscr}"]`);
  if (nb) nb.click();
});
// ── 사이드 메뉴 그룹 접기/펼치기 (타이틀 클릭 → 하위 메뉴 표시) ───────────
const NAVGRP_KEY = "navOpenGrps";
function navOpenSet() {
  try { return new Set(JSON.parse(localStorage.getItem(NAVGRP_KEY) || "[]")); } catch (e) { return new Set(); }
}
function navSaveSet(set) { try { localStorage.setItem(NAVGRP_KEY, JSON.stringify([...set])); } catch (e) {} }
function applyNavGroups() {
  const open = navOpenSet();
  document.querySelectorAll('#nav .nav-sep[data-grp]').forEach(sep => {
    const key = sep.dataset.grp, on = open.has(key);
    const grp = document.querySelector(`#nav .nav-grp[data-grp="${key}"]`);
    sep.classList.toggle("collapsed", !on);
    if (grp) grp.classList.toggle("collapsed", !on);
  });
}
function navToggleGroup(key) {
  const open = navOpenSet();
  open.has(key) ? open.delete(key) : open.add(key);
  navSaveSet(open); applyNavGroups();
}
function navEnsureGroupOpen(scr) {
  const btn = document.querySelector(`#nav button[data-scr="${scr}"]`);
  if (!btn) return;
  const grp = btn.closest(".nav-grp");
  if (grp) { const open = navOpenSet(); if (!open.has(grp.dataset.grp)) { open.add(grp.dataset.grp); navSaveSet(open); applyNavGroups(); } }
  // 하위 그룹도 열어줌 (여러 단계면 바깥쪽까지 모두)
  const so = navSubOpenSet(); let added = false;
  for (let sub = btn.closest(".nav-subgrp"); sub; sub = sub.parentElement.closest(".nav-subgrp"))
    if (!so.has(sub.dataset.subgrp)) { so.add(sub.dataset.subgrp); added = true; }
  if (added) { navSubSaveSet(so); applyNavSub(); }
}
// 하위 그룹(nav-subsep/nav-subgrp) 접기·펼치기 — 상위 그룹과 별도 저장
const NAVSUB_KEY = "navOpenSub";
function navSubOpenSet() { try { return new Set(JSON.parse(localStorage.getItem(NAVSUB_KEY) || "[]")); } catch (e) { return new Set(); } }
function navSubSaveSet(set) { try { localStorage.setItem(NAVSUB_KEY, JSON.stringify([...set])); } catch (e) {} }
function applyNavSub() {
  const open = navSubOpenSet();
  document.querySelectorAll('#nav .nav-subsep[data-subgrp]').forEach(sep => {
    const key = sep.dataset.subgrp, on = open.has(key);
    const grp = document.querySelector(`#nav .nav-subgrp[data-subgrp="${key}"]`);
    sep.classList.toggle("collapsed", !on);
    if (grp) grp.classList.toggle("collapsed", !on);
  });
}
$("nav").addEventListener("click", e => {
  if ($("nav").classList.contains("pinopen")) return;   // 상시 펼침 모드에선 접기 무시
  const sub = e.target.closest(".nav-subsep[data-subgrp]");
  if (sub) { const o = navSubOpenSet(); o.has(sub.dataset.subgrp) ? o.delete(sub.dataset.subgrp) : o.add(sub.dataset.subgrp); navSubSaveSet(o); applyNavSub(); return; }
  const sep = e.target.closest(".nav-sep[data-grp]");
  if (sep) navToggleGroup(sep.dataset.grp);
});
// 상시 펼침 ↔ 접기 모드 (사용자별 저장)
const NAVPIN_KEY = "navPinOpen";
function navPinned() { try { return localStorage.getItem(NAVPIN_KEY) === "1"; } catch (e) { return false; } }
function applyNavPin() {
  const pin = navPinned();
  $("nav").classList.toggle("pinopen", pin);
  const lbl = $("navModeToggle") && $("navModeToggle").querySelector("span");
  if (lbl) lbl.textContent = pin ? "그룹별로 접기" : "메뉴 모두 펼치기";
  if (!pin) applyNavGroups();
}
if ($("navModeToggle")) $("navModeToggle").addEventListener("click", () => {
  try { localStorage.setItem(NAVPIN_KEY, navPinned() ? "0" : "1"); } catch (e) {}
  applyNavPin();
});
applyNavGroups();
applyNavSub();
applyNavPin();
// 일일 입력 이탈 가드 — 저장 안 한 변경이 있을 때 [저장하고 이동]/[저장 안 함]/[취소]
function navGoScr(scr) { _navBypass = true; document.querySelector(`#nav button[data-scr="${scr}"]`).click(); }
async function saveEntryDirect() {   // 현재 탭 저장(요약 모달 없이) → 성공 시 true
  const build = { stock: buildStockBody, ship: buildShipBody }[entryTab] || buildProdBody;
  const label = ENTRY_TAB_LABEL[entryTab] || "생산 입력";
  const body = build();
  if (!body) return false;   // 검증 실패 — 그대로 머무름
  await saveDayBody(body, label);
  return !E.dirty;           // 저장 성공 시 loadDay가 E.dirty=false로 만듦
}
function openLeaveGuard(scr) {
  const msg = $("leaveGuardMsg"); if (msg) msg.textContent = `${ENTRY_TAB_LABEL[entryTab] || "일일 입력"}에 저장하지 않은 내용이 있습니다. 저장하고 이동할까요?`;
  $("leaveGuardOverlay").classList.add("on");
  $("leaveSaveGo").onclick = async () => {
    $("leaveGuardOverlay").classList.remove("on");
    if (await saveEntryDirect()) navGoScr(scr);
  };
  $("leaveDiscard").onclick = () => { $("leaveGuardOverlay").classList.remove("on"); E.dirty = false; navGoScr(scr); };
  $("leaveCancel").onclick = () => $("leaveGuardOverlay").classList.remove("on");
}

/* ── Chart.js 설정 (수불부 대시보드 방식, 로컬 번들) ── */
Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
Chart.defaults.font.size = 11.5;
Chart.defaults.color = "#75726C";
Chart.defaults.borderColor = "#ECEAE5";
Chart.defaults.plugins.tooltip.backgroundColor = "#121212";
Chart.defaults.plugins.tooltip.padding = 10;
Chart.defaults.plugins.tooltip.cornerRadius = 8;
Chart.defaults.plugins.tooltip.boxPadding = 4;
Chart.defaults.plugins.legend.display = false;

const CHARTS = {};
function mkChart(el, cfg) {
  if (CHARTS[el.id]) CHARTS[el.id].destroy();
  CHARTS[el.id] = new Chart(el, cfg);
  return CHARTS[el.id];
}
const AXIS_FMT = v => Math.abs(v) >= 10000
  ? (v / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "만"
  : v.toLocaleString("ko-KR");
function zoomOpts(on) {
  if (!on || !window.ChartZoom && !Chart.registry.plugins.get("zoom")) return undefined;
  return { zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: "x" },
           pan: { enabled: true, mode: "x", modifierKey: null } };
}
function baseOptions(cfg, nSets) {
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 350 },
    interaction: { mode: "index", intersect: false },
    onClick: (ev, els, chart) => {
      if (!cfg.onClick) return;
      const p = chart.getElementsAtEventForMode(ev, "index", { intersect: false }, true);
      if (p.length) cfg.onClick(p[0].index);
    },
    plugins: {
      legend: { display: nSets > 1, position: "top", align: "end",
        labels: { boxWidth: 10, boxHeight: 10, borderRadius: 2, useBorderRadius: true } },
      tooltip: { callbacks: { label: c =>
        ` ${c.dataset.label || ""} ${Number(c.parsed.y).toLocaleString("ko-KR")}` } },
      zoom: zoomOpts(cfg.zoom),
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 16, maxRotation: 0 } },
      y: { beginAtZero: true, border: { display: false },
           ticks: { maxTicksLimit: 5, callback: v => (cfg.fmtAxis || AXIS_FMT)(v) } },
    },
  };
}

/* 막대 차트 (스택 + 계획 점선) — 기존 시그니처 유지 */
function barChart(el, cfg) {
  const stacked = cfg.series.length > 1;
  const datasets = cfg.series.map(s => ({
    type: "bar", label: s.name || "수량", data: s.values,
    backgroundColor: s.color, borderRadius: 5, maxBarThickness: 34,
    stack: stacked ? "s" : undefined,
  }));
  if (cfg.plan && cfg.plan.some(v => v > 0)) {
    datasets.push({ type: "line", label: "계획", data: cfg.plan, borderColor: "#C2372C",
      borderDash: [5, 4], borderWidth: 1.8, pointRadius: 0, stepped: "middle" });
  }
  const options = baseOptions(cfg, datasets.length);
  options.scales.x.stacked = stacked;
  options.scales.y.stacked = stacked;
  return mkChart(el, { data: { labels: cfg.labels, datasets }, options });
}

/* 선 차트 — 기존 시그니처 유지 (dash/fill 지원) */
function lineChart(el, cfg) {
  const datasets = cfg.series.map(s => ({
    type: "line", label: s.name || "", data: s.values,
    borderColor: s.color, borderWidth: 2, tension: 0.25,
    backgroundColor: s.fill || "transparent", fill: !!s.fill,
    borderDash: s.dash ? s.dash.split(" ").map(Number) : undefined,
    pointRadius: cfg.labels.length > 40 ? 0 : 2.5,
    pointHoverRadius: 4.5, pointBackgroundColor: s.color,
  }));
  return mkChart(el, { data: { labels: cfg.labels, datasets },
    options: baseOptions(cfg, datasets.length) });
}

/* ── 달력 컴포넌트 ───────────────────── */
function Calendar(prefix, onPick, src) {
  const self = {
    ym: todayISO().slice(0, 7), sel: null, dates: new Set(),
    async render() {
      const data = await api("/api/calendar?ym=" + self.ym + (src ? "&src=" + src : ""));
      self.dates = new Set(data.dates);
      const [y, m] = self.ym.split("-").map(Number);
      $(prefix + "Lbl").textContent = `${y}년 ${m}월`;
      const first = new Date(y, m - 1, 1).getDay();
      const nd = new Date(y, m, 0).getDate();
      const today = todayISO();
      let h = "";
      for (let i = 0; i < first; i++) h += "<span></span>";
      for (let d = 1; d <= nd; d++) {
        const iso = `${self.ym}-${String(d).padStart(2, "0")}`;
        const cls = [
          self.dates.has(iso) ? "has" : "",
          iso === today ? "today" : "",
          iso === self.sel ? "sel" : "",
          iso > today && !self.dates.has(iso) ? "off" : "",
        ].filter(Boolean).join(" ");
        h += `<button class="${cls}" data-d="${iso}">${d}</button>`;
      }
      $(prefix + "Days").innerHTML = h;
    },
    move(k) {
      const [y, m] = self.ym.split("-").map(Number);
      const d = new Date(y, m - 1 + k, 1);
      self.ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      self.render();
    },
  };
  $(prefix + "Prev").onclick = () => self.move(-1);
  $(prefix + "Next").onclick = () => self.move(1);
  $(prefix + "Days").addEventListener("click", e => {
    const b = e.target.closest("button[data-d]"); if (!b) return;
    self.sel = b.dataset.d; self.render(); onPick(b.dataset.d);
  });
  return self;
}

/* ── 공용 날짜 선택 달력 ─────────────────
   어느 화면이든 class "datepick" 입력을 클릭하면 같은 달력 팝업이 뜬다.
   값(YYYY-MM-DD)은 input.value에 그대로 넣고 input·change 이벤트를 발생시켜
   기존 로직(wireEntryTable·검색 재실행 등)과 연동된다. */
const DP_DOW = ["일", "월", "화", "수", "목", "금", "토"];
let dpPop = null, dpTarget = null, dpYM = null;
function dpEnsure() {
  if (dpPop) return;
  dpPop = document.createElement("div");
  dpPop.id = "dpPop"; dpPop.className = "dp-pop";
  document.body.appendChild(dpPop);
}
function dpValidISO(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : ""; }
let dpDots = false, dpDotSet = new Set(), dpDotYM = null, dpDotSrc = "";   // data-dots 입력만 달력에 데이터 점 표시
async function dpRefresh() {
  if (dpDots && dpDotYM !== dpYM) {
    try {
      const d = await api("/api/calendar?ym=" + dpYM + (dpDotSrc ? "&src=" + encodeURIComponent(dpDotSrc) : ""));
      dpDotSet = new Set(d.dates); dpDotYM = dpYM;
    } catch (e) { dpDotSet = new Set(); }
  }
  dpRender();
}
function dpOpen(input) {
  dpEnsure();
  dpTarget = input;
  dpDots = input.dataset.dots !== undefined;   // 이 입력이 데이터 점 표시를 원하는지
  dpDotSrc = input.dataset.dotsSrc || "";      // 점 종류(예: matstat=자재 만료·활동일)
  dpDotYM = null; dpDotSet = new Set();
  const cur = dpValidISO(input.value) || todayISO();
  dpYM = cur.slice(0, 7);
  dpRefresh();
  const r = input.getBoundingClientRect();
  const w = 304, h = 360;
  let left = r.left, top = r.bottom + 4;
  if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);   // 아래 공간 부족 시 위로
  dpPop.style.left = Math.max(8, left) + "px";
  dpPop.style.top = top + "px";
  dpPop.classList.add("on");
}
function dpRender() {
  const sel = dpValidISO(dpTarget && dpTarget.value);
  const [y, m] = dpYM.split("-").map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const nd = new Date(y, m, 0).getDate();
  const today = todayISO();
  let h = `<div class="dp-head">
      <button data-dpnav="-12" type="button" title="1년 전">«</button>
      <button data-dpnav="-1" type="button" title="1개월 전">◀</button>
      <span>${y}년 ${m}월</span>
      <button data-dpnav="1" type="button" title="1개월 후">▶</button>
      <button data-dpnav="12" type="button" title="1년 후">»</button></div>
    <div class="dp-dow">${DP_DOW.map(d => `<span>${d}</span>`).join("")}</div><div class="dp-days">`;
  for (let i = 0; i < first; i++) h += "<span></span>";
  for (let d = 1; d <= nd; d++) {
    const iso = `${dpYM}-${String(d).padStart(2, "0")}`;
    const cls = [iso === sel ? "sel" : "", iso === today ? "today" : "",
      dpDots && dpDotSet.has(iso) ? "has" : ""].filter(Boolean).join(" ");
    h += `<button type="button" class="${cls}" data-dpd="${iso}">${d}</button>`;
  }
  h += `</div><div class="dp-foot"><button type="button" data-dpd="${today}">오늘</button>
    <button type="button" data-dpclear>지움</button></div>`;
  dpPop.innerHTML = h;
}
function dpSet(v) {
  if (dpTarget) {
    dpTarget.value = v;
    dpTarget.dispatchEvent(new Event("input", { bubbles: true }));
    dpTarget.dispatchEvent(new Event("change", { bubbles: true }));
  }
  dpClose();
}
function dpClose() { if (dpPop) dpPop.classList.remove("on"); dpTarget = null; }
document.addEventListener("click", e => {
  const inp = e.target.closest("input.datepick");
  if (inp) { dpOpen(inp); e.stopPropagation(); return; }
  if (dpPop && e.target.closest("#dpPop")) {
    const nav = e.target.closest("[data-dpnav]");
    if (nav) {
      const [y, m] = dpYM.split("-").map(Number);
      const d = new Date(y, m - 1 + Number(nav.dataset.dpnav), 1);
      dpYM = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      dpRefresh(); return;
    }
    const day = e.target.closest("[data-dpd]");
    if (day) { dpSet(day.dataset.dpd); return; }
    if (e.target.closest("[data-dpclear]")) { dpSet(""); return; }
    return;
  }
  dpClose();
});
window.addEventListener("resize", dpClose);

/* ══ 대시보드 ══════════════════════════ */
const DONUT_PALETTE = ["#8B5E34", "#C4841D", "#3E7A50", "#5B7C99", "#B0ADA6", "#C2372C", "#9C6644", "#7A9E7E", "#D4A24C", "#6B7280"];
// 대시보드 '자재 유통기한 만료·임박' 카드 — 미처리 만료 액션(확정 폐기 / 확인)
let DASH_MAT_ALERTS = [];
$("matExpList").addEventListener("click", async e => {
  const dz = e.target.closest("[data-medispose]");
  if (dz) {
    const r = (DASH_MAT_ALERTS || []).find(x => x.id === +dz.dataset.medispose);
    if (!r || !(r.onhand_expired > 0)) return;
    openDisposeModal({ mid: r.id, name: r.name, unit: r.unit || "", expired: r.onhand_expired,
      expiry: r.expiry || "", onReload: () => loadDash() });
    return;
  }
  const ak = e.target.closest("[data-meack]");
  if (ak) {
    const [mid, expiry] = ak.dataset.meack.split("|");
    const r = (DASH_MAT_ALERTS || []).find(x => x.id === +mid && x.expiry === expiry);
    if (!confirm(`'${r ? r.name : ""}' 유통기한 ${expiry} 만료분을 '확인함'으로 내릴까요?\n이미 생산에 소진돼 폐기할 재고가 없는 경우에만 사용하세요.`)) return;
    try {
      await api("/api/matexpiryack", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ material_id: +mid, expiry }) });
      toast("확인 처리되었습니다"); loadDash();
    } catch (e) { /* api 토스트 */ }
  }
});
async function loadDash() {
  const d = await api("/api/dashboard");
  const k = d.kpi;
  const lowTotal = k.low_raw + k.low_sub;
  const canLaborAmt = canM("labor_amt");   // 노무비 열람 (가동률 카드 노무비 — 서버 미마스킹분)

  // ── 1) 오늘 입력 상태 배너
  const dow = dowOf(d.today);
  if (d.today_entered) {
    $("dashTodayBanner").innerHTML = `<div class="today-banner done">
      <span class="tb-emo">✅</span>
      <div class="tb-txt"><b>오늘 (${d.today.slice(5)}, ${dow}) 입력 완료</b>
        <div class="tb-sub">오늘 생산 기록이 등록되어 있습니다</div></div>
      <button class="btn sm" data-goscr="entprod">생산 입력 열기</button></div>`;
  } else {
    const lastTxt = d.last_day ? `마지막 입력 ${d.last_day.slice(5)} (${dowOf(d.last_day)})` : "아직 입력 기록이 없습니다";
    $("dashTodayBanner").innerHTML = `<div class="today-banner wait">
      <span class="tb-emo">📝</span>
      <div class="tb-txt"><b>오늘 (${d.today.slice(5)}, ${dow}) 아직 입력 전이에요</b>
        <div class="tb-sub">${lastTxt}</div></div>
      <button class="btn primary sm" data-goscr="entprod">＋ 오늘 입력하기</button></div>`;
  }

  // ── KPI 그리드 (2·3) 달성률·불량률·완제품재고 + (4) 금액(admin) + (6) 가동률
  const a = d.ach, good = a.prod - a.defect;
  const rate = a.plan > 0 ? Math.round(a.prod / a.plan * 100) : null;
  const dRate = a.prod > 0 ? (a.defect / a.prod * 100) : 0;
  const util = d.util;
  const kpis = [];
  kpis.push(`<div class="kpi ${lowTotal ? "alert" : ""}"><div class="lbl"><span class="ki">📦</span>부족 자재</div>
    <div class="val num">${NF(lowTotal)}<small>종</small></div>
    <div class="delta">원재료 ${k.low_raw} · 부재료 ${k.low_sub}</div></div>`);
  kpis.push(`<div class="kpi"><div class="lbl"><span class="ki">🍩</span>최근 기록일 생산</div>
    <div class="val num">${NF(k.last_prod)}<small>개</small></div>
    <div class="delta num">${d.lastday.date || "—"}</div></div>`);
  kpis.push(`<div class="kpi"><div class="lbl"><span class="ki">🚚</span>최근 기록일 출고</div>
    <div class="val num">${NF(k.last_ship)}<small>개</small></div>
    <div class="delta">${d.lastday.ship.length}건</div></div>`);
  kpis.push(`<div class="kpi ${rate != null && rate < 100 ? "warn-kpi" : (rate != null ? "ok-kpi" : "")}" title="달성률 = 생산 ${NF(a.prod)} ÷ 계획 ${NF(a.plan)} · 불량률 = 불량 ${NF(a.defect)} ÷ 생산 ${NF(a.prod)}"><div class="lbl"><span class="ki">🎯</span>달성률 <span class="sub" style="font-weight:500">최근일</span></div>
    <div class="val num">${rate != null ? rate + "<small>%</small>" : "—"}</div>
    <div class="delta">양품 ${NF(good)} · 불량률 ${dRate.toFixed(1)}%</div></div>`);
  kpis.push(`<div class="kpi ${d.prod_low_cnt ? "warn-kpi" : ""}"><div class="lbl"><span class="ki">🏭</span>완제품 재고</div>
    <div class="val num">${NF(Math.round(d.prod_stock_qty))}<small>개</small></div>
    <div class="delta">${d.prod_low_cnt ? "부족 " + d.prod_low_cnt + "종" : "안전재고 이상"}${d.prod_stock_amt != null ? " · ₩" + NF(Math.round(d.prod_stock_amt)) : ""}</div></div>`);
  // 금액 카드 — 항목별 권한에 따라 서버가 null로 내려준 값은 빼고 표시
  if (d.money && d.money.prod != null) {
    kpis.push(`<div class="kpi"><div class="lbl"><span class="ki">💰</span>이번달 생산금액 <span class="sub" style="font-weight:500">${d.money.label}</span></div>
      <div class="val num">₩${NF(Math.round(d.money.prod))}</div>
      <div class="delta">${d.money.ship != null ? "출고금액 ₩" + NF(Math.round(d.money.ship)) : ""}</div></div>`);
  }
  if (d.money && (d.money.buy != null || d.month_labor != null)) {
    // 이번달 매입·노무비 요약 (매입액 = 발주 입고 + 일일 입고 단가 입력분 · 노무비는 권한 있을 때만)
    kpis.push(`<div class="kpi"><div class="lbl"><span class="ki">🧾</span>이번달 매입·노무 <span class="sub" style="font-weight:500">${d.money.label}</span></div>
      <div class="val num">${d.money.buy != null ? "₩" + NF(Math.round(d.money.buy)) : "—"}</div>
      <div class="delta">매입액${d.month_labor != null ? ` · 노무비 ₩${NF(d.month_labor)}` : ""}</div></div>`);
  }
  kpis.push(`<div class="kpi" title="가동률 = 실가동 시간 합 ÷ 정상가동 시간 합 (물리 라인 기준 · 공정은 대표 라인으로 묶어 최대값)"><div class="lbl"><span class="ki">👷</span>가동률 <span class="sub" style="font-weight:500">최근일</span></div>
    <div class="val num">${util.rate != null ? util.rate + "<small>%</small>" : "—"}</div>
    <div class="delta">투입 ${NF(util.headcount)}명 · ${util.lines}라인${canLaborAmt && util.labor != null ? " · 노무비 ₩" + NF(Math.round(util.labor)) : ""}</div></div>`);
  kpis.push(`<div class="kpi"><div class="lbl"><span class="ki">🗓️</span>누적 기록</div>
    <div class="val num">${NF(k.days)}<small>일</small></div>
    <div class="delta">활성 제품 ${k.products}종</div></div>`);
  $("dashKpis").innerHTML = kpis.join("");

  // ── 8) 이번주 생산 TOP 제품 (썸네일 랭킹)
  $("topLbl").textContent = d.week ? `${d.week[0].slice(5)} ~ ${d.week[1].slice(5)}` : "";
  const maxTop = Math.max(1, ...(d.top_prod || []).map(r => r.qty));
  const medals = ["🥇", "🥈", "🥉"];
  $("dashTop").innerHTML = (d.top_prod && d.top_prod.length) ? d.top_prod.map((r, i) => `
    <div class="rank-row">
      <span class="rk ${i < 3 ? "top" : ""}">${medals[i] || (i + 1)}</span>
      ${r.image ? `<img class="rthumb" src="/image/${encodeURIComponent(r.image)}">`
        : `<span class="rthumb ph">🍞</span>`}
      <div style="flex:1; min-width:0">
        <div class="rname">${esc(r.name)}</div>
        <div class="rbar" style="width:${Math.max(6, Math.round(r.qty / maxTop * 100))}%"></div>
      </div>
      <span class="rqty num">${NF(r.qty)}개</span>
    </div>`).join("") : '<div class="auto">이번주 생산 기록이 없습니다</div>';

  const cnt = $("navLowCnt");
  cnt.style.display = lowTotal ? "" : "none"; cnt.textContent = lowTotal;
  // LOT 관리 배지 = 임박(≤7일)+만료 LOT 수 (대시보드 로드 시에도 갱신)
  const lw = d.lot_warn || 0;
  $("navLotCnt").style.display = lw > 0 ? "" : "none"; $("navLotCnt").textContent = lw;

  // ── 미수 알림 (출고 금액 권한자만) + 납기 지난 주문
  {
    const rb = d.receivables, ov = d.overdue_orders || [];
    const nrc = $("navRecvCnt");
    if (nrc) { const n = rb ? rb.count : 0; nrc.style.display = n > 0 ? "" : "none"; nrc.textContent = n; }
    const box = $("dashRecvAlert");
    if (box) {
      let html = "";
      if (rb && rb.count > 0) {
        const top = rb.top.map(p => `<button class="chip" data-goscr="recv" style="cursor:pointer; background:#fdecea; color:#c0392b; border:0;" title="미수금 화면으로">${esc(p.name)} ₩${NF(p.balance)}</button>`).join(" ");
        html += `<div class="alert-banner recv"><div class="ab-head">
          <span>💰 <b>미수 거래처 ${rb.count}곳</b> · 미수 합계 <b>₩${NF(rb.total)}</b></span>
          <button class="btn ghost sm" data-goscr="recv">미수금 관리 →</button></div>
          <div class="ab-body">${top}</div></div>`;
      }
      if (ov.length) {
        const items = ov.map(o => `<div class="feed-item">
          <span>⏰ <b>${esc(o.partner)}</b> <span class="auto" style="font-size:11.5px">납기 ${esc(o.due.slice(5))} 지남 — ${esc(o.summary) || "—"}</span></span>
          <button class="btn ghost sm" data-goscr="salesorder">주문 보기</button></div>`).join("");
        html += `<div class="alert-banner overdue"><div class="ab-head"><span>📦 <b>납기 지난 미완료 주문 ${ov.length}건</b></span></div>
          <div class="ab-body">${items}</div></div>`;
      }
      box.innerHTML = html;
    }
  }

  const labels = d.trend.map(r => r.date.slice(5).replace("-", "/"));
  lineChart($("dashTrend"), {
    labels,
    series: [
      { name: "생산", values: d.trend.map(r => r.prod), color: "#121212", fill: "rgba(18,18,18,.06)" },
      { name: "출고", values: d.trend.map(r => r.ship), color: "#B0ADA6" },
    ],
    zoom: true,
    onClick: i => { $("dashTrendD").innerHTML =
      `<b>${d.trend[i].date} (${dowOf(d.trend[i].date)})</b> — 생산 <b>${NF(d.trend[i].prod)}개</b> · 출고 <b>${NF(d.trend[i].ship)}개</b>`; },
  });

  $("lowBody").innerHTML = d.low.length ? d.low.map(r => `
    <tr><td><b>${esc(r.name)}</b></td>
      <td><span class="chip cat">${kindKo(r.kind)}</span></td>
      <td class="r" style="color:var(--crit); font-weight:700">${NF(r.stock)} ${esc(r.unit)}</td>
      <td class="r">${r.safety_stock > 0 ? NF(r.safety_stock) : '<span class="auto">미설정</span>'}</td>
      <td>${esc(r.order_date) || "—"}</td><td class="auto">${r.date}</td></tr>`).join("")
    : `<tr><td colspan="6" class="auto">부족 자재가 없습니다. 안전재고는 기준정보에서 설정합니다.</td></tr>`;

  // 자재 유통기한 — ①미처리 만료(최근 지났는데 폐기·확인 안 됨, 소진돼도 계속) ②임박. 폐기 전까지 상시 노출.
  const alerts = d.mat_alerts || [], soonL = d.mat_soon_list || [];
  DASH_MAT_ALERTS = alerts;
  const canStock = typeof MYDUTY !== "undefined" && MYDUTY.has && MYDUTY.has("stock");
  const meCard = $("matExpCard");
  if (meCard) {
    meCard.style.display = (alerts.length || soonL.length) ? "" : "none";
    $("matExpLbl").textContent = (alerts.length ? `미처리 만료 ${alerts.length}종` : "")
      + (alerts.length && soonL.length ? " · " : "") + (soonL.length ? `임박 ${soonL.length}종` : "");
    const aHtml = alerts.map(r => {
      const badge = r.onhand_expired > 0
        ? `<span class="chip crit">만료 ${NF(r.onhand_expired)}${esc(r.unit)}</span>`
        : `<span class="chip" style="background:#fde8e8; color:#c0392b;" title="이미 생산에 소진됨 — 폐기할 재고가 없습니다. 확인만 하세요">소진됨·미폐기</span>`;
      const act = canStock ? (r.onhand_expired > 0
        ? ` <button class="btn ghost sm" data-medispose="${r.id}" style="color:#c0392b; border-color:#c0392b; padding:0 7px;">확정 폐기</button>`
        : ` <button class="btn ghost sm" data-meack="${r.id}|${esc(r.expiry)}" style="padding:0 7px;" title="이미 소진돼 폐기 불가 — 확인함으로 내림">확인</button>`) : "";
      return `<div class="feed-item"><span>⚠️ <b>${esc(r.name)}</b>
        <span class="auto" style="font-size:11.5px"> 소비 ${esc(r.expiry.slice(5))} 지남</span></span>
        <span style="white-space:nowrap;">${badge}${act}</span></div>`;
    }).join("");
    const sHtml = soonL.map(r => `<div class="feed-item"><span>⏰ <b>${esc(r.name)}</b>
      <span class="auto" style="font-size:11.5px"> 소비 ${esc(r.expiry.slice(5))}</span></span>
      <span class="q num" style="color:${r.days_left <= 3 ? "var(--crit)" : "#B45309"}">D-${r.days_left}</span></div>`).join("");
    $("matExpList").innerHTML = aHtml + sHtml;
  }
  const mc = $("navMatCnt");
  if (mc) { const n = (d.mat_expired || 0) + lowTotal; mc.style.display = n > 0 ? "" : "none"; mc.textContent = n; }

  $("expLbl").textContent = (d.lot_expired ? `만료 ${d.lot_expired} · ` : "") + (d.lot_date ? `${d.lot_date} 기준` : "");
  $("expList").innerHTML = d.expiry.length ? d.expiry.map(r => {
    const expired = r.days_left != null && r.days_left < 0;
    const urgent = r.days_left != null && r.days_left <= 7;
    const badge = expired
      ? `<span class="chip crit">만료 D+${Math.abs(r.days_left)}</span>`
      : `<span class="q num" style="color:${urgent ? "var(--crit)" : "var(--ink)"}">${NF(r.qty)}개 · D-${r.days_left}</span>`;
    return `<div class="feed-item"><span>${expired ? "⚠️ " : ""}<b>${esc(r.name)}</b>
      <span class="auto" style="font-size:11.5px"> ${r.made_date ? "생산 " + r.made_date.slice(5) : ""} · 소비 ${r.expiry.slice(5)}${expired ? " · " + NF(r.qty) + "개" : ""}</span></span>
      ${badge}</div>`;
  }).join("") : '<div class="auto">소비기한 데이터 없음</div>';

  // ── 5) 거래처별 출고 비중 (도넛)
  const sp = d.ship_partner || [];
  $("partnerLbl").textContent = d.month_label ? `${d.month_label} 기준` : "";
  if (sp.length) {
    const top = sp.slice(0, 9);
    const etcQty = sp.slice(9).reduce((s, r) => s + r.qty, 0);
    if (etcQty > 0) top.push({ partner: "기타", qty: etcQty });
    const totQ = top.reduce((s, r) => s + r.qty, 0) || 1;
    mkChart($("dashPartner"), {
      type: "doughnut",
      data: { labels: top.map(r => r.partner), datasets: [{ data: top.map(r => r.qty),
        backgroundColor: top.map((_, i) => DONUT_PALETTE[i % DONUT_PALETTE.length]),
        borderColor: "#fff", borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: "60%",
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.label}: ${NF(c.parsed)}개 (${Math.round(c.parsed / totQ * 100)}%)` } } } },
    });
    $("dashPartnerLeg").innerHTML = top.map((r, i) => `<div class="dl-row">
      <span class="dl-dot" style="background:${DONUT_PALETTE[i % DONUT_PALETTE.length]}"></span>
      <span class="dl-name">${esc(r.partner)}</span>
      <span class="dl-val num">${NF(r.qty)}개 · ${Math.round(r.qty / totQ * 100)}%</span></div>`).join("");
  } else {
    if (CHARTS.dashPartner) { CHARTS.dashPartner.destroy(); delete CHARTS.dashPartner; }
    $("dashPartnerLeg").innerHTML = '<div class="auto">이번달 출고 기록이 없습니다</div>';
  }

  // ── 3) 완제품 재고 부족
  $("prodLowLbl").textContent = d.prod_low.length ? `${d.prod_low.length}종` : "";
  $("dashProdLow").innerHTML = d.prod_low.length ? d.prod_low.map(r => `
    <div class="plow-row">
      ${r.image ? `<img class="pthumb" src="/image/${encodeURIComponent(r.image)}">`
        : `<span class="pthumb ph">🍞</span>`}
      <span class="pname">${esc(r.name)}</span>
      <span class="pst num">${NF(Math.round(r.stock))}개</span>
      <span class="psafe num">/ 안전 ${NF(r.safety)}</span>
    </div>`).join("") : '<div class="auto">안전재고 미달 완제품이 없습니다. (안전재고는 기준정보 제품에서 설정)</div>';

  $("lastdayLbl").textContent = d.lastday.date ? `${d.lastday.date} (${dowOf(d.lastday.date)})` : "";
  const feed = [];
  d.lastday.prod.slice(0, 6).forEach(r => feed.push(
    `<div class="feed-item"><span><b>${esc(r.name)}</b> 생산</span><span class="q in num">+${NF(r.prod_qty)}</span></div>`));
  d.lastday.ship.slice(0, 6).forEach(r => feed.push(
    `<div class="feed-item"><span><b>${esc(r.name)}</b> 출고${r.partner ? " · " + esc(r.partner) : ""}</span><span class="q out num">−${NF(r.qty)}</span></div>`));
  $("lastdayFeed").innerHTML = feed.join("") || '<div class="auto">기록 없음</div>';
}

/* ══ 생산 현황 ═════════════════════════ */
const prodState = { mode: "d", date: "", dates: [], sel: -1 };
$("prodTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-pt]"); if (!b) return;
  document.querySelectorAll("#prodTabs button").forEach(x => x.classList.toggle("on", x === b));
  prodState.mode = b.dataset.pt; prodState.sel = -1; loadProd();
});
$("prodPrev").onclick = () => prodNav(-1);
$("prodNext").onclick = () => prodNav(1);

// 날짜 라벨 클릭 → 달력 팝업 (기록 있는 날 초록 점)
const prodCal = Calendar("pcal", d => {
  prodState.date = d;
  prodState.sel = -1;
  hideProdCal();
  loadProd();
});
function hideProdCal() { $("prodCalPop").style.display = "none"; }
$("prodLbl").addEventListener("click", () => {
  const pop = $("prodCalPop");
  if (pop.style.display === "none") {
    prodCal.ym = (prodState.date || todayISO()).slice(0, 7);
    prodCal.sel = prodState.date;
    prodCal.render();
    pop.style.display = "";
  } else hideProdCal();
});
document.addEventListener("click", e => {
  if (!e.target.closest("#prodCalPop") && !e.target.closest("#prodLbl")) hideProdCal();
});
function prodNav(k) {
  const s = prodState;
  if (s.mode === "d") {
    const i = s.dates.indexOf(s.date);
    const ni = i < 0 ? s.dates.length - 1 : i + k;
    if (ni >= 0 && ni < s.dates.length) s.date = s.dates[ni];
  } else {
    const d = new Date(s.date + "T00:00:00");
    if (s.mode === "w") d.setDate(d.getDate() + 7 * k);
    if (s.mode === "m") d.setMonth(d.getMonth() + k);
    if (s.mode === "y") d.setFullYear(d.getFullYear() + k);
    s.date = fmtISO(d);
  }
  s.sel = -1; loadProd();
}
// 생산현황 KPI 요약 칩 (기간 탭마다 갱신)
function prodKpis(items) {
  $("prodKpis").innerHTML = items
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([t, v, c]) => `<span class="pchip num" style="${c ? "color:" + c + "; border-color:" + c : ""}">${t} <b style="margin-left:4px">${v}</b></span>`).join("");
}
async function loadProd() {
  const s = prodState;
  if (s.mode !== "d" && !s.date) s.date = todayISO();
  const d = await api(`/api/prodstatus?mode=${s.mode}&date=${s.date}`);
  const box = $("prodChartBox"), det = $("prodChartD");
  if (s.mode === "d") {
    s.dates = d.dates; s.date = d.date;
    $("prodLbl").textContent = `${d.date} (${dowOf(d.date)})`;
    box.style.display = "none"; det.style.display = "none";
    renderDailyBars(d.rows);
    $("prodHead").innerHTML = `<tr><th>제품명</th><th class="r">계획</th><th class="r">생산</th>
      <th class="r">달성률</th><th class="r">불량</th><th class="r">양품</th><th class="r">출고</th><th class="r">생산금액(원)</th></tr>`;
    let tp = 0, tq = 0, td = 0, ts = 0, ta = 0;
    $("prodBody").innerHTML = d.rows.map(r => {
      const good = r.prod_qty - r.defect_qty;
      const amt = r.amount || 0;   // 거래처 분배 반영 생산금액 (서버 계산)
      tp += r.plan_qty; tq += r.prod_qty; td += r.defect_qty; ts += r.ship; ta += amt;
      const nameCell = r.product_id
        ? `<button class="uselink" data-pstat-pid="${r.product_id}" title="LOT·소비기한·거래처 상세 보기"><b>${esc(r.name)}</b></button>`
        : `<b>${esc(r.name)}</b>`;
      return `<tr><td>${nameCell}</td><td class="r">${r.plan_qty ? NF(r.plan_qty) : "—"}</td>
        <td class="r">${NF(r.prod_qty)}</td><td class="r">${PCT(r.prod_qty, r.plan_qty)}</td>
        <td class="r">${NF(r.defect_qty)}${r.defect_reason ? `<div class="auto" style="font-size:10.5px; color:#98670F;">🏷 ${esc(r.defect_reason)}</div>` : ""}</td>
        <td class="r">${NF(good)}</td>
        <td class="r">${NF(r.ship)}</td><td class="r">${r.priced ? NF(amt) : '<span class="auto">단가 미설정</span>'}</td></tr>`;
    }).join("") + (d.rows.length ? `<tr style="font-weight:700"><td>합계</td><td class="r">${tp ? NF(tp) : "—"}</td>
      <td class="r">${NF(tq)}</td><td class="r">${PCT(tq, tp)}</td><td class="r">${NF(td)}</td>
      <td class="r">${NF(tq - td)}</td><td class="r">${NF(ts)}</td><td class="r">${ta ? NF(ta) : "—"}</td></tr>`
      : `<tr><td colspan="8" class="auto">이 날짜의 생산 기록이 없습니다</td></tr>`);
    const rate = tp > 0 ? Math.round(tq / tp * 100) : null;
    prodKpis([
      ["🗂 계획", tp ? NF(tp) : "—"],
      ["🍩 생산", NF(tq)],
      ["🎯 달성률", rate != null ? rate + "%" : "—", rate != null && rate < 100 ? "#B45309" : (rate != null ? "var(--ok)" : "")],
      ["🚫 불량", `${NF(td)} (${tq > 0 ? (td / tq * 100).toFixed(1) : 0}%)`, td > 0 ? "var(--crit)" : ""],
      ["🚚 출고", NF(ts)],
      ta ? ["💰 생산금액", NF(Math.round(ta)) + "원"] : null,
    ].filter(Boolean));
    applyProdFilter();
    loadProdReport();
    return;
  }
  $("prodAbars").style.display = "none";
  box.style.display = ""; det.style.display = "";
  if (s.mode === "w") {
    $("prodLbl").textContent = `${d.start} ~ ${d.end}`;
    const prods = [...new Set(d.rows.map(r => r.name))];
    const byDay = d.days.map(day => d.rows.filter(r => r.date === day).reduce((s2, r) => s2 + r.q, 0));
    barChart($("prodChart"), {
      labels: d.days.map(x => DOW[new Date(x + "T00:00:00").getDay()]),
      series: [{ values: byDay, color: "#121212" }], sel: s.sel,
      tipHtml: i => `<span class="tt">${d.days[i]}</span>생산 <b>${NF(byDay[i])}개</b>`,
      onClick: i => { s.sel = s.sel === i ? -1 : i; loadProdWeekDetail(d, i); },
    });
    $("prodHead").innerHTML = `<tr><th>제품명</th>${d.days.map(x =>
      `<th class="r">${DOW[new Date(x + "T00:00:00").getDay()]}</th>`).join("")}<th class="r">주간합계</th></tr>`;
    $("prodBody").innerHTML = prods.map(p => {
      const vals = d.days.map(day => (d.rows.find(r => r.name === p && r.date === day) || {}).q || 0);
      return `<tr><td><b>${esc(p)}</b></td>${vals.map(v => `<td class="r">${v ? NF(v) : "·"}</td>`).join("")}
        <td class="r" style="font-weight:700">${NF(vals.reduce((a, b) => a + b, 0))}</td></tr>`;
    }).join("") + (prods.length ? `<tr style="font-weight:700"><td>합계</td>${byDay.map(v =>
      `<td class="r">${NF(v)}</td>`).join("")}<td class="r">${NF(byDay.reduce((a, b) => a + b, 0))}</td></tr>`
      : `<tr><td colspan="9" class="auto">이 주의 생산 기록이 없습니다</td></tr>`);
    const wTot = byDay.reduce((a, b) => a + b, 0), wDays = byDay.filter(v => v > 0).length;
    prodKpis([
      ["🍩 주간 생산", NF(wTot)],
      ["📦 제품", prods.length + "종"],
      ["🗓 생산일", wDays + "일"],
      wDays ? ["📊 일평균", NF(Math.round(wTot / wDays))] : null,
    ].filter(Boolean));
  } else if (s.mode === "m") {
    $("prodLbl").textContent = d.month.replace("-", "년 ") + "월";
    barChart($("prodChart"), {
      labels: d.rows.map(r => String(Number(r.date.slice(8)))),
      series: [{ values: d.rows.map(r => r.prod), color: "#121212" }],
      plan: d.rows.map(r => r.plan), sel: s.sel,
      tipHtml: i => `<span class="tt">${d.rows[i].date}</span>생산 <b>${NF(d.rows[i].prod)}</b><br>출고 <b>${NF(d.rows[i].ship)}</b>`,
      onClick: i => { s.sel = s.sel === i ? -1 : i;
        const r = d.rows[i];
        $("prodChartD").innerHTML = `<b>${r.date} (${dowOf(r.date)})</b> — 생산 <b>${NF(r.prod)}개</b>
          · 불량 <b>${NF(r.defect)}개</b> · 출고 <b>${NF(r.ship)}개</b>
          ${r.amount ? ` · 생산금액 <b>${NF(r.amount)}원</b>` : ""}`;
        loadProd(); },
    });
    $("prodHead").innerHTML = `<tr><th>일자</th><th>요일</th><th class="r">생산수량</th>
      <th class="r">불량</th><th class="r">출고수량</th><th class="r">생산금액(원)</th></tr>`;
    let tq = 0, td2 = 0, ts = 0, ta = 0;
    $("prodBody").innerHTML = d.rows.map(r => {
      tq += r.prod; td2 += r.defect; ts += r.ship; ta += r.amount || 0;
      return `<tr><td class="r">${Number(r.date.slice(8))}</td><td>${dowOf(r.date)}</td>
        <td class="r">${NF(r.prod)}</td><td class="r">${NF(r.defect)}</td>
        <td class="r">${NF(r.ship)}</td><td class="r">${r.amount ? NF(r.amount) : "—"}</td></tr>`;
    }).join("") + (d.rows.length ? `<tr style="font-weight:700"><td></td><td>월계</td><td class="r">${NF(tq)}</td>
      <td class="r">${NF(td2)}</td><td class="r">${NF(ts)}</td><td class="r">${ta ? NF(ta) : "—"}</td></tr>`
      : `<tr><td colspan="6" class="auto">이 달의 생산 기록이 없습니다</td></tr>`);
    const mPlan = d.rows.reduce((a, r) => a + (r.plan || 0), 0);
    const mRate = mPlan > 0 ? Math.round(tq / mPlan * 100) : null;
    prodKpis([
      ["🍩 월간 생산", NF(tq)],
      mRate != null ? ["🎯 달성률", mRate + "%", mRate < 100 ? "#B45309" : "var(--ok)"] : null,
      ["🚫 불량", `${NF(td2)} (${tq > 0 ? (td2 / tq * 100).toFixed(1) : 0}%)`, td2 > 0 ? "var(--crit)" : ""],
      ["🚚 출고", NF(ts)],
      ta ? ["💰 생산금액", NF(Math.round(ta)) + "원"] : null,
    ].filter(Boolean));
  } else {
    $("prodLbl").textContent = d.year + "년";
    barChart($("prodChart"), {
      labels: d.rows.map(r => Number(r.ym.slice(5)) + "월"),
      series: [{ values: d.rows.map(r => r.prod), color: "#121212" }], sel: s.sel,
      fmtAxis: v => (v >= 10000 ? (v / 10000).toFixed(0) + "만" : NF(Math.round(v))),
      tipHtml: i => `<span class="tt">${d.rows[i].ym}</span>생산 <b>${NF(d.rows[i].prod)}</b><br>출고 <b>${NF(d.rows[i].ship)}</b>`,
      onClick: i => { s.sel = s.sel === i ? -1 : i;
        const r = d.rows[i], pv = i > 0 ? d.rows[i - 1].prod : 0;
        $("prodChartD").innerHTML = `<b>${r.ym}</b> — 생산 <b>${NF(r.prod)}개</b> · 불량 <b>${NF(r.defect)}개</b>
          · 출고 <b>${NF(r.ship)}개</b>${pv ? ` · 전월 대비 <b>${((r.prod - pv) / pv * 100).toFixed(1)}%</b>` : ""}`;
        loadProd(); },
    });
    $("prodHead").innerHTML = `<tr><th>월</th><th class="r">생산수량</th><th class="r">불량</th>
      <th class="r">출고수량</th><th class="r">생산금액(원)</th><th class="r">전월 대비</th></tr>`;
    let tq = 0, td2 = 0, ts = 0, ta = 0;
    $("prodBody").innerHTML = d.rows.map((r, i) => {
      tq += r.prod; td2 += r.defect; ts += r.ship; ta += r.amount || 0;
      const pv = i > 0 ? d.rows[i - 1].prod : 0;
      const diff = pv ? ((r.prod - pv) / pv * 100) : null;
      return `<tr><td><b>${Number(r.ym.slice(5))}월</b></td><td class="r">${NF(r.prod)}</td>
        <td class="r">${NF(r.defect)}</td><td class="r">${NF(r.ship)}</td>
        <td class="r">${r.amount ? NF(r.amount) : "—"}</td>
        <td class="r" style="color:${diff == null ? "inherit" : diff >= 0 ? "var(--ok)" : "var(--crit)"}">
          ${diff == null ? "—" : (diff >= 0 ? "+" : "") + diff.toFixed(1) + "%"}</td></tr>`;
    }).join("") + (d.rows.length ? `<tr style="font-weight:700"><td>연간 누계</td><td class="r">${NF(tq)}</td>
      <td class="r">${NF(td2)}</td><td class="r">${NF(ts)}</td><td class="r">${ta ? NF(ta) : "—"}</td><td></td></tr>`
      : `<tr><td colspan="6" class="auto">기록이 없습니다</td></tr>`);
    prodKpis([
      ["🍩 연간 생산", NF(tq)],
      ["🚫 불량", `${NF(td2)} (${tq > 0 ? (td2 / tq * 100).toFixed(1) : 0}%)`, td2 > 0 ? "var(--crit)" : ""],
      ["🚚 출고", NF(ts)],
      ta ? ["💰 생산금액", NF(Math.round(ta)) + "원"] : null,
    ].filter(Boolean));
  }
  applyProdFilter();
  loadProdReport();
}
/* 생산현황 표 검색 (생산실적 + 보고서 섹션 전체, 합계 행은 항상 표시) */
function applyProdFilter() {
  const q = ($("prodFilter").value || "").trim().toLowerCase();
  document.querySelectorAll("#scr-prod tbody tr").forEach(tr => {
    const isTotal = /합계|월계|누계/.test(tr.cells[0] ? tr.cells[0].textContent + (tr.cells[1] ? tr.cells[1].textContent : "") : "");
    tr.style.display = !q || isTotal || tr.textContent.toLowerCase().includes(q) ? "" : "none";
  });
}
$("prodFilter").addEventListener("input", applyProdFilter);

/* 표 → CSV(엑셀) 다운로드 — 검색으로 숨긴 행은 제외, 한글 엑셀용 BOM 포함 */
/* 페이지네이션 공통 — 데이터가 많은 표에 ≪ ‹ 1 2 3 … › ≫ 버튼 줄 생성.
   클릭 처리는 각 화면에서 [data-pg] 위임으로 (표시는 최대 10개 페이지 버튼 창). */
function pagerHtml(total, page, per) {
  const pages = Math.ceil(total / per);
  if (pages <= 1) return "";
  const win = 10;
  const start = Math.floor((page - 1) / win) * win + 1;
  const end = Math.min(start + win - 1, pages);
  let h = `<div class="pager">`;
  h += `<button data-pg="1" ${page === 1 ? "disabled" : ""} title="처음">&laquo;</button>`;
  h += `<button data-pg="${page - 1}" ${page === 1 ? "disabled" : ""} title="이전">&lsaquo;</button>`;
  for (let i = start; i <= end; i++)
    h += `<button data-pg="${i}" class="${i === page ? "on" : ""}">${i}</button>`;
  h += `<button data-pg="${page + 1}" ${page === pages ? "disabled" : ""} title="다음">&rsaquo;</button>`;
  h += `<button data-pg="${pages}" ${page === pages ? "disabled" : ""} title="끝">&raquo;</button></div>`;
  return h;
}
function pageSlice(arr, page, per) { return arr.slice((page - 1) * per, page * per); }

/* ── 특이사항(일일 메모) 목록 — 날짜별, 최신순, 100건/페이지 + 페이지네이션 ── */
const MEMOS = { page: 1, per: 100 };
async function loadMemos(page) {
  MEMOS.page = page || MEMOS.page || 1;
  let d;
  try { d = await api(`/api/memos?page=${MEMOS.page}&per=${MEMOS.per}`); }
  catch (e) { return; }
  MEMOS.page = d.page;
  const list = $("memoList"), pager = $("memoPager");
  if (!list) return;
  const dow = s => ["일", "월", "화", "수", "목", "금", "토"][new Date(s + "T00:00").getDay()];
  MEMOS.full = [];
  list.innerHTML = (d.items || []).length
    ? `<div class="auto" style="font-size:12px; margin-bottom:8px;">전체 ${NF(d.total)}건 · ${MEMOS.page}페이지</div>`
      + d.items.map((m, mi) => {
        // 목록 = 한 단락 요약(최대 2줄, 넘치면 …) · 마우스 올리면 전체 내용 팝업 · 누르면 그 자리에서 펼치기
        const segs = (m.memo || "").split(/[;\n]/).map(s => s.trim()).filter(Boolean);
        const chk = m.checks || [], open = chk.filter(c => !c.done).length;
        const brief = esc(segs.join(" · ")) + (chk.length ? `${segs.length ? " &nbsp;" : ""}<span class="auto" style="font-size:11.5px; font-weight:700;">✅ 체크 ${chk.length}건${open ? ` · <span style="color:var(--crit);">미완료 ${open}</span>` : " · 모두 완료"}</span>` : "");
        const body = (() => {
            const segs = (m.memo || "").split(";").map(s => s.trim()).filter(Boolean);
            const memoHtml = m.memo ? (segs.length > 1 ? segs.map(s => `<div style="padding:1px 0;">• ${esc(s)}</div>`).join("") : esc(m.memo)) : "";
            const chk = (m.checks || []);
            const chkHtml = chk.length ? `<div style="margin-top:${m.memo ? "6px" : "0"};">
              <span class="auto" style="font-size:11px; font-weight:700;">✅ 체크사항</span>
              ${chk.map(c => `<div style="font-size:12.5px; padding:1px 0; ${c.done ? "color:var(--muted);" : ""}">${c.done ? "✔" : "☐"} <span style="${c.done ? "text-decoration:line-through;" : ""}">${esc(c.text)}</span> <span class="auto" style="font-size:11px;">${c.done && c.done_date ? "(" + esc(c.done_date.slice(5)) + " 완료)" : "(미완료)"}</span></div>`).join("")}
            </div>` : "";
            return (memoHtml + chkHtml).replace(/>\s*\n\s*</g, "><") || '<span class="auto">—</span>';   // 템플릿 들여쓰기가 pre-wrap에서 빈 줄로 보이지 않게
          })();
        MEMOS.full[mi] = `<div class="num" style="font-weight:800; font-size:12.5px; margin-bottom:6px;">${esc(m.date)} (${dow(m.date)})</div>` + body;
        return `<div class="memo-row" data-mi="${mi}" style="display:flex; gap:12px; padding:9px 4px; border-bottom:1px solid var(--line-soft); align-items:flex-start; cursor:pointer;">
          <span class="num" style="flex:none; min-width:112px; font-weight:700; font-size:12.5px;">${esc(m.date)} <span class="auto" style="font-weight:400;">(${dow(m.date)})</span></span>
          <span class="memo-clip" style="flex:1; min-width:0; word-break:break-word; font-size:13px; line-height:1.55; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">${brief || '<span class="auto">—</span>'}</span>
          <span class="memo-full" style="flex:1; min-width:0; white-space:pre-wrap; word-break:break-word; font-size:13px; line-height:1.55; display:none;">${body}</span>
        </div>`; }).join("")
    : '<div class="auto" style="padding:20px; text-align:center;">특이사항으로 적은 메모가 없습니다 — 일일 입력의 특이사항 칸에 적으면 여기 모입니다</div>';
  if (pager) pager.innerHTML = pagerHtml(d.total, MEMOS.page, MEMOS.per);
}
// 특이사항 전체 내용 팝업 — 줄에 마우스를 올리면 옆에 띄우고, 팝업 안으로 옮겨가도 유지(긴 글은 스크롤)
const memoPop = (() => { const p = document.createElement("div"); p.id = "memoPop";
  p.style.cssText = "position:fixed; z-index:9000; display:none; max-width:min(620px, 92vw); max-height:60vh; overflow:auto; background:var(--surface, #fff); color:var(--ink); border:1px solid var(--line); border-radius:10px; box-shadow:0 8px 28px rgba(0,0,0,.18); padding:12px 14px; font-size:13px; line-height:1.6; white-space:pre-wrap; word-break:break-word;";
  document.body.appendChild(p); return p; })();
let memoPopRow = null, memoPopT = null;
function memoPopShow(row) {
  clearTimeout(memoPopT);
  if (memoPopRow === row) return;
  memoPopRow = row;
  if (row.classList.contains("open")) { memoPop.style.display = "none"; return; }   // 이미 펼친 줄은 팝업 불필요
  memoPop.innerHTML = MEMOS.full[+row.dataset.mi] || "";
  memoPop.style.display = "block";
  const r = row.getBoundingClientRect(), ph = memoPop.offsetHeight, pw = memoPop.offsetWidth;
  let top = r.bottom + 4; if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
  memoPop.style.top = top + "px";
  memoPop.style.left = Math.max(8, Math.min(r.left + 120, window.innerWidth - pw - 12)) + "px";
}
function memoPopHide() { memoPopT = setTimeout(() => { memoPop.style.display = "none"; memoPopRow = null; }, 160); }
$("memoList").addEventListener("mouseover", e => { const row = e.target.closest(".memo-row"); if (row) memoPopShow(row); });
$("memoList").addEventListener("mouseout", e => { const row = e.target.closest(".memo-row");
  if (row && !row.contains(e.relatedTarget)) memoPopHide(); });
memoPop.addEventListener("mouseenter", () => clearTimeout(memoPopT));
memoPop.addEventListener("mouseleave", () => memoPopHide());
window.addEventListener("scroll", () => { memoPop.style.display = "none"; memoPopRow = null; }, true);
// 누르면 그 줄을 펼치기/접기 (터치 화면·복사용)
$("memoList").addEventListener("click", e => {
  if (getSelection && String(getSelection())) return;   // 글자 드래그 선택 중엔 무시
  const row = e.target.closest(".memo-row"); if (!row) return;
  const open = row.classList.toggle("open");
  row.querySelector(".memo-clip").style.display = open ? "none" : "-webkit-box";
  row.querySelector(".memo-full").style.display = open ? "block" : "none";
  memoPop.style.display = "none"; memoPopRow = open ? row : null;
});
$("memoPager").addEventListener("click", e => {
  const b = e.target.closest("[data-pg]"); if (!b || b.disabled) return;
  loadMemos(+b.dataset.pg);
});

function tableToCsv(headEl, bodyEl, filename) {
  const cell = td => `"${td.textContent.replace(/\s+/g, " ").trim().replace(/"/g, '""')}"`;
  const lines = [];
  headEl.querySelectorAll("tr").forEach(tr => lines.push([...tr.cells].map(cell).join(",")));
  bodyEl.querySelectorAll("tr").forEach(tr => {
    if (tr.style.display === "none") return;
    lines.push([...tr.cells].map(cell).join(","));
  });
  if (lines.length <= 1) return toast("내보낼 데이터가 없습니다");
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`📄 ${filename} 저장됨`);
}
const csvName = (prefix, label) => `${prefix}_${label.replace(/[\\/:*?"<>| ]/g, "_")}.csv`;
$("prodCsv").onclick = () => tableToCsv($("prodHead"), $("prodBody"), csvName("생산현황", $("prodLbl").textContent));
// 생산실적(섹션1) 제품명 클릭 → 재고현황과 동일한 LOT 상세 팝업
$("prodBody").addEventListener("click", e => {
  const b = e.target.closest("[data-pstat-pid]");
  if (b) { e.preventDefault(); openStockLotByPid(+b.dataset.pstatPid); }
});

/* 생산 현황 보고서 섹션 2~5 (원부자재/인원·가동/완제품 재고/특이사항) */
function psec(no, title, sub, bodyHtml, empty) {
  return `<div class="psec ${empty ? "closed" : ""}">
    <div class="psec-h" data-ptoggle>${no}. ${title} <span class="sub">${sub || ""}</span></div>
    <div class="psec-b">${bodyHtml}</div></div>`;
}
// 생산현황 재고 표 — 소비기한 셀 + 제품 클릭 상세용
let PR_STOCK = [];
function ddaySpan(expiry) {
  // 소비기한을 D-day 배지로 (≤7 빨강, ≤14 주황, 그 외 회색)
  if (!expiry) return '<span class="auto">기한미상</span>';
  const days = Math.round((new Date(expiry + "T00:00:00") - new Date(new Date().toDateString())) / 86400000);
  const col = days < 0 ? "var(--crit)" : days <= 7 ? "var(--crit)" : days <= 14 ? "var(--warn)" : "var(--ink)";
  const lbl = days < 0 ? `만료 D+${-days}` : `D-${days}`;
  return `<span style="color:${col}${days <= 14 ? ";font-weight:700" : ""}">${expiry.slice(2)} <span class="auto" style="color:inherit;font-weight:inherit">${lbl}</span></span>`;
}
function stockExpCell(r) {
  if (!r.exp_min) return '<span class="auto">—</span>';
  const one = ddaySpan(r.exp_min);
  // 여러 소비기한이 섞이면 '외 N종' 힌트
  const n = (r.lots || []).filter(l => l.expiry).map(l => l.expiry).filter((v, i, a) => a.indexOf(v) === i).length;
  return one + (n > 1 ? ` <span class="auto">외 ${n - 1}</span>` : "");
}
async function loadProdReport() {
  const s = prodState;
  const d = await api(`/api/prodreport?mode=${s.mode}&date=${s.date}`);
  const [a, b] = d.range;
  const rangeLbl = a === b ? a : `${a} ~ ${b}`;

  // 2) 원부자재 소모
  let mBody;
  if (!d.materials.length) {
    mBody = '<div class="auto">기간 내 자재 사용 기록이 없습니다</div>';
  } else {
    let tU = 0, tA = 0;
    mBody = `<div class="tbl-wrap"><table>
      <thead><tr><th>자재명</th><th>단위</th><th class="r">기초재고</th><th class="r">기간입고</th>
        <th class="r">기간사용</th><th class="r">기말재고</th><th class="r">단가(원)</th><th class="r">사용금액(원)</th></tr></thead>
      <tbody class="num">` + d.materials.map(r => {
        const amt = r.used * (r.unit_price || 0);
        tU += r.used; tA += amt;
        return `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.unit)}</td>
          <td class="r">${NF(r.open)}</td><td class="r">${NF(r.inq)}</td>
          <td class="r" style="font-weight:700">${NF(r.used)}</td><td class="r">${NF(r.close)}</td>
          <td class="r">${r.unit_price ? NF(r.unit_price) : "—"}</td>
          <td class="r">${r.unit_price ? NF(Math.round(amt)) : "—"}</td></tr>`;
      }).join("") + `<tr style="font-weight:700"><td>합계</td><td></td><td></td><td></td>
        <td class="r">${NF(Math.round(tU * 100) / 100)}</td><td></td><td></td>
        <td class="r">${tA ? NF(Math.round(tA)) : "—"}</td></tr>
      </tbody></table></div>`;
  }

  // 3) 인원·가동 — 같은 라인명 = 한 물리 라인 (공정 행들을 라인으로 묶어 집계)
  //    라인 실가동/정상가동 = 공정 중 최댓값 (공정이 몇 개든 라인은 하루 8시간 돈 것)
  let sBody;
  if (!d.staffing.length) {
    sBody = '<div class="auto">기간 내 인원·가동 기록이 없습니다 — 일일 입력 &gt; 인원·가동에서 기록하면 여기 집계됩니다</div>';
  } else if (s.mode === "d") {
    const byL = {};
    d.staffing.forEach(r => (byL[r.line] = byL[r.line] || []).push(r));
    sBody = `<div class="tbl-wrap"><table>
      <thead><tr><th>라인 / 공정</th><th class="r">인원</th><th class="r">실가동(h)</th><th class="r">가동률</th><th>정지사유</th><th class="r">노무비(원)</th></tr></thead>
      <tbody class="num">` + Object.entries(byL).map(([line, rs]) => {
        const head = rs.reduce((a, r) => a + r.headcount, 0);
        const wh = Math.max(...rs.map(r => r.work_hours || 0));
        const std = Math.max(...rs.map(r => r.std_hours || 0));
        const labor = rs.reduce((a, r) => a + (r.labor || 0), 0);
        const hasLabor = rs.some(r => r.labor != null);
        const stops = rs.map(r => r.stop_reason).filter(Boolean).join(" · ");
        if (rs.length === 1) {   // 공정 1개 라인은 한 줄로
          const r = rs[0];
          return `<tr><td><b>${esc(line)}</b>${r.process ? ` <span class="auto" style="font-size:11px">/ ${esc(r.process)}</span>` : ""}</td>
            <td class="r">${NF(r.headcount)}${staffRoleTxt(r)}</td><td class="r">${NF(r.work_hours)}</td>
            <td class="r">${PCT(r.work_hours, r.std_hours)}</td>
            <td>${esc(r.stop_reason) || "—"}</td>
            <td class="r">${r.labor != null ? NF(Math.round(r.labor)) : "—"}</td></tr>`;
        }
        return `<tr style="font-weight:700; background:var(--bg)">
          <td>${esc(line)} <span class="auto" style="font-weight:500; font-size:11px">공정 ${rs.length}개</span></td>
          <td class="r">${NF(head)}</td><td class="r">${NF(wh)}</td>
          <td class="r">${PCT(wh, std)}</td>
          <td style="font-weight:500">${esc(stops) || "—"}</td>
          <td class="r">${hasLabor ? NF(Math.round(labor)) : "—"}</td></tr>` +
          rs.map(r => `<tr><td class="auto" style="padding-left:24px">└ ${esc(r.process || "공정 미지정")}</td>
            <td class="r">${NF(r.headcount)}${staffRoleTxt(r)}</td><td class="r">${NF(r.work_hours)}</td>
            <td class="r auto">${PCT(r.work_hours, r.std_hours)}</td>
            <td class="auto">${esc(r.stop_reason) || ""}</td>
            <td class="r auto">${r.labor != null ? NF(Math.round(r.labor)) : "—"}</td></tr>`).join("");
      }).join("") + "</tbody></table></div>";
  } else {
    const by = {};
    d.staffing.forEach(r => {
      const g = by[r.line] = by[r.line] || { dates: {}, head: 0, labor: 0, procs: new Set() };
      const dd = g.dates[r.date] = g.dates[r.date] || { wh: 0, std: 0 };
      dd.wh = Math.max(dd.wh, r.work_hours || 0);     // 같은 날 공정들 = 라인 실가동은 최댓값
      dd.std = Math.max(dd.std, r.std_hours || 0);
      g.head += r.headcount; g.labor += r.labor || 0;  // 인원·노무비는 공정 합
      if (r.process) g.procs.add(r.process);
    });
    sBody = `<div class="tbl-wrap"><table>
      <thead><tr><th>라인</th><th class="r">기록일수</th><th class="r">일평균 인원</th>
        <th class="r">총 가동(h)</th><th class="r">평균 가동률</th><th class="r">노무비(원)</th></tr></thead>
      <tbody class="num">` + Object.entries(by).map(([line, g]) => {
        const days = Object.keys(g.dates).length;
        const hours = Object.values(g.dates).reduce((a, x) => a + x.wh, 0);
        const std = Object.values(g.dates).reduce((a, x) => a + x.std, 0);
        return `<tr><td><b>${esc(line)}</b>${g.procs.size > 1 ? ` <span class="auto" style="font-size:11px">공정 ${g.procs.size}개</span>` : ""}</td>
        <td class="r">${days}</td><td class="r">${NF(Math.round(g.head / days * 10) / 10)}</td>
        <td class="r">${NF(hours)}</td><td class="r">${PCT(hours, std)}</td>
        <td class="r">${g.labor ? NF(Math.round(g.labor)) : "—"}</td></tr>`;
      }).join("") + "</tbody></table></div>";
  }

  // 4) 완제품 재고현황
  PR_STOCK = d.stock;
  let kBody;
  if (!d.stock.length) {
    kBody = '<div class="auto">기간 내 재고 변동이 없습니다</div>';
  } else {
    let tO = 0, tP = 0, tS = 0, tD = 0, tC = 0, tAmt = 0;
    kBody = `<div class="tbl-wrap"><table>
      <thead><tr><th>제품명</th><th class="r">기초재고</th><th class="r">생산입고</th><th class="r">출고</th>
        <th class="r">폐기</th><th class="r">기말재고</th><th>소비기한</th><th class="r">단가(원)</th><th class="r">재고금액(원)</th></tr></thead>
      <tbody class="num">` + d.stock.map((r, i) => {
        const disp = r.disp || 0;
        const close = r.open + r.prod - r.ship - disp;
        const amt = r.amount || 0;   // 거래처별 단가 반영 재고금액 (서버 계산)
        tO += r.open; tP += r.prod; tS += r.ship; tD += disp; tC += close; tAmt += amt;
        // 제품명 클릭 → 생산·출고 이력(+현재 LOT). 재고 0(전량 출고)이어도 항상 클릭 가능.
        const nameCell = `<button class="uselink" data-phist="${r.id}" title="생산·출고 이력·재고 LOT 보기"><b>${esc(r.name)}</b></button>`;
        // 거래처별 단가가 섞여 기본단가×수량과 다르면 금액 옆에 * 표시(제품 클릭 시 상세)
        const mixed = r.amount != null && r.unit_price && Math.abs(amt - close * r.unit_price) > 1;
        return `<tr><td>${nameCell}</td><td class="r">${NF(r.open)}</td>
          <td class="r">${NF(r.prod)}</td><td class="r">${NF(r.ship)}</td>
          <td class="r" ${disp > 0 ? 'style="color:var(--crit)"' : ""}>${disp ? NF(disp) : "—"}</td>
          <td class="r" style="font-weight:700; ${close < 0 ? "color:var(--crit)" : ""}">${NF(close)}</td>
          <td class="auto" style="font-weight:400">${close > 0 ? stockExpCell(r) : "—"}</td>
          <td class="r">${r.unit_price ? NF(r.unit_price) : "—"}</td>
          <td class="r" ${mixed ? 'title="거래처별 단가가 반영된 금액 — 제품명 클릭 시 LOT별 상세"' : ""}>${r.amount != null ? NF(amt) + (mixed ? " *" : "") : "—"}</td></tr>`;
      }).join("") + `<tr style="font-weight:700"><td>합계</td><td class="r">${NF(tO)}</td>
        <td class="r">${NF(tP)}</td><td class="r">${NF(tS)}</td><td class="r">${tD ? NF(tD) : "—"}</td><td class="r">${NF(tC)}</td>
        <td></td><td></td><td class="r">${tAmt ? NF(Math.round(tAmt)) : "—"}</td></tr></tbody></table></div>`;
  }

  // 4) 용역 정산 — 업체별 × 날짜별 인원(남/여)·시간·노무비. 월간 탭 = 월 정산서
  const ar = d.agency_report || [];
  let aBody;
  if (!ar.length) {
    aBody = '<div class="auto">기간 내 용역 투입 기록이 없습니다 — 일일 입력 &gt; 인원·가동에서 [＋ 용역]으로 추가하고 업체를 지정하면 여기 집계됩니다</div>';
  } else {
    const byP = {};
    ar.forEach(r => {
      const g = byP[r.partner] = byP[r.partner] || { rows: [], cnt: 0, male: 0, female: 0, hours: 0, labor: 0 };
      g.rows.push(r); g.cnt += r.cnt; g.male += r.male; g.female += r.female;
      g.hours += r.hours; g.labor += r.labor || 0;
    });
    const hasLabor = ar.some(r => r.labor != null);
    aBody = `<div class="tbl-wrap"><table>
      <thead><tr><th>용역 업체</th><th>날짜</th><th class="r">인원</th><th class="r">남</th><th class="r">여</th>
        <th class="r">총 시간(h)</th>${hasLabor ? '<th class="r">노무비(원)</th>' : ""}</tr></thead>
      <tbody class="num">` + Object.entries(byP).map(([partner, g]) => {
        const detail = g.rows.map(r => `<tr><td class="auto"></td><td>${r.date}</td>
          <td class="r">${NF(r.cnt)}명</td><td class="r">${r.male || "·"}</td><td class="r">${r.female || "·"}</td>
          <td class="r">${NF(r.hours)}</td>${hasLabor ? `<td class="r">${r.labor != null ? NF(Math.round(r.labor)) : "—"}</td>` : ""}</tr>`).join("");
        return `<tr style="font-weight:700; background:var(--bg)">
          <td>🏢 ${esc(partner)}</td><td class="auto" style="font-weight:500">${g.rows.length}일</td>
          <td class="r" title="기간 내 투입 인원 합계 — 하루 3명이 3일이면 9명 (아래 날짜별 행이 그날 실제 인원)">${NF(g.cnt)}명</td><td class="r">${g.male || "·"}</td><td class="r">${g.female || "·"}</td>
          <td class="r">${NF(g.hours)}</td>${hasLabor ? `<td class="r">${g.labor ? NF(Math.round(g.labor)) : "—"}</td>` : ""}</tr>` + detail;
      }).join("") + (() => {
        const tc = ar.reduce((s, r) => s + r.cnt, 0), th2 = ar.reduce((s, r) => s + r.hours, 0);
        const tl = ar.reduce((s, r) => s + (r.labor || 0), 0);
        return `<tr style="font-weight:800"><td>합계</td><td></td><td class="r" title="기간 내 투입 인원 합계">${NF(tc)}명</td>
          <td class="r">${NF(ar.reduce((s, r) => s + r.male, 0))}</td><td class="r">${NF(ar.reduce((s, r) => s + r.female, 0))}</td>
          <td class="r">${NF(th2)}</td>${hasLabor ? `<td class="r">${tl ? NF(Math.round(tl)) : "—"}</td>` : ""}</tr>`;
      })() + "</tbody></table></div>";
  }

  // 5) 특이사항
  const memoBody = d.memos.length
    ? d.memos.map(m => `<div class="feed-item"><span class="auto num" style="flex:none">${m.date.slice(5)}</span>
        <span><b>${esc(m.src)}</b> — ${esc(m.txt)}</span></div>`).join("")
    : '<div class="auto">기간 내 특이사항이 없습니다</div>';

  $("prodSections").innerHTML =
    psec(2, "원부자재 소모현황", `${rangeLbl} · 사용/입고 있는 자재만`, mBody, !d.materials.length) +
    psec(3, "인원 및 라인 가동 현황", rangeLbl, sBody, !d.staffing.length) +
    psec(4, "용역 정산 (업체별)", `${rangeLbl} · 월간 탭 = 월 정산서 · 업체는 용역 칩에서 지정`, aBody, !ar.length) +
    psec(5, "완제품 재고현황", `${rangeLbl} · 기말 = 기초 + 생산 − 출고 − 폐기`, kBody, !d.stock.length) +
    psec(6, "특이사항", `${rangeLbl} · 메모 · 수불부 비고 · 정지사유`, memoBody, !d.memos.length);
  applyProdFilter();
}
$("prodSections").addEventListener("click", e => {
  const ph = e.target.closest("[data-phist]");
  if (ph) { e.preventDefault(); openProdHistory(+ph.dataset.phist); return; }   // 제품명 → 생산·출고 이력
  const lot = e.target.closest("[data-plot]");
  if (lot) { e.preventDefault(); openStockLot(+lot.dataset.plot); return; }
  const h = e.target.closest("[data-ptoggle]");
  if (h) h.closest(".psec").classList.toggle("closed");
});

/* 완제품 재고현황 제품 클릭 → 현재 LOT(생산일·소비기한·거래처·금액·D-day) 상세 팝업 (anaOverlay 재사용) */
function openStockLot(idx) {
  const r = PR_STOCK[idx]; if (!r) return;
  const lots = r.lots || [];
  const close = r.open + r.prod - r.ship - (r.disp || 0);
  const admin = r.amount != null;   // 금액 열람 권한이면 amount가 채워져 있음
  $("anaPTitle").textContent = r.name;
  $("anaPHint").textContent =
    `기말재고 ${NF(close)}개 · LOT ${lots.length}건` +
    (admin ? ` · 재고금액 ${NF(r.amount || 0)}원` : "");
  const packCell = l => {
    if (l.pack_count && l.boxes != null)
      return `${NF(l.pack_count)}개입 <b>${NF(l.boxes)}박스</b>`;
    if (l.pack_name) return `<span class="auto">📦 ${esc(l.pack_name)}</span>`;
    return '<span class="auto">—</span>';
  };
  $("anaPBody").innerHTML = lots.length ? `<div class="tbl-wrap"><table>
    <thead><tr><th>생산일</th><th class="r">수량</th><th>포장(박스)</th><th>소비기한</th><th>거래처</th>${admin ? '<th class="r">단가</th><th class="r">금액(원)</th>' : ""}</tr></thead>
    <tbody class="num">${lots.map(l => `<tr>
      <td>${l.made || '<span class="auto">미상</span>'}${l.no ? ` <span class="chip cat">#${l.no}</span>` : ""}</td>
      <td class="r" style="font-weight:700">${NF(l.qty)}</td>
      <td>${packCell(l)}</td>
      <td>${ddaySpan(l.expiry)}</td>
      <td>${l.partner ? esc(l.partner) : '<span class="auto">미지정</span>'}</td>
      ${admin ? `<td class="r">${l.price ? NF(l.price) : "—"}</td><td class="r">${l.amount != null ? NF(l.amount) : "—"}</td>` : ""}</tr>`).join("")}
    </tbody></table></div>
    <div class="auto" style="margin-top:8px">${admin ? "금액은 거래처별 단가를 반영합니다(거래처 미지정 LOT은 기본 단가). " : ""}소비기한이 임박(D-14 이하)한 LOT은 주황·빨강으로 표시됩니다. 생산일별 소비기한은 LOT 관리 화면에서 조정할 수 있습니다.</div>`
    : '<div class="auto">현재 재고 LOT이 없습니다</div>';
  $("anaOverlay").classList.add("on");
}
/* 생산실적(섹션1) 제품 클릭 → 같은 LOT 팝업. PR_STOCK(재고현황)에서 제품으로 찾는다 */
function openStockLotByPid(pid) {
  const idx = (PR_STOCK || []).findIndex(r => r.id === pid);
  if (idx < 0) { toast("이 제품은 현재 재고 LOT이 없어 상세를 표시할 수 없습니다"); return; }
  openStockLot(idx);
}

function renderDailyBars(rows) {
  const el = $("prodAbars");
  const act = rows.filter(r => r.prod_qty > 0).sort((a, b) => b.prod_qty - a.prod_qty);
  if (!act.length) { el.style.display = "none"; return; }
  const hasPlan = act.some(r => r.plan_qty > 0);
  const maxProd = Math.max(...act.map(r => r.prod_qty));
  const top = act.slice(0, 12);
  let h = `<div style="font-size:12px; font-weight:800; color:var(--muted); margin-bottom:4px;">
    ${hasPlan ? "계획 대비 달성률 — 우측 끝 = 계획 100%" : "제품별 생산량 비율 — 계획수량을 입력하면 달성률로 표시됩니다"}</div>`;
  h += top.map(r => {
    if (r.plan_qty > 0) {
      const pct = r.prod_qty / r.plan_qty * 100;
      const color = pct < 90 ? "var(--crit)" : pct < 100 ? "var(--ink)" : "var(--ok)";
      const gap = r.prod_qty - r.plan_qty;
      return `<div class="abar-row num">
        <span class="abar-name" title="${esc(r.name)}">${esc(r.name)}</span>
        <span class="abar-track"><span class="abar-fill" style="width:${Math.min(pct, 100)}%; background:${color};"></span></span>
        <span class="abar-pct" style="color:${color}">${pct.toFixed(1)}% <small>생산 ${NF(r.prod_qty)} / 계획 ${NF(r.plan_qty)} · ${gap >= 0 ? "+" + NF(gap) + " 초과" : NF(-gap) + " 미달"}</small></span></div>`;
    }
    return `<div class="abar-row num">
      <span class="abar-name" title="${esc(r.name)}">${esc(r.name)}</span>
      <span class="abar-track"><span class="abar-fill" style="width:${(r.prod_qty / maxProd * 100).toFixed(1)}%; background:var(--ink);"></span></span>
      <span class="abar-pct">${NF(r.prod_qty)} <small>개</small></span></div>`;
  }).join("");
  if (act.length > top.length)
    h += `<div class="hint" style="margin-top:6px;">외 ${act.length - top.length}개 제품 — 아래 표 참조</div>`;
  el.innerHTML = h;
  el.style.display = "";
}

function loadProdWeekDetail(d, i) {
  const day = d.days[i];
  const rows = d.rows.filter(r => r.date === day && r.q > 0).sort((a, b) => b.q - a.q);
  $("prodChartD").innerHTML = rows.length
    ? `<b>${day} (${dowOf(day)})</b> — ` + rows.map(r => `${esc(r.name)} <b>${NF(r.q)}</b>`).join(" · ")
    : `<b>${day}</b> — 생산 없음`;
  loadProd();
}

/* ══ 일일 입력 ═════════════════════════ */
const E = { date: null, prod: [], semiProd: [], ship: [], mat: [], matIn: [], staff: [], usage: [], prevStock: {}, prevMaterials: [], prevDate: null, uratio: {}, shipLots: {} };
let _usageTimer = null;
function renderUsageSoon() {   // 생산실적 재렌더 시 그룹 헤더(수량) 동기화
  clearTimeout(_usageTimer);
  _usageTimer = setTimeout(renderUsage, 80);
}
const entryCal = Calendar("cal", d => loadDay(d));
$("calToday").onclick = () => {   // 예전 날짜를 보다가 오늘로 한 번에
  const t = todayISO();
  entryCal.ym = t.slice(0, 7); entryCal.sel = t; entryCal.render();
  if (E.date !== t) loadDay(t);
};
let ENTRY_STALE = false;   // 발주 입고/입고 취소 등 다른 화면에서 일일 데이터가 바뀌면 true → 일일 입력 진입 시 자동 재로드
function openEntry() {
  // 첫 진입 시 오늘 날짜 자동 선택·로드
  if (!E.date) {
    entryCal.sel = todayISO();
    entryCal.ym = entryCal.sel.slice(0, 7);
    loadDay(entryCal.sel);
  } else if (ENTRY_STALE) {
    // 다른 화면(발주 현황 입고/취소)에서 이 날짜 데이터가 바뀜 — 다시 클릭할 필요 없이 자동 갱신
    ENTRY_STALE = false;
    loadDay(E.date);
  }
  entryCal.render();
}
$("btnCopyPrev").onclick = () => {
  if (!E.prevMaterials.length) return toast("직전 기록일 자재가 없습니다");
  entryTab = "stock"; renderEntryTabs();   // 실사는 재고 탭에 있음
  const have = new Set(E.mat.map(r => r.material_id));
  E.prevMaterials.forEach(pm => {
    if (!have.has(pm.material_id))
      E.mat.push({ material_id: pm.material_id, prev_qty: pm.real_qty, in_qty: "", real_qty: "", order_date: "", order_qty: "" });
  });
  renderMat(); toast(`${E.prevDate} 자재 ${E.prevMaterials.length}종 불러옴`);
};

/* 일일 입력 탭: 생산 입력 / 출고 입력 / 재고 · 입고 — 담당자별 화면·저장 분리 (왼쪽 메뉴도 각 그룹에 하나씩) */
let entryTab = "prod";
const ENTRY_TAB_LABEL = { prod: "생산 입력", ship: "출고 입력", stock: "재고·입고" };
const ENTRY_TAB_HINT = {
  prod: "생산실적 · 자재 사용 · 인원·가동 · 사진 · 체크 · 특이사항 — 💾 저장은 이 항목들만 저장합니다",
  ship: "완제품 출고(LOT·파렛트) · 운송비 — 💾 저장은 이 항목들만 저장합니다 (생산·재고 입력과 따로)",
  stock: "원부자재 입고 · 소모품·비품 입고 · 재고 실사 — 💾 저장은 이 항목들만 저장합니다 (생산·출고 입력과 따로)",
};
function renderEntryTabs() {
  document.querySelectorAll("#entryTabs button").forEach(b =>
    b.classList.toggle("on", b.dataset.et === entryTab));
  document.querySelectorAll("[data-esec]").forEach(el => {
    el.style.display = el.dataset.esec === entryTab ? "" : "none";
  });
  $("entryTabHint").textContent = ENTRY_TAB_HINT[entryTab];
  const fab = $("entrySaveFab");
  if (fab) fab.textContent = `💾 ${ENTRY_TAB_LABEL[entryTab]} 저장`;
}
$("entryTabs").addEventListener("click", e => {   // 화면 안 탭 = 왼쪽 메뉴와 같은 이동 (저장 안 한 변경 확인 포함)
  const b = e.target.closest("button[data-et]"); if (!b || b.dataset.et === entryTab) return;
  const nb = entryNavBtn(b.dataset.et);
  if (nb) nb.click(); else { entryTab = b.dataset.et; renderEntryTabs(); }
});
renderEntryTabs();
// 고정 저장 버튼 — 현재 탭의 저장 버튼을 대신 눌러준다 (스크롤 없이 저장)
$("entrySaveFab").addEventListener("click", () => {
  $({ stock: "btnSaveStock", ship: "btnSaveShip" }[entryTab] || "btnSaveDay").click();
});
// 전역 저장 FAB — 열린 모달(팝업)의 [저장] 버튼을 우측 하단에서 대신 눌러준다 (스크롤 없이 저장)
function refreshGlobalSaveFab() {
  const fab = $("globalSaveFab"); if (!fab) return;
  const ovs = [...document.querySelectorAll(".overlay.on")];
  let target = null;
  for (const o of ovs) {   // 여러 개면 마지막(가장 위) 모달 기준
    const b = [...o.querySelectorAll(".modal-foot button")]
      .find(x => x.offsetParent !== null && !x.disabled && /저장/.test(x.textContent));
    if (b) target = b;
  }
  // 모달이 없고 기준정보 관리 화면이면 '+ 새 XXX' 추가 버튼을 대신 (배합비·이력 탭은 버튼이 숨겨져 제외)
  if (!target) {
    const items = document.getElementById("scr-items"), add = document.getElementById("mAdd");
    if (items && items.classList.contains("on") && add && add.offsetParent !== null) target = add;
  }
  fab._target = target;
  if (target) {
    const t = target.textContent.trim();
    fab.textContent = /저장/.test(t) ? "💾 " + t : t;   // 저장 버튼은 💾, 추가 버튼은 원문 그대로(+ 새 …)
    fab.style.display = "";
  } else fab.style.display = "none";
  const ef = $("entrySaveFab");         // 모달이 떠 있으면 일일입력 FAB는 숨겨 중복 방지
  if (ef) ef.style.display = ovs.length ? "none" : "";
}
$("globalSaveFab").addEventListener("click", () => {
  const t = $("globalSaveFab")._target; if (t) t.click();
});
setInterval(refreshGlobalSaveFab, 350);

/* API staffing 행 → 편집 상태. 용역 = 개인별 [{h(시간), w(시급)}] — staffing_agency 상세가 있으면
   그대로, 없으면(구 데이터) 집계값에서 복원(시간 균등 분배, 시급은 라인 공통값). */
function mapStaffRow(r) {
  let ag = [];
  try { ag = JSON.parse(r.agency || "[]"); } catch (e) { ag = []; }
  // 휴게: 저장된 값이 있으면 그대로(0=휴게 없음도 유지), 값이 아예 없을 때만 기본 60분.
  const brkOf = v => (v == null || v === "" ? "60" : v);   // 0은 0으로 보존, 미입력만 60
  if (ag.length) {
    ag = ag.map(a => ({ h: a.h || "", w: a.w == null ? "" : a.w, g: a.g || "", pid: a.pid || null,
      start: a.start || "", end: a.end || "", brk: brkOf(a.brk) }));
  } else {
    const n = Number(r.agency_count) || 0, th = Number(r.agency_hours) || 0;
    const perH = n ? Math.round(th / n * 100) / 100 : "";
    ag = Array.from({ length: n }, () => ({ h: perH || "", w: r.agency_wage ?? "", g: "", pid: null,
      start: "", end: "", brk: "60" }));
  }
  let roles = [];
  try { roles = JSON.parse(r.roles || "[]"); } catch (e) { roles = []; }
  return { line_id: r.line_id, headcount: r.headcount,
    roles: (Array.isArray(roles) ? roles : []).map(x => ({ role: x.role || "", n: x.n ?? "" })),
    agency: ag, agency_wage: r.agency_wage ?? "",
    target_hours: r.target_hours || "", work_hours: r.work_hours, stop_reason: r.stop_reason || "",
    members: JSON.parse(r.members || "[]").map(m => ({ id: m.id, h: m.h || "",
      start: m.start || "", end: m.end || "", brk: brkOf(m.brk) })) };
}
async function loadDay(date) {
  try { await loadAgencyRules(); } catch (e) {}   // 기준정보에서 방금 바꾼 용역 시급 규칙을 바로 반영
  const d = await api("/api/day/" + date);
  E.date = date;
  E.prod = d.production.map(r => ({ product_id: r.product_id, line_id: r.line_id, batches: r.batches || "", plan_qty: r.plan_qty || "", prod_qty: r.prod_qty || "", defect_qty: r.defect_qty || "",
    defect_reason: r.defect_reason || "",
    lotSplits: JSON.parse(r.lot_splits || "[]").map(s => ({ qty: s.qty, expiry: s.expiry, pack_mid: s.pack_mid || null, pack_set: s.pack_set || "", partner_id: s.partner_id || null })),
    prodSplits: JSON.parse(r.prod_splits || "[]").filter(s => Number(s.qty) > 0)
      .map(s => ({ partner_id: s.partner_id, qty: s.qty })),
    expiry: r.expiry || "" }));
  E.ship = d.shipment.map(r => ({ product_id: r.product_id, partner_id: r.partner_id, qty: r.qty, prod_date: r.prod_date || "", lotExpiry: r.expiry || "", lotNo: r.lot_no || 0, pallet_qty: r.pallet_qty || "", pallet_mid: r.pallet_mid || null,
    box_qty: r.box_qty || "", box_mid: r.box_mid || null }));
  E.ship.forEach(r => {   // 예전에 '파렛트·빵상자' 한 칸에 빵상자를 넣어 저장한 행 → 빵상자 칸으로 (다시 저장하면 정리됨)
    if (r.pallet_mid && ctrKindOf(r.pallet_mid) === "빵상자" && !(Number(r.box_qty) > 0)) {
      r.box_mid = r.pallet_mid; r.box_qty = r.pallet_qty; r.pallet_mid = null; r.pallet_qty = "";
    }
  });
  E.shipBase = {};   // 이 날짜에 이미 저장돼 있던 출고 합 (제품별) — 가용재고 계산에 되더함
  d.shipment.forEach(r => { E.shipBase[r.product_id] = (E.shipBase[r.product_id] || 0) + Number(r.qty || 0); });
  E.shipLots = {};   // 날짜별 출고 가능 LOT 캐시 (제품 선택 시 lazy 로드)
  E.freight = (d.freight || []).map(r => ({ kind: r.kind || "", origin: r.origin || "", dest: r.dest || "",
    dest_partner_id: r.dest_partner_id || null, carrier_id: r.carrier_id || null, courier: r.courier || "",
    vehicle: r.vehicle || "", waybill: r.waybill || "", cost: r.cost || "", vat_on: Number(r.vat) > 0, pay: r.pay || "", note: r.note || "" }));
  E.freightMonth = d.freight_month || { n: 0, cost: 0 }; E.freightPlaces = d.freight_places || [];
  E.mat = d.materials.filter(r => r.src !== "auto")
    .map(r => ({ material_id: r.material_id, prev_qty: r.prev_qty, in_qty: r.in_qty || "", real_qty: r.real_qty, order_date: r.order_date || "", order_qty: r.order_qty || "" }));
  E.autoMat = d.materials.filter(r => r.src === "auto");
  E.matIn = (d.mat_in || []).map(r => ({ material_id: r.material_id, qty: r.qty, made: r.made_date || "", expiry: r.expiry || "", note: r.note || "", partner: r.partner || "", price: r.price || "" }));
  // 발주됐는데 아직 입고 안 된 자재 → 입고 카드에 자동 제안 (입고량 비워두면 저장 안 됨)
  (d.pending_orders || []).forEach(o => {
    if (!E.matIn.some(x => x.material_id === o.material_id))
      E.matIn.push({ material_id: o.material_id, qty: "", made: "", expiry: "", partner: "", price: "",
        note: `발주 ${o.rec_date.slice(5)}${o.order_qty ? " · " + NF(o.order_qty) + (o.unit || "") : ""}${o.order_date ? " · " + o.order_date : ""}` });
  });
  E.lots = d.lots || [];
  E.semiProd = (d.semi_mat_prod || []).map(r => ({ material_id: r.material_id, batches: r.batches || "" }));
  for (const r of E.semiProd) await ensureSemiBom(r.material_id);   // 미리보기용 레시피 캐시
  E.usage = (d.usage || []).filter(u => !/^(semi|pallet):/.test(String(u.block || "")))   // 반제품 원재료 소비·파렛트 출고(서버 보관)는 화면 사용 목록에 안 넣음 → 저장 때 되돌아가 이중 차감되지 않게
    .map(u => ({ product_id: u.product_id, material_id: u.material_id, qty: u.qty, block: u.block || "" }));
  E.uratio = {};   // 이 날짜에서 '배합 선택'으로 적용한 배율 (표시 유지용)
  E.samples = []; E.sampleQty = {}; E.sampleKg = {};   // 샘플 생산 — 추가했지만 아직 자재가 없는 제품 · 샘플 수량(채우기용)
  E.uSrc = {};     // "pid|block" → {srcPid, srcBlock} — 다른 제품 배합을 가져와 쓰는 블록
  E.staff = d.staffing.map(mapStaffRow);
  E.prevStock = d.prev_stock; E.prevMaterials = d.prev_materials; E.prevDate = d.prev_date;
  E.matExpiry = d.mat_expiry || {};      // {material_id: {onhand, expired, batches[{exp,qty}]}} — 유통기한 만료 재고
  E.matDisposal = d.mat_disposal || [];  // 그날 확정 폐기 기록
  snapshotSaved();   // 이 날짜의 '저장된 값' 스냅샷 — 키패드가 이전 값을 보여주는 근거 (DB 추가 불필요)
  E.photos = d.photos || []; E.prevProdDate = d.prev_prod_date;
  E.checks = d.checks || []; renderChecks();
  $("eMemo").value = d.memo || "";
  E.version = d.version ?? null;   // 동시 편집 충돌 감지용 (저장 시 서버가 비교)
  E.notifiedVer = d.version ?? null;   // 이 버전까지는 '갱신됨' 알림을 이미 반영한 상태
  $("entryStateTitle").textContent = `${date} (${dowOf(date)}) 상태`;
  E.stateBase = d.exists
    ? `<span class="chip ok">저장된 기록</span> 수정 후 저장하면 덮어씁니다.<br>생산 ${d.production.length}건 · 출고 ${d.shipment.length}건 · 자재 ${d.materials.length}건`
    : `<span class="chip warn">미입력</span> 새 기록을 작성합니다.`;
  E.viewers = d.viewers || [];
  renderEntryViewers();
  await ensureBomAll();   // 자재 사용의 블록 판정·배합수 역산에 배합비 필요
  // (v1.136.0) 예전엔 0롤로 저장된 포장지를 불러올 때 자동으로 다시 계산했지만,
  //  안 쓴 포장지를 일부러 0으로 저장해도 다시 1롤로 채워지는 문제가 있어 제거 — 저장된 값을 그대로 보여준다.
  renderAll();
  E.dirty = false;   // 막 불러온 상태 = 저장된 상태
}
// 일일 입력 화면에서 사용자가 값을 바꾸면 '미저장' 표시 — 다른 화면 이동 시 저장 여부 확인에 사용
if ($("scr-entry")) {
  $("scr-entry").addEventListener("input", () => { if (!SAVING) E.dirty = true; });
  $("scr-entry").addEventListener("change", () => { if (!SAVING) E.dirty = true; });
}
/* ── 저장된 값 스냅샷 — 숫자칸 수정 시 '이전 저장값'을 보여주기 위함 ──
   서버에서 막 불러온 값이 곧 '마지막 저장값'이므로 DB에 따로 기록할 필요가 없다.
   저장하면 loadDay가 다시 돌면서 스냅샷도 새 값으로 갱신된다. */
function snapshotSaved() {
  const keyOf = {
    eMat: r => "m" + r.material_id,
    eMatIn: r => "i" + r.material_id,
    eSupIn: r => "i" + r.material_id,
    eProd: r => "p" + r.product_id,
    eShip: r => "s" + r.product_id + "|" + (r.partner_id || "") + "|" + (r.prod_date || ""),
    eUsage: r => "u" + r.product_id + "|" + r.material_id + "|" + (r.block || ""),
    eStaff: r => "t" + r.line_id,
  };
  const src = { eMat: E.mat, eMatIn: E.matIn, eProd: E.prod, eShip: E.ship, eUsage: E.usage, eStaff: E.staff };   // eSupIn은 eMatIn과 같은 배열
  E.saved = {};
  Object.entries(src).forEach(([tb, arr]) => {
    (arr || []).forEach(r => { E.saved[tb + ":" + keyOf[tb](r)] = { ...r }; });
  });
  // 자동 반영(src='auto') 행도 DB에 저장된 값이다 — 실사로 승격해 고칠 때 원래 값을 보여주려면 필요
  (E.autoMat || []).forEach(r => {
    const k = "eMat:m" + r.material_id;
    if (!E.saved[k]) E.saved[k] = { real_qty: r.real_qty, prev_qty: r.prev_qty, in_qty: r.in_qty, order_qty: r.order_qty };
  });
  E.savedKeyOf = keyOf;
}
/** 이 입력칸의 '이전 저장값' (없으면 null) */
function savedValueOf(el) {
  const tb = el.closest("tbody"); if (!tb || !E.saved) return null;
  const tr = el.closest("tr[data-i]"); if (!tr) return null;
  const f = el.dataset.f; if (!f) return null;
  const arr = { eMat: E.mat, eMatIn: E.matIn, eSupIn: E.matIn, eProd: E.prod, eShip: E.ship, eUsage: E.usage, eStaff: E.staff }[tb.id];
  const kf = E.savedKeyOf && E.savedKeyOf[tb.id];
  if (tb.id === "eSupIn") { const row = arr && arr[+tr.dataset.i]; const snap = row && E.saved["eMatIn:" + kf(row)]; const v = snap && snap[f]; return v === "" || v == null ? null : v; }
  if (!arr || !kf) return null;
  const row = arr[+tr.dataset.i]; if (!row) return null;
  const snap = E.saved[tb.id + ":" + kf(row)];
  if (!snap) return null;                       // 이번에 새로 추가한 행 = 이전 값 없음
  const v = snap[f];
  return v === "" || v == null ? null : v;
}
/* 동시 편집 — 같은 날짜를 보고 있는 사람 표시 (8초 폴링으로 실시간 갱신) */
function renderEntryViewers() {
  const v = E.viewers || [];
  $("entryState").innerHTML = (E.stateBase || "")
    + (v.length
      ? `<br><span style="color:#B45309; font-weight:700">⚠ ${v.map(esc).join(", ")}님이 지금 이 날짜를 보고 있습니다</span>`
        + `<br><span class="auto" style="font-size:11px">동시에 저장하면 늦게 저장한 내용만 남습니다 — 저장할 때 다시 확인합니다</span>`
      : "");
}
/* 다른 사용자가 이 날짜를 저장하면 알림 — [화면 갱신]으로 최신 내용 다시 불러오기 */
function showDayUpdated(ver, who) {
  if (E.notifiedVer === ver) return;      // 같은 버전으로 반복 알림하지 않음
  E.notifiedVer = ver;
  $("dayUpdHint").innerHTML =
    `<b>${esc(E.date)}</b> 기록을 ${who ? `<b>${esc(who)}</b>님이` : "다른 사용자가"} 방금 저장했습니다.<br>`
    + `지금 보고 있는 화면은 저장 전 내용이라, 이대로 저장하면 그 내용을 덮어쓰게 됩니다.<br>`
    + `<span style="color:var(--crit); font-weight:700">[화면 갱신]을 누르면 저장하지 않은 내 수정은 사라집니다.</span>`;
  $("dayUpdOverlay").classList.add("on");
}
window.closeDayUpd = () => $("dayUpdOverlay").classList.remove("on");
$("dayUpdReload").onclick = () => { closeDayUpd(); loadDay(E.date); toast("최신 내용으로 갱신했습니다"); };
const NEWMAT_OPTS = `<option value="__new_raw__">➕ 새 원재료 등록…</option><option value="__new_sub__">➕ 새 부재료 등록…</option>`;
let pendingNewMat = null;   // 일일 입력에서 신규 자재 등록 시, 저장 후 그 행에 자동 선택
function selHtml(list, val, field, nameKey = "name", extra = "", cls = "") {
  return `<select class="mini-sel ${cls}" data-f="${field}"><option value="">— 선택 —</option>${extra}` +
    list.map(o => `<option value="${o.id}" ${o.id === val ? "selected" : ""}>${esc(o[nameKey])}</option>`).join("") + "</select>";
}
/* 거래처 유형 — 콤마로 구분한 복수 유형(예: "판매처, 자재 공급처")을 배열/포함 판정으로 다룬다. */
const P_TYPES = ["판매처", "자재 공급처", "용역업체", "운송사", "물류창고"];   // 표준 유형 (체크박스·선택 목록)
// 자재 부가세 — 단가는 공급가(부가세 별도), 면세면 발주서·매입 통계에서 부가세 0원
const TAX_OPTS = [["0", "과세 — 단가 + 부가세 10%"], ["1", "면세 — 부가세 없음"]];
const tfChip = r => +r.taxfree === 1 ? ' <span class="chip cat" title="면세 — 발주서·매입 통계에 부가세 0원">면세</span>' : "";
function pTypes(p) { return String((p && p.type) || "").split(",").map(s => s.trim()).filter(Boolean); }
function pHasType(p, t) { return pTypes(p).includes(t); }
/* 거래처 select 옵션 — 유형별 optgroup으로 구분 표시.
   firstType이 맨 앞 그룹 (일일 입력=판매처, 발주서=자재 공급처), 나머지는 가나다순.
   복수 유형이면 firstType이 있으면 그 그룹에, 없으면 첫 유형 그룹에 한 번만 넣는다. */
function partnerOptGroups(selId, list, firstType = "판매처") {
  const by = {};
  (list || M.partner.filter(isSeller)).forEach(p => {
    const ts = pTypes(p);
    const t = ts.includes(firstType) ? firstType : (ts[0] || "기타");
    (by[t] = by[t] || []).push(p);
  });
  const order = Object.keys(by).sort((a, b) =>
    a === firstType ? -1 : b === firstType ? 1 : a.localeCompare(b, "ko"));
  return order.map(t => `<optgroup label="${esc(t)}">`
    + by[t].map(p => `<option value="${p.id}" ${p.id === selId ? "selected" : ""}>${esc(p.name)}</option>`).join("")
    + `</optgroup>`).join("");
}
/* 자재 select — 원재료/부재료를 optgroup으로 분리해 찾기 쉽게 (data-f / data-uf 는 호출부 지정) */
function matOptGroups(val, noCons) {
  const grp = (label, arr) => arr.length
    ? `<optgroup label="${label}">${arr.map(o => `<option value="${o.id}" ${o.id === val ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</optgroup>` : "";
  const semis = (M.semi || []).filter(s => s.status !== "단종" && s.status !== "중단");
  // 소모품: 사용중인 것 + 이미 고른 것만 (생산 자재 사용·배합비 select에는 넣지 않음)
  const cons = noCons ? [] : (M.cons || []).filter(c => c.status !== "중단" || c.id === val);
  const equip = noCons ? [] : (M.equip || []).filter(c => c.status !== "중단" || c.id === val);
  return grp("원재료", M.raw) + grp("부재료", M.sub) + grp("🧫 반제품", semis) + grp("🧽 소모품", cons) + grp("🔧 비품", equip);
}
function matSel(val, dataAttr, extra = "", cls = "nm", noCons = false) {
  return `<select class="mini-sel ${cls}" ${dataAttr}><option value="">— 자재 —</option>${extra}${matOptGroups(val, noCons)}</select>`;
}
function renderAll() { renderProd(); renderSemiProd(); renderShip(); renderFreight(); renderMatIn(); renderMat(); renderStaff(); renderUsage(); renderNeed(); renderPhotos(); }

/* 제품별 자재 사용 (material_usage) — 금액(단가×사용량)은 admin 전용 표시.
   원재료/부재료 섹션으로 분리 — 각 섹션에서 바로 추가 가능. block 값은 데이터에만 보존. */
// 제품이 가진 배합 블록 목록 (반죽·토핑 우선, 그 외 '')
function productDisplayBlocks(pid) {
  const s = new Set();
  (BOMALL?.[pid] || []).forEach(b => s.add(b.block || ""));
  E.usage.filter(u => u.product_id === pid).forEach(u => s.add(u.block || ""));
  const order = ["반죽", "토핑", ""];
  return [...s].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
// 생산실적 배합 칸과 동기화할 대표 블록 (반죽 우선)
function primaryBatchBlock(pid) {
  const s = new Set((BOMALL?.[pid] || []).map(b => b.block || ""));
  if (s.has("반죽")) return "반죽";
  if (s.has("") && s.size === 1) return "";
  return [...s].find(b => b) ?? "";
}
// 이 블록의 표시 배율: 적용값 > (반죽=생산실적 배합) > 사용량 역산 > 1
function blockRatio(pid, block) {
  if (E.uratio[pid + "|" + block] != null) return E.uratio[pid + "|" + block];
  if (block === primaryBatchBlock(pid)) {
    const pr = E.prod.find(r => r.product_id === pid);
    if (pr && Number(pr.batches) > 0) return Number(pr.batches);
  }
  const y = productById(pid)?.batch_yield || 0;
  for (const b of (BOMALL?.[pid] || []).filter(x => (x.block || "") === block && Number(x.batch_qty) > 0)) {
    const u = E.usage.find(u => u.product_id === pid && u.material_id === b.material_id && (u.block || "") === block);
    if (u && Number(u.qty) > 0) {
      const m = materialById(b.material_id);
      let per = Number(b.batch_qty);
      if (m) per *= unitFactor(b.unit, m.unit);
      if (per > 0) return Math.round(Number(u.qty) / per * 10) / 10;
    }
  }
  return 1;
}
function blockStepperHtml(pid, block) {
  const cur = blockRatio(pid, block);
  const applied = E.uratio[pid + "|" + block] != null;
  const src = (E.uSrc || {})[pid + "|" + block];
  const srcChip = src
    ? `<span class="chip warn" style="margin-left:4px" title="'${esc(productById(src.srcPid)?.name || "?")}'의 ${src.srcBlock || "기본"} 배합을 가져와 사용 중 — ±0.5도 그 배합 기준">📥 ${esc((productById(src.srcPid)?.name || "?").slice(0, 12))}</span>` : "";
  return `<span class="chip ${applied ? "ok" : "cat"} num" style="margin-left:6px" title="이 배합의 배율">${NF(cur)}배합${applied ? " ✓" : ""}</span>${srcChip}
    <button class="btn sm num" data-ustep="${pid}|${block}|-">−0.5</button>
    <button class="btn sm num" data-ustep="${pid}|${block}|+">+0.5</button>
    <button class="btn sm" data-ustep="${pid}|${block}|d">기본</button>`;
}
/* 📥 다른 제품 배합 가져오기 — 타 제품의 반죽/토핑 배합비를 이 제품의 사용량으로 (간헐 사용 케이스) */
function recipeImportSel(pid) {
  if (!BOMALL) return "";
  const opts = [];
  Object.entries(BOMALL).forEach(([spidS, brows]) => {
    const spid = +spidS;
    if (spid === pid) return;   // 자기 배합은 스테퍼(±0.5)가 담당
    const p = productById(spid);
    if (!p || p.status === "단종") return;
    [...new Set(brows.map(b => b.block || ""))].forEach(bk => {
      opts.push(`<option value="${spid}|${bk}">${esc(p.name)} — ${bk || "기본"}</option>`);
    });
  });
  if (!opts.length) return "";
  const active = Object.keys(E.uSrc || {}).some(k => k.startsWith(pid + "|"));
  return `<select class="mini-sel" data-uimport="${pid}" style="max-width:200px; font-size:11.5px;"
    title="간혹 다른 제품의 반죽·토핑을 만들 때 — 그 제품 배합비를 이 제품 사용량으로 가져옵니다">
    <option value="">📥 다른 제품 배합 가져오기</option>
    ${active ? '<option value="__revert__">↩ 가져온 배합 되돌리기</option>' : ""}
    ${opts.join("")}</select>`;
}
function usageGroupHtml(pid, title, sub, buttons, addBar, sampleBlk) {
  const admin = canM("mat_amt");   // 자재 금액 열람
  const nCols = admin ? 5 : 4;
  let gAmt = 0, gMiss = 0;
  // 샘플 그룹 = 제품 없음(product_id null) + block 'sample:<제품id>' · 기타 사용 그룹은 샘플 행 제외
  const items = E.usage.map((u, ui) => ({ u, ui })).filter(x => x.u.product_id === pid
    && (sampleBlk ? x.u.block === sampleBlk : !isSampleBlk(x.u.block)));
  const kindOf = u => { const m = materialById(u.material_id); return m ? (isSupKind(m.kind) ? "sub" : m.kind) : (u.sec || "raw"); };   // 소모품은 부재료 칸에 표시
  const rowHtml = ({ u, ui }) => {
      const m = materialById(u.material_id) || {};
      const amt = Number(u.qty) > 0 && m.unit_price > 0 ? Number(u.qty) * m.unit_price : null;
      if (amt != null) gAmt += amt;
      else if (Number(u.qty) > 0 && u.material_id) gMiss++;
      const kc = m.kind ? `<span class="kchip kchip-${m.kind}" title="${kindKo(m.kind)}">${kindKo(m.kind)}</span>` : "";
      // 납품처 지정 자재 표시 (배합비에 거래처가 지정된 자재 — 복수 가능)
      const bomP = pid != null ? (BOMALL?.[pid] || []).find(x =>
        x.material_id === u.material_id && (x.block || "") === (u.block || "") && bomPartnerIds(x).length) : null;
      const pchipNames = bomP ? bomPartnerIds(bomP)
        .map(id => (M.partner.find(p => p.id === id) || {}).name).filter(Boolean) : [];
      const pchip = pchipNames.length ? `<span class="chip cat" style="font-size:10px" title="이 자재는 지정 납품처용 — 계획 거래처 분배의 그 거래처 몫으로 계산됩니다">🏢 ${esc(pchipNames.join(", ").slice(0, 20))}</span>` : "";
      // 툴팁: 개수 자재는 나눗셈 근거, 금액 셀은 곱셈 근거를 그대로 보여줌
      const prodRow = pid != null ? E.prod.find(x => x.product_id === pid) : null;
      const qtyTip = isCountMat(m) && prodRow
        ? `개수 자재 자동 계산: 생산(분배) 수량 ÷ 개입수 ${NF(m.pack_count)} (올림)` : "";
      // 샘플 그룹 g 입력: kg 자재는 g로 보여 주고 입력값 ÷ 1000으로 저장
      const toG = sampleBlk && sampleInG(sampleKeyOf(sampleBlk)) && unitFactor(m.unit, "g") === 1000;   // kg·L 자재
      const qv = toG ? (u.qty === "" || u.qty == null ? "" : (isFinite(Number(u.qty)) ? String(Math.round(Number(u.qty) * 1e6) / 1e3) : u.qty)) : (u.qty ?? "");
      return `<tr data-ui="${ui}">
        <td style="display:flex; align-items:center; gap:4px;">${kc}${matSel(u.material_id, 'data-uf="material_id"', NEWMAT_OPTS, "nm", true)}${pchip}</td>
        <td class="r"><input class="mini-input num" data-uf="qty" ${toG ? 'data-ug="1"' : ""} value="${esc(String(qv))}" ${qtyTip ? `title="${qtyTip}"` : (toG ? `title="${isLiter(m.unit) ? "ml" : "g"}로 입력 — 저장은 ${esc(m.unit)}로 자동 환산"` : "")}></td>
        <td class="auto">${toG ? `<b style="color:#B45309;">${isLiter(m.unit) ? "ml" : "g"}</b>` : esc(m.unit || "")}</td>
        ${admin ? `<td class="r auto" ${amt != null ? `title="사용량 ${NF(u.qty)} × 단가 ${NF(m.unit_price)}원"` : ""}>${amt != null ? NF(Math.round(amt)) : (Number(u.qty) > 0 ? '<span class="auto">단가 미입력</span>' : "—")}</td>` : ""}
        <td><button class="btn ghost sm" data-udel>삭제</button></td></tr>`;
    };
  const pidKey = pid ?? 0;   // 기타 사용(제품 없음) 그룹은 0으로 표기 — 핸들러에서 null로 복원
  // 하단 검색+추가 (블록·구분별)
  const searchRow = block => addBar ? `<tr><td colspan="${nCols}" style="padding:5px 10px 9px;">
      <input class="mini-input" list="qaMatRaw" data-usearch="${pidKey}|${block}|raw" placeholder="🔍 원재료" style="width:150px; text-align:left">
      <button class="btn ghost sm" data-uadd="${pidKey}|${block}|raw">＋원재료</button>
      <span style="display:inline-block; width:14px"></span>
      <input class="mini-input" list="qaMatSub" data-usearch="${pidKey}|${block}|sub" placeholder="🔍 부재료" style="width:150px; text-align:left">
      <button class="btn ghost sm" data-uadd="${pidKey}|${block}|sub">＋부재료</button></td></tr>` : "";
  const blocks = pid != null ? productDisplayBlocks(pid) : [];
  const multi = blocks.some(b => b === "반죽" || b === "토핑");
  let bodyHtml;
  if (pid != null && multi) {
    // 배합 블록(반죽/토핑)별 섹션 — 각 블록에 배합수 스테퍼, 자재는 원(원재료)/부(부재료) 칩으로 구분
    const BL = { "반죽": "🍞 반죽 배합", "토핑": "🍪 토핑 배합", "": "📦 기타 · 포장 (배합 무관)" };
    bodyHtml = blocks.map(bk => {
      const brows = items.filter(x => (x.u.block || "") === bk)
        .sort((a, b2) => (kindOf(a.u) === "sub") - (kindOf(b2.u) === "sub"));
      const rowsH = brows.map(rowHtml).join("");
      const stepper = (bk === "반죽" || bk === "토핑") ? blockStepperHtml(pid, bk) : "";
      const head = `<tr><td colspan="${nCols}" style="background:var(--bg); font-size:11.5px; font-weight:800; color:var(--muted); padding:6px 10px;">${BL[bk] || "기타"} ${stepper}</td></tr>`;
      const emptyH = rowsH ? "" : `<tr><td colspan="${nCols}" class="auto" style="font-size:12px; padding:3px 10px;">${bk === "" ? "포장·기타 자재를 아래에서 추가하세요" : "±0.5로 배합 수를 누르면 배합비대로 자동 입력됩니다"}</td></tr>`;
      return head + rowsH + emptyH + searchRow(bk);
    }).join("");
  } else {
    // 단일(배합 블록 없음)·기타 사용: 원재료/부재료 섹션
    const SEC = { raw: "🌾 원재료", sub: "📦 부재료" };
    const secHtml = kind => {
      const rows = items.filter(x => kindOf(x.u) === kind).map(rowHtml).join("");
      const label = kind === "raw" ? "원재료" : "부재료";
      const head = `<tr><td colspan="${nCols}" style="background:var(--bg); font-size:11.5px; font-weight:800; color:var(--muted); padding:5px 10px;">${SEC[kind]}</td></tr>`;
      const emptyMsg = pid == null ? (sampleBlk ? `배합비에 ${label}가 없습니다 — 아래에서 추가하세요` : `사용한 ${label}를 아래에서 추가하세요`)
        : (kind === "raw" ? "배합 수를 입력하면 배합비대로 자동 입력됩니다" : "포장지·박스 등 부재료 사용을 아래에서 추가하세요");
      const empty = rows ? "" : `<tr><td colspan="${nCols}" class="auto" style="font-size:12px; padding:4px 10px;">${emptyMsg}</td></tr>`;
      const sb = sampleBlk || "";
      const foot = addBar ? `<tr><td colspan="${nCols}" style="padding:5px 10px 9px;">
        <input class="mini-input" list="${kind === "raw" ? "qaMatRaw" : "qaMatSub"}" data-usearch="${pidKey}|${sb}|${kind}"
          placeholder="🔍 ${label} 검색 후 Enter" style="width:220px; text-align:left">
        <button class="btn ghost sm" data-uadd="${pidKey}|${sb}|${kind}" style="margin-left:6px;">＋ ${label} 추가</button></td></tr>` : "";
      return head + rows + empty + foot;
    };
    bodyHtml = secHtml("raw") + secHtml("sub");
  }
  const foot = admin && gAmt > 0
    ? `<tr style="font-weight:700; background:var(--bg);"><td>자재비 합계</td><td></td><td></td>
       <td class="r num">${NF(Math.round(gAmt))}원${gMiss ? ` <span class="auto" style="font-weight:400">(단가 미입력 ${gMiss}종 제외)</span>` : ""}</td><td></td></tr>` : "";
  const impSel = (pid != null && addBar) ? recipeImportSel(pid) : "";
  return `<div class="ugroup">
    <div class="ughead"><span class="uno">${title}</span>
      <span class="auto num">${sub}</span>
      <span class="spacer"></span>${impSel}${buttons}</div>
    <div class="tbl-wrap"><table>
      <thead><tr><th>자재명</th><th class="r">사용량</th><th>단위</th>${admin ? '<th class="r">금액(원)</th>' : ""}<th></th></tr></thead>
      <tbody class="num">${bodyHtml}${foot}</tbody></table></div>
  </div>`;
}

/* ── 샘플 생산 — 판매용 생산(생산실적)과 별개로 샘플로 만든 제품의 자재 사용 기록 ──
   저장: material_usage(product_id NULL, block 'sample:<제품id>') → 자재 재고에서 차감, 제품 생산·재고·원가에는 안 들어감.
   [＋ 샘플 추가]로 제품을 고르면 그 제품 배합비의 원·부자재가 전부 나오고, 사용량을 적거나 '샘플 수량'으로 자동 채운다.
   사용량을 안 적은(빈·0) 행은 저장하지 않는다. */
const isSampleBlk = b => String(b || "").startsWith("sample:");
// 샘플 키 = 등록 제품 id("12") 또는 직접 입력 이름("t:초코 신제품"). block = 'sample:' + 키
const sampleKeyOf = blk => String(blk || "").slice(7);
const sampleIsFree = key => String(key).startsWith("t:");
const sampleName = key => sampleIsFree(key) ? String(key).slice(2) : ((productById(+key) || {}).name || "(삭제된 제품)");
function sampleKeys() {
  const out = [];
  (E.usage || []).forEach(u => { if (u.product_id == null && isSampleBlk(u.block)) { const k = sampleKeyOf(u.block); if (k && !out.includes(k)) out.push(k); } });
  (E.samples || []).forEach(k => { if (!out.includes(k)) out.push(k); });
  return out;
}
// 샘플은 g로 적는 경우가 많아 kg 자재도 기본 g로 입력·표시 (저장은 자재 재고 단위 kg로 환산) — 그룹마다 [g ⇄ kg] 전환
const sampleInG = key => !((E.sampleKg || {})[key]);
function sampleSectionHtml() {
  const keys = sampleKeys();
  const prods = (M.product || []).filter(p => !p.is_semi && p.status !== "단종");
  const groups = keys.map(key => {
    const free = sampleIsFree(key), sq = (E.sampleQty || {})[key] ?? "", g = sampleInG(key);
    const btns = (free ? "" : `<span class="auto" style="font-size:12px;">샘플 수량</span>
      <input class="mini-input num" data-sampleqty="${esc(key)}" value="${esc(sq)}" placeholder="개" style="width:64px;" title="만든 샘플 개수 — [배합비대로 채우기]를 누르면 배합비 비율로 사용량을 계산해 넣습니다">
      <button class="btn ghost sm" data-samplefill="${esc(key)}" title="샘플 수량 × 배합비로 원재료 사용량, 개수 자재는 ÷ 개입수(올림)로 채웁니다 — 직접 고쳐도 됩니다">배합비대로 채우기</button>`)
      + `<button class="btn ghost sm" data-sampleunit="${esc(key)}" title="kg 자재의 사용량을 ${g ? "kg" : "g"}로 바꿔 입력합니다 (저장은 자동 환산)">⚖ ${g ? "g 입력 → kg로" : "kg 입력 → g로"}</button>
      <button class="btn ghost sm" data-sampledel="${esc(key)}" style="color:var(--crit);">샘플 삭제</button>`;
    return usageGroupHtml(null, `🧪 샘플 — ${esc(sampleName(key))}${free ? ' <span class="chip cat" style="font-size:10px;">직접 입력</span>' : ""}`,
      g ? "kg 자재는 g로 입력 · 자재만 차감" : "생산·재고엔 안 들어가고 자재만 차감", btns, true, "sample:" + key);
  }).join("");
  return `<div class="ugroup" style="border-style:dashed;">
    <div class="ughead"><span class="uno">🧪 샘플 생산</span>
      <span class="auto">샘플로 만든 제품의 원·부자재 사용 — 등록 제품을 고르면 배합비의 원·부자재가 전부 나오고, 없는 이름은 직접 입력해 자재를 추가합니다 (사용량 적은 것만 저장)</span></div>
    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; padding:6px 10px 10px;">
      <input id="eSampleName" class="mini-input" list="eSampleDl" placeholder="🔍 제품 선택 또는 직접 입력" autocomplete="off" style="min-width:260px; text-align:left;">
      <datalist id="eSampleDl">${prods.map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>
      <button class="btn sm" data-sampleadd="1">＋ 샘플 추가</button>
      <span class="auto" style="font-size:11.5px;">목록에 없는 이름을 쓰면 '직접 입력' 샘플로 추가됩니다</span>
    </div></div>` + groups;
}
async function sampleAddByName(name) {
  name = String(name || "").trim();
  if (!name) { toast("샘플 제품을 고르거나 이름을 입력하세요"); return; }
  const p = (M.product || []).find(x => x.name === name);
  const key = p ? String(p.id) : "t:" + name.slice(0, 40);
  if (sampleKeys().includes(key)) { toast(`'${sampleName(key)}' 샘플이 이미 있습니다`); return; }
  E.samples = E.samples || []; E.samples.push(key);
  if (!p) {   // 직접 입력 — 배합비 없음, 아래 검색으로 자재 추가
    renderUsage();
    toast(`🧪 '${name}' 샘플(직접 입력)을 추가했습니다 — 아래 검색칸으로 쓴 원·부재료를 넣으세요`);
    return;
  }
  await ensureBomAll();
  const blk = "sample:" + key, seen = new Set(); let n = 0;
  const list = (BOMALL[p.id] || []).slice().sort((a, b) => {   // 원재료 → 부재료 순
    const ka = isSupKind((materialById(a.material_id) || {}).kind) ? 1 : 0, kb = isSupKind((materialById(b.material_id) || {}).kind) ? 1 : 0;
    return ka - kb; });
  list.forEach(b => {
    if (!b.material_id || seen.has(b.material_id) || !materialById(b.material_id)) return;
    seen.add(b.material_id); n++;
    E.usage.push({ product_id: null, material_id: b.material_id, qty: "", block: blk });
  });
  renderUsage();
  toast(n ? `🧪 '${p.name}' 샘플 — 배합비 자재 ${n}종을 꺼냈습니다. 사용량을 적거나 샘플 수량 입력 후 [배합비대로 채우기]`
          : `'${p.name}' 배합비가 없습니다 — 아래 검색으로 자재를 추가하세요`);
}
async function sampleFill(key) {
  if (sampleIsFree(key)) return;
  await ensureBomAll();
  const pid = +key;
  const n = Number(String((E.sampleQty || {})[key] ?? "").replace(/,/g, ""));
  if (!(n > 0)) { toast("샘플 수량(개)을 먼저 입력하세요"); return; }
  const blk = "sample:" + key, y = Number((productById(pid) || {}).batch_yield) || 0, agg = {};
  (BOMALL[pid] || []).forEach(b => {
    const m = materialById(b.material_id); if (!m) return;
    let q;
    if (isCountMat(m)) q = Number(m.pack_count) > 0 ? n / Number(m.pack_count) : n;   // 개수 자재: 개수 ÷ 개입수 (아래에서 올림)
    else {
      q = Number(b.batch_qty) > 0 && y > 0 ? Number(b.batch_qty) * n / y : Number(b.qty_per_unit || 0) * n;
      q *= unitFactor(b.unit, m.unit);
    }
    agg[b.material_id] = (agg[b.material_id] || 0) + q;
  });
  let c = 0;
  Object.entries(agg).forEach(([k, q]) => {
    const mid = +k, m = materialById(mid);
    q = isCountMat(m) ? Math.ceil(q - 1e-9) : Math.round(q * 1e6) / 1e6;
    const ex = E.usage.find(u => u.product_id == null && u.block === blk && u.material_id === mid);
    if (ex) ex.qty = q; else E.usage.push({ product_id: null, material_id: mid, qty: q, block: blk });
    c++;
  });
  renderUsage();
  toast(c ? `샘플 ${NF(n)}개 기준으로 ${c}종 사용량을 채웠습니다 — 확인 후 저장하세요` : "배합비가 없어 채울 자재가 없습니다");
}
function renderUsage() {
  const box = $("eUsage");
  if (!E.date) { box.innerHTML = '<div class="auto">달력에서 날짜를 선택하세요</div>'; return; }
  $("qaMatRaw").innerHTML = M.raw.map(o => `<option value="${esc(o.name)}">`).join("");   // 섹션별 검색용
  $("qaMatSub").innerHTML = M.sub.map(o => `<option value="${esc(o.name)}">`).join("");
  // 생산실적과 연동: 그룹 = 생산실적의 제품 (순서 동일)
  const mainPids = [];
  E.prod.forEach(r => { if (r.product_id && !mainPids.includes(r.product_id)) mainPids.push(r.product_id); });
  const orphanPids = [];
  (E.usage || []).forEach(u => {
    // 반제품 원재료 소비는 '반제품 생산' 섹션에서 관리 — 자재 사용 카드에는 표시하지 않음
    if ((productById(u.product_id) || {}).is_semi) return;
    if (u.product_id && !mainPids.includes(u.product_id) && !orphanPids.includes(u.product_id))
      orphanPids.push(u.product_id);
  });
  let h = mainPids.map((pid, gi) => {
    const p = productById(pid);
    const prodRow = E.prod.find(r => r.product_id === pid);
    // 배합 스테퍼는 반죽/토핑 블록별로 usageGroupHtml 안에서 렌더 (그룹 헤더는 제목만)
    return usageGroupHtml(pid,
      `${gi + 1}. ${esc(p ? p.name : "(삭제된 제품)")}`,
      prodRow && prodRow.prod_qty ? "생산 " + NF(Number(prodRow.prod_qty)) + "개" : "생산수량 미입력",
      "", true);
  }).join("");
  if (!mainPids.length) h += '<div class="auto" style="margin-bottom:8px;">생산실적에 제품을 추가하면 제품별 그룹이 생깁니다 — 생산과 무관한 사용은 아래 \'기타 사용\'에 기록하세요</div>';
  if (orphanPids.length) {
    h += `<div style="font-size:11.5px; font-weight:700; color:var(--warn); margin:12px 0 8px;">
      ⚠ 아래는 생산실적에 없는 제품의 사용 기록입니다 (엑셀 임포트분 또는 생산 행 삭제로 남은 기록) —
      [생산실적에 추가]로 연결하거나 [기록 삭제]로 정리하세요</div>`;
    h += orphanPids.map(pid => {
      const p = productById(pid);
      return usageGroupHtml(pid,
        `${esc(p ? p.name : "(삭제된 제품)")}`, "생산실적 없음",
        `<button class="btn sm" data-uprod="${pid}">생산실적에 추가</button>
         <button class="btn sm" style="color:var(--crit)" data-uclear="${pid}">기록 삭제</button>`);
    }).join("");
  }
  // 기타 사용 (생산 외) — 제품 없이 쓴 자재. 생산실적과 무관하게 항상 입력 가능
  h += usageGroupHtml(null, "기타 사용 (생산 외)",
    "빵 생산과 무관한 사용 — 테스트·청소·타용도 등", "", true);
  h += sampleSectionHtml();
  if (canM("mat_amt")) {
    let tot = 0;
    E.usage.forEach(u => {
      const m = materialById(u.material_id);
      if (m && m.unit_price > 0 && Number(u.qty) > 0) tot += Number(u.qty) * m.unit_price;
    });
    if (tot > 0) h += `<div class="num" style="text-align:right; font-weight:800; font-size:13px; margin-top:6px;">
      이날 자재비 총합계 (단가 입력분): ${NF(Math.round(tot))}원</div>`;
  }
  box.innerHTML = h;
}
$("eUsage").addEventListener("input", e => {
  if (e.target.dataset.sampleqty) { (E.sampleQty = E.sampleQty || {})[e.target.dataset.sampleqty] = e.target.value; return; }
  const tr = e.target.closest("tr[data-ui]"); if (!tr) return;
  const f = e.target.dataset.uf; if (!f) return;
  const u = E.usage[+tr.dataset.ui];
  if (f === "material_id" && String(e.target.value).startsWith("__new_")) {
    pendingNewMat = { list: "usage", index: +tr.dataset.ui };
    const kind = e.target.value === "__new_raw__" ? "raw" : "sub";
    e.target.value = u.material_id || "";
    openMaster(kind, null);
    return;
  }
  u[f] = e.target.tagName === "SELECT"
    ? (e.target.value ? +e.target.value : null)
    : e.target.value;
  if (f === "qty" && e.target.dataset.ug) {   // 샘플 g 입력 → kg로 저장
    const raw = e.target.value.trim(), n = Number(raw.replace(/,/g, ""));
    u.qty = raw === "" ? "" : (isFinite(n) ? Math.round(n * 1000) / 1e6 : raw);
  }
  if (e.target.tagName === "SELECT") { renderUsage(); return; }
  if (f === "qty" && canM("mat_amt") && tr.cells[3]) {   // 금액 제자리 갱신 (포커스 유지)
    const m = materialById(u.material_id) || {};
    tr.cells[3].textContent = Number(u.qty) > 0 && m.unit_price > 0
      ? NF(Math.round(Number(u.qty) * m.unit_price))
      : (Number(u.qty) > 0 ? "단가 미입력" : "—");
    tr.cells[3].title = Number(u.qty) > 0 && m.unit_price > 0
      ? `사용량 ${NF(u.qty)} × 단가 ${NF(m.unit_price)}원` : "";
  }
});
/* 하단 검색으로 행 추가 — 해당 블록(반죽/토핑/'')·구분(원/부) 안에서만 검색 */
function usageAddByName(pid, name, kind, block) {
  const list = kind === "raw" ? M.raw : kind === "sub" ? M.sub : M.raw.concat(M.sub);
  const label = kind === "raw" ? "원재료" : kind === "sub" ? "부재료" : "자재";
  let hit = list.find(o => o.name === name);
  if (!hit) {
    const cands = list.filter(o => o.name.toLowerCase().includes(name.toLowerCase()));
    if (!cands.length) return toast(`${label}에서 '${name}' 검색 결과 없음`);
    if (cands.length > 1) return toast(`'${name}' 검색 결과 ${cands.length}건 — 목록에서 정확한 이름을 선택하세요`);
    hit = cands[0];
  }
  E.usage.push({ product_id: pid, material_id: hit.id, qty: "", block: block || "", sec: kind });
  renderUsage();
  toast(`'${hit.name}' 행 추가됨${block ? ` (${block})` : ""}`);
}
// 📥 다른 제품 배합 가져오기 — 선택 시 그 배합비의 자재·수량을 이 제품의 해당 블록에 채움
$("eUsage").addEventListener("change", async e => {
  const imp = e.target.closest("[data-uimport]");
  if (!imp || !imp.value) return;
  E.uSrc = E.uSrc || {};
  const pid = +imp.dataset.uimport;
  const val = imp.value;
  imp.value = "";
  if (val === "__revert__") {   // 가져온 배합 전부 해제 (그 블록 행 삭제)
    Object.keys(E.uSrc).filter(k => k.startsWith(pid + "|")).forEach(k => {
      const bk = k.split("|")[1];
      E.usage = E.usage.filter(u => !(u.product_id === pid && (u.block || "") === bk));
      delete E.uSrc[k];
      delete E.uratio[k];
    });
    renderUsage();
    toast("↩ 가져온 배합을 해제했습니다 — 배합 수(±0.5)를 누르면 이 제품 배합비로 채워집니다");
    return;
  }
  const [spidS, srcBlock] = val.split("|");
  const spid = +spidS;
  const destBlock = srcBlock;   // 가져온 배합은 같은 블록 이름(반죽→반죽, 토핑→토핑)으로 들어감
  const srcName = productById(spid)?.name || "?";
  const exist = E.usage.filter(u => u.product_id === pid && (u.block || "") === destBlock).length;
  if (exist && !confirm(`이 제품의 '${destBlock || "기본"}' 자재 ${exist}건을\n'${srcName}'의 ${srcBlock || "기본"} 배합으로 교체할까요?`)) return;
  E.usage = E.usage.filter(u => !(u.product_id === pid && (u.block || "") === destBlock));
  E.uSrc[pid + "|" + destBlock] = { srcPid: spid, srcBlock };
  await setBatchRatio(pid, 1, destBlock);   // 1배합으로 채움 — 이후 ±0.5 스테퍼도 이 배합 기준
});
$("eUsage").addEventListener("keydown", e => {
  if (e.target.id === "eSampleName" && e.key === "Enter") { e.preventDefault(); sampleAddByName(e.target.value); return; }
  const inp = e.target.closest("[data-usearch]");
  if (inp && e.key === "Enter") {
    e.preventDefault();
    const v = inp.value.trim();
    const [pidS, block, kind] = inp.dataset.usearch.split("|");
    if (v) { usageAddByName(+pidS || null, v, kind, block); }   // 0 = 기타 사용(제품 없음)
  }
});
$("eUsage").addEventListener("click", async e => {
  const sAdd = e.target.closest("[data-sampleadd]");
  if (sAdd) { await sampleAddByName(($("eSampleName") || {}).value); return; }
  const sFill = e.target.closest("[data-samplefill]");
  if (sFill) { await sampleFill(sFill.dataset.samplefill); return; }
  const sUnit = e.target.closest("[data-sampleunit]");
  if (sUnit) { const k = sUnit.dataset.sampleunit; E.sampleKg = E.sampleKg || {}; E.sampleKg[k] = !E.sampleKg[k]; renderUsage(); return; }
  const sDel = e.target.closest("[data-sampledel]");
  if (sDel) {
    const key = sDel.dataset.sampledel, blk = "sample:" + key;
    const n = E.usage.filter(u => u.product_id == null && u.block === blk).length;
    if (n && !confirm(`샘플 '${sampleName(key)}'의 자재 ${n}건을 지울까요?\n저장하면 반영됩니다.`)) return;
    E.usage = E.usage.filter(u => !(u.product_id == null && u.block === blk));
    E.samples = (E.samples || []).filter(x => x !== key);
    renderUsage(); return;
  }
  const del = e.target.closest("[data-udel]");
  if (del) { E.usage.splice(+del.closest("tr[data-ui]").dataset.ui, 1); renderUsage(); return; }
  const add = e.target.closest("[data-uadd]");
  if (add) {   // 하단 [＋ 추가]: 검색어 있으면 그 자재로, 없으면 그 블록·구분에 빈 행
    const [pidS, block, kind] = add.dataset.uadd.split("|");
    const pid = +pidS || null;   // 0 = 기타 사용(제품 없음)
    const inp = $("eUsage").querySelector(`[data-usearch="${pidS}|${block}|${kind}"]`);
    const v = inp && inp.value.trim();
    if (v) usageAddByName(pid, v, kind, block);
    else { E.usage.push({ product_id: pid, material_id: null, qty: "", block: block || "", sec: kind }); renderUsage(); }
    return;
  }
  const toProd = e.target.closest("[data-uprod]");
  if (toProd) {
    const pid = +toProd.dataset.uprod;
    if (!E.prod.some(r => r.product_id === pid)) {
      E.prod.push({ product_id: pid, line_id: null, plan_qty: "", prod_qty: "", defect_qty: "", lotSplits: [], expiry: "" });
      renderProd(); renderUsage();
      toast("생산실적에 추가됨 — 생산수량을 입력하세요");
    }
    return;
  }
  const clear = e.target.closest("[data-uclear]");
  if (clear) {
    const pid = +clear.dataset.uclear;
    const p = productById(pid);
    const n = E.usage.filter(u => u.product_id === pid).length;
    if (!confirm(`'${p ? p.name : "?"}'의 사용 기록 ${n}건을 삭제할까요?\n저장 시 DB에 반영됩니다.`)) return;
    E.usage = E.usage.filter(u => u.product_id !== pid);
    renderUsage();
    return;
  }
  const step = e.target.closest("[data-ustep]");
  if (step) {
    const [pidS, block, op] = step.dataset.ustep.split("|");
    const pid = +pidS;
    const cur = blockRatio(pid, block);
    // − 는 0.5씩 줄이되 0.5 이하에선 절반으로 (0.5 → 0.25), 0 이하로는 안 내려감
    const next = op === "d" ? 1 : op === "+" ? cur + 0.5 : (cur > 0.5 ? cur - 0.5 : cur / 2);
    setBatchRatio(pid, next, block);
    return;
  }
});
// 생산행에서 제품이 빠지면(행 삭제·제품 변경) 그 제품의 자재 사용 기록도 함께 정리
function cleanupUsageFor(pid) {
  if (!pid || E.prod.some(r => r.product_id === pid)) return;   // 같은 제품의 다른 생산행이 있으면 유지
  const n = E.usage.filter(u => u.product_id === pid).length;
  if (!n) return;
  E.usage = E.usage.filter(u => u.product_id !== pid);
  Object.keys(E.uratio).forEach(k => { if (k.startsWith(pid + "|")) delete E.uratio[k]; });
  if (E.uSrc) Object.keys(E.uSrc).forEach(k => { if (k.startsWith(pid + "|")) delete E.uSrc[k]; });
  renderUsage();
  toast(`'${productById(pid)?.name || "?"}' 자재 사용 ${n}건도 함께 제거됨 (저장 시 반영)`);
}
// 생산행에 제품을 선택하면 배합비 전체(반죽·토핑·포장 부재료)를 자동으로 채움.
// 이미 사용 기록이 있는 블록은 건드리지 않음 — 배합 수를 나중에 입력하면 대표 블록만 그 배율로 갱신
async function autoFillUsage(pid) {
  if (!pid) return;
  await ensureBomAll();
  const blocks = [...new Set((BOMALL[pid] || []).map(b => b.block || ""))];
  if (!blocks.length) return;   // 배합비 미등록 — 자동 채움 없음
  const pr = E.prod.find(r => r.product_id === pid);
  const primary = primaryBatchBlock(pid);
  const ratio = pr && Number(pr.batches) > 0 ? Number(pr.batches) : 1;
  let filled = false;
  for (const bk of blocks) {
    if (E.usage.some(u => u.product_id === pid && (u.block || "") === bk)) continue;
    const r = bk === primary ? ratio : 1;
    if (await applyBatchUsage(pid, r, bk, true)) {
      E.uratio[pid + "|" + bk] = r;
      filled = true;
    }
  }
  if (filled) {
    renderUsage();
    toast(`'${productById(pid)?.name || "?"}' 배합비 자재(원·부재료) 자동 입력됨`);
  }
}
// 배합 배율 스테퍼(±0.5/기본값) → 그 블록(반죽/토핑)의 배합비 × 배율로 자재 사용량 입력.
// 반죽(대표 블록)만 생산실적 배합 칸·계획과 동기화.
async function setBatchRatio(pid, ratio, block, quiet) {
  // 입력한 배합 수 그대로 (0.25·0.75 같은 값 허용) — 예전엔 최소 0.5·소수 1자리로 맞춰 0.25가 0.5로 바뀌던 버그
  ratio = Math.round(Number(ratio) * 1000) / 1000;
  if (!(ratio > 0)) return;
  E.uratio[pid + "|" + block] = ratio;
  const ok = await applyBatchUsage(pid, ratio, block, quiet);
  if (!ok) { delete E.uratio[pid + "|" + block]; renderUsage(); return; }
  // 가져온(타 제품) 배합의 배율은 이 제품의 생산실적 배합 칸과 무관 — 동기화 제외
  if (block === primaryBatchBlock(pid) && !(E.uSrc || {})[pid + "|" + block]) {
    const pr = E.prod.find(r => r.product_id === pid);
    if (pr && String(pr.batches) !== String(ratio)) {
      const py = productById(pid)?.batch_yield || 0;
      const prev = Number(pr.batches) || 0;
      if (py > 0 && (!Number(pr.plan_qty) || Number(pr.plan_qty) === Math.round(prev * py)))
        pr.plan_qty = Math.round(ratio * py);
      pr.batches = ratio;
      renderProd();
    }
  }
}
// '개수' 단위 자재 판정 — 개입수(pack_count)가 있으면 생산수량 ÷ 개입수로 소모 (kg/g 배합량 방식과 구분)
// 배합 단위(g) ↔ 재고 단위 환산 — 1L = 1,000ml = 1,000g(물 기준). 모르는 단위(개·롤 등)는 환산 안 함. (서버 unit_factor와 같은 표)
const UNIT_G = { g: 1, kg: 1000, ml: 1, cc: 1, l: 1000, "ℓ": 1000, "리터": 1000 };
function unitFactor(src, dst) {
  const a = UNIT_G[String(src || "g").trim().toLowerCase()], b = UNIT_G[String(dst || "").trim().toLowerCase()];
  return a && b ? a / b : 1;
}
const isLiter = u => ["l", "ℓ", "리터"].includes(String(u || "").trim().toLowerCase());
const COUNT_UNITS = new Set(["개", "ea", "EA", "매", "장", "롤", "박스", "묶음", "봉", "set", "세트", "팩"]);
function isCountMat(m) { return !!m && COUNT_UNITS.has(String(m.unit || "").trim()) && Number(m.pack_count) > 0; }
// 포장지(롤) — 박스처럼 LOT 구간에 배정하지 않고 항상 생산수량 ÷ 개입수 올림 (예: 7,000개입 → 7,000개까지 1롤, 넘으면 2롤)
function isWrapMat(m) { return isCountMat(m) && String(m.unit || "").trim() === "롤"; }
// LOT 분할에서 구간별로 지정한 포장 배정 — {포장 자재 id: Σ올림(구간수량 ÷ 개입수)}
// 하나라도 지정돼 있으면 그 포장들의 소모는 '배정 기준'으로 계산 (생산 전체 기준 이중 계산 방지)
function lotPackAssign(pid) {
  const pr = E.prod.find(r => r.product_id === pid);
  const agg = {};
  const add = (m, qty) => {
    if (!isCountMat(m) || isWrapMat(m)) return;   // 포장지(롤)는 구간 배정 대상 아님
    agg[m.id] = (agg[m.id] || 0) + Math.ceil(qty / Number(m.pack_count));
  };
  (pr && pr.lotSplits || []).forEach(s => {
    if (!(Number(s.qty) > 0)) return;
    if (s.pack_set) {   // 세트: 그 세트의 모든 개수 부재료 함께 소모 (다대다 — 구성원 목록으로 조회)
      packSetMembers(s.pack_set).forEach(mm => add(materialById(mm.id), Number(s.qty)));
    } else if (s.pack_mid) {
      add(materialById(+s.pack_mid), Number(s.qty));
    }
  });
  return agg;
}
// 생산수량이 바뀌면 그 제품의 개수 자재 사용량을 다시 계산 (배합량 자재는 그대로)
// 우선순위: LOT 분할 포장 배정 > 납품처 지정 분배 몫 > 생산수량 전체
function updatePackUsage(pid, onlyWrapZero) {
  const pr = E.prod.find(r => r.product_id === pid);
  const prodQty = pr ? Number(pr.prod_qty) || 0 : 0;
  const splits = (pr && pr.prodSplits || []).filter(s => Number(s.qty) > 0);
  const packAssign = lotPackAssign(pid);
  const hasAssign = Object.keys(packAssign).length > 0;
  let changed = 0;
  E.usage.forEach(u => {
    if (u.product_id !== pid) return;
    const m = materialById(u.material_id);
    if (!isCountMat(m)) return;
    if (onlyWrapZero && !(isWrapMat(m) && !(Number(u.qty) > 0))) return;   // 불러올 때: 0롤로 저장된 포장지만 보정
    const b = (BOMALL?.[pid] || []).find(x =>
      x.material_id === u.material_id && (x.block || "") === (u.block || ""));
    const bpids = b ? bomPartnerIds(b) : [];
    let q;
    if (hasAssign && Number(m.pack_count) > 1 && !isWrapMat(m)) {
      // 포장을 구간별로 지정한 경우: 지정된 포장은 배정 합, 지정 안 된 포장(BOX류)은 0 — 포장지(롤)는 아래 자동 계산
      q = packAssign[u.material_id] || 0;
    } else if (bpids.length && splits.length) {
      const mine = splits.filter(x => bpids.includes(x.partner_id))
        .reduce((a, s) => a + Number(s.qty), 0);
      q = mine > 0 ? Math.ceil(mine / Number(m.pack_count)) : 0;
    } else {
      q = prodQty > 0 ? Math.ceil(prodQty / Number(m.pack_count)) : 0;
    }
    if (Number(u.qty) !== q) { u.qty = q; changed++; }
  });
  if (changed && !onlyWrapZero) renderUsage();
  return changed;
}
const applyPartnerPack = updatePackUsage;   // 계획 분배 저장 시 납품처 부재료 재계산
// 특정 블록(반죽/토핑/'')의 배합비 자재를 배합수만큼 채움 (다른 블록은 건드리지 않음)
// E.uSrc에 출처가 지정된 블록은 그 제품의 배합비로 채움 (📥 다른 제품 배합 가져오기)
async function applyBatchUsage(pid, ratio, block, quiet) {
  await ensureBomAll();
  const src = (E.uSrc || {})[pid + "|" + block];
  const srcPid = src ? src.srcPid : pid;
  const srcBlock = src ? src.srcBlock : block;
  const list = (BOMALL[srcPid] || []).filter(b => (b.block || "") === srcBlock);
  if (!list.length) { if (!quiet) toast(`이 제품의 ${block || ""} 배합비가 없습니다 — 기준정보 > 배합비에서 등록하세요`); return false; }
  const y = productById(srcPid)?.batch_yield || 0;   // 배합량 폴백 환산은 '출처' 제품 수율 기준
  const pr = E.prod.find(r => r.product_id === pid);
  const prodQty = pr && Number(pr.prod_qty) > 0 ? Number(pr.prod_qty) : Math.round(y * ratio);
  const splits = (pr && pr.prodSplits || []).filter(s => Number(s.qty) > 0);
  const splitTotal = splits.reduce((a, s) => a + Number(s.qty), 0);
  const agg = {};
  list.forEach(b => {
    const m = materialById(b.material_id);
    const bpids = bomPartnerIds(b);   // 납품처 지정 (복수) — 분배와 연동
    let qty;
    if (isCountMat(m)) {                               // 개수 자재: 수량 ÷ 개입수 (올림)
      const packAssign = lotPackAssign(pid);
      if (Object.keys(packAssign).length && Number(m.pack_count) > 1 && !isWrapMat(m)) {
        qty = packAssign[b.material_id] || 0;          // LOT 분할 포장 배정 우선 (포장지(롤)는 제외 — 아래 자동 계산)
      } else if (bpids.length && splits.length) {      // 지정 납품처들의 분배 합 기준
        const mine = splits.filter(s => bpids.includes(s.partner_id))
          .reduce((a, s) => a + Number(s.qty), 0);
        if (!(mine > 0)) return;                       // 해당 거래처 생산 없음 → 행 제외
        qty = Math.ceil(mine / Number(m.pack_count));
      } else
      qty = prodQty > 0 ? Math.ceil(prodQty / Number(m.pack_count)) : 0;
    } else {
      qty = Number(b.batch_qty) > 0 ? Number(b.batch_qty) * ratio
        : b.qty_per_unit * y * ratio;                 // batch_qty 없는 구/실측 행 폴백
      if (m) qty *= unitFactor(b.unit, m.unit);   // g → 재고 단위(kg·L)
      if (bpids.length && splits.length && splitTotal > 0) {   // 배합량 자재 = 생산 중 그 거래처 몫 비례 (보유분 제외)
        const mine = splits.filter(s => bpids.includes(s.partner_id))
          .reduce((a, s) => a + Number(s.qty), 0);
        if (!(mine > 0)) return;
        qty = qty * mine / (prodQty > 0 ? Math.max(prodQty, splitTotal) : splitTotal);
      }
    }
    agg[b.material_id] = (agg[b.material_id] || 0) + qty;
  });
  let n = 0;
  Object.entries(agg).forEach(([midStr, qty]) => {
    const mid = +midStr;
    qty = Math.round(qty * 1000) / 1000;
    n++;
    const ex = E.usage.find(u => u.product_id === pid && u.material_id === mid && (u.block || "") === block);
    if (ex) ex.qty = qty;
    else E.usage.push({ product_id: pid, material_id: mid, qty, block });
  });
  renderUsage();
  if (!quiet) toast(src
    ? `📥 '${productById(srcPid)?.name || "?"}' ${srcBlock || "기본"} 배합 ${ratio}배합 입력됨 — ${n}종`
    : `${block || "배합"} ${ratio}배합 입력됨 — ${n}종`);
  return true;
}

// 배합 행의 납품처 목록 (복수 "1,3" — 구 단일 partner_id 폴백)
function bomPartnerIds(b) {
  if (b.partner_ids) return String(b.partner_ids).split(",").map(Number).filter(Boolean);
  return b.partner_id ? [+b.partner_id] : [];
}
let BOMALL = null;
async function ensureBomAll() {
  if (!BOMALL) {
    BOMALL = {};
    (await api("/api/bom")).forEach(r =>
      (BOMALL[r.product_id] = BOMALL[r.product_id] || []).push(r));
  }
  return BOMALL;
}
// (제거됨) '생산수량 기준' 자동 채움 — 사용량은 배합 수 기준 전량으로만 계산 (2026-07-07 사용자 확정)

// 생산실적 소비기한 버튼 — 분할(수량별 소비기한) 설정 요약 표시
function prodExpiryBtn(r, i) {
  const sp = (r.lotSplits || []).filter(s => s.expiry && Number(s.qty) > 0);
  if (!r.product_id) return '<span class="auto" style="font-size:11.5px">제품 먼저</span>';
  if (!sp.length)
    return `<button class="btn ghost sm" data-lotsplit="${i}">＋ 소비기한 설정</button>`;
  const label = sp.length === 1
    ? sp[0].expiry
    : `${sp.length}구간 · ~${sp.map(s => s.expiry).sort()[0]}`;
  return `<button class="btn sm" data-lotsplit="${i}" style="border-color:var(--ok); color:var(--ok-ink,#0a7d3c)">📅 ${label}</button>`;
}
// 생산실적의 라인 선택 — 물리(대표) 라인만. 공정 행으로 저장된 옛 값은 대표 라인으로 자동 매핑
function prodLineSel(val) {
  const phys = M.line.filter(l => !l.parent_id && l.status !== "중지");
  const cur = M.line.find(x => x.id === val);
  const v = cur && cur.parent_id ? +cur.parent_id : val;
  return `<select class="mini-sel" data-f="line_id"><option value="">— 선택 —</option>` +
    phys.map(o => {
      const hasKids = M.line.some(c => +c.parent_id === o.id);
      const label = hasKids ? o.name : (o.process ? `${o.name} / ${o.process}` : o.name);
      return `<option value="${o.id}" ${o.id === v ? "selected" : ""}>${esc(label)}</option>`;
    }).join("") + "</select>";
}
// 생산 셀 — 입력·거래처 분배 버튼·요약을 세로 정렬
// 생산수량은 항상 직접 입력 가능. 분배 합계 ≤ 생산이며 나머지는 '보유'(미출고 재고)로 표시
function prodSplitSummary(r) {
  const sp = (r.prodSplits || []).filter(s => Number(s.qty) > 0);
  if (!sp.length) return "";
  const splitSum = sp.reduce((a, s) => a + Number(s.qty), 0);
  const prodQty = Number(String(r.prod_qty).replace(/,/g, "")) || 0;
  const remain = prodQty - splitSum;
  const parts = sp.map(s => {
    const p = M.partner.find(x => x.id === s.partner_id);
    return `${esc(p ? p.name : "미지정")} ${NF(s.qty)}`;
  });
  if (remain > 0) parts.push(`<b>보유 ${NF(remain)}</b>`);
  if (remain < 0) parts.push(`<span style="color:var(--crit)">⚠ 분배가 생산보다 ${NF(-remain)} 많음</span>`);
  return parts.join(" · ");
}
function prodSplitCell(r, i) {
  const sp = (r.prodSplits || []).filter(s => Number(s.qty) > 0);
  const sum = prodSplitSummary(r);
  return `<div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px;">
    <input class="mini-input num" data-f="prod_qty" value="${r.prod_qty}">
    ${r.product_id ? `<button class="btn ghost sm" data-prodsplit="${i}"
      style="font-size:10.5px; padding:1px 8px; white-space:nowrap; ${sp.length ? "border:1px solid var(--warn); color:#98670F; background:var(--warn-soft); border-radius:6px;" : ""}"
      title="생산 수량을 거래처별로 나눕니다 (남는 수량 = 보유 재고) — 납품처 지정 부재료가 각 분배량 기준으로 계산됩니다">${sp.length ? "🏷 분배 " + sp.length + "곳" : "＋ 거래처"}</button>` : ""}
    <div class="auto num psp-sum" style="font-size:10px; line-height:1.35; white-space:normal; max-width:120px; text-align:right; ${sum ? "" : "display:none;"}">${sum}</div>
  </div>`;
}
function renderProd() {
  $("eProd").innerHTML = E.prod.map((r, i) => {
    const good = (Number(r.prod_qty) || 0) - (Number(r.defect_qty) || 0);
    renderUsageSoon();
    const py = productById(r.product_id)?.batch_yield || 0;
    return `<tr data-i="${i}">
      <td>${selHtml(M.product.filter(p => p.status !== "단종"), r.product_id, "product_id", "name", "", "nm")}</td>
      <td>${prodLineSel(r.line_id)}</td>
      <td class="r"><input class="mini-input num" data-f="batches" value="${r.batches}" style="width:56px"
        title="${py ? "1배합 = " + NF(Math.round(py)) + "개 — 입력 시 계획 자동" : "제품에 1배합당 생산수량 등록 시 계획 자동"}"></td>
      <td class="r"><input class="mini-input num" data-f="plan_qty" value="${r.plan_qty}"></td>
      <td class="r">${prodSplitCell(r, i)}</td>
      <td class="r"><input class="mini-input num" data-f="defect_qty" value="${r.defect_qty}">
        <button class="btn ghost sm dfr-btn ${r.defect_reason ? "set" : ""}" data-dreason="${i}"
          style="${Number(String(r.defect_qty).replace(/,/g, "")) > 0 ? "" : "display:none"}"
          title="${esc(r.defect_reason || "불량 사유 입력")}">${r.defect_reason ? "🏷 " + esc(r.defect_reason.length > 8 ? r.defect_reason.slice(0, 8) + "…" : r.defect_reason) : "＋ 사유"}</button></td>
      <td class="r auto" title="달성률 = 생산 ${NF(Number(r.prod_qty) || 0)} ÷ 계획 ${NF(Number(r.plan_qty) || 0)}">${PCT(Number(r.prod_qty) || 0, Number(r.plan_qty) || 0)}</td>
      <td class="r auto" title="양품 = 생산 ${NF(Number(r.prod_qty) || 0)} − 불량 ${NF(Number(r.defect_qty) || 0)}">${r.prod_qty ? NF(good) : "—"}</td>
      <td>${prodExpiryBtn(r, i)}</td>
      <td><button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("") || ((E.semiProd || []).length ? "" : `<tr><td colspan="10" class="auto">+ 생산 행 추가를 누르세요</td></tr>`);
  if (typeof renderSemiProd === "function") renderSemiProd();   // 반제품 행(같은 표)도 함께 갱신
  if (typeof renderNeed === "function") renderNeed();   // 생산 행 추가/삭제 시 예상 소요 갱신
}
/* ── 반제품 생산 (반제품=직접 만드는 자재) — 배합수 입력 → 반제품 재고↑ + 원재료 자동 차감(백엔드가 semi_bom대로).
   프론트는 미리보기만 하고, 실제 차감/증가는 저장 시 서버가 계산한다. ── */
let SEMIBOM = {};   // material_id → [{material_id, qty_per_unit, name, unit}] (반제품 레시피 캐시)
async function ensureSemiBom(mid) {
  if (!mid || SEMIBOM[mid]) return;
  try { SEMIBOM[mid] = ((await api("/api/semibom/" + mid)) || {}).rows || []; }
  catch (e) { SEMIBOM[mid] = []; }
}
function renderSemiProd() {
  const box = $("eSemiProd"); if (!box) return;
  const semis = (M.semi || []).filter(p => p.status !== "단종" && p.status !== "중단");
  $("qaSemiProdList").innerHTML = semis.map(o => `<option value="${esc(o.name)}">`).join("");
  const semiSel = sid => `<select class="mini-input nm" data-sf="material_id" style="min-width:150px">
    <option value="">— 반제품 —</option>
    ${semis.map(p => `<option value="${p.id}" ${p.id === sid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
  </select>`;
  // 반제품 행은 생산실적 표(같은 thead, 10열)에 이어 붙는다 — '반제품' 태그 + 배합수 → 생산량·원재료소비 자동
  box.innerHTML = (E.semiProd || []).map((r, i) => {
    const sm = materialById(r.material_id) || {};
    const unit = sm.unit || "g";
    const by = Number(sm.batch_yield) || 0;
    const batches = Number(String(r.batches).replace(/,/g, "")) || 0;
    const made = batches * by;
    const recipe = SEMIBOM[r.material_id];
    const raws = (recipe || []).map(b => {
      const m = materialById(b.material_id) || {};
      let q = batches * (Number(b.qty_per_unit) || 0);
      const su = (b.unit || "g").toLowerCase();
      q *= unitFactor(su, m.unit);   // 레시피 단위 → 자재 재고 단위
      return `${esc(m.name || b.name || "?")} ${NF(q)}${esc(m.unit || su)}`;
    });
    const preview = !r.material_id ? "반제품을 선택하세요"
      : !recipe || !recipe.length ? "이 반제품의 레시피가 없습니다 — 기준정보 반제품에서 원재료 구성을 등록하세요"
      : batches > 0 ? raws.join(" · ")
      : "배합수를 입력하세요";
    const madeTxt = by && made > 0 ? `생산량 <b style="color:var(--ok)">+${NF(made)}${esc(unit)}</b>`
      : (r.material_id ? (by ? "생산량 0" : "1배합당 생산량 미등록") : "생산량 —");
    return `<tr data-si="${i}" style="background:rgba(107,63,160,0.045);">
      <td><span class="chip" style="background:#efe7fb; color:#6b3fa0; margin-right:4px;">반제품</span>${semiSel(r.material_id)}</td>
      <td class="auto" style="text-align:center; color:#ccc;">—</td>
      <td class="r"><input class="mini-input num" data-sf="batches" value="${r.batches ?? ""}" style="width:56px"
        title="배합수 — 이 값으로 원재료 차감·생산량 계산"></td>
      <td colspan="5" class="auto" style="text-align:left; font-size:11px;">${madeTxt}
        <span style="color:#999;"> · 원재료소비 ${preview}</span></td>
      <td class="auto"></td>
      <td><button class="btn ghost sm" data-sdel>삭제</button></td></tr>`;
  }).join("");
}
wireQuickAdd("qaSemiProd", "qaSemiProdList", () => (M.semi || []).filter(p => p.status !== "단종" && p.status !== "중단"), async hit => {
  if (E.semiProd.some(r => r.material_id === hit.id)) return toast(`'${hit.name}'은 이미 반제품 생산에 있습니다`);
  E.semiProd.push({ material_id: hit.id, batches: "" });
  await ensureSemiBom(hit.id); renderSemiProd();
}, "addSemiProd", () => { E.semiProd.push({ material_id: null, batches: "" }); renderSemiProd(); });
$("eSemiProd").addEventListener("input", e => {   // 입력 중엔 값만 반영(포커스 유지) — 미리보기는 blur/선택 시 갱신
  const tr = e.target.closest("tr[data-si]"); if (!tr) return;
  const r = E.semiProd[+tr.dataset.si]; if (!r) return;
  if (e.target.dataset.sf === "batches") r.batches = e.target.value;
});
$("eSemiProd").addEventListener("change", async e => {
  const tr = e.target.closest("tr[data-si]"); if (!tr) return;
  const r = E.semiProd[+tr.dataset.si]; if (!r) return;
  if (e.target.dataset.sf === "material_id") {
    r.material_id = e.target.value ? +e.target.value : null;
    await ensureSemiBom(r.material_id);
  }
  renderSemiProd();   // 배합수 입력 확정(blur)·반제품 선택 후 생산량·원재료 미리보기 갱신
});
$("eSemiProd").addEventListener("click", e => {
  const del = e.target.closest("[data-sdel]"); if (!del) return;
  E.semiProd.splice(+del.closest("tr[data-si]").dataset.si, 1); renderSemiProd();
});
/* 생산 LOT 소비기한 분할 모달 */
const LSP = { idx: -1, rows: [] };
$("eProd").addEventListener("click", e => {
  const dr = e.target.closest("[data-dreason]");
  if (dr) { openDreason(+dr.dataset.dreason); return; }
  const ps = e.target.closest("[data-prodsplit]");
  if (ps) { openPlanSplit(+ps.dataset.prodsplit); return; }
  const b = e.target.closest("[data-lotsplit]"); if (!b) return;
  openLotSplit(+b.dataset.lotsplit);
});

/* 생산 거래처 분배 모달 — 분배 합계 ≤ 생산 수량, 남는 수량 = 보유(재고).
   생산 수량을 비우면 분배 합계가 생산이 되고, 거래처 1곳 + 수량 비움 = 생산 전량 자동 */
const PSP = { idx: -1, rows: [] };
function openPlanSplit(i) {
  const r = E.prod[i];
  if (!r || !r.product_id) return toast("제품을 먼저 선택하세요");
  PSP.idx = i;
  PSP.rows = (r.prodSplits || []).map(s => ({ partner_id: s.partner_id, qty: s.qty }));
  if (!PSP.rows.length) PSP.rows.push({ partner_id: null, qty: "" });
  const p = productById(r.product_id);
  $("planSplitTarget").textContent = p ? p.name : "?";
  $("planSplitProd").value = r.prod_qty || "";
  renderPlanSplitRows();
  $("planSplitOverlay").classList.add("on");
}
window.closePlanSplit = () => $("planSplitOverlay").classList.remove("on");
window.clearPlanSplit = () => {   // 분배 해제 — 생산은 직접 입력 방식으로 복귀
  if (PSP.idx >= 0 && E.prod[PSP.idx]) E.prod[PSP.idx].prodSplits = [];
  closePlanSplit();
  renderProd();
  toast("거래처 분배를 해제했습니다 — 생산수량을 직접 입력하세요");
};
function renderPlanSplitRows() {
  $("planSplitBody").innerHTML = PSP.rows.map((s, i) => `<tr data-psi="${i}">
    <td><select class="mini-sel" data-psf="partner_id" style="min-width:150px">
      <option value="">— 거래처 —</option>
      ${partnerOptGroups(s.partner_id)}
    </select></td>
    <td class="r"><input class="mini-input num" data-psf="qty" value="${s.qty ?? ""}" style="width:100px" inputmode="decimal"></td>
    <td><button class="btn ghost sm" data-psdel>삭제</button></td></tr>`).join("");
  updatePlanSplitSum();
}
function updatePlanSplitSum() {
  const sum = PSP.rows.reduce((a, s) => a + (Number(String(s.qty).replace(/,/g, "")) || 0), 0);
  const prod = Number(String($("planSplitProd").value).replace(/,/g, "")) || 0;
  const remain = prod - sum;
  $("planSplitSum").innerHTML = !prod
    ? `분배 합계 <b>${NF(sum)}</b>개 → 생산수량으로 입력됩니다`
    : remain >= 0
      ? `분배 <b>${NF(sum)}</b> / 생산 ${NF(prod)} · 보유 <b>${NF(remain)}</b>개`
      : `<span style="color:var(--crit)">⚠ 분배 ${NF(sum)}개가 생산 ${NF(prod)}개보다 많습니다</span>`;
}
$("planSplitProd").addEventListener("input", updatePlanSplitSum);
$("planSplitBody").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-psi]"); if (!tr) return;
  const f = e.target.dataset.psf; if (!f) return;
  const s = PSP.rows[+tr.dataset.psi];
  s[f] = f === "partner_id" ? (e.target.value ? +e.target.value : null) : e.target.value;
  if (f === "qty") updatePlanSplitSum();
});
$("planSplitBody").addEventListener("click", e => {
  const d = e.target.closest("[data-psdel]"); if (!d) return;
  PSP.rows.splice(+d.closest("tr[data-psi]").dataset.psi, 1);
  if (!PSP.rows.length) PSP.rows.push({ partner_id: null, qty: "" });
  renderPlanSplitRows();
});
$("planSplitAdd").onclick = () => { PSP.rows.push({ partner_id: null, qty: "" }); renderPlanSplitRows(); };
$("planSplitSave").onclick = () => {
  const r = E.prod[PSP.idx]; if (!r) return closePlanSplit();
  const prodv = Number(String($("planSplitProd").value).replace(/,/g, "")) || 0;
  let rows = PSP.rows.filter(s => s.partner_id);
  if (!rows.length) return toast("거래처를 선택하세요 (분배를 안 쓰려면 [분배 해제])");
  // 거래처 1곳 + 수량 비움 = 생산수량 전량 자동
  if (rows.length === 1 && !(Number(String(rows[0].qty).replace(/,/g, "")) > 0))
    rows[0].qty = prodv;
  rows = rows.map(s => ({ partner_id: s.partner_id, qty: Number(String(s.qty).replace(/,/g, "")) || 0 }))
    .filter(s => s.qty > 0);
  if (!rows.length) return toast("수량을 입력하세요");
  const sum = rows.reduce((a, s) => a + s.qty, 0);
  if (prodv > 0 && sum > prodv)
    return toast(`⚠ 분배 합계 ${NF(sum)}개가 생산 ${NF(prodv)}개보다 많습니다`);
  r.prodSplits = rows;
  r.prod_qty = prodv > 0 ? prodv : sum;   // 생산 미입력 시 분배 합계 = 생산
  const remain = r.prod_qty - sum;
  closePlanSplit();
  renderProd();
  renderUsageSoon();                // 자재 사용 그룹 헤더 '생산 N개' 동기화
  applyPartnerPack(r.product_id);   // 납품처 지정 부재료 수량 재계산
  toast(`생산 ${NF(r.prod_qty)}개 — 거래처 ${rows.length}곳 분배${remain > 0 ? ` · 보유 ${NF(remain)}개` : ""} (저장 시 반영)`);
};
async function openLotSplit(i) {
  const r = E.prod[i];
  if (!r || !r.product_id) return toast("제품을 먼저 선택하세요");
  LSP.idx = i;
  LSP.rows = (r.lotSplits || []).map(s => ({ qty: s.qty, expiry: s.expiry,
    pack_mid: s.pack_mid || null, pack_set: s.pack_set || "", partner_id: s.partner_id || null }));
  if (!LSP.rows.length) LSP.rows.push({ qty: "", expiry: "", pack_mid: null });
  const p = productById(r.product_id);
  const prodQty = Number(String(r.prod_qty).replace(/,/g, "")) || 0;
  // 이 제품의 포장 후보 (배합비 + 오늘 자재 사용의 개수 부재료) — 구간마다 사용자가 어떤 포장인지 선택
  LSP.packs = [];
  try {
    await ensureBomAll();
    const seen = new Set();
    const addPack = mid => {
      const m = materialById(mid);
      if (isCountMat(m) && !isWrapMat(m) && Number(m.pack_count) > 1 && !seen.has(m.id)) {   // 포장지(롤)는 박스 후보에서 제외
        seen.add(m.id);
        LSP.packs.push({ mid: m.id, name: m.name, pack: Number(m.pack_count) });
      }
    };
    (BOMALL[r.product_id] || []).forEach(b => addPack(b.material_id));
    E.usage.filter(u => u.product_id === r.product_id).forEach(u => addPack(u.material_id));
    LSP.packs.sort((a, b) => b.pack - a.pack);
    // 포장 선택 옵션 = 세트 묶음 + 어느 세트에도 안 든 개별 자재
    // 다대다: 한 자재가 여러 세트에 속하면 그 세트들이 각각 옵션으로 나온다
    const bySet = {};
    LSP.packOpts = [];
    LSP.packs.forEach(pk => {
      const sets = packSetsOf(pk.mid);
      if (sets.length) sets.forEach(s => (bySet[s] = bySet[s] || []).push(pk));
      else LSP.packOpts.push({ key: "mid:" + pk.mid, label: pk.name, pack: pk.pack, mids: [pk.mid] });
    });
    Object.entries(bySet).forEach(([name, members]) => {
      // 세트 전체 구성원 기준으로 표시 (이 제품 배합에 없는 구성원도 세트엔 포함)
      const all = packSetMembers(name);
      LSP.packOpts.push({ key: "set:" + name, label: "📦 " + name + " 세트 (" + (all.length || members.length) + "종)",
        pack: members[0].pack, mids: (all.length ? all.map(m => m.id) : members.map(m => m.mid)), isSet: true });
    });
    LSP.packOpts.sort((a, b) => b.pack - a.pack);
  } catch (e) { /* 환산 표시만 생략 */ }
  // 기존 재고 (이날 생산분 제외) — 소비기한별로 몇 개 남아있는지 참고용으로 표시
  LSP.exist = [];
  try {
    const ld = await api(`/api/lots/${r.product_id}?date=${E.date}`);
    E.shipLots[r.product_id] = ld.lots || [];
    const agg = {};
    (ld.lots || []).filter(l => l.made !== E.date).forEach(l => {
      const k = l.expiry || "";
      agg[k] = (agg[k] || 0) + Number(l.qty);
    });
    LSP.exist = Object.entries(agg).map(([expiry, qty]) => ({ expiry, qty }))
      .sort((a, b) => (a.expiry === "") - (b.expiry === "") || a.expiry.localeCompare(b.expiry));
  } catch (e) { /* 재고 조회 실패 시 참고 표시만 생략 */ }
  // 거래처 분배가 있으면 팝업에도 보여주고, 그 수량대로 구간을 만들 수 있게
  const sp = (r.prodSplits || []).filter(s => Number(s.qty) > 0);
  const remain = prodQty - sp.reduce((a, s) => a + Number(s.qty), 0);
  const spTxt = sp.map(s => {
    const pa = M.partner.find(x => x.id === s.partner_id);
    return `${esc(pa ? pa.name : "미지정")} ${NF(s.qty)}`;
  }).join(" · ");
  $("lotSplitTarget").innerHTML = `${esc(p ? p.name : "?")} · ${E.date} 생산 ${NF(prodQty)}개`
    + (sp.length ? `<br><span class="num" style="font-size:12px;">🏷 거래처 분배: ${spTxt}${remain > 0 ? ` · 보유 ${NF(remain)}` : ""}</span>
      <button class="btn ghost sm" id="lotSplitFromSplit" style="margin-left:6px; font-size:11px;"
        title="거래처 분배 수량 그대로 소비기한 구간을 만듭니다">분배대로 구간 나누기</button>` : "");
  // 기존 재고 요약 — 소비기한을 정할 때 몇 개짜리 재고가 남아있는지 참고
  const existTot = LSP.exist.reduce((a, x) => a + x.qty, 0);
  $("lotSplitExist").innerHTML = existTot > 0
    ? `📦 기존 재고 <b>${NF(Math.round(existTot))}개</b> — ` + LSP.exist.map(x =>
        `<span style="white-space:nowrap">${x.expiry ? "~" + x.expiry.slice(5) : "기한미상"} <b>${NF(Math.round(x.qty))}</b></span>`).join(" · ")
      + ` <span class="auto">(이 분할은 오늘 생산분 ${NF(prodQty)}개에만 적용 — 기존 재고 기한은 LOT 관리에서 변경)</span>`
    : `📦 기존 재고 없음 — 오늘 생산분이 첫 재고입니다`;
  renderLotSplitRows();
  const fs = $("lotSplitFromSplit");
  if (fs) fs.onclick = () => {
    LSP.rows = sp.map(s => ({ qty: s.qty, expiry: "", partner_id: s.partner_id || null }));
    if (remain > 0) LSP.rows.push({ qty: remain, expiry: "", partner_id: null });
    renderLotSplitRows();
    toast("분배 수량대로 구간을 만들었습니다 (납품처 자동 지정) — 각 구간의 소비기한을 선택하세요");
  };
  $("lotSplitOverlay").classList.add("on");
}
window.closeLotSplit = () => $("lotSplitOverlay").classList.remove("on");
// 구간 수량의 포장 환산 — 포장을 선택했으면 그 포장 기준만, 아니면 후보 전체 표시 (선택 유도)
// 선택한 포장의 개입수로 나누어떨어지지 않으면 빨간 경고 (적용도 차단됨)
function lsPackTxt(qty, row) {
  const q = Number(String(qty ?? "").replace(/,/g, "")) || 0;
  if (!(q > 0) || !(LSP.packOpts || []).length) return "";
  const cur = row && row.pack_set ? "set:" + row.pack_set : (row && row.pack_mid ? "mid:" + row.pack_mid : "");
  const o = (LSP.packOpts || []).find(x => x.key === cur);
  if (o) {   // 선택된 포장(세트/개별)의 박스 환산
    const box = Math.floor(q / o.pack), rest = q % o.pack;
    return (rest
      ? `<span style="color:var(--crit); font-weight:700">⚠ ${NF(o.pack)}개입에 맞지 않음 (${NF(box)}박스 +${NF(rest)}개)</span>`
      : `${NF(o.pack)}개입 <b>${NF(box)}</b>박스 <span style="color:var(--ok)">✓ 딱 맞음</span>`)
      + (o.isSet ? ` <span class="auto">· 세트 ${o.mids.length}종 함께 소모</span>` : "");
  }
  return `<span class="auto">포장 선택 전 (${LSP.packOpts.length}종 후보)</span>`;
}
// 그 소비기한의 기존 재고 안내문 (구간 행 옆 참고 표시)
function lsExistTxt(expiry) {
  if (!expiry) return "";
  const hit = (LSP.exist || []).find(x => x.expiry === expiry);
  return hit ? `기존 ${NF(Math.round(hit.qty))}개 보유` : "새 기한 (기존 재고 없음)";
}
function renderLotSplitRows() {
  $("lotSplitBody").innerHTML = LSP.rows.map((s, i) => `<tr data-si="${i}">
    <td title="이 구간이 어떤 포장으로 나가는지 선택 — 환산과 부재료(BOX) 사용량 계산 근거가 됩니다">
      ${(LSP.packOpts || []).length ? `<select class="mini-sel" data-sf="pack_key" style="max-width:190px; font-size:11.5px;">
        <option value="">— 포장 선택 —</option>
        ${LSP.packOpts.map(o => { const cur = s.pack_set ? "set:" + s.pack_set : (s.pack_mid ? "mid:" + s.pack_mid : "");
          return `<option value="${esc(o.key)}" ${o.key === cur ? "selected" : ""}>${NF(o.pack)}개입 · ${esc(o.label.length > 20 ? o.label.slice(0, 20) + "…" : o.label)}</option>`; }).join("")}
      </select>` : '<span class="auto" style="font-size:11px">개입수 등록된 포장 없음</span>'}
      <div class="auto num" style="font-size:11px; margin-top:2px;"><span data-lspk="${i}">${lsPackTxt(s.qty, s)}</span></div></td>
    <td><select class="mini-sel" data-sf="partner_id" style="max-width:130px; font-size:11.5px;"
        title="이 구간의 납품처 — 출고 시 이 LOT을 고르면 거래처가 자동 선택됩니다">
      <option value="">— 미지정 —</option>
      ${partnerOptGroups(+s.partner_id || null)}
    </select></td>
    <td class="r"><input class="mini-input num" data-sf="qty" value="${s.qty ?? ""}" style="width:90px" inputmode="decimal"></td>
    <td><input class="mini-input datepick" type="text" readonly data-sf="expiry" value="${esc(s.expiry || "")}" placeholder="📅 소비기한" style="width:150px"></td>
    <td class="auto" style="font-size:11px; white-space:nowrap;"
      title="같은 소비기한의 기존 재고 — 이 구간을 저장하면 합쳐서 관리됩니다"><span data-lsex="${i}">${lsExistTxt(s.expiry)}</span></td>
    <td style="white-space:nowrap;"><button class="btn ghost sm" data-sall title="남은 수량을 이 구간에 모두 지정">전량</button>
      <button class="btn ghost sm" data-sdel style="margin-left:4px;">삭제</button></td></tr>`).join("");
  updateLotSplitSum();
}
function updateLotSplitSum() {
  const prod = Number(E.prod[LSP.idx]?.prod_qty) || 0;
  const sum = LSP.rows.reduce((a, s) => a + (Number(s.qty) || 0), 0);
  const rest = prod - sum;
  $("lotSplitSum").innerHTML = `지정 ${NF(sum)} / 생산 ${NF(prod)}` +
    (rest > 0.0005 ? ` · <span style="color:var(--muted)">남은 ${NF(rest)}개는 제품 소비일 자동</span>`
      : rest < -0.0005 ? ` · <span style="color:var(--crit); font-weight:700">${NF(-rest)}개 초과!</span>` : ` · <span style="color:var(--ok)">딱 맞음</span>`);
}
$("lotSplitBody").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-si]"); if (!tr) return;
  const f = e.target.dataset.sf; if (!f) return;
  const i = +tr.dataset.si;
  if (f === "qty") {
    // 생산수량 초과 방지: 다른 구간 합 + 이 값이 생산수량을 넘으면 최대치로 제한
    const prod = Number(E.prod[LSP.idx]?.prod_qty) || 0;
    const others = LSP.rows.reduce((a, s, j) => j === i ? a : a + (Number(s.qty) || 0), 0);
    let v = Number(String(e.target.value).replace(/,/g, "")) || 0;
    const max = Math.max(0, prod - others);
    if (v > max) { v = max; e.target.value = String(max); toast(`생산수량(${NF(prod)}개) 내에서만 지정할 수 있습니다`); }
    LSP.rows[i].qty = e.target.value;
    updateLotSplitSum();   // 합계만 제자리 갱신 (표 재렌더 X → 포커스 유지)
    const pk = tr.querySelector(`[data-lspk="${i}"]`);
    if (pk) pk.innerHTML = lsPackTxt(e.target.value, LSP.rows[i]);   // 포장 환산 제자리 갱신
  } else if (f === "pack_key") {   // 값 = 'mid:123' 또는 'set:이름' 또는 ''
    const v = e.target.value;
    LSP.rows[i].pack_mid = v.startsWith("mid:") ? +v.slice(4) : null;
    LSP.rows[i].pack_set = v.startsWith("set:") ? v.slice(4) : "";
    const pk = tr.querySelector(`[data-lspk="${i}"]`);
    if (pk) pk.innerHTML = lsPackTxt(LSP.rows[i].qty, LSP.rows[i]);
  } else if (f === "partner_id") {
    LSP.rows[i].partner_id = e.target.value ? +e.target.value : null;
  } else {
    LSP.rows[i][f] = e.target.value;
    if (f === "expiry") {   // 그 기한의 기존 재고 안내 갱신
      const sp = tr.querySelector(`[data-lsex="${i}"]`);
      if (sp) sp.textContent = lsExistTxt(e.target.value);
    }
  }
});
$("lotSplitBody").addEventListener("click", e => {
  const all = e.target.closest("[data-sall]");
  if (all) {   // 전량: 남은 수량(생산 − 다른 구간 합)을 이 구간에 채움
    const i = +all.closest("tr[data-si]").dataset.si;
    const prod = Number(E.prod[LSP.idx]?.prod_qty) || 0;
    const others = LSP.rows.reduce((a, s, j) => j === i ? a : a + (Number(s.qty) || 0), 0);
    const rest = Math.max(0, prod - others);
    if (rest <= 0) { toast("남은 수량이 없습니다"); return; }
    LSP.rows[i].qty = String(rest);
    renderLotSplitRows();
    return;
  }
  const d = e.target.closest("[data-sdel]"); if (!d) return;
  LSP.rows.splice(+d.closest("tr[data-si]").dataset.si, 1);
  if (!LSP.rows.length) LSP.rows.push({ qty: "", expiry: "", pack_mid: null });
  renderLotSplitRows();
});
$("lotSplitAdd").onclick = () => { LSP.rows.push({ qty: "", expiry: "", pack_mid: null }); renderLotSplitRows(); };
$("lotSplitSave").onclick = () => {
  const pr = E.prod[LSP.idx];
  const prod = Number(pr?.prod_qty) || 0;
  const valid = LSP.rows.filter(s => s.expiry && Number(s.qty) > 0);
  const sum = valid.reduce((a, s) => a + Number(s.qty), 0);
  if (sum - prod > 0.5) return toast(`지정 수량(${NF(sum)})이 생산수량(${NF(prod)})을 초과합니다`);
  // 포장(세트/개별)을 선택한 구간이 개입수로 나누어떨어지지 않으면 — 차단이 아니라 확인.
  // (기부 등으로 박스가 안 맞아도 내보내는 경우 허용. 포장재 소모는 올림(ceil)으로 안전 계산됨)
  const mism = [];
  for (const s of valid) {
    const cur = s.pack_set ? "set:" + s.pack_set : (s.pack_mid ? "mid:" + s.pack_mid : "");
    if (!cur) continue;
    const o = (LSP.packOpts || []).find(x => x.key === cur);
    if (o && Number(s.qty) % o.pack !== 0) {
      const box = Math.floor(s.qty / o.pack), rest = Number(s.qty) % o.pack;
      mism.push(`· ${NF(s.qty)}개 — ${NF(o.pack)}개입 기준 ${NF(box)}박스 +${NF(rest)}개 (포장 ${NF(box + 1)}박스 소모)`);
    }
  }
  if (mism.length &&
      !confirm(`⚠ 박스 수가 개입수에 딱 맞지 않는 구간이 있습니다:\n\n${mism.join("\n")}\n\n포장재(BOX) 사용량은 남는 개수만큼 1박스를 더 올려 계산됩니다.\n그래도 이대로 적용할까요?`))
    return;
  pr.lotSplits = valid.map(s => ({ qty: Number(s.qty), expiry: s.expiry, pack_mid: s.pack_mid || null, pack_set: s.pack_set || "", partner_id: s.partner_id || null }));
  pr.expiry = "";   // 분할을 쓰면 단일 기한은 비움
  closeLotSplit();
  renderProd();
  updatePackUsage(pr.product_id);   // 포장 선택에 따라 부재료(BOX) 사용량 재계산
  toast(valid.length ? `소비기한 ${valid.length}구간 설정됨 — 저장 시 반영` : "소비기한 분할 해제됨");
};
// 출고·분배 대상 거래처 = 판매 성격이 있는 곳 (자재 공급처·용역업체·운송사'만'인 곳은 제외 — 물류창고는 출고 대상).
//  복수 유형이면 판매처 등 다른 유형이 하나라도 있으면 대상 (예: "자재 공급처, 판매처").
function isSeller(p) {
  if (p.status === "중지") return false;
  const ts = pTypes(p);
  if (!ts.length) return true;   // 유형 미지정은 판매처로 간주 (기존 동작)
  return ts.some(t => t !== "자재 공급처" && t !== "용역업체" && t !== "운송사");
}
// 제품의 이날 가용 재고 = 현재고 + 이날 이미 저장된 출고분 (이날 편집 중 출고는 이 안에서만 가능)
function shipAvail(pid) {
  if (!pid) return Infinity;
  const p = productById(pid);
  return (p ? Number(p.stock) || 0 : 0) + (E.shipBase?.[pid] || 0);
}
function shipSumByProduct() {
  const s = {};
  E.ship.forEach(r => { if (r.product_id) s[r.product_id] = (s[r.product_id] || 0) + (Number(r.qty) || 0); });
  return s;
}
// 행이 가리키는 LOT 찾기 (생산일+소비기한+번호)
function shipLotOf(r) {
  return (E.shipLots[r.product_id] || []).find(l =>
    (l.made || "") === (r.prod_date || "") && (l.expiry || "") === (r.lotExpiry || "")
    && (l.no || 0) === (r.lotNo || 0));
}
// 선택한 LOT의 재고 초과분 (0 이하 = 정상). LOT 정보 없으면 0 — 총재고 검증은 별도
function shipLotOver(r) {
  if (!r.product_id || !(r.prod_date || r.lotExpiry)) return 0;
  const lot = shipLotOf(r);
  if (!lot) return 0;
  return (Number(String(r.qty).replace(/,/g, "")) || 0) - lot.qty;
}
function shipWarnText(r, over, avail) {
  if (over) return `⚠ 재고 ${NF(avail)} 초과`;
  const lo = shipLotOver(r);
  return lo > 0.5 ? `⚠ 선택 LOT 재고 초과 — 초과분은 다른 LOT에서 자동(FIFO) 차감` : "";
}
function renderShip() {
  const sum = shipSumByProduct();
  // 출고 제품 목록 = 재고가 있거나 이날 생산 입력이 있는 제품만 (전 제품이 다 뜨지 않게)
  // + 이미 다른 출고 행에 올린 제품은 제외 — 중복 선택 방지(재고 다 올렸는데 또 뜨는 문제)
  const prodToday = new Set(E.prod.filter(x => x.product_id &&
    Number(String(x.prod_qty).replace(/,/g, "")) > 0).map(x => x.product_id));
  // 남은 재고(가용 − 이미 출고행에 입력한 합)가 있으면 계속 선택 가능 —
  // 같은 제품이 생산일자(LOT)가 여러 개면 다른 행에서 다른 LOT로 또 출고할 수 있어야 한다.
  const shipProducts = r => M.product.filter(p => p.status !== "단종" &&
    (p.id === r.product_id ||
     prodToday.has(p.id) || (shipAvail(p.id) - (sum[p.id] || 0) > 0.0005)));
  $("eShip").innerHTML = E.ship.map((r, i) => {
    const avail = shipAvail(r.product_id);
    const over = r.product_id && sum[r.product_id] - avail > 0.5;
    const warnTxt = r.product_id ? shipWarnText(r, over, avail) : "";
    return `<tr data-i="${i}">
    <td>${selHtml(shipProducts(r), r.product_id, "product_id", "name", "", "nm")}</td>
    <td>${shipLotSel(r)}</td>
    <td><select class="mini-sel" data-f="partner_id"><option value="">— 선택 —</option>${partnerOptGroups(r.partner_id)}</select></td>
    <td style="white-space:nowrap;">${shipCtrCell(r, 1)}</td>
    <td style="white-space:nowrap;">${shipCtrCell(r, 2)}</td>
    <td class="r"><input class="mini-input num${over ? " ship-over" : ""}" data-f="qty" value="${r.qty || ""}"
      title="${r.product_id ? "이날 가용 재고 " + NF(avail) + "개" : ""}"></td>
    <td style="white-space:nowrap;">${r.product_id ? `<span class="ship-warn num" style="color:${over ? "var(--crit)" : "#B45309"}; font-size:11px; ${warnTxt ? "" : "display:none"}">${warnTxt}</span> `
      + `<button class="btn ghost sm" data-shipall="${i}" title="선택한 LOT(또는 제품)의 재고 전량을 출고량에 입력">전량</button> `
      + ((E.shipLots[r.product_id] || []).filter(l => (l.qty || 0) > 0.0005).length > 1
          ? `<button class="btn ghost sm" data-shipsplit="${i}" title="이 제품의 생산일자(LOT)별 재고를 각각 전량으로 한 번에 추가 — 여러 LOT를 두 번 나눠 넣을 필요 없이 한 번에">LOT별 전량</button> ` : "")
      : ""}<button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("")
    || `<tr><td colspan="7" class="auto">+ 출고 행 추가를 누르세요</td></tr>`;
}
// 출고 행 파렛트 — 종류('파렛트' 체크한 부재료, 중단 포함 · 전체 이름 표시) + 수량. 저장하면 파렛트 관리에 기록·파렛트 재고 차감
const palletTypes = () => (M.sub || []).filter(m => +m.is_pallet > 0);   // 기준정보 부재료의 '파렛트'(1)·'빵상자'(2) 체크 기준 (이름 오타와 무관)
const ctrKindOf = mid => { const m = (M.sub || []).find(x => x.id === +mid); return m && +m.is_pallet === 2 ? "빵상자" : "파렛트"; };
// 출고 행들의 파렛트·빵상자 수 요약 — "파렛트 3개 · 빵상자 12개"
function ctrSumText(rows) {
  const s = {};
  rows.forEach(r => {
    [["pallet_qty", "pallet_mid"], ["box_qty", "box_mid"]].forEach(([qk, mk]) => {
      const q = Number(r[qk]) || 0; if (q > 0) { const k = ctrKindOf(r[mk]); s[k] = (s[k] || 0) + q; } });
  });
  return ["파렛트", "빵상자"].filter(k => s[k]).map(k => `${k} ${NF(s[k])}개`).join(" · ");
}
// 종류 목록 <option> — 파렛트·빵상자가 둘 다 있으면 묶음(optgroup)으로 나눠 표시
function ctrOptions(pts, selId) {
  const opt = t => `<option value="${t.id}"${t.id === selId ? " selected" : ""}>${esc(t.name)}</option>`;
  const pl = pts.filter(t => +t.is_pallet !== 2), bx = pts.filter(t => +t.is_pallet === 2);
  if (!pl.length || !bx.length) return pts.map(opt).join("");
  return `<optgroup label="🪵 파렛트">${pl.map(opt).join("")}</optgroup><optgroup label="📦 빵상자">${bx.map(opt).join("")}</optgroup>`;
}
// 출고 행 칸 — kind 1 = 🪵 파렛트(pallet_mid/qty), 2 = 📦 빵상자(box_mid/qty). 한 행에 둘 다 따로 적을 수 있다.
const SHIP_CTR = { 1: { mk: "pallet_mid", qk: "pallet_qty", ls: "shipPalletMid", nm: "파렛트" }, 2: { mk: "box_mid", qk: "box_qty", ls: "shipBoxMid", nm: "빵상자" } };
function shipCtrCell(r, kind) {
  const c = SHIP_CTR[kind];
  const pts = palletTypes().filter(t => (+t.is_pallet === 2) === (kind === 2));
  if (!pts.length) return `<button class="btn ghost sm" data-newctr="${kind}" title="기준정보 > 부재료에 '${kind === 2 ? "📦 빵상자" : "🪵 파렛트"}'로 등록합니다">＋ ${c.nm} 등록</button>`;
  if (!pts.some(t => t.id === r[c.mk])) {   // 기본 종류 = 마지막에 고른 것 (없으면 첫 번째)
    let last = null; try { last = +localStorage.getItem(c.ls) || null; } catch (e) { }
    r[c.mk] = pts.some(t => t.id === last) ? last : pts[0].id;
  }
  // 항상 고를 수 있게 — 등록된 종류 + 맨 아래 '＋ 새 종류 등록' (예: 빵상자 4호·5호)
  const sel = `<select class="mini-sel" data-f="${c.mk}" style="width:auto; min-width:120px; max-width:170px;" title="${c.nm} 종류 — 없는 종류는 맨 아래 '＋ 새 ${c.nm} 등록'">${pts.map(t => `<option value="${t.id}"${t.id === r[c.mk] ? " selected" : ""}>${esc(t.name)}</option>`).join("")}<option value="__newctr__">＋ 새 ${c.nm} 등록…</option></select>`;
  return `${sel} <input class="mini-input num" data-f="${c.qk}" value="${r[c.qk] || ""}" placeholder="개" style="width:48px;"
      title="이 출고와 함께 나간 ${c.nm} 수 — 저장하면 파렛트·빵상자 관리에 기록되고 그 재고에서 빠집니다">`;
}
// '＋ 새 파렛트/빵상자 등록' → 부재료 등록 창(종류 체크 미리 켬), 저장하면 이 행에 자동 선택
function shipNewCtr(index, kind) {
  pendingNewMat = { list: "ship", index, ctr: kind };
  openMaster("sub", null);
  const box = $("mstForm"), c = box && box.querySelector(`[data-ctr="${kind}"]`);
  if (c) { c.checked = true; c.dispatchEvent(new Event("change", { bubbles: true })); }
  const nm = box && box.querySelector('[data-mf="name"]'); if (nm) { nm.placeholder = kind === 2 ? "예: 빵상자 5호" : "예: 파렛트(KPP) 파랑"; nm.focus(); }
}
$("eShip").addEventListener("click", e => {
  const b = e.target.closest("[data-newctr]"); if (!b) return;
  const tr = b.closest("tr[data-i]"); if (tr) shipNewCtr(+tr.dataset.i, +b.dataset.newctr);
});
$("eShip").addEventListener("input", e => {   // (wireEntryTable보다 먼저 등록 — 그쪽이 표를 다시 그려도 기억되게)
  if (e.target.value === "__newctr__") {
    e.stopImmediatePropagation();
    const tr = e.target.closest("tr[data-i]"), kind = e.target.dataset.f === "box_mid" ? 2 : 1;
    const r = tr && E.ship[+tr.dataset.i];
    e.target.value = r && r[SHIP_CTR[kind].mk] ? r[SHIP_CTR[kind].mk] : "";
    if (tr) shipNewCtr(+tr.dataset.i, kind);
    return;
  }
  const f = e.target.dataset.f;
  if (f === "pallet_mid" || f === "box_mid") try { localStorage.setItem(f === "box_mid" ? "shipBoxMid" : "shipPalletMid", e.target.value); } catch (err) { }
});
/* ── 운송비 — 1행 = 운송 1건. 운송회사 = 거래처(유형 '운송사') 또는 택배사.
   택배사 + 운송장 번호 → 🔍가 그 택배사 공식 배송조회 페이지를 연다 (API 키·요금 없음) ── */
const COURIERS = [   // [코드, 이름, 조회 주소(뒤에 운송장 번호)]
  ["cj", "CJ대한통운", "https://trace.cjlogistics.com/next/tracking.html?wblNo="],
  ["hanjin", "한진택배", "https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2="],
  ["lotte", "롯데택배", "https://www.lotteglogis.com/home/reservation/tracking/linkView?InvNo="],
  ["logen", "로젠택배", "https://www.ilogen.com/web/personal/trace/"],
  ["epost", "우체국택배", "https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?sid1="],
  ["kdexp", "경동택배", "https://kdexp.com/service/delivery/etc/delivery.do?barcode="],
  ["daesin", "대신택배", "https://www.ds3211.co.kr/freight/internalFreightSearch.ht?billno="],
  ["hdexp", "합동택배", "https://hdexp.co.kr/basic_delivery.hd?barcode="],
  ["chunil", "천일택배", "https://www.chunil.co.kr/HTrace/HTrace.jsp?transNo="],
  ["ilyang", "일양로지스", "https://www.ilyanglogis.com/functionality/tracking_result.asp?hawb_no="],
];
const FREIGHT_KINDS = ["화물", "용차", "택배", "퀵", "직배송"];
const FREIGHT_PAYS = ["월정산", "선불", "착불", "현금"];
let pendingFreight = null;   // '➕ 운송사 등록'으로 연 거래처 폼 — 저장되면 이 행에 자동 선택
function freightTrackUrl(r) {
  const c = COURIERS.find(x => x[0] === r.courier);
  const no = String(r.waybill || "").replace(/[^0-9A-Za-z]/g, "");   // 하이픈·공백 제거
  return c && no ? c[2] + encodeURIComponent(no) : "";
}
/** 새 행 기본값 = 마지막에 쓴 구분·출발지·운송회사·결제 */
function newFreightRow() {
  let last = {}; try { last = JSON.parse(localStorage.getItem("freightLast") || "{}") || {}; } catch (e) { }
  return { kind: last.kind || "", origin: last.origin || "", dest: "", dest_partner_id: null,
    carrier_id: last.carrier_id || null, courier: last.courier || "", vehicle: last.vehicle || "",
    waybill: "", cost: "", vat_on: !!last.vat_on, pay: last.pay || "", note: "" };
}
// 운송비 부가세 — '부가세 10%' 체크 시 공급가(비용)×10% (원 단위 반올림)
const frNum = v => Number(String(v ?? "").replace(/,/g, "")) || 0;
const frVat = r => r.vat_on ? Math.round(frNum(r.cost) * 0.1) : 0;
function rememberFreight(r) {
  try { localStorage.setItem("freightLast", JSON.stringify({ kind: r.kind, origin: r.origin, carrier_id: r.carrier_id,
    courier: r.courier, vehicle: r.vehicle, pay: r.pay, vat_on: !!r.vat_on })); } catch (e) { }
}
function freightCarrierSel(r) {
  const cur = r.carrier_id ? "p:" + r.carrier_id : (r.courier ? "c:" + r.courier : "");
  const cs = (M.partner || []).filter(p => pTypes(p).includes("운송사") && (p.status !== "중지" || p.id === r.carrier_id));
  return `<select class="mini-sel" data-ff="carrier" style="width:124px;" title="운송회사 — 화물·용차 업체는 거래처에 유형 '운송사'로 등록">
    <option value="">— 선택 —</option>
    <optgroup label="운송사 (거래처)">${cs.map(p => `<option value="p:${p.id}"${cur === "p:" + p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}
      <option value="__new__">➕ 운송사 등록…</option></optgroup>
    <optgroup label="택배사 (운송장 조회)">${COURIERS.map(c => `<option value="c:${c[0]}"${cur === "c:" + c[0] ? " selected" : ""}>${c[1]}</option>`).join("")}</optgroup></select>`;
}
function renderFreight() {
  if (!$("eFreight")) return;
  const opt = (list, v) => `<option value="">—</option>` + list.map(x => `<option${x === v ? " selected" : ""}>${x}</option>`).join("");
  const inp = (r, f, w, ph, extra = "") => `<input class="mini-input" data-ff="${f}" value="${esc(r[f] || "")}" placeholder="${ph}" style="width:${w}px; text-align:left;"${extra}>`;
  $("eFreight").innerHTML = E.freight.map((r, i) => {
    const url = freightTrackUrl(r);
    return `<tr data-i="${i}">
    <td><select class="mini-sel" data-ff="kind" style="width:68px;">${opt(FREIGHT_KINDS, r.kind)}</select></td>
    <td>${inp(r, "origin", 92, "출발지", ' list="freightPlaces"')}</td>
    <td>${inp(r, "dest", 108, "도착지", ' list="freightPlaces"')}</td>
    <td>${freightCarrierSel(r)}</td>
    <td>${inp(r, "vehicle", 80, "예: 1톤 냉동", ' list="freightVehicles"')}</td>
    <td style="white-space:nowrap;">${inp(r, "waybill", 100, "운송장 번호", ' inputmode="numeric"')}
      <button class="btn ghost sm" data-ftrack ${url ? "" : "disabled"} title="택배사 공식 배송조회 페이지를 새 창으로 엽니다 (운송회사를 택배사로 고르고 운송장 번호를 넣으면 켜짐)">🔍</button></td>
    <td class="r"><input class="mini-input num" data-ff="cost" value="${r.cost || ""}" placeholder="원" style="width:80px;" inputmode="decimal"></td>
    <td style="white-space:nowrap;"><label style="display:inline-flex; align-items:center; gap:3px; font-size:12px; cursor:pointer;" title="체크하면 비용(공급가)의 10%를 부가세로 더합니다">
      <input type="checkbox" data-ff="vat_on"${r.vat_on ? " checked" : ""} style="width:14px; height:14px;">10%</label>
      <div class="auto num" data-fvat style="font-size:11px; line-height:1.2;">${frVatTxt(r)}</div></td>
    <td><select class="mini-sel" data-ff="pay" style="width:72px;">${opt(FREIGHT_PAYS, r.pay)}</select></td>
    <td>${inp(r, "note", 92, "")}</td>
    <td><button class="btn ghost sm" data-fdel>삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="11" class="auto">+ 운송 행 추가 또는 📥 오늘 출고에서 불러오기</td></tr>`;
  // 출발지·도착지 목록 = 예전에 쓴 장소 + 물류창고 + 출고 거래처 (거래처는 유형을 옆에 표시)
  const ps = (M.partner || []).filter(p => p.status !== "중지");
  const wh = ps.filter(p => pTypes(p).includes("물류창고")), sel = ps.filter(isSeller);
  const lbl = {};
  sel.forEach(p => lbl[p.name] = "판매처"); wh.forEach(p => lbl[p.name] = "🏭 물류창고");
  $("freightPlaces").innerHTML = [...new Set((E.freightPlaces || []).concat(wh.map(p => p.name), sel.map(p => p.name)))]
    .map(p => `<option value="${esc(p)}"${lbl[p] ? ` label="${lbl[p]}"` : ""}>`).join("");
  renderFreightSum();
}
function frVatTxt(r) { const v = frVat(r); return v ? `+${NF(v)}<br>= ${NF(frNum(r.cost) + v)}` : ""; }
function renderFreightSum() {
  const sup = E.freight.reduce((s, r) => s + frNum(r.cost), 0), vat = E.freight.reduce((s, r) => s + frVat(r), 0);
  const fm = E.freightMonth || { n: 0, cost: 0 };
  $("freightSum").innerHTML = `오늘 ${E.freight.length}건 · <b>${NF(sup + vat)}원</b>${vat ? ` <span class="auto">(공급가 ${NF(sup)} + 부가세 ${NF(vat)})</span>` : ""} &nbsp;·&nbsp; `
    + `<span class="auto">${(E.date || "").slice(0, 7)} 누계(저장된 것) ${NF(fm.n)}건 · ${NF(fm.cost)}원</span>`;
}
$("eFreight").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-i]"), f = e.target.dataset.ff; if (!tr || !f) return;
  const i = +tr.dataset.i, r = E.freight[i]; if (!r) return;
  if (f === "carrier") {
    const v = e.target.value;
    if (v === "__new__") {
      renderFreight();
      openMaster("partner", null);
      pendingFreight = i;
      const cb = document.querySelector('#mstForm [data-ptype][value="운송사"]'); if (cb) cb.checked = true;
      return;
    }
    r.carrier_id = v.startsWith("p:") ? +v.slice(2) : null;
    r.courier = v.startsWith("c:") ? v.slice(2) : "";
    if (r.courier && !r.kind) r.kind = "택배";
    rememberFreight(r); renderFreight(); return;
  }
  if (f === "vat_on") {
    r.vat_on = e.target.checked; E.dirty = true; rememberFreight(r);
    const v = tr.querySelector("[data-fvat]"); if (v) v.innerHTML = frVatTxt(r);
    renderFreightSum(); return;
  }
  r[f] = e.target.value;
  if (f === "dest") {   // 도착지가 거래처 이름과 같으면 그 거래처로 연결 (거래처별 운송비 집계용)
    const p = (M.partner || []).find(x => x.name === r.dest.trim()); r.dest_partner_id = p ? p.id : null;
  }
  if (f === "kind" || f === "pay" || f === "origin" || f === "vehicle") rememberFreight(r);
  if (f === "waybill") { const b = tr.querySelector("[data-ftrack]"); if (b) b.disabled = !freightTrackUrl(r); }
  if (f === "cost") { const v = tr.querySelector("[data-fvat]"); if (v) v.innerHTML = frVatTxt(r); renderFreightSum(); }
});
$("eFreight").addEventListener("click", e => {
  const tr = e.target.closest("tr[data-i]"); if (!tr) return;
  const i = +tr.dataset.i;
  if (e.target.closest("[data-fdel]")) { E.freight.splice(i, 1); E.dirty = true; renderFreight(); return; }
  if (e.target.closest("[data-ftrack]")) {
    const url = freightTrackUrl(E.freight[i] || {});
    if (url) window.open(url, "_blank", "noopener");
  }
});
$("addFreight").onclick = () => { E.freight.push(newFreightRow()); E.dirty = true; renderFreight(); };
// 완제품 출고의 거래처마다 운송 행 1개 (이미 그 거래처로 가는 행이 있으면 건너뜀)
$("freightFromShip").onclick = () => {
  const pids = [...new Set(E.ship.filter(r => r.product_id && r.partner_id).map(r => r.partner_id))];
  if (!pids.length) return toast("완제품 출고에 거래처를 고른 행이 없습니다");
  let added = 0;
  pids.forEach(pid => {
    if (E.freight.some(f => f.dest_partner_id === pid)) return;
    const p = (M.partner || []).find(x => x.id === pid);
    const rows = E.ship.filter(r => r.product_id && r.partner_id === pid);
    const pl = ctrSumText(rows);
    E.freight.push({ ...newFreightRow(), dest: p ? p.name : "", dest_partner_id: pid,
      note: `출고 ${rows.length}건` + (pl ? ` · ${pl}` : "") });
    added++;
  });
  if (added) E.dirty = true;
  renderFreight();
  toast(added ? `출고 거래처 ${added}곳을 운송 행으로 추가했습니다 — 운송회사·비용을 채워 주세요` : "출고 거래처가 이미 모두 운송 행에 있습니다");
};
// 출고량 타이핑 시 재고 초과 표시만 제자리 갱신 (표 재렌더 X → 포커스 유지)
function updateShipWarn() {
  const sum = shipSumByProduct();
  document.querySelectorAll("#eShip tr[data-i]").forEach(tr => {
    const r = E.ship[+tr.dataset.i]; if (!r) return;
    const avail = shipAvail(r.product_id);
    const over = r.product_id && sum[r.product_id] - avail > 0.5;
    const inp = tr.querySelector('[data-f="qty"]');
    if (inp) inp.classList.toggle("ship-over", !!over);
    const w = tr.querySelector(".ship-warn");
    if (w) {
      const t = shipWarnText(r, over, avail);
      w.style.display = t ? "" : "none";
      w.style.color = over ? "var(--crit)" : "#B45309";
      w.textContent = t;
    }
  });
}
// [전량] 버튼 — 선택 LOT(또는 제품 전체)의 재고를 출고량에 한번에 입력
$("eShip").addEventListener("click", e => {
  const b = e.target.closest("[data-shipall]"); if (!b) return;
  const r = E.ship[+b.dataset.shipall];
  if (!r || !r.product_id) return toast("제품을 먼저 선택하세요");
  const lots = E.shipLots[r.product_id] || [];
  let qty;
  if (r.prod_date || r.lotExpiry) {   // 특정 LOT 선택 → 그 LOT 재고
    const lot = shipLotOf(r);
    qty = lot ? lot.qty : shipAvail(r.product_id);
  } else {                            // 자동(FIFO) → 제품 전체 가용 재고
    qty = shipAvail(r.product_id);
  }
  r.qty = Math.round((Number(qty) || 0) * 1000) / 1000;
  renderShip();
  toast(`전량 ${NF(r.qty)}개 입력됨`);
});
// [LOT별 전량] — 이 제품의 생산일자(LOT)별 재고를 각각 전량으로 한 번에 여러 행으로 추가
$("eShip").addEventListener("click", e => {
  const b = e.target.closest("[data-shipsplit]"); if (!b) return;
  const idx = +b.dataset.shipsplit;
  const r = E.ship[idx]; if (!r || !r.product_id) return toast("제품을 먼저 선택하세요");
  const lots = (E.shipLots[r.product_id] || []).filter(l => (l.qty || 0) > 0.0005);
  if (lots.length <= 1) return toast("이 제품은 생산일자(LOT)가 하나뿐입니다");
  const partner = r.partner_id;   // 현재 행의 거래처를 각 LOT 행에 그대로 적용
  const rows = lots.map(l => ({ product_id: r.product_id, partner_id: partner,
    prod_date: l.made || "", lotExpiry: l.expiry || "", lotNo: l.no || 0,
    qty: Math.round((Number(l.qty) || 0) * 1000) / 1000 }));
  rows[0].pallet_qty = r.pallet_qty || ""; rows[0].pallet_mid = r.pallet_mid || null;   // 파렛트·빵상자는 첫 행에 유지 (중복 기록 방지)
  rows[0].box_qty = r.box_qty || ""; rows[0].box_mid = r.box_mid || null;
  E.ship.splice(idx, 1, ...rows);   // 현재 행을 LOT별 행들로 교체
  renderShip();
  toast(`${lots.length}개 LOT 전량(${NF(lots.reduce((s, l) => s + (Number(l.qty) || 0), 0))}개) 추가됨`);
});
/* 출고 생산일자(LOT) 선택: 그날 남아있는 생산일자별 재고를 불러와 표시 */
const _lotFetching = {};
function shipLotSel(r) {
  if (!r.product_id) return '<span class="auto" style="font-size:12px">제품 먼저 선택</span>';
  const lots = E.shipLots[r.product_id];
  if (!lots) { fetchShipLots(r.product_id); return '<span class="auto" style="font-size:12px">재고 확인 중…</span>'; }
  // 같은 (생산일,소비기한) LOT이 여럿이면 서버가 no(1,2,3…)를 부여 — 옵션 값에 포함해 구분·선택 가능하게
  const key = l => (l.made || "") + "|" + (l.expiry || "") + "|" + (l.no || 0);
  const rowKey = row => (row.prod_date || "") + "|" + (row.lotExpiry || "") + "|" + (row.lotNo || 0);
  const cur = (r.prod_date || "") + "|" + (r.lotExpiry || "") + "|" + (r.lotNo || 0);
  // 같은 제품의 다른 출고 행이 각 LOT에서 이미 뺀 수량 (이 행 제외, 특정 LOT을 고른 행만).
  // 서버 재고는 편집일 출고를 제외한 값이라, 폼의 다른 행 출고분을 빼야 '남은 재고'가 된다 → 이중 출고 방지.
  const used = {};
  (E.ship || []).forEach(row => {
    if (row === r || row.product_id !== r.product_id || !row.prod_date) return;
    const k = rowKey(row);
    used[k] = (used[k] || 0) + (Number(String(row.qty).replace(/,/g, "")) || 0);
  });
  const net = l => (Number(l.qty) || 0) - (used[key(l)] || 0);
  const known = !r.prod_date || lots.some(l => key(l) === cur);
  const pName = pid => { const pa = M.partner.find(x => x.id === pid); return pa ? pa.name : ""; };
  const label = (l, nq) => `${l.made || "생산일 미상 (이월)"}${l.no ? " #" + l.no : ""} · 재고 ${NF(nq)}${l.expiry ? " · ~" + l.expiry.slice(5) : ""}${l.partner_id ? " · " + pName(l.partner_id) : ""}`;
  // 남은 재고가 있는 LOT만 (단, 이 행이 이미 고른 LOT은 다 나갔어도 유지 — 재선택·수정용)
  const opts = lots.filter(l => net(l) > 0.0005 || key(l) === cur)
    .map(l => `<option value="${key(l)}" ${key(l) === cur ? "selected" : ""}>${label(l, net(l))}</option>`).join("");
  return `<select class="mini-sel" data-f="prod_date" style="max-width:270px">
    <option value="||0">자동 — 이월분 → 소비기한 임박순 (FIFO)</option>
    ${opts}
    ${!known ? `<option value="${cur}" selected>⚠ 선택한 재고 LOT 없음</option>` : ""}</select>`;
}
async function fetchShipLots(pid) {
  if (!E.date || _lotFetching[pid]) return;
  _lotFetching[pid] = true;
  try {
    const d = await api(`/api/lots/${pid}?date=${E.date}`);
    E.shipLots[pid] = d.lots || [];
  } catch (e) {
    E.shipLots[pid] = [];
  } finally {
    delete _lotFetching[pid];
    renderShip();
  }
}
/* ── 체크사항(이월 할 일) — 완료 전까지 다음날로 이월, 완료 시 취소선 ── */
function renderChecks() {
  const el = $("checkList"); if (!el) return;
  const canWrite = typeof ROLE === "undefined" || ROLE !== "guest";
  const list = E.checks || [];
  el.innerHTML = list.length ? list.map(c => {
    const doneGlobal = !!(c.done && c.done_date);           // 어느 날짜든 완료된 항목
    const doneHere   = doneGlobal && c.done_date === E.date; // 바로 이 날짜에 완료
    const doneOther  = doneGlobal && c.done_date !== E.date; // 다른 날(대개 이후)에 완료 → 이 날짜선 잠금
    const carried    = !doneGlobal && c.created_date && c.created_date < E.date;
    const locked     = !canWrite || doneOther;               // 다른 날 완료건은 이 날짜서 토글 불가
    if (canWrite && E.checkEditId === c.id) {   // 편집 모드 — 글자 수정
      return `<div style="display:flex; align-items:center; gap:6px; padding:5px 2px; border-bottom:1px solid var(--line-soft);">
        <input type="text" data-chkeditinput="${c.id}" value="${esc(c.text)}" style="flex:1; font-size:13px; padding:4px 7px; border:1px solid var(--line); border-radius:6px;">
        <button class="btn sm" data-chksave="${c.id}" style="flex:none; padding:0 10px; background:var(--solid); color:var(--solid-ink);">저장</button>
        <button class="btn ghost sm" data-chkcancel="${c.id}" style="flex:none; padding:0 8px;">취소</button></div>`;
    }
    return `<div style="display:flex; align-items:center; gap:8px; padding:5px 2px; border-bottom:1px solid var(--line-soft);">
      <input type="checkbox" data-chk="${c.id}" ${doneGlobal ? "checked" : ""} ${locked ? "disabled" : ""} title="${doneOther ? esc(c.done_date) + " 완료 — 이 날짜에서는 변경할 수 없습니다" : ""}" style="width:16px; height:16px; flex:none; cursor:${locked ? "not-allowed" : "pointer"};">
      <span style="flex:1; font-size:13px; ${doneGlobal ? "text-decoration:line-through; color:var(--muted);" : ""}">${esc(c.text)}${carried ? ` <span class="auto" style="font-size:11px;">(${esc(c.created_date.slice(5))}부터 이월)</span>` : ""}${doneGlobal ? ` <span class="auto" style="font-size:11px;">· ${esc(c.done_date.slice(5))} 완료${doneOther ? " (다른 날 완료)" : ""}</span>` : ""}</span>
      ${canWrite ? `<button class="btn ghost sm" data-chkedit="${c.id}" style="flex:none; padding:0 7px;">수정</button>
      <button class="btn ghost sm" data-chkdel="${c.id}" style="flex:none; padding:0 7px; color:var(--crit);">삭제</button>` : ""}</div>`;
  }).join("") : '<div class="auto" style="font-size:12px; padding:4px 0;">체크사항이 없습니다 — 다음날에도 챙길 일을 아래에 추가하세요 (완료 전까지 매일 이월)</div>';
}
async function addCheck() {
  const inp = $("checkInput"); const text = (inp.value || "").trim();
  if (!text) return;
  try {
    const res = await api("/api/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, date: E.date }) });
    (E.checks = E.checks || []).push({ id: res.id, text, created_date: E.date, done: 0, done_date: "" });
    inp.value = ""; renderChecks();
  } catch (e) { /* api 토스트 */ }
}
if ($("checkAdd")) {
  $("checkAdd").onclick = addCheck;
  $("checkInput").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addCheck(); } });
  $("checkList").addEventListener("click", async e => {
    const cb = e.target.closest("[data-chk]");
    if (cb) {
      try {
        await api("/api/check/" + cb.dataset.chk + "/done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: cb.checked, date: E.date }) });
        const c = (E.checks || []).find(x => x.id === +cb.dataset.chk);
        if (c) { c.done = cb.checked ? 1 : 0; c.done_date = cb.checked ? E.date : ""; }
        renderChecks();
      } catch (e2) { renderChecks(); }
      return;
    }
    const del = e.target.closest("[data-chkdel]");
    if (del) {
      if (!confirm("이 체크사항을 삭제할까요?")) return;
      try {
        await api("/api/check/" + del.dataset.chkdel, { method: "DELETE" });
        E.checks = (E.checks || []).filter(x => x.id !== +del.dataset.chkdel);
        renderChecks();
      } catch (e2) { /* api 토스트 */ }
      return;
    }
    const edit = e.target.closest("[data-chkedit]");
    if (edit) { E.checkEditId = +edit.dataset.chkedit; renderChecks();
      const inp = $("checkList").querySelector(`[data-chkeditinput="${E.checkEditId}"]`); if (inp) { inp.focus(); inp.select(); }
      return;
    }
    const cancel = e.target.closest("[data-chkcancel]");
    if (cancel) { E.checkEditId = null; renderChecks(); return; }
    const save = e.target.closest("[data-chksave]");
    if (save) { await _checkSaveEdit(+save.dataset.chksave); return; }
  });
  // 편집 입력창 Enter=저장 / Esc=취소
  $("checkList").addEventListener("keydown", async e => {
    const inp = e.target.closest("[data-chkeditinput]"); if (!inp) return;
    if (e.key === "Enter") { e.preventDefault(); await _checkSaveEdit(+inp.dataset.chkeditinput); }
    else if (e.key === "Escape") { E.checkEditId = null; renderChecks(); }
  });
}
async function _checkSaveEdit(cid) {
  const inp = $("checkList").querySelector(`[data-chkeditinput="${cid}"]`); if (!inp) return;
  const text = (inp.value || "").trim();
  if (!text) { toast("체크사항 내용을 입력하세요"); inp.focus(); return; }
  try {
    await api("/api/check/" + cid, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const c = (E.checks || []).find(x => x.id === cid); if (c) c.text = text;
    E.checkEditId = null; renderChecks();
    toast("체크사항이 수정되었습니다");
  } catch (e) { /* api 토스트 */ }
}
/* 입고 카드 합계 — 실사 카드의 '입고'는 여기서 계산 (입고 카드에 그 자재가 없으면 과거 저장분 폴백) */
function matInTotal(mid) {
  return (E.matIn || []).filter(x => x.material_id === mid)
    .reduce((s, x) => s + (Number(x.qty) || 0), 0);
}
function effIn(r) {
  return (E.matIn || []).some(x => x.material_id === r.material_id)
    ? matInTotal(r.material_id) : (Number(r.in_qty) || 0);
}
function renderMatIn() {
  const all = M.raw.concat(M.sub);
  // 거래처 자동완성 — 자재 공급처 우선 정렬 (발주서와 동일 기준)
  $("miPaDl").innerHTML = M.partner.filter(p => p.status !== "중지")
    .sort((a, b) => (pHasType(b,"자재 공급처") - pHasType(a,"자재 공급처")) || a.name.localeCompare(b.name, "ko"))
    .map(p => `<option value="${esc(p.name)}">${esc(p.type || "")}</option>`).join("");
  const supRow = r => r.sec === "sup" || isSupKind((materialById(r.material_id) || {}).kind);
  const ix = E.matIn.map((r, i) => [r, i]);
  $("eSupIn").innerHTML = ix.filter(([r]) => supRow(r)).map(([r, i]) => {
    const m = materialById(r.material_id) || {};
    const opt = (lbl, arr) => arr.length ? `<optgroup label="${lbl}">${arr.map(o => `<option value="${o.id}" ${o.id === r.material_id ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</optgroup>` : "";
    const act = k => (M[k] || []).filter(c => c.status !== "중단" || c.id === r.material_id);
    return `<tr data-i="${i}">
      <td><select class="mini-sel nm" data-f="material_id"><option value="">— 소모품·비품 —</option><option value="__new_cons__">➕ 새 소모품 등록…</option><option value="__new_equip__">➕ 새 비품 등록…</option>${opt("🧽 소모품", act("cons"))}${opt("🔧 비품", act("equip"))}</select></td>
      <td class="auto">${esc(m.unit || "")}</td>
      <td class="r"><input class="mini-input num" data-f="qty" value="${r.qty ?? ""}"></td>
      <td><input class="mini-input" data-f="partner" list="miPaDl" value="${esc(r.partner || "")}" placeholder="🔍 거래처 (선택)" autocomplete="off" style="width:130px; text-align:left"></td>
      <td class="r"><input class="mini-input num" data-f="price" value="${r.price || ""}" placeholder="단가 (선택)"></td>
      <td><input class="mini-input w" style="text-align:left" data-f="note" value="${esc(r.note || "")}" placeholder="메모"></td>
      <td><button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="7" class="auto">+ 입고 행 추가 — 장갑·A4·세제·스크래퍼 등 (기준정보 › 소모품 / 비품 탭에 등록된 것)</td></tr>`;
  $("eMatIn").innerHTML = ix.filter(([r]) => !supRow(r)).map(([r, i]) => {
    const m = materialById(r.material_id) || {};
    return `<tr data-i="${i}">
      <td>${matSel(r.material_id, 'data-f="material_id"', NEWMAT_OPTS, "nm", true)}</td>
      <td class="auto">${esc(m.unit || "")}</td>
      <td class="r"><input class="mini-input num" data-f="qty" value="${r.qty ?? ""}"></td>
      <td><input class="mini-input" data-f="partner" list="miPaDl" value="${esc(r.partner || "")}" placeholder="🔍 거래처 (선택)" autocomplete="off" style="width:130px; text-align:left"></td>
      <td class="r"><input class="mini-input num" data-f="price" value="${r.price || ""}" placeholder="단가 (선택)" title="입고 단가를 입력하면 자재 이력의 단가 추이 그래프와 월간 리포트에 집계됩니다" style="width:90px" inputmode="decimal"></td>
      <td><input class="mini-input datepick" type="text" readonly data-f="made" value="${esc(r.made || "")}" placeholder="📅 제조일자" style="width:135px"></td>
      <td><input class="mini-input datepick" type="text" readonly data-f="expiry" value="${esc(r.expiry || "")}" placeholder="📅 유통기한" style="width:135px"></td>
      <td><input class="mini-input w num" style="text-align:left" data-f="note" value="${esc(r.note || "")}" placeholder="메모"></td>
      <td><button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="9" class="auto">+ 입고 행 추가 — 재고 실사 카드에 발주량·발주일을 적어두면 입고 전까지 여기 자동으로 나타납니다 (소모품·비품은 아래 칸)</td></tr>`;
}
// 이날 기록된 제품별 사용 합 (실사 사용량과의 차이 = 로스/조정)
function usageSumOf(mid) {
  return E.usage.filter(u => u.material_id === mid)
    .reduce((s, u) => s + (Number(String(u.qty).replace(/,/g, "")) || 0), 0);
}
// 실사 사용량 대비 기록 사용 합의 차이 표시 (+ = 기록보다 더 씀(로스) / − = 덜 씀)
function lossHtml(mid, used) {
  const rec = usageSumOf(mid);
  if (!(rec > 0)) return "";
  const diff = Math.round((used - rec) * 1000) / 1000;
  if (Math.abs(diff) < 0.0005) return "";
  return `<div class="auto" style="font-size:10.5px; color:${diff > 0 ? "#B45309" : "var(--ok)"}"
    title="실사 사용량 ${NF(used)} − 기록된 제품별 사용 합 ${NF(rec)} — 국자 계량 오차·흘림 등 자연 로스는 이 값으로 흡수하면 되고, 입고를 가짜로 넣을 필요 없습니다">로스 ${diff > 0 ? "+" : ""}${NF(diff)}</div>`;
}
// 유통기한 만료 재고 경고 + 확정 폐기 버튼 (자동/실사 행 공통) · 그날 폐기 기록·취소
function matExpiryHtml(mid) {
  if (!mid) return "";
  const unit = (materialById(mid) || {}).unit || "";
  const ex = (E.matExpiry || {})[mid];
  const disp = (E.matDisposal || []).filter(x => x.material_id === mid);
  const canStock = typeof MYDUTY !== "undefined" && MYDUTY.has && MYDUTY.has("stock");
  let html = "";
  if (ex && ex.expired > 0) {
    const exps = (ex.batches || []).map(b => b.exp).filter(Boolean);
    const el = exps.length ? ` · 기한 ${exps.join(", ")} 지남` : "";
    html += `<div style="margin-top:3px; font-size:11px; color:var(--crit); display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
      <span title="유통기한이 지난 재고입니다 — 확정 폐기하면 실재고에서 차감되어 더 이상 사용되지 않습니다">⚠ 만료 <b>${NF(ex.expired)}${esc(unit)}</b>${el}</span>
      ${canStock ? `<button type="button" class="btn ghost sm" data-matdispose="${mid}" style="color:var(--crit); border-color:var(--crit); padding:1px 8px;">확정 폐기</button>` : ""}</div>`;
  }
  if (disp.length) {
    const tot = disp.reduce((s, x) => s + (Number(x.qty) || 0), 0);
    html += `<div style="margin-top:2px; font-size:11px; color:var(--muted);">🗑 폐기 ${NF(tot)}${esc(unit)}${canStock ? disp.map(x =>
      `<button type="button" class="btn ghost sm" data-matdispundo="${x.id}" style="padding:0 6px; margin-left:4px;" title="${esc((x.reason || "") + " " + (x.expiry || ""))} — 클릭하면 취소(재고 복구)">취소</button>`).join("") : ""}</div>`;
  }
  return html;
}
function renderMat() {
  const all = M.raw.concat(M.sub);
  // 실사 행이 있는 자재는 자동 반영 행을 숨김 (실사 우선 — 저장 시에도 실사 기준으로 계산됨)
  const manualIds = new Set(E.mat.map(r => r.material_id).filter(Boolean));
  const rows = E.mat.map((r, i) => {
    const m = materialById(r.material_id) || {};
    const prev = r.prev_qty !== "" && r.prev_qty != null ? Number(r.prev_qty) : (E.prevStock[r.material_id] ?? 0);
    const inq = effIn(r);
    const used = prev + inq - (Number(r.real_qty) || 0);
    const replacing = (E.autoMat || []).some(a => a.material_id === r.material_id);
    // select가 width:100%라 칩을 그냥 이어붙이면 옆 칸(단위)을 침범한다 — .namecell flex로 나란히
    return `<tr data-i="${i}">
      <td><div class="namecell">
        ${matSel(r.material_id, 'data-f="material_id"', NEWMAT_OPTS)}${replacing
        ? '<span class="chip cat" style="flex:none; white-space:nowrap" title="이 자재는 자동 반영(제품별 사용 합계) 대신 이 실사 값이 우선 적용됩니다 — 자동 반영 행은 숨겨집니다">실사 우선</span>' : ""}
      </div>${matExpiryHtml(r.material_id)}</td>
      <td class="auto">${esc(m.unit || "")}</td>
      <td class="r auto">${NF(prev)}</td>
      <td class="r auto" ${inq > 0 ? 'style="color:var(--ok); font-weight:700"' : ""} title="입고는 '원부자재 입고' 카드에서 입력">${inq ? "+" + NF(inq) : "0"}</td>
      <td class="r"><input class="mini-input num" data-f="real_qty" value="${r.real_qty}"></td>
      <td class="r">${r.real_qty !== "" && r.material_id
        ? `<button class="uselink num" data-use="${r.material_id}">${NF(used)}</button>${lossHtml(r.material_id, used)}` : '<span class="auto">—</span>'}</td>
      <td class="r"><input class="mini-input num" data-f="order_qty" value="${r.order_qty || ""}" style="width:64px"></td>
      <td><input class="mini-input datepick" type="text" readonly style="text-align:left; width:130px" data-f="order_date" value="${esc(r.order_date)}" placeholder="📅 발주/입고예정"></td>
      <td><button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("");
  const autoRows = (E.autoMat || []).filter(r => !manualIds.has(r.material_id)).map(r => `<tr style="color:var(--muted)">
    <td>${esc(r.name)} <span class="chip cat">자동 반영</span>${matExpiryHtml(r.material_id)}</td>
    <td>${esc(r.unit)}</td><td class="r">${NF(r.prev_qty)}</td>
    <td class="r" ${r.in_qty > 0 ? 'style="color:var(--ok); font-weight:700"' : ""}>${r.in_qty ? "+" + NF(r.in_qty) : "0"}</td>
    <td class="r"><button class="uselink num" data-fixreal="${r.material_id}"
      title="실재고가 맞지 않으면 클릭해서 직접 입력 — 자동 계산 대신 이 값이 적용됩니다">${NF(r.real_qty)} ✏️</button></td>
    <td class="r"><button class="uselink num" data-use="${r.material_id}">${NF(r.used_qty)}</button></td>
    <td colspan="3" class="hint" style="white-space:normal">전일재고 + 입고 − 제품별 사용 합계로 자동 계산 — 실재고를 클릭하면 실사로 고칠 수 있습니다</td></tr>`).join("");
  // 이 날짜에 실사·자동 행이 없어도 유통기한 만료 재고(또는 폐기 기록)가 있는 자재는 별도 행으로 노출 → 확정 폐기 가능
  const shownIds = new Set([...E.mat.map(r => r.material_id), ...(E.autoMat || []).map(r => r.material_id)].filter(Boolean));
  const extraIds = [...new Set([...Object.keys(E.matExpiry || {}).map(Number),
                                ...(E.matDisposal || []).map(x => x.material_id)])].filter(mid => !shownIds.has(mid));
  const expRows = extraIds.map(mid => {
    const m = materialById(mid) || {};
    const oh = (E.matExpiry[mid] || {}).onhand;
    return `<tr style="color:var(--muted)"><td>${esc(m.name || ("#" + mid))}${matExpiryHtml(mid)}</td>
      <td>${esc(m.unit || "")}</td>
      <td class="r">${oh != null ? NF(oh) : "—"}</td>
      <td colspan="6" class="hint" style="white-space:normal">이 날짜엔 입력 기록이 없지만 유통기한 만료 재고가 있습니다 — 확정 폐기로 재고에서 차감하세요</td></tr>`;
  }).join("");
  $("eMat").innerHTML = (rows + autoRows + expRows)
    || `<tr><td colspan="9" class="auto">+ 자재 행 추가 또는 직전 기록일 자재 불러오기 · 실사가 없으면 입고·제품별 사용으로 자동 계산됩니다</td></tr>`;
}
// 자동 반영 행 전용 동작 — 이 행들은 tr[data-i]가 없어 wireEntryTable 핸들러가 잡지 못한다
$("eMat").addEventListener("click", e => {
  // 만료 폐기 버튼은 실사·자동 행 어디에 있든 여기서 처리 (tr[data-i] 가드보다 먼저)
  const dz = e.target.closest("[data-matdispose]");
  if (dz) { e.stopPropagation(); openMatDispose(+dz.dataset.matdispose); return; }
  const du = e.target.closest("[data-matdispundo]");
  if (du) { e.stopPropagation(); undoMatDispose(+du.dataset.matdispundo); return; }
  if (e.target.closest("tr[data-i]")) return;      // 실사 행은 wireEntryTable이 처리
  const fix = e.target.closest("[data-fixreal]");
  if (fix) {
    // 실재고가 안 맞으면 클릭 → 실사 행으로 승격해 직접 고칠 수 있게 (실사가 자동 계산보다 우선)
    const mid = +fix.dataset.fixreal;
    const a = (E.autoMat || []).find(x => x.material_id === mid);
    if (!a) return;
    E.mat.push({ material_id: mid, prev_qty: a.prev_qty, in_qty: a.in_qty,
                 real_qty: a.real_qty, order_date: "", order_qty: "" });
    renderMat();
    const inp = $("eMat").querySelector(`tr[data-i="${E.mat.length - 1}"] [data-f="real_qty"]`);
    if (inp) { inp.focus(); inp.select(); }
    toast(`'${a.name}' 실사 행으로 옮겼습니다 — 실재고를 고치고 [재고·입고 저장]을 누르세요`);
    return;
  }
  const u = e.target.closest("[data-use]");        // 자동 반영 행의 사용량 클릭 → 사용처 분석
  if (u) openUse(+u.dataset.use, E.date);
});
// 유통기한 만료분 확정 폐기 — 폐기 수량·폐기일(기본=만료 시작일=유통기한+1)·사유를 골라 실재고에서 차감
function isoPlus(iso, n) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n), p = x => String(x).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}
const MDISP = {};
function openDisposeModal(o) {
  Object.assign(MDISP, o);
  const firstExpired = o.expiry ? isoPlus(o.expiry, 1) : "";   // 만료 시작일 = 유통기한 + 1일(당일까지 사용)
  $("matDispInfo").innerHTML = o.generic
    ? `<b>${esc(o.name)}</b> · 현재고 <b style="color:#c0392b;">${NF(o.expired)}${esc(o.unit || "")}</b> <span class="auto">(전체 또는 일부 수량 폐기)</span>`
    : `<b>${esc(o.name)}</b> · 만료 재고 <b style="color:#c0392b;">${NF(o.expired)}${esc(o.unit || "")}</b>`
    + (o.expiry ? ` <span class="auto">(유통기한 ${esc(o.expiry)} · ${esc(firstExpired)}부터 만료)</span>` : "");
  $("matDispQty").value = o.expired;
  $("matDispReason").value = o.generic ? "폐기" : "유통기한 만료";
  $("matDispDate").value = firstExpired || todayISO();
  const expBtn = $("matDispExpiry");
  if (firstExpired) { expBtn.style.display = ""; expBtn.textContent = `만료일 (${firstExpired})`; expBtn.dataset.d = firstExpired; }
  else expBtn.style.display = "none";
  updateDispWarn();
  $("matDispOverlay").classList.add("on");
}
function updateDispWarn() {
  const d = $("matDispDate").value;
  $("matDispWarn").style.display = (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < todayISO()) ? "" : "none";
}
$("matDispDate").addEventListener("change", updateDispWarn);
$("matDispToday").onclick = () => { $("matDispDate").value = todayISO(); updateDispWarn(); };
$("matDispExpiry").onclick = () => { $("matDispDate").value = $("matDispExpiry").dataset.d || todayISO(); updateDispWarn(); };
$("matDispCancel").onclick = () => $("matDispOverlay").classList.remove("on");
$("matDispOk").onclick = async () => {
  const qty = Number(String($("matDispQty").value).replace(/,/g, "")) || 0;
  const date = $("matDispDate").value;
  const reason = $("matDispReason").value.trim() || "유통기한 만료";
  if (!(qty > 0)) return toast("폐기 수량을 입력하세요");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast("폐기일을 선택하세요");
  try {
    await api("/api/matdisposal", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, material_id: MDISP.mid, qty, reason, expiry: MDISP.expiry || "" }) });
    $("matDispOverlay").classList.remove("on");
    toast(`${MDISP.name} ${NF(qty)}${MDISP.unit || ""} · ${date} 폐기 처리되었습니다`);
    if (MDISP.onReload) MDISP.onReload();
  } catch (e) { /* api 토스트 */ }
};
async function openMatDispose(mid) {
  const m = materialById(mid) || {};
  const ex = (E.matExpiry || {})[mid];
  if (!ex || !(ex.expired > 0)) return;
  const exps = (ex.batches || []).map(b => b.exp).filter(Boolean).sort();
  openDisposeModal({ mid, name: m.name, unit: m.unit || "", expired: ex.expired,
    expiry: exps[0] || "", onReload: () => loadDay(E.date) });
}
async function undoMatDispose(did) {
  if (!confirm("이 폐기 기록을 취소할까요? — 재고가 복구됩니다")) return;
  try {
    await api("/api/matdisposal/" + did, { method: "DELETE" });
    toast("폐기가 취소되었습니다 — 재고가 복구되었습니다");
    await loadDay(E.date);
  } catch (e) { /* api 토스트 */ }
}

/* ── 자재 현황 화면 — 전체 원부자재 재고·유통기한(FEFO)·부족을 한눈에 + 확정폐기·발주·이력 ── */
const MATSTAT = { date: "", data: null, filter: "stock", kind: "all", q: "", sel: new Map() };   // filter: stock(재고 목록, kind로 구분)·disp(폐기)·expired/soon/low(위 카드)
const MS_KINDS = [["all", "전체"], ["raw", "원재료"], ["sub", "부재료"], ["cons", "소모품"], ["equip", "비품"], ["semi", "반제품"]];
function msKindKey(it) { return Number(it.is_semi) ? "semi" : it.kind; }  // sel: material_id → {material_id,name,unit,qty}
async function loadMatStatus() {
  MATSTAT.sel = new Map();   // 새로 불러올 때 선택 초기화
  MATSTAT.date = todayISO();   // 항상 현재 기준 (만료·임박·부족·폐기 내역을 전체 날짜로 표시)
  $("msDate").value = MATSTAT.date;
  try { MATSTAT.data = await api("/api/matstatus?date=" + encodeURIComponent(MATSTAT.date)); }
  catch (e) { return; }
  $("msDateLbl").textContent = `${MATSTAT.date} (${dowOf(MATSTAT.date)}) 현재 기준`;
  const s = MATSTAT.data.summary || {};
  const cnt = (s.expired || 0) + (s.low || 0);
  const nb = $("navMatCnt"); if (nb) { nb.textContent = cnt; nb.style.display = cnt > 0 ? "" : "none"; }
  renderMatStatus();
}
function msKind(it) { return it.is_semi ? "반제품" : kindKo(it.kind); }
function renderMatStatus() {
  const d = MATSTAT.data; if (!d) return;
  const canStock = typeof MYDUTY !== "undefined" && MYDUTY.has && MYDUTY.has("stock");
  const s = d.summary || { expired: 0, soon: 0, low: 0 };
  const card = (key, icon, label, n, color) => {
    const isVar = color.indexOf("var(") === 0;   // var(--ink) 등은 hex 연결(+"1a") 불가 → 선택 배경은 soft 토큰으로 대체
    const selBg = isVar ? "var(--accent-soft)" : color + "1a";
    return `<button type="button" data-msfilter="${key}"
    style="flex:1; min-width:118px; text-align:left; border:1px solid ${MATSTAT.filter === key ? color : "var(--line)"}; background:${MATSTAT.filter === key ? selBg : "var(--bg)"}; border-radius:10px; padding:9px 12px; cursor:pointer;">
    <div style="font-size:12px; color:var(--muted);">${icon} ${label}</div>
    <div style="font-size:20px; font-weight:800; color:${n > 0 ? color : "var(--muted)"};">${NF(n)}<span style="font-size:12px; font-weight:500; color:var(--muted);"> 종</span></div></button>`;
  };
  $("msSummary").innerHTML =
    card("stock", "📦", "전체 자재", (d.items || []).length, "var(--ink)") +
    card("expired", "⚠", "유통기한 만료", s.expired, "#c0392b") +
    card("soon", "⏰", `임박 (${d.soon_days || 7}일)`, s.soon, "#B45309") +
    card("low", "📉", "재고 부족", s.low, "#B45309");
  const chip = (key, label) => `<button type="button" class="btn ghost sm" data-msfilter="${key}"
    style="${MATSTAT.filter === key ? "background:var(--ink); color:var(--bg); border-color:var(--ink);" : ""}">${label}</button>`;
  const disposals = d.disposals || [], lowEvents = d.low_events || [], items = d.items || [];
  const kcnt = {}; items.forEach(it => { const k = msKindKey(it); kcnt[k] = (kcnt[k] || 0) + 1; });
  const kchip = (k, label) => { const on = MATSTAT.filter === "stock" && MATSTAT.kind === k, n = k === "all" ? items.length : (kcnt[k] || 0);
    return `<button type="button" class="btn ghost sm" data-mskind="${k}" style="${on ? "background:var(--ink); color:var(--bg); border-color:var(--ink);" : ""}">${label} <span style="opacity:.6; font-weight:500;">${NF(n)}</span></button>`; };
  $("msFilters").innerHTML = MS_KINDS.filter(([k]) => k === "all" || k === "raw" || k === "sub" || k === "cons" || k === "equip" || kcnt[k])
      .map(([k, l]) => kchip(k, l)).join("")
    + `<span style="width:1px; background:var(--line); margin:0 4px;"></span>`
    + chip("disp", `폐기 내역${disposals.length ? " " + disposals.length : ""}`)
    + (["expired", "soon", "low"].includes(MATSTAT.filter) ? `<span class="auto" style="align-self:center; font-size:12px; margin-left:4px;">위 카드에서 고른 ${({ expired: "유통기한 만료", soon: "임박", low: "재고 부족" })[MATSTAT.filter]} 목록</span>` : "")
    + (canStock && s.low && MATSTAT.filter === "low" ? `<button type="button" class="btn sm" id="msBulkOrder" style="margin-left:6px;">부족 ${s.low}종 → 발주서</button>` : "")
    + (canStock && ["low", "stock"].includes(MATSTAT.filter) ? `<button type="button" class="btn ghost sm" id="msSelAll" style="margin-left:6px;">☑ 전체 선택</button>` : "")
    + (canStock && MATSTAT.sel.size ? `<button type="button" class="btn sm" id="msSelOrder" style="margin-left:6px; background:var(--solid); color:var(--solid-ink);">✅ 선택 ${MATSTAT.sel.size}종 발주서</button><button type="button" class="btn ghost sm" id="msSelClear">선택 해제</button>` : "");
  // 부족 자재 앞에 붙는 일괄 발주 선택 체크박스 — 부족 행마다(발주 버튼이 있는 곳마다) 표시. 같은 자재는 material_id로 1종만 담긴다.
  const selChk = (mid, nm, un, q) => (canStock && q > 0) ? `<input type="checkbox" data-mssel="${mid}" data-q="${q}" data-nm="${esc(nm || "")}" data-un="${esc(un || "")}" ${MATSTAT.sel.has(mid) ? "checked" : ""} title="일괄 발주 선택" style="width:15px; height:15px; margin-right:6px; vertical-align:middle; cursor:pointer;">` : "";
  const q = MATSTAT.q ? MATSTAT.q.toLowerCase() : "";
  const kindTxt = kindKo;
  // ── 폐기 내역 뷰 — 자동/수동 폐기를 폐기일과 함께, [취소]로 되돌림 ──
  if (MATSTAT.filter === "disp") {
    $("msHead").innerHTML = ["폐기일", "자재명", "구분", "폐기수량", "유통기한", "사유", "처리"].map((h, i) =>
      `<th style="padding:6px 8px; border-bottom:2px solid var(--line); text-align:${i === 1 ? "left" : (i === 3 ? "right" : "center")}; font-size:12px; color:var(--muted);">${h}</th>`).join("");
    let dl = q ? disposals.filter(x => (x.name || "").toLowerCase().includes(q)) : disposals.slice();
    $("msBody").innerHTML = dl.length ? dl.map(x => {
      const u = esc(x.unit || "");
      return `<tr style="border-bottom:1px solid var(--line-soft);">
        <td style="padding:6px 8px; text-align:center; font-weight:700;">${esc(x.date)}</td>
        <td style="padding:6px 8px;"><button class="uselink" data-mshist="${x.material_id}" style="font-weight:600; text-align:left;">${esc(x.name)}</button></td>
        <td style="padding:6px 8px; text-align:center;"><span class="chip cat" style="font-size:10.5px;">${kindTxt(x.kind)}</span></td>
        <td style="padding:6px 8px; text-align:right; font-weight:700; color:#c0392b;">${NF(x.qty)}${u}</td>
        <td style="padding:6px 8px; text-align:center; color:var(--muted); font-size:11.5px;">${esc(x.expiry || "—")}</td>
        <td style="padding:6px 8px; text-align:center; font-size:11.5px;">${esc(x.reason || "")} ${x.auto ? '<span class="chip" style="background:#eef0f2; font-size:10px;">자동</span>' : '<span class="chip cat" style="font-size:10px;">수동</span>'}</td>
        <td style="padding:6px 8px; text-align:center;">${canStock ? `<button class="btn ghost sm" data-mdundo="${x.id}" style="padding:1px 8px;">취소</button>` : "—"}</td></tr>`;
    }).join("") : `<tr><td colspan="7" class="auto" style="padding:16px; text-align:center;">폐기 내역이 없습니다</td></tr>`;
    return;
  }
  // ── 재고 목록 — 전체 자재 현재 상태 표 ──
  if (MATSTAT.filter === "stock") {
    $("msHead").innerHTML = ["자재명", "구분", "현재고", "유통기한", "안전재고", "최근입고", "처리"].map((h, i) =>
      `<th style="padding:6px 8px; border-bottom:2px solid var(--line); text-align:${i === 0 || i === 3 ? "left" : (i === 2 || i === 4 ? "right" : "center")}; font-size:12px; color:var(--muted);">${h}</th>`).join("");
    let list = MATSTAT.kind === "all" ? items.slice() : items.filter(x => msKindKey(x) === MATSTAT.kind);
    if (q) list = list.filter(x => (x.name || "").toLowerCase().includes(q));
    $("msBody").innerHTML = list.length ? list.map(it => {
      const u = esc(it.unit || "");
      let exp = '<span class="auto">—</span>';
      if (it.expired > 0) exp = `<span style="color:#c0392b; font-weight:700;">⚠ 만료 ${NF(it.expired)}${u}</span>`;
      else if (it.exp) { const dd = it.exp_days; exp = (dd != null && dd <= (d.soon_days || 7)) ? `<span style="color:#B45309; font-weight:600;">⏰ ${esc(it.exp)}</span> <span class="auto" style="font-size:11px;">D-${dd}</span>` : `${esc(it.exp)}${dd != null ? ` <span class="auto" style="font-size:11px;">D-${dd}</span>` : ""}`; }
      let saf = it.safety > 0 ? `${NF(it.safety)}${u}` : '<span class="auto">—</span>';
      if (it.low) saf = `<span style="color:#B45309; font-weight:700;">${NF(it.safety)}${u}</span><div class="auto" style="font-size:11px; color:#B45309;">부족 ${NF(it.shortage)}${u}</div>`;
      return `<tr style="border-bottom:1px solid var(--line-soft);">
        <td style="padding:6px 8px;"><button class="uselink" data-mshist="${it.id}" style="font-weight:600; text-align:left;">${esc(it.name)}</button></td>
        <td style="padding:6px 8px; text-align:center;"><span class="chip cat" style="font-size:10.5px;">${msKind(it)}</span></td>
        <td style="padding:6px 8px; text-align:right; font-weight:700; ${it.onhand < 0 ? "color:var(--crit);" : ""}">${NF(it.onhand)}${u}</td>
        <td style="padding:6px 8px;">${exp}</td>
        <td style="padding:6px 8px; text-align:right;">${saf}</td>
        <td style="padding:6px 8px; text-align:center; font-size:11.5px; color:var(--muted);">${esc(it.last_in || "—")}</td>
        <td style="padding:6px 8px; text-align:center; white-space:nowrap;">${canStock && it.low && !it.ordered ? `${selChk(it.id, it.name, it.unit, Math.ceil((it.shortage || 0) * 100) / 100)}<button class="btn ghost sm" data-msorder="${it.id}" data-q="${Math.ceil((it.shortage || 0) * 100) / 100}" data-nm="${esc(it.name || "")}" data-un="${esc(it.unit || "")}" style="padding:1px 8px;">발주</button>` : ""}${canStock && it.onhand > 0 && ["raw", "sub", "cons", "equip"].includes(it.kind)
          ? ` <button class="btn ghost sm" data-msuse="${it.id}" style="padding:1px 8px;" title="다 썼거나 일부 쓴 수량을 기록 — 오늘 날짜 재고 실사로 반영">사용 처리</button>` : ""}${canStock && it.onhand > 0 && ["raw", "sub"].includes(it.kind)
          ? ` <button class="btn ghost sm" data-msdrop="${it.id}" style="padding:1px 8px; color:#c0392b; border-color:#c0392b;" title="${it.expired > 0 ? "유통기한 만료분 확정 폐기" : "파손·변질 등으로 버린 수량을 폐기로 기록 — 재고에서 차감되고 '폐기 내역'에 남습니다"}">폐기</button>` : ""}${!(canStock && ((it.low && !it.ordered) || (it.onhand > 0 && ["raw", "sub", "cons", "equip"].includes(it.kind)))) ? "—" : ""}</td></tr>`;
    }).join("") : `<tr><td colspan="7" class="auto" style="padding:16px; text-align:center;">해당하는 자재가 없습니다</td></tr>`;
    return;
  }
  // ── 이벤트 로그 (전체 기간) — 만료·임박·부족을 발생일과 함께 한 줄씩, 최신 위로 ──
  // (폐기 처리된 만료는 '폐기 내역'에만 표시하고 여기선 제외 — 아직 처리 안 된 것만)
  const events = [];
  items.filter(x => x.expired > 0).forEach(x => {
    const exps = (x.exp_batches || []).map(b => b.exp).filter(Boolean).sort();
    events.push({ date: exps.length ? isoPlus(exps[0], 1) : "", type: "만료", material_id: x.id, name: x.name, unit: x.unit, kind: x.kind,
      content: `${NF(x.expired)}${x.unit || ""} 만료 · 미처리${exps.length ? ` (유통기한 ${exps.join(", ")})` : ""}`, color: "#c0392b",
      act: canStock ? `<button class="btn ghost sm" data-msdispose="${x.id}" style="color:#c0392b; border-color:#c0392b; padding:1px 8px;">확정 폐기</button>` : "" });
  });
  items.filter(x => x.soon).forEach(x => events.push({ date: isoPlus(x.exp, -(d.soon_days || 7)) || x.exp, type: "임박", material_id: x.id, name: x.name, unit: x.unit, kind: x.kind,
    content: `유통기한 ${esc(x.exp)} (D-${x.soon.days}) · 현재고 ${NF(x.onhand)}${x.unit || ""}`, color: "#B45309", act: "" }));
  lowEvents.forEach(x => { const q = Math.ceil((x.shortage || 0) * 100) / 100; events.push({ date: x.date, type: "부족", material_id: x.material_id, name: x.name, unit: x.unit, kind: x.kind, qty: q,
    content: `${NF(x.shortage)}${x.unit || ""} 부족 (그날 재고 ${NF(x.onhand)}${x.unit || ""} / 안전 ${NF(x.safety)}${x.unit || ""})`, color: "#B45309",
    act: canStock ? `<button class="btn ghost sm" data-msorder="${x.material_id}" data-q="${q}" data-nm="${esc(x.name || "")}" data-un="${esc(x.unit || "")}" style="padding:1px 8px;">발주</button>` : "" }); });
  let evs = events;
  if (MATSTAT.filter === "expired") evs = events.filter(e => e.type === "만료");
  else if (MATSTAT.filter === "soon") evs = events.filter(e => e.type === "임박");
  else if (MATSTAT.filter === "low") evs = events.filter(e => e.type === "부족");
  if (q) evs = evs.filter(e => (e.name || "").toLowerCase().includes(q));
  evs.sort((a, b) => (a.date < b.date ? 1 : (a.date > b.date ? -1 : 0)));   // 최신 발생일 위로
  const stChip = t => t === "만료" ? '<span class="chip" style="background:#fdecea; color:#c0392b; font-size:10px;">만료</span>'
    : '<span class="chip" style="background:#fdf0e2; color:#B45309; font-size:10px;">' + t + '</span>';
  $("msHead").innerHTML = ["발생일", "자재명", "구분", "상태", "내용", "처리"].map((h, i) =>
    `<th style="padding:6px 8px; border-bottom:2px solid var(--line); text-align:${i === 1 || i === 4 ? "left" : "center"}; font-size:12px; color:var(--muted);">${h}</th>`).join("");
  $("msBody").innerHTML = evs.length ? evs.map(e => `<tr style="border-bottom:1px solid var(--line-soft);">
    <td style="padding:6px 8px; text-align:center; font-weight:700;">${esc(e.date || "—")}</td>
    <td style="padding:6px 8px;"><button class="uselink" data-mshist="${e.material_id}" style="font-weight:600; text-align:left;">${esc(e.name)}</button></td>
    <td style="padding:6px 8px; text-align:center;"><span class="chip cat" style="font-size:10.5px;">${kindTxt(e.kind)}</span></td>
    <td style="padding:6px 8px; text-align:center;">${stChip(e.type)}</td>
    <td style="padding:6px 8px; text-align:left; font-size:11.5px; color:${e.color};">${e.content}</td>
    <td style="padding:6px 8px; text-align:center; white-space:nowrap;">${e.type === "부족" ? selChk(e.material_id, e.name, e.unit, e.qty) : ""}${e.act || '<span class="auto">—</span>'}</td></tr>`).join("")
    : `<tr><td colspan="6" class="auto" style="padding:16px; text-align:center;">해당 이벤트가 없습니다</td></tr>`;
}
/* 사용 처리 — 생산과 무관한 자재(A4·세제 등)를 다 썼을 때. 오늘 날짜 실사(현재고 = 지금 − 쓴 양)로 기록 → 쓴 양은 사용량으로 집계 */
let UD = null;
function openUseDone(mid) {
  if (MATSTAT.date && MATSTAT.date !== todayISO()) return toast("사용 처리는 오늘 기준 화면에서만 할 수 있습니다 — 날짜를 오늘로 바꿔 주세요");
  const it = (MATSTAT.data.items || []).find(x => x.id === mid); if (!it) return;
  UD = it;
  $("udName").textContent = `${it.name} · 현재고 ${NF(it.onhand)}${it.unit || ""}`;
  $("udUnit").textContent = it.unit || "";
  $("udQty").value = it.onhand;
  udLeft();
  $("useDoneOverlay").classList.add("on");
  setTimeout(() => { $("udQty").focus(); $("udQty").select(); }, 50);
}
function udLeft() {
  const q = Number($("udQty").value) || 0, left = Math.round((UD.onhand - q) * 1000) / 1000;
  $("udLeft").innerHTML = left < 0 ? `<span style="color:var(--crit)">현재고보다 많이 쓸 수 없습니다</span>`
    : `처리 후 남는 수량 <b>${NF(left)}${esc(UD.unit || "")}</b>${left === 0 ? " — 다 씀" : ""}`;
}
$("udQty").addEventListener("input", udLeft);
$("udAll").onclick = () => { $("udQty").value = UD.onhand; udLeft(); };
$("udOk").onclick = async () => {
  const q = Number($("udQty").value) || 0;
  if (!(q > 0)) return toast("쓴 수량을 입력해주세요");
  if (q > UD.onhand + 1e-9) return toast("현재고보다 많이 쓸 수 없습니다");
  const left = Math.round((UD.onhand - q) * 1000) / 1000;
  try {
    await api(`/api/masters/${UD.kind}/${UD.id}`, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stock_set: left, stock_date: todayISO() }) });
  } catch (e) { return; }
  $("useDoneOverlay").classList.remove("on");
  toast(`${UD.name} ${NF(q)}${UD.unit || ""} 사용 처리 — 남은 수량 ${NF(left)}${UD.unit || ""}`);
  loadMatStatus();
};
function msDispose(mid) {
  const it = (MATSTAT.data.items || []).find(x => x.id === mid);
  if (!it || !(it.expired > 0)) return;
  const exps = (it.exp_batches || []).map(b => b.exp).filter(Boolean).sort();
  openDisposeModal({ mid, name: it.name, unit: it.unit || "", expired: it.expired,
    expiry: exps[0] || "", onReload: () => loadMatStatus() });
}
// 원재료·부재료 폐기 — 만료분이 있으면 만료 폐기 창, 없으면 일반 폐기(파손·변질 등, 기본값 = 현재고 전체 · 수량 수정 가능)
function msDrop(mid) {
  const it = (MATSTAT.data.items || []).find(x => x.id === mid); if (!it) return;
  if (it.expired > 0) return msDispose(mid);
  openDisposeModal({ mid, name: it.name, unit: it.unit || "", expired: it.onhand, expiry: "", generic: true,
    onReload: () => loadMatStatus() });
}
function msOrderItems(list) {
  const items = list.filter(x => x.low && !x.ordered).map(x => ({ material_id: x.id, name: x.name, unit: x.unit, qty: Math.ceil((x.shortage || 0) * 100) / 100 }));
  if (!items.length) return toast("발주할 부족 자재가 없습니다");
  poBulkFromItems(items);
}
// 현재 화면에 보이는 모든 부족 행을 한 번에 선택 (검색·필터가 걸려 있으면 그 결과 안에서만)
function msSelectAllVisible() {
  const cbs = document.querySelectorAll("#msBody [data-mssel]");
  if (!cbs.length) { toast("선택할 부족 자재가 없습니다"); return; }
  cbs.forEach(cb => { const mid = +cb.dataset.mssel;
    MATSTAT.sel.set(mid, { material_id: mid, name: cb.dataset.nm || "", unit: cb.dataset.un || "", qty: Number(cb.dataset.q) || 0 }); });
  renderMatStatus();
}
// 체크로 고른 자재만 일괄 발주 (거래처별로 묶어 발주서 초안 생성). 부족 행에서 담은 그대로(수량 포함) 사용.
function msOrderSelected() {
  const items = Array.from(MATSTAT.sel.values()).filter(x => x.qty > 0);
  if (!items.length) return toast("선택한 자재가 없습니다");
  poBulkFromItems(items);
}
$("msReload").onclick = () => loadMatStatus();
$("msDate").addEventListener("change", () => {
  const v = $("msDate").value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v !== MATSTAT.date) { MATSTAT.date = v; loadMatStatus(); }
});
$("msSearch").addEventListener("input", () => { MATSTAT.q = $("msSearch").value.trim(); renderMatStatus(); });
$("msSummary").addEventListener("click", e => { const b = e.target.closest("[data-msfilter]"); if (b) { MATSTAT.filter = b.dataset.msfilter; if (MATSTAT.filter === "stock") MATSTAT.kind = "all"; renderMatStatus(); } });
$("msFilters").addEventListener("click", e => {
  const k = e.target.closest("[data-mskind]");
  if (k) { MATSTAT.filter = "stock"; MATSTAT.kind = k.dataset.mskind; renderMatStatus(); return; }
  const b = e.target.closest("[data-msfilter]");
  if (b) { MATSTAT.filter = b.dataset.msfilter; renderMatStatus(); return; }
  if (e.target.closest("#msBulkOrder")) { msOrderItems(MATSTAT.data.items || []); return; }
  if (e.target.closest("#msSelAll")) { msSelectAllVisible(); return; }
  if (e.target.closest("#msSelOrder")) { msOrderSelected(); return; }
  if (e.target.closest("#msSelClear")) { MATSTAT.sel.clear(); renderMatStatus(); return; }
});
// 일괄 발주 선택 체크박스 — 자재별로 토글(수량은 그 행 값 저장), 화면 갱신해 같은 자재의 다른 행도 함께 반영
$("msBody").addEventListener("change", e => {
  const cb = e.target.closest("[data-mssel]"); if (!cb) return;
  const mid = +cb.dataset.mssel;
  if (cb.checked) MATSTAT.sel.set(mid, { material_id: mid, name: cb.dataset.nm || "", unit: cb.dataset.un || "", qty: Number(cb.dataset.q) || 0 });
  else MATSTAT.sel.delete(mid);
  renderMatStatus();
});
$("msBody").addEventListener("click", async e => {
  if (e.target.closest("[data-mssel]")) return;   // 체크박스 클릭은 change 핸들러가 처리
  const dz = e.target.closest("[data-msdispose]"); if (dz) { msDispose(+dz.dataset.msdispose); return; }
  const us = e.target.closest("[data-msuse]"); if (us) { openUseDone(+us.dataset.msuse); return; }
  const dr = e.target.closest("[data-msdrop]"); if (dr) { msDrop(+dr.dataset.msdrop); return; }
  const od = e.target.closest("[data-msorder]"); if (od) {
    const q = Number(od.dataset.q) || 0;
    if (q > 0) poBulkFromItems([{ material_id: +od.dataset.msorder, name: od.dataset.nm || "", unit: od.dataset.un || "", qty: q }]);
    else { const it = (MATSTAT.data.items || []).find(x => x.id === +od.dataset.msorder); if (it) msOrderItems([it]); }
    return;
  }
  const un = e.target.closest("[data-mdundo]");
  if (un) {
    const x = (MATSTAT.data.disposals || []).find(v => v.id === +un.dataset.mdundo);
    if (!confirm(`${x ? x.name + " " : ""}폐기(${x ? x.date : ""})를 취소할까요?\n재고가 복구되고, 이 유통기한은 다시 자동 폐기되지 않습니다.`)) return;
    try {
      await api("/api/matdisposal/" + un.dataset.mdundo, { method: "DELETE" });
      toast("폐기가 취소되었습니다 — 재고 복구");
      loadMatStatus();
    } catch (e) { /* api 토스트 */ }
    return;
  }
  const h = e.target.closest("[data-mshist]"); if (h) openMatHistory(+h.dataset.mshist);
});
function staffRate(r) {   // 가동률 = 실가동 ÷ 목표가동(그날 입력, 없으면 라인 정상가동시간)
  const line = M.line.find(l => l.id === r.line_id);
  const std = Number(r.target_hours) > 0 ? Number(r.target_hours) : (line ? line.std_hours : 0);
  return std > 0 && r.work_hours ? PCT(r.work_hours, std) : "—";
}
// 새 인원의 기본 출근·퇴근 — 08:00 ~ 19:00 (휴게 60분 → 10h). '전체 시간' 툴바의 마지막 값이 있으면 그걸 기본으로.
const STAFF_DEF_START = "08:00", STAFF_DEF_END = "19:00";
function _staffDefTimes() {
  let d = null; try { d = JSON.parse(localStorage.getItem("staffBulkTime") || "null"); } catch (e) { d = null; }
  const t = { start: (d && d.start) || STAFF_DEF_START, end: (d && d.end) || STAFF_DEF_END, brk: (d && d.brk != null && d.brk !== "") ? String(d.brk) : "60" };
  const hh = memberHours(t); if (hh != null) t.h = hh;
  return t;
}
// 출근·퇴근(HH:MM) + 휴게(분) → 근무시간. 시각이 불완전하면 null(→ 수동 h 사용).
function hhmmToMin(t) {
  if (!t || t.indexOf(":") < 0) return null;
  const [h, m] = t.split(":"); const v = parseInt(h, 10) * 60 + parseInt(m, 10);
  return isNaN(v) ? null : v;
}
function memberHours(m) {
  const s = hhmmToMin(m.start), e0 = hhmmToMin(m.end);
  if (s == null || e0 == null) return null;
  let e = e0; if (e < s) e += 1440;   // 자정 넘긴 근무
  return Math.max(0, Math.round((e - s - (Number(m.brk) || 0)) / 60 * 100) / 100);
}
function memberHLabel(m) {
  const ch = memberHours(m);
  if (ch != null) return "= " + ch + "h";
  return (m.h !== "" && m.h != null) ? "= " + m.h + "h" : "= —";
}
// 출퇴근 시각 드롭다운 [시 ▼]:[분 ▼] — prefix: ms/me(정직원 출·퇴근), as/ae(용역 출·퇴근)
// 시 00~23 (24시간제 — 오전/오후 없이 명확), 분 00~50 10분 단위 (기존 저장값이 다른 분이면 그 값도 옵션에 포함)
function timeDD(prefix, key, val) {
  const [hh = "", mm = ""] = (val || "").split(":");
  let h = `<option value="">--</option>`;
  for (let i = 0; i < 24; i++) {
    const v = String(i).padStart(2, "0");
    h += `<option value="${v}" ${v === hh ? "selected" : ""}>${v}</option>`;
  }
  const mins = ["00", "10", "20", "30", "40", "50"];
  if (mm && !mins.includes(mm)) { mins.push(mm); mins.sort(); }
  const m = `<option value="">--</option>` +
    mins.map(v => `<option value="${v}" ${v === mm ? "selected" : ""}>${v}</option>`).join("");
  return `<select class="mini-sel tsel" data-${prefix}h="${key}" title="${prefix[1] === "s" ? "출근" : "퇴근"} 시">${h}</select><span class="auto" style="font-size:10px">:</span><select class="mini-sel tsel" data-${prefix}m="${key}" title="${prefix[1] === "s" ? "출근" : "퇴근"} 분">${m}</select>`;
}
/* ── 용역 시급 규칙 (기준정보 › 용역 시급) — 서버 agency_calc와 같은 산식 ──
   업체·성별로 기본 시급을 자동으로 넣고, 기준 시간(기본 8h) 초과분은 배율(×1.5) 또는 지정 금액으로 노무비 계산 */
let AGW = null;
async function loadAgencyRules() { try { const r = await api("/api/agencywage"); AGW = (r && r.rules) ? r.rules : null; } catch (e) { AGW = null; } }
const AGW_DEF = { w_f: "", w_m: "", ot_hours: 8, ot_mode: "rate", ot_rate: 1.5, ot_f: "", ot_m: "" };
const _agwN = (v, d) => { if (v === "" || v == null) return d == null ? 0 : d; const n = Number(String(v).replace(/,/g, "")); return isFinite(n) ? n : (d == null ? 0 : d); };
function agwRuleFor(pid) {
  const r = Object.assign({}, AGW_DEF); if (!AGW) return r;
  const put = o => { if (o) Object.keys(o).forEach(k => { if (o[k] !== "" && o[k] != null) r[k] = o[k]; }); };
  put(AGW.default); if (pid) put((AGW.partners || {})[String(pid)]);
  return r;
}
function agwDefaultWage(rule, g) { return _agwN(g === "남" ? rule.w_m : (g === "여" ? rule.w_f : "")); }
function agwCalc(h, w, g, rule) {
  const oth = _agwN(rule.ot_hours, 8) || 8; h = _agwN(h); w = _agwN(w);
  const base = Math.min(h, oth), ot = Math.max(0, h - oth), rate = _agwN(rule.ot_rate, 1.5) || 1.5;
  let otw;
  if (rule.ot_mode === "amount") { otw = _agwN(g === "남" ? rule.ot_m : rule.ot_f); if (otw <= 0) otw = w * rate; }
  else otw = w * rate;
  return { cost: Math.round(base * w + ot * otw), ot: Math.round(ot * 100) / 100, otw, base: Math.round(base * 100) / 100 };
}
function agwCostLabel(a) {
  if (!canM("wage")) return "";
  const ch = memberHours(a); const hh = ch != null ? ch : _agwN(a.h);
  if (!(hh > 0) || !(_agwN(a.w) > 0)) return "";
  const c = agwCalc(hh, a.w, a.g, agwRuleFor(a.pid));
  return (c.ot > 0 ? `연장 ${c.ot}h×${NF(Math.round(c.otw))} · ` : "") + `노무비 ${NF(c.cost)}원`;
}
function _agwRefresh(tr, ai, a) { const el = tr && tr.querySelector(`[data-acost="${ai}"]`); if (el) el.textContent = agwCostLabel(a); }
// 성별·업체가 정해지면 기준정보 기본 시급을 자동으로 넣는다 (직접 입력한 시급은 유지)
function _agwAutoWage(tr, ai, a) {
  const d = agwDefaultWage(agwRuleFor(a.pid), a.g);
  if (d > 0 && (!_agwN(a.w) || a.wAuto)) { a.w = String(d); a.wAuto = true; const inp = tr && tr.querySelector(`[data-aw="${ai}"]`); if (inp) inp.value = a.w; }
}
// 그 날짜에 재직 중인 직원인가 — 퇴사일이 있으면 그 날까지는 목록에 나오고 다음날부터 빠진다. 퇴사일 없이 상태만 '퇴사'면 항상 제외.
function _staffActiveOn(s, date) {
  const ld = (s.leave_date || "").trim();
  if (ld) return !date || date <= ld;
  return s.status !== "퇴사";
}
/* ── 오늘 수정된 스케줄 표시 — 사이드바 배지 + 스케줄 상단 칩 (1분마다·저장 후 갱신) ── */
let SCHED_TODAY = { ship: [], prod: [] };
async function loadSchedToday() {
  try { const r = await api("/api/schedule/today"); SCHED_TODAY = { ship: r.ship || [], prod: r.prod || [] }; } catch (e) { return; }
  const fmt = list => list.map(x => `${_schedMD(x.week_start)}주 · ${esc(x.updated_by || "—")} ${String(x.updated_at || "").slice(11, 16)}`).join("\n");
  [["navShipMod", SCHED_TODAY.ship, "출고"], ["navProdMod", SCHED_TODAY.prod, "생산"]].forEach(([id, list, nm]) => {
    const el = $(id); if (!el) return;
    el.style.display = list.length ? "" : "none";
    el.textContent = String(list.length);   // 숫자만(파란 배지) — 메뉴 이름이 줄바꿈되지 않게; 자세한 내용은 툴팁
    el.title = list.length ? `오늘 ${nm} 스케줄 수정됨\n` + fmt(list) : "";
  });
  _schedTodayChip();
}
function _schedTodayChip() {
  const el = $("schedTodayMod"); if (!el || typeof SCHED === "undefined") return;
  const list = (SCHED.kind === "prod" ? SCHED_TODAY.prod : SCHED_TODAY.ship) || [];
  if (!list.length) { el.style.display = "none"; return; }
  const cur = list.find(x => x.week_start === SCHED.week), other = list.filter(x => x.week_start !== SCHED.week);
  const parts = [];
  if (cur) parts.push(`이 주 ${esc(cur.updated_by || "—")} ${String(cur.updated_at || "").slice(11, 16)}`);
  if (other.length) parts.push(other.map(x => `${_schedMD(x.week_start)}주 ${esc(x.updated_by || "—")} ${String(x.updated_at || "").slice(11, 16)}`).join(", "));
  el.style.display = ""; el.innerHTML = "🕒 오늘 수정됨 · " + parts.join(" · ");
}
setInterval(loadSchedToday, 60000);
function renderStaff() {
  const admin = canM("wage");   // 시급 입력칸 노출 여부
  // 시급이 비어 있는 용역(예전에 저장된 행·규칙 저장 전 추가한 행)은 그릴 때 기준정보 기본 시급으로 채운다 — 저장 전에도 시급·노무비가 바로 보이게
  if (admin && AGW) (E.staff || []).forEach(r => (r.agency || []).forEach(a => { if (!_agwN(a.w)) _agwAutoWage(null, 0, a); }));
  // 정직원(용역 아님)은 어느 라인이든 한 번 배정되면 다른 라인 '＋ 인원 추가' 목록에서 제외 (용역은 예외 — 여러 라인 가능)
  const _staffKind = {}; (M.staff || []).forEach(s => { _staffKind[s.id] = s.kind; });
  const _assignedFix = new Set();
  (E.staff || []).forEach(r => (r.members || []).forEach(m => { if (_staffKind[m.id] !== "용역") _assignedFix.add(m.id); }));
  // 업무 이름 자동완성 = 기본 + 이미 쓴 업무
  if ($("staffRoleDl")) $("staffRoleDl").innerHTML = staffRoleNames().map(x => `<option value="${esc(x)}">`).join("");
  $("eStaff").innerHTML = E.staff.map((r, i) => {
    const line = M.line.find(l => l.id === r.line_id);
    const rate = staffRate(r);
    const ids = (r.members || []).map(m => m.id);
    // 정직원 칩 — 이름 + 출근·퇴근 드롭다운·휴게 → 근무시간 자동 계산
    const chips = (r.members || []).map(m => {
      const st = M.staff.find(s => s.id === m.id);
      return st ? `<span class="member-chip memtime">${esc(st.name)}
        ${timeDD("ms", m.id, m.start)}
        <span class="auto" style="font-size:10px;">~</span>
        ${timeDD("me", m.id, m.end)}
        <span class="auto" style="font-size:10px;">휴게</span><input class="mini-input num" data-mb="${m.id}" value="${m.brk ?? ""}" placeholder="60" title="휴게(분)"
          style="width:34px; padding:1px 3px; font-size:11px;"><span class="auto" style="font-size:10px;">분</span>
        <b data-mhlbl="${m.id}" title="근무시간 = 퇴근 − 출근 − 휴게">${memberHLabel(m)}</b>
        <button data-rm="${m.id}">✕</button></span>` : "";
    }).join("");
    // 용역 칩 — 업체·성별 + 각자 투입시간 + 개인별 시급 묶음 (시급은 admin만)
    const agencyPartners = M.partner.filter(p => p.status !== "중지" && pHasType(p, "용역업체"));
    const agChips = (r.agency || []).map((a, ai) => `<span class="member-chip agstack" style="background:var(--bg); color:var(--muted)">
        <span style="white-space:nowrap">
          <select class="mini-sel" data-apt="${ai}" title="용역 업체 (거래처에 '용역업체' 유형으로 등록)" style="max-width:88px; font-size:10.5px; padding:1px 2px;">
            <option value="">업체—</option>
            ${agencyPartners.map(p => `<option value="${p.id}" ${p.id === a.pid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
          <select class="mini-sel" data-agd="${ai}" title="성별" style="max-width:46px; font-size:10.5px; padding:1px 2px;">
            <option value="">—</option>
            <option value="남" ${a.g === "남" ? "selected" : ""}>남</option>
            <option value="여" ${a.g === "여" ? "selected" : ""}>여</option>
          </select>
          <button data-arm="${ai}">✕</button></span>
        <span style="white-space:nowrap">
          ${timeDD("as", ai, a.start)}
          <span class="auto" style="font-size:10px;">~</span>
          ${timeDD("ae", ai, a.end)}
          <span class="auto" style="font-size:10px;">휴게</span><input class="mini-input num" data-abk="${ai}" value="${a.brk ?? ""}" placeholder="60" title="휴게(분)"
            style="width:34px; padding:1px 3px; font-size:11px;"><span class="auto" style="font-size:10px;">분</span>
          <b data-ahlbl="${ai}" title="근무시간 = 퇴근 − 출근 − 휴게">${memberHLabel(a)}</b>
          ${admin ? `<span style="font-size:10.5px;">시급
          <input class="mini-input num" data-aw="${ai}" value="${a.w ?? ""}" placeholder="자동"
            title="이 용역 인원의 기본 시급 — 업체·성별을 고르면 기준정보의 기본 시급이 자동으로 들어옵니다. 기준 시간 초과분은 연장 규칙으로 계산" style="width:58px; padding:1px 3px; font-size:11px;"></span>` : ""}</span>
        ${admin ? `<span class="auto" data-acost="${ai}" style="display:block; font-size:10px; line-height:1.3; padding:1px 2px 0;">${agwCostLabel(a)}</span>` : ""}
      </span>`).join("");
    // ＋ 인원 추가: 맨 위에 '＋ 용역(이름없음)', 그 아래 등록된 직원
    const addSel = `<select class="mini-sel" data-addmember style="max-width:140px"><option value="">＋ 인원 추가</option>` +
      `<option value="__agency__">＋ 용역 (이름 없음)</option>` +
      `<optgroup label="정직원 · 등록 직원">` +
      M.staff.filter(s => _staffActiveOn(s, E.date) && !ids.includes(s.id) && !(s.kind !== "용역" && _assignedFix.has(s.id)))
        .map(s => `<option value="${s.id}">${esc(s.name)}${s.kind === "용역" ? " (용역)" : ""}</option>`).join("") + "</optgroup></select>";
    const named = (r.members || []).length, agency = (r.agency || []).length;
    const total = staffTotal(r);
    // 투입 인원 = 업무별 인원수 (이름·시간 없이). 예전에 이름·시간으로 입력한 기록은 아래 회색 줄로만 보여 주고 그대로 보존(노무비 계산용).
    const roleChips = (r.roles || []).map((x, k) => `<span class="member-chip" style="gap:4px;">
        <input class="mini-input" data-rrole="${k}" list="staffRoleDl" value="${esc(x.role || "")}" placeholder="업무" style="width:92px; text-align:left;">
        <input class="mini-input num" data-rn="${k}" value="${x.n ?? ""}" placeholder="0" style="width:40px;" inputmode="decimal"><span class="auto" style="font-size:11px;">명</span>
        <button data-rrm="${k}" title="이 업무 삭제">✕</button></span>`).join("");
    const oldNames = (r.members || []).map(m => (M.staff.find(s => s.id === m.id) || {}).name).filter(Boolean);
    const oldTxt = (named || agency) ? `<div class="auto" style="font-size:11px; line-height:1.5;" title="예전 방식(이름·시간)으로 입력된 기록 — 노무비 계산에 쓰이므로 그대로 보존됩니다">예전 입력: ${esc(oldNames.join(", "))}${named && agency ? " · " : ""}${agency ? `용역 ${agency}명` : ""}
        <button class="btn ghost sm" data-oldclr="1" style="padding:0 6px; font-size:10.5px;" title="예전 이름·시간 기록을 지웁니다 (저장하면 반영 — 그날 노무비도 0이 됩니다)">지우기</button></div>` : "";
    return `<tr data-i="${i}">
      <td>${selHtml(M.line, r.line_id, "line_id", "disp")}</td>
      <td style="white-space:normal; min-width:300px; max-width:560px; width:460px; line-height:2;">${roleChips}<button class="btn ghost sm" data-radd="1">＋ 업무 추가</button>${oldTxt}</td>
      <td class="r auto" title="업무별 인원 합${named || agency ? ` + 예전 입력 ${named + agency}명` : ""}">${NF(total)}</td>
      <td class="r"><input class="mini-input num" data-f="target_hours" value="${r.target_hours || ""}" style="width:56px"
        placeholder="${line && line.std_hours ? line.std_hours : ""}" title="그날의 목표가동 시간 — 비우면 라인 정상가동시간(${line && line.std_hours ? line.std_hours + "h" : "미설정"}) 사용"></td>
      <td class="r"><input class="mini-input num" data-f="work_hours" value="${r.work_hours || ""}" style="width:56px"></td>
      <td class="r auto">${rate}</td>
      <td><button class="stopbtn ${r.stop_reason ? "hastext" : ""}" data-stop>${r.stop_reason ? esc(r.stop_reason.slice(0, 14)) + (r.stop_reason.length > 14 ? "…" : "") : "＋ 정지사유"}</button></td>
      <td><button class="btn ghost sm" data-del>삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="8" class="auto">+ 라인 행 추가를 누르세요</td></tr>`;
}

// addProd/addShip/addMat/addMatIn 버튼은 아래 wireQuickAdd가 연결 (검색어 있으면 그 항목으로, 없으면 빈 행)
$("addStaff").onclick = () => { mustDate() && (E.staff.push({ line_id: null, headcount: "", roles: [{ role: "", n: "" }], agency: [], agency_wage: "", target_hours: "", work_hours: "", stop_reason: "", members: [] }), renderStaff()); };
// 인원수 = 업무별 인원 합 + (예전 방식) 이름 입력 인원 + 용역
function staffRoleSum(r) { return (r.roles || []).reduce((a, x) => a + (Number(String(x.n ?? "").replace(/,/g, "")) || 0), 0); }
function staffTotal(r) {
  const old = (r.members || []).length + (r.agency || []).length, rs = staffRoleSum(r);
  return rs + old || ((r.roles || []).length ? 0 : (Number(r.headcount) || 0));
}
const STAFF_ROLE_DEF = ["배합사", "OP", "성형", "포장", "검수", "세척"];
let _staffRoleSeen = [];
function staffRoleNames() {
  try { _staffRoleSeen = JSON.parse(localStorage.getItem("staffRoleSeen") || "[]"); } catch (e) { }
  const cur = (E.staff || []).flatMap(r => (r.roles || []).map(x => (x.role || "").trim())).filter(Boolean);
  return [...new Set(STAFF_ROLE_DEF.concat(_staffRoleSeen, cur))];
}
function staffRoleRemember() {
  const cur = (E.staff || []).flatMap(r => (r.roles || []).map(x => (x.role || "").trim())).filter(Boolean);
  try { localStorage.setItem("staffRoleSeen", JSON.stringify([...new Set(_staffRoleSeen.concat(cur))].slice(-40))); } catch (e) { }
}
// 업무·인원수 입력 (재렌더 없이 값만 — 포커스 유지) / ＋ 업무 추가 / ✕ / 예전 기록 지우기
$("eStaff").addEventListener("input", e => {
  const ds = e.target.dataset; if (ds.rrole == null && ds.rn == null) return;
  const tr = e.target.closest("tr[data-i]"); if (!tr) return;
  const row = E.staff[+tr.dataset.i], x = (row.roles || [])[+(ds.rrole ?? ds.rn)]; if (!x) return;
  if (ds.rrole != null) x.role = e.target.value; else x.n = e.target.value;
  tr.cells[2].textContent = NF(staffTotal(row));
});
$("eStaff").addEventListener("click", e => {
  const tr = e.target.closest("tr[data-i]"); if (!tr) return;
  const row = E.staff[+tr.dataset.i];
  if (e.target.closest("[data-radd]")) { row.roles = (row.roles || []).concat({ role: "", n: "" }); renderStaff();
    const ins = $("eStaff").querySelectorAll(`tr[data-i="${tr.dataset.i}"] [data-rrole]`); if (ins.length) ins[ins.length - 1].focus(); return; }
  const rm = e.target.closest("[data-rrm]");
  if (rm) { row.roles = (row.roles || []).filter((_, k) => k !== +rm.dataset.rrm); renderStaff(); return; }
  if (e.target.closest("[data-oldclr]")) {
    if (!confirm("이 라인의 예전 이름·시간 기록을 지울까요?\n저장하면 반영되고, 그날 이 라인의 노무비는 0이 됩니다.")) return;
    row.members = []; row.agency = []; renderStaff(); return;
  }
});
// 칩의 개인별 투입 시간 입력 (data-mh=정직원 / data-ah=용역 — 재렌더 없이 값만 갱신해 포커스 유지)
// ── 전체 시간 툴바: 출근·퇴근·휴게를 모든 인원(또는 시간 없는 인원)에 한 번에 적용 ──
(function _staffBulkInit() {
  const sh = $("bulkSh"), sm = $("bulkSm"), eh = $("bulkEh"), em = $("bulkEm"), bk = $("bulkBrk"); if (!sh) return;
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")), mins = ["00", "10", "20", "30", "40", "50"];
  const fill = (sel, arr) => { sel.innerHTML = arr.map(v => `<option value="${v}">${v}</option>`).join(""); };
  fill(sh, hours); fill(eh, hours); fill(sm, mins); fill(em, mins);
  const d = _staffDefTimes();
  [sh.value, sm.value] = d.start.split(":"); [eh.value, em.value] = d.end.split(":"); bk.value = d.brk;
  const cur = () => ({ start: sh.value + ":" + sm.value, end: eh.value + ":" + em.value, brk: String(bk.value || "").trim() === "" ? "60" : String(bk.value).trim() });
  const hint = () => { const t = cur(); const hh = memberHours(t); $("bulkHint").textContent = hh != null ? `= ${hh}h · 새로 추가하는 인원도 이 시간으로 시작` : ""; };
  [sh, sm, eh, em, bk].forEach(el => el.addEventListener("input", hint)); hint();
  const apply = onlyEmpty => {
    const t = cur(); let n = 0;
    (E.staff || []).forEach(r => {
      const each = m => { if (onlyEmpty && m.start && m.end) return; m.start = t.start; m.end = t.end; m.brk = t.brk; const hh = memberHours(m); if (hh != null) m.h = hh; n++; };
      (r.members || []).forEach(each); (r.agency || []).forEach(each);
    });
    try { localStorage.setItem("staffBulkTime", JSON.stringify(t)); } catch (e) {}
    renderStaff();
    toast(n ? `${n}명에게 ${t.start}~${t.end} (휴게 ${t.brk}분) 적용했습니다` : (onlyEmpty ? "시간이 비어 있는 인원이 없습니다" : "적용할 인원이 없습니다"));
  };
  $("bulkApplyAll").onclick = () => apply(false);
  $("bulkApplyEmpty").onclick = () => apply(true);
})();
$("eStaff").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-i]"); if (!tr) return;
  const row = E.staff[+tr.dataset.i];
  const ds = e.target.dataset;
  // 시각 드롭다운 값 반영 → 근무시간 자동 계산 (재렌더 없이 라벨만 갱신해 포커스 유지)
  // p: "ms"/"me"(정직원 출·퇴근) 또는 "as"/"ae"(용역 출·퇴근), key: 직원 id 또는 용역 index
  const applyTime = (obj, p, key) => {
    const hSel = tr.querySelector(`[data-${p}h="${key}"]`), mSel = tr.querySelector(`[data-${p}m="${key}"]`);
    const hh = hSel.value, mm = mSel.value;
    if (hh && !mm) mSel.value = "00";   // 시만 고르면 분은 00으로
    obj[p[1] === "s" ? "start" : "end"] = hh ? hh + ":" + (mm || "00") : "";
  };
  const recalc = (obj, lblSel) => {
    const ch = memberHours(obj);
    if (ch != null) obj.h = ch;   // 출·퇴근이 완전하면 근무시간 확정
    const lbl = tr.querySelector(lblSel);
    if (lbl) lbl.textContent = memberHLabel(obj);
  };
  // 정직원: 출퇴근 드롭다운(msh/msm/meh/mem) + 휴게(mb)
  const mKey = ["msh", "msm", "meh", "mem"].find(k => ds[k] !== undefined);
  if (mKey || ds.mb !== undefined) {
    const id = +(mKey ? ds[mKey] : ds.mb);
    const m = (row.members || []).find(x => x.id === id);
    if (m) {
      if (mKey) applyTime(m, mKey.slice(0, 2), id);
      else m.brk = e.target.value;
      recalc(m, `[data-mhlbl="${id}"]`);
    }
    return;
  }
  // 용역: 출퇴근 드롭다운(ash/asm/aeh/aem) + 휴게(abk)
  const aKey = ["ash", "asm", "aeh", "aem"].find(k => ds[k] !== undefined);
  if (aKey || ds.abk !== undefined) {
    const ai = +(aKey ? ds[aKey] : ds.abk);
    const a = row.agency && row.agency[ai];
    if (a) {
      if (aKey) applyTime(a, aKey.slice(0, 2), ai);
      else a.brk = e.target.value;
      recalc(a, `[data-ahlbl="${ai}"]`);
      _agwRefresh(tr, ai, a);   // 시간이 바뀌면 연장·노무비도
    }
    return;
  }
  if (ds.aw != null) { const a = row.agency && row.agency[+ds.aw]; if (a) { a.w = e.target.value; a.wAuto = false; _agwRefresh(tr, +ds.aw, a); } }
  else if (ds.agd != null) { const a = row.agency && row.agency[+ds.agd]; if (a) { a.g = e.target.value; _agwAutoWage(tr, +ds.agd, a); _agwRefresh(tr, +ds.agd, a); } }
  else if (ds.apt != null) { const a = row.agency && row.agency[+ds.apt]; if (a) { a.pid = e.target.value ? +e.target.value : null; _agwAutoWage(tr, +ds.apt, a); _agwRefresh(tr, +ds.apt, a); } }
});
function mustDate() { if (!E.date) { toast("달력에서 날짜를 먼저 선택하세요"); return false; } return true; }

/* 🔍 검색해서 행 추가 — 데이터 많은 카드 공통.
   이름 입력 후 Enter 또는 [+ 행 추가] 클릭 = 그 항목으로 행 추가. 검색칸이 비어 있으면 [+ 행 추가]는 빈 행. */
function wireQuickAdd(inputId, listId, getItems, onPick, addBtnId, addBlank) {
  const inp = $(inputId);
  const refresh = () => { $(listId).innerHTML = getItems().map(o => `<option value="${esc(o.name)}">`).join(""); };
  inp.addEventListener("focus", refresh);
  function pick() {
    const t = inp.value.trim();
    if (!t || !mustDate()) return;
    const items = getItems();
    let hit = items.find(o => o.name === t);
    if (!hit) {
      const cands = items.filter(o => o.name.toLowerCase().includes(t.toLowerCase()));
      if (!cands.length) return toast(`'${t}' 검색 결과 없음`);
      if (cands.length > 1) return toast(`'${t}' 검색 결과 ${cands.length}건 — 목록에서 정확한 이름을 선택하세요`);
      hit = cands[0];
    }
    inp.value = "";
    onPick(hit);
    toast(`'${hit.name}' 행 추가됨`);
  }
  // 타이핑 중 자동 등록 없음 — Enter 또는 [+ 행 추가]로만 확정
  inp.addEventListener("keydown", e => { if (e.key === "Enter") pick(); });
  $(addBtnId).onclick = () => {
    if (!mustDate()) return;
    if (inp.value.trim()) { pick(); return; }   // 검색어가 있으면 그 항목으로 행 추가
    addBlank();
  };
}
wireQuickAdd("qaProd", "qaProducts", () => M.product.filter(p => p.status !== "단종"), hit => {
  if (E.prod.some(r => r.product_id === hit.id)) return toast(`'${hit.name}'은 이미 생산실적에 있습니다`);
  E.prod.push({ product_id: hit.id, line_id: hit.line_id || null, batches: "", plan_qty: "", prod_qty: "", defect_qty: "", lotSplits: [], expiry: "" });
  renderProd(); renderUsage();
  autoFillUsage(hit.id);   // 배합비 원·부재료 자동 채움
}, "addProd", () => { E.prod.push({ product_id: null, line_id: null, batches: "", plan_qty: "", prod_qty: "", defect_qty: "", lotSplits: [], expiry: "" }); renderProd(); });
wireQuickAdd("qaShip", "qaProducts", () => M.product.filter(p => p.status !== "단종"), hit => {
  E.ship.push({ product_id: hit.id, partner_id: null, qty: "", prod_date: "", lotExpiry: "", lotNo: 0 });
  renderShip();
}, "addShip", () => { E.ship.push({ product_id: null, partner_id: null, qty: "", prod_date: "", lotExpiry: "", lotNo: 0 }); renderShip(); });
// 입고·실사 검색 = 원·부재료 + 소모품 (배합비 검색 목록 qaMaterials와 분리 — 그쪽엔 소모품 없음)
wireQuickAdd("qaMat", "qaMatStock", () => M.raw.concat(M.sub, supItems()), hit => {
  if (E.mat.some(r => r.material_id === hit.id)) return toast(`'${hit.name}'은 이미 실사 목록에 있습니다`);
  E.mat.push({ material_id: hit.id, prev_qty: E.prevStock[hit.id] ?? 0, in_qty: "", real_qty: "", order_date: "", order_qty: "" });
  renderMat();
}, "addMat", () => { E.mat.push({ material_id: null, prev_qty: "", in_qty: "", real_qty: "", order_date: "", order_qty: "" }); renderMat(); });
wireQuickAdd("qaMatIn", "qaMatStock", () => M.raw.concat(M.sub), hit => {
  E.matIn.push({ material_id: hit.id, qty: "", made: "", expiry: "", note: "", partner: "", price: "" });
  renderMatIn(); renderMat();
}, "addMatIn", () => { E.matIn.push({ material_id: null, qty: "", made: "", expiry: "", note: "", partner: "", price: "" }); renderMatIn(); });
wireQuickAdd("qaSupIn", "qaSupStock", supItems, hit => {
  E.matIn.push({ material_id: hit.id, qty: "", made: "", expiry: "", note: "", partner: "", price: "", sec: "sup" });
  renderMatIn(); renderMat();
}, "addSupIn", () => { E.matIn.push({ material_id: null, qty: "", made: "", expiry: "", note: "", partner: "", price: "", sec: "sup" }); renderMatIn(); });
// 기록조회·분석의 제품 검색창도 클릭 시 전체 제품 드롭다운 (datalist 공유, 포커스 때 최신화)
["lkSearch", "anaRotFilter"].forEach(id => {
  $(id).addEventListener("focus", () => {
    $("qaProducts").innerHTML = M.product.map(o => `<option value="${esc(o.name)}">`).join("");
  });
});

function wireEntryTable(tbodyId, arr, rerender, liveUpdate) {
  $(tbodyId).addEventListener("input", e => {
    const tr = e.target.closest("tr[data-i]"); if (!tr) return;
    const f = e.target.dataset.f; if (!f) return;
    const row = arr()[+tr.dataset.i];
    // 자재 선택에서 '➕ 새 자재 등록' → 등록 팝업, 저장 시 이 행에 자동 선택
    if (f === "material_id" && String(e.target.value).startsWith("__new_")) {
      pendingNewMat = { list: tbodyId, index: +tr.dataset.i };
      const kind = String(e.target.value).slice(6, -2);   // __new_raw__ / sub / cons / equip
      e.target.value = row.material_id || "";
      openMaster(kind, null);
      return;
    }
    const prodOldPid = (f === "product_id" && tbodyId === "eProd") ? row.product_id : null;
    row[f] = e.target.tagName === "SELECT"
      ? (f === "prod_date" ? e.target.value : (e.target.value ? +e.target.value : null))
      : e.target.value;
    if (f === "material_id" && row.material_id != null) row.prev_qty = E.prevStock[row.material_id] ?? 0;
    if (f === "product_id" && tbodyId === "eProd" && prodOldPid !== row.product_id) {
      // 제품 변경 = 이전 제품의 자재 사용 정리 + 새 제품 배합비 자동 채움
      cleanupUsageFor(prodOldPid);
      autoFillUsage(row.product_id);
    }
    if (f === "product_id" && tbodyId === "eShip") { row.prod_date = ""; row.lotExpiry = ""; row.lotNo = 0; }   // 제품 바뀌면 LOT 초기화
    if (f === "prod_date" && tbodyId === "eShip") {   // 옵션값 "생산일|소비기한|번호" 파싱
      const [made, exp, no] = String(e.target.value).split("|");
      row.prod_date = made || "";
      row.lotExpiry = exp || "";
      row.lotNo = +no || 0;
      // 이 LOT에 지정된 납품처가 있으면 거래처를 자동 선택 (사용자가 이미 고른 거래처는 유지)
      const lot = shipLotOf(row);
      if (lot && lot.partner_id && !row.partner_id) row.partner_id = lot.partner_id;
    }
    // SELECT 변경만 전체 재렌더 — 숫자 타이핑은 계산 셀만 제자리 갱신 (포커스 유지)
    if (e.target.tagName === "SELECT") { rerender(); return; }
    if (liveUpdate) liveUpdate(tr, row);
  });
  $(tbodyId).addEventListener("click", e => {
    const tr = e.target.closest("tr[data-i]"); if (!tr) return;
    const i = +tr.dataset.i;
    if (e.target.closest("[data-del]")) {
      const delRow = arr()[i];
      // 발주서 입고 처리로 들어온 입고 행은 여기서 못 지움 — 발주 현황의 [입고 취소]로 일괄 처리 (재고 원복 포함)
      if (tbodyId === "eMatIn" && delRow && /^발주 #\d+/.test(delRow.note || "")) {
        alert(`이 입고는 발주서 입고 처리로 자동 기록된 것입니다 (${delRow.note.split("·")[0].trim()}).\n\n` +
          "삭제하려면 [발주 현황] 화면에서 해당 발주서를 확인한 뒤 [↩ 입고 취소]를 눌러주세요.\n" +
          "입고 취소하면 이 입고 기록이 삭제되고 재고도 자동으로 되돌아갑니다.");
        return;
      }
      arr().splice(i, 1); rerender();
      // 생산행 삭제 → 그 제품의 자재 사용 기록도 함께 정리 (같은 제품 행이 남아 있으면 유지)
      if (tbodyId === "eProd" && delRow && delRow.product_id) cleanupUsageFor(delRow.product_id);
    }
    if (e.target.closest("[data-use]")) openUse(+e.target.dataset.use, E.date);
    if (e.target.closest("[data-stop]")) openStop(i);
    if (e.target.closest("[data-rm]")) {
      const row = arr()[i];
      row.members = (row.members || []).filter(m => m.id !== +e.target.dataset.rm);
      row.headcount = row.members.length; rerender();
    }
    if (e.target.closest("[data-arm]")) {   // 용역 칩 삭제
      const row = arr()[i];
      row.agency = (row.agency || []).filter((_, ai) => ai !== +e.target.closest("[data-arm]").dataset.arm);
      rerender();
    }
  });
  $(tbodyId).addEventListener("change", e => {
    if (e.target.matches("[data-addmember]") && e.target.value) {
      const tr = e.target.closest("tr[data-i]");
      const row = arr()[+tr.dataset.i];
      // 새 인원의 시간 기본값 = 라인 실가동 시간 (비어있으면 직접 입력)
      if (e.target.value === "__agency__") {   // 이름 없는 용역 한 명 추가 (여러 번 = 여러 명)
        const last = (row.agency || [])[row.agency ? row.agency.length - 1 : -1];
        const dt = _staffDefTimes();   // 기본 08:00~19:00·휴게 60 (전체 시간 툴바 마지막 값 우선)
        const ng = (last && last.g) || "", npid = (last && last.pid) || null;   // 업체·성별 기본값 = 직전 용역
        const autoW = agwDefaultWage(agwRuleFor(npid), ng);                        // 기준정보 기본 시급(업체·성별)
        row.agency = (row.agency || []).concat({ h: dt.h != null ? dt.h : (row.work_hours || ""),
          w: autoW > 0 ? String(autoW) : ((last && !last.wAuto && last.w) || row.agency_wage || ""), wAuto: autoW > 0,
          g: ng, pid: npid,
          start: dt.start, end: dt.end, brk: dt.brk });
      } else {
        const dt = _staffDefTimes();
        row.members = (row.members || []).concat({ id: +e.target.value, h: dt.h != null ? dt.h : (row.work_hours || ""),
          start: dt.start, end: dt.end, brk: dt.brk });
        row.headcount = row.members.length;
      }
      rerender();
    }
  });
}
let _batchApplyTimer = null;
wireEntryTable("eProd", () => E.prod, renderProd, (tr, row) => {
  // 배합 입력 → 계획 자동 (배합 × 제품 1배합당 생산수량)
  const py = productById(row.product_id)?.batch_yield || 0;
  const b = Number(row.batches) || 0;
  if (b > 0 && py > 0 && document.activeElement === tr.querySelector('[data-f="batches"]')) {
    row.plan_qty = Math.round(b * py);
    tr.querySelector('[data-f="plan_qty"]').value = row.plan_qty;
    // 배합 수 입력 → 대표(반죽) 블록 자재를 배합비 × 배율로 자동 채움 (입력 멈추면 적용)
    // BOMALL 로딩 후 대표 블록을 판정해야 정확 (미로딩 상태에서 판정하면 포장 블록이 빠지는 간헐 버그)
    clearTimeout(_batchApplyTimer);
    _batchApplyTimer = setTimeout(async () => {
      await ensureBomAll();
      await setBatchRatio(row.product_id, b, primaryBatchBlock(row.product_id), true);
      autoFillUsage(row.product_id);   // 나머지 블록(포장 부재료 등)도 빠짐없이 채움
    }, 500);
  }
  const plan = Number(row.plan_qty) || 0, prod = Number(row.prod_qty) || 0;
  const good = prod - (Number(row.defect_qty) || 0);
  tr.cells[6].textContent = PCT(prod, plan);
  tr.cells[6].title = `달성률 = 생산 ${NF(prod)} ÷ 계획 ${NF(plan)}`;
  tr.cells[7].textContent = row.prod_qty ? NF(good) : "—";
  tr.cells[7].title = `양품 = 생산 ${NF(prod)} − 불량 ${NF(Number(row.defect_qty) || 0)}`;
  // 불량 사유 버튼: 불량 > 0 일 때만 표시 (제자리 토글 — 포커스 유지)
  const dfr = tr.querySelector(".dfr-btn");
  if (dfr) dfr.style.display = (Number(String(row.defect_qty).replace(/,/g, "")) > 0) ? "" : "none";
  if (tr.querySelector('[data-f="prod_qty"]') === document.activeElement) {
    updatePackUsage(row.product_id);   // 생산수량 → 개수 자재(포장재) 사용량 자동 재계산
    const psum = tr.querySelector(".psp-sum");   // 분배 요약의 '보유 N' 제자리 갱신
    if (psum) { const s = prodSplitSummary(row); psum.innerHTML = s; psum.style.display = s ? "" : "none"; }
  }
  renderUsageSoon();   // 제품별 자재 사용 그룹 헤더의 '생산 N개' 동기화
  renderNeed();        // 계획/생산 바뀌면 예상 자재 소요·부족 갱신
});
wireEntryTable("eShip", () => E.ship, renderShip, () => updateShipWarn());
wireEntryTable("eMatIn", () => E.matIn, () => { renderMatIn(); renderMat(); },
  () => renderMat());   // 입고량 타이핑 → 실사 카드의 입고/사용량 즉시 갱신 (다른 표라 포커스 유지)
wireEntryTable("eSupIn", () => E.matIn, () => { renderMatIn(); renderMat(); }, () => renderMat());   // 소모품·비품 입고 (같은 E.matIn)
wireEntryTable("eMat", () => E.mat, renderMat, (tr, row) => {
  const prev = row.prev_qty !== "" && row.prev_qty != null
    ? Number(row.prev_qty) : (E.prevStock[row.material_id] ?? 0);
  const used = prev + effIn(row) - (Number(row.real_qty) || 0);
  tr.cells[5].innerHTML = row.real_qty !== "" && row.material_id
    ? `<button class="uselink num" data-use="${row.material_id}">${NF(used)}</button>${lossHtml(row.material_id, used)}`
    : '<span class="auto">—</span>';
});
wireEntryTable("eStaff", () => E.staff, renderStaff, (tr, row) => {
  tr.cells[2].textContent = NF(staffTotal(row));   // 인원수 = 업무별 인원 합 (+ 예전 이름·용역 입력)
  tr.cells[5].textContent = staffRate(row);   // 가동률 = 실가동 ÷ (목표가동 || 라인 정상가동)
});

// 저장 전 숫자값 검증 — 숫자로 해석 안 되는 값(미완성 수식 '45*' 등)이 있으면 저장 차단
function badNumIn(rows, fields, label) {
  for (const r of rows) for (const f of fields) {
    const v = r[f];
    if (v !== "" && v != null && isNaN(Number(String(v).replace(/,/g, ""))))
      return `${label}에 숫자가 아닌 값이 있습니다: "${v}"`;
  }
  return null;
}
// 음수 수량 차단 — 수량 필드에 음수가 있으면 저장 차단 (음수 출고 = 재고 조작이 되므로 서버도 400)
function negNumIn(rows, fields, label) {
  for (const r of rows) for (const f of fields) {
    const v = Number(String(r[f] ?? "").replace(/,/g, ""));
    if (!isNaN(v) && v < 0) return `${label}에 음수 수량이 있습니다: ${v}`;
  }
  return null;
}
// 저장 분리: 생산 탭과 재고·입고 탭은 각자 자기 섹션만 저장 — 담당자가 달라도 서로 안 덮어씀
// 동시 편집 충돌: 내가 연 이후 다른 사용자가 저장했으면 409 → 덮어쓸지 확인
// 일일 입력 body 섹션 → 필요한 담당 (서버 DUTY_SECTION과 동일)
const DUTY_SECTION = { production: "production", shipment: "shipment", usage: "usage",
  staffing: "staffing", materials: "stock", mat_in: "stock", freight: "shipment" };
const PROD_DUTIES = ["production", "usage", "staffing"];   // '생산 입력' 탭이 저장하는 섹션들 (출고·운송비는 '출고 입력')
let SAVING = false;   // 내 저장 중에는 '다른 사용자가 저장함' 알림을 띄우지 않는다
async function saveDayBody(body, label, force) {
  // 오늘이 아닌 날짜에 저장하면 실수 방지 확인 (달력에서 과거·미래 날짜를 눌러둔 채 작성·저장하는 경우)
  if (!force && E.date && E.date !== todayISO()) {
    const t = todayISO();
    if (!confirm(`⚠ 오늘(${t}, ${dowOf(t)})이 아닙니다.\n\n지금 ${E.date}(${dowOf(E.date)}) 날짜로 저장하려고 합니다 — 달력에서 다른 날짜를 선택해 둔 상태입니다.\n이 날짜에 저장할까요?`)) return;
  }
  // 같은 날짜를 누가 보고 있으면 저장 전에 확인 — 저장하면 그 사람 화면에 갱신 알림이 뜬다
  if (!force && (E.viewers || []).length
      && !confirm(`⚠ ${E.viewers.join(", ")}님이 지금 ${E.date} 날짜를 보고 있습니다.\n\n`
        + `지금 저장하면 그분들 화면에 '업데이트됨' 알림이 뜹니다.\n`
        + `(그분이 아직 저장하지 않았다면 그분의 수정 중인 내용은 사라질 수 있습니다)\n\n저장할까요?`)) {
    return;
  }
  // 담당이 아닌 섹션은 아예 보내지 않는다 — 담당을 일부만 가진 계정도 자기 항목은 저장되게
  // (서버도 403으로 막지만, 여기서 걸러야 '출고만 담당'인 사람이 저장 자체를 못 하는 일이 없다)
  if (ROLE !== "admin") {
    const dropped = Object.keys(body)
      .filter(k => DUTY_SECTION[k] && !MYDUTY.has(DUTY_SECTION[k]));
    dropped.forEach(k => delete body[k]);
    if (dropped.length) {
      const names = [...new Set(dropped.map(k => DUTY_LABELS[DUTY_SECTION[k]]))].join(", ");
      toast(`담당이 아닌 항목은 제외하고 저장합니다 — ${names}`);
    }
  }
  body.base_version = E.version ?? null;
  if (force) body.force = true;
  SAVING = true;
  try {
    const r = await fetch("/api/day/" + E.date, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.status === 409) {
      if (confirm("⚠ 다른 사용자가 이 날짜를 방금 저장했습니다.\n\n[확인] = 내 내용으로 덮어쓰기 (그 사람의 변경은 사라질 수 있음)\n[취소] = 저장하지 않고 최신 내용을 다시 불러오기")) {
        return await saveDayBody(body, label, true);
      }
      toast("저장을 취소하고 최신 내용을 불러왔습니다");
      await loadDay(E.date);
      return;
    }
    if (r.status === 401) {
      let m = ""; try { m = (await r.json()).detail; } catch (e) {}
      showLogin(typeof m === "string" ? m : ""); throw new Error("unauthorized");
    }
    if (!r.ok) {
      let msg = await r.text();
      try { msg = JSON.parse(msg).detail || msg; } catch (e) { /* raw */ }
      toast(String(msg).slice(0, 180));
      throw new Error("save failed");
    }
    toast(`${E.date} ${label} 저장 완료 — 재고·현황에 반영됨`);
    try { const j = await r.json(); if (j && Array.isArray(j.warnings) && j.warnings.length) _showMatWarnings(j.warnings); } catch (e) {}
    entryCal.render();
    await loadDay(E.date);   // E.version 갱신 — 내 저장으로 내 알림이 뜨지 않게 SAVING 안에서
    // 저장 즉시 다른 화면(기준정보·분석)의 재고가 갱신되도록 캐시 무효화
    ANA.raw = null;
    for (const k of ["product", "raw", "sub"]) await reloadMaster(k);
    loadLowStock();   // 실사·발주 입력이 반영되도록 사이드바 알림 갱신
  } finally {
    SAVING = false;
  }
}
// 저장은 됐지만 자재 입력이 서로 안 맞을 때 — 팝업으로 알림(실사 0인데 사용량 있음, 음수 재고 등)
function _showMatWarnings(list) {
  let ov = $("matWarnOv");
  if (!ov) {
    ov = document.createElement("div"); ov.id = "matWarnOv"; ov.className = "overlay on";
    ov.innerHTML = `<div class="modal" style="max-width:640px;">
      <h3 style="margin:0 0 8px;">⚠ 자재 입력 확인 필요</h3>
      <p class="hint" style="margin:0 0 10px;">저장은 되었지만 아래 자재는 입력이 서로 맞지 않습니다. 원료 수불부 숫자가 이상하게 나올 수 있으니 확인해 주세요.</p>
      <ul id="matWarnList" style="margin:0 0 12px 18px; line-height:1.5; font-size:13px;"></ul>
      <div class="modal-foot"><button class="btn primary" id="matWarnOk">확인</button></div></div>`;
    document.body.appendChild(ov);
    $("matWarnOk").onclick = () => { ov.classList.remove("on"); };
  }
  $("matWarnList").innerHTML = list.map(t => `<li>${esc(t)}</li>`).join("");
  ov.classList.add("on");
}
// 생산 입력 탭 — 검증 통과 시 저장 body 반환, 실패 시 null(+토스트)
function buildProdBody() {
  if (!mustDate()) return null;
  const bad = badNumIn(E.prod, ["batches", "plan_qty", "prod_qty", "defect_qty"], "생산실적")
    || badNumIn(E.usage, ["qty"], "자재 사용")
    || badNumIn(E.staff, ["agency_wage", "target_hours", "work_hours"], "인원·가동")
    || badNumIn(E.staff.flatMap(r => (r.members || []).concat(r.agency || [])), ["h"], "인원 투입시간")
    || badNumIn(E.staff.flatMap(r => r.agency || []), ["w"], "용역 시급")
    || negNumIn(E.staff.flatMap(r => r.agency || []), ["h", "w"], "용역 시간·시급")
    || negNumIn(E.prod, ["batches", "plan_qty", "prod_qty", "defect_qty"], "생산실적")
    || negNumIn(E.usage, ["qty"], "자재 사용");
  if (bad) { toast("⚠ " + bad + " — 고친 뒤 저장하세요"); return null; }
  // 불량 > 생산 차단 (양품이 음수가 됨)
  for (const r of E.prod) {
    if (!r.product_id) continue;
    const prod = Number(String(r.prod_qty).replace(/,/g, "")) || 0;
    const defect = Number(String(r.defect_qty).replace(/,/g, "")) || 0;
    if (defect - prod > 0.5) {
      const p = productById(r.product_id);
      toast(`⚠ '${p ? p.name : "?"}' 불량 ${NF(defect)}개가 생산 ${NF(prod)}개보다 많습니다`); return null;
    }
  }
  const body = {
    memo: $("eMemo").value,
    production: E.prod.filter(r => r.product_id).map(r => ({ ...r,
      lot_splits: r.lotSplits || [], prod_splits: r.prodSplits || [] })),
    staffing: STAFF_BODY(),
    // 자재를 고른 행은 사용량이 비어도 0으로 저장 — 저장 후 다시 열어도 행이 남게 한다.
    // (실측 자동계산은 서버 estimate에서 qty>0만 반영하므로 0 저장이 추정을 왜곡하지 않는다)
    usage: E.usage.filter(u => u.material_id)
      .map(u => ({ ...u, qty: Number(String(u.qty ?? "").replace(/,/g, "")) || 0 }))
      .filter(u => !(u.product_id == null && isSampleBlk(u.block) && !(u.qty > 0))),   // 샘플: 안 쓴(빈) 자재 행은 저장 안 함
    // 반제품 생산 (반제품=직접 만드는 자재) — 배합수 → 반제품 재고↑ + 원재료 자동 차감(서버가 semi_bom대로)
    semi_mat_prod: (E.semiProd || []).filter(r => r.material_id).map(r => ({
      material_id: r.material_id,
      batches: Number(String(r.batches ?? "").replace(/,/g, "")) || 0 })),
  };
  return body;
}
// 출고 입력 탭 — 완제품 출고 + 운송비만 저장
function buildShipBody() {
  if (!mustDate()) return null;
  const bad = badNumIn(E.ship, ["qty", "pallet_qty", "box_qty"], "완제품 출고")
    || negNumIn(E.ship, ["qty", "pallet_qty", "box_qty"], "완제품 출고")
    || badNumIn(E.freight, ["cost"], "운송비")
    || negNumIn(E.freight, ["cost"], "운송비");
  if (bad) { toast("⚠ " + bad + " — 고친 뒤 저장하세요"); return null; }
  // 출고 재고 초과 차단
  const ssum = shipSumByProduct();
  for (const pid in ssum) {
    const avail = shipAvail(+pid);
    if (ssum[pid] - avail > 0.5) {
      const p = productById(+pid);
      toast(`⚠ '${p ? p.name : pid}' 출고량 ${NF(ssum[pid])}개가 가용 재고 ${NF(avail)}개를 초과합니다`
        + (E.prod.some(r => Number(r.product_id) === +pid && Number(r.prod_qty) > 0) ? " — 오늘 생산분이면 생산 입력을 먼저 저장하세요" : "")); return null;
    }
  }
  return {
    shipment: E.ship.filter(r => r.product_id && r.qty).map(r => ({ ...r, expiry: r.lotExpiry || "", lot_no: r.lotNo || 0 })),
    freight: E.freight.map(r => ({ ...r, cost: frNum(r.cost), vat: frVat(r) })),
  };
}
function STAFF_BODY() {
  staffRoleRemember();
  return E.staff.filter(r => r.line_id).map(r => ({ ...r,
      roles: (r.roles || []).map(x => ({ role: (x.role || "").trim(), n: Number(String(x.n ?? "").replace(/,/g, "")) || 0 }))
        .filter(x => x.role || x.n > 0),
      headcount: (r.members || []).length + staffRoleSum(r),   // 정직원(예전 입력) + 업무별 인원 — 용역은 agency_count로 따로
      // 용역 = 개인별 [시간, 시급, 성별, 업체] — 서버가 상세 저장 + 집계(가중평균 시급) 계산
      agency: (r.agency || []).map(a => ({
        h: Number(String(a.h ?? "").replace(/,/g, "")) || 0,
        w: Number(String(a.w ?? "").replace(/,/g, "")) || 0,
        g: a.g || "", pid: a.pid || null,
        start: a.start || "", end: a.end || "",
        brk: Number(String(a.brk ?? "").replace(/,/g, "")) || 0 })),
      agency_count: (r.agency || []).length,
      agency_hours: (r.agency || []).reduce((s, a) => s + (Number(a.h) || 0), 0),
      agency_wage: r.agency_wage || 0 }));
}
$("btnSaveDay").onclick = () => { const body = buildProdBody(); if (body) showSaveSum(body, "생산 입력"); };
$("btnSaveShip").onclick = () => { const body = buildShipBody(); if (body) showSaveSum(body, "출고 입력"); };
// 재고·입고 탭 — 검증 통과 시 body 반환 (실재고 빈 실사 행 제외 안내 포함)
function buildStockBody() {
  if (!mustDate()) return null;
  const bad = badNumIn(E.mat, ["prev_qty", "in_qty", "real_qty", "order_qty"], "재고 실사")
    || badNumIn(E.matIn, ["qty"], "원부자재 입고")
    || negNumIn(E.matIn, ["qty"], "원부자재 입고")   // 실사(E.mat)는 정정 신호일 수 있어 음수 허용
    || badNumIn(E.matIn, ["price"], "입고 단가")
    || negNumIn(E.matIn, ["price"], "입고 단가");
  if (bad) { toast("⚠ " + bad + " — 고친 뒤 저장하세요"); return null; }
  const body = {
    // 실재고가 빈 실사 행은 제외 — 0으로 저장돼 재고가 통째로 사용 처리되는 사고 방지
    materials: E.mat.filter(r => r.material_id
        && ((r.real_qty !== "" && r.real_qty != null) || r.order_date || r.order_qty))
      .map(r => ({
        ...r, prev_qty: r.prev_qty !== "" && r.prev_qty != null ? r.prev_qty : (E.prevStock[r.material_id] ?? 0) })),
    mat_in: E.matIn.filter(r => r.material_id && r.qty),
  };
  const skipped = E.mat.filter(r => r.material_id).length - body.materials.length;
  if (skipped > 0) toast(`실재고가 빈 실사 행 ${skipped}건은 저장에서 제외됩니다`);
  return body;
}
$("btnSaveStock").onclick = async () => { const body = buildStockBody(); if (body) await saveDayBody(body, "재고·입고"); };

/* 정지사유 모달 */
let stopIdx = -1;
function openStop(i) { stopIdx = i; $("stopText").value = E.staff[i].stop_reason || ""; $("stopOverlay").classList.add("on"); $("stopText").focus(); }
window.closeStop = () => $("stopOverlay").classList.remove("on");
window.saveStop = () => { if (stopIdx >= 0) { E.staff[stopIdx].stop_reason = $("stopText").value.trim(); renderStaff(); } closeStop(); };

/** 오늘 생산에 **쓰기 전** 가용 재고 = 전일재고 + 오늘 입고.
    자재의 '현재고'(최근 실재고)는 오늘 사용분이 이미 차감된 값이라 소요 비교에 쓰면 이중 차감된다. */
function availBeforeToday(mid) {
  const row = (E.mat || []).find(r => r.material_id === mid);          // 실사 행
  if (row) {
    const prev = row.prev_qty !== "" && row.prev_qty != null
      ? Number(row.prev_qty) : (E.prevStock[mid] ?? 0);
    return (Number(prev) || 0) + effIn(row);
  }
  // 자동 반영 행 — 입고는 effIn으로 (입고 카드에 방금 적은 분도 즉시 반영되게)
  const auto = (E.autoMat || []).find(r => r.material_id === mid);
  if (auto) return (Number(auto.prev_qty) || 0) + effIn(auto);
  return (Number(E.prevStock[mid]) || 0) + matInTotal(mid);            // 오늘 기록이 아직 없는 자재
}
/* ══ 예상 자재 소요·부족 (생산 계획 × 배합비 vs 오늘 쓰기 전 재고) ══ */
function renderNeed() {
  const box = $("eNeed"); if (!box) return;
  if (!BOMALL) { box.innerHTML = '<div class="auto">배합비 로딩 중…</div>'; return; }
  const need = {};   // material_id → 필요량 (자재 단위 기준)
  let anyQty = false;
  E.prod.forEach(r => {
    const pid = r.product_id; if (!pid) return;
    const q = Number(String(r.plan_qty).replace(/,/g, "")) || Number(String(r.prod_qty).replace(/,/g, "")) || 0;
    if (q <= 0) return;
    anyQty = true;
    (BOMALL[pid] || []).forEach(b => {
      const m = materialById(b.material_id); if (!m) return;
      let amt;
      if (isCountMat(m)) {
        amt = m.pack_count > 0 ? q / m.pack_count : 0;   // 개수 자재: 생산수량 ÷ 개입수
      } else {
        amt = (Number(b.qty_per_unit) || 0) * q;         // 1개당(b.unit) × 생산수량
        amt *= unitFactor(b.unit, m.unit);
      }
      if (amt > 0) need[b.material_id] = (need[b.material_id] || 0) + amt;
    });
  });
  const list = Object.entries(need).map(([mid, q]) => {
    const m = materialById(+mid) || {};
    // 비교 기준 = **오늘 생산에 쓰기 전** 가용 재고 (전일재고 + 오늘 입고).
    // m.stock(최근 실재고)은 오늘 사용분이 이미 빠진 값이라, 그걸 쓰면 오늘 사용량을 두 번 빼게 된다.
    const stock = availBeforeToday(+mid);
    return { name: m.name || mid, unit: m.unit || "", need: q, stock, short: q - stock };
  });
  if (!list.length) {
    box.innerHTML = anyQty
      ? '<div class="auto">이 제품들의 배합비가 없어 소요를 계산할 수 없습니다 (기준정보 › 배합비에서 등록)</div>'
      : '<div class="auto">생산 계획(또는 생산수량)을 입력하면 필요한 자재량과 부족분이 표시됩니다</div>';
    $("needSub").textContent = "생산 계획(또는 생산수량) × 배합비 기준";
    return;
  }
  // 부족한 자재만 보여준다 — 필요량 열은 제거(계획/배합 기준 차이로 오해를 부름).
  // 필요량은 부족 판정에만 쓰고, 궁금하면 툴팁으로 확인.
  // 부족 판정에 소량 오차 허용 — '계획수량(개) × 1개당(g)'은 배합(1배합=정수 아님) 환산에서
  // 몇 g 어긋날 수 있어(예: 2500g→2503g) 실제로는 부족이 아닌데 부족처럼 뜬다. need의 0.5%(최소 0.01)까지는 무시.
  const shortTol = x => Math.max(0.01, (x.need || 0) * 0.005);
  const shortList = list.filter(x => x.short > shortTol(x)).sort((a, b) => b.short - a.short);
  const okN = list.length - shortList.length;
  // 재고가 음수인 자재는 '부족'이 아니라 재고 정리가 안 된 것 — 따로 표시해야 발주량을 오판하지 않는다
  const negN = shortList.filter(x => x.stock < 0).length;
  const base = "계획수량 × 배합비 vs 전일재고 + 오늘 입고";
  $("needSub").textContent = shortList.length
    ? `⚠ 부족 ${shortList.length}종 — 발주 검토` + (negN ? ` · 재고 미정리 ${negN}종` : "") + ` · ${base}`
    : `가용 재고로 충분 (${list.length}종) · ${base}`;
  if (!shortList.length) {
    box.innerHTML = `<div class="auto" style="padding:10px 2px">✅ 이 생산 계획에 필요한 자재 ${list.length}종 모두 가용 재고로 충분합니다</div>`;
    return;
  }
  box.innerHTML = `<div class="need-head"><span>부족 자재</span><span>가용 재고</span><span>부족 수량</span></div>` +
    shortList.map(x => {
      const u = esc(x.unit);
      const neg = x.stock < 0;
      return `<div class="need-row short">
        <span class="nn">⚠️ ${esc(x.name)}</span>
        <span class="nq num" ${neg ? 'style="color:var(--crit)"' : ""}
          title="${neg ? "재고가 음수입니다 — 실사가 없어 사용량만 쌓인 상태입니다. 재고·입고에서 실재고를 입력하세요"
            : "오늘 쓰기 전 재고 = 전일재고 + 오늘 입고"}">${NF(x.stock)} ${u}${neg ? " ⚠" : ""}</span>
        <span class="nshort num" title="필요 ${NF(x.need)} ${u} − 가용 ${NF(x.stock)} ${u}">${NF(x.short)} ${u}</span></div>`;
    }).join("")
    + (okN ? `<div class="auto" style="padding:8px 8px 2px; font-size:11.5px">그 외 ${okN}종은 가용 재고로 충분합니다</div>` : "")
    + `<div class="auto" style="padding:2px 8px; font-size:11.5px">가용 재고 = 전일재고 + 오늘 입고 (오늘 사용분은 빼지 않은 값)</div>`
    + (negN ? `<div class="auto" style="padding:2px 8px; font-size:11.5px; color:var(--crit)">※ 가용 재고가 음수인 ${negN}종은 실사 기록이 없어 사용량만 쌓인 것입니다 — 재고·입고에서 실재고를 입력하세요</div>` : "");
}

/* ══ 어제처럼 — 직전 생산일 구성 불러오기 (생산/인원 각각) ══ */
$("btnCopyPrevProd").onclick = async () => {
  if (!mustDate()) return;
  if (!E.prevProdDate) return toast("불러올 이전 생산 기록이 없습니다");
  const hasNow = E.prod.some(r => r.product_id);
  if (hasNow && !confirm(`${E.prevProdDate} 생산 구성으로 현재 생산실적을 교체할까요?\n(제품·라인·배합·계획만 불러오고 생산수량은 비웁니다 · 인원은 그대로)`)) return;
  const d = await api("/api/day/" + E.prevProdDate);
  E.prod = d.production.map(r => ({ product_id: r.product_id, line_id: r.line_id, batches: r.batches || "",
    plan_qty: r.plan_qty || "", prod_qty: "", defect_qty: "", defect_reason: "", lotSplits: [],
    prodSplits: [],   // 분배는 실제 생산 기준 — 어제 것 복사 안 함 (생산수량도 비우므로)
    expiry: "" }));
  renderProd(); renderUsage(); renderNeed();
  toast(`${E.prevProdDate} 생산 구성을 불러왔습니다 — 생산수량을 입력하세요`);
};
$("btnCopyPrevStaff").onclick = async () => {
  if (!mustDate()) return;
  if (!E.prevProdDate) return toast("불러올 이전 인원 기록이 없습니다");
  const hasNow = E.staff.some(r => r.line_id);
  if (hasNow && !confirm(`${E.prevProdDate} 인원·가동 구성으로 현재 인원을 교체할까요?\n(생산실적은 그대로 둡니다)`)) return;
  const d = await api("/api/day/" + E.prevProdDate);
  if (!d.staffing.length) return toast(`${E.prevProdDate}에는 인원 기록이 없습니다`);
  E.staff = d.staffing.map(r => ({ ...mapStaffRow(r), stop_reason: "" }));   // 휴게 기본 60은 mapStaffRow가 처리
  renderStaff();
  toast(`${E.prevProdDate} 인원 구성을 불러왔습니다`);
};

/* ══ 불량 사유 모달 ══ */
const DEFECT_PRESETS = ["태움(과열)", "설익음", "모양 불량", "크기 미달", "이물질", "포장 불량", "터짐/갈라짐"];
let dreasonIdx = -1;
function openDreason(i) {
  const r = E.prod[i]; if (!r) return;
  dreasonIdx = i;
  const p = productById(r.product_id);
  const dq = Number(String(r.defect_qty).replace(/,/g, "")) || 0;
  $("dreasonHint").textContent = `${p ? p.name : "제품"} · 불량 ${NF(dq)}개 — 사유를 선택하거나 직접 적어주세요.`;
  $("dreasonText").value = r.defect_reason || "";
  $("dreasonChips").innerHTML = DEFECT_PRESETS.map(t => `<button class="dchip" data-dp="${esc(t)}">${esc(t)}</button>`).join("");
  $("dreasonOverlay").classList.add("on");
  setTimeout(() => $("dreasonText").focus(), 30);
}
$("dreasonChips").addEventListener("click", e => {
  const b = e.target.closest("[data-dp]"); if (!b) return;
  const ta = $("dreasonText");
  ta.value = ta.value.trim() ? ta.value.trim() + ", " + b.dataset.dp : b.dataset.dp;
  ta.focus();
});
window.closeDreason = () => $("dreasonOverlay").classList.remove("on");
window.saveDreason = () => {
  if (dreasonIdx >= 0 && E.prod[dreasonIdx]) E.prod[dreasonIdx].defect_reason = $("dreasonText").value.trim();
  closeDreason();
  renderProd();
};

/* ══ 생산 현장 사진 ══ */
// 휴대폰/태블릿(카메라 촬영 가능) 판정 — PC(마우스)에서는 촬영 버튼을 숨긴다
function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|IEMobile|BlackBerry|Opera Mini|Mobile/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 0 && window.matchMedia && matchMedia("(pointer: coarse)").matches);
}
function renderPhotos() {
  const box = $("ePhotos"); if (!box) return;
  const canEdit = ROLE !== "guest";
  $("addPhotoBtn").style.display = canEdit ? "" : "none";
  if ($("capturePhotoBtn")) $("capturePhotoBtn").style.display = (canEdit && isMobileDevice()) ? "" : "none";
  box.innerHTML = (E.photos && E.photos.length)
    ? E.photos.map(p => `<div class="ph-item">
        <img class="lb-img" style="cursor:zoom-in;" src="/dayphoto/${encodeURIComponent(p.file)}" alt="생산 사진" title="클릭하면 크게 보기">
        ${canEdit ? `<button class="ph-del" data-delphoto="${p.id}" title="삭제">✕</button>` : ""}</div>`).join("")
    : '<div class="ph-empty">첨부된 사진이 없습니다.</div>';
}
$("ePhotos").addEventListener("click", async e => {
  const b = e.target.closest("[data-delphoto]"); if (!b) return;
  if (!confirm("이 사진을 삭제할까요?")) return;
  try { await api("/api/day/photo/" + b.dataset.delphoto, { method: "DELETE" }); } catch (err) { return; }
  E.photos = E.photos.filter(p => p.id !== +b.dataset.delphoto);
  renderPhotos();
  toast("사진이 삭제되었습니다");
});
$("addPhotoBtn").onclick = () => { if (!mustDate()) return; $("photoFile").click(); };
$("capturePhotoBtn").onclick = () => { if (!mustDate()) return; $("photoCapture").click(); };   // 폰 카메라
async function uploadDayPhoto(e) {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) return toast("이미지는 8MB 이하만 가능합니다");
  const dataUrl = await new Promise((res, rej) => {
    const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f);
  });
  try {
    const r = await api(`/api/day/${E.date}/photo`, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: dataUrl }) });
    E.photos.push({ id: r.id, file: r.file, note: "" });
    renderPhotos();
    toast("사진이 첨부되었습니다");
  } catch (err) { /* api()가 토스트 표시 */ }
}
$("photoFile").addEventListener("change", uploadDayPhoto);
$("photoCapture").addEventListener("change", uploadDayPhoto);   // 촬영한 사진도 동일 업로드
// 사진 크게 보기 — .lb-img 클릭 시 라이트박스로 확대, 아무 곳이나 클릭하면 닫힘
function openImageLightbox(src) {
  $("imgLightboxImg").src = src;
  $("imgLightbox").classList.add("on");
}
document.addEventListener("click", e => {
  const img = e.target.closest("img.lb-img"); if (!img) return;
  openImageLightbox(img.src);
});
$("imgLightbox").addEventListener("click", () => {
  $("imgLightbox").classList.remove("on");
  $("imgLightboxImg").src = "";
});
document.addEventListener("keydown", e => {   // ESC로 닫기
  if (e.key === "Escape" && $("imgLightbox").classList.contains("on")) $("imgLightbox").click();
});

/* ══ 저장 전 요약 확인 ══ */
function showSaveSum(body, label) {
  const prod = body.production || [], ship = body.shipment || [];
  const usage = body.usage || [], staff = body.staffing || [];
  const prodQty = prod.reduce((s, r) => s + (Number(r.prod_qty) || 0), 0);
  const shipQty = ship.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  const defNoReason = prod.filter(r => (Number(r.defect_qty) || 0) > 0 && !(r.defect_reason || "").trim()).length;
  const memo = (body.memo || "").trim();
  const rowsHtml = [
    ["production", "🏭 생산실적", `${prod.length}종 · ${NF(prodQty)}개`],
    ["shipment", "🚚 완제품 출고", `${ship.length}건 · ${NF(shipQty)}개`
      + (ctrSumText(ship) ? ` · ${ctrSumText(ship)}` : "")],
    ["freight", "🚛 운송비", (body.freight || []).length ? `${body.freight.length}건 · ${NF(body.freight.reduce((s, r) => s + (Number(r.cost) || 0) + (Number(r.vat) || 0), 0))}원` : "없음"],
    ["usage", "🧾 자재 사용", `${usage.length}건`],
    ["staffing", "👷 인원·가동", `${staff.length}라인`],
    ["memo", "📝 특이사항", memo ? "입력됨" : "없음"],
  ].filter(r => r[0] in body).map(r => r.slice(1));   // 이 탭이 저장하는 항목만
  let html = rowsHtml.map(([k, v]) => `<div class="ssum-row"><span>${k}</span><span class="sv">${v}</span></div>`).join("");
  if (defNoReason) html += `<div class="ssum-row warn"><span>⚠️ 불량 사유 미입력</span><span class="sv">${defNoReason}건</span></div>`;
  // 자재는 골랐는데 사용량이 비어 있거나 0인 행 — 깜빡하고 안 적은 경우가 많아 제품별로 목록을 보여준다 (저장은 가능)
  const zeroUse = usage.filter(u => u.material_id && !(Number(u.qty) > 0));
  if (zeroUse.length) {
    const byProd = {};
    zeroUse.forEach(u => { const k = u.product_id == null ? (isSampleBlk(u.block) ? "샘플 " + sampleName(sampleKeyOf(u.block)) : "기타 사용") : ((productById(u.product_id) || {}).name || "제품"); (byProd[k] = byProd[k] || []).push((materialById(u.material_id) || {}).name || "자재"); });
    html += `<div class="ssum-row warn" style="display:block;"><div><span>⚠️ 사용량 미입력(0) 자재</span> <span class="sv">${zeroUse.length}건</span></div>
      <div style="font-size:12px; font-weight:500; margin-top:4px; line-height:1.5; white-space:normal;">${Object.keys(byProd).map(k => `<div>· <b>${esc(k)}</b>: ${byProd[k].map(esc).join(", ")}</div>`).join("")}
      <div class="auto" style="margin-top:3px;">정말 안 썼으면 그대로 저장해도 됩니다. 깜빡했으면 [취소] 후 사용량을 적어 주세요.</div></div></div>`;
  }
  $("saveSumHint").textContent = `${E.date} (${dowOf(E.date)}) ${label}을 저장합니다.`;
  $("saveSumBody").innerHTML = html;
  $("saveSumConfirm").onclick = async () => { closeSaveSum(); await saveDayBody(body, label); };
  $("saveSumOverlay").classList.add("on");
}
window.closeSaveSum = () => $("saveSumOverlay").classList.remove("on");

/* 사용처 분석 모달 */
async function openUse(materialId, date) {
  const d = await api(`/api/usage?material_id=${materialId}&date=${date}`);
  $("useTitle").textContent = `${d.material} — 사용처 분석 (${d.shown_date})`;
  $("useHint").textContent = d.shown_date !== d.date
    ? `${date}에는 사용처 데이터가 없어 가장 가까운 ${d.shown_date} 데이터를 표시합니다.`
    : "원료수불부 실측 데이터 기준 제품별 사용량입니다.";
  const total = d.rows.reduce((s, r) => s + r.qty, 0);
  $("useBody").innerHTML = (d.rows.map(r => `<tr><td><b>${esc(r.name)}</b></td>
      <td class="r">${r.prod_qty != null ? NF(r.prod_qty) + "개" : "—"}</td>
      <td class="r">${NF(r.qty)} ${esc(d.unit)}</td>
      <td class="r">${PCT(r.qty, total)}</td></tr>`).join("")
    || `<tr><td colspan="4" class="auto">이 자재의 제품별 사용 기록이 없습니다</td></tr>`)
    + (d.rows.length ? `<tr style="font-weight:700"><td>합계</td><td></td><td class="r">${NF(total)} ${esc(d.unit)}</td><td class="r">100%</td></tr>` : "")
    + (d.actual_used != null && d.rows.length ? `<tr style="font-weight:700"><td>수불부 사용량</td><td></td>
        <td class="r">${NF(d.actual_used)} ${esc(d.unit)}</td>
        <td class="r" style="color:${Math.abs(d.actual_used - total) > total * 0.05 ? "var(--crit)" : "var(--muted)"}">
        차이 ${NF(d.actual_used - total)}</td></tr>` : "")
    + ((d.types || []).length ? `<tr><td colspan="4" style="background:var(--bg); font-size:11.5px; font-weight:800; color:var(--muted);">용도별 배합 사용량 (원재료 수불부 기록)</td></tr>`
        + d.types.map(t => `<tr><td class="auto">${esc(t.type)} 배합</td><td></td>
          <td class="r">${NF(t.qty)} ${esc(d.unit)}</td><td></td></tr>`).join("") : "");
  $("useOverlay").classList.add("on");
}
window.closeUse = () => $("useOverlay").classList.remove("on");

/* ══ 기준정보 관리 ═════════════════════ */
const MCOLS = {
  product: { label: "제품", cols: ["품목코드", "제품명", "카테고리", "규격", "단가(원)", "소비일", "안전재고", "현재고", "상태"],
    row: r => [codeCell(r), `<button class="uselink" data-phist="${r.id}" style="display:inline-flex; align-items:center; gap:8px">${r.image ? `<img src="/image/${encodeURIComponent(r.image)}" style="width:30px; height:30px; object-fit:cover; border-radius:5px; border:1px solid var(--line)">` : ""}<b>${esc(r.name)}</b></button>`, esc(r.category || "—"), esc(r.spec || "—"), r.unit_price == null ? "—" : NF(r.unit_price), r.shelf_days || "—", NF(r.safety_stock), NF(r.stock), chip(r.status)],
    hint: "제품명 클릭 = 생산일자별 재고(LOT)·생산/출고 이력 · 현재고 = 기초재고 + 생산 − 출고 − 폐기 (자동 계산)" },
  raw: { label: "원재료", cols: ["품목코드", "자재명", "규격", "단위", "개입수", "단가(원)", "안전재고", "소비일", "현재고", "재고일수", "최종 기록일", "상태"],
    row: r => [codeCell(r), `<button class="uselink" data-mhist="${r.id}">${esc(r.name)}</button>${tfChip(r)}`, esc(r.spec || "—"), esc(r.unit), r.pack_count ? NF(r.pack_count) : "—", r.unit_price == null ? "—" : NF(r.unit_price), NF(r.safety_stock), r.shelf_days || "—", stockCell(r), stockDaysCell(r), esc(r.stock_date || "—"), chip(r.status)],
    hint: "자재명 클릭 = 입·출고 이력 · 현재고 = 마지막 기록일의 실재고 · 재고일수 = 현재고 ÷ 최근 30일 일평균 사용량 · 개입수 = 개수 자재의 1개당 포장수(소모 = 생산수량 ÷ 개입수)" },
  sub: { label: "부재료", cols: ["품목코드", "자재명", "단위", "개입수", "단가(원)", "안전재고", "소비일", "현재고", "재고일수", "생산가능수량", "생산가능횟수", "최종 기록일", "상태"],
    row: r => {
      const canQty = r.prod_mult && r.stock != null ? r.stock * r.prod_mult : null;
      const canCnt = canQty != null && r.prod_per ? canQty / r.prod_per : null;
      return [codeCell(r), `<button class="uselink" data-mhist="${r.id}">${esc(r.name)}</button>${tfChip(r)}${+r.is_pallet === 1 ? ' <span class="chip cat" title="파렛트 — 파렛트·빵상자 관리·출고 행 파렛트·빵상자 칸에 나옴">🪵 파렛트</span>' : +r.is_pallet === 2 ? ' <span class="chip cat" title="빵상자 — 파렛트·빵상자 관리·출고 행 파렛트·빵상자 칸에 나옴">📦 빵상자</span>' : ""}`, esc(r.unit), r.pack_count ? NF(r.pack_count) : "—", NF(r.unit_price), NF(r.safety_stock), r.shelf_days || "—", stockCell(r), stockDaysCell(r),
        canQty != null ? NF(Math.round(canQty)) : '<span class="auto">환산 미설정</span>',
        canCnt != null ? `<span style="${canCnt < 3 ? "color:var(--warn); font-weight:700" : ""}">${NF(Math.round(canCnt * 10) / 10)}회</span>` : "—",
        esc(r.stock_date || "—"), chip(r.status)];
    },
    hint: "재고일수 = 현재고 ÷ 최근 30일 일평균 사용량 · 생산가능수량 = 현재고 × 단위당 수량 · 횟수 = 수량 ÷ 1회 소요량 (환산계수는 7/7 실사 엑셀에서 갱신됨)" },
  cons: { label: "소모품", cols: ["품목코드", "소모품명", "용도", "규격", "단위", "단가(원)", "안전재고", "현재고", "재고일수", "최종 기록일", "상태"],
    row: r => [codeCell(r), `<button class="uselink" data-mhist="${r.id}">${esc(r.name)}</button>${tfChip(r)}`,
      r.category ? `<span class="chip cat">${esc(r.category)}</span>` : "—", esc(r.spec || "—"), esc(r.unit || "—"),
      r.unit_price == null ? "—" : NF(r.unit_price), NF(r.safety_stock), stockCell(r), stockDaysCell(r), esc(r.stock_date || "—"), chip(r.status)],
    hint: "소모품 = 보루·스크래퍼·세제·장갑 등 · 입고는 일일 입력 > 원부자재 입고, 남은 수량은 재고 실사로 (사용량 자동 계산) · 안전재고를 넣으면 부족할 때 '발주 필요'에 뜨고 발주서도 쓸 수 있습니다 · 원료수불부·배합비·원가에는 들어가지 않습니다" },
  semi: { label: "반제품", cols: ["품목코드", "반제품명", "규격", "단위", "1배합당 생산량", "안전재고", "현재고", "레시피", "상태"],
    row: r => [codeCell(r), `<button class="uselink" data-mhist="${r.id}">${esc(r.name)}</button>`, esc(r.spec || "—"), esc(r.unit || "—"),
      r.batch_yield ? NF(r.batch_yield) + (r.unit || "") : "미등록", NF(r.safety_stock), NF(r.stock),
      `<button class="btn ghost sm" data-semirecipe="${r.id}">🧪 레시피</button>`, chip(r.status)],
    hint: "반제품명 클릭 = 레시피·생산·소비 이력 팝업 · [🧪 레시피]로 원재료 구성(1배합당)과 1배합당 생산량을 등록 · 빵 배합비엔 이 반제품을 자재처럼 넣으면 됩니다 (원재료 부족은 발주, 반제품 부족은 생산)" },
  partner: { label: "거래처", cols: ["거래처명", "유형", "사업자번호", "대표자", "전화", "모바일", "이메일", "담당자", "상태"],
    row: r => [`<button class="uselink" data-partnerhist="${r.id}">${esc(r.name)}</button>`, `<span class="chip cat">${esc(r.type)}</span>`, esc(r.biz_no || "—"), esc(r.ceo || "—"),
      esc(r.phone || "—"), esc(r.mobile || "—"), esc(r.email || "—"), esc(r.contact || "—"), chip(r.status)],
    hint: "거래처명 클릭 = 그 거래처로 나간 출고 이력(제품별 합계·날짜별 내역) · 중지 상태는 일일 입력 드롭다운에서 숨겨짐 · [ERP 가져오기]로 거래처등록(ESA001M) 엑셀 업로드" },
  staff: { label: "인원", cols: ["이름", "구분", "직책", "담당 공정", "시급(원)", "입사일", "퇴사일", "상태"],
    row: r => [B(r.name), esc(r.kind), esc(r.position || "—"), esc(r.process || "—"), r.wage == null ? "—" : NF(r.wage), esc(r.join_date || "—"), esc(r.leave_date || "—"), chip(r.status)],
    hint: "일일 입력의 투입 인원 선택 목록 · 노무비 계산 기준" },
  line: { label: "생산라인", cols: ["라인명", "공정", "정상가동(h/일)", "비고", "상태"],
    row: r => {
      // 소속 라인(parent_id) 기준 그룹 표시 — 대표 라인엔 공정 수, 소속 공정은 ↳ (이름 오타와 무관)
      const kids = (M.line || []).filter(l => +l.parent_id === r.id);
      const parent = r.parent_id ? (M.line || []).find(l => l.id === +r.parent_id) : null;
      const addBtn = ` <button class="btn ghost sm" data-addproc="${r.id}" style="font-size:11px; padding:1px 8px;"
        title="이 라인 아래에 공정을 추가합니다 (예: 배합 · 성형 · 포장)">＋ 공정</button>`;
      const nameCell = parent
        ? `<span class="auto" style="padding-left:14px" title="소속: ${esc(parent.name)}">↳ ${esc(r.name)}</span>`
        : (kids.length
          ? `${B(r.name)} <span class="chip cat" title="이 라인에 소속된 공정 ${kids.length}개 — 가동률·보고서는 한 라인으로 집계됩니다">공정 ${kids.length + 1}개 · 한 라인</span>`
          : B(r.name)) + addBtn;
      return [nameCell, esc(r.process || "—"), NF(r.std_hours), esc(r.note || "—"), chip(r.status)];
    },
    hint: "공정 행은 수정 팝업의 '소속 라인'으로 대표 라인에 연결 — 연결된 공정들은 가동률·보고서에서 한 물리 라인으로 집계됩니다" },
};
function B(s) { return `<b>${esc(s)}</b>`; }
function codeCell(r) { return `<span class="num" style="color:var(--muted); font-size:11.5px; letter-spacing:.3px;">${esc(r.code || "—")}</span>`; }
// ── 바코드(Code39) — 품목코드를 스캔 가능한 바코드로. 외부 라이브러리 없이 SVG 생성(오프라인/CSP 안전) ──
const _C39 = { "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn", "4": "nnnwwnnnw",
  "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw", "8": "wnnwnnwnn", "9": "nnwwnnwnn",
  "A": "wnnnnwnnw", "B": "nnwnnwnnw", "C": "wnwnnwnnn", "D": "nnnnwwnnw", "E": "wnnnwwnnn", "F": "nnwnwwnnn",
  "G": "nnnnnwwnw", "H": "wnnnnwwnn", "I": "nnwnnwwnn", "J": "nnnnwwwnn", "K": "wnnnnnnww", "L": "nnwnnnnww",
  "M": "wnwnnnnwn", "N": "nnnnwnnww", "O": "wnnnwnnwn", "P": "nnwnwnnwn", "Q": "nnnnnnwww", "R": "wnnnnnwwn",
  "S": "nnwnnnwwn", "T": "nnnnwnwwn", "U": "wwnnnnnnw", "V": "nwwnnnnnw", "W": "wwwnnnnnn", "X": "nwnnwnnnw",
  "Y": "wwnnwnnnn", "Z": "nwwnwnnnn", "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn",
  "*": "nwnnwnwnn" };
function code39Svg(text, h, unit) {
  h = h || 46; unit = unit || 2;
  const t = String(text || "").toUpperCase().replace(/[^0-9A-Z\-. ]/g, "");
  const seq = "*" + t + "*", quiet = unit * 8;
  let x = quiet, bars = "";
  for (const ch of seq) {
    const pat = _C39[ch]; if (!pat) continue;
    for (let i = 0; i < 9; i++) {
      const w = (pat[i] === "w" ? 3 : 1) * unit;
      if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w}" height="${h}"/>`;   // 짝수=바
      x += w;
    }
    x += unit;   // 문자 사이 좁은 공백
  }
  const total = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${h}" viewBox="0 0 ${total} ${h}" preserveAspectRatio="xMidYMid meet"><rect width="${total}" height="${h}" fill="#fff"/><g fill="#000">${bars}</g></svg>`;
}
// 현재 탭(완제품/원자재/부자재/반제품)의 품목들을 바코드 라벨 시트로 인쇄
function printBarcodeLabels() {
  const { list } = masterList();
  const items = (list || []).filter(r => (r.code || "").trim());
  if (!items.length) { toast("바코드를 만들 품목코드가 없습니다"); return; }
  const label = (MCOLS[mTab] || {}).label || "품목";
  const cells = items.map(r => `<div class="lbl">
      <div class="nm">${esc(r.name)}</div>
      ${code39Svg(r.code, 44, 2)}
      <div class="cd">${esc(r.code)}</div></div>`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>바코드 라벨 — ${esc(label)}</title>
    <style>
      body{font-family:'맑은 고딕',sans-serif; margin:10mm;}
      h2{font-size:15px; margin:0 0 8px;}
      .sheet{display:grid; grid-template-columns:repeat(3, 1fr); gap:6mm;}
      .lbl{border:1px solid #bbb; border-radius:6px; padding:6px 8px; text-align:center; break-inside:avoid;}
      .lbl .nm{font-size:12px; font-weight:700; margin-bottom:3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;}
      .lbl svg{max-width:100%; height:44px;}
      .lbl .cd{font-family:monospace; font-size:12px; letter-spacing:1px; margin-top:1px;}
      @media print{ .noprint{display:none;} }
    </style></head><body>
    <h2>🏷️ 바코드 라벨 — ${esc(label)} (${items.length}종) · Code39</h2>
    <div class="noprint" style="margin-bottom:8px;"><button onclick="window.print()" style="padding:6px 14px; font-size:14px;">🖨 인쇄</button> <span style="color:#777; font-size:12px;">스캐너로 읽으면 품목코드가 입력됩니다 (기준정보 검색창에 그대로 검색)</span></div>
    <div class="sheet">${cells}</div></body></html>`;
  const w = window.open("", "_blank");
  if (!w) { toast("팝업이 차단되었습니다 — 브라우저 팝업 허용 후 다시 시도하세요"); return; }
  w.document.write(html); w.document.close();
}
// ── 거래명세서(납품서) ────────────────────────────────────────────────
const INV = { data: null };
function loadInvoice() {
  const parts = (M.partner || []).filter(p => p.status !== "중지")
    .sort((a, b) => (pHasType(b, "판매처") - pHasType(a, "판매처")) || a.name.localeCompare(b.name, "ko"));
  $("invPartnerDl").innerHTML = parts.map(p => `<option value="${esc(p.name)}">`).join("");
  const t = todayISO();
  if (!$("invFrom").value) $("invFrom").value = t;   // 기본 = 오늘 하루 (기간으로 넓힐 수 있음)
  if (!$("invTo").value) $("invTo").value = $("invFrom").value;
  $("invCompanyBtn").style.display = ROLE === "admin" ? "" : "none";
  if (!INV.data) { $("invDoc").innerHTML = `<div class="auto" style="padding:22px;">거래처와 기간을 고른 뒤 <b>[조회]</b>를 누르세요.</div>`; $("invPrintBtn").style.display = "none"; }
}
function _invShift(n) {   // ◀ ▶ — 지금 기간 길이만큼 이동(하루면 하루, 한 주면 한 주) 후 거래처가 있으면 바로 조회
  const f = new Date(($("invFrom").value || todayISO()) + "T00:00:00");
  const t = new Date(($("invTo").value || $("invFrom").value || todayISO()) + "T00:00:00");
  const isMonth = f.getDate() === 1 && new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate() === t.getDate()
    && f.getMonth() === t.getMonth() && f.getFullYear() === t.getFullYear();
  if (isMonth) {   // 한 달 단위면 달 단위로
    const nf = new Date(f.getFullYear(), f.getMonth() + n, 1), nt = new Date(f.getFullYear(), f.getMonth() + n + 1, 0);
    $("invFrom").value = fmtISO(nf); $("invTo").value = fmtISO(nt);
  } else {
    const span = Math.max(1, Math.round((t - f) / 86400000) + 1);
    f.setDate(f.getDate() + n * span); t.setDate(t.getDate() + n * span);
    $("invFrom").value = fmtISO(f); $("invTo").value = fmtISO(t);
  }
  if ($("invPartner").value) invQuery();
}
if ($("invPrev")) { $("invPrev").onclick = () => _invShift(-1); $("invNext").onclick = () => _invShift(1); }
["invFrom", "invTo"].forEach(k => $(k).addEventListener("change", () => {
  if (k === "invFrom" && (!$("invTo").value || $("invTo").value < $("invFrom").value)) $("invTo").value = $("invFrom").value;
  if (k === "invTo" && $("invFrom").value > $("invTo").value) $("invFrom").value = $("invTo").value;
  if ($("invPartner").value) invQuery();
}));
async function invQuery() {
  if (!$("invFrom").value) $("invFrom").value = todayISO();
  if (!$("invTo").value || $("invTo").value < $("invFrom").value) $("invTo").value = $("invFrom").value;
  const nm = $("invPartner").value.trim();
  const p = (M.partner || []).find(x => x.name === nm);
  if (!p) { toast("거래처를 목록에서 검색·선택하세요"); return; }
  const pid = p.id;
  let d;
  try { d = await api(`/api/invoice?partner_id=${pid}&frm=${$("invFrom").value}&to=${$("invTo").value}&taxfree=${$("invTaxfree").checked ? 1 : 0}`); }
  catch (e) { return; }
  INV.data = d;
  $("invDoc").innerHTML = invoiceSheetHtml(d, $("invHideAmt").checked);
  $("invPrintBtn").style.display = "";   // 조회만 되면 항상 표시 (내역이 없어도 빈 명세서 인쇄 가능)
  if ($("invPrint2Btn")) $("invPrint2Btn").style.display = "";
}
// 금액 숨김 토글 — 이미 조회된 명세서면 즉시 다시 그림
if ($("invHideAmt")) $("invHideAmt").addEventListener("change", () => {
  if (INV.data) $("invDoc").innerHTML = invoiceSheetHtml(INV.data, $("invHideAmt").checked);
});
// 기간 빠른 선택 — 오늘/이번주(월~일)/이번달/올해 → 날짜 세팅 후 거래처가 있으면 바로 조회
function invSetRange(k) {
  const t = new Date(), fmt = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const y = t.getFullYear(), m = t.getMonth();
  let from, to;
  if (k === "today") { from = to = fmt(t); }
  else if (k === "prevweek") {   // 지난주 월~일
    const off = (t.getDay() + 6) % 7, mon = new Date(t); mon.setDate(t.getDate() - off - 7);
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6); from = fmt(mon); to = fmt(sun);
  } else if (k === "prevmonth") { from = fmt(new Date(y, m - 1, 1)); to = fmt(new Date(y, m, 0)); }
  else if (k === "week") {
    const off = (t.getDay() + 6) % 7, mon = new Date(t); mon.setDate(t.getDate() - off);
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6); from = fmt(mon); to = fmt(sun);
  } else if (k === "month") { from = fmt(new Date(y, m, 1)); to = fmt(new Date(y, m + 1, 0)); }
  else if (k === "year") { from = fmt(new Date(y, 0, 1)); to = fmt(new Date(y, 11, 31)); }
  $("invFrom").value = from; $("invTo").value = to;
  if ($("invPartner").value) invQuery();
}
document.querySelectorAll("#scr-invoice [data-invrange]").forEach(btn =>
  btn.addEventListener("click", () => invSetRange(btn.dataset.invrange)));
function invoiceSheetHtml(d, hideAmt) {
  const s = d.supplier || {}, b = d.buyer || {};
  const showAmt = !hideAmt;
  const items = d.items || [];
  const CB = "border:1px solid #333;";
  const LB = `${CB} background:#f7f7f2; padding:4px 6px; white-space:nowrap; font-size:11.5px; color:#333;`;
  const VB = `${CB} padding:4px 7px;`;
  // 정보 박스 — 라벨 폭 고정(colgroup)으로 좌우 표를 나란히 정렬
  const infoTable = (title, body) => `<table style="width:100%; border-collapse:collapse; font-size:12px; table-layout:fixed;">
    <colgroup><col style="width:74px;"><col></colgroup>
    <tr><td colspan="2" style="${CB} background:#eef1f6; font-weight:800; text-align:center; padding:4px;">${title}</td></tr>${body}</table>`;
  const buyerBox = infoTable("공급받는자",
    `<tr><td style="${LB}">상호</td><td style="${VB} font-weight:700;">${esc(b.name || "") || "—"}</td></tr>
     <tr><td style="${LB}">사업자번호</td><td style="${VB}">${esc(b.biz_no || "") || "—"}</td></tr>
     <tr><td style="${LB}">대표자</td><td style="${VB}">${esc(b.ceo || "") || "—"}</td></tr>
     <tr><td style="${LB}">전화</td><td style="${VB}">${esc(b.phone || b.mobile || "") || "—"}</td></tr>
     <tr><td style="${LB}">주소</td><td style="${VB}">${esc(b.address || "") || "—"}</td></tr>`);
  // 도장 자리 — 대표자 칸 오른쪽에 겹치는 (인) 원형
  const stampVB = `${VB} position:relative;`;
  const stamp = s.co_stamp
    ? `<img src="/image/${encodeURIComponent(s.co_stamp)}?v=${encodeURIComponent(s.co_stamp_ver || "")}" alt="(인)" style="position:absolute; right:6px; top:50%; transform:translateY(-50%); height:44px; width:44px; object-fit:contain; opacity:.92; mix-blend-mode:multiply; pointer-events:none;">`
    : `<span style="position:absolute; right:10px; top:50%; transform:translateY(-50%); width:32px; height:32px; border:1px dashed #c4c4c4; border-radius:50%; color:#cfcfcf; font-size:8.5px; text-align:center; line-height:32px;">(인)</span>`;
  const supBox = infoTable("공급자",
    `<tr><td style="${LB}">상호</td><td style="${VB} font-weight:700;">${esc(s.co_name || "") || "—"}</td></tr>
     <tr><td style="${LB}">사업자번호</td><td style="${VB}">${esc(s.co_bizno || "") || "—"}</td></tr>
     <tr><td style="${LB}">대표자</td><td style="${stampVB}">${esc(s.co_ceo || "") || "—"}${stamp}</td></tr>
     <tr><td style="${LB}">주소</td><td style="${VB}">${esc(s.co_addr || "") || "—"}</td></tr>
     <tr><td style="${LB}">업태/종목</td><td style="${VB}">${esc([s.co_type, s.co_item].filter(Boolean).join(" / ")) || "—"}</td></tr>`);
  const TD = "border:1px solid #333; padding:4px 6px; font-size:12px;";
  // 있는 열만 표시 — 규격/박스/소비기한은 값이 하나라도 있을 때만
  const anySpec = items.some(it => (it.spec || "").trim());
  const anyBox = items.some(it => it.boxes != null);
  const anyExp = items.some(it => (it.expiry || "").trim());
  const cols = [{ k: "no", t: "No", w: 30, a: "center" }, { k: "name", t: "품목", w: 0, a: "left" }];
  if (anySpec) cols.push({ k: "spec", t: "규격", w: 78, a: "center" });
  if (anyBox) cols.push({ k: "box", t: "박스", w: 66, a: "right" });
  cols.push({ k: "qty", t: "수량", w: 66, a: "right" });
  if (anyExp) cols.push({ k: "exp", t: "소비기한", w: 82, a: "center" });
  if (showAmt) { cols.push({ k: "price", t: "단가", w: 70, a: "right" }); cols.push({ k: "amount", t: "공급가액", w: 90, a: "right" }); }
  const ncol = cols.length;
  const cell = (c, it, no) => {
    const st = `${TD} text-align:${c.a};`;
    switch (c.k) {
      case "no": return `<td style="${st}">${no}</td>`;
      case "name": return `<td style="${st}">${esc(it.name)}${it.code ? ` <span style="color:#888; font-size:10px;">${esc(it.code)}</span>` : ""}</td>`;
      case "spec": return `<td style="${st}">${esc(it.spec || "")}</td>`;
      case "box": return `<td style="${st}">${it.boxes != null ? NF(it.boxes) + " BOX" : "—"}</td>`;
      case "qty": return `<td style="${st}">${NF(it.qty)}</td>`;
      case "exp": return `<td style="${st} white-space:nowrap;">${esc(it.expiry || "") || "—"}</td>`;
      case "price": return `<td style="${st}">${NF(it.price)}</td>`;
      case "amount": return `<td style="${st}">${NF(it.amount)}</td>`;
    }
  };
  // 날짜별 그룹 — 그날 출고된 품목만 한 묶음으로
  const groups = {};
  items.forEach(it => { (groups[it.date] = groups[it.date] || []).push(it); });
  const dates = Object.keys(groups).sort();
  let no = 0, body = "";
  for (const dt0 of dates) {
    body += `<tr><td style="${TD} background:#eef3ff; font-weight:800; text-align:left;" colspan="${ncol}">📅 ${esc(dt0)} (${dowOf(dt0)})</td></tr>`;
    for (const it of groups[dt0]) { no++; body += `<tr>${cols.map(c => cell(c, it, no)).join("")}</tr>`; }
  }
  if (!dates.length) body = `<tr><td style="${TD} text-align:center; color:#999;" colspan="${ncol}">이 기간 출고 내역이 없습니다</td></tr>`;
  const totQty = items.reduce((a, it) => a + (+it.qty || 0), 0);
  const totBox = items.reduce((a, it) => a + (+it.boxes || 0), 0);
  // 합계 행 — 요약 열(박스/수량/공급가액) 시작 전까지 '합계'로 병합
  const sumStart = cols.findIndex(c => c.k === "box" || c.k === "qty");
  let sumRow = `<td style="${TD} text-align:center; font-weight:700; background:#f7f7f2;" colspan="${sumStart}">합계</td>`;
  for (let i = sumStart; i < ncol; i++) {
    const c = cols[i], st = `${TD} text-align:${c.a}; font-weight:700;`;
    if (c.k === "box") sumRow += `<td style="${st}">${NF(totBox)} BOX</td>`;
    else if (c.k === "qty") sumRow += `<td style="${st}">${NF(totQty)}</td>`;
    else if (c.k === "amount") sumRow += `<td style="${st}">${NF(d.supply)}</td>`;
    else sumRow += `<td style="${TD} background:#f7f7f2;"></td>`;
  }
  let foot = `<tr>${sumRow}</tr>`;
  if (showAmt) {
    foot += `<tr><td style="${TD} text-align:center; font-weight:700; background:#f7f7f2;" colspan="${ncol - 1}">세액 (부가세)</td><td style="${TD} text-align:right;">${NF(d.tax)}</td></tr>`;
    foot += `<tr><td style="${TD} text-align:center; font-weight:800; background:#eef3ff;" colspan="${ncol - 1}">합계 금액</td><td style="${TD} text-align:right; font-weight:800; font-size:14px;">${NF(d.grand)}</td></tr>`;
  }
  const thead = cols.map(c => `<th style="${TD} background:#f0f0f0;${c.w ? ` width:${c.w}px;` : ""}">${c.t}</th>`).join("");
  return `<div id="invSheet" style="background:#fff; color:#111; max-width:820px; margin:0 auto; padding:6px;">
    <div style="text-align:center; font-size:22px; font-weight:800; letter-spacing:8px; margin:4px 0 2px;">거 래 명 세 서</div>
    <div style="text-align:center; font-size:12px; color:#555; margin-bottom:8px;">${d.from === d.to ? esc(d.from) + " (" + dowOf(d.from) + ")" : esc(d.from) + " ~ " + esc(d.to)}${d.taxfree ? " · 면세" : ""}${hideAmt ? " · 납품서(금액 생략)" : ""}</div>
    <div style="display:flex; gap:10px; margin-bottom:8px; align-items:flex-start;">
      <div style="flex:1;">${buyerBox}</div>
      <div style="flex:1;">${supBox}</div></div>
    <table style="width:100%; border-collapse:collapse; table-layout:fixed;">
      <thead><tr>${thead}</tr></thead>
      <tbody>${body}</tbody>
      <tfoot>${foot}</tfoot></table>
    <div style="text-align:right; font-size:11px; color:#888; margin-top:6px;">발행일 ${todayISO()} · ${esc(s.co_name || "")}</div>
  </div>`;
}
function invPrint(copies) {
  if (!INV.data) return;
  const w = window.open("", "_blank");
  if (!w) { toast("팝업이 차단되었습니다 — 팝업 허용 후 다시 시도하세요"); return; }
  const hide = $("invHideAmt").checked;
  const one = invoiceSheetHtml(INV.data, hide);
  // 2부: 같은 명세서를 '공급자 보관용 / 공급받는자 보관용'으로 위아래에 두고 가운데 절취선(가위) — 한 장에 인쇄
  const two = copies === 2;
  const sheet = two ? one.replace('id="invSheet"', 'class="invSheet"') : one;   // 2부일 땐 id 중복 방지
  const tag = t => `<div style="text-align:right; font-size:11px; color:#666; margin:0 0 -16px;">(${t})</div>`;
  const content = two
    ? `<div class="copy">${tag("공급자 보관용")}${sheet}</div>
       <div class="cut"><span>✂</span></div>
       <div class="copy">${tag("공급받는자 보관용")}${sheet}</div>`
    : one;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>거래명세서 ${esc((INV.data.buyer || {}).name || "")}</title>
    <style>
      body{font-family:'맑은 고딕',sans-serif; margin:10mm;}
      .copy .invSheet{padding:0;}
      .copy{page-break-inside:avoid; ${two ? "zoom:.86;" : ""}}
      .cut{border-top:1.5px dashed #888; margin:14px 0 12px; position:relative; height:0;}
      .cut span{position:absolute; left:14px; top:-11px; background:#fff; padding:0 6px; font-size:14px; color:#888;}
      @media print{ .noprint{display:none;} @page{size:A4 portrait; margin:8mm;} }
    </style></head>
    <body><div class="noprint" style="text-align:center; margin-bottom:10px;"><button onclick="window.print()" style="padding:6px 16px; font-size:14px;">🖨 인쇄</button></div>
    ${content}</body></html>`);
  w.document.close();
}
// 공급자(회사) 정보 편집
// 공급자(회사) 정보·도장이 바뀌면 열려 있는 거래명세서·발주서 보기를 바로 다시 그린다
function coInfoChanged() {
  if (INV.data) invQuery();
  if ($("poViewOverlay").classList.contains("on") && POVIEW.h) openPoView(POVIEW.h);
}
async function openInvCompany() {
  let d; try { d = await api("/api/company"); } catch (e) { d = {}; }
  let ov = $("invCoOverlay");
  if (!ov) {
    ov = document.createElement("div"); ov.className = "overlay"; ov.id = "invCoOverlay";
    ov.style.zIndex = "70";   // 발주서 보기(62) 위에서도 열리게
    ov.innerHTML = `<div class="modal" style="width:min(480px,95vw);">
      <h3 style="margin:0 0 4px;">🏢 공급자(회사) 정보</h3>
      <p class="hint">거래명세서 상단 '공급자' 칸에 표시됩니다.</p>
      <div id="invCoForm" style="display:flex; flex-direction:column; gap:8px;"></div>
      <div class="modal-foot"><button class="btn" id="invCoCancel">취소</button><button class="btn primary" id="invCoSave">저장</button></div></div>`;
    document.body.appendChild(ov);
    ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
    $("invCoCancel").onclick = () => ov.classList.remove("on");
    $("invCoSave").onclick = _invCoSave;
  }
  const F = [["co_name", "상호"], ["co_bizno", "사업자등록번호"], ["co_ceo", "대표자"], ["co_addr", "주소"], ["co_tel", "전화"], ["co_type", "업태"], ["co_item", "종목"]];
  $("invCoForm").innerHTML = F.map(([k, lbl]) => `<label style="font-size:13px;">${lbl}
    <input id="ic_${k}" class="inp" value="${esc(d[k] || "")}" style="width:100%; margin-top:2px;"></label>`).join("")
    + `<div style="font-size:13px; border-top:1px solid var(--line-soft); padding-top:8px; margin-top:2px;">대표 도장
        <div style="display:flex; align-items:center; gap:10px; margin-top:4px;">
          <div id="icStampBox" style="width:56px; height:56px; border:1px dashed #c4c4c4; border-radius:50%; display:flex; align-items:center; justify-content:center; color:#cfcfcf; font-size:10px; overflow:hidden; background:#fff;">${d.co_stamp ? `<img src="/image/${encodeURIComponent(d.co_stamp)}?v=${encodeURIComponent(d.co_stamp_ver || Date.now())}" style="width:100%; height:100%; object-fit:contain;">` : "(인)"}</div>
          <div style="display:flex; flex-direction:column; gap:4px;">
            <label class="btn ghost sm" style="cursor:pointer;">🖼 도장 이미지 등록<input type="file" id="icStampFile" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none;"></label>
            ${d.co_stamp ? `<button class="btn ghost sm" id="icStampDel" style="color:var(--crit);">도장 삭제</button>` : ""}
            <span class="auto" style="font-size:11px;">거래명세서 '대표자' 칸에 찍힙니다 · 배경 투명 png 권장 · 2MB 이하</span></div></div></div>`;
  $("icStampFile").onchange = async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); });
    try { await api("/api/company/stamp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: dataUrl }) }); }
    catch (err) { return; }
    toast("대표 도장을 등록했습니다"); openInvCompany(); coInfoChanged();
  };
  const del = $("icStampDel");
  if (del) del.onclick = async () => { if (!confirm("등록된 대표 도장을 삭제할까요?")) return; try { await api("/api/company/stamp", { method: "DELETE" }); } catch (err) { return; } toast("도장을 삭제했습니다"); openInvCompany(); coInfoChanged(); };
  ov.classList.add("on");
}
async function _invCoSave() {
  const F = ["co_name", "co_bizno", "co_ceo", "co_addr", "co_tel", "co_type", "co_item"];
  const body = {}; F.forEach(k => body[k] = ($("ic_" + k) || {}).value || "");
  try { await api("/api/company", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch (e) { return; }
  $("invCoOverlay").classList.remove("on"); toast("공급자 정보를 저장했습니다 — 거래명세서·발주서에 함께 적용됩니다");
  coInfoChanged();
}
{ const on2 = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on2("invLoad", invQuery); on2("invPrintBtn", () => invPrint(1)); on2("invPrint2Btn", () => invPrint(2)); on2("invCompanyBtn", openInvCompany); }
// ── 미수금·수금 ────────────────────────────────────────────────────────
const RECV = { data: null };
async function loadReceivables() {
  let d; try { d = await api("/api/receivables"); } catch (e) { return; }
  RECV.data = d;
  const t = d.total || { sales: 0, receipt: 0, balance: 0 };
  const card = (lbl, v, color) => `<div class="kpi" style="min-width:150px;"><div class="lbl">${lbl}</div><div class="val num" style="color:${color || ""}">₩${NF(v)}</div></div>`;
  $("recvSummary").innerHTML = card("매출 누계", t.sales) + card("수금 누계", t.receipt, "var(--ok)")
    + card("미수 잔액", t.balance, t.balance > 0 ? "var(--crit)" : "var(--muted)");
  $("recvBody").innerHTML = (d.rows || []).map(r => `<tr>
    <td><button class="uselink" data-recvp="${r.partner_id}"><b>${esc(r.name)}</b></button></td>
    <td class="r">${NF(r.sales)}</td>
    <td class="r">${NF(r.receipt)}</td>
    <td class="r" style="font-weight:800; color:${r.balance > 0 ? "var(--crit)" : r.balance < 0 ? "var(--ok)" : "var(--muted)"}">${NF(r.balance)}</td>
    <td class="r">${ROLE === "admin" ? `<button class="btn ghost sm" data-recvadd="${r.partner_id}">＋수금</button>` : ""}</td></tr>`).join("")
    || `<tr><td colspan="5" class="auto" style="padding:16px; text-align:center;">출고·수금 내역이 없습니다</td></tr>`;
}
$("recvBody").addEventListener("click", e => {
  const p = e.target.closest("[data-recvp]"); if (p) { openRecvLedger(+p.dataset.recvp); return; }
  const a = e.target.closest("[data-recvadd]"); if (a) { openRecvLedger(+a.dataset.recvadd, true); return; }
});
$("recvReload").onclick = loadReceivables;
function _recvEnsureDom() {
  if ($("recvLedgerOverlay")) return;
  const ov = document.createElement("div"); ov.className = "overlay"; ov.id = "recvLedgerOverlay";
  ov.innerHTML = `<div class="modal" style="width:min(720px,96vw);">
    <h3 style="margin:0 0 8px;" id="recvLedgerTitle">미수 원장</h3>
    <div id="recvLedgerBody" style="max-height:50vh; overflow:auto;"></div>
    <div id="recvAddForm" style="display:none; border-top:1px solid var(--line); margin-top:10px; padding-top:10px;">
      <div style="font-weight:700; font-size:13px; margin-bottom:6px;">＋ 수금 입력</div>
      <input type="hidden" id="recvAddPid">
      <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
        <input type="date" id="recvAddDate" class="inp sm">
        <input id="recvAddAmt" class="inp sm num" inputmode="numeric" placeholder="수금액(원)" style="width:130px;">
        <input id="recvAddMethod" class="inp sm" list="recvMethodDl" placeholder="방법" style="width:120px;">
        <input id="recvAddNote" class="inp sm" placeholder="비고" style="flex:1 1 120px;">
        <button class="btn primary sm" id="recvAddBtn">저장</button></div>
      <datalist id="recvMethodDl"><option value="계좌이체"></option><option value="현금"></option><option value="카드"></option><option value="어음"></option></datalist></div>
    <div class="modal-foot"><button class="btn" id="recvLedgerClose">닫기</button></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("recvLedgerClose").onclick = () => ov.classList.remove("on");
  $("recvAddBtn").onclick = _recvAdd;
  $("recvLedgerBody").addEventListener("click", async e => {
    const del = e.target.closest("[data-recvdel]"); if (!del) return;
    if (!confirm("이 수금 기록을 삭제할까요?")) return;
    try { await api("/api/receipt/" + del.dataset.recvdel, { method: "DELETE" }); } catch (e2) { return; }
    openRecvLedger(+$("recvAddPid").value); loadReceivables();
  });
}
async function openRecvLedger(pid, focusAdd) {
  _recvEnsureDom();
  $("recvLedgerBody").innerHTML = `<div class="auto" style="padding:16px;">불러오는 중…</div>`;
  $("recvLedgerOverlay").classList.add("on");
  let d; try { d = await api("/api/receivable/" + pid); } catch (e) { return; }
  $("recvLedgerTitle").innerHTML = `${esc(d.name)} — 미수 잔액 <span style="color:${d.balance > 0 ? "var(--crit)" : "var(--muted)"}">₩${NF(d.balance)}</span>`;
  const rows = (d.events || []).map(e => `<tr style="border-bottom:1px solid var(--line-soft);">
    <td style="padding:3px 6px; white-space:nowrap;">${esc(e.date)}</td>
    <td style="padding:3px 6px; text-align:center;"><span class="chip ${e.type === "수금" ? "ok" : "cat"}" style="font-size:10px;">${e.type}</span></td>
    <td class="r" style="padding:3px 6px;">${e.sales ? NF(e.sales) : ""}</td>
    <td class="r" style="padding:3px 6px; color:var(--ok)">${e.receipt ? NF(e.receipt) : ""}</td>
    <td class="r" style="padding:3px 6px; font-weight:700; color:${e.balance > 0 ? "var(--crit)" : ""}">${NF(e.balance)}</td>
    <td style="padding:3px 6px; color:var(--muted); font-size:11px;">${esc([e.method, e.note].filter(Boolean).join(" · "))}${e.type === "수금" && ROLE === "admin" ? ` <button class="uselink" data-recvdel="${e.id}" style="color:var(--crit)">삭제</button>` : ""}</td></tr>`).join("")
    || `<tr><td colspan="6" class="auto" style="padding:14px; text-align:center;">내역이 없습니다</td></tr>`;
  $("recvLedgerBody").innerHTML = `<table style="width:100%; border-collapse:collapse; font-size:12.5px;">
    <thead><tr style="color:var(--muted); border-bottom:1px solid var(--line-soft);"><th style="text-align:left; padding:3px 6px;">일자</th><th>구분</th><th class="r">매출</th><th class="r">수금</th><th class="r">잔액</th><th style="text-align:left; padding:3px 6px;">비고</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
  $("recvAddForm").style.display = ROLE === "admin" ? "" : "none";
  $("recvAddPid").value = pid;
  if (!$("recvAddDate").value) $("recvAddDate").value = todayISO();
  if (focusAdd) setTimeout(() => { const a = $("recvAddAmt"); if (a) a.focus(); }, 120);
}
async function _recvAdd() {
  const body = { partner_id: +$("recvAddPid").value, date: $("recvAddDate").value,
    amount: Number(($("recvAddAmt").value || "").replace(/,/g, "")), method: $("recvAddMethod").value, note: $("recvAddNote").value };
  if (!(body.amount > 0)) { toast("수금액을 입력하세요"); return; }
  try { await api("/api/receipt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch (e) { return; }
  $("recvAddAmt").value = ""; $("recvAddNote").value = "";
  toast("수금이 저장되었습니다");
  openRecvLedger(body.partner_id); loadReceivables();
}
// ── 매출 통계 ──────────────────────────────────────────────────────────
const SREP = { data: null, tab: "partner" };
function loadSalesRep() {
  const t = todayISO();
  if (!$("srFrom").value) $("srFrom").value = t.slice(0, 4) + "-01-01";
  if (!$("srTo").value) $("srTo").value = t;
  if (!SREP.data) srQuery();
}
async function srQuery() {
  QPMARK.sr?.();
  let d; try { d = await api(`/api/salesreport?frm=${$("srFrom").value}&to=${$("srTo").value}`); } catch (e) { return; }
  SREP.data = d;
  renderSalesRep();
}
function renderSalesRep() {
  const d = SREP.data; if (!d) return;
  $("srSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)} · 총 매출 <span style="color:var(--ok)">₩${NF(d.total.amount)}</span> · 수량 ${NF(d.total.qty)}`;
  const tab = SREP.tab;
  const tot = d.total.amount || 1;
  if (tab === "partner" || tab === "product") {
    const arr = tab === "partner" ? d.by_partner : d.by_product;
    $("srHead").innerHTML = `<tr><th>${tab === "partner" ? "거래처" : "제품"}</th><th class="r">수량</th><th class="r">매출액(원)</th><th class="r">비중</th></tr>`;
    $("srepBody").innerHTML = arr.map(r => `<tr>
      <td>${tab === "product" && r.code ? `<span class="num auto" style="font-size:10.5px;">${esc(r.code)}</span> ` : ""}<b>${esc(r.name)}</b></td>
      <td class="r">${NF(r.qty)}</td><td class="r" style="font-weight:700;">${NF(r.amount)}</td>
      <td class="r auto">${(r.amount / tot * 100).toFixed(1)}%</td></tr>`).join("")
      || `<tr><td colspan="4" class="auto" style="padding:16px; text-align:center;">기간 내 매출이 없습니다</td></tr>`;
  } else {
    $("srHead").innerHTML = `<tr><th>월</th><th class="r">수량</th><th class="r">매출액(원)</th></tr>`;
    $("srepBody").innerHTML = d.by_month.map(r => `<tr>
      <td><b>${esc(r.month)}</b></td><td class="r">${NF(r.qty)}</td><td class="r" style="font-weight:700;">${NF(r.amount)}</td></tr>`).join("")
      || `<tr><td colspan="3" class="auto" style="padding:16px; text-align:center;">기간 내 매출이 없습니다</td></tr>`;
  }
}
$("srTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-srtab]"); if (!b) return;
  SREP.tab = b.dataset.srtab;
  [...$("srTabs").children].forEach(x => x.classList.toggle("on", x === b));
  renderSalesRep();
});
$("srLoad").onclick = srQuery;
$("srCsv").onclick = () => tableToCsv($("srHead"), $("srepBody"), csvName("매출통계_" + SREP.tab, todayISO()));
// ── 매입 통계 ──────────────────────────────────────────────────────────
const PREP = { data: null, tab: "detail" };
function loadPurchRep() {
  const t = todayISO();
  if (!$("prFrom").value) $("prFrom").value = t.slice(0, 4) + "-01-01";
  if (!$("prTo").value) $("prTo").value = t;
  if (!PREP.data) prQuery();
}
async function prQuery() {
  QPMARK.pr?.();
  let d; try { d = await api(`/api/purchasereport?frm=${$("prFrom").value}&to=${$("prTo").value}`); } catch (e) { return; }
  PREP.data = d; renderPurchRep();
}
// 일자별 상세 필터 — 거래처·품목 입력값으로 거른다(부분 일치)
function _prFiltered(d) {
  const pq = ($("prPartner").value || "").trim(), mq = ($("prMat").value || "").trim();
  return (d.detail || []).filter(r => (!pq || (r.partner || "").includes(pq)) && (!mq || (r.name || "").includes(mq) || (r.code || "").includes(mq)));
}
function renderPurchRep() {
  const d = PREP.data; if (!d) return;
  // 필터 목록(거래처·품목)은 조회된 기간의 상세에서
  const parts = [...new Set((d.detail || []).map(r => r.partner))].sort((a, b) => a.localeCompare(b, "ko"));
  const mats = [...new Set((d.detail || []).map(r => r.name))].sort((a, b) => a.localeCompare(b, "ko"));
  $("prPartnerDl").innerHTML = parts.map(p => `<option value="${esc(p)}">`).join("");
  $("prMatDl").innerHTML = mats.map(p => `<option value="${esc(p)}">`).join("");
  const tab = PREP.tab, tot = d.total.amount || 1;
  $("prFilters").style.display = (tab === "detail" || tab === "material") ? "" : "none";
  if (tab === "material") {   // 자재별 — 자재마다 소계 줄 + 그 아래 일자별 내역 (거래처·품목 필터 적용)
    const list = _prFiltered(d);
    const byMat = new Map();
    list.forEach(r => { const k = r.material_id; if (!byMat.has(k)) byMat.set(k, { code: r.code, name: r.name, spec: r.spec, unit: r.unit, rows: [], qty: 0, amount: 0, vat: 0 }); const g = byMat.get(k); g.rows.push(r); g.qty += r.qty; g.amount += r.amount; g.vat += r.vat; });
    const groups = [...byMat.values()].sort((a, b) => b.amount - a.amount);
    const sumA = groups.reduce((a, g) => a + g.amount, 0), sumV = groups.reduce((a, g) => a + g.vat, 0);
    const filt = [$("prPartner").value.trim() && "거래처 '" + $("prPartner").value.trim() + "'", $("prMat").value.trim() && "품목 '" + $("prMat").value.trim() + "'"].filter(Boolean).join(" · ");
    $("prSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)}${filt ? " · " + esc(filt) : ""} · 자재 ${groups.length}종 · ${list.length}건 · 공급가액 <span style="color:var(--crit)">₩${NF(sumA)}</span> · 부가세 ₩${NF(sumV)} · 합계 <b>₩${NF(sumA + sumV)}</b>`;
    $("prHead").innerHTML = `<tr><th>자재 / 일자</th><th>소비기한</th><th class="r">수량</th><th class="r">단가</th><th class="r">공급가액</th><th class="r">부가세</th><th class="r">합계</th><th>거래처명</th><th class="r">비중</th></tr>`;
    $("prBody").innerHTML = groups.map(g => `<tr style="background:var(--bg); font-weight:800; border-top:2px solid var(--line);">
        <td>${g.code ? `<span class="num auto" style="font-size:10.5px; font-weight:500;">${esc(g.code)}</span> ` : ""}${esc(g.name)}${g.spec ? ` <span class="auto" style="font-weight:500;">[${esc(g.spec)}]</span>` : ""} <span class="auto" style="font-weight:500;">${g.rows.length}건</span></td>
        <td></td><td class="r">${NF(Math.round(g.qty * 1000) / 1000)}${g.unit ? " " + esc(g.unit) : ""}</td><td></td>
        <td class="r">${NF(g.amount)}</td><td class="r">${g.vat ? NF(g.vat) : "—"}</td><td class="r">${NF(g.amount + g.vat)}</td><td></td>
        <td class="r auto" style="font-weight:500;">${sumA ? (g.amount / sumA * 100).toFixed(1) : "0.0"}%</td></tr>`
      + g.rows.map(r => `<tr>
        <td class="num" style="padding-left:22px; color:var(--muted);">${esc(r.date)} (${dowOf(r.date)})</td>
        <td class="num" style="white-space:nowrap;">${esc(r.expiry || "")}</td>
        <td class="r">${NF(r.qty)}${r.unit ? " " + esc(r.unit) : ""}</td>
        <td class="r"${r.has_price ? "" : ' title="입고 단가 미입력 — 기준 단가로 계산" style="color:var(--muted);"'}>${NF(r.price)}</td>
        <td class="r">${NF(r.amount)}</td><td class="r auto">${r.vat ? NF(r.vat) : "—"}</td><td class="r">${NF(r.sum)}</td>
        <td>${esc(r.partner)}</td><td></td></tr>`).join("")).join("")
      + (groups.length ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="4">합계 ${groups.length}종 · ${list.length}건</td><td class="r">${NF(sumA)}</td><td class="r">${NF(sumV)}</td><td class="r">${NF(sumA + sumV)}</td><td></td><td></td></tr>`
                       : `<tr><td colspan="9" class="auto" style="padding:16px; text-align:center;">조건에 맞는 매입(입고)이 없습니다</td></tr>`);
    return;
  }
  if (tab === "detail") {
    const list = _prFiltered(d);
    const sumQ = list.reduce((a, r) => a + r.qty, 0), sumA = list.reduce((a, r) => a + r.amount, 0), sumV = list.reduce((a, r) => a + r.vat, 0);
    const filt = [$("prPartner").value.trim() && "거래처 '" + $("prPartner").value.trim() + "'", $("prMat").value.trim() && "품목 '" + $("prMat").value.trim() + "'"].filter(Boolean).join(" · ");
    $("prSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)}${filt ? " · " + esc(filt) : ""} · ${list.length}건 · 공급가액 <span style="color:var(--crit)">₩${NF(sumA)}</span> · 부가세 ₩${NF(sumV)} · 합계 <b>₩${NF(sumA + sumV)}</b>`;
    $("prHead").innerHTML = `<tr><th>일자</th><th>품목명(규격)</th><th>소비기한</th><th class="r">수량</th><th class="r">단가</th><th class="r">공급가액</th><th class="r">부가세</th><th class="r">합계</th><th>거래처명</th></tr>`;
    let prevDate = "";
    $("prBody").innerHTML = list.map(r => {
      const first = r.date !== prevDate; prevDate = r.date;
      return `<tr${first ? ' style="border-top:2px solid var(--line);"' : ""}>
      <td class="num" style="white-space:nowrap;${first ? "" : " color:var(--faint);"}">${esc(r.date)}</td>
      <td>${r.code ? `<span class="num auto" style="font-size:10.5px;">${esc(r.code)}</span> ` : ""}<b>${esc(r.name)}</b>${r.spec ? ` <span class="auto">[${esc(r.spec)}]</span>` : ""}</td>
      <td class="num" style="white-space:nowrap;">${esc(r.expiry || "")}</td>
      <td class="r">${NF(r.qty)}${r.unit ? " " + esc(r.unit) : ""}</td>
      <td class="r"${r.has_price ? "" : ' title="입고 단가 미입력 — 기준 단가로 계산" style="color:var(--muted);"'}>${NF(r.price)}</td>
      <td class="r" style="font-weight:700;">${NF(r.amount)}</td>
      <td class="r auto">${r.vat ? NF(r.vat) : "—"}</td>
      <td class="r" style="font-weight:700;">${NF(r.sum)}</td>
      <td>${esc(r.partner)}</td></tr>`; }).join("")
      + (list.length ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="3">합계 ${list.length}건</td><td class="r">${NF(sumQ)}</td><td></td><td class="r">${NF(sumA)}</td><td class="r">${NF(sumV)}</td><td class="r">${NF(sumA + sumV)}</td><td></td></tr>`
                     : `<tr><td colspan="9" class="auto" style="padding:16px; text-align:center;">조건에 맞는 매입(입고)이 없습니다</td></tr>`);
    return;
  }
  $("prSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)} · 총 매입 <span style="color:var(--crit)">₩${NF(d.total.amount)}</span>`;
  if (tab === "partner") {
    const arr = d.by_partner;
    $("prHead").innerHTML = `<tr><th>${tab === "partner" ? "거래처" : "자재"}</th><th class="r">수량</th><th class="r">매입액(원)</th><th class="r">비중</th></tr>`;
    $("prBody").innerHTML = arr.map(r => `<tr>
      <td>${tab === "material" && r.code ? `<span class="num auto" style="font-size:10.5px;">${esc(r.code)}</span> ` : ""}<b>${esc(r.name)}</b></td>
      <td class="r">${NF(r.qty)}${tab === "material" && r.unit ? " " + esc(r.unit) : ""}</td><td class="r" style="font-weight:700;">${NF(r.amount)}</td>
      <td class="r auto">${(r.amount / tot * 100).toFixed(1)}%</td></tr>`).join("")
      || `<tr><td colspan="4" class="auto" style="padding:16px; text-align:center;">기간 내 매입(입고)이 없습니다</td></tr>`;
  } else {
    $("prHead").innerHTML = `<tr><th>월</th><th class="r">매입액(원)</th></tr>`;
    $("prBody").innerHTML = d.by_month.map(r => `<tr><td><b>${esc(r.month)}</b></td><td class="r" style="font-weight:700;">${NF(r.amount)}</td></tr>`).join("")
      || `<tr><td colspan="2" class="auto" style="padding:16px; text-align:center;">기간 내 매입이 없습니다</td></tr>`;
  }
}
$("prTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-prtab]"); if (!b) return;
  PREP.tab = b.dataset.prtab;
  [...$("prTabs").children].forEach(x => x.classList.toggle("on", x === b));
  renderPurchRep();
});
$("prLoad").onclick = prQuery;
["prPartner", "prMat"].forEach(id => { const el = $(id); if (el) { el.addEventListener("input", renderPurchRep); el.addEventListener("change", renderPurchRep); } });
if ($("prClear")) $("prClear").onclick = () => { $("prPartner").value = ""; $("prMat").value = ""; renderPurchRep(); };
$("prCsv").onclick = () => tableToCsv($("prHead"), $("prBody"), csvName("매입통계_" + PREP.tab, todayISO()));
// ── 운송 현황 — 일일 입력 운송비 기록 조회 (1행 = 운송 1회) ──────────────
const FREP = { data: null, tab: "detail" };
const frCarrierName = r => r.carrier_name || (COURIERS.find(x => x[0] === r.courier) || [])[1] || "운송회사 미지정";
function loadFreightRep() {
  if (!$("frFrom").value || !$("frTo").value) { const [f, t] = quickPeriod("this"); $("frFrom").value = f; $("frTo").value = t; }
  frQuery();   // 일일 입력에서 방금 저장한 기록도 보이도록 들어올 때마다 다시 조회
}
async function frQuery() {
  QPMARK.fr?.();
  let d; try { d = await api(`/api/freightreport?frm=${$("frFrom").value}&to=${$("frTo").value}`); } catch (e) { return; }
  FREP.data = d; renderFreightRep();
}
function renderFreightRep() {
  const d = FREP.data; if (!d) return;
  const dests = r => r.dest || "도착지 미입력";
  $("frCarrierDl").innerHTML = [...new Set(d.rows.map(frCarrierName))].sort((a, b) => a.localeCompare(b, "ko")).map(x => `<option value="${esc(x)}">`).join("");
  $("frDestDl").innerHTML = [...new Set(d.rows.map(dests))].sort((a, b) => a.localeCompare(b, "ko")).map(x => `<option value="${esc(x)}">`).join("");
  const cq = $("frCarrier").value.trim(), dq = $("frDest").value.trim();
  const list = d.rows.filter(r => (!cq || frCarrierName(r).includes(cq)) && (!dq || dests(r).includes(dq)));
  const cost = r => (Number(r.cost) || 0) + (Number(r.vat) || 0);   // 부가세 포함 금액
  const sum = list.reduce((a, r) => a + cost(r), 0), vsum = list.reduce((a, r) => a + (Number(r.vat) || 0), 0);
  const days = new Set(list.map(r => r.date)).size;
  const filt = [cq && `운송회사 '${esc(cq)}'`, dq && `도착지 '${esc(dq)}'`].filter(Boolean).join(" · ");
  $("frSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)}${filt ? " · " + filt : ""} · 운송 <span style="color:#1f5fd6">${NF(list.length)}회</span> (${NF(days)}일) · 비용 합계 <b>₩${NF(sum)}</b>${vsum ? ` <span class="auto">(부가세 ${NF(vsum)} 포함)</span>` : ""}${list.length ? ` · 회당 평균 ₩${NF(Math.round(sum / list.length))}` : ""}`;
  const empty = n => `<tr><td colspan="${n}" class="auto" style="padding:16px; text-align:center;">조건에 맞는 운송 기록이 없습니다 — 일일 입력 › 운송비에서 입력합니다</td></tr>`;
  if (FREP.tab === "detail") {
    $("frHead").innerHTML = `<tr><th>일자</th><th>구분</th><th>출발지</th><th>도착지</th><th>운송회사</th><th>차량·톤수</th><th>운송장</th><th class="r">공급가</th><th class="r">부가세</th><th class="r">합계(원)</th><th>결제</th><th>비고</th></tr>`;
    let prev = "";
    $("frBody").innerHTML = list.map(r => {
      const first = r.date !== prev; prev = r.date;
      const url = freightTrackUrl(r);
      return `<tr${first ? ' style="border-top:2px solid var(--line);"' : ""}>
        <td style="white-space:nowrap;"><button class="uselink num" data-frday="${esc(r.date)}" title="클릭하면 이 날짜의 일일 입력으로 이동합니다"${first ? "" : ' style="color:var(--faint);"'}>${esc(r.date)}</button></td>
        <td>${esc(r.kind || "—")}</td><td>${esc(r.origin || "—")}</td><td><b>${esc(r.dest || "—")}</b></td><td>${esc(frCarrierName(r))}</td><td>${esc(r.vehicle || "—")}</td>
        <td style="white-space:nowrap;">${esc(r.waybill || "—")}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener" title="배송조회" style="text-decoration:none;">🔍</a>` : ""}</td>
        <td class="r">${Number(r.cost) ? NF(r.cost) : "—"}</td><td class="r auto">${Number(r.vat) ? NF(r.vat) : "—"}</td>
        <td class="r" style="font-weight:700;">${cost(r) ? NF(cost(r)) : "—"}</td><td>${esc(r.pay || "—")}</td><td class="auto">${esc(r.note || "")}</td></tr>`; }).join("")
      + (list.length ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="7">합계 ${NF(list.length)}회</td><td class="r">${NF(sum - vsum)}</td><td class="r">${NF(vsum)}</td><td class="r">${NF(sum)}</td><td colspan="2"></td></tr>` : empty(12));
    return;
  }
  // 묶음 탭 — 운송회사별·도착지별·월별 (횟수·비용·회당 평균·비중)
  const keyOf = { carrier: frCarrierName, dest: dests, month: r => r.date.slice(0, 7) }[FREP.tab];
  const label = { carrier: "운송회사", dest: "도착지", month: "월" }[FREP.tab];
  const g = new Map();
  list.forEach(r => { const k = keyOf(r); if (!g.has(k)) g.set(k, { k, n: 0, cost: 0, days: new Set(), last: "", monthly: 0 });
    const x = g.get(k); x.n++; x.cost += cost(r); x.days.add(r.date); if (r.date > x.last) x.last = r.date; if (r.pay === "월정산") x.monthly += cost(r); });
  const arr = [...g.values()].sort(FREP.tab === "month" ? (a, b) => a.k.localeCompare(b.k) : (a, b) => b.n - a.n || b.cost - a.cost);
  const canPick = FREP.tab !== "month";
  $("frHead").innerHTML = `<tr><th>${label}</th><th class="r">횟수</th><th class="r">운송 일수</th><th class="r">비용(원·부가세 포함)</th><th class="r">회당 평균</th><th class="r">월정산 금액</th><th class="r">비중</th><th>마지막 운송일</th></tr>`;
  $("frBody").innerHTML = arr.map(x => `<tr>
      <td>${canPick ? `<button class="uselink" data-frpick="${esc(x.k)}" title="클릭하면 이 ${label}의 일자별 내역을 봅니다" style="font-weight:700;">${esc(x.k)}</button>` : `<b>${esc(x.k)}</b>`}</td>
      <td class="r" style="font-weight:800;">${NF(x.n)}회</td><td class="r">${NF(x.days.size)}일</td><td class="r" style="font-weight:700;">${NF(x.cost)}</td>
      <td class="r">${NF(Math.round(x.cost / x.n))}</td><td class="r auto">${x.monthly ? NF(x.monthly) : "—"}</td>
      <td class="r auto">${sum ? (x.cost / sum * 100).toFixed(1) : "0.0"}%</td><td>${esc(x.last)}</td></tr>`).join("")
    + (arr.length ? `<tr style="background:var(--bg); font-weight:800;"><td>합계</td><td class="r">${NF(list.length)}회</td><td class="r">${NF(days)}일</td><td class="r">${NF(sum)}</td><td class="r">${list.length ? NF(Math.round(sum / list.length)) : "—"}</td><td class="r">${NF(list.reduce((a, r) => a + (r.pay === "월정산" ? cost(r) : 0), 0))}</td><td></td><td></td></tr>` : empty(8));
}
$("frTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-frtab]"); if (!b) return;
  FREP.tab = b.dataset.frtab;
  [...$("frTabs").children].forEach(x => x.classList.toggle("on", x === b));
  renderFreightRep();
});
$("frBody").addEventListener("click", e => {
  const day = e.target.closest("[data-frday]");
  if (day) { gotoEntry(day.dataset.frday); return; }
  const p = e.target.closest("[data-frpick]"); if (!p) return;
  $(FREP.tab === "carrier" ? "frCarrier" : "frDest").value = p.dataset.frpick;
  document.querySelector('#frTabs [data-frtab="detail"]').click();
});
$("frLoad").onclick = frQuery;
["frCarrier", "frDest"].forEach(id => $(id).addEventListener("input", renderFreightRep));
$("frClear").onclick = () => { $("frCarrier").value = ""; $("frDest").value = ""; renderFreightRep(); };
$("frCsv").onclick = () => tableToCsv($("frHead"), $("frBody"), csvName("운송현황_" + FREP.tab, $("frFrom").value + "_" + $("frTo").value));
// ── 기간 빠른 선택 (손익 요약·매출 통계·매입 통계 공용) — 이번 달 / 전월 / 올해 → 날짜 채우고 바로 조회 ──
function quickPeriod(q) {
  const t = todayISO(), y = +t.slice(0, 4), m = +t.slice(5, 7);
  const p2 = n => String(n).padStart(2, "0");
  if (q === "this") return [`${y}-${p2(m)}-01`, t];
  if (q === "year") return [`${y}-01-01`, t];
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;   // 전월 = 지난달 1일 ~ 말일
  return [`${py}-${p2(pm)}-01`, `${py}-${p2(pm)}-${p2(new Date(py, pm, 0).getDate())}`];
}
const QPMARK = {};   // 화면별 표시 갱신 함수 — 조회할 때 불러 현재 기간 버튼을 켠다
document.querySelectorAll("[data-qper]").forEach(box => {
  const k = box.dataset.qper;
  const mark = () => {   // 지금 날짜가 어느 빠른 기간과 같은지 표시
    box.querySelectorAll("[data-q]").forEach(b => {
      const [f, to] = quickPeriod(b.dataset.q);
      b.classList.toggle("on", $(k + "From").value === f && $(k + "To").value === to);
    });
  };
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-q]"); if (!b) return;
    const [f, to] = quickPeriod(b.dataset.q);
    $(k + "From").value = f; $(k + "To").value = to;
    mark(); $(k + "Load").click();
  });
  [k + "From", k + "To"].forEach(id => $(id).addEventListener("change", mark));
  QPMARK[k] = mark;
});
// ── 손익 요약 ──────────────────────────────────────────────────────────
const PNL = { data: null };
function loadPnl() {
  const t = todayISO();
  if (!$("pnlFrom").value) $("pnlFrom").value = t.slice(0, 4) + "-01-01";
  if (!$("pnlTo").value) $("pnlTo").value = t;
  if (!PNL.data) pnlQuery();
}
async function pnlQuery() {
  QPMARK.pnl?.();
  let d; try { d = await api(`/api/pnl?frm=${$("pnlFrom").value}&to=${$("pnlTo").value}`); } catch (e) { return; }
  PNL.data = d; renderPnl();
}
function renderPnl() {
  const d = PNL.data; if (!d) return;
  const t = d.total;
  const card = (lbl, v, color) => v == null ? "" : `<div class="kpi" style="min-width:150px;"><div class="lbl">${lbl}</div><div class="val num" style="color:${color || ""}">₩${NF(v)}</div></div>`;
  $("pnlCards").innerHTML = card("매출", t.sales) + card("매입", t.buy, "var(--crit)") + card("노무비", t.labor, "var(--crit)")
    + card("간이 이익", t.profit, t.profit != null && t.profit < 0 ? "var(--crit)" : "var(--ok)")
    + (t.profit == null ? `<div class="kpi" style="min-width:150px;"><div class="lbl">간이 이익</div><div class="auto" style="font-size:12px; margin-top:6px;">매입·노무 권한 필요</div></div>` : "");
  const cols = ["<th>월</th>", "<th class='r'>매출</th>", d.see_buy ? "<th class='r'>매입</th>" : "", d.see_labor ? "<th class='r'>노무비</th>" : "", (d.see_buy && d.see_labor) ? "<th class='r'>이익</th>" : ""].join("");
  $("pnlHead").innerHTML = `<tr>${cols}</tr>`;
  $("pnlBody").innerHTML = d.rows.map(r => `<tr>
    <td><b>${esc(r.month)}</b></td>
    <td class="r">${NF(r.sales)}</td>
    ${d.see_buy ? `<td class="r">${NF(r.buy)}</td>` : ""}
    ${d.see_labor ? `<td class="r">${NF(r.labor)}</td>` : ""}
    ${(d.see_buy && d.see_labor) ? `<td class="r" style="font-weight:700; color:${r.profit < 0 ? "var(--crit)" : "var(--ok)"}">${NF(r.profit)}</td>` : ""}</tr>`).join("")
    || `<tr><td colspan="5" class="auto" style="padding:16px; text-align:center;">기간 내 데이터가 없습니다</td></tr>`;
}
$("pnlLoad").onclick = pnlQuery;
$("pnlCsv").onclick = () => tableToCsv($("pnlHead"), $("pnlBody"), csvName("손익요약", todayISO()));
// ── 거래처 원장(고객 카드) ─────────────────────────────────────────────
function loadPCard() {
  const parts = (M.partner || []).filter(p => p.status !== "중지").sort((a, b) => a.name.localeCompare(b.name, "ko"));
  $("pcardPartnerDl").innerHTML = parts.map(p => `<option value="${esc(p.name)}">`).join("");
  if (!$("pcCard").innerHTML) $("pcCard").innerHTML = `<div class="auto" style="padding:20px;">거래처를 고르고 [조회]를 누르세요.</div>`;
}
async function pcQuery() {
  const nm = $("pcardPartner").value.trim();
  const p = (M.partner || []).find(x => x.name === nm);
  if (!p) { toast("거래처를 목록에서 선택하세요"); return; }
  let d; try { d = await api("/api/partnercard/" + p.id); } catch (e) { return; }
  const pa = d.partner;
  const card = (lbl, v, color) => `<div class="kpi" style="min-width:140px;"><div class="lbl">${lbl}</div><div class="val num" style="color:${color || ""}">₩${NF(v)}</div></div>`;
  const tbl = (title, head, rowsHtml) => `<div style="font-weight:800; font-size:13px; margin:14px 0 5px;">${title}</div>
    <div class="tbl-wrap"><table style="width:100%; border-collapse:collapse; font-size:12.5px;">
      <thead><tr style="color:var(--muted); border-bottom:1px solid var(--line-soft);">${head}</tr></thead>
      <tbody>${rowsHtml || `<tr><td colspan="6" class="auto" style="padding:10px;">내역 없음</td></tr>`}</tbody></table></div>`;
  const shipRows = (d.recent_ship || []).map(r => `<tr style="border-bottom:1px solid var(--line-soft);">
    <td style="padding:3px 6px; white-space:nowrap;">${esc(r.date)}</td><td style="padding:3px 6px;">${esc(r.name)}</td>
    <td class="r" style="padding:3px 6px;">${NF(r.qty)}</td><td class="r" style="padding:3px 6px; font-weight:600;">${NF(r.amount)}</td></tr>`).join("");
  const orderRows = (d.orders || []).map(o => `<tr style="border-bottom:1px solid var(--line-soft);">
    <td style="padding:3px 6px; white-space:nowrap;">${esc(o.date)}</td>
    <td style="padding:3px 6px;">${esc(o.summary) || "—"}</td>
    <td style="padding:3px 6px; white-space:nowrap;">${esc(o.due || "—")}</td>
    <td style="padding:3px 6px;"><span class="chip ${o.status === "완료" ? "ok" : o.status === "취소" ? "warn" : "cat"}" style="font-size:10px;">${esc(o.status)}</span></td></tr>`).join("");
  const recvRows = (d.receipts || []).map(r => `<tr style="border-bottom:1px solid var(--line-soft);">
    <td style="padding:3px 6px; white-space:nowrap;">${esc(r.date)}</td>
    <td class="r" style="padding:3px 6px; color:var(--ok); font-weight:600;">${NF(r.amount)}</td>
    <td style="padding:3px 6px; color:var(--muted);">${esc([r.method, r.note].filter(Boolean).join(" · "))}</td></tr>`).join("");
  $("pcCard").innerHTML = `
    <div style="font-size:15px; font-weight:800;">${esc(pa.name)} ${pa.type ? `<span class="chip cat" style="font-size:10.5px;">${esc(pa.type)}</span>` : ""}</div>
    <div class="auto" style="font-size:12px; margin:2px 0 10px;">${[pa.biz_no && "사업자 " + pa.biz_no, pa.ceo && "대표 " + pa.ceo, pa.phone || pa.mobile].filter(Boolean).map(esc).join(" · ") || "—"}</div>
    <div style="display:flex; gap:10px; flex-wrap:wrap;">
      ${card("총 매출", d.sales)}${card("총 수금", d.receipt, "var(--ok)")}${card("미수 잔액", d.balance, d.balance > 0 ? "var(--crit)" : "var(--muted)")}</div>
    ${tbl("최근 출고", `<th style="text-align:left; padding:3px 6px;">일자</th><th style="text-align:left;">제품</th><th class="r">수량</th><th class="r">금액</th>`, shipRows)}
    ${tbl("주문(수주)", `<th style="text-align:left; padding:3px 6px;">주문일</th><th style="text-align:left;">품목</th><th style="text-align:left;">납기</th><th style="text-align:left;">상태</th>`, orderRows)}
    ${tbl("수금", `<th style="text-align:left; padding:3px 6px;">일자</th><th class="r">수금액</th><th style="text-align:left;">방법·비고</th>`, recvRows)}`;
}
$("pcLoad").onclick = pcQuery;
$("pcardPartner").addEventListener("change", pcQuery);
// ── 수주(주문) 관리 ────────────────────────────────────────────────────
const SO = { list: [], stat: "" };
async function loadSalesOrders() {
  $("soNew").style.display = ROLE === "guest" ? "none" : "";
  let d; try { d = await api("/api/salesorders" + (SO.stat ? "?status=" + encodeURIComponent(SO.stat) : "")); } catch (e) { return; }
  SO.list = d;
  const canW = ROLE !== "guest";
  const stChip = st => `<span class="chip ${st === "완료" ? "ok" : st === "취소" ? "warn" : "cat"}" style="font-size:10.5px;">${esc(st)}</span>`;
  $("soBody").innerHTML = d.map(o => {
    const items = (o.items || []).map(it => `${esc(it.name)} ${NF(it.qty)}`).join(", ");
    return `<tr>
      <td class="num">${esc(o.date)}</td>
      <td><b>${esc(o.partner)}</b></td>
      <td class="num auto">${esc(o.due || "—")}</td>
      <td style="max-width:340px; white-space:normal; font-size:12px;">${esc(items) || "—"}</td>
      <td class="r num" style="font-weight:700;">${NF(o.qty_total)}</td>
      <td>${stChip(o.status)}</td>
      <td style="white-space:nowrap;">${canW ? `${o.status !== "완료" ? `<button class="btn ghost sm" data-sodone="${o.id}">완료</button>` : ""}${o.status !== "취소" ? `<button class="btn ghost sm" data-socancel="${o.id}">취소</button>` : ""}<button class="btn ghost sm" style="color:var(--crit)" data-sodel="${o.id}">삭제</button>` : "—"}</td></tr>`;
  }).join("") || `<tr><td colspan="7" class="auto" style="padding:16px; text-align:center;">주문이 없습니다</td></tr>`;
}
$("soTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-sostat]"); if (!b) return;
  SO.stat = b.dataset.sostat;
  [...$("soTabs").children].forEach(x => x.classList.toggle("on", x === b));
  loadSalesOrders();
});
$("soBody").addEventListener("click", async e => {
  const done = e.target.closest("[data-sodone]"), can = e.target.closest("[data-socancel]"), del = e.target.closest("[data-sodel]");
  if (done) { await api("/api/salesorder/" + done.dataset.sodone, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "완료" }) }); loadSalesOrders(); return; }
  if (can) { await api("/api/salesorder/" + can.dataset.socancel, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "취소" }) }); loadSalesOrders(); return; }
  if (del) { if (!confirm("이 주문을 삭제할까요?")) return; await api("/api/salesorder/" + del.dataset.sodel, { method: "DELETE" }); loadSalesOrders(); return; }
});
$("soNew").onclick = openSoNew;
function _soEnsureDom() {
  if ($("soOverlay")) return;
  const ov = document.createElement("div"); ov.className = "overlay"; ov.id = "soOverlay";
  ov.innerHTML = `<div class="modal" style="width:min(620px,96vw);">
    <h3 style="margin:0 0 8px;">＋ 새 주문 접수</h3>
    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:8px;">
      <label style="font-size:13px;">거래처 <input id="soPartner" class="inp sm" list="soPartnerDl" placeholder="🔍 거래처 검색·선택" autocomplete="off" style="min-width:190px; margin-left:4px;"><datalist id="soPartnerDl"></datalist></label>
      <label style="font-size:13px;">주문일 <input type="date" id="soDate" class="inp sm"></label>
      <label style="font-size:13px;">납기 <input type="date" id="soDue" class="inp sm"></label></div>
    <div style="font-weight:700; font-size:13px; margin:6px 0 4px;">주문 품목 <span id="soSrcHint" class="auto" style="font-weight:400; font-size:11px;"></span></div>
    <div id="soItems"></div>
    <div style="display:flex; gap:6px; margin-top:6px;"><button class="btn ghost sm" id="soAddItem">＋ 품목 추가</button><button class="btn ghost sm" id="soLoadProd" title="최근 생산분 제품·수량을 확인하고 추가">📥 생산분 불러오기</button></div>
    <div style="margin-top:8px;"><input id="soNote" class="inp" placeholder="비고" style="width:100%;"></div>
    <datalist id="soProdDl">${(M.product || []).filter(p => p.status !== "단종").map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>
    <div class="modal-foot"><button class="btn" id="soCancel">취소</button><button class="btn primary" id="soSave">저장</button></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("soCancel").onclick = () => ov.classList.remove("on");
  $("soAddItem").onclick = () => _soAddRow();
  $("soLoadProd").onclick = _soLoadProd;
  $("soSave").onclick = _soSave;
  $("soItems").addEventListener("click", e => { const d = e.target.closest("[data-soitemdel]"); if (d) d.closest(".so-irow").remove(); });
}
function _soAddRow(name, qty) {
  const row = document.createElement("div");
  row.className = "so-irow"; row.style.cssText = "display:flex; gap:6px; margin-bottom:5px; align-items:center;";
  row.innerHTML = `<input class="inp sm so-prod" list="soProdDl" placeholder="제품명" value="${esc(name || "")}" style="flex:1 1 0;">
    <input class="inp sm num so-qty" inputmode="numeric" placeholder="수량" value="${esc(qty || "")}" style="width:100px; text-align:right;">
    <button class="btn ghost sm" data-soitemdel style="color:var(--crit);">✕</button>`;
  $("soItems").appendChild(row);
}
function openSoNew() {
  _soEnsureDom();
  const parts = (M.partner || []).filter(p => p.status !== "중지")
    .sort((a, b) => (pHasType(b, "판매처") - pHasType(a, "판매처")) || a.name.localeCompare(b.name, "ko"));
  $("soPartnerDl").innerHTML = parts.map(p => `<option value="${esc(p.name)}">`).join("");
  $("soPartner").value = "";
  $("soDate").value = todayISO(); $("soDue").value = ""; $("soNote").value = "";
  $("soItems").innerHTML = ""; _soAddRow(); _soAddRow();
  const h = $("soSrcHint"); if (h) h.textContent = "· 제품명은 목록에서 선택 · [📥 생산분 불러오기]로 최근 생산분을 추가할 수 있어요";
  $("soOverlay").classList.add("on");
}
// 최근 생산분을 확인하고 주문 품목에 추가 (버튼 클릭 시)
// 생산분에서 제품별로 체크·수량을 정해 주문 품목에 추가 (버튼 클릭 시)
const SOPROD = { items: [] };
async function _soLoadProd() {
  let lp; try { lp = await api("/api/lastproduced"); } catch (e) { return; }
  if (!lp.items || !lp.items.length) { toast("최근 생산 기록이 없습니다"); return; }
  SOPROD.items = lp.items;
  _soProdEnsureDom();
  $("soProdTitle").textContent = lp.date + " 생산분에서 선택";
  $("soProdBody").innerHTML = lp.items.map((it, i) => `
    <label style="display:flex; gap:8px; align-items:center; padding:5px 4px; border-bottom:1px solid var(--line-soft); cursor:pointer;">
      <input type="checkbox" data-sp="${i}">
      <span style="flex:1;">${esc(it.name)}</span>
      <input class="inp sm num" data-spq="${i}" value="${esc(it.qty)}" inputmode="numeric" style="width:100px; text-align:right;"></label>`).join("");
  $("soProdOverlay").classList.add("on");
}
function _soProdEnsureDom() {
  if ($("soProdOverlay")) return;
  const ov = document.createElement("div"); ov.className = "overlay"; ov.id = "soProdOverlay";
  ov.innerHTML = `<div class="modal" style="width:min(520px,95vw);">
    <h3 style="margin:0 0 4px;" id="soProdTitle">생산분에서 선택</h3>
    <p class="hint">추가할 제품을 체크하고 수량을 조정한 뒤 [선택 추가]를 누르세요.</p>
    <div style="display:flex; gap:6px; margin-bottom:6px;"><button class="btn ghost sm" id="soProdAll">전체 선택</button><button class="btn ghost sm" id="soProdNone">전체 해제</button></div>
    <div id="soProdBody" style="max-height:50vh; overflow:auto; border:1px solid var(--line); border-radius:8px; padding:2px 8px;"></div>
    <div class="modal-foot"><button class="btn" id="soProdCancel">취소</button><button class="btn primary" id="soProdApply">선택 추가</button></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("soProdCancel").onclick = () => ov.classList.remove("on");
  $("soProdAll").onclick = () => ov.querySelectorAll("#soProdBody [data-sp]").forEach(c => c.checked = true);
  $("soProdNone").onclick = () => ov.querySelectorAll("#soProdBody [data-sp]").forEach(c => c.checked = false);
  $("soProdApply").onclick = _soProdApply;
}
function _soProdApply() {
  let added = 0;
  document.querySelectorAll("#soProdBody [data-sp]:checked").forEach(cb => {
    const i = +cb.dataset.sp, it = SOPROD.items[i];
    const qi = document.querySelector(`#soProdBody [data-spq="${i}"]`);
    const q = Number((qi ? qi.value : "").replace(/,/g, ""));
    if (it && q > 0) { _soAddRow(it.name, q); added++; }
  });
  if (!added) { toast("추가할 제품을 체크하고 수량을 확인하세요"); return; }
  [...document.querySelectorAll("#soItems .so-irow")].forEach(r => {
    if (!r.querySelector(".so-prod").value.trim() && !r.querySelector(".so-qty").value.trim()) r.remove();
  });
  $("soProdOverlay").classList.remove("on");
  const h = $("soSrcHint"); if (h) h.textContent = "· 생산분에서 " + added + "종 추가됨";
  toast(added + "종 추가되었습니다");
}
// ── 수주 → 완제품 출고 자동 채우기 (일일 입력) ────────────────────────────
const SFSO = { orders: [], target: "ship" };
async function openShipFromSO(target) {
  SFSO.target = target === "prod" ? "prod" : "ship";
  if (typeof E === "undefined" || !E.date) { toast("먼저 일일 입력 날짜를 선택하세요"); return; }
  let orders; try { orders = await api("/api/salesorders?status=" + encodeURIComponent("접수")); } catch (e) { return; }
  if (!orders.length) { toast("접수 상태의 주문이 없습니다 (수주 관리에서 접수하세요)"); return; }
  SFSO.orders = orders;
  _sfsoEnsureDom();
  const isProd = SFSO.target === "prod";
  $("sfsoTitle").textContent = isProd ? "📥 수주 불러오기 → 생산 계획" : "📥 수주 불러오기 → 완제품 출고";
  $("sfsoHint").textContent = isProd
    ? "고른 주문의 제품·수량을 [생산실적]의 '계획'으로 채웁니다."
    : "고른 주문의 제품·수량·거래처를 [완제품 출고] 행으로 채웁니다. 생산일자(LOT)는 채운 뒤 선택하세요.";
  $("sfsoDoneWrap").style.display = isProd ? "none" : "";
  $("sfsoBody").innerHTML = orders.map(o => `
    <label style="display:flex; gap:8px; align-items:flex-start; padding:6px 4px; border-bottom:1px solid var(--line-soft); cursor:pointer;">
      <input type="checkbox" data-sfso="${o.id}" checked style="margin-top:3px;">
      <div style="flex:1;"><div><b>${esc(o.partner)}</b> <span class="auto" style="font-size:11px;">주문 ${esc(o.date)}${o.due ? " · 납기 " + esc(o.due) : ""}</span></div>
        <div style="font-size:12px; color:var(--muted);">${(o.items || []).map(it => `${esc(it.name)} ${NF(it.qty)}`).join(", ")}</div></div></label>`).join("");
  $("sfsoOverlay").classList.add("on");
}
function _sfsoEnsureDom() {
  if ($("sfsoOverlay")) return;
  const ov = document.createElement("div"); ov.className = "overlay"; ov.id = "sfsoOverlay";
  ov.innerHTML = `<div class="modal" style="width:min(560px,95vw);">
    <h3 style="margin:0 0 4px;" id="sfsoTitle">📥 수주 불러오기</h3>
    <p class="hint" id="sfsoHint"></p>
    <div id="sfsoBody" style="max-height:52vh; overflow:auto; border:1px solid var(--line); border-radius:8px; padding:4px 8px;"></div>
    <label id="sfsoDoneWrap" style="display:inline-flex; align-items:center; gap:6px; margin-top:10px; font-size:13px;">
      <input type="checkbox" id="sfsoDone" checked> 불러온 주문을 '완료'로 처리</label>
    <div class="modal-foot"><button class="btn" id="sfsoCancel">취소</button><button class="btn primary" id="sfsoApply">불러오기</button></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("sfsoCancel").onclick = () => ov.classList.remove("on");
  $("sfsoApply").onclick = _sfsoApply;
}
async function _sfsoApply() {
  const picked = [...document.querySelectorAll("#sfsoBody [data-sfso]:checked")].map(c => +c.dataset.sfso);
  if (!picked.length) { toast("불러올 주문을 선택하세요"); return; }
  let added = 0;
  picked.forEach(oid => {
    const o = SFSO.orders.find(x => x.id === oid); if (!o) return;
    (o.items || []).forEach(it => {
      if (it.product_id && it.qty > 0) {
        if (SFSO.target === "prod") E.prod.push({ product_id: it.product_id, line_id: null, batches: "", plan_qty: it.qty, prod_qty: "", defect_qty: "", lotSplits: [], expiry: "" });
        else E.ship.push({ product_id: it.product_id, partner_id: o.partner_id || null, qty: it.qty, prod_date: "", lotExpiry: "", lotNo: 0 });
        added++;
      }
    });
  });
  if (!added) { toast("불러올 품목이 없습니다"); return; }
  E.dirty = true;
  if (SFSO.target === "prod") renderProd(); else renderShip();
  const done = SFSO.target !== "prod" && $("sfsoDone").checked;
  if (done) for (const oid of picked) { try { await api("/api/salesorder/" + oid, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "완료" }) }); } catch (e) { } }
  $("sfsoOverlay").classList.remove("on");
  toast(`수주 ${picked.length}건 · ${added}개 품목을 ${SFSO.target === "prod" ? "생산 계획" : "출고"}에 불러왔습니다${done ? " (주문 완료 처리)" : ""} — 확인 후 💾 저장하세요`);
}
{ const b = $("shipFromSO"); if (b) b.onclick = () => openShipFromSO("ship");
  const b2 = $("prodFromSO"); if (b2) b2.onclick = () => openShipFromSO("prod"); }
async function _soSave() {
  const items = [...document.querySelectorAll("#soItems .so-irow")].map(r => {
    const nm = r.querySelector(".so-prod").value.trim();
    const p = (M.product || []).find(x => x.name === nm);
    return { product_id: p ? p.id : null, name: nm, qty: Number((r.querySelector(".so-qty").value || "").replace(/,/g, "")) };
  }).filter(it => it.product_id && it.qty > 0);
  if (!items.length) { toast("제품과 수량을 입력하세요 (제품명은 목록에서 선택)"); return; }
  const pnm = $("soPartner").value.trim();
  const pp = (M.partner || []).find(x => x.name === pnm);
  const body = { partner_id: pp ? pp.id : null, date: $("soDate").value, due: $("soDue").value, note: $("soNote").value, items };
  try { await api("/api/salesorder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch (e) { return; }
  $("soOverlay").classList.remove("on"); toast("주문이 접수되었습니다"); loadSalesOrders();
}
// ── 작업지시서 ─────────────────────────────────────────────────────────
const WO = { data: null };
function loadWorkorder() {
  if (!$("woDate").value) $("woDate").value = todayISO();
  if (!WO.data) { $("woDoc").innerHTML = `<div class="auto" style="padding:20px;">날짜를 고르고 <b>[조회]</b>를 누르세요.</div>`; $("woPrintBtn").style.display = "none"; }
}
async function woQuery() {
  const date = $("woDate").value || todayISO();
  let d; try { d = await api("/api/workorder?date=" + date); } catch (e) { return; }
  WO.data = d;
  $("woDoc").innerHTML = workorderSheetHtml(d);
  $("woPrintBtn").style.display = (d.items || []).length ? "" : "none";
}
function workorderSheetHtml(d) {
  const TD = "border:1px solid #333; padding:4px 7px; font-size:12px; word-break:keep-all; overflow-wrap:anywhere;";
  const TB = "width:100%; border-collapse:collapse; table-layout:fixed;";   // 고정 폭 → 화면·인쇄 동일
  const irows = (d.items || []).map((it, i) => `<tr>
    <td style="${TD} text-align:center;">${i + 1}</td>
    <td style="${TD} text-align:center;">${esc(it.line || "—")}</td>
    <td style="${TD}">${esc(it.name)}${it.code ? ` <span style="color:#888; font-size:10px;">${esc(it.code)}</span>` : ""}</td>
    <td style="${TD} text-align:center;">${esc(it.spec || "")}</td>
    <td style="${TD} text-align:right; font-weight:700;">${NF(it.plan_qty)}</td>
    <td style="${TD} text-align:right;">${it.batches ? NF(it.batches) : "—"}</td>
    <td style="${TD}"></td><td style="${TD}"></td></tr>`).join("")
    || `<tr><td style="${TD} text-align:center; color:#999;" colspan="8">이 날짜의 생산 계획이 없습니다 (일일 입력에서 계획수량을 넣으세요)</td></tr>`;
  const mrows = (d.materials || []).map((m, i) => `<tr>
    <td style="${TD} text-align:center;">${i + 1}</td>
    <td style="${TD}">${m.semi ? "🧫 " : ""}${esc(m.name)}</td>
    <td style="${TD} text-align:right; font-weight:700;">${NF(m.need)}</td>
    <td style="${TD} text-align:center;">${esc(m.unit)}</td>
    <td style="${TD}"></td></tr>`).join("")
    || `<tr><td style="${TD} text-align:center; color:#999;" colspan="5">배합비가 등록된 계획 제품이 없습니다</td></tr>`;
  return `<div id="woSheet" style="background:#fff; color:#111; max-width:820px; margin:0 auto; padding:6px;">
    <div style="text-align:center; font-size:22px; font-weight:800; letter-spacing:6px; margin:4px 0 2px;">작 업 지 시 서</div>
    <div style="text-align:center; font-size:13px; color:#555; margin-bottom:10px;">작업일자 ${esc(d.date)} (${dowOf(d.date)})</div>
    <div style="font-weight:800; font-size:13px; margin:8px 0 4px;">■ 생산 지시</div>
    <table style="${TB}">
      <colgroup><col style="width:4%"><col style="width:12%"><col style="width:31%"><col style="width:9%"><col style="width:12%"><col style="width:8%"><col style="width:14%"><col style="width:10%"></colgroup>
      <thead><tr>
        <th style="${TD} background:#f0f0f0;">No</th><th style="${TD} background:#f0f0f0;">라인</th>
        <th style="${TD} background:#f0f0f0;">제품</th><th style="${TD} background:#f0f0f0;">규격</th>
        <th style="${TD} background:#f0f0f0;">계획수량</th><th style="${TD} background:#f0f0f0;">배합수</th>
        <th style="${TD} background:#f0f0f0;">생산실적</th><th style="${TD} background:#f0f0f0;">담당</th></tr></thead>
      <tbody>${irows}</tbody></table>
    <div style="font-weight:800; font-size:13px; margin:14px 0 4px;">■ 소요 원부재료 (계획 기준)</div>
    <table style="${TB}">
      <colgroup><col style="width:5%"><col style="width:47%"><col style="width:18%"><col style="width:10%"><col style="width:20%"></colgroup>
      <thead><tr>
        <th style="${TD} background:#f0f0f0;">No</th><th style="${TD} background:#f0f0f0;">자재명</th>
        <th style="${TD} background:#f0f0f0;">소요량</th><th style="${TD} background:#f0f0f0;">단위</th>
        <th style="${TD} background:#f0f0f0;">불출 확인</th></tr></thead>
      <tbody>${mrows}</tbody></table>
    <div style="display:flex; gap:20px; margin-top:16px; font-size:12px;">
      <div>작성: __________</div><div>생산: __________</div><div>확인: __________</div></div>
  </div>`;
}
function woPrint() {
  if (!WO.data) return;
  const w = window.open("", "_blank");
  if (!w) { toast("팝업이 차단되었습니다 — 팝업 허용 후 다시 시도하세요"); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>작업지시서 ${esc(WO.data.date)}</title>
    <style>@page{ size:A4 portrait; margin:12mm; } body{font-family:'맑은 고딕',sans-serif; margin:0;}
      table{ page-break-inside:auto; } tr{ page-break-inside:avoid; }
      @media print{ .noprint{display:none;} }</style></head>
    <body><div class="noprint" style="text-align:center; margin-bottom:10px;"><button onclick="window.print()" style="padding:6px 16px; font-size:14px;">🖨 인쇄</button></div>
    ${workorderSheetHtml(WO.data)}</body></html>`);
  w.document.close();
}
{ const on3 = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on3("woLoad", woQuery); on3("woPrintBtn", woPrint);
  on3("woToday", () => { $("woDate").value = todayISO(); woQuery(); });
  on3("woPrev", () => { $("woDate").value = _schedAddDays($("woDate").value || todayISO(), -1); woQuery(); });
  on3("woNext", () => { $("woDate").value = _schedAddDays($("woDate").value || todayISO(), 1); woQuery(); }); }
// ── BOM 역전개: 이 자재가 들어가는 완제품·반제품 ──────────────────────────
function _wuEnsureDom() {
  if ($("whereUsedOverlay")) return;
  const ov = document.createElement("div");
  ov.className = "overlay"; ov.id = "whereUsedOverlay";
  ov.innerHTML = `<div class="modal" style="width:min(720px,96vw);">
    <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
      <h3 style="margin:0;">🔎 사용처 (BOM 역전개)</h3>
      <span id="wuTitle" style="color:var(--muted); font-size:13px;"></span></div>
    <div id="wuBody" style="max-height:64vh; overflow:auto;"></div>
    <div class="modal-foot"><button class="btn" id="wuClose">닫기</button></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("wuClose").onclick = () => ov.classList.remove("on");
}
async function openWhereUsed(mid) {
  _wuEnsureDom();
  $("wuTitle").textContent = "불러오는 중…";
  $("wuBody").innerHTML = "";
  $("whereUsedOverlay").classList.add("on");
  let d;
  try { d = await api("/api/whereused/" + mid); } catch (e) { $("wuTitle").textContent = "불러오지 못했습니다"; return; }
  const m = d.material || {};
  $("wuTitle").textContent = `${m.code ? m.code + " · " : ""}${m.name || ""}`;
  const tbl = (title, arr, cols, rowFn, empty) => `
    <div style="font-weight:800; font-size:13px; margin:12px 0 5px;">${title} <span style="color:var(--muted); font-weight:500;">${arr.length}건</span></div>
    ${arr.length ? `<table style="width:100%; border-collapse:collapse; font-size:12.5px;">
      <thead><tr style="color:var(--muted); border-bottom:1px solid var(--line-soft);">${cols.map(c => `<th style="text-align:${c[1] || "left"}; padding:4px 6px;">${c[0]}</th>`).join("")}</tr></thead>
      <tbody>${arr.map(rowFn).join("")}</tbody></table>` : `<div class="auto" style="padding:6px;">${empty}</div>`}`;
  const q = (v, u) => v != null && v !== "" ? `${NF(v)}${esc(u || "")}` : "—";
  $("wuBody").innerHTML =
    tbl("완제품 (직접 사용)", d.products || [], [["품목코드"], ["제품명"], ["1개당 소요", "right"], ["블록"]],
        p => `<tr style="border-bottom:1px solid var(--line-soft);"><td style="padding:4px 6px;"><span class="num auto" style="font-size:11px;">${esc(p.code || "—")}</span></td><td style="padding:4px 6px;"><b>${esc(p.name)}</b></td><td class="r" style="padding:4px 6px;">${q(p.qty_per_unit, p.unit)}</td><td style="padding:4px 6px; color:var(--muted);">${esc(p.block || "—")}</td></tr>`,
        "직접 배합비에 들어간 완제품이 없습니다") +
    tbl("반제품", d.semis || [], [["품목코드"], ["반제품명"], ["1배합당 소요", "right"]],
        s => `<tr style="border-bottom:1px solid var(--line-soft);"><td style="padding:4px 6px;"><span class="num auto" style="font-size:11px;">${esc(s.code || "—")}</span></td><td style="padding:4px 6px;"><b>${esc(s.name)}</b></td><td class="r" style="padding:4px 6px;">${q(s.qty_per_unit, s.unit)}</td></tr>`,
        "이 자재를 쓰는 반제품이 없습니다") +
    ((d.via_semi || []).length ? tbl("반제품을 거쳐 쓰이는 완제품", d.via_semi, [["품목코드"], ["제품명"], ["경유 반제품"]],
        v => `<tr style="border-bottom:1px solid var(--line-soft);"><td style="padding:4px 6px;"><span class="num auto" style="font-size:11px;">${esc(v.code || "—")}</span></td><td style="padding:4px 6px;"><b>${esc(v.name)}</b></td><td style="padding:4px 6px; color:var(--muted);">${esc(v.semi_name || "")}</td></tr>`, "") : "");
}
function chip(s) {
  const bad = ["단종", "중지", "중단", "퇴사"].includes(s);
  return `<span class="chip ${bad ? "warn" : "ok"}">${esc(s || "—")}</span>`;
}
function stockCell(r) {
  // 빨간 표시 = 안전재고 설정 자재의 미달, 또는 음수 재고(데이터 이상 신호).
  // 재고 0 + 안전재고 미설정은 강조하지 않음 — 부족 판단 기준이 없음 (대시보드·사이드바와 동일)
  const low = (r.safety_stock > 0 && r.stock < r.safety_stock) || (r.stock != null && r.stock < 0);
  return `<span class="num" style="${low ? "color:var(--crit); font-weight:700" : ""}">${NF(r.stock)}</span>`;
}
function stockDaysCell(r) {   // 재고일수 = 현재고 ÷ 최근 30일 일평균 사용량 (사용 기록 없으면 —)
  const formula = "재고일수 = 현재고 ÷ 일평균 사용량\n일평균 사용량 = 최근 30일 사용 합 ÷ 사용 기록일수 (생산 없던 날 제외)";
  if (!(r.avg_use > 0) || r.stock == null)
    return `<span class="auto" title="${formula}\n\n최근 30일 사용 기록이 없어 계산할 수 없습니다">—</span>`;
  const d = r.stock / r.avg_use;
  const disp = d >= 10 ? Math.round(d) : Math.round(d * 10) / 10;
  const u = esc(r.unit || "");
  return `<span class="num" style="${d < 7 ? "color:var(--warn); font-weight:700" : ""}"
    title="${formula}\n\n= ${NF(r.stock)}${u} ÷ ${NF(Math.round(r.avg_use * 100) / 100)}${u} ≈ ${NF(disp)}일\n(7일 미만이면 주황색 표시)">${NF(disp)}일</span>`;
}
let mTab = "product";
$("itemTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-mt]"); if (!b) return;
  document.querySelectorAll("#itemTabs button").forEach(x => x.classList.toggle("on", x === b));
  mTab = b.dataset.mt;
  mMissing = "";   // 미등록 필터는 탭별 항목이 달라 전환 시 해제
  MPAGE.page = 1;
  // 검색어도 해제 — 탭마다 항목이 달라, 남아 있으면 '등록된 항목이 없습니다'만 보인다
  mFilter = "";
  $("mFilter").value = "";
  BOM.q = ""; $("bomProdSearch").value = "";
  renderMasters();
});
MCOLS.equip = { label: "비품", cols: ["품목코드", "비품명", "용도", "규격", "단위", "단가(원)", "안전재고", "현재고", "재고일수", "최종 기록일", "상태"],
  row: MCOLS.cons.row,
  hint: "비품 = 스크래퍼·저울·바구니처럼 계속 쓰는 것 · 입고는 일일 입력 > 소모품·비품 입고, 망가지거나 버리면 자재 현황 › 재고 목록의 [사용 처리] · 안전재고를 넣으면 부족할 때 '발주 필요'에 뜨고 발주서도 쓸 수 있습니다" };
MCOLS.cons.hint = "소모품 = 장갑·A4·세제처럼 쓰면 없어지는 것 · 입고는 일일 입력 > 소모품·비품 입고, 다 쓰면 자재 현황 › 재고 목록의 [사용 처리] (또는 재고 실사) · 안전재고를 넣으면 부족할 때 '발주 필요'에 뜨고 발주서도 쓸 수 있습니다";
/* ── 자주 쓰는 소모품·비품 — 체크해서 한 번에 등록 (이미 있는 이름은 건너뜀). 지금 탭(소모품/비품) 목록으로 ── */
const CONS_PRESETS = [   // [용도, [[이름, 단위], …]]
  ["청소", [["보루(걸레)", "장"], ["행주", "장"], ["수세미", "개"], ["철수세미", "개"], ["주방세제(퐁퐁)", "통"], ["락스", "통"],
    ["다목적 세정제", "통"], ["오븐 클리너", "통"],
    ["종량제 쓰레기봉투", "장"], ["음식물 쓰레기봉투", "장"], ["대형 비닐봉투", "장"]]],
  ["위생", [["니트릴 장갑", "박스"], ["위생 비닐장갑", "박스"], ["면장갑", "켤레"], ["코팅 장갑", "켤레"], ["위생모", "개"], ["마스크", "개"],
    ["위생복", "개"], ["앞치마", "개"], ["팔토시", "켤레"], ["위생화(장화)", "켤레"], ["소독용 알코올", "통"],
    ["손 세정제", "통"], ["페이퍼타월", "묶음"], ["키친타월", "롤"], ["물티슈", "개"]]],
  ["주방", [["짤주머니", "장"], ["테프론 시트", "장"], ["유산지", "장"]]],
  ["포장·사무", [["박스 테이프", "롤"], ["라벨지", "장"], ["유성매직", "개"], ["볼펜", "개"], ["비닐랩", "롤"], ["쿠킹호일", "롤"],
    ["지퍼백", "장"], ["고무줄", "묶음"], ["케이블타이", "묶음"], ["A4 용지", "박스"]]],
  ["안전", [["구급함 소모품", "개"], ["화상 연고", "개"], ["밴드(반창고)", "박스"], ["귀마개", "개"]]],
];
const EQUIP_PRESETS = [
  ["주방도구", [["스크래퍼", "개"], ["스패출러", "개"], ["실리콘 붓", "개"], ["거품기", "개"], ["계량컵", "개"], ["믹싱볼", "개"],
    ["밀대", "개"], ["빵칼", "개"], ["오븐 장갑", "켤레"], ["온도계", "개"], ["타이머", "개"], ["전자저울", "대"], ["철판(트레이)", "개"], ["식힘망", "개"]]],
  ["보관·운반", [["바구니", "개"], ["채반", "개"], ["밀폐용기", "개"], ["대차(카트)", "대"], ["선반(랙)", "대"]]],
  ["청소도구", [["대걸레", "개"], ["물밀대(스퀴지)", "개"], ["빗자루·쓰레받기", "개"], ["쓰레기통", "개"]]],
  ["안전", [["안전화", "켤레"], ["구급함", "개"], ["소화기", "개"]]],
  ["사무", [["계산기", "개"], ["가위", "개"], ["커터칼", "개"], ["스테이플러", "개"], ["라벨 프린터", "대"]]],
];
const presetList = () => mTab === "equip" ? EQUIP_PRESETS : CONS_PRESETS;
function openConsPreset() {
  const have = new Set((M.cons || []).concat(M.equip || [], M.sub, M.raw).map(m => m.name.replace(/\s/g, "")));
  $("consPresetBody").innerHTML = presetList().map(([cat, items]) => `
    <div style="font-weight:800; font-size:12.5px; margin:6px 0 2px;">${esc(cat)}</div>
    <div class="cp-grid">${items.map(([n, u]) => {
      const has = have.has(n.replace(/\s/g, ""));
      return `<label class="${has ? "has" : ""}" title="${has ? "이미 등록됨" : "단위: " + esc(u)}"><input type="checkbox" data-cp="${esc(n)}" data-cpu="${esc(u)}" data-cpc="${esc(cat)}"
        ${has ? "disabled checked" : ""} style="width:15px; height:15px;">${esc(n)}${has ? " ✓" : ""}</label>`;
    }).join("")}</div>`).join("");
  $("consPresetExtra").value = "";
  updConsPresetCnt();
  $("consPresetOverlay").classList.add("on");
}
function consPresetPicks() {
  const picks = [...document.querySelectorAll("#consPresetBody [data-cp]:checked:not(:disabled)")]
    .map(el => ({ name: el.dataset.cp, unit: el.dataset.cpu, category: el.dataset.cpc }));
  const have = new Set((M.cons || []).concat(M.equip || []).map(m => m.name.replace(/\s/g, "")).concat(picks.map(p => p.name.replace(/\s/g, ""))));
  $("consPresetExtra").value.split(",").map(s => s.trim()).filter(Boolean).forEach(n => {
    if (!have.has(n.replace(/\s/g, ""))) { picks.push({ name: n, unit: "개", category: "기타" }); have.add(n.replace(/\s/g, "")); }
  });
  return picks;
}
function updConsPresetCnt() { $("consPresetCnt").textContent = `${consPresetPicks().length}개 선택`; }
window.closeConsPreset = () => $("consPresetOverlay").classList.remove("on");
$("consPresetBody").addEventListener("change", updConsPresetCnt);
$("consPresetExtra").addEventListener("input", updConsPresetCnt);
$("mConsPreset").onclick = openConsPreset;
$("consPresetOk").onclick = async () => {
  const picks = consPresetPicks();
  if (!picks.length) return toast(`등록할 ${MCOLS[mTab].label}을(를) 체크하거나 직접 입력하세요`);
  $("consPresetOk").disabled = true;
  let ok = 0; const fail = [];
  try {
    for (const p of picks) {
      const r = await fetch(`/api/masters/${mTab}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...p, status: "사용중" }) });
      if (r.ok) ok++; else fail.push(p.name);
    }
  } finally { $("consPresetOk").disabled = false; }
  closeConsPreset();
  await reloadMaster(mTab); renderMasters();
  toast(`${MCOLS[mTab].label} ${ok}개를 등록했습니다` + (fail.length ? ` · 실패 ${fail.length}개(${fail.slice(0, 3).join(", ")}${fail.length > 3 ? " …" : ""})` : "")
    + (ok ? " — 단가·안전재고는 [⚡ 빠른 편집]으로" : ""));
};
let mFilter = "";
$("mFilter").addEventListener("input", e => { mFilter = e.target.value.trim().toLowerCase(); MPAGE.page = 1; renderMasters(); });
$("mPager").addEventListener("click", e => {
  const b = e.target.closest("[data-pg]"); if (!b || b.disabled) return;
  MPAGE.page = +b.dataset.pg; renderMasters();
  $("mHead").closest(".tbl-wrap").scrollIntoView({ block: "start", behavior: "smooth" });
});
$("mPager").addEventListener("change", e => {
  if (e.target.id !== "mPerSel") return;
  MPAGE.per = +e.target.value; MPAGE.page = 1;
  try { localStorage.setItem("m_per", MPAGE.per); } catch (err) { }
  renderMasters();
});

/* ── 완성도 점검 + 빠른 편집 설정 ──
   HEALTH: 탭별 미등록 점검 항목 (미등록이면 관련 기능이 잠자는 필드들)
   QE_COLS: 빠른 편집 대상 — cfg.cols의 컬럼 index → 필드명 */
const MHEALTH = {
  product: [
    ["shelf_days", "소비일", "미등록 시 LOT 소비기한이 전부 '기한미상'"],
    ["safety_stock", "안전재고", "미등록 시 대시보드 완제품 부족 경보 없음"],
    ["unit_price", "단가", "미등록 시 생산·출고 금액 집계에서 빠짐"],
    ["bom", "배합비", "미등록 시 자재 자동차감·부족예측 안 됨"],
    ["image", "이미지", "목록·랭킹에 사진 대신 🍞 표시"],
  ],
  raw: [
    ["unit_price", "단가", "미등록 시 자재 사용금액 집계에서 빠짐"],
    ["safety_stock", "안전재고", "미등록 시 재고 0 이하가 돼야만 부족 경보"],
  ],
  sub: [
    ["unit_price", "단가", "미등록 시 자재 사용금액 집계에서 빠짐"],
    ["safety_stock", "안전재고", "미등록 시 재고 0 이하가 돼야만 부족 경보"],
  ],
  cons: [
    ["safety_stock", "안전재고", "미등록 시 다 떨어져야만 '발주 필요'에 뜸"],
    ["unit_price", "단가", "미등록 시 매입·사용 금액 집계에서 빠짐"],
  ],
  staff: [["wage", "시급", "미등록 시 노무비 계산이 0으로 나옴"]],
};
const QE_COLS = {
  // ※ 맨 앞에 '품목코드' 열이 생겨 product/raw/sub 인덱스는 원래보다 +1 (staff·partner는 코드 열 없음)
  product: { 4: "unit_price", 5: "shelf_days", 6: "safety_stock" },
  raw: { 5: "unit_price", 6: "safety_stock", 7: "shelf_days" },
  sub: { 3: "pack_count", 4: "unit_price", 5: "safety_stock", 6: "shelf_days" },
  cons: { 5: "unit_price", 6: "safety_stock" },
  partner: { 1: "type" },   // 유형 — 숫자가 아닌 선택형 (renderMasters에서 select로 렌더)
  staff: { 3: "wage" },
};
let mQuick = false;      // 빠른 편집 모드
let mMissing = "";       // 완성도 배너에서 선택한 '미등록만 보기' 필드
const ACTIVE_OK = { product: "단종", raw: "중단", sub: "중단", cons: "중단", equip: "중단", staff: "퇴사", partner: "중지", line: "중지" };   // 제외할 상태
MHEALTH.equip = MHEALTH.cons; QE_COLS.equip = QE_COLS.cons;
function mActive(r) { return r.status !== ACTIVE_OK[mTab]; }
function mIsMissing(r, f) {
  if (f === "bom") return !(BOMALL && (BOMALL[r.id] || []).length);
  if (f === "image") return !r.image;
  return !(Number(r[f]) > 0);   // null(미입력)·0 모두 미등록 (권한 마스킹은 renderMHealth에서 ROLE로 제외)
}
function renderMHealth() {
  const checks = MHEALTH[mTab];
  const bar = $("mHealthBar");
  if (!checks) { bar.style.display = "none"; mMissing = ""; return; }
  if (checks.some(([f]) => f === "bom") && !BOMALL) {   // 배합비 점검엔 BOM 캐시 필요
    ensureBomAll().then(() => { if (mTab === "product") renderMHealth(); });
  }
  const act = (M[mTab] || []).filter(mActive);
  const items = checks.map(([f, label, why]) => {
    if (f === "bom" && !BOMALL) return null;                       // 로딩 중엔 생략
    if (f === "unit_price" && !canM(mTab === "product" ? "prod_price" : "mat_price")) return null;   // 권한 마스킹 필드는 열람 권한자만 점검
    if (f === "wage" && !canM("wage")) return null;
    const n = act.filter(r => mIsMissing(r, f)).length;
    return n > 0 ? { f, label, why, n } : null;
  }).filter(Boolean);
  bar.style.display = "";
  if (!items.length) {
    bar.innerHTML = `<div class="mh-wrap allok">✅ <b>기준정보 완성!</b> 이 탭의 점검 항목(${checks.map(c => c[1]).join("·")})이 모두 등록되어 있습니다.</div>`;
    mMissing = "";
    return;
  }
  bar.innerHTML = `<div class="mh-wrap">📋 <b>미등록 점검</b>
    ${items.map(i => `<button class="mh-chip ${mMissing === i.f ? "on" : ""}" data-mh="${i.f}" title="${esc(i.why)} — 클릭하면 미등록만 표시">${i.label} ${i.n}건</button>`).join("")}
    ${mMissing ? '<span class="auto" style="font-size:11.5px">미등록만 표시 중 — 칩을 다시 클릭하면 해제</span>' : '<span class="auto" style="font-size:11.5px">칩 클릭 = 미등록만 보기 · ⚡ 빠른 편집으로 표에서 바로 입력</span>'}</div>`;
}
$("mHealthBar").addEventListener("click", e => {
  const b = e.target.closest("[data-mh]"); if (!b) return;
  mMissing = mMissing === b.dataset.mh ? "" : b.dataset.mh;
  MPAGE.page = 1;
  renderMasters();
});

function masterList() {   // 현재 탭의 표시 목록 (검색 + 미등록 필터 적용)
  const full = M[mTab] || [];
  let list = mFilter ? full.filter(r => (String(r.name || "") + " " + String(r.code || "")).toLowerCase().includes(mFilter)) : full;
  if (mMissing) list = list.filter(r => mActive(r) && mIsMissing(r, mMissing));
  // 중단·단종·퇴사·중지 항목은 맨 아래로 (순서 편집 모드에서는 실제 배열 순서와 맞춰야 하므로 제외)
  const reorderMode = mQuick && QE_COLS[mTab] && !mFilter && !mMissing;
  if (mTab !== "line" && !reorderMode)
    list = [...list.filter(mActive), ...list.filter(r => !mActive(r))];
  if (mTab === "line") {   // 소속 공정이 대표 라인 바로 아래 오도록 정렬
    const sorted = [];
    list.filter(l => !l.parent_id).forEach(p => {
      sorted.push(p);
      list.filter(l => +l.parent_id === p.id).forEach(c => sorted.push(c));
    });
    list.forEach(l => { if (!sorted.includes(l)) sorted.push(l); });   // 부모가 필터에 걸러진 공정
    list = sorted;
  }
  return { full, list };
}
function renderAgwTab() {
  const host = $("agwPanel"); if (!host) return;
  if (!canM("wage")) { host.innerHTML = `<p class="hint">시급 열람 권한이 필요합니다.</p>`; return; }
  const R = AGW || { default: {}, partners: {} };
  const partners = (M.partner || []).filter(p => p.status !== "중지" && pHasType(p, "용역업체"));
  const inp = (path, val, w, ph) => `<input class="mini-input num" data-agw="${path}" value="${esc(String(val == null ? "" : val))}" placeholder="${ph || ""}" style="width:${w || 80}px;">`;
  const modeSel = (path, val, isDef) => `<select class="mini-sel" data-agw="${path}"><option value="">${isDef ? "배율(×)" : "기본 따름"}</option><option value="rate" ${val === "rate" ? "selected" : ""}>배율(×)</option><option value="amount" ${val === "amount" ? "selected" : ""}>금액(원)</option></select>`;
  const row = (path, o, isDef) => `<tr>
    <td>${isDef ? "<b>기본 (모든 업체)</b>" : esc(o.__name || "")}</td>
    <td class="r">${inp(path + ".w_f", o.w_f, 84, isDef ? "예 12,375" : "기본")}</td>
    <td class="r">${inp(path + ".w_m", o.w_m, 84, isDef ? "예 12,750" : "기본")}</td>
    <td class="r">${inp(path + ".ot_hours", o.ot_hours, 52, isDef ? "8" : "기본")}</td>
    <td>${modeSel(path + ".ot_mode", o.ot_mode || "", isDef)}</td>
    <td class="r">${inp(path + ".ot_rate", o.ot_rate, 52, isDef ? "1.5" : "기본")}</td>
    <td class="r">${inp(path + ".ot_f", o.ot_f, 84, "금액 방식일 때")}</td>
    <td class="r">${inp(path + ".ot_m", o.ot_m, 84, "금액 방식일 때")}</td></tr>`;
  host.innerHTML = `
    <p class="hint" style="margin:0 0 10px;">일일 입력에서 용역은 <b>업체·성별·출퇴근</b>만 고르면 시급과 노무비가 자동으로 계산됩니다.
      연장(기준 시간 초과분)은 <b>배율</b>(예 1.5 = 기본 시급의 1.5배) 또는 <b>금액</b>(연장 시급을 직접 지정) 중 하나로 계산합니다.
      업체 줄의 빈 칸은 '기본' 줄을 따릅니다. 이미 저장된 날짜의 노무비는 바뀌지 않고, 저장하는 날부터 적용됩니다.</p>
    <div class="tbl-wrap"><table>
      <thead><tr><th>업체</th><th class="r">여 시급</th><th class="r">남 시급</th><th class="r">연장 기준(h)</th><th>연장 방식</th><th class="r">배율</th><th class="r">연장 시급 여</th><th class="r">연장 시급 남</th></tr></thead>
      <tbody class="num">${row("default", R.default || {}, true)}${partners.map(p => row("p:" + p.id, Object.assign({ __name: p.name }, (R.partners || {})[String(p.id)] || {}), false)).join("")}</tbody>
    </table></div>
    ${partners.length ? "" : `<p class="hint">용역 업체는 거래처 탭에서 유형 '용역업체'로 등록하면 여기 줄이 생깁니다.</p>`}
    <div class="draft-foot" style="margin-top:10px;">
      <span class="sum" id="agwPreview"></span><span class="spacer"></span>
      <button class="btn primary" id="agwSave">💾 저장</button>
    </div>`;
  const collect = () => {
    const out = { default: {}, partners: {} };
    host.querySelectorAll("[data-agw]").forEach(el => {
      const [scope, key] = el.dataset.agw.split("."); const v = String(el.value).trim();
      if (scope === "default") { if (v !== "") out.default[key] = v; }
      else { const pid = scope.slice(2); out.partners[pid] = out.partners[pid] || {}; if (v !== "") out.partners[pid][key] = v; }
    });
    Object.keys(out.partners).forEach(k => { if (!Object.keys(out.partners[k]).length) delete out.partners[k]; });
    return out;
  };
  const preview = () => {
    const keep = AGW; AGW = collect();
    const r = agwRuleFor(null);
    const ex = [["여", 9], ["남", 10]].map(([g, hh]) => { const w = agwDefaultWage(r, g); if (!w) return ""; const c = agwCalc(hh, w, g, r); return `${g} ${hh}h → ${NF(c.base)}h×${NF(w)} + 연장 ${c.ot}h×${NF(Math.round(c.otw))} = <b>${NF(c.cost)}원</b>`; }).filter(Boolean).join(" · ");
    $("agwPreview").innerHTML = ex ? "예시(기본 규칙): " + ex : "기본 시급을 넣으면 예시 계산이 표시됩니다";
    AGW = keep;
  };
  host.querySelectorAll("[data-agw]").forEach(el => el.addEventListener("input", preview)); preview();
  $("agwSave").onclick = async () => {
    const rules = collect();
    try { const r = await api("/api/agencywage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules }) }); AGW = (r && r.rules) || rules; toast("용역 시급 규칙을 저장했습니다 — 저장하는 날부터 적용"); }
    catch (e) { toast("저장 실패: " + (e && e.message ? e.message : e)); }
  };
}
const MPAGE = { page: 1, per: (() => { try { return +localStorage.getItem("m_per") || 30; } catch (e) { return 30; } })() };
function renderMasters() {
  $("mPager").innerHTML = "";
  { const tb = $("tabAgw"); if (tb) tb.style.display = canM("wage") ? "" : "none"; }
  { const p = $("agwPanel"); if (p) p.style.display = mTab === "agencywage" ? "" : "none"; }
  if (mTab === "agencywage") {
    $("mFilterBar").style.display = "none"; $("mHealthBar").style.display = "none"; $("bomBar").style.display = "none"; $("bomBlocks").style.display = "none";
    $("mAdd").style.display = "none"; $("mHead").innerHTML = ""; $("mBody").innerHTML = ""; $("mHint").textContent = "";
    renderAgwTab(); return;
  }
  $("bomBar").style.display = mTab === "bom" ? "flex" : "none";
  $("bomAddSearch").style.display = mTab === "bom" ? "" : "none";
  if (mTab !== "bom") { $("bomBlocks").style.display = "none"; $("bomMeta").style.display = "none"; }
  $("mFilterBar").style.display = (mTab === "bom" || mTab === "users" || mTab === "audit") ? "none" : "flex";
  if (mTab === "bom" || mTab === "users" || mTab === "audit") $("mHealthBar").style.display = "none";
  $("mAdd").style.display = mTab === "audit" ? "none" : "";
  updateTabCounts();
  if (mTab === "bom") { renderBomTab(); return; }
  if (mTab === "users") { renderUsersTab(); return; }
  if (mTab === "audit") { renderAuditTab(); return; }
  const cfg = MCOLS[mTab];
  // 금액 열람 권한 없는 금액 열(단가·시급)은 표에서 아예 숨긴다 (값 마스킹이 아니라 열 제거)
  const _priceKey = mTab === "product" ? "prod_price" : "mat_price";
  const hideIdx = new Set();
  cfg.cols.forEach((c, idx) => {
    if (c === "단가(원)" && !canM(_priceKey)) hideIdx.add(idx);
    if (c === "시급(원)" && !canM("wage")) hideIdx.add(idx);
  });
  renderMHealth();
  // 빠른 편집 버튼: 대상 탭 + 쓰기 권한일 때만
  const qeMap = QE_COLS[mTab];
  $("mQuickEdit").style.display = (qeMap && ROLE !== "guest") ? "" : "none";
  $("mImport").style.display = (qeMap && ROLE === "admin" && mTab !== "partner") ? "" : "none";   // 거래처는 [엑셀 받기] 전용
  { const bc = $("mBarcode"); if (bc) { bc.style.display = ["product", "raw", "sub", "cons", "equip", "semi"].includes(mTab) ? "" : "none"; bc.onclick = printBarcodeLabels; } }   // 품목 탭에서 바코드 라벨
  $("mPackSet").style.display = (mTab === "sub" && ROLE === "admin") ? "" : "none";
  $("mConsPreset").style.display = ((mTab === "cons" || mTab === "equip") && ROLE !== "guest") ? "" : "none";
  $("mConsPreset").textContent = mTab === "equip" ? "📋 자주 쓰는 비품" : "📋 자주 쓰는 소모품";
  $("mErpImport").style.display = (mTab === "partner" && ROLE === "admin") ? "" : "none";
  $("mQuickEdit").classList.toggle("on", mQuick);
  $("mQuickEdit").textContent = mQuick ? "⚡ 빠른 편집 종료" : "⚡ 빠른 편집";
  const { full, list: allList } = masterList();
  // 순서 변경(드래그·▲▼)은 빠른 편집 + 검색/필터 해제 상태에서만 (전체 목록 기준이라야 위치가 명확)
  const reorder = mQuick && qeMap && !mFilter && !mMissing;
  // 페이지 나누기 — 순서 변경 중엔 전체를 한 번에 (끌어 옮길 자리가 다 보여야 함)
  const pages = Math.max(1, Math.ceil(allList.length / MPAGE.per));
  MPAGE.page = Math.min(Math.max(1, MPAGE.page), pages);
  const list = reorder ? allList : pageSlice(allList, MPAGE.page, MPAGE.per);
  if (!reorder && allList.length > 0) {
    const a = (MPAGE.page - 1) * MPAGE.per + 1, b = Math.min(MPAGE.page * MPAGE.per, allList.length);
    $("mPager").innerHTML = pagerHtml(allList.length, MPAGE.page, MPAGE.per)
      + `<span class="auto num" style="font-size:12px;">${NF(a)}–${NF(b)} / ${NF(allList.length)}건</span>
      <select class="mini-sel" id="mPerSel" style="width:auto;" title="한 페이지에 보이는 줄 수">
        ${[20, 30, 50, 100].map(n => `<option value="${n}" ${n === MPAGE.per ? "selected" : ""}>${n}개씩</option>`).join("")}</select>`;
  }
  // 검색창 클릭 시 이 탭의 등록 항목 전체가 드롭다운으로 — 입력하면 자동 필터
  $("mFilterList").innerHTML = full.map(r => `<option value="${esc(r.name)}">`).join("");
  $("mFilterCnt").textContent = (mFilter || mMissing) ? `${list.length}건 / 전체 ${full.length}건` : "";
  $("mHead").innerHTML = "<tr>" + (reorder ? '<th style="width:64px">순서</th>' : "")
    + cfg.cols.map((c, idx) => hideIdx.has(idx) ? "" : `<th>${c}</th>`).join("") + "<th></th></tr>";
  $("mBody").innerHTML = list.map((r, i) => {
    const cells = cfg.row(r);
    if (mQuick && qeMap) {
      for (const [idx, f] of Object.entries(qeMap)) {
        if (f === "type") {   // 거래처 유형 — 선택형 (기존 유형 + 기본 유형 목록)
          const types = [...new Set(P_TYPES
            .concat((M.partner || []).map(p => p.type).filter(Boolean)))];
          cells[idx] = `<select class="qe-input" data-qe="type" data-qid="${r.id}" style="min-width:110px">`
            + types.map(t => `<option value="${esc(t)}" ${t === r.type ? "selected" : ""}>${esc(t)}</option>`).join("")
            + `</select>`;
          continue;
        }
        if (r[f] === null && !(ROLE === "admin"
          || (f === "unit_price" && canM(mTab === "product" ? "prod_price" : "mat_price"))
          || (f === "wage" && canM("wage")))) continue;   // 권한 마스킹 필드는 열람 권한 없으면 입력 불가 — 권한자의 null은 '미입력'
        cells[idx] = `<input class="qe-input" data-qe="${f}" data-qid="${r.id}" inputmode="decimal"
          value="${Number(r[f]) > 0 ? r[f] : ""}" placeholder="${cfg.cols[idx]}">`;
      }
    }
    // 순서 셀: 드래그 핸들(⠿) + 위/아래 버튼
    const handleCell = reorder ? `<td class="ord-cell">
        <span class="ord-grip" data-grip title="드래그해서 위치 이동">⠿</span>
        <button class="ord-btn" data-moveup="${r.id}" ${i === 0 ? "disabled" : ""} title="위로">▲</button>
        <button class="ord-btn" data-movedn="${r.id}" ${i === list.length - 1 ? "disabled" : ""} title="아래로">▼</button></td>` : "";
    return `<tr ${reorder ? `draggable="true" data-rid="${r.id}"` : ""}>${handleCell}${cells.map((c, idx) => hideIdx.has(idx) ? "" : `<td>${c}</td>`).join("")}
     <td style="white-space:nowrap">${["raw", "sub", "semi"].includes(mTab) ? `<button class="btn ghost sm" data-whereused="${r.id}" title="이 자재가 들어가는 제품·반제품(BOM 역전개)">🔎 사용처</button>` : ""}${(mTab === "product" && Number(r.stock) > 0 && ROLE !== "guest") ? `<button class="btn ghost sm" data-pdisp="${r.id}" data-qty="${Number(r.stock)}" style="color:var(--crit)" title="현재고 ${NF(r.stock)}개를 폐기 — 수량·사유를 고르면 재고에서 차감되고 폐기 이력에 기록">🗑 폐기</button>` : ""}${(mTab === "semi" && Number(r.stock) > 0 && (ROLE === "admin" || (typeof MYDUTY !== "undefined" && MYDUTY.has && MYDUTY.has("stock")))) ? `<button class="btn ghost sm" data-sdisp="${r.id}" data-qty="${Number(r.stock)}" style="color:var(--crit)" title="현재고 ${NF(r.stock)}${esc(r.unit || "")}를 폐기 — 수량·사유를 고르면 재고에서 차감되고 자재 폐기 이력에 기록">🗑 폐기</button>` : ""}<button class="btn ghost sm" data-edit="${r.id}">수정</button><button class="btn ghost sm" style="color:var(--crit)" data-delm="${r.id}">삭제</button></td></tr>`;
  }).join("")
    || `<tr><td colspan="${cfg.cols.length - hideIdx.size + (reorder ? 2 : 1)}" class="auto">${mMissing ? "미등록 항목이 없습니다 👍" : "등록된 항목이 없습니다"}</td></tr>`;
  $("mHint").textContent = mQuick
    ? (reorder ? "⚡ 빠른 편집: 노란 칸=즉시 저장 · ⠿ 드래그 또는 ▲▼로 순서를 바꾸면 목록·검색이 그 순서를 따릅니다"
       : "⚡ 빠른 편집: 노란 칸에 값을 입력하면 즉시 저장됩니다 · 순서를 바꾸려면 검색을 해제하세요")
    : cfg.hint;
  $("mAdd").textContent = "+ 새 " + cfg.label;
}
$("mQuickEdit").onclick = () => { mQuick = !mQuick; renderMasters(); };
/* ── 제품/자재 순서 변경 (빠른 편집) ── M[mTab] 배열을 재배열 후 sort를 서버에 저장 ── */
async function saveOrder() {
  const arr = M[mTab] || [];
  try {
    await api(`/api/masters/${mTab}/reorder`, { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: arr.map(r => r.id) }) });
    arr.forEach((r, i) => { r.sort = i + 1; });   // 로컬 캐시도 갱신
  } catch (e) { renderMasters(); }                // 실패 시 서버 순서로 되돌림
}
function moveRow(id, dir) {
  const arr = M[mTab] || [];
  const i = arr.findIndex(r => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  renderMasters(); saveOrder();
}
// 드래그로 위치 이동
let dragId = null;
$("mBody").addEventListener("dragstart", e => {
  const tr = e.target.closest("tr[data-rid]"); if (!tr) return;
  dragId = +tr.dataset.rid;
  e.dataTransfer.effectAllowed = "move";
  tr.classList.add("dragging");
});
$("mBody").addEventListener("dragend", e => {
  const tr = e.target.closest("tr"); if (tr) tr.classList.remove("dragging");
  dragId = null;
});
$("mBody").addEventListener("dragover", e => {
  if (dragId == null) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "move";
});
$("mBody").addEventListener("drop", e => {
  if (dragId == null) return;
  const tr = e.target.closest("tr[data-rid]"); if (!tr) return;
  e.preventDefault();
  const toId = +tr.dataset.rid;
  if (toId === dragId) return;
  const arr = M[mTab] || [];
  const from = arr.findIndex(r => r.id === dragId);
  const dragged = arr.splice(from, 1)[0];
  const to = arr.findIndex(r => r.id === toId);
  arr.splice(to, 0, dragged);   // 대상 위치에 끼워 넣기
  dragId = null;
  renderMasters(); saveOrder();
});
// ▲▼ 버튼
$("mBody").addEventListener("click", e => {
  const pd = e.target.closest("[data-pdisp]");
  if (pd) { openDisp(+pd.dataset.pdisp, null, +pd.dataset.qty); return; }   // 기준정보 완제품 → LOT별 폐기 수량 지정
  const sd = e.target.closest("[data-sdisp]");
  if (sd) {   // 기준정보 반제품 → 자재 폐기 모달(현재고 전체 기본값)
    const m = (M.semi || []).find(x => x.id === +sd.dataset.sdisp) || {};
    openDisposeModal({ mid: +sd.dataset.sdisp, name: m.name || "반제품", unit: m.unit || "", expired: +sd.dataset.qty, expiry: "", generic: true,
      onReload: async () => { await reloadMaster("semi"); renderMasters(); } });
    return;
  }
  const up = e.target.closest("[data-moveup]");
  if (up) { moveRow(+up.dataset.moveup, -1); return; }
  const dn = e.target.closest("[data-movedn]");
  if (dn) { moveRow(+dn.dataset.movedn, 1); return; }
  const mp = e.target.closest("[data-moneyperm]");
  if (mp) { openMoneyPerm(mp.dataset.moneyperm, mp.dataset.uname, mp.dataset.perms || ""); return; }
});
// ── 금액 열람 권한 상세 설정 팝업 (항목별 체크 → 저장) ──────────────────────
let _mpermUid = null;
function _moneyPermEnsureDom() {
  if ($("moneyPermOverlay")) return;
  const ov = document.createElement("div");
  ov.className = "overlay"; ov.id = "moneyPermOverlay";
  ov.innerHTML = `
    <div class="modal" style="width:min(560px,95vw);">
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
        <h3 style="margin:0;">💰 금액 열람 권한</h3>
        <span id="mpermUser" style="color:var(--muted); font-size:13px;"></span></div>
      <div style="font-size:12.5px; color:var(--muted); margin-bottom:10px; line-height:1.55;">
        체크한 항목만 이 사용자에게 보입니다(복수 선택 가능). 권한이 없는 금액 칸은 표에서 아예 숨겨집니다. admin은 항상 전체.</div>
      <div style="display:flex; gap:6px; margin-bottom:8px;">
        <button class="btn ghost sm" id="mpermAll">전체 선택</button>
        <button class="btn ghost sm" id="mpermNone">전체 해제</button></div>
      <div id="mpermBody"></div>
      <div class="modal-foot">
        <button class="btn" id="mpermCancel">취소</button>
        <button class="btn primary" id="mpermSave">저장</button></div>
    </div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) ov.classList.remove("on"); });
  $("mpermCancel").onclick = () => ov.classList.remove("on");
  $("mpermAll").onclick = () => ov.querySelectorAll("#mpermBody input[type=checkbox]").forEach(c => c.checked = true);
  $("mpermNone").onclick = () => ov.querySelectorAll("#mpermBody input[type=checkbox]").forEach(c => c.checked = false);
  $("mpermSave").onclick = _moneyPermSave;
}
function openMoneyPerm(uid, uname, permsCsv) {
  _moneyPermEnsureDom();
  _mpermUid = uid;
  $("mpermUser").textContent = uname;
  const cur = moneyExpand((permsCsv || "").split(",").filter(Boolean));
  $("mpermBody").innerHTML = MONEY_GROUPS.map(sec => `
    <div style="border:1px solid var(--line); border-radius:8px; padding:8px 10px; margin-bottom:8px;">
      <div style="font-weight:800; font-size:12.5px; color:var(--muted); margin-bottom:5px;">${esc(sec.g)}</div>
      <div style="display:flex; flex-wrap:wrap; gap:6px 16px;">
        ${sec.keys.map(([k, lbl]) => `<label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer; font-size:13px;">
          <input type="checkbox" data-mk="${k}" ${cur.has(k) ? "checked" : ""} style="width:16px; height:16px;">${esc(lbl)}</label>`).join("")}
      </div></div>`).join("");
  $("moneyPermOverlay").classList.add("on");
}
async function _moneyPermSave() {
  const keys = [...document.querySelectorAll("#mpermBody input[type=checkbox]")].filter(c => c.checked).map(c => c.dataset.mk);
  try {
    await api("/api/users/" + _mpermUid, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ money_perms: keys }) });
    $("moneyPermOverlay").classList.remove("on");
    toast(`금액 열람 ${keys.length ? keys.length + "종 저장" : "전부 숨김"} — 접속 중이면 20초 내 적용`);
    renderUsersTab();
  } catch (e) { /* api 토스트 */ }
}
// 빠른 편집 저장 — 입력 확정(change) 시 해당 필드만 PUT, 표 재렌더 없이 제자리 반영
$("mBody").addEventListener("change", async e => {
  const inp = e.target.closest(".qe-input"); if (!inp) return;
  const f = inp.dataset.qe, id = +inp.dataset.qid;
  const isText = f === "type";   // 거래처 유형 등 텍스트 선택형은 숫자 검사 없이 그대로 저장
  const v = isText ? inp.value : Number(String(inp.value).replace(/,/g, ""));
  if (!isText && inp.value !== "" && (isNaN(v) || v < 0)) { toast("숫자를 입력하세요"); inp.value = ""; return; }
  try {
    await api(`/api/masters/${mTab}/${id}`, { method: "PUT",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [f]: isText ? v : (v || 0) }) });
    const row = (M[mTab] || []).find(r => r.id === id);
    if (row) row[f] = isText ? v : (v || 0);
    inp.classList.add("saved");
    setTimeout(() => inp.classList.remove("saved"), 1200);
    renderMHealth();   // 배너 건수만 갱신 (표는 그대로 — 포커스 유지)
  } catch (err) { /* api()가 오류 토스트 표시 */ }
});
/* 거래처 엑셀 받기 — ERP(ESA001M.xlsx)·앱 [엑셀(CSV)] 내보내기 양식 모두 지원 (admin).
   1차 미리보기(건수 계산)로 사용자에게 추가 여부를 확인받은 뒤 2차 호출로 실제 저장한다. */
$("mErpImport").onclick = () => $("mErpFile").click();
$("mErpFile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  const b64 = await new Promise((res, rej) => {
    const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f);
  });
  const post = apply => api("/api/partners/import", { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: b64, apply }) });
  try {
    const pv = await post(false);   // 1차: 미리보기 (저장 없음)
    if (!pv.added && !pv.updated)
      return toast(`추가할 신규 거래처가 없습니다 — 전부 기존과 중복 (${NF(pv.total)}건 확인)`);
    const sample = (pv.new_names || []).join(", ") + (pv.added > (pv.new_names || []).length ? " …" : "");
    if (!confirm(`엑셀 거래처를 추가할까요?\n\n· 신규 등록: ${pv.added}건${sample ? ` (${sample})` : ""}\n· 기존 거래처 빈 항목 채움: ${pv.updated}건\n· 중복 제외: ${pv.skipped}건`)) return;
    const r = await post(true);     // 2차: 실제 저장
    toast(`📥 엑셀 받기 완료 — 신규 ${r.added} · 채움 ${r.updated} · 중복 제외 ${r.skipped}`);
    await reloadMaster("partner");
    renderMasters();
  } catch (err) { /* api()가 오류 토스트 표시 */ }
});

/* CSV 일괄 가져오기 — 이름으로 매칭해 단가/소비일/안전재고/시급 갱신 (admin) */
$("mImport").onclick = () => $("mImportFile").click();
$("mImportFile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  const buf = await f.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch (err) { text = new TextDecoder("euc-kr").decode(buf); }   // 한국 엑셀 CSV(ANSI=CP949)
  importCsvApply(text.replace(/^﻿/, ""));
});
const IMPORT_COLS = { "단가": "unit_price", "소비일": "shelf_days", "안전재고": "safety_stock",
  "시급": "wage", "개입수": "pack_count" };
async function importCsvApply(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return toast("데이터가 없습니다 — 첫 줄은 헤더, 둘째 줄부터 데이터여야 합니다");
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const parse = l => {   // 따옴표 지원 간단 CSV 파서
    const out = []; let cur = "", q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === delim) { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out.map(s => s.trim());
  };
  const head = parse(lines[0]);
  const colMap = {};   // 열 index → 필드
  head.forEach((h, i) => {
    for (const [k, f] of Object.entries(IMPORT_COLS)) if (h.includes(k)) { colMap[i] = f; break; }
  });
  if (!Object.keys(colMap).length)
    return toast("헤더에서 값 컬럼을 못 찾았습니다 — '단가·소비일·안전재고·시급' 중 하나 이상이 헤더에 있어야 합니다");
  let nameIdx = head.findIndex(h => /제품명|자재명|이름|name/i.test(h));
  if (nameIdx < 0) nameIdx = 0;   // 명시 없으면 첫 컬럼 = 이름
  const rows2 = [];
  for (let i = 1; i < lines.length; i++) {
    const c = parse(lines[i]);
    const name = (c[nameIdx] || "").trim();
    if (!name) continue;
    const row = { name };
    let has = false;
    for (const [idx, f] of Object.entries(colMap)) {
      const v = (c[+idx] || "").replace(/,/g, "").trim();
      if (v !== "" && !isNaN(Number(v))) { row[f] = Number(v); has = true; }
    }
    if (has) rows2.push(row);
  }
  if (!rows2.length) return toast("적용할 행이 없습니다 (이름과 숫자 값이 있는 행 기준)");
  const fieldNames = [...new Set(Object.values(colMap))]
    .map(f => Object.keys(IMPORT_COLS).find(k => IMPORT_COLS[k] === f)).join(" · ");
  if (!confirm(`CSV ${rows2.length}건을 '${MCOLS[mTab].label}' 탭에 적용할까요?\n\n· 갱신 항목: ${fieldNames}\n· 매칭 기준: 이름 정확히 일치\n· 예시: ${rows2.slice(0, 3).map(r => r.name).join(", ")}${rows2.length > 3 ? " …" : ""}`)) return;
  const res = await api(`/api/masters/${mTab}/bulkset`, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: rows2 }) });
  await reloadMaster(mTab);
  renderMasters();
  toast(`📤 ${NF(res.applied)}건 적용 완료${res.missed_total ? ` · 이름 미매칭 ${NF(res.missed_total)}건` : ""}`);
  if (res.missed && res.missed.length)
    setTimeout(() => alert("이름이 일치하지 않아 건너뛴 항목:\n" + res.missed.join("\n")), 300);
}

/* ── 포장 세트 관리 — 탭 2개: 세트 목록(수정/삭제) / 세트 만들기 ──
   한 부재료가 여러 세트에 동시에 속할 수 있다 (pack_set_member 다대다) */
const PSET = { name: "", checked: new Set(), q: "", tab: "list", editing: "" };
$("mPackSet").onclick = async () => {
  await loadPackSets();
  psetTab("list");
  $("packSetOverlay").classList.add("on");
};
function psetTab(t) {
  PSET.tab = t;
  document.querySelectorAll("#packSetTabs button").forEach(b => b.classList.toggle("on", b.dataset.pstab === t));
  $("packSetListPane").style.display = t === "list" ? "" : "none";
  $("packSetEditPane").style.display = t === "edit" ? "" : "none";
  $("packSetSave").style.display = t === "edit" ? "" : "none";
  if (t === "list") renderPackSetSets(); else renderPackSetList();
}
$("packSetTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-pstab]"); if (!b) return;
  if (b.dataset.pstab === "edit") psetNew();   // '＋ 세트 만들기'는 항상 빈 폼으로
  else psetTab("list");
});
/* 탭1 — 기존 세트 목록 (구성원 표시 + 수정·삭제) */
function renderPackSetSets() {
  $("packSetListCount").textContent = PACKSETS.length
    ? `등록된 세트 ${PACKSETS.length}개 — [수정]으로 구성원·이름을 바꾸고, [삭제]로 묶음만 해제합니다 (부재료는 지워지지 않습니다)`
    : "등록된 세트가 없습니다 — [＋ 세트 만들기]로 추가하세요";
  $("packSetSets").innerHTML = PACKSETS.map(s => `
    <div style="border:1px solid var(--line-soft); border-radius:8px; padding:8px 10px; margin-bottom:8px;">
      <div style="display:flex; align-items:center; gap:8px;">
        <b style="flex:1; font-size:13px;">📦 ${esc(s.name)}
          <span class="auto" style="font-weight:500">· ${s.members.length}종</span></b>
        <button class="btn ghost sm" data-psedit="${esc(s.name)}">수정</button>
        <button class="btn ghost sm" style="color:var(--crit)" data-psdel="${esc(s.name)}">삭제</button>
      </div>
      <div class="auto" style="font-size:11.5px; margin-top:4px; line-height:1.5;">
        ${s.members.map(m => `${esc(m.name)}${m.pack_count > 0 ? ` (${NF(m.pack_count)}개입)` : ""}`).join(" · ")}
      </div></div>`).join("") || '<div class="auto" style="padding:14px">세트 없음</div>';
}
$("packSetSets").addEventListener("click", async e => {
  const ed = e.target.closest("[data-psedit]");
  if (ed) { psetEdit(ed.dataset.psedit); return; }
  const dl = e.target.closest("[data-psdel]");
  if (!dl) return;
  const name = dl.dataset.psdel;
  if (!confirm(`'${name}' 세트를 삭제할까요?\n\n부재료 자체는 지워지지 않고 묶음만 해제됩니다.\n이 세트로 지정된 LOT 구간은 '포장 미지정'이 됩니다.`)) return;
  try {
    const r = await api("/api/packset/" + encodeURIComponent(name), { method: "DELETE" });
    toast(`'${name}' 세트 삭제됨 — ${r.released}종 해제` + (r.lots ? `, LOT 구간 ${r.lots}건 포장 해제` : ""));
    await loadPackSets(); await reloadMaster("sub");
    renderPackSetSets(); renderMasters();
  } catch (err) { /* api()가 토스트 */ }
});
/* 탭2 — 세트 만들기/수정 */
function psetNew() {
  PSET.name = ""; PSET.editing = ""; PSET.checked = new Set(); PSET.q = "";
  $("packSetName").value = ""; $("packSetSearch").value = "";
  $("packSetNameDl").innerHTML = PACKSETS.map(s => `<option value="${esc(s.name)}">`).join("");
  psetTab("edit");
}
function psetEdit(name) {
  PSET.name = name; PSET.editing = name; PSET.q = "";
  PSET.checked = new Set(packSetMembers(name).map(m => m.id));
  $("packSetName").value = name; $("packSetSearch").value = "";
  $("packSetNameDl").innerHTML = PACKSETS.map(s => `<option value="${esc(s.name)}">`).join("");
  psetTab("edit");
}
function renderPackSetList() {
  const q = PSET.q.toLowerCase();
  // 개수 부재료(개입수>0) 우선, 그 외 부재료도 선택 가능
  const list = M.sub.filter(m => m.status !== "중단" && (!q || m.name.toLowerCase().includes(q)))
    .sort((a, b) => (b.pack_count > 0) - (a.pack_count > 0) || a.name.localeCompare(b.name, "ko"));
  $("packSetCount").textContent = PSET.name
    ? `'${PSET.name}' 세트 — 선택 ${PSET.checked.size}종` + (q ? ` · 검색 ${list.length}건` : "")
    : `세트 이름을 먼저 입력하세요 · 검색 ${list.length}건`;
  $("packSetList").innerHTML = list.map(m => {
    const on = PSET.checked.has(m.id);
    // 다른 세트 소속은 '함께 속함' 안내일 뿐 — 중복 소속이 허용되므로 이동시키지 않는다
    const others = packSetsOf(m.id).filter(n => n !== PSET.name);
    return `<label style="display:flex; align-items:center; gap:8px; padding:7px 10px; border-bottom:1px solid var(--line-soft); cursor:pointer; ${on ? "background:var(--accent-soft)" : ""}">
      <input type="checkbox" data-psetmid="${m.id}" ${on ? "checked" : ""}>
      <span style="flex:1; font-size:13px;">${esc(m.name)}${m.pack_count > 0 ? ` <span class="auto">· ${NF(m.pack_count)}개입</span>` : ' <span class="auto" style="color:var(--warn)">· 개입수 없음</span>'}</span>
      ${others.length ? `<span class="chip cat" style="font-size:10px" title="다른 세트에도 속해 있습니다 — 중복 소속 가능하므로 그대로 유지됩니다">${others.map(esc).join(", ")}</span>` : ""}</label>`;
  }).join("") || '<div class="auto" style="padding:14px">검색 결과 없음</div>';
}
$("packSetName").addEventListener("input", e => {
  PSET.name = e.target.value.trim();
  // 새로 만들 때 기존 세트명을 고르면 그 구성원을 불러온다 (수정 중엔 이름만 바꾸는 것이므로 유지)
  if (!PSET.editing) {
    const members = packSetMembers(PSET.name);
    if (members.length) PSET.checked = new Set(members.map(m => m.id));
  }
  renderPackSetList();
});
$("packSetSearch").addEventListener("input", e => { PSET.q = e.target.value.trim(); renderPackSetList(); });
$("packSetList").addEventListener("change", e => {
  const cb = e.target.closest("[data-psetmid]"); if (!cb) return;
  const mid = +cb.dataset.psetmid;
  if (cb.checked) PSET.checked.add(mid); else PSET.checked.delete(mid);
  $("packSetCount").textContent = PSET.name ? `'${PSET.name}' 세트 — 선택 ${PSET.checked.size}종` : "세트 이름을 먼저 입력하세요";
});
$("packSetSave").onclick = async () => {
  if (!PSET.name) return toast("세트 이름을 입력하세요");
  if (PSET.checked.size < 1) return toast("세트에 넣을 부재료를 하나 이상 선택하세요");
  try {
    await api("/api/packset", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: PSET.name, mids: [...PSET.checked],
        rename: PSET.editing && PSET.editing !== PSET.name ? PSET.editing : "" }) });
  } catch (e) { return; }
  toast(`'${PSET.name}' 세트 — 부재료 ${PSET.checked.size}종 저장됨`);
  await loadPackSets(); await reloadMaster("sub");
  renderMasters();
  psetTab("list");        // 저장 후 목록으로 돌아가 결과를 바로 확인
};

// 기준정보 CSV — 현재 탭의 표시 목록(검색·미등록 필터 반영)을 그대로 내보냄
$("mCsv").onclick = () => {
  if (mTab === "bom" || mTab === "users") return toast("이 탭은 CSV를 지원하지 않습니다");
  const cfg = MCOLS[mTab];
  const { list } = masterList();
  if (!list.length) return toast("내보낼 데이터가 없습니다");
  const div = document.createElement("div");
  const strip = h => { div.innerHTML = h; return `"${div.textContent.replace(/\s+/g, " ").trim().replace(/"/g, '""')}"`; };
  const lines = [cfg.cols.map(c => `"${c}"`).join(",")]
    .concat(list.map(r => cfg.row(r).map(strip).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  const fname = csvName("기준정보", cfg.label + "_" + todayISO());
  a.href = URL.createObjectURL(blob); a.download = fname; a.click();
  URL.revokeObjectURL(a.href);
  toast(`📄 ${fname} 저장됨`);
};
function updateTabCounts() {
  document.querySelectorAll("#itemTabs button").forEach(b => {
    const k = b.dataset.mt;
    if (k === "bom") { b.innerHTML = "배합비"; return; }
    if (k === "users") { b.innerHTML = "사용자"; return; }
    if (k === "audit") { b.innerHTML = "이력"; return; }
    if (k === "agencywage") { b.innerHTML = "용역 시급"; return; }
    b.innerHTML = `${MCOLS[k].label} <span class="num" style="font-weight:500;color:var(--faint)">${(M[k] || []).length}</span>`;
  });
}

/* 변경 이력 (admin) — 누가 언제 뭘 바꿨는지 최근 300건 */
const AUDIT_LABELS = { save_day: "일일 저장", backup: "백업", restore: "복원", bulk_import: "일괄 가져오기",
  integrity_fix: "체인 복구", user_role: "권한 변경", disposal: "폐기", product_image: "제품 이미지" };
async function renderAuditTab() {
  const list = await api("/api/audit?limit=300");
  $("mHead").innerHTML = `<tr><th>시각</th><th>사용자</th><th>동작</th><th>내용</th></tr>`;
  $("mBody").innerHTML = list.map(r => {
    const act = AUDIT_LABELS[r.action] || (String(r.action || "").startsWith("update_") ? "수정"
      : String(r.action || "").startsWith("create_") ? "등록"
      : String(r.action || "").startsWith("stock_adjust") ? "재고 보정" : esc(r.action || "—"));
    return `<tr><td class="num auto" style="white-space:nowrap">${esc((r.at || "").slice(5, 16))}</td>
      <td><b>${esc(r.username || "—")}</b></td>
      <td><span class="chip cat">${act}</span></td>
      <td class="auto" style="white-space:normal; word-break:break-all; max-width:520px; font-size:12px;">${esc(String(r.detail || "").slice(0, 200))}</td></tr>`;
  }).join("") || '<tr><td colspan="4" class="auto">이력이 없습니다</td></tr>';
  $("mHint").textContent = "최근 300건 · 과거 기록엔 사용자가 비어 있을 수 있습니다 (사용자 기록은 오늘부터 시작)";
}

/* 사용자 관리 (admin 전용) */
async function renderUsersTab() {
  const list = await api("/api/users");
  $("mHead").innerHTML = `<tr><th>아이디</th><th>권한</th>
    <th title="체크한 항목만 그 사용자가 일일 입력에서 저장할 수 있습니다 (여러 개 지정 가능)">담당 (복수 지정)</th>
    <th title="체크한 금액 항목만 그 사용자에게 보입니다 (admin은 항상 전체)">금액 열람</th><th>생성일</th><th></th></tr>`;
  const dutyCell = u => {
    const ds = dutySet(u.duty);
    const boxes = Object.entries(DUTY_LABELS).map(([k, lbl]) =>
      `<label style="display:inline-flex; align-items:center; gap:4px; margin-right:10px; font-size:12px; cursor:pointer; white-space:nowrap;">
        <input type="checkbox" data-uduty="${u.id}" data-dkey="${k}" data-uname="${esc(u.username)}" ${ds.has(k) ? "checked" : ""}
          style="width:15px; height:15px;">${lbl}</label>`).join("");
    const tag = ds.size === DUTY_KEYS.length ? '<span class="chip ok">전체</span>'
      : ds.size === 0 ? '<span class="chip warn">담당 없음 (입력 불가)</span>' : "";
    return boxes + (tag ? ` ${tag}` : "");
  };
  $("mBody").innerHTML = list.map(u => {
    const mpRaw = (u.money_perms || "").split(",").filter(Boolean);
    const mpFine = moneyExpand(mpRaw);   // 옛 상위키 → 세부키로 펼친 현재 권한
    const summary = mpFine.size ? [...mpFine].map(k => MONEY_LABELS[k]).filter(Boolean).join(", ") : "전부 숨김";
    const moneyCell = u.role === "admin"
      ? '<span class="chip cat">전체</span>'
      : `<button class="btn ghost sm" data-moneyperm="${u.id}" data-uname="${esc(u.username)}" data-perms="${esc(mpRaw.join(","))}" title="${esc(summary)}" style="white-space:nowrap;">💰 금액 권한 ${mpFine.size ? `(${mpFine.size}종)` : "설정"}</button>
         <div class="auto" style="font-size:11px; margin-top:2px; max-width:320px; white-space:normal;">${esc(summary)}</div>`;
    return `<tr>
    <td><b>${esc(u.username)}</b>${u.username === USERNAME ? ' <span class="chip ok">본인</span>' : ""}</td>
    <td>${u.role === "admin"
      ? '<span class="chip cat">admin</span>'
      : `<select class="mini-sel" data-urole="${u.id}" data-uname="${esc(u.username)}" style="max-width:150px">
           <option value="op" ${u.role === "op" ? "selected" : ""}>op (입력 가능)</option>
           <option value="guest" ${u.role === "guest" ? "selected" : ""}>guest (보기 전용)</option>
         </select>`}</td>
    <td style="white-space:normal; max-width:300px;">${u.role === "admin"
      ? '<span class="chip cat">전체</span>'
      : dutyCell(u)}</td>
    <td style="white-space:normal; max-width:340px;">${moneyCell}</td>
    <td class="auto">${(u.created_at || "").slice(0, 10)}</td>
    <td style="white-space:nowrap;">${u.role !== "admin" ? `<button class="btn ghost sm" data-upw="${u.id}" data-uname="${esc(u.username)}" title="이 사용자의 비밀번호를 재설정">🔑 비번</button> ` : ""}${u.username !== USERNAME ? `<button class="btn ghost sm" data-udelusr="${u.id}" data-uname="${esc(u.username)}">삭제</button>` : ""}</td></tr>`;
  }).join("");
  $("mHint").textContent = "권한: admin=전체 · op=입력 가능 · guest=보기 전용 | 담당: 체크한 항목만 일일 입력에서 저장 가능 — 여러 개 지정 가능, 전부 체크=전체, 하나도 없으면 저장 불가 (특이사항 메모는 담당이 하나라도 있으면 가능) | 금액: [💰 금액 권한] 버튼을 눌러 항목별로 체크(복수) — 체크한 항목만 그 사용자에게 보이고, 권한 없는 금액 열(단가·시급 등)은 표에서 아예 숨겨집니다. 바꾸면 접속 중인 화면에도 20초 내 적용";
  $("mAdd").textContent = "+ 새 사용자";
}
$("mBody").addEventListener("change", async e => {
  // 담당 체크박스: 그 행의 체크 상태를 모아 한 번에 저장 (여러 담당 지정 가능)
  const dc = e.target.closest("[data-uduty]");
  if (dc) {
    const uid = dc.dataset.uduty;
    const keys = [...document.querySelectorAll(`[data-uduty="${uid}"]`)]
      .filter(c => c.checked).map(c => c.dataset.dkey);
    try {
      await api("/api/users/" + uid, { method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duty: keys }) });
      const lbl = keys.length === DUTY_KEYS.length ? "전체"
        : keys.length ? keys.map(k => DUTY_LABELS[k]).join(", ") : "담당 없음 (입력 불가)";
      toast(`'${dc.dataset.uname}' 담당: ${lbl} — 접속 중이면 즉시 적용`);
      // 전체/담당없음 칩만 그 자리에서 갱신 — 표를 통째로 다시 그리면 연속 클릭이 끊긴다
      const cell = dc.closest("td");
      const old = cell.querySelector(".chip");
      if (old) old.remove();
      const tag = keys.length === DUTY_KEYS.length ? '<span class="chip ok">전체</span>'
        : keys.length === 0 ? '<span class="chip warn">담당 없음 (입력 불가)</span>' : "";
      if (tag) cell.insertAdjacentHTML("beforeend", " " + tag);
    } catch (err) {
      renderUsersTab();   // 실패 시 원복
    }
    return;
  }
  const rSel = e.target.closest("[data-urole]");
  if (!rSel) return;
  try {
    await api("/api/users/" + rSel.dataset.urole, { method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: rSel.value }) });
    toast(`'${rSel.dataset.uname}' → ${rSel.value}(으)로 변경됨 — 접속 중이면 즉시 적용`);
  } catch (err) {
    renderUsersTab();   // 실패 시 원복
  }
});
function openUserModal() {
  mstEdit = { type: "users", id: null };
  $("mstTitle").textContent = "새 사용자 등록";
  $("mstHint").textContent = "admin = 전체 · op = 시급 제외 전체 · guest = 보기 전용";
  $("mstForm").innerHTML = `
    <div class="fld"><label>아이디 *</label><input data-mf="username"></div>
    <div class="fld"><label>비밀번호 *</label><input data-mf="password" type="password"></div>
    <div class="fld"><label>권한</label><select data-mf="role">
      <option value="guest">guest (보기 전용)</option>
      <option value="op">op (시급·단가 제외 전체)</option>
      <option value="admin">admin (전체)</option></select></div>
    <div class="fld"><label>담당 (일일 입력 저장 범위 · 여러 개 선택 가능)</label>
      <div style="display:flex; flex-wrap:wrap; gap:4px 14px; padding:2px 0;">
        ${Object.entries(DUTY_LABELS).map(([k, lbl]) =>
          `<label style="display:inline-flex; align-items:center; gap:5px; font-size:12.5px; cursor:pointer; white-space:nowrap;">
            <input type="checkbox" data-newduty="${k}" checked style="width:15px; height:15px;">${lbl}</label>`).join("")}
      </div>
      <div class="hint" style="margin-top:2px;">전부 체크 = 전체 · 하나도 없으면 일일 입력 저장 불가</div></div>`;
  $("mstOverlay").classList.add("on");
}

/* ── 배합비 (BOM) ─────────────────────── */
const BOM = { pid: null, rows: [], semis: [], view: "", w: {}, q: "" };   // q = 제품 검색어 (드롭다운 좁히기) · semis = 반제품 재료
const BOM_UNITS = ["g", "kg", "ea", "매", "롤"];
async function loadBom(pid) {
  BOM.pid = pid;
  BOM.rows = (await api("/api/bom/" + pid)).map(r => ({
    material_id: r.material_id, qty_per_unit: r.qty_per_unit, unit: r.unit || "g",
    block: r.block || "", batch_qty: r.batch_qty || 0, block_yield: r.block_yield || 0,
    // 납품처 지정도 함께 실어야 재열람 후 저장 시 지정이 지워지지 않는다
    partner_id: r.partner_id || null, partner_ids: r.partner_ids || "",
    note: r.note || "" }));
  BOM.semis = [];   // (구) 반제품 재료 섹션 제거 — 반제품은 이제 자재로 배합비에 직접 넣는다
  BOM.w = {};   // 블록별 분할 무게(1개당 g) — 전체무게 ÷ 수율로 역산해 초기 표시
  BOM.loadedFor = pid;
  renderBomRows();
  await loadBomMeta(pid);
}
/* ── 배합비 버전 이력 ── 저장할 때마다 서버가 그때 배합(+버전 이름·제조 공정·관리 기준)을 버전으로 보관 */
const BOM_SPEC = [["aw", "수분활성도"], ["prod_temp", "제품온도"], ["bake_temp", "굽기 온도"], ["bake_time", "굽기 시간"]];
function bomSpecSet(sp) { sp = sp || {}; document.querySelectorAll("[data-bomspec]").forEach(i => { i.value = sp[i.dataset.bomspec] || ""; }); }
function bomSpecGet() { const o = {}; document.querySelectorAll("[data-bomspec]").forEach(i => { const v = i.value.trim(); if (v) o[i.dataset.bomspec] = v; }); return o; }
const bomSpecKey = sp => BOM_SPEC.map(([k]) => (sp || {})[k] || "").join("|");
async function loadBomMeta(pid) {
  let d = { label: "", process: "", spec: {}, versions: [] };
  try { d = await api(`/api/bom/${pid}/versions`); } catch (e) { }
  if (BOM.pid !== pid) return;
  BOM.vers = d.versions || [];
  $("bomLabel").value = d.label || ""; $("bomProcess").value = d.process || ""; $("bomVerNote").value = ""; bomSpecSet(d.spec);
  const v = BOM.vers[0];
  $("bomVerInfo").innerHTML = v ? `현재 <b>v${v.ver}</b> · ${esc(v.saved_at)}${v.saved_by ? " · " + esc(v.saved_by) : ""} · 이력 ${BOM.vers.length}개`
    : "아직 저장 이력이 없습니다 — 저장하면 v1로 보관됩니다";
  $("bomMeta").style.display = mTab === "bom" ? "flex" : "none";
}
const bvCount = r => COUNT_UNITS.has(String(r.mat_unit || "").trim()) && Number(r.pack_count) > 0;
function bvG(r) {   // 1배 투입량(g) — 엑셀과 같은 계산
  const y = Number(r.block_yield) || 0;
  let g = Number(r.batch_qty) || (y ? Number(r.qty_per_unit || 0) * y : Number(r.qty_per_unit || 0));
  if (String(r.unit || "g").toLowerCase() === "kg") g *= 1000;
  return Math.round(g * 1000) / 1000;
}
function bvDiff(prev, cur) {   // 직전 버전 대비 — 같은 배합(반죽/토핑) 안의 같은 자재끼리 비교
  const key = r => (r.block || "") + "|" + r.material_id;
  const pm = new Map((prev || []).map(r => [key(r), r])), cm = new Map(cur.map(r => [key(r), r]));
  const st = {};
  cur.forEach(r => { const p = pm.get(key(r));
    st[key(r)] = !prev ? "" : !p ? "add" : (bvCount(r) ? "" : Math.abs(bvG(p) - bvG(r)) > 1e-6 ? "chg" : ""); });
  const removed = prev ? prev.filter(r => !cm.has(key(r))) : [];
  const n = { add: Object.values(st).filter(x => x === "add").length, chg: Object.values(st).filter(x => x === "chg").length, del: removed.length };
  return { st, removed, n, pm, key };
}
const BH = { vers: [], sel: null };
// 직전 대비 증감 — "+6,930g (×100)" / "+10.8g (+44%)" / "−3g (−12%)"
function bhDelta(a, b) {
  const d = Math.round((b - a) * 1000) / 1000; if (!d) return "";
  const r = a > 0 ? b / a : 0;
  const pc = a > 0 ? Math.abs(d / a * 100) : 0, pcs = pc >= 10 ? String(Math.round(pc)) : pc >= 0.1 ? pc.toFixed(1) : "";
  const rel = !(a > 0) ? "" : r >= 2 ? `×${r >= 10 ? Math.round(r) : r.toFixed(1)}` : pcs ? `${d > 0 ? "+" : "−"}${pcs}%` : "";
  return `<div style="font-size:11px; font-weight:700; color:${d > 0 ? "#c0392b" : "#1f5fd6"};">${d > 0 ? "▲ +" : "▼ −"}${NF(Math.abs(d))}g${rel ? ` (${rel})` : ""}</div>`;
}
async function openBomHist() {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  const d = await api(`/api/bom/${BOM.pid}/versions`);
  BH.vers = d.versions || [];
  if (!BH.vers.length) return toast("이 제품은 배합비가 없어 이력이 없습니다");
  BH.sel = BH.vers[0].id;
  $("bhTitle").textContent = `🕘 배합비 이력 — ${(productById(BOM.pid) || {}).name || ""}`;
  renderBomHist();
  $("bomHistOverlay").classList.add("on");
}
window.closeBomHist = () => $("bomHistOverlay").classList.remove("on");
const BH_KIND = { base: "기록 시작 전", replace: "자재 교체", delete: "삭제" };
function renderBomHist() {
  $("bhList").innerHTML = BH.vers.map((v, i) => {
    const prev = BH.vers[i + 1];
    const df = bvDiff(prev ? prev.rows : null, v.rows);
    const sum = !prev ? `${v.rows.length}종` : [df.n.add && `+${df.n.add}`, df.n.del && `−${df.n.del}`, df.n.chg && `변경 ${df.n.chg}`,
      prev.process !== v.process && "공정", bomSpecKey(prev.spec) !== bomSpecKey(v.spec) && "관리 기준", prev.label !== v.label && "이름"].filter(Boolean).join(" · ") || "변경 없음";
    return `<button class="bh-item ${v.id === BH.sel ? "on" : ""}" data-bhv="${v.id}">
      <div style="display:flex; align-items:center; gap:6px;"><b class="num">v${v.ver}</b>${i === 0 ? '<span class="chip cat" style="background:#e3f4e8; color:#1d7a3e;">현재</span>' : ""}
        ${BH_KIND[v.kind] ? `<span class="chip cat">${BH_KIND[v.kind]}</span>` : ""}<b style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(v.label || "")}</b></div>
      <div class="auto num" style="font-size:11.5px; margin-top:2px;">${esc(v.saved_at)}${v.saved_by ? " · " + esc(v.saved_by) : ""} · ${esc(sum)}</div>
      ${v.note ? `<div style="font-size:11.5px; margin-top:2px; color:var(--muted);">${esc(v.note)}</div>` : ""}</button>`;
  }).join("") + (ROLE === "admin" && BH.vers.length > 1
    ? `<div style="padding:10px; text-align:center;"><button class="btn ghost sm" data-bhdelold style="color:var(--crit); border-color:var(--crit);" title="현재 버전 v${BH.vers[0].ver}만 남기고 이전 이력을 모두 지웁니다">🗑 이전 이력 모두 삭제 (${BH.vers.length - 1}개)</button></div>` : "");
  const i = BH.vers.findIndex(v => v.id === BH.sel), v = BH.vers[i], prev = BH.vers[i + 1];
  if (!v) { $("bhDetail").innerHTML = ""; return; }
  const df = bvDiff(prev ? prev.rows : null, v.rows);
  const SEC = { "반죽": "🍞 반죽 배합", "토핑": "🍪 토핑 배합", "": "구분 없음" };
  const weigh = v.rows.filter(r => !bvCount(r)), cnt = v.rows.filter(bvCount);
  let html = "";
  ["반죽", "토핑", ""].forEach(b => {
    const items = weigh.filter(r => (r.block || "") === b);
    const gone = df.removed.filter(r => (r.block || "") === b && !bvCount(r));
    if (!items.length && !gone.length) return;
    const tot = items.reduce((s, r) => s + bvG(r), 0);
    const ptot = prev ? prev.rows.filter(r => !bvCount(r) && (r.block || "") === b).reduce((s, r) => s + bvG(r), 0) : 0;
    const pctCell = (r, p) => { const cp = tot ? bvG(r) / tot * 100 : null;
      if (cp == null) return "—";
      if (!p || !ptot) return cp.toFixed(1);
      const pp = bvG(p) / ptot * 100, dd = Math.round((cp - pp) * 10) / 10;
      return cp.toFixed(1) + (Math.abs(dd) >= 0.1 ? `<div style="font-size:11px; color:${dd > 0 ? "#c0392b" : "#1f5fd6"};">${pp.toFixed(1)} → ${dd > 0 ? "▲ +" : "▼ −"}${Math.abs(dd).toFixed(1)}%p</div>` : ""); };
    const y = Number((items.find(r => Number(r.block_yield) > 0) || {}).block_yield) || 0;
    html += `<tr><td colspan="5" style="background:var(--bg); font-weight:700; font-size:12.5px;">${SEC[b]}${y ? ` <span class="auto num" style="font-weight:400">· 1배합 ≈ ${NF(Math.round(y))}개</span>` : ""}</td></tr>`
      + items.map((r, k) => { const s = df.st[df.key(r)], p = df.pm.get(df.key(r));
        return `<tr><td class="num auto">${k + 1}</td><td class="${s === "add" ? "bh-add" : ""}">${esc(r.name)}</td>
          <td class="r num ${s === "chg" ? "bh-chg" : ""}">${NF(bvG(r))}</td><td class="r num">${pctCell(r, s === "chg" ? p : null)}</td>
          <td class="auto" style="font-size:11.5px; white-space:nowrap;">${s === "add" ? '<span class="bh-add">추가</span>' : s === "chg" ? `<span class="bh-chg">${NF(bvG(p))} → ${NF(bvG(r))}</span>${bhDelta(bvG(p), bvG(r))}` : ""}</td></tr>`; }).join("")
      + gone.map(r => `<tr><td></td><td class="bh-del">${esc(r.name)}</td><td class="r num bh-del">${NF(bvG(r))}</td><td></td><td style="font-size:11.5px;"><span class="bh-del" style="text-decoration:none;">삭제</span></td></tr>`).join("")
      + `<tr><td></td><td style="font-weight:700;">${b && weigh.some(r => (r.block || "") !== b) ? "소계" : "합계"}</td><td class="r num" style="font-weight:700;">${NF(Math.round(tot * 10) / 10)}</td><td class="r num">100.0</td><td></td></tr>`;
  });
  const goneCnt = df.removed.filter(bvCount);
  if (cnt.length || goneCnt.length)
    html += `<tr><td colspan="5" style="background:var(--bg); font-weight:700; font-size:12.5px;">📦 포장·부자재 (개수 자재)</td></tr>`
      + cnt.map((r, k) => `<tr><td class="num auto">${k + 1}</td><td class="${df.st[df.key(r)] === "add" ? "bh-add" : ""}">${esc(r.name)}</td><td colspan="2" class="auto">개입수 ${NF(r.pack_count)}</td><td class="auto" style="font-size:11.5px;">${df.st[df.key(r)] === "add" ? '<span class="bh-add">추가</span>' : ""}</td></tr>`).join("")
      + goneCnt.map(r => `<tr><td></td><td class="bh-del">${esc(r.name)}</td><td colspan="2"></td><td style="font-size:11.5px; color:var(--crit);">삭제</td></tr>`).join("");
  const procChanged = prev && prev.process !== v.process;
  $("bhDetail").innerHTML = `
    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
      <b style="font-size:15px;">v${v.ver}${v.label ? " · " + esc(v.label) : ""}</b>
      <span class="auto num" style="font-size:12px;">${esc(v.saved_at)}${v.saved_by ? " · " + esc(v.saved_by) : ""}${prev ? ` · v${prev.ver} 대비 변경 표시` : ""}</span>
      <span class="spacer"></span>
      <button class="btn sm" data-bhxlsx="${v.id}">📥 이 버전 엑셀</button>
      ${ROLE === "admin" && BH.vers[0].id !== v.id ? `<button class="btn sm" data-bhdel="${v.id}" style="color:var(--crit); border-color:var(--crit);" title="이 버전 이력을 지웁니다 (지금 배합비에는 영향 없음)">🗑 이 버전 삭제</button>` : ""}
      ${v.rows.length && BH.vers[0].id !== v.id ? `<button class="btn sm" data-bhrestore="${v.id}" title="이 버전 내용을 편집기에 불러옵니다 — [배합비 저장]을 눌러야 새 버전으로 확정됩니다">↩ 편집기로 불러오기</button>` : ""}
    </div>
    ${v.note ? `<div style="font-size:12.5px; margin-bottom:8px;">📝 ${esc(v.note)}</div>` : ""}
    <div style="display:flex; gap:14px; flex-wrap:wrap; align-items:flex-start;">
      <div style="flex:1 1 auto; min-width:max-content;"><table style="font-size:12.5px;">
        <thead><tr><th style="width:34px">NO.</th><th>원료명</th><th class="r">1배 투입량 (g)</th><th class="r">배합비 (%)</th><th>직전 대비</th></tr></thead>
        <tbody>${html || '<tr><td colspan="5" class="auto">배합이 없습니다 (삭제된 상태)</td></tr>'}</tbody></table></div>
      <div style="flex:1 1 280px; min-width:260px;">
        <div style="font-weight:700; font-size:12.5px; margin-bottom:4px;">제조 공정 ${procChanged ? '<span class="bh-chg" style="font-size:11.5px;">· 직전 버전과 다름</span>' : ""}</div>
        <div style="white-space:pre-wrap; font-size:12.5px; line-height:1.6; border:1px solid var(--line); border-radius:8px; padding:8px 10px; min-height:60px;">${v.process ? esc(v.process) : '<span class="auto">입력된 제조 공정이 없습니다</span>'}</div>
        ${procChanged && prev.process ? `<details style="margin-top:6px; font-size:12px;"><summary class="auto" style="cursor:pointer;">v${prev.ver} 제조 공정 보기</summary>
          <div style="white-space:pre-wrap; line-height:1.6; color:var(--muted); padding:6px 2px;">${esc(prev.process)}</div></details>` : ""}
        ${(() => { const sp = v.spec || {}, ps = prev ? (prev.spec || {}) : null;
          if (!BOM_SPEC.some(([k]) => sp[k] || (ps && ps[k]))) return "";
          return `<div style="font-weight:700; font-size:12.5px; margin:10px 0 4px;">관리 기준</div>
          <table style="font-size:12.5px;"><tbody>${BOM_SPEC.map(([k, lb]) => { const ch = ps && (ps[k] || "") !== (sp[k] || "");
            return `<tr><td class="auto" style="white-space:nowrap;">${lb}</td><td class="${ch ? "bh-chg" : ""}">${sp[k] ? esc(sp[k]) : '<span class="auto">—</span>'}${ch ? ` <span class="auto" style="font-size:11.5px;">(v${prev.ver}: ${esc(ps[k] || "없음")})</span>` : ""}</td></tr>`; }).join("")}</tbody></table>`; })()}
      </div>
    </div>`;
}
async function bhDelete(vid) {
  const all = vid === 0, v = BH.vers.find(z => z.id === vid);
  const msg = all ? `현재 버전 v${BH.vers[0].ver}만 남기고 이전 이력 ${BH.vers.length - 1}개를 모두 삭제할까요?\n\n삭제한 이력은 되돌릴 수 없습니다. (지금 배합비 내용은 그대로입니다)`
    : `v${v.ver}${v.label ? " · " + v.label : ""} (${v.saved_at}) 이력을 삭제할까요?\n\n삭제한 이력은 되돌릴 수 없습니다. (지금 배합비 내용은 그대로입니다)`;
  if (!confirm(msg)) return;
  try { await api(`/api/bom/${BOM.pid}/versions/${vid}`, { method: "DELETE" }); } catch (e) { return; }
  const d = await api(`/api/bom/${BOM.pid}/versions`);
  BH.vers = d.versions || [];
  if (!BH.vers.some(z => z.id === BH.sel)) BH.sel = BH.vers[0] && BH.vers[0].id;
  renderBomHist();
  loadBomMeta(BOM.pid);   // 편집기 아래 '현재 vN · 이력 N개' 갱신
  toast(all ? "이전 이력을 삭제했습니다" : `v${v.ver} 이력을 삭제했습니다`);
}
$("bhList").addEventListener("click", e => {
  if (e.target.closest("[data-bhdelold]")) { bhDelete(0); return; }
  const b = e.target.closest("[data-bhv]"); if (!b) return;
  BH.sel = +b.dataset.bhv; renderBomHist();
});
$("bhDetail").addEventListener("click", e => {
  const x = e.target.closest("[data-bhxlsx]");
  if (x) { downloadFile(`/api/bom/${BOM.pid}/xlsx?ver_id=${x.dataset.bhxlsx}`); return; }
  const dl = e.target.closest("[data-bhdel]"); if (dl) { bhDelete(+dl.dataset.bhdel); return; }
  const rs = e.target.closest("[data-bhrestore]");
  if (!rs) return;
  const v = BH.vers.find(z => z.id === +rs.dataset.bhrestore); if (!v) return;
  const gone = v.rows.filter(r => !materialById(r.material_id));
  BOM.rows = v.rows.filter(r => materialById(r.material_id)).map(r => ({ material_id: r.material_id,
    qty_per_unit: r.qty_per_unit, unit: r.unit || "g", block: r.block || "", batch_qty: r.batch_qty || 0,
    block_yield: r.block_yield || 0, partner_ids: r.partner_ids || "", partner_id: null, note: r.note || "" }));
  BOM.w = {};
  $("bomLabel").value = v.label || ""; $("bomProcess").value = v.process || ""; bomSpecSet(v.spec);
  $("bomVerNote").value = `v${v.ver}로 되돌림`;
  renderBomRows();
  closeBomHist();
  toast(`v${v.ver} 내용을 불러왔습니다 — [배합비 저장]을 누르면 새 버전으로 확정됩니다`
    + (gone.length ? ` (지금은 없는 자재 ${gone.length}종 제외: ${gone.map(r => r.name).join(", ")})` : ""));
});
/* 서버가 만든 파일(엑셀 등) 받기 — 오류면 메시지를 토스트로 */
async function downloadFile(url) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) { let m = "파일을 만들지 못했습니다"; try { m = (await res.json()).detail || m; } catch (e) { } toast(m); return; }
  const cd = res.headers.get("Content-Disposition") || "";
  const mm = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const name = mm ? decodeURIComponent(mm[1]) : "download.xlsx";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob()); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`📥 ${name} 저장됨`);
}
$("bomHistBtn").onclick = openBomHist;
/* ── 배합비 엑셀 불러오기 — 서버가 시트별로 원료명·투입량(g)·제조 공정을 읽고 자재를 자동 매칭 → 확인 후 편집기에 넣기 */
const BI = { sheets: [], i: 0, file: "" };
$("bomImpBtn").onclick = () => { $("bomImpFile").value = ""; $("bomImpFile").click(); };
$("bomImpFile").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  const data = await new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f); });
  let d;
  try { d = await api("/api/bom/parse_xlsx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data }) }); }
  catch (err) { return; }   // api가 토스트
  BI.file = f.name;
  BI.sheets = d.sheets.map(s => ({ ...s, pick: s.rows.map(r => r.match ? r.match.id : ""),
    pid: s.product_id || "", labelIn: s.label || "" }));
  BI.i = 0;
  $("biTitle").textContent = `📤 배합비 엑셀 불러오기 — ${f.name}`;
  renderBomImp();
  $("bomImpOverlay").classList.add("on");
});
window.closeBomImp = () => $("bomImpOverlay").classList.remove("on");
function biMatOptions(sel, cands) {
  const o = m => `<option value="${m.id}" ${+sel === m.id ? "selected" : ""}>${esc(m.name)}</option>`;
  const grp = (lbl, arr) => arr.length ? `<optgroup label="${lbl}">${arr.map(o).join("")}</optgroup>` : "";
  const cs = (cands || []).map(c => materialById(c.id)).filter(Boolean);
  return `<option value="">— 넣지 않음 (선택 필요)</option>` + grp("비슷한 이름", cs)
    + grp("🧫 반제품", (M.semi || []).filter(m => m.status !== "중단")) + grp("원재료", M.raw.filter(m => m.status !== "중단"))
    + grp("부재료", M.sub.filter(m => m.status !== "중단"));
}
function renderBomImp() {
  const s = BI.sheets[BI.i]; if (!s) return;
  $("biMatDl").innerHTML = (M.semi || []).concat(M.raw, M.sub).filter(m => m.status !== "중단")
    .map(m => `<option value="${esc(m.name)}">`).join("");
  $("biSheets").style.display = BI.sheets.length > 1 ? "flex" : "none";
  $("biSheets").innerHTML = BI.sheets.map((x, k) => `<button data-bis="${k}" class="${k === BI.i ? "on" : ""}">${esc(x.name || x.sheet)}${x.labelIn ? " " + esc(x.labelIn) : ""}</button>`).join("");
  const prods = M.product.filter(p => p.status !== "단종").slice().sort((a, b) => a.name.localeCompare(b.name, "ko"));
  $("biProd").innerHTML = `<option value="">— 제품 선택 —</option>`
    + (s.name ? `<option value="__new__" ${s.pid === "__new__" ? "selected" : ""}>➕ 새 제품으로 등록: ${esc(s.name)}</option>` : "")
    + prods.map(p => `<option value="${p.id}" ${String(s.pid) === String(p.id) ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("biLabel").value = s.labelIn;
  $("biBlockFld").style.display = s.rows.some(r => r.block) ? "none" : "";   // 엑셀에 반죽/토핑 구분이 있으면 그대로
  $("biRows").innerHTML = s.rows.map((r, k) => {
    const pk = s.pick[k], how = pk && r.match && +pk === r.match.id ? r.match.how : (pk ? "manual" : "");
    const st = how === "exact" ? '<span style="color:var(--ok); font-weight:700;">✔ 일치</span>'
      : how === "guess" ? '<span style="color:#c76a00; font-weight:700;">≈ 추정 · 확인</span>'
      : how === "manual" ? '<span style="color:var(--ok);">✔ 선택함</span>' : '<span style="color:var(--crit); font-weight:700;">⚠ 선택 필요</span>';
    return `<tr><td class="num auto">${k + 1}</td>
      <td>${esc(r.name)}${r.block ? ` <span class="chip cat">${esc(r.block)}</span>` : ""}${r.count ? ' <span class="chip cat">포장</span>' : ""}</td>
      <td class="r num">${r.count ? "—" : NF(r.g)}</td>
      <td style="white-space:nowrap;"><select class="mini-sel" data-bipick="${k}" style="max-width:300px;">${biMatOptions(pk, r.cands)}</select>
        <input class="mini-input" data-bisearch="${k}" list="biMatDl" placeholder="🔍 검색" title="자재 이름 일부를 입력하고 목록에서 고르면 왼쪽 칸에 들어갑니다" style="width:110px; text-align:left;"></td>
      <td style="white-space:nowrap; font-size:12px;">${st}</td></tr>`;
  }).join("");
  $("biProcView").innerHTML = s.process ? esc(s.process) : '<span class="auto">제조 공정 없음</span>';
  const n = { ok: 0, guess: 0, none: 0 };
  s.rows.forEach((r, k) => { const pk = s.pick[k]; if (!pk) n.none++; else if (r.match && +pk === r.match.id && r.match.how === "guess") n.guess++; else n.ok++; });
  $("biSum").innerHTML = `원료 ${s.rows.length}종 · 넣을 것 <b>${n.ok + n.guess}</b>${n.guess ? ` (추정 ${n.guess} 확인)` : ""}${n.none ? ` · <span style="color:var(--crit)">선택 안 함 ${n.none} (빠짐)</span>` : ""}`;
}
$("biSheets").addEventListener("click", e => {
  const b = e.target.closest("[data-bis]"); if (!b) return;
  BI.i = +b.dataset.bis; renderBomImp();
});
// 검색칸: 목록에서 고르면(=이름이 정확히 일치) 그 자재로 지정
function biSearchPick(inp) {
  const v = inp.value.trim(); if (!v) return false;
  const all = (M.semi || []).concat(M.raw, M.sub).filter(m => m.status !== "중단");
  const m = all.find(x => x.name === v); if (!m) return false;
  BI.sheets[BI.i].pick[+inp.dataset.bisearch] = m.id;
  renderBomImp(); return true;
}
$("biRows").addEventListener("input", e => { const s = e.target.closest("[data-bisearch]"); if (s) biSearchPick(s); });
$("biRows").addEventListener("keydown", e => {
  const s = e.target.closest("[data-bisearch]"); if (!s || e.key !== "Enter") return;
  e.preventDefault();
  if (biSearchPick(s)) return;
  const q = s.value.trim().toLowerCase(); if (!q) return;   // Enter: 이름에 검색어가 들어간 자재가 하나뿐이면 그것으로
  const hits = (M.semi || []).concat(M.raw, M.sub).filter(m => m.status !== "중단" && (m.name || "").toLowerCase().includes(q));
  if (hits.length === 1) { s.value = hits[0].name; biSearchPick(s); }
  else toast(hits.length ? `'${s.value.trim()}'이(가) 들어간 자재가 ${hits.length}개입니다 — 목록에서 골라 주세요` : `'${s.value.trim()}'이(가) 들어간 자재가 없습니다`);
});
$("biRows").addEventListener("change", e => {
  const sel = e.target.closest("[data-bipick]"); if (!sel) return;
  BI.sheets[BI.i].pick[+sel.dataset.bipick] = sel.value ? +sel.value : "";
  renderBomImp();
});
$("biProd").addEventListener("change", e => { BI.sheets[BI.i].pid = e.target.value; });
$("biLabel").addEventListener("input", e => { BI.sheets[BI.i].labelIn = e.target.value; });
$("biApply").onclick = async () => {
  const s = BI.sheets[BI.i]; if (!s) return;
  let pid = $("biProd").value;
  if (!pid) return toast("넣을 제품을 선택하세요 (없으면 '➕ 새 제품으로 등록')");
  const picked = s.rows.map((r, k) => ({ r, mid: s.pick[k] })).filter(x => x.mid);
  if (!picked.length) return toast("넣을 자재가 없습니다 — 프로그램 자재를 골라 주세요");
  if (pid === "__new__") {
    try { const r = await api("/api/masters/product", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: s.name, status: "판매중" }) }); pid = r.id; }
    catch (err) { return; }
    await reloadMaster("product");
  }
  pid = +pid;
  const mode = $("biMode").value, blk = $("biBlock").value;
  BOM.pid = pid; BOM.q = ""; $("bomProdSearch").value = "";
  await loadBom(pid);   // 그 제품의 지금 배합·버전 정보
  // 블록별 1개 분할 무게(g) = 지금 전체무게 ÷ 1배합 수율 — 새 배합에도 그대로 써서 1배합 생산수량을 다시 계산
  const oldW = {};
  ["반죽", "토핑"].forEach(b => { const y = Number(BOM.rows.find(r => r.block === b && Number(r.block_yield) > 0)?.block_yield) || 0;
    const t = blockTotal(b); if (y > 0 && t > 0) oldW[b] = Math.round(t / y * 100) / 100; });
  const yOf = b => Number(BOM.rows.find(r => r.block === b && Number(r.block_yield) > 0)?.block_yield) || 0;
  const add = picked.map(({ r, mid }) => { const b = r.block || blk;
    return { material_id: mid, qty_per_unit: 0, unit: "g", block: b, batch_qty: r.count ? 0 : r.g,
      block_yield: mode === "append" ? yOf(b) : 0, partner_ids: "", partner_id: null, note: "" }; });
  BOM.rows = mode === "append" ? BOM.rows.concat(add) : add;
  BOM.w = {};
  $("bomLabel").value = $("biLabel").value.trim();
  if ($("biProc").checked && s.process) $("bomProcess").value = s.process;
  const _sp = s.spec || {};
  if ($("biProc").checked && Object.keys(_sp).length) bomSpecSet({ ...bomSpecGet(), ..._sp });   // 엑셀에 있는 관리 기준만 덮어씀
  $("bomVerNote").value = `엑셀 불러오기: ${BI.file}${BI.sheets.length > 1 ? " [" + s.sheet + "]" : ""}`;
  closeBomImp();
  await renderBomTab();
  Object.entries(oldW).forEach(([b, w]) => { if (BOM.rows.some(r => r.block === b)) { BOM.w[b] = w; } });
  renderBomRows();
  Object.keys(BOM.w).forEach(b => recalcBlock(b));
  const skipped = s.rows.length - picked.length;
  toast(`'${(productById(pid) || {}).name}'에 ${picked.length}종 넣었습니다${skipped ? ` (${skipped}종 빠짐)` : ""} — `
    + (Object.keys(BOM.w).length ? "분할 무게는 지금 값을 그대로 썼습니다 · " : "위 '분할 무게'를 넣으면 1배합 생산수량이 계산됩니다 · ")
    + "확인 후 [배합비 저장]");
};
$("bomXlsx").onclick = () => {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  downloadFile(`/api/bom/${BOM.pid}/xlsx`);
};
$("bomXlsxAll").onclick = () => downloadFile("/api/bomxlsx/all");
function rowYield(r) {   // 그 행이 속한 배합 블록의 1배합당 생산수량 (없으면 제품 도우 수율)
  return Number(r.block_yield) || bomYield();
}
function blockTotal(b) {  // 블록 전체 무게 (자재 소요량 합, g)
  return BOM.rows.filter(r => r.block === b)
    .reduce((s, r) => s + (Number(r.batch_qty) || 0), 0);
}
/* 블록 계산 바: 전체 무게(자동 합계) ÷ 분할 무게(입력) = 1배합당 생산수량 — 공장 산정 공식 */
function renderBomBlocks() {
  const box = $("bomBlocks");
  const blocks = BOM.pid ? [...new Set(BOM.rows.map(r => r.block).filter(b => b))]
    .sort((a, b) => (a === "토핑") - (b === "토핑")) : [];
  if (!blocks.length) { box.style.display = "none"; return; }
  box.style.display = "flex";
  box.innerHTML = blocks.map(b => {
    const total = blockTotal(b);
    const y = Number(BOM.rows.find(r => r.block === b && Number(r.block_yield) > 0)?.block_yield) || 0;
    const w = BOM.w[b] ?? (y > 0 && total > 0 ? Math.round(total / y * 100) / 100 : "");
    return `<span class="chip cat">${b} 배합</span>
      <span class="num">전체 <b data-btotal="${b}">${NF(Math.round(total))}</b> g ÷ 분할 무게</span>
      <input class="mini-input num" data-bw="${b}" value="${w}" style="width:64px" title="1개당 ${b} 무게 (g)"> g
      <span class="num">= 1배합 ≈ <b data-byield="${b}">${y ? NF(Math.round(y)) : "—"}</b>개</span>`;
  }).join('<span style="width:16px"></span>');
}
/* 블록 재계산: 분할 무게가 있으면 수율 = 전체무게 ÷ 분할무게, 각 행 1개당도 갱신 (제자리 — 포커스 유지) */
function recalcBlock(b) {
  const total = blockTotal(b);
  const tEl = $("bomBlocks").querySelector(`[data-btotal="${b}"]`);
  if (tEl) tEl.textContent = NF(Math.round(total));
  const w = Number(BOM.w[b]) || 0;
  if (!(w > 0) || !(total > 0)) return;
  const y = total / w;
  BOM.rows.forEach(r => {
    if (r.block !== b) return;
    r.block_yield = y;
    if (Number(r.batch_qty) > 0) r.qty_per_unit = Number(r.batch_qty) / y;
  });
  const yEl = $("bomBlocks").querySelector(`[data-byield="${b}"]`);
  if (yEl) yEl.textContent = NF(Math.round(y));
  // 계산 셀은 data 속성으로 찾는다 — 모드(1배합당/1개당)·개수 자재(colspan)마다 열 위치가 달라
  // 인덱스로 쓰면 단위 select나 납품처 칸을 덮어쓴다
  document.querySelectorAll("#mBody tr[data-bi]").forEach(tr => {
    const r = BOM.rows[+tr.dataset.bi];
    if (!r || r.block !== b) return;
    const per = tr.querySelector("[data-bper]"), k = tr.querySelector("[data-bk]");
    if (per) per.textContent = r.qty_per_unit ? NF(Math.round(r.qty_per_unit * 10000) / 10000) : "—";
    if (k) k.textContent = perThousand(r);
  });
}
$("bomBlocks").addEventListener("input", e => {
  const b = e.target.dataset.bw;
  if (!b) return;
  BOM.w[b] = Number(String(e.target.value).replace(/,/g, "")) || 0;
  recalcBlock(b);
});
function bomYield() {
  const p = productById(BOM.pid);
  return p && p.batch_yield > 0 ? p.batch_yield : 0;
}
async function renderBomTab() {
  // 제품 = 제품탭 기준 드롭다운 — 반죽/토핑 배합이 있는 제품은 '제품 — 반죽', '제품 — 토핑' 항목으로 분리
  // 배합비 자재 검색 = 원·부재료 + 반제품(자재) (반제품도 빵 재료로 넣을 수 있음)
  $("qaMaterials").innerHTML = M.raw.concat(M.sub, M.semi || []).map(o => `<option value="${esc(o.name)}">`).join("");
  // 제품 검색 자동완성 전용 datalist — 완제품만 (반제품은 이제 자재)
  $("bomProdList").innerHTML = M.product.filter(p => p.status !== "단종")
    .map(o => `<option value="${esc(o.name)}">`).join("");
  await ensureBomAll();
  const has = new Set(Object.keys(BOMALL).map(Number));
  const all = M.product.filter(p => p.status !== "단종")
    .slice().sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const q = (BOM.q || "").toLowerCase();
  const prods = q ? all.filter(p => p.name.toLowerCase().includes(q)) : all;
  const withB = prods.filter(p => has.has(p.id));
  const without = prods.filter(p => !has.has(p.id));
  if (!BOM.pid && prods.length) BOM.pid = (withB[0] || prods[0]).id;
  const cur = productById(BOM.pid);
  const keepCur = q && cur && !prods.some(p => p.id === BOM.pid);
  const opt = p => `<option value="${p.id}" ${p.id === BOM.pid ? "selected" : ""}>${esc(p.name)}${has.has(p.id) ? "" : " · 미등록"}</option>`;
  $("bomProdSel").innerHTML =
    (withB.length ? `<optgroup label="✔ 배합비 등록 (${withB.length})">${withB.map(opt).join("")}</optgroup>` : "")
    + (without.length ? `<optgroup label="배합비 미등록 (${without.length})">${without.map(opt).join("")}</optgroup>` : "")
    + (keepCur ? `<optgroup label="— 현재 선택 (검색 결과 아님)"><option value="${cur.id}" data-cur selected>${esc(cur.name)}</option></optgroup>` : "")
    || `<option value="">검색 결과 없음</option>`;
  const allWith = all.filter(p => has.has(p.id)).length;
  $("bomCount").textContent = q
    ? `검색 ${prods.length}건 / 전체 ${all.length}제품 (배합비 등록 ${allWith})`
    : `배합비 등록 ${allWith} / 전체 ${all.length}제품`;
  // 복사 목록은 검색과 무관하게 배합비 있는 제품 전체 (검색으로 좁히면 복사할 대상을 못 찾는다)
  $("bomCopySel").innerHTML = `<option value="">다른 제품 배합비 복사…</option>` +
    all.filter(p => has.has(p.id) && p.id !== BOM.pid)
      .map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  $("mAdd").style.display = "none";        // 하단 추가 버튼·검색 제거 — 배합은 각 섹션 헤더의 검색/버튼으로 추가
  $("bomAddSearch").style.display = "none";
  // 배합비가 등록된 제품일 때만 '배합비 삭제' 노출 (admin)
  $("bomDelete").style.display = (ROLE === "admin" && BOM.pid && has.has(BOM.pid)) ? "" : "none";
  $("mHint").textContent = "1배합당 소요량(g) 기준으로 편집합니다 · 반죽/토핑 각 섹션 옆의 🔍 검색으로 자재를 추가합니다 · 저장은 제품 단위(두 배합 함께 보존)";
  if (BOM.pid && BOM.loadedFor !== BOM.pid) { loadBom(BOM.pid); return; }
  renderBomRows();
}
$("bomProdSel").addEventListener("change", e => {
  const pid = +e.target.value;
  if (!pid) return;
  BOM.pid = pid;
  // 제품을 고르면 검색은 역할이 끝났다 — 해제해 목록을 전체로 되돌린다.
  // (안 그러면 고른 제품이 '현재 선택 (검색 결과 아님)'으로 밀려 목록이 헷갈린다)
  BOM.q = ""; $("bomProdSearch").value = "";
  renderBomTab();
});
/* 제품 검색 — 다른 기준정보 탭(#mFilter)과 동일하게 전용 datalist(#bomProdList) 자동완성.
   입력하면 검은 자동완성 목록이 좁혀지고, 옆 select 목록도 함께 좁힌다.
   목록에서 이름을 고르거나(정확 일치) 입력이 멈추면(250ms)·Enter로 편집기에 그 제품을 연다. */
async function bomOpenFirstMatch() {
  await ensureBomAll();
  const first = $("bomProdSel").querySelector("option[value]:not([value='']):not([data-cur])");
  if (!first) return;                       // 검색 결과 없음 — 조용히 현재 상태 유지
  const pid = +first.value;
  if (pid === BOM.pid) return;              // 이미 열려 있으면 그대로
  BOM.pid = pid;
  renderBomTab();
}
let bomSearchTimer = null;
$("bomProdSearch").addEventListener("input", e => {
  const v = e.target.value.trim();
  const hit = v ? M.product.find(p => p.status !== "단종" && p.name === v) : null;
  if (hit) {                       // 자동완성에서 정확한 이름 선택 → 즉시 그 제품 열기
    clearTimeout(bomSearchTimer);
    BOM.pid = hit.id;
    BOM.q = ""; e.target.value = "";
    renderBomTab();
    return;
  }
  BOM.q = v;
  renderBomTab();                  // 옆 select 목록을 좁힌다 (datalist는 브라우저가 자동 필터)
  clearTimeout(bomSearchTimer);
  if (v) bomSearchTimer = setTimeout(bomOpenFirstMatch, 250);   // 잠깐 멈추면 편집기 미리보기
});
$("bomProdSearch").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  clearTimeout(bomSearchTimer);
  bomOpenFirstMatch();
});
// 미등록 제품에 기존 제품의 배합비를 복사 (제품명이 달라 임포트 매칭이 안 된 경우의 수동 매칭)
$("bomCopyBtn").onclick = async () => {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  const src = +$("bomCopySel").value;
  if (!src) return toast("복사해올 제품을 먼저 선택하세요 ('다른 제품 배합비 복사…')");
  await ensureBomAll();
  const rows = BOMALL[src] || [];
  if (!rows.length) return toast("선택한 제품의 배합비가 없습니다");
  const srcName = (productById(src) || {}).name || "?";
  if (BOM.rows.length && !confirm(`편집 중인 배합 ${BOM.rows.length}행을 '${srcName}' 배합비로 교체할까요?`)) return;
  BOM.rows = rows.map(r => ({ material_id: r.material_id, qty_per_unit: r.qty_per_unit,
    unit: r.unit || "g", block: r.block || "", batch_qty: r.batch_qty || 0,
    block_yield: r.block_yield || 0, note: `${srcName} 배합 복사` }));
  renderBomRows();
  toast(`'${srcName}' 배합비 ${rows.length}종 복사됨 — [배합비 저장]으로 확정하세요`);
};
function perThousand(r) {
  if (!r.qty_per_unit) return "—";
  const v = Number(r.qty_per_unit) * 1000;
  if (r.unit === "g") return NF(v / 1000) + " kg";
  return NF(v) + " " + r.unit;
}
function renderBomRows() {
  const all = M.raw.concat(M.sub);
  const y = bomYield();
  renderBomBlocks();   // 전체무게 ÷ 분할무게 = 수율 계산 바
  const hasBlocks = BOM.rows.some(r => r.block);
  const chip = $("bomYieldChip");
  chip.style.display = BOM.pid && !hasBlocks ? "" : "none";   // 계산 바가 있으면 칩 생략
  chip.textContent = y
    ? `1배합 ≈ ${NF(Math.round(y))}개`
    : "⚠ 1배합당 생산수량 미등록 (제품 수정 또는 아래 분할 무게로 계산)";
  // 반죽/토핑은 **항상** 1배합당(g) 기준으로 편집한다.
  // 전체무게 합계·분할무게 수율 계산이 전부 batch_qty(1배합당) 기준이라, 여기서 1개당으로 받으면
  // 신규 등록 제품의 전체무게가 0으로 남는다. 1배합 생산수량은 분할 무게로 역산하면 되므로
  // '1배합당 생산수량 미등록'이어도 입력 기준은 바꾸지 않는다.
  const cols = 6;
  $("mHead").innerHTML = `<tr><th>자재명</th><th>구분</th><th class="r">1배합당 소요량 (g)</th><th>납품처</th><th>비고</th><th></th></tr>`;
  const rowHtml = (r, i) => {
    const m = materialById(r.material_id) || {};
    const ry = rowYield(r);
    // 1배합당 값이 있으면 그대로, 없고 1개당만 있으면(옛 데이터·실측 계산) 역산해 보여준다.
    // 저장된 0은 '0'으로 표시 (빈칸이면 저장 안 된 걸로 오해) — 새로 추가한 행(batch_qty="")만 빈칸
    const pb = Number(r.batch_qty) > 0 ? Math.round(Number(r.batch_qty) * 10) / 10
      : (r.qty_per_unit && ry > 0 ? Math.round(r.qty_per_unit * ry * 10) / 10
      : (r.batch_qty === "" || r.batch_qty == null ? "" : 0));
    const qtyCells = isCountMat(m)
      ? `<td class="r auto" style="text-align:left">📦 개수 자재 · 개입수 ${NF(m.pack_count)} → 소모 = 생산수량 ÷ 개입수 (자동)</td>`
      : `<td class="r"><input class="mini-input num w" data-bf="per_batch" value="${pb}"
           title="1배합에 들어가는 양 (g) — 수량을 안 적으면 0으로 저장됩니다">${isLiter(m.unit)
             ? `<div style="font-size:11px; color:#B45309; white-space:nowrap;" title="재고 단위가 L인 자재 — g(=ml)로 적으면 재고에서는 L로 빠집니다">1,000g = 1L 로 차감</div>` : ""}</td>`;
    const pNames = bomPartnerIds(r).map(id => (M.partner.find(p => p.id === id) || {}).name).filter(Boolean);
    const extraCells = `<td><button class="note-cell ${pNames.length ? "" : "auto"}" data-bpartner="${i}" style="max-width:110px"
      title="이 자재를 쓰는 납품처 지정 (여러 곳 선택 가능) — 일일입력 계획 거래처 분배와 연동">${pNames.length ? esc(pNames.join(", ")) : "공통"}</button></td>`;
    return `<tr data-bi="${i}">
      <td>${matSel(r.material_id, 'data-bf="material_id"', "", "nm", true)}</td>
      <td>${Number(m.is_semi) ? '<span class="chip cat" style="background:#efe7fb; color:#6b3fa0;">🧫 반제품</span>'
        : (m.kind ? `<span class="chip cat">${kindKo(m.kind)}</span>` : "—")}</td>
      ${qtyCells}${extraCells}
      <td>${r.note ? `<button class="note-cell" data-bnote="${i}" title="클릭하면 전체 보기/편집">${esc(r.note)}</button>`
        : `<button class="note-cell auto" data-bnote="${i}">＋ 비고</button>`}</td>
      <td><button class="btn ghost sm" data-bdel>삭제</button></td></tr>`;
  };
  // 표시할 배합 섹션: 반죽·토핑 항상 + 구분없음(실측 등) 행이 있으면
  const blocks = ["반죽", "토핑"];
  if (BOM.rows.some(r => !(r.block))) blocks.push("");
  const SEC = { "반죽": "🍞 반죽 배합", "토핑": "🍪 토핑 배합", "": "— 구분 없음 (실측 등)" };
  const matSecHtml = blocks.map(b => {
    const items = BOM.rows.map((r, i) => ({ r, i })).filter(x => (x.r.block || "") === b);
    const by = Number(BOM.rows.find(r => (r.block || "") === b && Number(r.block_yield) > 0)?.block_yield) || 0;
    const body = items.map(({ r, i }) => rowHtml(r, i)).join("")
      || `<tr><td colspan="${cols}" class="auto" style="padding:8px 10px;">${b ? `${b} 배합 자재가 없습니다 — 아래 [+ ${b} 자재 추가]로 만드세요` : "구분 없음 자재 없음"}</td></tr>`;
    // 추가 바는 그 배합 **아래**에 — 새 행이 목록 끝에 붙으므로 추가 지점과 같은 자리
    const bar = `<tr><td colspan="${cols}" style="background:var(--bg); padding:6px 10px;">
      <b style="font-size:12.5px;">${SEC[b]}</b>
      <span class="auto num" style="margin-left:6px; font-size:11.5px;">${items.length}종${by ? ` · 1배합 ≈ ${NF(Math.round(by))}개` : ""}</span>
      ${b ? `<span style="display:inline-flex; align-items:center; gap:6px; margin-left:10px; flex-wrap:wrap;">
        <input class="mini-input" data-addsearch="${b}" list="qaMaterials" placeholder="🔍 자재 검색 후 Enter = ${b}에 추가" style="text-align:left; width:230px;">
        <button class="btn ghost sm" data-addblock="${b}">+ ${b} 자재 추가</button>
        ${PACKSETS.length ? `<select class="mini-sel" data-addset="${b}" style="max-width:210px; font-size:11.5px;"
          title="포장 세트를 고르면 그 세트의 부재료를 한 번에 추가합니다">
          <option value="">📦 포장 세트로 한 번에 추가…</option>
          ${PACKSETS.map(s => `<option value="${esc(s.name)}">${esc(s.name)} (${s.members.length}종)</option>`).join("")}
        </select>` : ""}</span>` : ""}</td></tr>`;
    return body + bar;
  }).join("");
  $("mBody").innerHTML = matSecHtml;   // 반제품은 이제 자재 — 위 자재 목록에서 원재료처럼 넣으면 됨 (별도 반제품 재료 섹션 제거)
}
/* 반제품 재료 섹션 — 완제품 배합비에만 표시 (반제품 자신은 원재료만 사용).
   완제품 1개당 반제품 소요량을 입력 → 생산 시 백엔드가 자동으로 반제품 재고를 차감한다. */
function renderSemiIngredientSection(cols) {
  const prod = productById(BOM.pid) || {};
  if (!BOM.pid || prod.is_semi) return "";       // 반제품 편집 중이면 섹션 없음
  const semis = BOM.semis || [];
  const pickable = (M.semi || []).filter(p => (p.status !== "단종" || false) && p.id !== BOM.pid);
  const semiSel = sid => `<select class="mini-sel" data-sf="semi_id" style="max-width:220px">
      <option value="">반제품 선택…</option>
      ${pickable.map(p => `<option value="${p.id}" ${p.id === sid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
    </select>`;
  const rowsHtml = semis.map((s, i) => {
    const sp = productById(s.semi_id) || {};
    return `<tr data-si="${i}">
      <td>${semiSel(s.semi_id)}</td>
      <td><span class="chip cat" style="background:#e7ecff; color:#3a4db0;">🧫 반제품</span></td>
      <td class="r"><input class="mini-input num w" data-sf="qty_per_unit" value="${s.qty_per_unit ?? ""}"
          title="완제품 1개당 반제품 소요량 (반제품 재고 단위 기준)"></td>
      <td class="auto" style="text-align:left">${esc(s.unit || sp.spec || "")}</td>
      <td class="auto">생산 시 자동 차감</td>
      <td><button class="btn ghost sm" data-sdel>삭제</button></td></tr>`;
  }).join("")
    || `<tr><td colspan="${cols}" class="auto" style="padding:8px 10px;">반제품 재료가 없습니다 — 아래 🔍로 반제품을 추가하세요 (없어도 됩니다)</td></tr>`;
  const semiOpts = (M.semi || []).filter(p => p.status !== "단종" && p.id !== BOM.pid)
    .map(p => `<option value="${esc(p.name)}">`).join("");
  const bar = `<tr><td colspan="${cols}" style="background:var(--bg); padding:6px 10px;">
      <b style="font-size:12.5px;">🧫 반제품 재료</b>
      <span class="auto num" style="margin-left:6px; font-size:11.5px;">${semis.length}종 · 완제품 1배합당 소요량 (예: 빵 1배합 = 발효종 20)</span>
      <span style="display:inline-flex; align-items:center; gap:6px; margin-left:10px; flex-wrap:wrap;">
        <input class="mini-input" id="bomSemiSearch" list="qaSemis" placeholder="🔍 반제품 검색 후 Enter = 추가" style="text-align:left; width:230px;">
        <button class="btn ghost sm" id="bomSemiAdd">+ 반제품 추가</button>
        <datalist id="qaSemis">${semiOpts}</datalist>
      </span></td></tr>`;
  return bar + rowsHtml;
}
// 반제품 재료 추가 — 검색 이름(name) 또는 null(빈 행)
function bomAddSemiByName(name) {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  let hit = null;
  if (name) {
    const all = (M.semi || []).filter(p => p.id !== BOM.pid);
    hit = all.find(o => o.name === name);
    if (!hit) {
      const cands = all.filter(o => o.name.toLowerCase().includes(name.toLowerCase()));
      if (!cands.length) return toast(`'${name}' 반제품 검색 결과 없음`);
      if (cands.length > 1) return toast(`'${name}' 검색 결과 ${cands.length}건 — 목록에서 정확한 이름을 선택하세요`);
      hit = cands[0];
    }
  }
  if (hit && (BOM.semis || []).some(s => s.semi_id === hit.id))
    return toast(`'${hit.name}'은(는) 이미 재료에 있습니다`);
  (BOM.semis || (BOM.semis = [])).push({ semi_id: hit ? hit.id : null, qty_per_unit: "", unit: hit ? (hit.spec || "") : "" });
  renderBomRows();
  if (hit) toast(`'${hit.name}' — 반제품 재료에 추가됨 (1개당 소요량 입력 후 [배합비 저장])`);
}
$("bomEstimate").onclick = async () => {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  const est = await api(`/api/bom/${BOM.pid}/estimate`);
  if (!est.length) return toast("이 제품의 실측 사용 데이터가 없습니다");
  BOM.rows = est.map(r => ({ material_id: r.material_id, qty_per_unit: r.qty_per_unit,
    unit: r.unit, block: "", batch_qty: 0, block_yield: 0, note: `실측 ${r.days}일 평균` }));
  renderBomRows();
  toast(`실측 기반 ${est.length}개 자재 계산됨 — 검토 후 저장하세요`);
};
$("bomSave").onclick = async () => {
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  // 반죽 블록 수율을 제품 batch_yield로 함께 저장 (일일 입력 계획 자동계산이 이 값을 씀)
  const dough = BOM.rows.find(r => r.block === "반죽" && Number(r.block_yield) > 0);
  // 자재만 선택돼 있으면 저장 — 수량 미입력은 0으로 (행이 사라지지 않게)
  const num = v => { const n = Number(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : 0; };
  await api("/api/bom/" + BOM.pid, { method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rows: BOM.rows.filter(r => r.material_id).map(r => ({ ...r,
        qty_per_unit: num(r.qty_per_unit), batch_qty: num(r.batch_qty), block_yield: num(r.block_yield) })),
      batch_yield: dough ? Number(dough.block_yield) : null,
      label: $("bomLabel").value, process: $("bomProcess").value, spec: bomSpecGet(), ver_note: $("bomVerNote").value }) })
    .then(r => toast(r.ver ? `배합비 저장 완료 — v${r.ver}로 이력에 보관됨` : "배합비 저장 완료 (바뀐 내용 없음)"));
  BOMALL = null;          // 일일 입력 '배합비 자동'이 새 배합을 쓰도록 캐시 무효화
  COSTS = null;           // 원가 분석도 새 배합 기준으로
  BOM.loadedFor = null;   // 저장본 재로드
  await reloadMaster("product");   // batch_yield 변경분을 제품 캐시에 반영
  renderBomTab();         // 등록/미등록 그룹·복사 목록도 갱신
};
$("bomDelete").onclick = async () => {
  if (!BOM.pid) return;
  const p = productById(BOM.pid);
  const n = ((BOMALL && BOMALL[BOM.pid]) || []).length;
  if (!confirm(`'${p ? p.name : ""}' 배합비를 통째로 삭제할까요?\n\n`
    + `• 배합 자재 ${n}종이 모두 지워집니다 (자재 자체는 안 지워짐)\n`
    + `• 제품의 1배합당 생산수량도 초기화됩니다\n\n이 작업은 되돌릴 수 없습니다.`)) return;
  try {
    const r = await api("/api/bom/" + BOM.pid, { method: "DELETE" });
    toast(`'${p ? p.name : ""}' 배합비 삭제됨 — ${r.removed}종 제거`);
    BOM.rows = []; BOM.loadedFor = null;
    BOMALL = null; COSTS = null;
    await reloadMaster("product");
    renderBomTab();
  } catch (e) { /* api()가 토스트 */ }
};
// 배합 자재 납품처 팝업 — 여러 곳 체크 선택
let bpIdx = -1;
function openBomPartner(i) {
  const row = BOM.rows[i]; if (!row) return;
  bpIdx = i;
  const m = materialById(row.material_id) || {};
  $("bpHint").textContent = `'${m.name || "자재"}'를 쓰는 납품처를 모두 체크하세요 — 아무것도 안 고르면 '공통'(전 거래처)입니다.`;
  const cur = new Set(bomPartnerIds(row));
  const sellers = M.partner.filter(isSeller);
  $("bpList").innerHTML = sellers.length
    ? sellers.map(p => `<label style="display:flex; align-items:center; gap:8px; font-size:13.5px; cursor:pointer;">
        <input type="checkbox" data-bpid="${p.id}" ${cur.has(p.id) ? "checked" : ""} style="width:17px; height:17px;">
        ${esc(p.name)}</label>`).join("")
    : '<div class="auto">등록된 판매처가 없습니다 — 기준정보 › 거래처에서 판매처를 등록하세요</div>';
  $("bpOverlay").classList.add("on");
}
window.closeBomPartner = () => { $("bpOverlay").classList.remove("on"); bpIdx = -1; };
$("bpSave").onclick = () => {
  if (bpIdx >= 0 && BOM.rows[bpIdx]) {
    const ids = [...document.querySelectorAll('#bpList [data-bpid]:checked')].map(c => +c.dataset.bpid);
    BOM.rows[bpIdx].partner_ids = ids.join(",");
    BOM.rows[bpIdx].partner_id = ids[0] || null;
  }
  closeBomPartner();
  renderBomRows();
};

// 비고 팝업 — 전체 보기/편집
let notePopIdx = -1;
function openBomNote(i) {
  const row = BOM.rows[i]; if (!row) return;
  notePopIdx = i;
  const m = materialById(row.material_id) || {};
  $("notePopHint").textContent = (m.name || "자재") + " 비고";
  $("notePopText").value = row.note || "";
  $("notePopOverlay").classList.add("on");
  setTimeout(() => $("notePopText").focus(), 30);
}
window.closeNotePop = () => { $("notePopOverlay").classList.remove("on"); notePopIdx = -1; };
$("notePopSave").onclick = () => {
  if (notePopIdx >= 0 && BOM.rows[notePopIdx]) BOM.rows[notePopIdx].note = $("notePopText").value.trim();
  closeNotePop();
  renderBomRows();
};
// 포장 세트로 한 번에 추가 — 세트 구성원(부재료)을 그 배합에 통째로 넣는다.
// (헤더 바에 있어 tr[data-bi]가 없으므로 별도 핸들러)
$("mBody").addEventListener("change", e => {
  const sel = e.target.closest("[data-addset]"); if (!sel) return;
  const name = sel.value;
  sel.value = "";                       // 다시 고를 수 있게 초기화
  if (!name) return;
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  const blk = sel.dataset.addset;
  const members = packSetMembers(name);
  if (!members.length) return toast(`'${name}' 세트에 구성원이 없습니다`);
  const src = BOM.rows.find(x => (x.block || "") === blk && Number(x.block_yield) > 0);
  let added = 0, dup = 0;
  members.forEach(mm => {
    if (BOM.rows.some(r => r.material_id === mm.id && (r.block || "") === blk)) { dup++; return; }
    BOM.rows.push({ material_id: mm.id, qty_per_unit: "", unit: "g", block: blk, batch_qty: "",
      block_yield: src ? src.block_yield : (bomYield() || 0), note: name });
    added++;
  });
  renderBomRows();
  toast(added ? `'${name}' 세트 ${added}종을 ${blk}에 추가했습니다${dup ? ` (이미 있는 ${dup}종 제외)` : ""} — [배합비 저장]으로 확정하세요`
    : `'${name}' 세트 ${members.length}종이 이미 ${blk}에 있습니다`);
});
$("mBody").addEventListener("input", e => {
  if (mTab !== "bom") return;
  const str = e.target.closest("tr[data-si]");          // 반제품 재료 행
  if (str) {
    const sf = e.target.dataset.sf; if (!sf) return;
    const s = BOM.semis[+str.dataset.si]; if (!s) return;
    if (sf === "semi_id") {
      s.semi_id = e.target.value ? +e.target.value : null;
      const sp = productById(s.semi_id) || {};
      if (!s.unit && sp.spec) s.unit = sp.spec;
      renderBomRows();
    } else if (sf === "qty_per_unit") {
      s.qty_per_unit = e.target.value;
    }
    return;
  }
  const tr = e.target.closest("tr[data-bi]"); if (!tr) return;
  const f = e.target.dataset.bf; if (!f) return;
  const row = BOM.rows[+tr.dataset.bi];
  row[f] = e.target.tagName === "SELECT" && (f === "material_id" || f === "partner_id")
    ? (e.target.value ? +e.target.value : null) : e.target.value;
  if (f === "block") {                         // 블록 변경 → 같은 블록의 수율 승계 후 1개당 재계산
    const src = BOM.rows.find(x => x !== row && x.block === row.block && Number(x.block_yield) > 0);
    row.block_yield = src ? src.block_yield : (Number(row.block_yield) || bomYield() || 0);
    const ry = rowYield(row);
    if (Number(row.batch_qty) > 0 && ry > 0) row.qty_per_unit = Number(row.batch_qty) / ry;
    renderBomRows();
    return;
  }
  if (e.target.tagName === "SELECT") { renderBomRows(); return; }
  if (f === "per_batch") {                     // 1배합당(엑셀 원본 단위) 입력 → 1개당 자동 환산
    // batch_qty는 수율과 무관하게 항상 저장한다 — 전체무게 합계가 이 값 기준이라
    // 수율 없는 신규 제품에서 여기 저장을 건너뛰면 전체무게가 0으로 남는다.
    row.batch_qty = Number(String(e.target.value).replace(/,/g, "")) || 0;
    row.unit = "g";
    const ry = rowYield(row);
    if (ry > 0) {                              // 수율을 알면 1개당까지 즉시 환산
      row.qty_per_unit = row.batch_qty / ry;
      if (!Number(row.block_yield)) row.block_yield = ry;
      const per = tr.querySelector("[data-bper]"), k = tr.querySelector("[data-bk]");
      if (per) per.textContent = row.qty_per_unit ? NF(Math.round(row.qty_per_unit * 10000) / 10000) : "—";
      if (k) k.textContent = perThousand(row);
    }
    if (row.block) recalcBlock(row.block);     // 전체무게 갱신 + 분할무게 기준 수율 재계산
    return;
  }
  if (f === "qty_per_unit") {                  // 1,000개당 제자리 갱신
    const k = tr.querySelector("[data-bk]");
    if (k) k.textContent = perThousand(row);
  }
});
$("mBody").addEventListener("click", e => {
  const wu = e.target.closest("[data-whereused]");
  if (wu) { openWhereUsed(+wu.dataset.whereused); return; }
  const sr = e.target.closest("[data-semirecipe]");
  if (sr) { openSemiRecipe(+sr.dataset.semirecipe); return; }
  const mh = e.target.closest("[data-mhist]");
  if (mh) { openMatHistory(+mh.dataset.mhist); return; }
  const ph = e.target.closest("[data-phist]");
  if (ph) { openProdHistory(+ph.dataset.phist); return; }
  const pah = e.target.closest("[data-partnerhist]");
  if (pah) { openPartnerHistory(+pah.dataset.partnerhist); return; }
  // 라인 행의 [＋ 공정] — 소속이 미리 선택된 등록 폼 (공정 이름만 입력하면 됨)
  const ap = e.target.closest("[data-addproc]");
  if (ap) {
    const parent = M.line.find(l => l.id === +ap.dataset.addproc);
    if (!parent) return;
    openMaster("line", null);
    $("mstTitle").textContent = `'${parent.name}' 공정 추가`;
    $("mstHint").textContent = "공정 이름만 입력하면 됩니다 (예: 배합 · 성형 · 포장) — 이 라인의 한 공정으로 묶여 집계됩니다.";
    const nameInp = document.querySelector('#mstForm [data-mf="name"]');
    if (nameInp) nameInp.value = parent.name;   // 표시 일관성: 공정 행 이름 = 라인명 (↳ 라인명으로 보임)
    const sel = document.querySelector('#mstForm [data-mf="parent_id"]');
    if (sel) sel.value = String(parent.id);
    const proc = document.querySelector('#mstForm [data-mf="process"]');
    if (proc) setTimeout(() => proc.focus(), 60);
    return;
  }
  const upw = e.target.closest("[data-upw]");
  if (upw) {
    const name = upw.dataset.uname;
    const np = prompt(`'${name}' 사용자의 새 비밀번호를 입력하세요.\n(이 비밀번호를 사용자에게 알려주고, 로그인 후 [내 설정]에서 바꾸도록 안내하세요)`);
    if (np == null) return;                       // 취소
    if (!np.trim()) return toast("새 비밀번호를 입력하세요");
    api("/api/users/" + upw.dataset.upw + "/password", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: np.trim() }) })
      .then(r => toast(`'${r.username}' 비밀번호를 재설정했습니다${r.weak ? " (너무 단순한 비밀번호예요)" : ""} — 이 비밀번호로 로그인하도록 알려주세요`))
      .catch(() => {});
    return;
  }
  const du = e.target.closest("[data-udelusr]");
  if (du) {
    if (!confirm(`사용자 '${du.dataset.uname}'을(를) 삭제할까요?`)) return;
    api("/api/users/" + du.dataset.udelusr, { method: "DELETE" })
      .then(() => { toast("삭제됨"); renderUsersTab(); }).catch(() => {});
    return;
  }
  if (mTab === "bom") {
    const ab = e.target.closest("[data-addblock]");
    if (ab) {
      if (!BOM.pid) return toast("제품을 먼저 선택하세요");
      const blk = ab.dataset.addblock;
      const s = ab.closest("td").querySelector(`[data-addsearch="${blk}"]`);
      bomAddByName((s && s.value.trim()) || null, blk);
      return;
    }
    if (e.target.closest("#bomSemiAdd")) {              // 반제품 재료 추가
      const s = document.getElementById("bomSemiSearch");
      bomAddSemiByName((s && s.value.trim()) || null);
      if (s) s.value = "";
      return;
    }
    const sdel = e.target.closest("[data-sdel]");       // 반제품 재료 행 삭제
    if (sdel) {
      const tr = sdel.closest("tr[data-si]");
      BOM.semis.splice(+tr.dataset.si, 1);
      renderBomRows();
      return;
    }
    const del = e.target.closest("[data-bdel]");
    if (del) {
      const tr = del.closest("tr[data-bi]");
      BOM.rows.splice(+tr.dataset.bi, 1);
      renderBomRows();
      return;
    }
    const nb = e.target.closest("[data-bnote]");
    if (nb) { openBomNote(+nb.dataset.bnote); return; }
    const bp = e.target.closest("[data-bpartner]");
    if (bp) { openBomPartner(+bp.dataset.bpartner); return; }
    return;
  }
  const del = e.target.closest("[data-delm]");
  if (del) {
    const row = (M[mTab] || []).find(r => r.id === +del.dataset.delm);
    if (!row) return;
    if (!confirm(`'${row.name}'을(를) 정말 삭제할까요?\n삭제 즉시 DB에 반영되며 되돌릴 수 없습니다.\n(생산·출고 등 기록이 있으면 삭제 대신 안내가 표시됩니다)`)) return;
    api(`/api/masters/${mTab}/${row.id}`, { method: "DELETE" }).then(async () => {
      toast(`'${row.name}' 삭제됨`);
      await reloadMaster(mTab);
      renderMasters();
    }).catch(() => {});
    return;
  }
  const b = e.target.closest("[data-edit]"); if (!b) return;
  openMaster(mTab, (M[mTab] || []).find(r => r.id === +b.dataset.edit));
});
$("mAdd").onclick = () => {
  if (mTab === "users") { openUserModal(); return; }
  if (mTab === "bom") {
    if (!BOM.pid) return toast("제품을 먼저 선택하세요");
    const s = $("bomAddSearch");
    if (s.value.trim()) { bomAddByName(s.value.trim()); s.value = ""; return; }
    bomAddByName(null);   // 빈 행
    return;
  }
  openMaster(mTab, null);
};
// 배합비에 자재 추가 — 검색 이름(name) 또는 null(빈 행), 지정한 배합(blk, 기본 반죽)으로 추가
function bomAddByName(name, blk = "반죽") {
  let hit = null;
  if (name) {
    const all = M.raw.concat(M.sub, M.semi || []);   // 반제품(🧫)도 배합비에 자재처럼 넣을 수 있어야 함
    hit = all.find(o => o.name === name);
    if (!hit) {
      const cands = all.filter(o => o.name.toLowerCase().includes(name.toLowerCase()));
      if (!cands.length) return toast(`'${name}' 검색 결과 없음`);
      if (cands.length > 1) return toast(`'${name}' 검색 결과 ${cands.length}건 — 목록에서 정확한 이름을 선택하세요`);
      hit = cands[0];
    }
  }
  const src = BOM.rows.find(x => (x.block || "") === blk && Number(x.block_yield) > 0);
  BOM.rows.push({ material_id: hit ? hit.id : null, qty_per_unit: "", unit: "g",
    block: blk, batch_qty: "", block_yield: src ? src.block_yield : (bomYield() || 0), note: "" });
  renderBomRows();
  if (hit) toast(`'${hit.name}' — ${blk} 배합에 추가됨 (소요량 입력 후 [배합비 저장])`);
}
// 각 배합 섹션 헤더의 검색창 — Enter로 그 배합에 자재 추가
$("mBody").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  if (e.target.id === "bomSemiSearch") {          // 반제품 재료 검색 → Enter로 추가
    e.preventDefault();
    const v = e.target.value.trim();
    if (v) { bomAddSemiByName(v); e.target.value = ""; }
    return;
  }
  const s = e.target.closest("[data-addsearch]");
  if (!s) return;
  e.preventDefault();
  if (!BOM.pid) return toast("제품을 먼저 선택하세요");
  const v = s.value.trim();
  if (v) bomAddByName(v, s.dataset.addsearch);
});

/* 기준정보 등록/수정 모달 (탭별 폼) */
const CONS_CATS = ["기타", "청소", "위생", "주방도구", "포장·사무", "안전"];   // 신규 기본값 = 첫 항목
const CONS_UNITS = ["개", "장", "롤", "통", "켤레", "박스", "묶음", "L", "kg"];
const EQUIP_CATS = ["기타", "주방도구", "보관·운반", "청소도구", "안전", "사무", "설비"];
const EQUIP_UNITS = ["개", "대", "켤레", "세트", "박스"];
const MFORMS = {
  product: [["name", "제품명 *"], ["code", "품목코드 (비우면 자동 부여 · 완제품 FG####)"], ["category", "카테고리"], ["spec", "규격 (예: 60g/EA)"],
    ["unit_price", "단가 (원)", "num"], ["shelf_days", "소비일 (일)", "num"], ["safety_stock", "안전재고", "num"],
    ["batch_yield", "1배합당 생산수량 (개)", "num"],
    ["fin_split", "완제품 수불부 거래처 분리 표시", "sel", [["0", "분리 안 함 (기본) — 합쳐서 한 행"], ["1", "분리 표시 — 거래처별 '거래처명 제품명' 행"]]],
    ["initial_stock", "초기재고 (신규만)", "num"], ["stock_set", "현재고 (수정 시 기초재고 자동 조정)", "num"],
    ["status", "상태", "sel", ["판매중", "단종"]], ["note", "비고", "full"]],
  raw: [["name", "자재명 *"], ["code", "품목코드 (비우면 자동 부여 · 원자재 RM####)"], ["kind", "구분", "sel", [["raw", "원재료"], ["sub", "부재료"], ["cons", "소모품"], ["equip", "비품"]]],
    ["spec", "규격 (예: 20kg 포대)"], ["unit", "단위", "sel", ["kg", "g", "L", "개", "ea"]],
    ["pack_count", "개입수 (개수 단위일 때만 · 예: 16개입=16 → 소모=생산수량÷개입수)", "num"],
    ["pack_set", "포장 세트 (읽기 전용 — 부재료 탭의 [📦 포장 세트]에서 관리 · 여러 세트 동시 소속 가능)", "ro"],
    ["unit_price", "단가 (원 · 부가세 별도 공급가)", "num"], ["taxfree", "부가세", "sel", TAX_OPTS],
    ["price_from", "단가 적용 시작일 (비우면 오늘 · 이 날짜부터 새 단가로 원가 계산)", "date"],
    ["safety_stock", "안전재고", "num"], ["shelf_days", "소비기한 (보관일수, 일)", "num"], ["initial_stock", "초기재고 (신규만)", "num"],
    ["stock_set", "현재고 (아래 기준일의 실사 기록으로 저장됩니다)", "num"], ["stock_date", "기준일 (이 날짜에 기록)", "date"],
    ["status", "상태", "sel", ["사용중", "중단"]], ["note", "비고", "full"]],
  sub: [["name", "자재명 *"], ["code", "품목코드 (비우면 자동 부여 · 부자재 SM####)"], ["kind", "구분", "sel", [["sub", "부재료"], ["raw", "원재료"], ["cons", "소모품"], ["equip", "비품"]]],
    ["spec", "규격 (예: 500ea/롤)"], ["unit", "단위", "sel", ["개", "ea", "롤", "박스", "묶음", "매"]],
    ["is_pallet", "체크하면 파렛트·빵상자 관리·출고 입력 행의 '파렛트·빵상자' 칸에 나옵니다 (둘 중 하나만)", "ctr"],
    ["pack_count", "개입수 (개수 단위일 때만 · 예: 16개입=16 → 소모=생산수량÷개입수)", "num"],
    ["pack_set", "포장 세트 (읽기 전용 — 부재료 탭의 [📦 포장 세트]에서 관리 · 여러 세트 동시 소속 가능)", "ro"],
    ["unit_price", "단가 (원 · 부가세 별도 공급가)", "num"], ["taxfree", "부가세", "sel", TAX_OPTS],
    ["price_from", "단가 적용 시작일 (비우면 오늘 · 이 날짜부터 새 단가로 원가 계산)", "date"],
    ["safety_stock", "안전재고", "num"], ["shelf_days", "소비기한 (보관일수, 일)", "num"], ["initial_stock", "초기재고 (신규만)", "num"],
    ["stock_set", "현재고 (아래 기준일의 실사 기록으로 저장됩니다)", "num"], ["stock_date", "기준일 (이 날짜에 기록)", "date"],
    ["prod_mult", "단위당 수량 (생산가능 환산)", "num"], ["prod_per", "1회 생산 소요량", "num"],
    ["status", "상태", "sel", ["사용중", "중단"]], ["note", "비고", "full"]],
  cons: [["name", "소모품명 * (예: 보루, 스크래퍼, 주방세제)"], ["code", "품목코드 (비우면 자동 부여 · 소모품 CS####)"],
    ["category", "용도 — 선택 또는 직접 입력", "combo", CONS_CATS],
    ["kind", "구분", "sel", [["cons", "소모품"], ["equip", "비품"], ["sub", "부재료"], ["raw", "원재료"]]],
    ["spec", "규격 (예: 2L, 100매, 30cm)"], ["unit", "단위", "combo", CONS_UNITS],
    ["unit_price", "단가 (원 · 부가세 별도 공급가)", "num"], ["taxfree", "부가세", "sel", TAX_OPTS],
    ["price_from", "단가 적용 시작일 (비우면 오늘)", "date"],
    ["safety_stock", "안전재고 (이 아래로 떨어지면 '발주 필요')", "num"], ["initial_stock", "초기재고 (신규만)", "num"],
    ["stock_set", "현재고 (아래 기준일의 실사 기록으로 저장됩니다)", "num"], ["stock_date", "기준일 (이 날짜에 기록)", "date"],
    ["status", "상태", "sel", ["사용중", "중단"]], ["note", "비고 (보관 위치·구매처 등)", "full"]],
  equip: [["name", "비품명 * (예: 스크래퍼, 저울, 바구니)"], ["code", "품목코드 (비우면 자동 부여 · 비품 EQ####)"],
    ["category", "용도 — 선택 또는 직접 입력", "combo", EQUIP_CATS],
    ["kind", "구분", "sel", [["equip", "비품"], ["cons", "소모품"], ["sub", "부재료"], ["raw", "원재료"]]],
    ["spec", "규격 (예: 30cm, 5kg용)"], ["unit", "단위", "combo", EQUIP_UNITS],
    ["unit_price", "단가 (원 · 부가세 별도 공급가)", "num"], ["taxfree", "부가세", "sel", TAX_OPTS],
    ["price_from", "단가 적용 시작일 (비우면 오늘)", "date"],
    ["safety_stock", "안전재고 (이 아래로 떨어지면 '발주 필요')", "num"], ["initial_stock", "초기재고 (신규만)", "num"],
    ["stock_set", "현재고 (아래 기준일의 실사 기록으로 저장됩니다)", "num"], ["stock_date", "기준일 (이 날짜에 기록)", "date"],
    ["status", "상태", "sel", ["사용중", "중단"]], ["note", "비고 (보관 위치·구매처 등)", "full"]],
  semi: [["name", "반제품명 * (예: 발효종)"], ["code", "품목코드 (비우면 자동 부여 · 반제품 SF####)"], ["spec", "규격 (예: 발효반죽)"],
    ["unit", "단위 (재고 단위)", "sel", ["g", "kg", "개", "ea"]],
    ["batch_yield", "1배합당 생산량 (위 단위 기준 · 예: 16800)", "num"],
    ["unit_price", "단가 (원)", "num"], ["safety_stock", "안전재고", "num"], ["shelf_days", "소비기한 (보관일수, 일)", "num"],
    ["initial_stock", "초기재고 (신규만)", "num"],
    ["stock_set", "현재고 (아래 기준일에 실사 기록)", "num"], ["stock_date", "기준일 (이 날짜에 기록)", "date"],
    ["status", "상태", "sel", ["사용중", "중단"]], ["note", "비고", "full"]],
  partner: [["name", "거래처명 *"], ["type", "유형 — 선택 또는 직접 입력 (예: 기부)", "combo", P_TYPES],
    ["biz_no", "사업자등록번호"], ["ceo", "대표자명"],
    ["phone", "전화"], ["mobile", "모바일"],
    ["email", "이메일 (발주서 메일 발송)"],
    ["address", "주소 (거래명세서 공급받는자 주소)", "full"],
    ["contact", "담당자"], ["status", "상태", "sel", ["활성", "중지"]], ["note", "비고", "full"]],
  staff: [["name", "이름 *"], ["kind", "구분", "sel", ["정직원", "계약직", "용역", "일용직", "아르바이트", "파견"]],
    ["position", "직책", "combo", []], ["process", "담당 공정"],
    ["wage", "시급 (원)", "num"], ["join_date", "입사(계약)일", "date"], ["phone", "연락처"],
    ["status", "상태", "sel", ["재직", "계약중", "퇴사"]], ["leave_date", "퇴사일 (지정하면 그 다음날부터 일일 입력 인원 목록에서 제외 · 그 전 날짜엔 계속 표시)", "date"], ["note", "비고", "full"]],
  line: [["name", "라인명 *"], ["process", "공정"], ["std_hours", "정상가동시간 (h/일)", "num"],
    ["parent_id", "소속 라인 — 이 행이 어떤 물리 라인의 공정이면 그 대표 라인을 선택 (가동률·보고서가 한 라인으로 집계됨)", "sel", []],
    ["status", "상태", "sel", ["가동", "중지"]], ["note", "비고", "full"]],
};
// ── 반제품 레시피(원재료 구성) 편집 ──
const SR = { semiId: null, rows: [] };
async function openSemiRecipe(semiId) {
  const s = (M.semi || []).find(x => x.id === semiId);
  if (!s) return;
  SR.semiId = semiId; SR.rows = [];
  $("srTitle").textContent = `🧾 ${s.name} 레시피`;
  $("srUnit").textContent = "g";   // 원재료 소요량은 g로 통일 (kg 재고 자재는 저장 시 자동 환산)
  $("qaMatRaw").innerHTML = M.raw.map(o => `<option value="${esc(o.name)}">`).join("");
  try {
    const d = await api("/api/semibom/" + semiId);
    SR.rows = (d.rows || []).map(r => ({ material_id: r.material_id, qty: r.qty_per_unit }));
  } catch (e) { /* api 토스트 */ }
  renderSemiRecipe();
  $("semiRecipeOverlay").classList.add("on");
}
window.closeSemiRecipe = () => $("semiRecipeOverlay").classList.remove("on");
function renderSemiRecipe() {
  $("srBody").innerHTML = SR.rows.map((r, i) => {
    const m = materialById(r.material_id) || {};
    const su = (m.unit || "").toLowerCase();
    const conv = unitFactor(su, "g") === 1000 ? ` <span style="color:#aaa;">(재고 ${esc(m.unit)}${isLiter(su) ? " · 1L=1,000g" : ""})</span>` : "";
    return `<tr data-sri="${i}">
      <td>${esc(m.name || "?")}</td>
      <td class="r"><input class="mini-input num" data-srq value="${r.qty ?? ""}" style="width:110px" inputmode="decimal"></td>
      <td class="auto">g${conv}</td>
      <td><button class="btn ghost sm" data-srdel>삭제</button></td></tr>`;
  }).join("") || '<tr><td colspan="4" class="auto">아래에서 원재료를 검색해 추가하세요</td></tr>';
  renderSrSuggest();
}
/* 1배합당 생산량 자동 제안 — 레시피 원재료 무게(g) 합계를 그대로 제안 (발효 등으로 물이 더해지면 대략 합계와 비슷).
   반제품 재고 단위가 kg면 g합계를 kg로 환산해 제안. [적용]하면 그 반제품의 batch_yield로 저장. */
function renderSrSuggest() {
  const box = $("srSuggest"); if (!box) return;
  const s = (M.semi || []).find(x => x.id === SR.semiId) || {};
  const sumG = SR.rows.reduce((t, r) => t + (Number(String(r.qty ?? "").replace(/,/g, "")) || 0), 0);
  const unit = (s.unit || "g").toLowerCase();
  const suggest = sumG * unitFactor("g", unit);   // 반제품 단위로 환산
  const cur = Number(s.batch_yield) || 0;
  if (sumG <= 0) { box.innerHTML = `<span style="color:#999;">원재료 소요량을 입력하면 1배합당 생산량을 자동 제안합니다.</span>`; return; }
  box.innerHTML = `<span>레시피 원재료 합계 <b>${NF(sumG)}g</b> →
    1배합당 생산량 제안 <b style="color:var(--ok)">${NF(suggest)}${esc(s.unit || "g")}</b></span>
    <span style="color:#aaa;">현재 등록: ${cur ? NF(cur) + esc(s.unit || "g") : "미등록"}</span>
    <button class="btn sm" id="srApplyYield" ${cur === suggest ? "disabled" : ""}>이 값을 1배합당 생산량으로 적용</button>`;
}
$("srSuggest").addEventListener("click", async e => {
  if (!e.target.closest("#srApplyYield")) return;
  const s = (M.semi || []).find(x => x.id === SR.semiId); if (!s) return;
  const sumG = SR.rows.reduce((t, r) => t + (Number(String(r.qty ?? "").replace(/,/g, "")) || 0), 0);
  const unit = (s.unit || "g").toLowerCase();
  const val = Math.round(sumG * unitFactor("g", unit) * 1000) / 1000;
  try {
    await api("/api/masters/semi/" + s.id, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...s, batch_yield: val }) });
    s.batch_yield = val;   // 로컬 마스터도 갱신 (생산실적 미리보기 즉시 반영)
    toast(`1배합당 생산량을 ${NF(val)}${s.unit || "g"}로 설정했습니다`);
    renderSrSuggest();
  } catch (err) { /* api 토스트 */ }
});
$("srBody").addEventListener("input", e => {
  const tr = e.target.closest("[data-sri]"); if (!tr) return;
  if (e.target.dataset.srq !== undefined) { SR.rows[+tr.dataset.sri].qty = e.target.value; renderSrSuggest(); }
});
$("srBody").addEventListener("click", e => {
  const d = e.target.closest("[data-srdel]"); if (!d) return;
  SR.rows.splice(+d.closest("[data-sri]").dataset.sri, 1); renderSemiRecipe();
});
$("srAdd").addEventListener("change", e => {
  const q = e.target.value.trim(); if (!q) return;
  const m = M.raw.find(x => x.name === q);
  if (!m) { toast(`'${q}' — 등록된 원재료가 아닙니다`); return; }
  if (SR.rows.some(r => r.material_id === m.id)) toast("이미 추가된 원재료입니다");
  else SR.rows.push({ material_id: m.id, qty: "" });
  e.target.value = ""; renderSemiRecipe();
});
$("srSave").onclick = async () => {
  const items = SR.rows.filter(r => r.material_id).map(r => ({
    material_id: r.material_id, qty_per_unit: Number(String(r.qty ?? "").replace(/,/g, "")) || 0, unit: "g" }));
  try {
    await api("/api/semibom/" + SR.semiId, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }) });
    toast("반제품 레시피 저장됨");
    closeSemiRecipe();
  } catch (e) { /* api 토스트 */ }
};

let mstEdit = null;
function openMaster(type, row) {
  pendingFreight = null;
  mstEdit = { type, id: row ? row.id : null };
  $("mstTitle").textContent = row ? MCOLS[type].label + " 정보 수정" : "새 " + MCOLS[type].label + " 등록";
  $("mstHint").textContent = row
    ? "수정 내용은 이후 입력분부터 적용됩니다. 과거 기록은 당시 값 그대로 보존됩니다."
    : "등록 즉시 일일 입력의 선택 목록에 나타납니다.";
  $("mstForm").innerHTML = MFORMS[type].map(([f, label, kind, opts]) => {
    if (row && f === "initial_stock") return "";
    if (!row && (f === "stock_set" || f === "stock_date" || f === "price_from")) return "";   // 단가 적용일은 수정 시에만
    // 자재의 구분(원↔부)은 수정 시에만 — 신규는 탭이 곧 구분. 인원 등 다른 탭의 kind는 항상 표시
    if (!row && f === "kind" && (type === "raw" || type === "sub" || type === "cons" || type === "equip")) return "";
    if (f === "wage" && !canM("wage")) return "";     // 시급 — 노무비 권한
    if (f === "unit_price" && !canM(type === "product" ? "prod_price" : "mat_price")) return "";   // 단가 — 금액 권한
    const v = row
      ? (f === "stock_set" ? (row.stock != null ? Math.round(row.stock * 1000) / 1000 : "")
        : f === "stock_date" ? (row.stock_date || todayISO())
        : (row[f] ?? ""))
      : (kind === "combo" && opts && opts.length ? opts[0] : "");
    const cls = kind === "full" ? "fld full" : "fld";
    // 거래처 '유형' — 복수 선택(판매처+자재공급처 등). 표준 3종 체크박스 + 기타 직접 입력.
    if (type === "partner" && f === "type") {
      const cur = new Set(String((row && row.type) || "").split(",").map(s => s.trim()).filter(Boolean));
      const std = P_TYPES;
      const etc = [...cur].filter(t => !std.includes(t)).join(", ");
      return `<div class="fld full"><label>유형 <span class="auto" style="font-weight:400">(여러 개 선택 가능)</span></label>
        <div style="display:flex; gap:16px; flex-wrap:wrap; padding:3px 0;">
          ${std.map(t => `<label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer; font-size:13px;">
            <input type="checkbox" data-ptype value="${esc(t)}" ${cur.has(t) ? "checked" : ""} style="width:15px; height:15px;">${esc(t)}</label>`).join("")}
        </div>
        <input data-ptype-etc value="${esc(etc)}" placeholder="기타 유형 직접 입력 (쉼표로 여러 개 · 예: 기부)"
          style="margin-top:4px; width:100%; box-sizing:border-box; padding:6px 9px; border:1px solid var(--line); border-radius:7px; font-size:12.5px;"></div>`;
    }
    // 라인 폼 '소속 라인' — 옵션은 대표 라인들(소속 없는 라인)만, 자기 자신 제외 (동적)
    if (type === "line" && f === "parent_id")
      opts = [["", "— (독립 라인 / 대표)"]].concat(
        (M.line || []).filter(l => !l.parent_id && (!row || l.id !== row.id))
          .map(l => [l.id, l.name + (l.process ? " / " + l.process : "")]));
    // 거래처 '유형' 콤보 옵션 = 기본 유형 + 이미 등록된 유형 (직접 입력한 새 유형도 다음부터 목록에 나타남)
    if (type === "partner" && f === "type")
      opts = [...new Set(P_TYPES
        .concat((M.partner || []).map(p => p.type).filter(Boolean)))];
    // 인원 '직책' 콤보 옵션 = 기본 직책 + 이미 등록된 직책 (직접 입력도 가능)
    if (type === "staff" && f === "position")
      opts = [...new Set(["사장", "부장", "차장", "과장", "대리", "주임", "사원", "반장", "팀장", "이사"]
        .concat((M.staff || []).map(s => s.position).filter(Boolean)))];
    if (kind === "ro")      // 읽기 전용 표시 (실제 관리는 전용 화면에서)
      return `<div class="${cls}"><label>${label}</label>
        <input value="${esc(v || "—")}" disabled style="background:var(--bg); color:var(--muted)"></div>`;
    if (kind === "combo")   // 목록에서 고르거나 직접 입력 (datalist)
      return `<div class="${cls}"><label>${label}</label>
        <input data-mf="${f}" value="${esc(v)}" list="mstdl_${f}" placeholder="선택 또는 직접 입력">
        <datalist id="mstdl_${f}">${opts.map(o => `<option value="${esc(o)}">`).join("")}</datalist></div>`;
    if (kind === "ctr")     // 파렛트(1) / 빵상자(2) 체크 — 둘 중 하나만, 둘 다 해제 = 0
      return `<div class="fld full"><div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; font-weight:600;">
        <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" data-ctr="1" ${+v === 1 ? "checked" : ""} style="width:auto;"> 🪵 파렛트</label>
        <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" data-ctr="2" ${+v === 2 ? "checked" : ""} style="width:auto;"> 📦 빵상자</label>
        <span class="auto" style="font-weight:400; font-size:12px;">— ${label}</span></div>
        <input type="hidden" data-mf="${f}" value="${+v > 0 ? +v : 0}"></div>`;
    if (kind === "chk")     // 예/아니오 체크 — 저장 시 1/0
      return `<div class="fld full"><label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-weight:600;">
        <input type="checkbox" data-mf="${f}" ${+v === 1 ? "checked" : ""} style="width:auto;"> ${label}</label></div>`;
    if (kind === "sel")
      return `<div class="${cls}"><label>${label}</label><select data-mf="${f}">${opts.map(o => {
        const val = Array.isArray(o) ? o[0] : o, txt = Array.isArray(o) ? o[1] : o;
        return `<option value="${esc(val)}" ${String(val) === String(v) ? "selected" : ""}>${esc(txt)}</option>`;
      }).join("")}</select></div>`;
    if (kind === "date") {   // 달력 팝업 선택 (YYYY-MM-DD 외 옛 값은 빈칸으로 표시됨)
      const dv = esc(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
      return `<div class="${cls}"><label>${label}</label>
        <input class="datepick" type="text" readonly placeholder="📅 날짜 선택" data-mf="${f}"
          value="${dv}" data-init="${dv}"></div>`;   // data-init: 기준일만 바꾼 것도 저장되게 (변경 판정용)
    }
    return `<div class="${cls}"><label>${label}</label>
      <input data-mf="${f}" value="${esc(v)}" ${f === "stock_set" ? `data-init="${esc(v)}"` : ""}
        ${kind === "num" ? 'inputmode="decimal"' : ""}></div>`;
  }).join("");
  // 제품 수정 시 — 거래처별 판매 단가 (기본 단가와 다른 곳만 입력, 비우면 기본 단가 적용)
  if (type === "product" && row && canM("prod_price")) renderProdPrices(row.id);
  // 자재 수정 시 — 현재 적용 단가 + 기간별 단가 이력 (적용 시작일 기준)
  if ((type === "raw" || type === "sub" || type === "semi") && row && canM("mat_price")) renderMatPriceBox(row.id);
  $("mstOverlay").classList.add("on");
}
/* 자재 단가 이력 — 자재 수정 폼에는 '현재 적용 단가' 요약 버튼만. 클릭하면 팝업(openMatPricePopup)으로 이력 보기/편집. */
async function renderMatPriceBox(mid) {
  let d;
  try { d = await api("/api/matprice/" + mid); } catch (e) { return; }
  if (!document.querySelector("#mstOverlay.on") || !mstEdit || mstEdit.id !== mid) return;   // 그새 닫혔으면 무시
  const periods = d.periods || [];
  const cur = periods.length ? periods[periods.length - 1] : null;
  document.getElementById("matPriceBox")?.remove();
  const box = document.createElement("div");
  box.className = "fld full"; box.id = "matPriceBox";
  box.innerHTML = `<label>💰 단가 이력 <span class="auto" style="font-weight:400">— 클릭하면 기간별 이력·수정</span></label>
    <button type="button" id="matPriceOpen" style="display:flex; width:100%; align-items:center; gap:8px; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:9px 11px; cursor:pointer; font-size:13px; text-align:left;">
      <span>현재 적용 단가 <b>${cur ? NF(cur.price) + "원" : "미설정"}</b>${cur && cur.from ? ` <span class="auto">(${esc(cur.from)}부터)</span>` : ""}</span>
      <span style="flex:1;"></span><span class="auto">이력 보기·수정 ▸</span></button>`;
  $("mstForm").appendChild(box);
  document.getElementById("matPriceOpen").onclick = () => openMatPricePopup(mid);
}
/* 단가 이력 팝업 — 기간별 단가 + 직접 지정 단가 추가/삭제 */
async function openMatPricePopup(mid) {
  let d;
  try { d = await api("/api/matprice/" + mid); } catch (e) { return; }
  $("matPriceTitle").textContent = `💰 ${esc(d.name || "자재")} 단가 이력`;
  renderMatPriceBody(mid, d);
  $("matPriceOverlay").classList.add("on");
}
function renderMatPriceBody(mid, d) {
  const periods = d.periods || [], manual = d.manual || [];
  const cur = periods.length ? periods[periods.length - 1] : null;
  $("matPriceBody").innerHTML = `
    <div style="font-size:13px; margin-bottom:10px;">현재 적용 단가 <b>${cur ? NF(cur.price) + "원" : "미설정"}</b>${cur && cur.from ? ` <span class="auto">(${esc(cur.from)}부터)</span>` : ""}</div>
    ${periods.length > 1 ? `<div style="font-size:11.5px; color:var(--muted); margin-bottom:3px;">📆 기간별 적용 단가 (입고 단가 포함)</div>
      <div style="border:1px solid var(--line-soft); border-radius:8px; margin-bottom:12px; max-height:160px; overflow-y:auto;">
      ${periods.slice().reverse().map(p => `<div style="display:flex; gap:8px; padding:5px 11px; border-bottom:1px solid var(--line-soft); font-size:12.5px; align-items:center;">
        <span class="num" style="flex:none; min-width:158px;">${p.from ? esc(p.from) : "이전"}${p.to ? " ~ " + esc(p.to) + " 전날" : " ~ 현재"}</span>
        <span class="num" style="flex:1; font-weight:700;">${NF(p.price)}원</span>
        <span class="auto" style="font-size:11px;">${esc(p.source)}</span></div>`).join("")}</div>` : ""}
    <div style="font-size:11.5px; color:var(--muted); margin-bottom:3px;">✏️ 직접 지정한 단가 (추가·삭제 · 입고 단가는 입고 기록에서 관리)</div>
    <div id="mpManualList" style="border:1px solid var(--line-soft); border-radius:8px;">
      ${manual.length ? manual.slice().reverse().map(mm => `<div style="display:flex; gap:8px; padding:5px 11px; border-bottom:1px solid var(--line-soft); font-size:12.5px; align-items:center;">
        <span class="num" style="flex:none; min-width:118px;">${esc(mm.from_date) || "(날짜 없음)"}</span>
        <span class="num" style="flex:1; font-weight:700;">${NF(mm.price)}원</span>
        <button type="button" class="btn ghost sm" data-mpdel="${mm.id}" style="color:var(--crit); padding:1px 9px;">삭제</button></div>`).join("")
        : '<div class="auto" style="padding:10px; font-size:12.5px;">직접 지정한 단가가 없습니다 — 아래에서 추가하세요</div>'}
    </div>
    <div style="display:flex; gap:6px; margin-top:8px; align-items:center; flex-wrap:wrap;">
      <input type="text" id="mpAddDate" class="datepick" readonly placeholder="📅 적용 시작일" data-init=""
        style="width:142px; box-sizing:border-box; padding:7px 9px; border:1px solid var(--line); border-radius:7px; font-size:13px; cursor:pointer;">
      <input id="mpAddPrice" inputmode="decimal" placeholder="단가(원)" style="width:110px; box-sizing:border-box; padding:7px 9px; border:1px solid var(--line); border-radius:7px; font-size:13px;">
      <button type="button" class="btn sm primary" id="mpAddBtn">＋ 추가</button>
    </div>`;
  const refresh = async () => {
    try { const nd = await api("/api/matprice/" + mid); renderMatPriceBody(mid, nd); } catch (e) { }
    if (document.querySelector("#mstOverlay.on") && mstEdit && mstEdit.id === mid) renderMatPriceBox(mid);   // 폼 요약도 갱신
  };
  $("mpAddBtn").onclick = async () => {
    const fd = $("mpAddDate").value.trim();
    const pr = Number($("mpAddPrice").value.replace(/,/g, ""));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fd)) return toast("적용 시작일을 선택하세요");
    if (!(pr > 0)) return toast("단가를 입력하세요");
    try {
      await api("/api/matprice/" + mid, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_date: fd, price: pr }) });
      toast("단가 이력이 추가되었습니다"); refresh();
    } catch (e) { /* api 토스트 */ }
  };
  $("mpManualList").onclick = async e => {
    const del = e.target.closest("[data-mpdel]"); if (!del) return;
    if (!confirm("이 단가 기록을 삭제할까요?")) return;
    try { await api("/api/matprice/" + mid + "/" + del.dataset.mpdel, { method: "DELETE" });
      toast("삭제되었습니다"); refresh(); } catch (e) { /* api 토스트 */ }
  };
}
$("matPriceClose").onclick = () => $("matPriceOverlay").classList.remove("on");
/* 거래처별 판매 단가 — 제품 수정 폼 하단에 붙는다. 출고 저장 시 이 단가가 스냅샷으로 기록된다. */
async function renderProdPrices(pid) {
  let d;
  try { d = await api("/api/prodprice/" + pid); } catch (e) { return; }
  if (!document.querySelector("#mstOverlay.on") || !mstEdit || mstEdit.id !== pid) return;   // 그새 닫혔으면 무시
  const box = document.createElement("div");
  box.className = "fld full";
  box.id = "prodPriceBox";
  box.innerHTML = `<label>거래처별 판매 단가 (원) — 비우면 기본 단가 ${NF(d.unit_price || 0)}원 적용</label>
    <div style="max-height:190px; overflow-y:auto; border:1px solid var(--line-soft); border-radius:8px;">
      ${d.partners.map(p => `<div style="display:flex; align-items:center; gap:8px; padding:5px 10px; border-bottom:1px solid var(--line-soft);">
        <span style="flex:1; font-size:12.5px;">${esc(p.name)}</span>
        <input class="mini-input num" data-pprice="${p.id}" value="${p.price != null ? p.price : ""}"
          inputmode="decimal" placeholder="${NF(d.unit_price || 0)}" style="width:100px">
      </div>`).join("") || '<div class="auto" style="padding:12px">판매처로 등록된 거래처가 없습니다</div>'}
    </div>
    <div class="hint" style="margin-top:3px;">출고를 저장하면 그때의 단가가 기록됩니다 — 나중에 단가를 바꿔도 과거 출고 금액은 그대로입니다.</div>`;
  $("mstForm").appendChild(box);
}
window.closeMaster = () => $("mstOverlay").classList.remove("on");
$("mstSave").onclick = async () => {
  // 숫자칸에 숫자로 해석 안 되는 값이 남아 있으면 저장 차단
  const badEl = [...document.querySelectorAll('#mstForm [inputmode="decimal"]')].find(el =>
    el.value.trim() !== "" && isNaN(Number(el.value.replace(/,/g, ""))));
  if (badEl) {
    badEl.classList.add("bad-num");
    badEl.focus();
    return toast("숫자 칸에 잘못된 값이 있습니다 — 숫자만 입력한 뒤 저장하세요");
  }
  const body = {};
  document.querySelectorAll("#mstForm [data-mf]").forEach(el => {
    if (el.type === "checkbox") { body[el.dataset.mf] = el.checked ? 1 : 0; return; }
    let v = el.value.trim();
    body[el.dataset.mf] = v === "" ? null : (el.matches('[inputmode="decimal"]') ? Number(v.replace(/,/g, "")) : v);
  });
  if (mstEdit.type === "line" && body.parent_id != null) body.parent_id = +body.parent_id;
  if (mstEdit.type === "partner") {   // 유형 = 체크한 표준 유형 + 기타 직접 입력 (콤마로 합침)
    const checked = [...document.querySelectorAll("#mstForm [data-ptype]:checked")].map(c => c.value);
    const etcEl = document.querySelector("#mstForm [data-ptype-etc]");
    const etc = etcEl ? etcEl.value.split(",").map(s => s.trim()).filter(Boolean) : [];
    body.type = [...new Set([...checked, ...etc])].join(", ") || null;
  }
  if (mstEdit.type === "users") {
    // 담당 체크박스는 value가 아니라 체크 상태로 모은다 (복수 지정)
    body.duty = [...document.querySelectorAll("#mstForm [data-newduty]")]
      .filter(c => c.checked).map(c => c.dataset.newduty);
    await api("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    closeMaster(); toast("사용자가 등록되었습니다");
    renderUsersTab();
    return;
  }
  if (!body.name) return toast("이름은 필수입니다");
  // 현재고·기준일을 **둘 다** 안 바꿨을 때만 실사 기록을 만들지 않는다.
  // (예전엔 현재고만 비교해서, 기준일만 고치면 저장이 통째로 버려졌다)
  const ss = document.querySelector('#mstForm [data-mf="stock_set"]');
  const sd = document.querySelector('#mstForm [data-mf="stock_date"]');
  if (ss) {
    const stockSame = ss.value.trim() === (ss.dataset.init || "").trim();
    const dateSame = !sd || sd.value.trim() === (sd.dataset.init || "").trim();
    if (stockSame && dateSame) {
      delete body.stock_set;
      delete body.stock_date;
    } else if (stockSame && !dateSame && ss.value.trim() === "") {
      // 현재고가 비어 있는데 날짜만 바꾼 경우 — 기록할 수량이 없다
      return toast("현재고를 입력해야 그 기준일로 기록됩니다");
    }
  }
  const t = mstEdit.type;
  delete body.pack_set;   // 읽기 전용 표시 필드 — 세트는 pack_set_member(전용 팝업)가 정본
  const priceInputs = [...document.querySelectorAll("#mstForm [data-pprice]")];
  let res = null;
  if (t === "semi" && !mstEdit.id) {
    // 반제품 신규 등록 — 같은 이름의 자재가 있으면 서버가 409로 '전환할까요?'를 물어온다
    const post = b => fetch("/api/masters/semi", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    const errToast = async r => { let m = await r.text(); try { m = JSON.parse(m).detail || m; } catch (e) { } toast(String(m).slice(0, 180)); };
    let r = await post(body);
    if (r.status === 409) {
      let d = {}; try { d = JSON.parse(await r.text()).detail || {}; } catch (e) { }
      if (d.code === "semi_exists") {
        if (!confirm(`이미 '${d.name}'(자재, 단위 ${d.unit || "?"})가 등록돼 있습니다.\n\n이 자재를 '반제품'으로 전환할까요?\n· 재고와 배합비 연결은 그대로 유지됩니다\n· 1배합당 생산량은 ${d.unit || ""} 기준으로 저장됩니다`)) return;
        r = await post({ ...body, convert_existing: true });
        if (!r.ok) return errToast(r);
        closeMaster(); await reloadMaster("semi"); renderMasters();
        return toast("기존 자재를 반제품으로 전환했습니다");
      }
    }
    if (!r.ok) return errToast(r);
    res = await r.json();
  } else if (mstEdit.id) res = await api(`/api/masters/${t}/${mstEdit.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  else { res = await api(`/api/masters/${t}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (t === mTab) MPAGE.page = 1e9; }   // 새 항목은 목록 끝 — 마지막 페이지로 (renderMasters가 범위로 맞춤)
  // 거래처별 판매 단가 (제품 수정 시에만 폼에 있음)
  if (t === "product" && mstEdit.id && priceInputs.length) {
    const prices = {};
    priceInputs.forEach(i => { prices[i.dataset.pprice] = i.value.trim(); });
    try {
      await api("/api/prodprice/" + mstEdit.id, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prices }) });
    } catch (e) { /* api()가 토스트 */ }
  }
  closeMaster();
  await reloadMaster(t);
  // 과거 날짜로 실사를 기록하면 목록의 '현재고/최종 기록일'은 더 최신 기록을 계속 보여준다 —
  // 저장이 안 된 걸로 오해하기 쉬워 그 사실을 알려준다
  const savedDate = body.stock_date;
  if ((t === "raw" || t === "sub" || t === "cons" || t === "equip") && body.stock_set != null && savedDate) {
    const m2 = (M[t] || []).find(x => x.id === mstEdit.id);
    if (m2 && m2.stock_date && m2.stock_date > savedDate) {
      toast(`${savedDate} 실사로 저장했습니다 — 목록의 현재고는 더 최신 기록(${m2.stock_date}) 기준이라 그대로입니다`);
    } else toast("저장되었습니다");
  } else toast("저장되었습니다");
  renderMasters();
  // LOT 관리 화면에서 '소비일 입력'으로 열었으면 LOT 현황 갱신
  if (t === "product" && document.querySelector("#scr-lot.on") && LOT.data) loadLot();
  // 일일 입력에서 '➕ 새 자재 등록'으로 진입한 경우 → 그 행에 방금 만든 자재 자동 선택
  if (pendingNewMat && (t === "raw" || t === "sub" || t === "cons" || t === "equip") && res && res.id) {
    if (pendingNewMat.list === "usage" && E.usage[pendingNewMat.index]) {
      E.usage[pendingNewMat.index].material_id = res.id;
      renderUsage();
    } else if (pendingNewMat.list === "eMat" && E.mat[pendingNewMat.index]) {
      E.mat[pendingNewMat.index].material_id = res.id;
      E.mat[pendingNewMat.index].prev_qty = 0;
      renderMat();
    } else if ((pendingNewMat.list === "eMatIn" || pendingNewMat.list === "eSupIn") && E.matIn[pendingNewMat.index]) {
      E.matIn[pendingNewMat.index].material_id = res.id;
      renderMatIn();
    } else if (pendingNewMat.list === "ship" && E.ship[pendingNewMat.index]) {   // 출고 행 파렛트·빵상자
      const c = SHIP_CTR[pendingNewMat.ctr] || SHIP_CTR[1];
      E.ship[pendingNewMat.index][c.mk] = res.id; E.dirty = true;
      try { localStorage.setItem(c.ls, res.id); } catch (err) { }
      renderShip();
    }
    toast("새 자재가 등록되어 해당 행에 선택되었습니다");
  }
  pendingNewMat = null;
  if (pendingFreight != null && t === "partner" && res && res.id && E.freight[pendingFreight]) {
    Object.assign(E.freight[pendingFreight], { carrier_id: res.id, courier: "" });
    rememberFreight(E.freight[pendingFreight]); renderFreight();
    toast("운송사가 등록되어 해당 운송 행에 선택되었습니다");
  }
  pendingFreight = null;
};

/* ══ 기록 조회 ═════════════════════════ */
const lkCal = Calendar("lk", d => loadLookup(d));
// 인원·가동 라인 행 클릭 → 공정별 하위 행 펼침/접힘 (위임: lkDetail은 innerHTML 교체돼도 유지됨)
$("lkDetail").addEventListener("click", e => {
  const line = e.target.closest(".lk-line"); if (!line) return;
  const id = line.dataset.lkgrp;
  const open = line.classList.toggle("lk-open");
  $("lkDetail").querySelectorAll(".lk-proc-" + id).forEach(tr => tr.style.display = open ? "" : "none");
  const caret = $("lkDetail").querySelector(`[data-lkcaret="${id}"]`);
  if (caret) caret.textContent = open ? "▾" : "▸";
});
async function loadLookup(date) {
  const d = await api("/api/day/" + date);
  const prodRows = d.production.map(r => `<tr><td><b>${esc(r.name)}</b></td>
    <td class="r">${r.plan_qty ? NF(r.plan_qty) : "—"}</td><td class="r">${NF(r.prod_qty)}</td>
    <td class="r">${NF(r.defect_qty)}${r.defect_reason ? `<div class="auto" style="font-size:10.5px; color:#98670F;">🏷 ${esc(r.defect_reason)}</div>` : ""}</td></tr>`).join("");
  const shipRows = d.shipment.map(r => `<tr><td><b>${esc(r.name)}</b></td>
    <td>${esc(r.partner || "—")}</td><td class="r">${NF(r.qty)}</td>
    <td class="auto">${r.prod_date ? "LOT " + r.prod_date.slice(5) : "—"}</td></tr>`).join("");
  const matRows = d.materials.filter(r => r.used_qty).sort((a, b) => b.used_qty - a.used_qty).slice(0, 15)
    .map(r => `<tr><td><b>${esc(r.name)}</b></td><td class="r">${NF(r.prev_qty)}</td>
      <td class="r">${NF(r.in_qty)}</td><td class="r">${NF(r.real_qty)}</td>
      <td class="r"><button class="uselink num" onclick="openUseLk(${r.material_id},'${date}')">${NF(r.used_qty)}</button></td></tr>`).join("");
  // 원부자재 입고 (제조일자·유통기한 포함)
  const inRows = (d.mat_in || []).map(r => `<tr><td><b>${esc(r.name)}</b></td>
    <td class="r">${NF(r.qty)} ${esc(r.unit || "")}</td>
    <td class="auto">${r.made_date || "—"}</td>
    <td class="auto">${r.expiry || "—"}</td><td class="auto">${esc(r.note || "")}</td></tr>`).join("");
  // 인원·가동 — 같은 라인(공정 여럿)은 한 줄로 묶고, 클릭하면 공정별로 펼침(드롭다운)
  const hcOf = r => (Number(r.headcount) || 0) + (Number(r.agency_count) || 0);
  const agencyTag = r => Number(r.agency_count) > 0 ? ` <span class="auto" style="font-size:10.5px">(용역 ${NF(r.agency_count)})</span>` : "";
  const byLk = {};
  (d.staffing || []).forEach(r => { const k = r.line_group || r.line || "—"; (byLk[k] = byLk[k] || []).push(r); });
  let lkGi = 0;
  const stRows = Object.entries(byLk).map(([line, rs]) => {
    if (rs.length === 1) {   // 공정 1개 라인 = 한 줄
      const r = rs[0];
      return `<tr><td><b>${esc(line)}</b>${r.process ? ` <span class="auto" style="font-size:11px">/ ${esc(r.process)}</span>` : ""}</td>
        <td class="r">${NF(hcOf(r))}명${agencyTag(r)}</td>
        <td class="r">${r.work_hours ? NF(r.work_hours) + "h" : "—"}</td>
        <td class="auto">${esc(r.stop_reason || "")}</td></tr>`;
    }
    const id = lkGi++;
    const head = rs.reduce((a, r) => a + hcOf(r), 0);
    const wh = Math.max(...rs.map(r => r.work_hours || 0));
    const stops = rs.map(r => r.stop_reason).filter(Boolean).join(" · ");
    const parent = `<tr class="lk-line" data-lkgrp="${id}" style="cursor:pointer; font-weight:700; background:var(--bg)"
        title="클릭하면 공정별로 펼쳐집니다">
      <td><span class="lk-caret" data-lkcaret="${id}" style="display:inline-block; width:14px; color:var(--muted)">▸</span><b>${esc(line)}</b>
        <span class="auto" style="font-weight:500; font-size:11px">공정 ${rs.length}개</span></td>
      <td class="r">${NF(head)}명</td>
      <td class="r">${wh ? NF(wh) + "h" : "—"}</td>
      <td class="auto" style="font-weight:500">${esc(stops)}</td></tr>`;
    const kids = rs.map(r => `<tr class="lk-proc lk-proc-${id}" style="display:none">
      <td class="auto" style="padding-left:24px">└ ${esc(r.process || "공정 미지정")}</td>
      <td class="r">${NF(hcOf(r))}명${agencyTag(r)}</td>
      <td class="r auto">${r.work_hours ? NF(r.work_hours) + "h" : "—"}</td>
      <td class="auto">${esc(r.stop_reason || "")}</td></tr>`).join("");
    return parent + kids;
  }).join("");
  // 생산 사진 (보기 전용)
  const photoHtml = (d.photos || []).length
    ? `<div class="photo-grid" style="margin-top:4px;">${d.photos.map(p =>
        `<div class="ph-item"><img class="lb-img" src="/dayphoto/${encodeURIComponent(p.file)}" alt="생산 사진"
           style="cursor:zoom-in;" title="클릭하면 크게 보기"></div>`).join("")}</div>`
    : "";
  const sec = (title, html) => html
    ? `<div style="font-size:12px;font-weight:800;color:var(--muted);margin:14px 0 6px;">${title}</div>${html}` : "";
  const tbl = (head, rows2) => `<div class="tbl-wrap"><table><thead><tr>${head}</tr></thead><tbody class="num">${rows2}</tbody></table></div>`;
  const hasAny = d.production.length || d.shipment.length || matRows || inRows || stRows || (d.photos || []).length || d.memo;
  $("lkDetail").innerHTML = `
    <h2>${date} (${dowOf(date)}) 기록
      ${d.exists ? '<span class="chip ok">저장됨</span>' : '<span class="chip warn">기록 없음</span>'}
      <span class="spacer"></span>
      <button class="btn sm" onclick="gotoEntry('${date}')">✏️ 이 날짜 수정</button></h2>
    ${d.production.length ? sec("🏭 생산실적",
      tbl('<th>제품명</th><th class="r">계획</th><th class="r">생산</th><th class="r">불량 · 사유</th>', prodRows)) : ""}
    ${d.shipment.length ? sec("🚚 완제품 출고",
      tbl('<th>제품명</th><th>거래처</th><th class="r">출고량</th><th>생산LOT</th>', shipRows)) : ""}
    ${sec("📥 원부자재 입고", inRows
      ? tbl('<th>자재명</th><th class="r">입고량</th><th>제조일자</th><th>유통기한</th><th>비고</th>', inRows) : "")}
    ${matRows ? sec("🧾 원부자재 사용 상위 15",
      tbl('<th>자재명</th><th class="r">전일</th><th class="r">입고</th><th class="r">실재고</th><th class="r">사용량</th>', matRows)) : ""}
    ${sec("👷 인원 · 가동", stRows
      ? tbl('<th>라인 / 공정</th><th class="r">인원</th><th class="r">실가동</th><th>정지사유</th>', stRows) : "")}
    ${(d.lots || []).filter(l => l.kind === "stock").length ? sec("📦 재고 LOT 현황 (생산일자별 · 소비기한)",
      tbl('<th>제품명</th><th class="r">수량</th><th class="r">생산일자</th><th class="r">소비기한</th>',
        d.lots.filter(l => l.kind === "stock").map(l => `<tr>
          <td><b>${esc(l.name)}</b></td><td class="r">${NF(l.qty)}</td>
          <td class="r">${l.made_date || "—"}</td><td class="r">${l.expiry || "—"}</td></tr>`).join(""))) : ""}
    ${sec("📷 생산 현장 사진", photoHtml)}
    ${d.memo ? sec("📝 특이사항",
      `<div style="font-size:13px;border:1px solid var(--line);border-radius:8px;padding:9px 12px;">${esc(d.memo)}</div>`) : ""}
    ${!hasAny ? '<div class="auto">이 날짜에는 기록이 없습니다</div>' : ""}`;
}
window.openUseLk = (mid, date) => openUse(mid, date);
window.gotoEntry = (date) => {
  entryNavBtn().click();
  entryCal.ym = date.slice(0, 7); entryCal.sel = date; entryCal.render(); loadDay(date);
};
/* 재고 이력 → 일일 입력으로 넘어온 경우 '돌아가기' — 원래 화면(스크롤 위치)으로 가서 이력 창을 다시 연다.
   하단 파란 버튼 또는 브라우저 뒤로가기(Alt+←·마우스 뒤로 버튼)로. 저장 안 한 변경이 있으면 이탈 확인을 거친다. */
let MHBACK = null;   // { scr, y, mid, name, go }
function mhBackShow() {
  const on = !!MHBACK && document.querySelector(".screen.on")?.id === "scr-entry";
  $("mhBackFab").style.display = on ? "" : "none";
  if (on) $("mhBackFab").textContent = `◀ '${MHBACK.name}' 재고 이력으로 돌아가기`;
}
function mhBackGo() {
  if (!MHBACK) return;
  MHBACK.go = Date.now();
  document.querySelector(`#nav button[data-scr="${MHBACK.scr}"]`).click();   // 저장 안 한 변경이 있으면 이탈 확인
}
$("mhBackFab").onclick = mhBackGo;
window.addEventListener("popstate", () => {
  if (MHBACK && document.querySelector(".screen.on")?.id === "scr-entry") mhBackGo();
});
$("nav").addEventListener("click", async e => {   // 화면 전환 뒤 (위의 전환 처리보다 나중에 실행)
  const b = e.target.closest("button[data-scr]"); if (!b || !MHBACK) return;
  const cur = document.querySelector(".screen.on")?.id;
  if (cur === "scr-entry") { mhBackShow(); return; }
  const bk = MHBACK;
  if (cur === "scr-" + bk.scr && bk.go && Date.now() - bk.go < 120000) {   // 돌아가기로 원래 화면 도착
    MHBACK = null; mhBackShow();
    if (bk.scr === "items") { try { await reloadMaster(mTab); } catch (err) { } }
    window.scrollTo(0, bk.y || 0);
    openMatHistory(bk.mid);
    return;
  }
  MHBACK = null; mhBackShow();   // 다른 화면으로 직접 이동하면 돌아가기 해제
});
/** 자재 재고 이력의 날짜 클릭 → 그날 일일 입력 재고 탭으로 가서 그 자재 행을 잠깐 강조 */
async function gotoEntryMaterial(date, mid) {
  const from = (document.querySelector(".screen.on")?.id || "").replace("scr-", "");
  if (from && from !== "entry") {   // 처음 넘어올 때만 출발 화면 기억 (일일 입력 안에서 다시 열면 유지)
    MHBACK = { scr: from, y: window.scrollY, mid, name: (materialById(mid) || {}).name || "자재" };
    try { history.pushState({ mhback: 1 }, ""); } catch (err) { }
  } else if (MHBACK) { MHBACK.mid = mid; MHBACK.name = (materialById(mid) || {}).name || MHBACK.name; }
  entryNavBtn("stock").click();
  entryCal.ym = date.slice(0, 7); entryCal.sel = date; entryCal.render();
  await loadDay(date);
  entryTab = "stock"; renderEntryTabs();
  await new Promise(r => setTimeout(r, 60));
  const i = (E.mat || []).findIndex(r => r.material_id === mid);
  const tr = i >= 0 ? $("eMat").querySelector(`tr[data-i="${i}"]`)
    : ($("eMat").querySelector(`[data-use="${mid}"]`) || $("eMat").querySelector(`[data-fixreal="${mid}"]`) || {}).closest?.("tr");
  const m = materialById(mid) || {};
  if (!tr) { toast(`${date} — '${m.name || "자재"}' 행이 이 날짜 재고 실사에 없습니다`); return; }
  tr.scrollIntoView({ block: "center" });
  tr.style.transition = "background .3s"; tr.style.background = "#fff3bf";
  setTimeout(() => { tr.style.background = ""; }, 2200);
}

/* ══ 사이드바 '발주 필요' 알림 ══
   팝업 대신 상주형 — 업무 흐름을 막지 않으면서 놓치지 않게.
   자재 담당(stock)·admin에게만 보인다. */
async function loadLowStock() {
  const canSee = ROLE === "admin" || MYDUTY.has("stock");
  const wrap = $("poNeedWrap");
  if (!canSee) { if (wrap) wrap.style.display = "none"; return; }
  let d;
  try { d = await api("/api/lowstock"); } catch (e) { return; }
  const items = d.items || [];
  const todo = items.filter(x => !x.ordered);          // 아직 발주 안 한 것 = 진짜 할 일
  // 상단바 배지 — 부족이 없어도 진입점으로 표시(엑셀 메모 팝업). 부족 있으면 경고 톤
  if (wrap) wrap.style.display = "";
  const badge = $("poNeedBadge");
  badge.classList.toggle("warn", todo.length > 0);
  badge.innerHTML = todo.length ? `⚠ 발주 필요 <b>${todo.length}종</b>` : "📋 발주 관리";
  const panel = $("lowPanel");    // 메모 팝업 내용 — 열림 여부는 배지 클릭으로 토글
  panel.classList.toggle("ok", !todo.length);
  $("lowpTitle").textContent = todo.length ? "⚠ 발주 필요" : "📋 발주 관리";
  $("lowpCnt").textContent = items.length
    ? (todo.length ? `${todo.length}종` : "발주 완료") : "";
  $("lowpList").innerHTML = items.map(x => `
    <button class="lowp-item ${x.ordered ? "ordered" : ""}" data-lowmid="${x.id}"
      title="${esc(x.name)} — 재고 ${NF(x.stock)} ${esc(x.unit)} / 안전재고 ${NF(x.safety)}${x.ordered ? `\n이미 발주함${x.order_date ? " (" + x.order_date + ")" : ""}` : `\n${NF(x.shortfall)} ${esc(x.unit)} 부족 — 클릭하면 발주량 입력으로 이동`}">
      <span class="nm">${x.ordered ? "✓ " : ""}${esc(x.name)}</span>
      <span class="qt">${x.ordered ? "발주함" : NF(x.shortfall) + " " + esc(x.unit)}</span></button>`).join("")
    || '<div style="font-size:11px; color:var(--side-muted); padding:2px 6px">안전재고 미달 자재 없음</div>';
  $("lowpNote").innerHTML = "";   // 안전재고 미설정 자재는 판단 기준이 없어 안내하지 않음 (대시보드와 동일 기준)
}
$("lowPanel").addEventListener("click", e => {
  if (e.target.closest("[data-lowsetup]")) {          // 안전재고 설정하러 가기
    document.querySelector('#nav button[data-scr="items"]').click();
    const t = document.querySelector('#itemTabs button[data-mt="raw"]');
    if (t) t.click();
    toast("안전재고를 설정하면 '발주 필요' 알림이 정확해집니다 — [⚡ 빠른 편집]으로 표에서 바로 입력할 수 있습니다");
    return;
  }
  const it = e.target.closest("[data-lowmid]");
  if (!it) return;
  gotoLowMaterial(+it.dataset.lowmid);
});
// 상단바 발주 배지 → 엑셀 메모 팝업 토글 · 바깥 클릭 시 닫힘
$("poNeedBadge").addEventListener("click", e => {
  e.stopPropagation();
  const m = $("lowPanel");
  m.style.display = (m.style.display === "flex") ? "none" : "flex";
});
document.addEventListener("click", e => {
  const m = $("lowPanel");
  if (!m || m.style.display !== "flex") return;
  if (e.target.closest("#lowPanel") || e.target.closest("#poNeedBadge")) return;
  m.style.display = "none";
});
// 메모 안 버튼(발주서·이력·일괄·계획·부족항목)을 누르면 화면전환/모달이 뜨므로 메모를 닫는다.
// 각 버튼 핸들러가 stopPropagation을 쓰므로 capture 단계에서 처리(그들보다 먼저 실행).
$("lowPanel").addEventListener("click", e => {
  if (e.target.closest("button")) $("lowPanel").style.display = "none";
}, true);
/** 그 자재의 발주량 입력칸으로 이동 — 없으면 재고 실사에 행을 추가해 준다 */
async function gotoLowMaterial(mid) {
  entryNavBtn("stock").click();
  if (!E.date) { entryCal.sel = todayISO(); await loadDay(todayISO()); }
  entryTab = "stock"; renderEntryTabs();
  await new Promise(r => setTimeout(r, 60));
  let i = (E.mat || []).findIndex(r => r.material_id === mid);
  if (i < 0) {   // 실사 행이 없으면 추가 (자동 반영 행이면 그 값을 가져와서)
    const a = (E.autoMat || []).find(r => r.material_id === mid);
    E.mat.push({ material_id: mid, prev_qty: a ? a.prev_qty : (E.prevStock[mid] ?? 0),
      in_qty: a ? a.in_qty : "", real_qty: a ? a.real_qty : "", order_date: "", order_qty: "" });
    i = E.mat.length - 1;
    renderMat();
  }
  const inp = $("eMat").querySelector(`tr[data-i="${i}"] [data-f="order_qty"]`);
  if (inp) {
    inp.scrollIntoView({ block: "center" });
    inp.focus(); inp.select();
    const m = materialById(mid) || {};
    toast(`'${m.name}' 발주량을 입력하세요 — 저장하면 알림에서 '발주함'으로 바뀝니다`);
  }
}

/* ══ 발주서 — 거래처에 주문 (작성·저장·인쇄·메일) ═════════ */
const PO = { items: [], id: null, seq: null, locked: false, created_by: "" };
const PO_AMT_KEY = "po_show_amt";
function poShowAmtPref() { try { return localStorage.getItem(PO_AMT_KEY) !== "0"; } catch (e) { return true; } }
function poSetShowAmtPref(v) { try { localStorage.setItem(PO_AMT_KEY, v ? "1" : "0"); } catch (e) { } }
const poMoney = () => canM("mat_amt") || canM("mat_price");   // 단가·금액 열람 권한
let COINFO = null;   // 우리 회사 정보(발주서 우측 상자) — 열 때마다 새로 읽어 도장 교체도 바로 반영
async function loadCo() { try { COINFO = await api("/api/company"); } catch (e) { COINFO = COINFO || {}; } return COINFO; }
const PO_LASTP = {};   // 자재별 최근 입고 단가 (단가 칸 기본값)
const poVat = it => it.taxfree ? 0 : Math.round(Math.round(poItemPrice(it) * _num(it.qty)) * 0.1);   // 품목 부가세 (면세면 0)
async function openPo(prefillLow) {
  PO.items = []; PO.id = null; PO.seq = null; PO.locked = false; PO.created_by = "";
  // 거래처: 검색 입력(datalist) — 자재 공급처를 먼저, 미등록 이름 직접 입력도 허용
  const list = M.partner.filter(p => p.status !== "중지")
    .sort((a, b) => (pHasType(b,"자재 공급처") - pHasType(a,"자재 공급처")) || a.name.localeCompare(b.name, "ko"));
  $("poPartnerDl").innerHTML = list.map(p => `<option value="${esc(p.name)}">${esc(p.type || "")}</option>`).join("");
  $("poPartner").value = "";
  $("poDate").value = todayISO();
  $("poDue").value = ""; $("poNote").value = "";
  // 자재 검색 자동완성 목록 (원재료/부재료 전체)
  $("poMatDl").innerHTML = M.raw.concat(M.sub, supItems())
    .map(m => `<option value="${esc(m.name)}">${kindKo(m.kind)}</option>`).join("");
  document.querySelectorAll("#poOverlay .po-money").forEach(el => el.style.display = poMoney() ? "" : "none");
  $("poShowAmt").checked = poShowAmtPref();
  if (poMoney()) { try { Object.assign(PO_LASTP, await api("/api/matlastprice")); } catch (e) { } }
  loadCo();
  if (prefillLow) await poFillFromLow();
  renderPoItems();
  loadPoHistory();
  $("poOverlay").classList.add("on");
}
window.closePo = () => $("poOverlay").classList.remove("on");
$("poShowAmt").addEventListener("change", e => poSetShowAmtPref(e.target.checked));
async function poFillFromLow() {
  try {
    const d = await api("/api/lowstock");
    const items = (d.items || []).filter(x => !x.ordered);
    if (!items.length) { toast("안전재고 미달(미발주) 자재가 없습니다"); return; }
    items.forEach(x => {
      if (!PO.items.some(it => it.material_id === x.id))
        PO.items.push({ material_id: x.id, qty: Math.ceil(x.shortfall * 100) / 100, price: "", taxfree: +(materialById(x.id) || {}).taxfree === 1 });
    });
  } catch (e) { /* api가 토스트 */ }
}
const _num = v => Number(String(v ?? "").replace(/,/g, "")) || 0;
function poItemPrice(it) { return it.price !== "" && it.price != null ? _num(it.price) : (PO_LASTP[it.material_id] || 0); }
function renderPoItems() {
  const money = poMoney();
  $("poItems").innerHTML = PO.items.map((it, i) => {
    const m = materialById(it.material_id) || {};
    const pr = poItemPrice(it);
    return `<tr data-poi="${i}">
      <td><input class="mini-input" data-pf="matq" list="poMatDl" value="${esc(m.name || it.matq || "")}"
        placeholder="🔍 자재 이름 검색" autocomplete="off" style="text-align:left; min-width:210px; width:100%;"></td>
      <td class="r"><input class="mini-input num" data-pf="qty" value="${it.qty ?? ""}" style="width:90px" inputmode="decimal"></td>
      <td class="auto">${esc(m.unit || "")}</td>
      ${money ? `<td class="r"><input class="mini-input num" data-pf="price" value="${it.price ?? ""}" placeholder="${pr ? NF(pr) : "단가"}" style="width:90px" inputmode="decimal" title="비워 두면 최근 입고 단가(${pr ? NF(pr) : "없음"})로 저장 · 0을 적으면 무상(샘플) 0원"></td>
      <td class="r" data-pfsup>${pr && _num(it.qty) ? NF(Math.round(pr * _num(it.qty))) : "—"}</td>
      <td style="text-align:center; white-space:nowrap;"><label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer; font-size:12px;" title="체크 해제 = 면세 (부가세 0원)">
        <input type="checkbox" data-pf="vat" ${it.taxfree ? "" : "checked"} style="width:15px; height:15px;"><span data-pfvat class="${it.taxfree ? "auto" : ""}">${it.taxfree ? "면세" : (pr && _num(it.qty) ? NF(poVat(it)) : "10%")}</span></label></td>` : ""}
      <td><button class="btn ghost sm" data-podel>삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="${money ? 7 : 4}" class="auto">[⚠ 부족 자재 채우기] 또는 [+ 품목 추가]로 품목을 넣으세요</td></tr>`;
  poUpdateSum();
}
function poUpdateSum() {
  if (!poMoney()) return;
  let sup = 0;
  let vat = 0;
  PO.items.forEach(it => { if (it.material_id) { sup += Math.round(poItemPrice(it) * _num(it.qty)); vat += poVat(it); } });
  const all = PO.items.filter(it => it.material_id);
  if ($("poVatAll")) { const n = all.filter(it => !it.taxfree).length;
    $("poVatAll").checked = all.length > 0 && n === all.length; $("poVatAll").indeterminate = n > 0 && n < all.length; }
  $("poSum").innerHTML = sup ? `공급가액 <b class="num">${NF(sup)}</b> · 부가세 <b class="num">${NF(vat)}</b> · 합계 <b class="num" style="font-size:14px;">${NF(sup + vat)}</b>원` : "";
}
$("poItems").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-poi]"); if (!tr) return;
  const it = PO.items[+tr.dataset.poi]; if (!it) return;
  const f = e.target.dataset.pf; if (!f) return;
  if (f === "qty" || f === "price") {
    it[f] = e.target.value;
    const pr = poItemPrice(it), c = tr.querySelector("[data-pfsup]");
    if (c) c.textContent = pr && _num(it.qty) ? NF(Math.round(pr * _num(it.qty))) : "—";
    const v = tr.querySelector("[data-pfvat]");
    if (v && !it.taxfree) v.textContent = pr && _num(it.qty) ? NF(poVat(it)) : "10%";
    poUpdateSum();
  }
  if (f === "vat") { it.taxfree = !e.target.checked; renderPoItems(); }
});
$("poVatAll").addEventListener("change", e => {   // 머리 체크 = 전체 과세/면세
  PO.items.forEach(it => { it.taxfree = !e.target.checked; });
  renderPoItems();
});
// 자재 이름 입력 확정(선택/포커스 이탈) 시 해석: 정확 일치 → 부분 일치 1건 → 안내
$("poItems").addEventListener("change", e => {
  if (e.target.dataset.pf !== "matq") return;
  const tr = e.target.closest("tr[data-poi]"); if (!tr) return;
  const it = PO.items[+tr.dataset.poi]; if (!it) return;
  const q = e.target.value.trim();
  it.matq = q;
  if (!q) { it.material_id = null; renderPoItems(); return; }
  const all = M.raw.concat(M.sub, M.cons || [], M.equip || []);
  let m = all.find(x => x.name === q);
  if (!m) {
    const cands = all.filter(x => x.name.toLowerCase().includes(q.toLowerCase()));
    if (cands.length === 1) m = cands[0];
    else if (cands.length > 1) { toast(`'${q}'와(과) 비슷한 자재가 ${cands.length}개 있습니다 — 목록에서 선택해주세요`); return; }
  }
  if (!m) { toast(`'${q}' — 등록된 자재가 아닙니다`); it.material_id = null; return; }
  it.material_id = m.id;
  it.matq = "";
  it.taxfree = +m.taxfree === 1;   // 자재 기준정보의 과세/면세를 기본값으로
  renderPoItems();   // 단위·단가 표시 갱신
});
$("poItems").addEventListener("click", e => {
  const d = e.target.closest("[data-podel]"); if (!d) return;
  PO.items.splice(+d.closest("tr[data-poi]").dataset.poi, 1);
  renderPoItems();
});
$("poAddItem").onclick = () => { PO.items.push({ material_id: null, qty: "", price: "", taxfree: false }); renderPoItems(); };
$("poFillLow").onclick = async () => { await poFillFromLow(); renderPoItems(); };
function poBody() {
  // 입력한 이름이 등록 거래처와 정확히 일치하면 그 거래처로, 아니면 이름만 저장(미등록 거래처 허용)
  const pname = $("poPartner").value.trim();
  const pa = M.partner.find(p => p.name === pname);
  return { id: PO.id || undefined, date: $("poDate").value || todayISO(),
    partner_id: pa ? pa.id : null, partner_name: pname,
    due: $("poDue").value || "", note: $("poNote").value.trim(),
    items: PO.items.filter(it => it.material_id)
      .map(it => ({ material_id: it.material_id, qty: _num(it.qty), taxfree: !!it.taxfree,
        price: poMoney() && String(it.price ?? "").trim() !== "" ? _num(it.price) : null })) };
}
/* 발주서 저장(새로 만들기 / 불러온 발주서면 수정) — 저장·인쇄·메일·복사 모두 이 함수를 거쳐 [발주 현황] 목록에 남는다 */
async function poSave(silent) {
  const b = poBody();
  if (!b.items.length) { toast("발주 품목을 추가해주세요"); return null; }
  if (!b.items.some(it => it.qty > 0)) { toast("발주 수량을 입력해주세요"); return null; }
  if (PO.locked && PO.id) return PO.id;   // 이미 보낸 발주서 — 다시 저장하지 않음(보낸 내용 보존)
  try {
    const r = await api("/api/po", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    PO.id = r.id;
    if (!silent) toast(`발주서 #${r.id} 저장됨 — [발주 현황] 목록에 표시됩니다`);
    loadPoHistory();
    if (POSTAT.data) loadPoStat();
    return r.id;
  } catch (e) { return null; }   // api가 토스트
}
$("poSaveBtn").onclick = () => poSave(false);
function poStChip(h) {
  const t = h.recv_state === "부분입고" ? `진행중 · 부분입고` : h.recv_state === "종결" ? "완료 · 잔량종결" : h.status;
  return `<span class="po-st ${h.status === "완료" ? "done" : "open"}" title="${esc(h.recv_state || "")}">${t}</span>`;
}
const poNo = h => `${(h.date || "").replace(/-/g, "/")}${h.seq ? " -" + h.seq : ""}`;
async function loadPoHistory() {
  let hist = [];
  try { hist = await api("/api/po"); } catch (e) { }
  $("poHistory").innerHTML = hist.map(h => `
    <div style="display:flex; align-items:center; gap:8px; padding:5px 10px; border-bottom:1px solid var(--line-soft); font-size:12.5px;">
      <button class="uselink" data-poload="${h.id}" title="클릭하면 이 발주서를 엽니다">${poNo(h)} · ${esc(h.partner)}</button>
      <span class="auto">${h.items.length}종</span>${poStChip(h)}
      ${h.sent_at ? `<span class="auto" style="color:var(--ok); font-size:11px;" title="${esc(h.sent_to || "")} · ${esc(h.sent_at)}">📧 발송됨</span>` : ""}
      <span class="spacer"></span>
      ${(!h.sent_at && !(h.receipts || []).length) || ROLE === "admin"
        ? `<button class="btn ghost sm" data-podelhist="${h.id}" style="color:var(--crit)">삭제</button>` : ""}
    </div>`).join("") || '<div class="auto" style="padding:10px;">저장된 발주서가 없습니다</div>';
  PO.hist = hist;
}
const poEditable = h => !(h.receipts || []).length && (!h.sent_at || ROLE === "admin");
function applyPoRecord(h) {   // 저장된 발주서를 작성 폼에 불러오기 (수정·재인쇄·재발송용)
  PO.id = h.id; PO.seq = h.seq; PO.locked = !!h.sent_at && ROLE !== "admin"; PO.created_by = h.created_by || "";
  $("poPartner").value = h.partner === "거래처 미지정" ? "" : h.partner;
  $("poDate").value = h.date; $("poDue").value = h.due || ""; $("poNote").value = h.note || "";
  PO.items = h.items.map(it => ({ material_id: it.material_id, qty: it.qty, price: it.price ?? "", taxfree: !!it.taxfree }));
  renderPoItems();
  toast(`발주서 ${poNo(h)} 불러옴 — 고친 뒤 [저장]하면 이 발주서가 수정됩니다`);
}
// 기록 열기 — 입고 기록이 있거나 보낸 발주서는 보기(입고·종결·인쇄), 아니면 작성 폼으로 (수정·발송)
async function openPoRecord(h, viewFirst) {
  if (viewFirst || !poEditable(h)) { openPoView(h); return; }
  if (!$("poOverlay").classList.contains("on")) await openPo(false);
  applyPoRecord(h);
}
$("poHistory").addEventListener("click", async e => {
  const ld = e.target.closest("[data-poload]");
  if (ld) {
    const h = (PO.hist || []).find(x => x.id === +ld.dataset.poload);
    if (h) openPoRecord(h);
    return;
  }
  const del = e.target.closest("[data-podelhist]");
  if (del && confirm(`발주서 #${del.dataset.podelhist}를 삭제할까요?`)) {
    try { await api("/api/po/" + del.dataset.podelhist, { method: "DELETE" }); loadPoHistory(); if (POSTAT.data) loadPoStat(); } catch (err) { }
  }
});

/* ── 발주서 이력 목록 (사이드바 [📑 이력]) — 발송 여부까지 한눈에, 열기=재인쇄·재발송 ── */
async function openPoList() {
  let hist = [];
  try { hist = await api("/api/po?limit=20"); } catch (e) { }   // 빠른 확인용 — 전체는 발주 현황에서
  PO.listHist = hist;
  $("poListBody").innerHTML = hist.map(h => `<tr>
    <td class="r">${poNo(h)}</td>
    <td>${h.date}</td>
    <td style="max-width:170px; overflow:hidden; text-overflow:ellipsis;"><b>${esc(h.partner)}</b></td>
    <td class="r" title="${esc(h.items.map(i => i.name).join(", "))}">${h.items.length}종</td>
    <td class="auto">${esc(h.created_by || "—")}</td>
    <td style="font-size:11.5px;">${h.sent_at
      ? `<span style="color:var(--ok); font-weight:700">📧 발송됨</span><br><span class="auto">${esc(h.sent_to || "")} · ${esc(h.sent_at.slice(0, 16))}</span>`
      : '<span class="auto">—</span>'} ${poStChip(h)}</td>
    <td style="white-space:nowrap;">
      <button class="btn ghost sm" data-plopen="${h.id}">${poEditable(h) ? "열기" : "보기"}</button>
      ${(!h.sent_at && !(h.receipts || []).length) || ROLE === "admin"
        ? `<button class="btn ghost sm" data-pldel="${h.id}" style="color:var(--crit)">삭제</button>` : ""}</td></tr>`).join("")
    || '<tr><td colspan="7" class="auto">저장된 발주서가 없습니다 — [📋 발주서]에서 저장하면 여기 쌓입니다</td></tr>';
  $("poListOverlay").classList.add("on");
}
window.closePoList = () => $("poListOverlay").classList.remove("on");
$("lowpPoList").addEventListener("click", e => { e.stopPropagation(); openPoList(); });
$("poListBody").addEventListener("click", async e => {
  const op = e.target.closest("[data-plopen]");
  if (op) {
    const h = (PO.listHist || []).find(x => x.id === +op.dataset.plopen); if (!h) return;
    if (!poEditable(h)) { openPoView(h); return; }   // 보낸·입고된 발주서 = 보기 (이력 목록 위에 표시)
    closePoList();
    await openPo(false);      // 작성 모달 열고
    applyPoRecord(h);         // 해당 발주서 불러오기 (수정·발송 가능)
    return;
  }
  const del = e.target.closest("[data-pldel]");
  if (del && confirm(`발주서 #${del.dataset.pldel}를 삭제할까요?`)) {
    try { await api("/api/po/" + del.dataset.pldel, { method: "DELETE" }); openPoList(); } catch (err) { }
  }
});
/* 발주서 보기 — 저장 스냅샷 그대로 문서 표시 + 입고 이력(차수별 취소) + 입고 처리·잔량 종결·수정·인쇄 */
const POVIEW = { h: null };
async function openPoView(h) {
  POVIEW.h = h;
  await loadCo();
  $("poViewTitle").textContent = `📋 발주서 ${poNo(h)} — ${h.partner}`;
  $("poViewSub").innerHTML = `${poStChip(h)} 입고 ${NF(h.recv_qty || 0)} / ${NF(h.order_qty || 0)}`
    + (h.sent_at ? ` · 📧 발송 ${esc(h.sent_at.slice(0, 16))} → ${esc(h.sent_to || "")}` : "")
    + ` · 작성 ${esc(h.created_by || "—")}`;
  document.querySelectorAll("#poViewOverlay .po-money").forEach(el => el.style.display = poMoney() ? "" : "none");
  $("poViewShowAmt").checked = poShowAmtPref();
  renderPoViewDoc();
  const rc = h.receipts || [];
  $("poViewRecv").innerHTML = rc.length ? `<div style="font-size:12.5px; font-weight:700; margin-bottom:4px;">📥 입고 이력</div>
    <div class="tbl-wrap"><table style="font-size:12px;"><thead><tr><th>차수</th><th>입고일</th><th>품목·수량</th><th>처리</th><th></th></tr></thead><tbody class="num">
    ${rc.map(r => `<tr><td>${r.no}차</td><td>${esc(r.date || "")}</td>
      <td style="white-space:normal;">${(r.items || []).map(x => { const it = h.items[x.i] || {}; return `${esc(it.name || "?")} <b>${NF(x.qty)}</b>${esc(it.unit || "")}${x.expiry ? ` <span class="auto" style="font-size:11px;">(유통 ${esc(x.expiry)})</span>` : ""}`; }).join(", ")}</td>
      <td class="auto">${esc(r.by || "")} ${esc((r.at || "").slice(5, 16))}</td>
      <td><button class="btn ghost sm" data-pvunrecv="${r.no}" style="color:#B45309; border-color:#B45309;" title="이 차수의 입고 기록을 삭제하고 재고를 되돌립니다">↩ 취소</button></td></tr>`).join("")}
    </tbody></table></div>` : "";
  const open = h.status === "진행중";
  $("poViewRecvBtn").style.display = open ? "" : "none";
  $("poViewClose").style.display = open && rc.length ? "" : "none";
  $("poViewReopen").style.display = h.recv_state === "종결" ? "" : "none";
  $("poViewEdit").style.display = poEditable(h) ? "" : "none";
  $("poViewCompany").style.display = ROLE === "admin" ? "" : "none";
  $("poViewOverlay").classList.add("on");
}
function renderPoViewDoc() {
  if (!POVIEW.h) return;
  $("poViewBody").innerHTML = buildPoDocFromRecord(POVIEW.h, { showAmt: $("poViewShowAmt").checked });
}
$("poViewShowAmt").addEventListener("change", e => { poSetShowAmtPref(e.target.checked); renderPoViewDoc(); });
async function poRefreshView(id) {
  try { const h = await api("/api/po/" + id); openPoView(h); } catch (e) { }
  if (POSTAT.data) loadPoStat();
}
window.closePoView = () => $("poViewOverlay").classList.remove("on");
$("poViewPrint").onclick = () => { if (POVIEW.h) printPoRecord(POVIEW.h, $("poViewShowAmt").checked); };
$("poViewRecvBtn").onclick = () => { if (POVIEW.h) openPoRecv(POVIEW.h); };
$("poViewEdit").onclick = async () => {
  const h = POVIEW.h; if (!h) return;
  closePoView(); await openPo(false); applyPoRecord(h);
};
$("poViewClose").onclick = async () => {
  const h = POVIEW.h; if (!h) return;
  const left = h.items.filter(it => it.remain > 0).map(it => `· ${it.name} ${NF(it.remain)}${it.unit || ""}`).join("\n");
  if (!confirm(`발주서 ${poNo(h)}의 남은 수량을 더 받지 않고 '완료'로 마감할까요?\n\n미입고 잔량:\n${left}\n\n(나중에 [↺ 종결 해제]로 되돌릴 수 있습니다)`)) return;
  try { await api(`/api/po/${h.id}/close`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ close: true }) });
    toast("⛔ 잔량 종결 — 완료 처리됐습니다"); poRefreshView(h.id); } catch (e) { }
};
$("poViewReopen").onclick = async () => {
  const h = POVIEW.h; if (!h) return;
  try { await api(`/api/po/${h.id}/close`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ close: false }) });
    toast("↺ 종결 해제 — 다시 진행중입니다"); poRefreshView(h.id); } catch (e) { }
};
$("poViewRecv").addEventListener("click", async e => {
  const b = e.target.closest("[data-pvunrecv]"); if (!b || !POVIEW.h) return;
  const h = POVIEW.h, no = +b.dataset.pvunrecv;
  if (!confirm(`발주서 ${poNo(h)}의 ${no}차 입고를 취소할까요?\n\n· 이 차수에 기록된 원부자재 입고가 삭제되고 재고가 되돌아갑니다\n· 발주서는 '진행중'으로 돌아가 다시 입고할 수 있습니다`)) return;
  try {
    const r = await api(`/api/po/${h.id}/unreceive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ no }) });
    toast(`↩ ${r.no}차 입고 취소 — 입고 기록 ${r.removed}건 삭제, 재고 원복`);
    loadLowStock(); ENTRY_STALE = true;
    poRefreshView(h.id);
  } catch (err) { }
});

/* ══ 발주 현황 — 이카운트 발주서조회 방식 목록 (일자-No·거래처·담당·품목·납기·금액·진행상태) + 입고·정산 ═════ */
const POSTAT = { mode: "all", date: "", q: "", status: "", data: null, page: 1, per: 20,
  basis: (() => { try { return localStorage.getItem("po_basis") || "recv"; } catch (e) { return "recv"; } })() };
async function loadPoStat() {
  const d = await api(`/api/postatus?mode=${POSTAT.mode}&date=${POSTAT.date}&q=${encodeURIComponent(POSTAT.q)}&status=${encodeURIComponent(POSTAT.status)}&basis=${POSTAT.basis}&limit=100000`);
  POSTAT.data = d; POSTAT.date = d.date;
  POSTAT.page = 1;   // 기간·검색이 바뀌면 첫 페이지부터
  const [a, b] = d.range;
  $("postLbl").textContent = POSTAT.mode === "all" ? "전체 기간"
    : POSTAT.mode === "d" ? `${d.date} (${dowOf(d.date)})`
    : POSTAT.mode === "y" ? d.date.slice(0, 4) + "년"
    : POSTAT.mode === "m" ? d.date.slice(0, 7).replace("-", "년 ") + "월"
    : `${a} ~ ${b}`;
  renderPoStat();
}
function renderPoStat() {
  const d = POSTAT.data; if (!d) return;
  const money = canM("mat_amt");
  $("postKpis").innerHTML = [
    ["발주", NF(d.total) + "건"],
    ["진행중", NF(d.open_cnt) + "건"],
    ["완료", NF(d.done_cnt) + "건"],
    ...(money && d.order_total ? [["발주금액 합계(VAT포함)", NF(d.order_total) + "원"]] : []),
    ...(money && d.total_amount ? [[d.basis === "recv" && POSTAT.mode !== "all" ? "이 기간 입고 정산금액" : "입고 정산금액", NF(Math.round(d.total_amount)) + "원"]] : []),
    ...(d.unpriced ? [["단가 미입력", NF(d.unpriced) + "품목"]] : []),
  ].map(([t, v]) => `<span class="pchip num">${t} <b style="margin-left:4px">${v}</b></span>`).join("");
  // 1) 발주 목록 — 20건씩 페이지네이션 (집계·정산 표는 전체 기준 그대로)
  const pagePos = pageSlice(d.pos, POSTAT.page, POSTAT.per);
  const listRows = pagePos.map(h => {
    const f = h.items[0];
    const first = f ? esc(f.name) + (f.spec ? ` [${esc(f.spec)}]` : "") : "—";
    const extra = h.items.length > 1 ? ` 외 ${h.items.length - 1}건` : "";
    const canDel = (!h.sent_at && !(h.receipts || []).length) || ROLE === "admin";
    return `<tr>
      <td><button class="uselink" data-psopen="${h.id}" style="font-weight:700;" title="클릭하면 발주서를 엽니다">${poNo(h)}</button></td>
      <td><b>${esc(h.partner)}</b></td>
      <td class="auto">${esc(h.created_by || "—")}</td>
      <td class="po-items" title="${esc(h.items.map(x => x.name + " " + NF(x.qty) + (x.unit || "")).join(", "))}">${first}${extra}</td>
      <td>${esc(h.due || "—")}</td>
      <td title="${esc((h.recv_dates || []).join(", "))}">${(h.recv_dates || []).length
        ? esc(h.recv_dates[h.recv_dates.length - 1]) + (h.recv_dates.length > 1 ? ` <span class="auto">외 ${h.recv_dates.length - 1}회</span>` : "") : "—"}</td>
      ${money ? `<td class="r" style="font-weight:700;">${h.total ? NF(h.total) : "—"}</td>` : ""}
      <td title="입고 ${NF(h.recv_qty)} / 발주 ${NF(h.order_qty)}"><span class="po-prog"><i style="width:${Math.min(100, h.progress || 0)}%"></i></span><span class="auto" style="font-size:11px;">${h.progress || 0}%</span></td>
      <td>${poStChip(h)}${h.sent_at ? ` <span class="auto" title="📧 ${esc(h.sent_to || "")} · ${esc(h.sent_at.slice(0, 16))}">📧</span>` : ""}</td>
      <td style="white-space:nowrap;">
        ${h.status === "진행중" ? `<button class="btn ghost sm" data-psrecv="${h.id}" style="color:var(--ok); border-color:var(--ok)">📥 입고</button>` : ""}
        <button class="btn ghost sm" data-psprint="${h.id}" title="발주서 인쇄">🖨</button>
        ${canDel ? `<button class="btn ghost sm" data-psdel="${h.id}" style="color:var(--crit)">삭제</button>` : ""}</td></tr>`;
  }).join("");
  const listTbl = `<div class="tbl-wrap"><table id="postListTbl">
    <thead><tr><th>일자-No.</th><th>거래처명</th><th>담당자</th><th>품목명[규격]</th><th>납기일자</th><th>입고일자</th>${money ? '<th class="r">발주금액합계</th>' : ""}<th>입고</th><th>진행상태</th><th></th></tr></thead>
    <tbody class="num" style="font-size:12.5px;">${listRows
      || `<tr><td colspan="10" class="auto">발주서가 없습니다 — [+ 발주서 작성]으로 만드세요</td></tr>`}</tbody></table></div>`
    + pagerHtml(d.pos.length, POSTAT.page, POSTAT.per);
  // 2) 거래처별 정산 (월별로 보면 곧 월말 정산표)
  const partTbl = `<div class="tbl-wrap"><table id="postPartTbl">
    <thead><tr><th>거래처</th><th class="r">발주 건수</th><th class="r">완료</th><th class="r">품목 수</th>${money ? '<th class="r">발주금액(VAT포함)</th><th class="r">입고 정산금액</th>' : ""}<th>단가 미입력</th></tr></thead>
    <tbody class="num">${d.by_partner.map(p => `<tr>
      <td><b>${esc(p.partner)}</b></td>
      <td class="r">${NF(p.cnt)}</td><td class="r">${NF(p.recv)}</td><td class="r">${NF(p.items)}</td>
      ${money ? `<td class="r">${p.total ? NF(p.total) : "—"}</td><td class="r" style="font-weight:700">${p.amount ? NF(Math.round(p.amount)) : "—"}</td>` : ""}
      <td class="auto">${p.unpriced ? p.unpriced + "품목" : "—"}</td></tr>`).join("")
      || `<tr><td colspan="7" class="auto">이 기간 발주가 없습니다</td></tr>`}</tbody></table></div>`;
  $("postBody").innerHTML =
    `<div style="font-size:12.5px; font-weight:700; color:var(--muted); margin:2px 0 6px;">발주 목록 <span class="auto" style="font-weight:400">— ${d.basis === "recv" ? "입고일 기준: 이 기간에 입고된 발주서 (+ 아직 입고 전인 발주서는 발주일로)" : "발주일 기준"} · 일자-No.를 누르면 발주서·입고 이력을 봅니다 · 일부만 들어오면 잔량은 '진행중'으로 남습니다</span></div>` + listTbl +
    `<div style="font-size:12.5px; font-weight:700; color:var(--muted); margin:16px 0 6px;">거래처별 정산 <span class="auto" style="font-weight:400">— 입고 정산금액 = 입고 처리 때의 단가 × 입고 수량${d.basis === "recv" && POSTAT.mode !== "all" ? " (이 기간에 들어온 입고분만 — 월 마감용)" : ""}</span></div>` + partTbl;
}
$("postTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-pot]"); if (!b) return;
  document.querySelectorAll("#postTabs button").forEach(x => x.classList.toggle("on", x === b));
  POSTAT.mode = b.dataset.pot; loadPoStat();
});
document.querySelectorAll("#postBasis button").forEach(x => x.classList.toggle("on", x.dataset.pb === POSTAT.basis));
$("postBasis").addEventListener("click", e => {   // 기준일: 입고일(월 마감) / 발주일
  const b = e.target.closest("button[data-pb]"); if (!b) return;
  POSTAT.basis = b.dataset.pb;
  try { localStorage.setItem("po_basis", POSTAT.basis); } catch (err) { }
  document.querySelectorAll("#postBasis button").forEach(x => x.classList.toggle("on", x === b));
  loadPoStat();
});
$("postStTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-pst]"); if (!b) return;
  document.querySelectorAll("#postStTabs button").forEach(x => x.classList.toggle("on", x === b));
  POSTAT.status = b.dataset.pst; loadPoStat();
});
function postSetMode(mode, date) {
  POSTAT.mode = mode; POSTAT.date = date;
  document.querySelectorAll("#postTabs button").forEach(x => x.classList.toggle("on", x.dataset.pot === mode));
  loadPoStat();
}
// 이카운트처럼 [전주]·[전월] 한 번에 이동 (주별·월별로 전환)
$("postPrevWeek").onclick = () => { const t = new Date(); t.setDate(t.getDate() - 7); postSetMode("w", fmtISO(t)); };
$("postPrevMonth").onclick = () => { const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() - 1); postSetMode("m", fmtISO(t)); };
function postStep(dir) {
  if (POSTAT.mode === "all") return;
  const dd = new Date((POSTAT.date || todayISO()) + "T00:00:00");
  if (POSTAT.mode === "d") dd.setDate(dd.getDate() + dir);
  else if (POSTAT.mode === "w") dd.setDate(dd.getDate() + dir * 7);
  else if (POSTAT.mode === "m") { dd.setDate(1); dd.setMonth(dd.getMonth() + dir); }
  else dd.setFullYear(dd.getFullYear() + dir);
  POSTAT.date = fmtISO(dd); loadPoStat();
}
$("postPrev").onclick = () => postStep(-1);
$("postNext").onclick = () => postStep(1);
// 발주 현황 날짜 라벨 클릭 → 달력 팝업 (발주 있는 날 점 표시)
const poCal = Calendar("poCal", d => {
  POSTAT.date = d;
  if (POSTAT.mode === "all") {   // 전체 기간이면 그 날짜의 '월별'로 전환
    POSTAT.mode = "m";
    document.querySelectorAll("#postTabs button").forEach(x => x.classList.toggle("on", x.dataset.pot === "m"));
  }
  hidePoCal(); loadPoStat();
}, "po");
function hidePoCal() { $("postCalPop").style.display = "none"; }
$("postLbl").addEventListener("click", () => {
  const pop = $("postCalPop");
  if (pop.style.display === "none") {
    poCal.ym = (POSTAT.date || todayISO()).slice(0, 7);
    poCal.sel = POSTAT.date; poCal.render();
    pop.style.display = "";
  } else hidePoCal();
});
document.addEventListener("click", e => {
  if (!e.target.closest("#postCalPop") && !e.target.closest("#postLbl")) hidePoCal();
});
let _postT = null;
$("postFilter").addEventListener("input", e => {
  POSTAT.q = e.target.value.trim();
  clearTimeout(_postT); _postT = setTimeout(loadPoStat, 250);   // 타이핑 멈추면 검색
});
$("postNew").onclick = () => openPo(false);
$("postCompany").onclick = openInvCompany;
$("poViewCompany").onclick = openInvCompany;
/* ── 정산 CSV — 거래처 선택 후 품목별 상세로 저장 (기간·검색은 현재 화면 그대로, 건수 제한 없음) ── */
const POCSV = { data: null };
$("postCsv").onclick = async () => {
  try {
    POCSV.data = await api(`/api/postatus?mode=${POSTAT.mode}&date=${POSTAT.date}&q=${encodeURIComponent(POSTAT.q)}&status=${encodeURIComponent(POSTAT.status)}&basis=${POSTAT.basis}&limit=100000`);
  } catch (e) { return; }
  $("pcPartnerDl").innerHTML = POCSV.data.by_partner.map(p => `<option value="${esc(p.partner)}">`).join("");
  $("pcPartner").value = "";
  $("poCsvHint").innerHTML = `<b>${$("postLbl").textContent}</b> 기간의 발주 ${NF(POCSV.data.total)}건을 <b>품목별 상세</b>로 저장합니다. 거래처를 고르면 그 거래처만, 비워두면 전체가 저장됩니다.`;
  $("poCsvOverlay").classList.add("on");
};
window.closePoCsv = () => $("poCsvOverlay").classList.remove("on");
/* 거래처 선택 → 정산서 화면 표시 (A4 인쇄·PDF·CSV는 뷰어에서) */
const SETTLE = { pos: [], pname: "", label: "" };
$("poCsvGo").onclick = () => {
  const d = POCSV.data; if (!d) return;
  const pname = $("pcPartner").value.trim();
  const pos = pname ? d.pos.filter(p => p.partner === pname) : d.pos;
  if (!pos.length) return toast(pname ? `'${pname}' — 이 기간에 발주가 없습니다` : "이 기간에 발주가 없습니다");
  SETTLE.pos = pos; SETTLE.pname = pname; SETTLE.label = $("postLbl").textContent;
  closePoCsv();
  $("poSettleTitle").textContent = `📄 발주 정산서 — ${pname || "전체 거래처"}`;
  $("poSettleBody").innerHTML = buildSettleDoc();
  $("poSettleOverlay").classList.add("on");
};
window.closePoSettle = () => $("poSettleOverlay").classList.remove("on");
/* 정산서 문서 — 인라인 스타일 (화면·A4 인쇄 공용, 발주서 문서와 같은 방식) */
function buildSettleDoc() {
  const money = canM("mat_amt");
  const pos = SETTLE.pos;
  const showPartnerCol = !SETTLE.pname;   // 전체일 때만 거래처 열
  const TD = "border:1px solid #333; padding:4px 7px; font-size:11.5px;";
  const TH = TD + " background:#f0f0f0; font-weight:700;";
  let tot = 0, rowsHtml = "", no = 0;
  pos.forEach(h => (h.items || []).forEach(it => {
    no++;
    const ia = it.pamt !== undefined ? it.pamt : it.amount;   // 입고일 기준이면 이 기간 입고분만
    const amt = money && ia != null ? Math.round(ia) : null;
    if (money && ia) tot += ia;
    rowsHtml += `<tr>
      <td style="${TD} text-align:center;">${no}</td>
      <td style="${TD} text-align:center;">${esc(poNo(h).slice(5))}</td>
      <td style="${TD} text-align:center;">${h.date.slice(5)}</td>
      ${showPartnerCol ? `<td style="${TD}">${esc(h.partner)}</td>` : ""}
      <td style="${TD}">${esc(it.name)}</td>
      <td style="${TD}">${esc(it.spec || "")}</td>
      <td style="${TD} text-align:center;">${esc(it.unit || "")}</td>
      <td style="${TD} text-align:right;">${NF(it.qty)}</td>
      <td style="${TD} text-align:right;">${it.recv != null ? NF(it.recv) : ""}</td>
      ${money ? `<td style="${TD} text-align:right;">${it.price ? NF(it.price) : ""}</td>
      <td style="${TD} text-align:right;">${amt != null ? NF(amt) : '<span style="color:#999">미입고</span>'}</td>` : ""}
      <td style="${TD} text-align:center;">${esc(h.recv_state || "")}</td>
    </tr>`;
  }));
  const cols = 9 + (showPartnerCol ? 1 : 0) + (money ? 2 : 0);
  const meta = `<table style="border-collapse:collapse; width:100%; margin-bottom:12px;">
    <tr><th style="${TH} width:90px;">정산 기간</th><td style="${TD}">${esc(SETTLE.label)}</td>
        <th style="${TH} width:90px;">거래처</th><td style="${TD}">${esc(SETTLE.pname || "전체")}</td></tr>
    <tr><th style="${TH}">발주 건수</th><td style="${TD}">${NF(pos.length)}건 · 품목 ${NF(no)}행</td>
        <th style="${TH}">발행일</th><td style="${TD}">${todayISO()}</td></tr>
  </table>`;
  return `<div style="font-family:'Malgun Gothic',sans-serif; color:#111;">
    <h1 style="font-size:23px; text-align:center; letter-spacing:10px; margin:0 0 16px;">발 주 정 산 서</h1>
    ${meta}
    <table style="border-collapse:collapse; width:100%;">
      <thead><tr>
        <th style="${TH} width:32px;">No</th><th style="${TH} width:56px;">발주</th><th style="${TH} width:52px;">발주일</th>
        ${showPartnerCol ? `<th style="${TH}">거래처</th>` : ""}
        <th style="${TH}">품목명</th><th style="${TH} width:80px;">규격</th><th style="${TH} width:36px;">단위</th>
        <th style="${TH} width:60px;">발주수량</th><th style="${TH} width:60px;">입고수량</th>
        ${money ? `<th style="${TH} width:64px;">단가(원)</th><th style="${TH} width:80px;">금액(원)</th>` : ""}
        <th style="${TH} width:58px;">상태</th></tr></thead>
      <tbody>${rowsHtml}
        ${money ? `<tr><td colspan="${cols - 3}" style="${TH} text-align:right;">합계</td>
          <td style="${TH} text-align:right;">${NF(Math.round(tot))}</td><td style="${TH}"></td></tr>` : ""}</tbody>
    </table>
    <p style="margin-top:16px; font-size:12px; color:#555;">· 금액 = 입고 처리 때의 단가 × 입고수량 (분할 입고는 차수 합계) · '미입고'는 아직 입고되지 않은 품목입니다.</p>
    <p style="margin-top:14px; font-size:13px; text-align:right;">리바이프로덕트 (REBYPRODUCT) &nbsp; ${todayISO()}</p></div>`;
}
function settlePrint() {
  $("poPrintArea").innerHTML = buildSettleDoc();
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}
$("poSettlePrint").onclick = settlePrint;
$("poSettlePdf").onclick = () => {
  toast("인쇄 창에서 대상(프린터)을 'PDF로 저장'으로 선택하세요");
  setTimeout(settlePrint, 400);
};
$("poSettleCsv").onclick = () => {
  const money = canM("mat_amt");
  const head = ["일자-No", "발주일", "거래처", "품목명", "규격", "단위", "발주수량", "입고수량",
    ...(money ? ["단가(원)", "금액(원)"] : []), "진행상태", "메일발송", "작성자"];
  const cell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [head.map(cell).join(",")];
  let tot = 0;
  SETTLE.pos.forEach(h => (h.items || []).forEach(it => {
    const ia = it.pamt !== undefined ? it.pamt : it.amount;
    const amt = money && ia != null ? Math.round(ia) : "";
    if (money && ia) tot += ia;
    lines.push([
      poNo(h), h.date, h.partner, it.name, it.spec || "", it.unit || "",
      it.qty, it.recv != null ? it.recv : "",
      ...(money ? [it.price || "", amt] : []),
      h.recv_state || "", h.sent_at ? "발송" : "", h.created_by || "",
    ].map(cell).join(","));
  }));
  if (money)
    lines.push(["", "", "", "", "", "", "", "", "합계", Math.round(tot), "", "", ""].map(cell).join(","));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvName("발주정산", (SETTLE.pname || "전체") + "_" + SETTLE.label);
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`📄 ${SETTLE.pname || "전체"} 정산 CSV 저장됨`);
};
$("postBody").addEventListener("click", async e => {
  const pg = e.target.closest("[data-pg]");
  if (pg && !pg.disabled) { POSTAT.page = +pg.dataset.pg; renderPoStat(); return; }
  const findPo = id => (POSTAT.data.pos || []).find(x => x.id === +id);
  const op = e.target.closest("[data-psopen]");
  if (op) { const h = findPo(op.dataset.psopen); if (h) openPoView(h); return; }
  const pr = e.target.closest("[data-psprint]");
  if (pr) { const h = findPo(pr.dataset.psprint); if (h) printPoRecord(h, poShowAmtPref()); return; }
  const rc = e.target.closest("[data-psrecv]");
  if (rc) { const h = findPo(rc.dataset.psrecv); if (h) openPoRecv(h); return; }
  const del = e.target.closest("[data-psdel]");
  if (del) {
    const h = findPo(del.dataset.psdel);
    const hasRecv = h && (h.receipts || []).length;
    const locked = h && (h.sent_at || hasRecv);
    const msg = locked
      ? `발주서 ${poNo(h)}는 ${hasRecv ? "입고 처리" : "메일 발송"}된 기록입니다.\n관리자 권한으로 삭제합니다 (감사 이력에 남음).${hasRecv ? "\n※ 입고된 원부자재 입고 기록은 그대로 남습니다." : ""}\n\n정말 삭제할까요?`
      : `발주서 ${h ? poNo(h) : "#" + del.dataset.psdel}를 삭제할까요?`;
    if (confirm(msg)) {
      try { await api("/api/po/" + del.dataset.psdel, { method: "DELETE" }); loadPoStat(); } catch (err) { }
    }
  }
});

/* ── 입고 처리(분할 입고) — 이번에 들어온 수량만 원부자재 입고로 기록, 잔량은 진행중으로 남음 ── */
const PORECV = { h: null };
function openPoRecv(h) {
  PORECV.h = h;
  const money = poMoney();
  $("poRecvTitle").textContent = `📥 입고 처리 — 발주서 ${poNo(h)} (${h.partner})`
    + ((h.receipts || []).length ? ` · ${(h.receipts || []).length + 1}차 입고` : "");
  $("poRecvDate").value = todayISO();
  $("poRecvMade").value = ""; $("poRecvExpiry").value = "";
  $("poRecvPriceTh").style.display = money ? "" : "none";
  $("poRecvItems").innerHTML = h.items.map((it, i) => {
    const rem = it.remain != null ? it.remain : it.qty;
    return `<tr data-pri="${i}" style="${rem > 0 ? "" : "opacity:.5;"}">
    <td><b>${esc(it.name)}</b> <span class="auto" style="font-size:11px">${esc(it.spec || "")}</span></td>
    <td class="r auto">${NF(it.qty)} ${esc(it.unit || "")}</td>
    <td class="r auto">${NF(it.recv || 0)}</td>
    <td class="r" style="font-weight:700; color:${rem > 0 ? "#B45309" : "var(--ok)"};">${rem > 0 ? NF(rem) : "✔"}</td>
    <td class="r"><input class="mini-input num" data-prf="qty" value="${rem > 0 ? rem : ""}" placeholder="0" style="width:80px" inputmode="decimal"></td>
    <td><input class="mini-input datepick" type="text" readonly data-prf="expiry" placeholder="📅 공통값" style="width:118px; text-align:left;"></td>
    ${money ? `<td class="r"><input class="mini-input num" data-prf="price" value="${it.free ? 0 : (it.price || "")}" placeholder="단가" title="0 = 무상(샘플)" style="width:90px" inputmode="decimal"></td>` : ""}
    <td><button type="button" class="btn ghost sm" data-prsplit="${i}" title="같은 품목을 유통기한별로 나눠 입고 — 줄 추가">＋ 나누기</button></td>
  </tr>`; }).join("");
  $("poRecvOverlay").classList.add("on");
}
window.closePoRecv = () => $("poRecvOverlay").classList.remove("on");
// [＋ 나누기] — 같은 품목, 다른 유통기한 줄 추가 (입고 기록이 유통기한별로 따로 남아 선입선출·소비기한 관리에 반영)
$("poRecvItems").addEventListener("click", e => {
  const del = e.target.closest("[data-prunsplit]");
  if (del) { del.closest("tr").remove(); return; }
  const sp = e.target.closest("[data-prsplit]"); if (!sp) return;
  const i = sp.dataset.prsplit, money = poMoney();
  const rows = [...document.querySelectorAll(`#poRecvItems tr[data-pri="${i}"]`)];
  const last = rows[rows.length - 1];
  const tr = document.createElement("tr");
  tr.dataset.pri = i; tr.dataset.split = "1";
  tr.innerHTML = `<td colspan="4" class="auto" style="text-align:right; font-size:11.5px;">↳ 같은 품목 · 다른 유통기한</td>
    <td class="r"><input class="mini-input num" data-prf="qty" placeholder="0" style="width:80px" inputmode="decimal"></td>
    <td><input class="mini-input datepick" type="text" readonly data-prf="expiry" placeholder="📅 유통기한" style="width:118px; text-align:left;"></td>
    ${money ? `<td class="r auto" style="font-size:11px;">같은 단가</td>` : ""}
    <td><button type="button" class="btn ghost sm" data-prunsplit title="이 줄 빼기" style="color:var(--crit);">✕</button></td>`;
  last.after(tr);
  tr.querySelector('[data-prf="qty"]').focus();
  toast("위 줄 수량을 줄이고, 이 줄에 나머지 수량·유통기한을 넣으세요");
});
$("poRecvSave").onclick = async () => {
  const h = PORECV.h; if (!h) return;
  const priceOf = {};   // 나눈 줄은 첫 줄 단가를 그대로 씀
  const rowsIn = [...document.querySelectorAll("#poRecvItems tr[data-pri]")].map(tr => {
    const i = +tr.dataset.pri, it = h.items[i];
    const qEl = tr.querySelector('[data-prf="qty"]'), pEl = tr.querySelector('[data-prf="price"]');
    const eEl = tr.querySelector('[data-prf="expiry"]');
    if (pEl) priceOf[i] = pEl.value.trim() === "" ? null : _num(pEl.value);   // 비움 = 발주 단가, 0 = 무상
    return { i, name: it.name, unit: it.unit || "", remain: it.remain != null ? it.remain : it.qty,
      qty: _num(qEl.value), expiry: eEl ? eEl.value.trim() : "", split: !!tr.dataset.split };
  });
  rowsIn.forEach(x => { x.price = priceOf[x.i] ?? null; });
  const items = rowsIn.filter(x => x.qty > 0);
  if (!items.length) return toast("이번에 들어온 수량을 1개 이상 입력해주세요");
  if (rowsIn.some(x => x.split && x.qty > 0 && !x.expiry))
    return toast("나눈 줄에는 유통기한을 넣어주세요 — 같은 유통기한이면 나눌 필요가 없습니다");
  const sumBy = {};
  items.forEach(x => { sumBy[x.i] = (sumBy[x.i] || 0) + x.qty; });
  const over = Object.keys(sumBy).map(k => items.find(x => x.i === +k)).filter(x => sumBy[x.i] > x.remain + 1e-9);
  if (over.length && !confirm("남은 수량보다 많이 입력한 품목이 있습니다:\n"
      + over.map(x => `· ${x.name}: 잔량 ${NF(x.remain)} → 입고 합계 ${NF(sumBy[x.i])}${x.unit}`).join("\n")
      + "\n\n그대로 입고할까요? (초과분도 재고에 반영됩니다)")) return;
  $("poRecvSave").disabled = true;
  try {
    const r = await api(`/api/po/${h.id}/receive`, { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: $("poRecvDate").value, made: $("poRecvMade").value,
        expiry: $("poRecvExpiry").value, items: items.map(x => ({ i: x.i, qty: x.qty, price: x.price, expiry: x.expiry })) }) });
    toast(r.status === "완료" ? `📥 발주서 ${poNo(h)} 입고완료 — ${r.date} 재고에 반영됐습니다`
      : `📥 ${r.no}차 입고 — ${r.date} 재고 반영 · 잔량 ${r.remain_items}품목은 '진행중'으로 남습니다`);
    closePoRecv();
    if ($("poViewOverlay").classList.contains("on") && POVIEW.h && POVIEW.h.id === h.id) poRefreshView(h.id);
    else loadPoStat();
    loadLowStock();   // 부족 알림 갱신 (입고로 해소됐을 수 있음)
    ENTRY_STALE = true;   // 일일 입력에 자동 반영되도록 — 다음 진입 시 재로드
  } catch (e) { /* api가 토스트 */ }
  finally { $("poRecvSave").disabled = false; }
};
/* 금액 한글 표기 — 3,569,280 → 삼백오십육만구천이백팔십원 */
function korAmount(n) {
  n = Math.round(Math.abs(Number(n) || 0));
  if (!n) return "영원";
  const dig = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
  const small = ["", "십", "백", "천"], big = ["", "만", "억", "조", "경"];
  let out = "", g = 0;
  while (n > 0) {
    let c = n % 10000, s = "";
    n = Math.floor(n / 10000);
    for (let i = 0; c > 0; i++, c = Math.floor(c / 10)) {
      const dd = c % 10;
      if (dd) s = dig[dd] + small[i] + s;
    }
    if (s) out = s + big[g] + out;
    g++;
  }
  return out + "원";
}
const PO_LOGO_SVG = `<svg width="20" height="26" viewBox="0 0 40 52" fill="none" aria-hidden="true"><g stroke="#fff" stroke-width="4" stroke-linecap="square"><path d="M11 3 29 15M29 3 11 15"/><path d="M20 1v6"/><path d="M6 28 20 17l14 11"/><path d="M6 38 20 27l14 11"/><path d="M9 48 20 39l11 9"/></g></svg>`;
/* 발주서 문서 HTML (이카운트 발주서 양식) — 인쇄·메일 본문·보기 공용. 메일은 CSS 클래스가 안 먹어서 전부 인라인 스타일.
   opt.showAmt=false면 단가·공급가액·부가세·금액 생략(수량만), opt.fill=행 수(빈 줄로 채워 양식처럼), opt.forMail=도장·로고 그림 생략 */
function buildPoDocData(d, opt = {}) {   // d = {id, seq, date, due, note, created_by, partner:{name,phone,mobile}, items:[{code,name,spec,unit,qty,price}]}
  const showAmt = opt.showAmt !== false && poMoney() && (d.items || []).some(it => it.price != null);
  const co = COINFO || {};
  const B = "border:1px solid #444;";
  const LB = `${B} background:#f3f3f3; font-weight:700; text-align:center; padding:5px 4px; font-size:12px; white-space:nowrap;`;
  const VB = `${B} padding:5px 8px; font-size:12.5px;`;
  const pa = d.partner || {};
  const no = d.date ? `${d.date.replace(/-/g, "/")}${d.seq ? " -" + d.seq : ""}` : "";
  const left = `<table style="border-collapse:collapse; width:100%; table-layout:fixed;"><colgroup><col style="width:78px"><col></colgroup>
    <tr><td style="${LB}">일련번호</td><td style="${VB}">${esc(no)}</td></tr>
    <tr><td style="${LB}">수 신</td><td style="${VB} font-weight:700;">${esc(pa.name || "")}</td></tr>
    <tr><td style="${LB}">참 조</td><td style="${VB}">${esc(pa.contact || "")}</td></tr>
    <tr><td style="${LB}">TEL</td><td style="${VB}">${esc(pa.phone || pa.mobile || "")}</td></tr>
    <tr><td style="${LB}">FAX</td><td style="${VB}">${esc(pa.fax || "")}</td></tr>
    <tr><td colspan="2" style="${VB} text-align:center;">납기일자 : ${esc(d.due || "협의")}</td></tr></table>`;
  const stamp = co.co_stamp && !opt.forMail
    ? `<img src="/image/${encodeURIComponent(co.co_stamp)}?v=${encodeURIComponent(co.co_stamp_ver || "")}" alt="(인)" style="position:absolute; right:4px; top:50%; transform:translateY(-50%); height:46px; width:46px; object-fit:contain; opacity:.9; mix-blend-mode:multiply; pointer-events:none;">`
    : `<span style="position:absolute; right:8px; top:50%; transform:translateY(-50%); width:30px; height:30px; border:1px dashed #bbb; border-radius:50%; color:#bbb; font-size:8.5px; text-align:center; line-height:30px;">(인)</span>`;
  const logo = `<div style="display:inline-flex; flex-direction:column; align-items:center; gap:2px; background:#111; color:#fff; padding:5px 18px 4px;">${opt.forMail ? "" : PO_LOGO_SVG}<b style="font-size:11px; letter-spacing:.08em;">REBYPRODUCT</b></div>`;
  const right = `<table style="border-collapse:collapse; width:100%; table-layout:fixed;"><colgroup><col style="width:96px"><col></colgroup>
    <tr><td colspan="2" style="${B} text-align:center; padding:6px;">${logo}</td></tr>
    <tr><td style="${LB}">사업자등록번호</td><td style="${VB}">${esc(co.co_bizno || "")}</td></tr>
    <tr><td style="${LB}">회사명/대표</td><td style="${VB} position:relative; padding-right:44px;">${esc((co.co_name || "리바이프로덕트").replace(/\s*\(REBYPRODUCT\)\s*$/i, ""))}${co.co_ceo ? " / " + esc(co.co_ceo) : ""}${stamp}</td></tr>
    <tr><td style="${LB}">주 소</td><td style="${VB}">${esc(co.co_addr || "")}</td></tr>
    <tr><td style="${LB}">담당/연락처</td><td style="${VB}">${esc([d.created_by, co.co_tel].filter(Boolean).join(" / "))}</td></tr></table>`;
  const TD = `${B} padding:4px 6px; font-size:12px; height:20px;`;
  const TH = `${B} background:#f3f3f3; font-weight:700; text-align:center; padding:5px 4px; font-size:12px;`;
  let sq = 0, ss = 0, sv = 0;
  const rowsHtml = (d.items || []).map(it => {
    const q = +it.qty || 0, p = +it.price || 0, sup = Math.round(q * p), vat = it.taxfree ? 0 : Math.round(sup * 0.1);
    sq += q; ss += sup; sv += vat;
    const nm = esc(it.name || "") + (it.spec ? ` [${esc(it.spec)}]` : "");
    return `<tr><td style="${TD}">${esc(it.code || "")}</td><td style="${TD}">${nm}</td>
      <td style="${TD} text-align:right;">${NF(q)}${it.unit ? `<span style="color:#666; font-size:10.5px;"> ${esc(it.unit)}</span>` : ""}</td>
      ${showAmt ? `<td style="${TD} text-align:right;">${NF(p)}</td><td style="${TD} text-align:right;">${NF(sup)}</td><td style="${TD} text-align:right;">${NF(vat)}</td>` : ""}</tr>`;
  }).join("");
  const ncol = showAmt ? 6 : 3;
  const fill = Math.max(0, (opt.fill || 0) - (d.items || []).length);
  const blank = `<tr>${`<td style="${TD}"></td>`.repeat(ncol)}</tr>`.repeat(fill);
  const total = ss + sv;
  const amtBox = showAmt ? `<div style="border:2px solid #111; display:flex; justify-content:space-between; align-items:center; gap:12px; padding:7px 14px; margin:10px 0 8px; font-size:14px; font-weight:700;">
      <span>금 액 : ${korAmount(total)} 정</span><span>(₩ ${NF(total)}원) / ${sv ? "VAT포함" : "면세"}</span></div>` : `<div style="height:10px;"></div>`;
  const FT = `${B} padding:6px 8px; font-size:12.5px;`;
  const foot = `<table style="border-collapse:collapse; width:100%; margin-top:-1px;"><tr>
      <td style="${LB} width:70px;">수량</td><td style="${FT} text-align:right;">${NF(sq)}</td>
      ${showAmt ? `<td style="${LB} width:70px;">공급가액</td><td style="${FT} text-align:right;">${NF(ss)}</td>
      <td style="${LB} width:50px;">VAT</td><td style="${FT} text-align:right;">${NF(sv)}</td>
      <td style="${LB} width:60px;">합계</td><td style="${FT} text-align:right; font-weight:800;">${NF(total)}</td>` : ""}</tr></table>`;
  return `<div style="font-family:'Malgun Gothic','맑은 고딕',sans-serif; color:#111; max-width:760px; margin:0 auto;">
    <div style="text-align:center; font-size:25px; font-weight:800; letter-spacing:12px; text-decoration:underline; text-underline-offset:6px; margin:0 0 14px;">발 주 서</div>
    <table style="border-collapse:collapse; width:100%;"><tr>
      <td style="width:49%; vertical-align:top; padding:0;">${left}</td><td style="width:2%;"></td>
      <td style="width:49%; vertical-align:top; padding:0;">${right}</td></tr></table>
    ${amtBox}
    <table style="border-collapse:collapse; width:100%; table-layout:fixed;">
      <thead><tr><th style="${TH} width:70px;">품목코드</th><th style="${TH}">품목명[규격]</th><th style="${TH} width:92px;">수량</th>
        ${showAmt ? `<th style="${TH} width:72px;">단가</th><th style="${TH} width:92px;">공급가액</th><th style="${TH} width:76px;">부가세</th>` : ""}</tr></thead>
      <tbody>${rowsHtml}${blank}</tbody></table>
    ${foot}
    ${d.note ? `<div style="margin-top:8px; font-size:12.5px;"><b>비고</b> &nbsp;${esc(d.note)}</div>` : ""}
  </div>`;
}
/* (구) 발주서 서명란 — 내 사인 이미지(투명 배경), 없으면 이름 도장 */
function poSignHtml() {
  if (MYSIGN.img)
    return `<img src="${MYSIGN.img}" alt="사인" style="height:42px; vertical-align:middle; margin-left:6px;">`;
  return `<span style="display:inline-block; margin-left:6px; padding:1px 10px; border:2px solid #C2372C;
    border-radius:6px; color:#C2372C; font-weight:800; font-size:15px; vertical-align:middle;">${esc(USERNAME || "")} 인</span>`;
}
function buildPoDoc(opt = {}) {   // 작성 중인 폼 기준
  const b = poBody();
  const pa = M.partner.find(p => p.id === b.partner_id) || { name: b.partner_name };   // 미등록 = 이름만
  return buildPoDocData({ id: PO.id, seq: PO.seq, date: b.date, due: b.due, note: b.note, partner: pa,
    created_by: PO.created_by || USERNAME,
    items: b.items.map(it => { const m = materialById(it.material_id) || {};
      return { code: m.code, name: m.name, spec: m.spec, unit: m.unit, qty: it.qty, taxfree: it.taxfree,
        price: poMoney() ? (it.price != null ? it.price : (PO_LASTP[it.material_id] || 0)) : null }; }) },
    Object.assign({ showAmt: $("poShowAmt").checked }, opt));
}
function buildPoDocFromRecord(h, opt = {}) {   // 저장·발송된 발주서 스냅샷 기준 (자재 정보가 바뀌어도 당시 그대로)
  const pa = M.partner.find(p => p.id === h.partner_id) || { name: h.partner === "거래처 미지정" ? "" : h.partner };
  return buildPoDocData({ id: h.id, seq: h.seq, date: h.date, due: h.due, note: h.note, created_by: h.created_by,
    partner: pa, items: h.items }, opt);
}
async function printPoRecord(h, showAmt) {
  await loadCo();
  $("poPrintArea").innerHTML = buildPoDocFromRecord(h, { showAmt, fill: 22 });
  const imgs = [...$("poPrintArea").querySelectorAll("img")];   // 도장 이미지 로드 후 인쇄
  await Promise.all(imgs.map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; })));
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);   // afterprint 미발생 브라우저 대비
}
// [🖨 인쇄] — 먼저 저장(목록에 남김)한 뒤 저장된 발주서로 인쇄
$("poPrintBtn").onclick = async () => {
  const id = await poSave(true); if (!id) return;
  try { const h = await api("/api/po/" + id); PO.seq = h.seq; printPoRecord(h, $("poShowAmt").checked); } catch (e) { }
};
$("lowpPo").addEventListener("click", e => { e.stopPropagation(); openPo(true); });

/* ── 부족 자재 일괄 발주 — 공급 거래처(material.partner_id)별로 묶어 발주서 초안을 한번에 생성 ── */
const POBULK = { items: [] };
$("lowpBulk").addEventListener("click", e => { e.stopPropagation(); openPoBulk(); });
async function openPoBulk() {
  let d;
  try { d = await api("/api/lowstock"); } catch (e) { return; }
  const todo = (d.items || []).filter(x => !x.ordered);
  if (!todo.length) return toast("안전재고 미달(미발주) 자재가 없습니다");
  poBulkFromItems(todo.map(x => ({ material_id: x.id, name: x.name, unit: x.unit,
    qty: Math.ceil((x.shortfall || 0) * 100) / 100 })));
}
// 자재 목록(부족 자재·생산계획 소요량 등)을 평평한 표로 펼쳐, 자재마다 거래처를 개별 지정하게 한다.
// 저장 시 거래처별로 묶어 발주서를 나눠 생성한다.
async function poBulkFromItems(items) {
  if (!items || !items.length) return toast("발주할 자재가 없습니다");
  // 공급처 초기값: 기준정보의 공급처 → 없으면 최근 발주 이력에서 그 자재를 마지막으로 주문한 거래처
  const lastPa = {};   // material_id → 거래처 이름
  try {
    const hist = await api("/api/po?limit=200");   // 최신순 — 먼저 만난 것이 최근
    hist.forEach(h => (h.items || []).forEach(it => {
      if (it.material_id && lastPa[it.material_id] == null)
        lastPa[it.material_id] = (h.partner === "거래처 미지정") ? "" : h.partner;
    }));
  } catch (e) { }
  POBULK.items = items.map(x => {
    const m = materialById(x.material_id) || {};
    const pa = M.partner.find(p => p.id === m.partner_id);
    const partner = (pa ? pa.name : "") || lastPa[x.material_id] || "";
    return { material_id: x.material_id, name: x.name, unit: x.unit, qty: x.qty, partner };
  });
  renderPoBulk();
  $("poBulkOverlay").classList.add("on");
}
window.closePoBulk = () => $("poBulkOverlay").classList.remove("on");
function renderPoBulk() {
  const paDl = `<datalist id="pbPaDl">${M.partner.filter(p => p.status !== "중지")
    .sort((a, b) => (pHasType(b,"자재 공급처") - pHasType(a,"자재 공급처")) || a.name.localeCompare(b.name, "ko"))
    .map(p => `<option value="${esc(p.name)}">${esc(p.type || "")}</option>`).join("")}</datalist>`;
  const rows = (POBULK.items || []).map((it, i) => `
    <tr>
      <td style="text-align:left; padding:4px 6px;">${esc(it.name)}</td>
      <td style="padding:4px 6px;"><input class="mini-input" data-pbpa="${i}" list="pbPaDl" value="${esc(it.partner || "")}"
        placeholder="🔍 거래처 (비우면 미지정)" autocomplete="off" style="width:200px; text-align:left;"></td>
      <td class="r" style="width:110px; padding:4px 6px;"><input class="mini-input num" data-pbq="${i}"
        value="${it.qty}" inputmode="decimal" style="width:90px;"></td>
      <td class="auto" style="width:44px; padding:4px 6px;">${esc(it.unit || "")}</td>
    </tr>`).join("");
  $("poBulkBody").innerHTML = paDl + `
    <table style="width:100%; border-collapse:collapse;">
      <thead><tr style="color:var(--muted); font-size:11.5px; border-bottom:1px solid var(--line-soft);">
        <th style="text-align:left; padding:4px 6px;">자재</th>
        <th style="text-align:left; padding:4px 6px;">거래처 (자재별 지정)</th>
        <th class="r" style="padding:4px 6px;">수량</th><th></th></tr></thead>
      <tbody class="num">${rows}</tbody></table>
    <div class="mh-wrap" style="font-size:12px; margin-top:10px;" id="pbSummary"></div>`;
  updatePoBulkSummary();
}
// 거래처별로 몇 개 발주서가 만들어지는지 실시간 요약
function updatePoBulkSummary() {
  const el = $("pbSummary"); if (!el) return;
  const valid = (POBULK.items || []).filter(it => parseFloat(it.qty) > 0);
  if (!valid.length) { el.textContent = "수량이 0보다 큰 품목이 없습니다."; return; }
  const byPa = {};
  valid.forEach(it => { const k = (it.partner || "").trim() || "미지정"; byPa[k] = (byPa[k] || 0) + 1; });
  const entries = Object.entries(byPa);
  el.innerHTML = `→ 거래처별로 <b>${entries.length}개 발주서</b> 생성: `
    + entries.map(([k, c]) => `${esc(k)} <b>${c}품목</b>`).join(" · ");
}
$("poBulkBody").addEventListener("input", e => {
  const pa = e.target.dataset.pbpa;
  if (pa != null) { POBULK.items[+pa].partner = e.target.value; updatePoBulkSummary(); return; }
  const q = e.target.dataset.pbq;
  if (q != null) { POBULK.items[+q].qty = e.target.value; updatePoBulkSummary(); }
});
$("poBulkSave").onclick = async () => {
  const valid = (POBULK.items || []).filter(it => parseFloat(it.qty) > 0);
  if (!valid.length) return toast("발주할 품목이 없습니다 — 수량을 확인해주세요");
  // 자재별 거래처를 그룹핑 → 거래처별 발주서 1건씩
  const groups = new Map();
  valid.forEach(it => {
    const key = (it.partner || "").trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });
  const jobs = [...groups.entries()].map(([partner, items]) => ({ partner, items }))
    .sort((a, b) => (b.partner ? 1 : 0) - (a.partner ? 1 : 0) || a.partner.localeCompare(b.partner, "ko"));
  if (!confirm(`발주서 ${jobs.length}건을 생성합니다:\n${jobs.map(g =>
    `· ${g.partner || "미지정"} — ${g.items.length}품목`).join("\n")}\n\n생성 후 [📑 이력]에서 확인·메일 발송할 수 있습니다. 진행할까요?`)) return;
  $("poBulkSave").disabled = true;
  let ok = 0;
  try {
    for (const g of jobs) {
      const name = g.partner;
      const pa = M.partner.find(p => p.name === name);
      await api("/api/po", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: todayISO(), partner_id: pa ? pa.id : null,
          partner_name: pa ? "" : name,
          items: g.items.map(it => ({ material_id: it.material_id, qty: parseFloat(it.qty) })) }) });
      ok++;
    }
    toast(`🧾 발주서 ${ok}건 생성 완료 — [📑 이력]에서 확인·메일 발송하세요`);
    closePoBulk();
    openPoList();
  } catch (e) {
    if (ok) toast(`일부만 생성됐습니다 (${ok}/${jobs.length}건) — [📑 이력]에서 확인해주세요`);
  } finally {
    $("poBulkSave").disabled = false;
  }
};

/* ── 생산계획 → 자재 소요량 → 부족분 발주 ── */
const PLAN = { rows: [{ product_id: null, qty: "" }], needs: null };
$("lowpPlan").addEventListener("click", e => { e.stopPropagation(); openPlan(); });
function openPlan() {
  if (!PLAN.rows.length) PLAN.rows = [{ product_id: null, qty: "" }];
  $("planProdDl").innerHTML = M.product.filter(p => p.status !== "단종")
    .map(p => `<option value="${esc(p.name)}">`).join("");
  renderPlanRows();
  $("planOverlay").classList.add("on");
}
window.closePlan = () => $("planOverlay").classList.remove("on");
function renderPlanRows() {
  $("planRows").innerHTML = PLAN.rows.map((r, i) => `
    <div style="display:flex; align-items:center; gap:6px; margin-bottom:5px;">
      ${matSelProd(r.product_id, `data-plp="${i}"`)}
      <input class="mini-input num" data-plq="${i}" value="${r.qty ?? ""}" placeholder="수량" style="width:80px;" inputmode="decimal">
      <button class="btn ghost sm" data-pldel="${i}">✕</button>
    </div>`).join("") +
    '<div class="auto" style="font-size:11px; margin-top:4px;">＋ 아래 검색으로 제품을 더 추가할 수 있습니다</div>';
}
// 제품 선택 셀 (일반 select — 계획 입력은 목록이 짧아 select가 빠름)
function matSelProd(pid, attr) {
  return `<select class="mini-input" ${attr} style="flex:1; min-width:140px;">
    <option value="">— 제품 —</option>
    ${M.product.filter(p => p.status !== "단종").map(p =>
      `<option value="${p.id}" ${p.id === pid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
  </select>`;
}
$("planRows").addEventListener("input", e => {
  const p = e.target.dataset.plp, q = e.target.dataset.plq;
  if (p != null) PLAN.rows[+p].product_id = e.target.value ? +e.target.value : null;
  if (q != null) PLAN.rows[+q].qty = e.target.value;
});
$("planRows").addEventListener("click", e => {
  const d = e.target.closest("[data-pldel]"); if (!d) return;
  PLAN.rows.splice(+d.dataset.pldel, 1);
  if (!PLAN.rows.length) PLAN.rows = [{ product_id: null, qty: "" }];
  renderPlanRows();
});
$("planAdd").addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const name = e.target.value.trim();
  const p = M.product.find(x => x.name === name);
  if (!p) return toast(`'${name}' — 등록된 제품이 아닙니다`);
  if (PLAN.rows.length === 1 && !PLAN.rows[0].product_id) PLAN.rows = [];
  PLAN.rows.push({ product_id: p.id, qty: "" });
  e.target.value = "";
  renderPlanRows();
});
$("planCalc").onclick = async () => {
  const plans = PLAN.rows.filter(r => r.product_id && parseFloat(r.qty) > 0)
    .map(r => ({ product_id: r.product_id, qty: parseFloat(r.qty) }));
  if (!plans.length) return toast("제품과 계획 수량을 입력해주세요");
  try {
    PLAN.needs = await api("/api/planneeds", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plans }) });
    renderPlanNeeds();
  } catch (e) { /* api가 토스트 */ }
};
function renderPlanNeeds() {
  const d = PLAN.needs;
  const money = canM("mat_amt");
  const noBom = (d.no_bom || []).length
    ? `<div class="mh-wrap" style="margin-bottom:8px;">📋 배합비 없는 제품 ${d.no_bom.length}종은 소요량 계산에서 제외: ${d.no_bom.slice(0, 5).map(esc).join(", ")}${d.no_bom.length > 5 ? " 외" : ""}</div>` : "";
  const rows = (d.needs || []).map(n => `
    <tr ${n.short ? 'style="background:var(--warn-soft, #FEF3E2)"' : ""}>
      <td style="text-align:left;">${esc(n.name)}${n.short && n.partner ? ` <span class="auto" style="font-size:10.5px;">→ ${esc(n.partner)}</span>` : ""}</td>
      <td class="r">${NF(n.need)} ${esc(n.unit)}</td>
      <td class="r auto">${NF(n.stock)}</td>
      <td class="r" style="font-weight:700; color:${n.short ? "var(--warn)" : "var(--ok)"}">${n.short ? "-" + NF(n.shortfall) : "충분"}</td>
      ${money ? `<td class="r auto">${n.short && n.amount ? NF(n.amount) : ""}</td>` : ""}</tr>`).join("")
    || `<tr><td colspan="${money ? 5 : 4}" class="auto">소요 자재가 없습니다</td></tr>`;
  // 반제품 소요 — 부족한 반제품은 생산해야 하며, 그만큼의 원재료는 아래 자재 표에 이미 전개되어 있다
  const semiRows = (d.semi_needs || []).map(n => `
    <tr ${n.short ? 'style="background:var(--warn-soft, #FEF3E2)"' : ""}>
      <td style="text-align:left;">🧫 ${esc(n.name)}</td>
      <td class="r">${NF(n.need)} ${esc(n.unit)}</td>
      <td class="r auto">${NF(n.stock)}</td>
      <td class="r" style="font-weight:700; color:${n.short ? "var(--warn)" : "var(--ok)"}">${n.short ? "생산필요 " + NF(n.shortfall) : "충분"}</td></tr>`).join("");
  const semiBlock = (d.semi_needs || []).length ? `
    <div style="font-size:12px; margin:10px 0 6px;">반제품 소요 <b style="color:var(--warn)">${d.semi_short_cnt || 0}종 생산필요</b>
      <span class="auto" style="font-size:10.5px;">— 부족한 반제품 생산에 드는 원재료는 아래 자재 표에 포함됨</span></div>
    <table style="width:100%; font-size:11.5px;">
      <thead><tr style="color:var(--muted);"><th style="text-align:left;">반제품</th><th class="r">필요량</th><th class="r">현재고</th><th class="r">부족</th></tr></thead>
      <tbody class="num">${semiRows}</tbody></table>` : "";
  $("planNeeds").innerHTML = noBom + semiBlock + `
    <div style="font-size:12px; margin:10px 0 6px;">자재 소요 · 부족 <b style="color:var(--warn)">${d.short_cnt || 0}종</b>${money && d.short_amount ? ` · 예상 매입액 <b>₩${NF(d.short_amount)}</b>` : ""}</div>
    <table style="width:100%; font-size:11.5px;">
      <thead><tr style="color:var(--muted);"><th style="text-align:left;">자재</th><th class="r">필요량</th><th class="r">현재고</th><th class="r">부족</th>${money ? '<th class="r">예상액</th>' : ""}</tr></thead>
      <tbody class="num">${rows}</tbody></table>`;
  $("planToPo").style.display = (d.short_cnt || 0) ? "" : "none";
}
$("planToPo").onclick = () => {
  const short = (PLAN.needs?.needs || []).filter(n => n.short);
  if (!short.length) return toast("부족한 자재가 없습니다");
  closePlan();
  poBulkFromItems(short.map(n => ({ material_id: n.material_id, name: n.name, unit: n.unit,
    qty: Math.ceil(n.shortfall * 100) / 100 })));
};

/* ── 원료수불부 (파일철 양식) — 날짜별 원료 사용 현황 ── */
const LEDGER = { data: null, showAll: false };
$("navLedger").onclick = () => openLedger();
function openLedger(date) {
  const d = date || todayISO();
  $("ledgerDate").value = d;
  FINLED.data = null;   // 재오픈 시 완제품 수불부도 새 날짜로 다시 로드
  $("ledgerStaffTabBtn").style.display = (ROLE === "admin") ? "" : "none";   // 인원 수불부는 admin만
  $("ledgerOverlay").classList.add("on");
  setLedgerTab("raw");
  loadLedger(d);
}
window.closeLedger = () => $("ledgerOverlay").classList.remove("on");
// 수불부 탭 전환 — 원료(raw) / 완제품(fin) / 인원(staff).
function setLedgerTab(tab) {
  [...$("ledgerTabs").children].forEach(b => b.classList.toggle("on", b.dataset.ltab === tab));
  const raw = tab === "raw", fin = tab === "fin", staff = tab === "staff";
  $("ledgerRawTools").style.display = raw ? "flex" : "none";
  $("ledgerFinTools").style.display = fin ? "flex" : "none";
  $("ledgerStaffTools").style.display = staff ? "flex" : "none";
  $("ledgerBody").style.display = raw ? "" : "none";
  $("ledgerFin").style.display = fin ? "" : "none";
  $("ledgerStaff").style.display = staff ? "" : "none";
  const d = $("ledgerDate").value || todayISO();
  if (fin) loadFinLedger(d);                                       // 현재 날짜로 완제품 수불부 로드
  else if (staff) {                                                // 인원 수불부 — SLED을 이 탭 컨트롤로 연결
    SLED.body = "ledgerStaff"; SLED.lbl = "ledgerStaffLbl"; SLED.tabs = "ledgerStaffTabs";
    if (!SLED.date) SLED.date = todayISO();
    if (SLED.mode === "d") SLED.mode = "m";                        // 수불부 탭은 기본 월별
    loadStaffLedger();
  }
  else if (raw && LEDGER.data && LEDGER.data.date !== d) loadLedger(d);
}
$("ledgerTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-ltab]"); if (b) setLedgerTab(b.dataset.ltab);
});
async function loadLedger(date) {
  try {
    LEDGER.data = await api("/api/ledger?date=" + encodeURIComponent(date));
    $("ledgerDate").value = LEDGER.data.date;
    renderLedger();
  } catch (e) { /* api 토스트 */ }
}
function renderLedger() { if (LEDGER.data) { $("ledgerBody").innerHTML = buildLedgerDoc(LEDGER.data, false); setLedgerMode(""); } }
$("ledgerAll").addEventListener("change", e => { LEDGER.showAll = e.target.checked; renderLedger(); });

// ── 완제품 수불부 (제품별 전일재고·생산·출고·재고 + LOT 소비기한) ──
const FINLED = { data: null, showAll: false };
// 완제품 수불부 결재칸 크기 — 기기에 저장(localStorage). 기본 너비 65px · 서명높이 50px.
function finApprSize() {
  const clamp = (v, lo, hi, dv) => { v = parseInt(v, 10); return isNaN(v) ? dv : Math.max(lo, Math.min(hi, v)); };
  return {
    w: clamp(localStorage.getItem("ms_finApprW"), 30, 160, 65),
    h: clamp(localStorage.getItem("ms_finApprH"), 20, 140, 50),
  };
}
async function loadFinLedger(date) {
  try {
    FINLED.data = await api("/api/finledger?date=" + encodeURIComponent(date));
    $("finDate").value = FINLED.data.date;
    $("ledgerDate").value = FINLED.data.date;   // 두 탭 날짜 동기화
    renderFinLedger();
  } catch (e) { /* api 토스트 */ }
}
function renderFinLedger() { if (FINLED.data) { $("ledgerFin").innerHTML = buildFinLedgerDoc(FINLED.data); ledgerModeSet("finMode", ""); } }
function buildFinLedgerDoc(d) {
  const NFv = v => (v == null || v === "") ? "" : Number(Math.round(v * 1000) / 1000).toLocaleString("ko-KR");
  const rows = (d.rows || []).filter(r => FINLED.showAll || r.moved || r.stock || r.prev);
  const TD = "border:1px solid #333; padding:3px 6px;";
  const hasSpec = rows.some(r => (r.spec || "").trim());   // 규격이 하나도 없으면 열 자체를 뺀다
  const nCol = hasSpec ? 8 : 7;
  const CB = '<label class="lp-row-cb" title="인쇄 포함 (해제하면 이 행은 인쇄 안 됨)"><input type="checkbox" class="lp-row" checked></label>';
  const ED = 'class="lcell" contenteditable="true"';   // 임시 편집 가능 셀 (인쇄 전 수정용, 저장 안 됨)
  // 소비기한(생산일자) 형식 — 소비기한을 앞에, 생산일자를 괄호로. 재고 LOT은 개입수도 함께 표시.
  const lotFmt = (arr, withPack) => (arr || []).map(l => {
    const made = l.made ? esc(l.made) : "미상";
    const exp = l.expiry ? esc(l.expiry) : "—";
    // 개입수 + 박스 수(수량 ÷ 개입수, 남으면 올림 — 118÷100개입 = 2Box) — 예: 5,040 · 30개입 · 168Box
    const pk = (withPack && l.pack) ? ` · ${NFv(l.pack)}개입 · ${NFv(Math.ceil((Number(l.qty) || 0) / l.pack - 1e-6))}Box` : "";
    return `<div style="white-space:nowrap;"><b>${exp}</b>(<span style="color:#777;">${made}</span>) · ${NFv(l.qty)}${pk}</div>`;
  }).join("") || '<span style="color:#aaa;">—</span>';
  const body = rows.map(r => {
    // 거래처 분리 행('거래처명 제품명')도 일반 제품과 같은 굵기로 통일
    const nameCell = `<td style="${TD} text-align:left; font-weight:600; white-space:normal;">${CB}${esc(r.name)}</td>`;
    return `<tr>
      ${nameCell}
      ${hasSpec ? `<td style="${TD} text-align:center; color:#555;" ${ED}>${esc(r.spec)}</td>` : ""}
      <td style="${TD} text-align:right;" ${ED}>${NFv(r.prev)}</td>
      <td style="${TD} text-align:right; color:#0a7a2f; ${r.prod ? "font-weight:700;" : ""}" ${ED}>${r.prod ? NFv(r.prod) : ""}</td>
      <td style="${TD} text-align:right; color:#b3541e; ${r.ship ? "font-weight:700;" : ""}" ${ED}>${r.ship ? NFv(r.ship) : ""}</td>
      <td style="${TD} text-align:left; font-size:10.5px; white-space:normal;" ${ED}>${r.ship ? lotFmt(r.ship_lots, true) : ""}</td>
      <td style="${TD} text-align:right; font-weight:700;" ${ED}>${NFv(r.stock)}</td>
      <td style="${TD} text-align:left; font-size:10.5px; white-space:normal;" ${ED}>${lotFmt(r.lots, true)}</td></tr>`;
  }).join("") || `<tr><td style="${TD}" colspan="${nCol}" class="auto" style="padding:16px;">이 날짜에 생산·출고된 완제품이 없습니다 (전체 제품은 [전체 제품] 체크)</td></tr>`;
  // 전체 합계 행
  const t = d.totals || {};
  const sumRow = rows.length ? `<tr style="background:#f2f3f5; font-weight:800;">
      <td style="${TD} text-align:center;" colspan="${hasSpec ? 2 : 1}">전체 합계</td>
      <td style="${TD} text-align:right;">${NFv(t.prev)}</td>
      <td style="${TD} text-align:right; color:#0a7a2f;">${NFv(t.prod)}</td>
      <td style="${TD} text-align:right; color:#b3541e;">${NFv(t.ship)}</td>
      <td style="${TD}"></td>
      <td style="${TD} text-align:right;">${NFv(t.stock)}</td>
      <td style="${TD}"></td></tr>` : "";
  const dow = ["일", "월", "화", "수", "목", "금", "토"][new Date(d.date + "T00:00").getDay()];
  const TDm = "border:1px solid #333; padding:2px 6px; font-size:11px;";
  const AS = finApprSize();   // 결재칸 크기(사용자 설정, 기기에 저장) — {w:칸너비, h:서명높이}
  // table-layout:fixed + colgroup 으로 칸 너비를 정확히 강제(auto 레이아웃에선 width가 무시돼 좁게 나옴)
  const approve = `<table style="border-collapse:collapse; table-layout:fixed; width:${24 + AS.w * 3}px;">
    <colgroup><col style="width:24px;"><col style="width:${AS.w}px;"><col style="width:${AS.w}px;"><col style="width:${AS.w}px;"></colgroup>
    <tr><td rowspan="2" style="${TDm} text-align:center; writing-mode:vertical-rl; letter-spacing:3px; background:#eef0f2;">결 재</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">작성</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">확인</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">승인</td></tr>
    <tr><td style="${TDm} height:${AS.h}px;"></td><td style="${TDm}"></td><td style="${TDm}"></td></tr></table>`;
  const header = `<table style="width:100%; border-collapse:collapse; margin:0 0 8px; border:0;"><tr>
    <td style="border:0; vertical-align:top; width:32%; font-size:11px; line-height:1.9;">
      ● 작성일 : <b>${d.date} (${dow})</b><br>● 완제품 재고관리 (생산일자 기준)
      ${FINLED.showAll ? "" : `<br><span style="color:#888;">움직인 제품 ${rows.length}종</span>`}</td>
    <td style="border:0; text-align:center; vertical-align:middle;">
      <span style="font-size:23px; font-weight:800; letter-spacing:10px;">완 제 품 수 불 부</span></td>
    <td style="border:0; text-align:right; vertical-align:top; width:${AS.w * 3 + 55}px;">${approve}</td></tr></table>`;
  const HD = "border:1px solid #333; padding:4px 6px; background:#eef0f2; font-size:11.5px;";
  const head = `<thead><tr>
    <th style="${HD} text-align:left;">제 품 명</th>${hasSpec ? `<th style="${HD}">규격</th>` : ""}
    <th style="${HD}">전일재고</th><th style="${HD}">금일생산</th><th style="${HD}">금일출고</th>
    <th style="${HD} text-align:left;">출고 소비기한<br>(생산일자)</th>
    <th style="${HD}">금일재고</th>
    <th style="${HD} text-align:left;">소비기한<br>(생산일자)</th></tr></thead>`;
  const tbl = `<table style="border-collapse:collapse; width:100%; font-size:11.5px;">
    ${head}<tbody>${body}${sumRow}</tbody></table>`;
  return `<div style="font-family:'Malgun Gothic',sans-serif; color:#111;">${header}${tbl}</div>`;
}
$("finAll").addEventListener("change", e => { FINLED.showAll = e.target.checked; renderFinLedger(); });
// 결재칸 크기 옵션 — 완제품·원료 수불부 공통 설정. 입력값을 기기에 저장하고 두 미리보기를 즉시 갱신.
// (완제품 탭 finApprW/H · 원료 탭 rawApprW/H — 같은 값을 공유하며 서로 동기화)
function syncApprInputs() {
  const sz = finApprSize();
  [["finApprW", sz.w], ["rawApprW", sz.w], ["finApprH", sz.h], ["rawApprH", sz.h]]
    .forEach(([id, v]) => { if ($(id)) $(id).value = v; });
}
(() => {
  syncApprInputs();
  const bind = (id, key) => $(id) && $(id).addEventListener("input", e => {
    const v = e.target.value.trim();
    if (v === "") { localStorage.removeItem(key); } else { localStorage.setItem(key, v); }
    syncApprInputs();                          // 두 탭 입력칸 동기화
    if (FINLED.data) renderFinLedger();         // 완제품 미리보기 갱신
    if (LEDGER.data) renderLedger();            // 원료 미리보기 갱신
  });
  bind("finApprW", "ms_finApprW"); bind("rawApprW", "ms_finApprW");
  bind("finApprH", "ms_finApprH"); bind("rawApprH", "ms_finApprH");
})();
$("finDate").addEventListener("change", e => { if (e.target.value) loadFinLedger(e.target.value); });
$("finPrevBtn").onclick = () => { const p = FINLED.data && FINLED.data.prev; p ? loadFinLedger(p) : toast("이전 기록이 없습니다"); };
$("finNextBtn").onclick = () => { const n = FINLED.data && FINLED.data.next; n ? loadFinLedger(n) : toast("다음 기록이 없습니다"); };
$("finTodayBtn").onclick = () => loadFinLedger(todayISO());
function finPrint() {
  if (!FINLED.data) return;
  $("poPrintArea").innerHTML = $("ledgerFin").innerHTML;
  const st = document.createElement("style");
  st.id = "ledgerPageStyle";
  st.textContent = "@page{size:A4 landscape; margin:7mm;} @media print{#poPrintArea{padding:0 !important;}}";
  document.head.appendChild(st);
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); st.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}
$("finPrintBtn").onclick = finPrint;
$("finPdf").onclick = () => { toast("인쇄 창에서 대상을 'PDF로 저장'으로 선택하세요"); setTimeout(finPrint, 400); };
$("ledgerDate").addEventListener("change", e => { if (e.target.value) loadLedger(e.target.value); });
$("ledgerPrevBtn").onclick = () => { const p = LEDGER.data && LEDGER.data.prev; p ? loadLedger(p) : toast("이전 기록이 없습니다"); };
$("ledgerNextBtn").onclick = () => { const n = LEDGER.data && LEDGER.data.next; n ? loadLedger(n) : toast("다음 기록이 없습니다"); };
$("ledgerTodayBtn").onclick = () => loadLedger(todayISO());
$("ledgerReset").onclick = () => { renderLedger(); toast("임시 수정을 원래 데이터로 되돌렸습니다"); };
function buildLedgerDoc(d, forPrint) {
  const NFv = v => (v == null || v === "") ? "" : Number(Math.round(v * 1000) / 1000).toLocaleString("ko-KR");
  const showAll = LEDGER.showAll;
  // 기본: 실제로 움직인 것만 — 생산된 제품(열) + 사용/입고 있는 자재(행). '전체 품목' 체크 시 모두.
  const prods = showAll ? (d.products || []) : (d.products || []).filter(p => (d.col_total[p.id] || 0) > 0);
  const semis = (d.semis || []).filter(x => showAll || (d.col_total[x.key] || 0) > 0);   // 반제품(발효종 등) 생산에 쓴 원재료 열
  const rows2 = showAll ? (d.rows || [])
    : (d.rows || []).filter(r => (r.in || 0) > 0 || (r.used || 0) > 0 || Object.keys(r.usage || {}).length > 0);
  const TD = "border:1px solid #333; padding:3px 5px; font-size:10px;";
  // 헤더 — 엑셀처럼 가로 줄바꿈(keep-all = 단어 단위), 세로 회전 안 함
  const TH = "border:1px solid #333; background:#eef0f2; font-weight:700; font-size:9.5px; text-align:center; vertical-align:middle; white-space:normal; word-break:keep-all; line-height:1.2; padding:3px 4px;";
  // 화면·인쇄 동일: 열마다 비율(%) 폭 + table-layout:fixed → 항상 페이지(영역)를 고르게 채운다 (보는 대로 인쇄)
  const N = (prods.length + semis.length) || 1;
  const wSum = 3 + 0.9 + 1.2 * 4 + 1.5 * 3 + 1.8 + 1.4 * N;   // 이름3 · 단위0.9 · 수치4개×1.2 · 날짜3개×1.5 · 비고1.8 · 제품×1.4
  const W = (weight) => `width:${(weight / wSum * 100).toFixed(3)}%;`;
  const head = `<tr>
    <th style="${TH} ${W(3)}">원부재료명</th>
    <th style="${TH} ${W(0.9)}">단위</th>
    <th style="${TH} ${W(1.2)}">전일<br>재고</th>
    <th style="${TH} ${W(1.2)}">금일<br>입고</th>
    ${prods.map(p => `<th style="${TH} ${W(1.4)}">${esc(p.name)}</th>`).join("")}
    ${semis.map(x => `<th style="${TH} ${W(1.4)} background:#eef6ee;" title="반제품 생산에 사용한 원재료">반제품<br>${esc(x.name)}</th>`).join("")}
    <th style="${TH} ${W(1.2)}">당일<br>사용</th>
    <th style="${TH} ${W(1.2)}">사용후<br>재고</th>
    <th style="${TH} ${W(1.5)}">입고<br>일자</th>
    <th style="${TH} ${W(1.5)}">제조<br>일자</th>
    <th style="${TH} ${W(1.5)}">소비<br>기한</th>
    <th style="${TH} ${W(1.8)}">비고</th></tr>`;
  const ED = 'class="lcell" contenteditable="true"';   // 임시 편집 가능 셀 (인쇄 전 수정용, 저장 안 됨)
  const totalRow = `<tr style="background:#f7f7f9; font-weight:700;">
    <td style="${TD} text-align:center;">합 계</td>
    <td style="${TD}"></td>
    <td style="${TD}"></td>
    <td style="${TD} text-align:right;" ${ED}>${NFv(d.in_total)}</td>
    ${prods.map(p => `<td style="${TD} text-align:right;" ${ED}>${d.col_total[p.id] ? NFv(d.col_total[p.id]) : ""}</td>`).join("")}
    ${semis.map(x => `<td style="${TD} text-align:right; background:#f3f8f3;" ${ED}>${d.col_total[x.key] ? NFv(d.col_total[x.key]) : ""}</td>`).join("")}
    <td style="${TD}"></td><td style="${TD}"></td><td style="${TD}"></td><td style="${TD}"></td><td style="${TD}"></td><td style="${TD}"></td></tr>`;
  const body = rows2.map(r => `<tr>
    <td style="${TD} text-align:left; white-space:normal;"><label class="lp-row-cb" title="인쇄 포함 (해제하면 이 행은 인쇄 안 됨)"><input type="checkbox" class="lp-row" checked></label>${esc(r.name)}</td>
    <td style="${TD} text-align:center; color:#555;">${esc(r.unit || "")}</td>
    <td style="${TD} text-align:right; color:#555;" ${ED}>${NFv(r.prev)}</td>
    <td style="${TD} text-align:right; ${r.in ? 'color:#0a7a2f; font-weight:700;' : ''}" ${ED}>${NFv(r.in)}</td>
    ${prods.map(p => { const q = r.usage[p.id]; return `<td style="${TD} text-align:right;" ${ED}>${q ? NFv(q) : ""}</td>`; }).join("")}
    ${semis.map(x => { const q = r.usage[x.key]; return `<td style="${TD} text-align:right; background:#f3f8f3;" ${ED}>${q ? NFv(q) : ""}</td>`; }).join("")}
    <td style="${TD} text-align:right;" ${ED}>${NFv(r.used)}</td>
    <td style="${TD} text-align:right; font-weight:700;" ${ED}>${NFv(r.real)}</td>
    <td style="${TD} text-align:center; font-size:8.5px; white-space:nowrap; color:#444;" ${ED}>${esc(r.in_date || "")}</td>
    <td style="${TD} text-align:center; font-size:8.5px; white-space:nowrap; color:#444;" ${ED}>${esc(r.made || "")}</td>
    <td style="${TD} text-align:center; font-size:8.5px; white-space:normal; word-break:keep-all; line-height:1.3;${r.expiry_est ? " color:#888; font-style:italic;" : ""}" ${ED} title="${r.expiry_est ? "기준정보 소비일로 자동 계산 (입고 시 미입력)" : "지금 소진 중인 배치(FEFO)의 소비기한 — 빨강 = 유통기한 지남(만료)"}">${(() => {
      const parts = String(r.expiry || "").split(",").map(s => s.trim()).filter(Boolean);
      if (!parts.length) return "";
      // 여러 기한이 섞이면 지난 날짜만 빨강 — 유효한 날짜는 그대로 (통째 만료 표시 방지)
      return parts.map(e => (/^\d{4}-\d{2}-\d{2}$/.test(e) && e < d.date)
        ? `<span style="color:#c0392b; font-weight:700;">${esc(e)} 지남</span>` : esc(e)).join(", ");
    })()}</td>
    <td style="${TD} text-align:left; font-size:9px; white-space:normal;" ${ED}>${esc(r.note || "")}</td></tr>`).join("");
  const dow = ["일", "월", "화", "수", "목", "금", "토"][new Date(d.date + "T00:00").getDay()];
  const TDm = "border:1px solid #333; padding:2px 6px; font-size:11px;";
  const AS = finApprSize();   // 결재칸 크기(완제품·원료 공통 설정, 기기에 저장) — {w:칸너비, h:서명높이}
  const approve = `<table style="border-collapse:collapse; table-layout:fixed; width:${24 + AS.w * 3}px;">
    <colgroup><col style="width:24px;"><col style="width:${AS.w}px;"><col style="width:${AS.w}px;"><col style="width:${AS.w}px;"></colgroup>
    <tr><td rowspan="2" style="${TDm} text-align:center; writing-mode:vertical-rl; letter-spacing:3px; background:#eef0f2;">결 재</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">작성</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">확인</td>
      <td style="${TDm} text-align:center; background:#eef0f2;">승인</td></tr>
    <tr><td style="${TDm} height:${AS.h}px;"></td><td style="${TDm}"></td><td style="${TDm}"></td></tr></table>`;
  // 상단 머리: 왼쪽=작성정보 / 가운데=제목 / 오른쪽=결재란 — float 대신 3칸 표(인쇄에서 안 밀림)
  const header = `<table style="width:100%; border-collapse:collapse; margin:0 0 8px; border:0;"><tr>
    <td style="border:0; vertical-align:top; width:32%; font-size:11px; line-height:1.9;">
      ● 작성일 : <b>${d.date} (${dow})</b><br>● 원재료명 : 전제품 원재료 수불
      ${showAll ? "" : `<br><span style="color:#888;">사용 자재 ${rows2.length}종 · 생산 제품 ${prods.length}종</span>`}</td>
    <td style="border:0; text-align:center; vertical-align:middle;">
      <span style="font-size:23px; font-weight:800; letter-spacing:10px;">원 료 수 불 부</span></td>
    <td style="border:0; text-align:right; vertical-align:top; width:${AS.w * 3 + 55}px;">${approve}</td></tr></table>`;
  const emptyMsg = showAll ? "기록이 없습니다" : "이 날짜에는 사용·입고 기록이 없습니다 (빈 양식은 [전체 품목] 체크)";
  const tbl = `<table style="border-collapse:collapse; width:100%; table-layout:fixed;">
      <thead>${head}${totalRow}</thead><tbody>${body || `<tr><td style="${TD}" colspan="99">${emptyMsg}</td></tr>`}</tbody></table>`;
  return `<div style="font-family:'Malgun Gothic',sans-serif; color:#111;">${header}${tbl}</div>`;
}
function ledgerPrint() {
  if (!LEDGER.data) return;
  $("poPrintArea").innerHTML = $("ledgerBody").innerHTML;   // 지금 화면(임시 수정 포함) 그대로 인쇄
  const st = document.createElement("style");
  st.id = "ledgerPageStyle";
  // 가로 A4 + poPrintArea 자체 여백 제거(빈 페이지 방지) — 폰트는 표의 인라인 값 사용
  st.textContent = "@page{size:A4 landscape; margin:7mm;} @media print{#poPrintArea{padding:0 !important;}}";
  document.head.appendChild(st);
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); st.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}
$("ledgerPrintBtn").onclick = ledgerPrint;
$("ledgerPdf").onclick = () => { toast("인쇄 창에서 대상을 'PDF로 저장'으로 선택하세요"); setTimeout(ledgerPrint, 400); };

// ── 원료 수불부 '출력용' 저장/보기 + 행 선택 인쇄 (원본 데이터는 건드리지 않음) ──
function setLedgerMode(mode, at, by) {
  const el = $("ledgerMode"); if (!el) return;
  if (mode === "saved") {
    el.textContent = `📌 출력용 저장본${by ? " · " + by : ""}${at ? " · " + at.slice(5, 16) : ""}`;
    el.style.color = "var(--warn)";
  } else if (mode === "saved-just") {
    el.textContent = "📌 출력용으로 저장됨"; el.style.color = "var(--ok)";
  } else { el.textContent = ""; }
}
// 행 체크박스 → 그 행 인쇄 제외 토글 (원본·저장본 HTML 모두 이벤트 위임으로 동작)
$("ledgerBody").addEventListener("change", e => {
  const cb = e.target.closest(".lp-row"); if (!cb) return;
  const tr = cb.closest("tr"); if (tr) tr.classList.toggle("lp-off", !cb.checked);
});
$("ledgerSelAll").onclick = () => {
  const boxes = [...$("ledgerBody").querySelectorAll(".lp-row")];
  if (!boxes.length) return;
  const allOn = boxes.every(b => b.checked);
  boxes.forEach(b => { b.checked = !allOn; b.closest("tr").classList.toggle("lp-off", allOn); });
};
$("ledgerSavePrint").onclick = async () => {
  if (!LEDGER.data) return;
  // 체크 상태를 checked 속성에 반영해 HTML에 남긴다 (저장본 복원 시 선택 유지)
  $("ledgerBody").querySelectorAll(".lp-row").forEach(cb =>
    cb.checked ? cb.setAttribute("checked", "") : cb.removeAttribute("checked"));
  try {
    await api("/api/ledgerprint", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: LEDGER.data.date, html: $("ledgerBody").innerHTML }) });
    toast(`${LEDGER.data.date} 출력용으로 저장됨`);
    setLedgerMode("saved-just");
  } catch (e) { /* api 토스트 */ }
};
$("ledgerViewPrint").onclick = async () => {
  if (!LEDGER.data) return;
  try {
    const d = await api("/api/ledgerprint?date=" + encodeURIComponent(LEDGER.data.date));
    if (!d.saved) return toast("이 날짜에 저장된 '출력용 보기'가 없습니다");
    $("ledgerBody").innerHTML = d.html;
    setLedgerMode("saved", d.saved_at, d.saved_by);
    toast("출력용 저장본을 불러왔습니다 — [↺ 초기화]로 원래 데이터로 돌아갑니다");
  } catch (e) { /* api 토스트 */ }
};

/* ── 수불부 공통: 행 선택 인쇄 + 출력용 저장/보기 (원료·완제품·인원 공통) ── */
function ledgerModeSet(elId, mode, at, by) {
  const el = $(elId); if (!el) return;
  if (mode === "saved") { el.textContent = `📌 출력용 저장본${by ? " · " + by : ""}${at ? " · " + at.slice(5, 16) : ""}`; el.style.color = "var(--warn)"; }
  else if (mode === "saved-just") { el.textContent = "📌 출력용으로 저장됨"; el.style.color = "var(--ok)"; }
  else el.textContent = "";
}
function ledgerSelAllFor(bodyId) {
  const boxes = [...$(bodyId).querySelectorAll(".lp-row")]; if (!boxes.length) return;
  const allOn = boxes.every(b => b.checked);
  boxes.forEach(b => { b.checked = !allOn; b.closest("tr").classList.toggle("lp-off", allOn); });
}
async function ledgerSaveFor(bodyId, src, date, modeId) {
  if (!date) return toast("먼저 날짜를 불러오세요");
  $(bodyId).querySelectorAll(".lp-row").forEach(cb => cb.checked ? cb.setAttribute("checked", "") : cb.removeAttribute("checked"));
  try {
    await api("/api/ledgerprint", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, src, html: $(bodyId).innerHTML }) });
    toast(`${date} 출력용으로 저장됨`);
    ledgerModeSet(modeId, "saved-just");
  } catch (e) { /* api 토스트 */ }
}
async function ledgerViewFor(bodyId, src, date, modeId) {
  if (!date) return;
  try {
    const d = await api("/api/ledgerprint?date=" + encodeURIComponent(date) + "&src=" + encodeURIComponent(src));
    if (!d.saved) return toast("이 날짜에 저장된 '출력용 보기'가 없습니다");
    $(bodyId).innerHTML = d.html;
    ledgerModeSet(modeId, "saved", d.saved_at, d.saved_by);
    toast("출력용 저장본을 불러왔습니다 — [↺ 초기화]로 원래 데이터로 돌아갑니다");
  } catch (e) { /* api 토스트 */ }
}
// 행 체크박스 위임 (완제품·인원) — 해제하면 그 행 인쇄 제외
["ledgerFin", "ledgerStaff"].forEach(id => {
  const el = $(id); if (!el) return;
  el.addEventListener("change", e => {
    const cb = e.target.closest(".lp-row"); if (!cb) return;
    const tr = cb.closest("tr"); if (tr) tr.classList.toggle("lp-off", !cb.checked);
  });
});
// 완제품 수불부 도구
$("finReset").onclick = () => { renderFinLedger(); ledgerModeSet("finMode", ""); toast("임시 수정을 원래 데이터로 되돌렸습니다"); };
$("finSelAll").onclick = () => ledgerSelAllFor("ledgerFin");
$("finSavePrint").onclick = () => ledgerSaveFor("ledgerFin", "fin", FINLED.data && FINLED.data.date, "finMode");
$("finViewPrint").onclick = () => ledgerViewFor("ledgerFin", "fin", FINLED.data && FINLED.data.date, "finMode");
// 인원 수불부 도구
$("sledLReset").onclick = () => { renderStaffLedger(); ledgerModeSet("sledLMode", ""); toast("임시 수정을 원래 데이터로 되돌렸습니다"); };
$("sledLSelAll").onclick = () => ledgerSelAllFor("ledgerStaff");
$("sledLSavePrint").onclick = () => ledgerSaveFor("ledgerStaff", "staff-" + SLED.mode, SLED.date, "sledLMode");
$("sledLViewPrint").onclick = () => ledgerViewFor("ledgerStaff", "staff-" + SLED.mode, SLED.date, "sledLMode");

/* ── 월간 마감 리포트 — 생산·출고·자재 사용액·발주 입고액·노무비 한 장 요약 (admin) ── */
const MR = { data: null };
function openMonthRep() {
  if (ROLE !== "admin") return toast("월간 마감 리포트는 노무비가 포함되어 관리자만 볼 수 있습니다");
  if (!$("mrYm").value) {
    const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() - 1);   // 기본: 지난달 (마감 용도)
    $("mrYm").value = fmtISO(t).slice(0, 7);
  }
  $("monthRepOverlay").classList.add("on");
  loadMonthRep();
}
window.closeMonthRep = () => $("monthRepOverlay").classList.remove("on");
$("mrBtn").onclick = openMonthRep;
$("mrLoad").onclick = () => loadMonthRep();
async function loadMonthRep() {
  const ym = $("mrYm").value;
  if (!ym) return toast("월을 선택해주세요");
  try {
    MR.data = await api("/api/monthreport?ym=" + ym);
    $("mrBody").innerHTML = buildMonthRep(MR.data);
  } catch (e) { /* api가 토스트 */ }
}
function buildMonthRep(d) {
  const TD = "border:1px solid #333; padding:4px 7px; font-size:11.5px;";
  const TH = TD + " background:#f0f0f0; font-weight:700;";
  const H2 = "font-size:14px; font-weight:800; margin:16px 0 6px; border-left:4px solid #C2372C; padding-left:8px;";
  const [y, m] = d.ym.split("-");
  const won = n => NF(Math.round(n)) + "원";
  const tbl = (heads, rowsHtml) => `<table style="border-collapse:collapse; width:100%;">
    <thead><tr>${heads.map(h => `<th style="${TH}">${h}</th>`).join("")}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  const prodRows = d.prod.map(r => `<tr><td style="${TD}">${esc(r.name)}</td>
    <td style="${TD} text-align:right;">${NF(r.qty)}</td>
    <td style="${TD} text-align:right;">${r.defect ? NF(r.defect) : "·"}</td>
    <td style="${TD} text-align:right;">${r.amount ? won(r.amount) : "·"}</td></tr>`).join("")
    || `<tr><td colspan="4" style="${TD} text-align:center; color:#999;">생산 기록 없음</td></tr>`;
  const shipRows = d.ship_partner.map(r => `<tr><td style="${TD}">${esc(r.partner)}</td>
    <td style="${TD} text-align:right;">${NF(r.qty)}</td></tr>`).join("")
    || `<tr><td colspan="2" style="${TD} text-align:center; color:#999;">출고 기록 없음</td></tr>`;
  const shipPrRows = d.ship_product.map(r => `<tr><td style="${TD}">${esc(r.name)}</td>
    <td style="${TD} text-align:right;">${NF(r.qty)}</td></tr>`).join("");
  const matRows = d.mat_used.map(r => `<tr><td style="${TD}">${esc(r.name)}</td>
    <td style="${TD} text-align:right;">${NF(r.used)} ${esc(r.unit || "")}</td>
    <td style="${TD} text-align:right;">${r.price ? NF(r.price) : '<span style="color:#999">단가 없음</span>'}</td>
    <td style="${TD} text-align:right;">${r.amount ? won(r.amount) : "·"}</td></tr>`).join("")
    || `<tr><td colspan="4" style="${TD} text-align:center; color:#999;">사용 기록 없음</td></tr>`;
  const poRows = d.po_in.map(r => `<tr><td style="${TD}">${esc(r.partner)}</td>
    <td style="${TD} text-align:right;">${won(r.amount)}</td></tr>`).join("")
    || `<tr><td colspan="2" style="${TD} text-align:center; color:#999;">입고 처리된 발주 없음</td></tr>`;
  const L = d.labor;
  return `<div style="font-family:'Malgun Gothic',sans-serif; color:#111;">
    <h1 style="font-size:22px; text-align:center; letter-spacing:8px; margin:0 0 4px;">월 간 마 감 리 포 트</h1>
    <p style="text-align:center; font-size:13px; margin:0 0 14px;">${y}년 ${+m}월 (${d.from} ~ ${d.to}) · 리바이프로덕트 (REBYPRODUCT)</p>
    <table style="border-collapse:collapse; width:100%;"><tr>
      <th style="${TH}">가동일수</th><td style="${TD} text-align:right;">${NF(d.prod_days)}일</td>
      <th style="${TH}">총 생산</th><td style="${TD} text-align:right;">${NF(d.prod_total.qty)}개</td>
      <th style="${TH}">총 불량</th><td style="${TD} text-align:right;">${NF(d.prod_total.defect)}개</td>
      <th style="${TH}">총 출고</th><td style="${TD} text-align:right;">${NF(d.ship_total)}개</td></tr><tr>
      <th style="${TH}">생산액</th><td style="${TD} text-align:right;">${won(d.prod_total.amount)}</td>
      <th style="${TH}">자재 사용액</th><td style="${TD} text-align:right;">${won(d.mat_used_total)}</td>
      <th style="${TH}">매입액</th><td style="${TD} text-align:right;">${won(d.po_in_total)}</td>
      <th style="${TH}">노무비</th><td style="${TD} text-align:right;">${won(L.total)}</td></tr></table>
    <div style="${H2}">1. 생산 실적 <span style="font-weight:500; font-size:11.5px; color:#555;">— 생산액은 당시 단가 스냅샷 기준</span></div>
    ${tbl(["제품", "생산수량", "불량", "생산액"], prodRows)}
    <div style="${H2}">2. 출고 실적</div>
    <div style="display:flex; gap:12px; align-items:flex-start;">
      <div style="flex:1;">${tbl(["거래처", "출고수량"], shipRows)}</div>
      <div style="flex:1;">${tbl(["제품", "출고수량"], shipPrRows || `<tr><td colspan="2" style="${TD} text-align:center; color:#999;">기록 없음</td></tr>`)}</div>
    </div>
    <div style="${H2}">3. 자재 사용액 <span style="font-weight:500; font-size:11.5px; color:#555;">— 단가는 월말 이전 마지막 발주 입고 단가, 없으면 기준 단가${d.mat_used_more ? ` · 상위 20종 표시 (외 ${d.mat_used_more}종)` : ""}</span></div>
    ${tbl(["자재", "사용량", "단가(원)", "사용액"], matRows)}
    <div style="${H2}">4. 매입액 <span style="font-weight:500; font-size:11.5px; color:#555;">— 이 달 발주 입고분 + 일일 입고 단가 입력분${d.po_unpriced ? ` · 단가 미입력 ${d.po_unpriced}품목 제외` : ""}</span></div>
    ${tbl(["거래처", "매입액"], poRows)}
    <div style="${H2}">5. 노무비</div>
    ${tbl(["구분", "투입시간", "노무비"], `
      <tr><td style="${TD}">직원</td><td style="${TD} text-align:right;">${NF(L.staff_hours)}시간</td><td style="${TD} text-align:right;">${won(L.staff)}</td></tr>
      <tr><td style="${TD}">용역</td><td style="${TD} text-align:right;">${NF(L.agency_hours)}시간</td><td style="${TD} text-align:right;">${won(L.agency)}</td></tr>
      <tr><td style="${TH}">합계</td><td style="${TH} text-align:right;">${NF(L.staff_hours + L.agency_hours)}시간</td><td style="${TH} text-align:right;">${won(L.total)}</td></tr>`)}
    <p style="margin-top:14px; font-size:13px; text-align:right;">작성 ${todayISO()} · ${esc(USERNAME || "")}</p></div>`;
}
function monthRepPrint() {
  if (!MR.data) return toast("먼저 [조회]로 리포트를 불러와주세요");
  $("poPrintArea").innerHTML = buildMonthRep(MR.data);
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}
$("mrPrint").onclick = monthRepPrint;
$("mrPdf").onclick = () => {
  toast("인쇄 창에서 대상(프린터)을 'PDF로 저장'으로 선택하세요");
  setTimeout(monthRepPrint, 400);
};

/* ── 발주서 메일 보내기 — 본문에 발주서 표 자동 삽입 + 이미지/파일 첨부 ── */
const POMAIL = { files: [], mode: "po" };
$("poMailBtn").onclick = async () => { if (await poSave(true)) openMail("po"); };
// 사이드바 [✉ 메일] · 내 설정 [✉ 새 메일 쓰기] — 발주서와 무관한 일반 메일
$("btnCompose").onclick = () => openMail("general");
$("meCompose").onclick = () => { closeMe(); openMail("general"); };

/* ── 발주서 카톡으로 보내기 — 발주 내용을 클립보드에 복사 → 카카오톡 대화방에 붙여넣기(Ctrl+V). 앱키·설정 불필요 ── */
function _poKakaoText(o) {
  const NFq = v => (v == null || v === "") ? "" : Number(String(v).replace(/,/g, "")).toLocaleString("ko-KR");
  const lines = [`발주서${o.id ? " #" + o.id : ""}${o.partner ? "  " + o.partner : ""}`,
    `발주일 ${o.date || todayISO()}`];
  if (o.due) lines.push(`납기 ${o.due}`);
  lines.push("");
  (o.items || []).forEach((it, i) => { if (it.name) lines.push(`${i + 1}. ${it.name}  ${NFq(it.qty)}${it.unit || ""}`); });
  lines.push("");
  if (o.note) { lines.push(`비고: ${o.note}`); lines.push(""); }
  lines.push("리바이프로덕트 (REBYPRODUCT)");
  lines.push("");
  lines.push("부탁드립니다.");
  return lines.join("\n");
}
async function _copyToClipboard(text) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { }
  try {   // 폴백(비보안 컨텍스트 등): 임시 textarea + execCommand
    const ta = document.createElement("textarea"); ta.value = text;
    ta.style.cssText = "position:fixed; left:-9999px; top:0;"; document.body.appendChild(ta);
    ta.focus(); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch (e) { return false; }
}
async function poShareKakaoFromForm() {
  const b = poBody();
  const items = b.items.map(it => { const m = materialById(it.material_id) || {}; return { name: m.name, unit: m.unit, qty: it.qty }; });
  if (!items.some(it => it.name)) return toast("발주 품목을 추가해주세요");
  // 1) 발주 진행 확인 — 진행하면 저장·기록되고, 이후 발주 현황에서 입고 처리
  if (!confirm("발주를 진행하시겠습니까?\n\n· 발주서가 저장되어 이력에 남습니다.\n· 물건이 도착하면 [발주 현황]에서 '입고 처리'하세요.")) return;
  try {
    if (!(await poSave(true))) return;
    await api(`/api/po/${PO.id}/kakao`, { method: "POST" });
  } catch (e) { return; }
  // 2) 복사 후 안내 — 대화방에 붙여넣어 거래처에 전달
  const ok = await _copyToClipboard(_poKakaoText({ id: PO.id, partner: $("poPartner").value.trim(), date: b.date, due: b.due, note: b.note, items }));
  if (ok) alert("발주 내용이 복사되었습니다.\n\n카카오톡 등 대화방에 붙여넣기(Ctrl+V) 하여 거래처에 보내세요.");
  else toast("복사에 실패했습니다 — 인쇄/메일을 이용해주세요");
  if (typeof loadPoHistory === "function") loadPoHistory();
  if (POSTAT.data) loadPoStat();
}
async function poShareKakaoFromView() {
  const h = POVIEW.h; if (!h) return;
  const ok = await _copyToClipboard(_poKakaoText({ id: h.id, partner: (h.partner === "거래처 미지정" ? "" : h.partner), date: h.date, due: h.due, note: h.note, items: h.items }));
  if (ok) alert("발주 내용이 복사되었습니다.\n\n카카오톡 등 대화방에 붙여넣기(Ctrl+V) 하여 거래처에 보내세요.");
  else toast("복사에 실패했습니다");
}
const _poKB = $("poKakaoBtn"); if (_poKB) _poKB.onclick = poShareKakaoFromForm;
const _poVK = $("poViewKakao"); if (_poVK) _poVK.onclick = poShareKakaoFromView;

function openMail(mode) {
  POMAIL.mode = mode;
  // 자동완성 목록: 이메일이 저장된 거래처 전부 — 이름으로 검색해 주소 선택
  $("pmMailDl").innerHTML = M.partner.filter(p => p.email)
    .map(p => `<option value="${esc(p.email)}">${esc(p.name)}</option>`).join("");
  $("pmCc").value = "";
  POMAIL.files = [];
  if (mode === "general") {
    $("pmTitle").textContent = "✉ 메일 쓰기";
    $("pmTopHint").innerHTML = "발주서와 무관한 일반 메일입니다 · 보낸 사람은 로그인 사용자 이름·직급으로 표시됩니다.";
    $("pmTo").value = "";
    $("pmSubject").value = "";
    $("pmMsg").innerHTML = "";   // 빈 본문에서 시작
    $("pmHint").textContent = "";
  } else {
    const b = poBody();
    if (!b.items.length) return toast("발주 품목을 추가해주세요");
    if (!b.partner_name) return toast("거래처 이름을 입력해주세요");
    const pa = M.partner.find(p => p.id === b.partner_id);   // 미등록이면 undefined (발송은 가능)
    $("pmTitle").textContent = "📧 발주서 메일 보내기";
    $("pmTopHint").innerHTML = "보낸 사람은 로그인 사용자 이름·직급으로 표시됩니다 · 아래 <b>발주서 미리보기</b>가 메시지 뒤에 자동으로 붙어 발송됩니다.";
    $("pmTo").value = (pa && pa.email) || "";
    $("pmSubject").value = `[리바이프로덕트] 발주서 (${b.date})${PO.id ? " #" + PO.id : ""}`;
    // 발주서를 본문 안에 직접 넣음 — 보면서 수정 가능 (보낼 때 본문 그대로 발송)
    $("pmMsg").innerHTML = `안녕하세요, ${esc(b.partner_name)} 담당자님.<br><br>아래와 같이 발주드립니다. 확인 부탁드립니다.<br>감사합니다.`
      + `<hr style="margin:14px 0; border:none; border-top:1px solid #ccc;">` + buildPoDoc({ forMail: true });
    $("pmHint").textContent = pa
      ? (pa.email ? "" : "이 거래처에 저장된 이메일이 없습니다 — 주소를 입력하면 거래처 정보에도 저장됩니다")
      : "등록되지 않은 거래처입니다 — 메일 주소를 직접 입력해주세요";
  }
  renderPmFiles();
  loadMailTemplates();   // 상용구 드롭다운 채우기
  pmClearImgSel();
  $("poMailOverlay").classList.add("on");
}
/* 받는/참조 칸의 항목을 메일 주소로 해석 — 거래처 이름만 넣으면 저장된 메일로 변환.
   이름이 맞는데 메일이 없으면 그 사실을 알려준다. */
function resolveMailTokens(raw, label) {
  const toks = String(raw || "").replace(/;/g, ",").split(",").map(t => t.trim()).filter(Boolean);
  const out = [];
  for (const t of toks) {
    if (t.includes("@")) { const m = t.match(/<([^>]+)>/); out.push(m ? m[1] : t); continue; }
    const pa = M.partner.find(p => p.name === t) || M.partner.find(p => p.name.includes(t));
    if (pa && pa.email) out.push(pa.email);
    else throw new Error(`${label} '${t}' — ${pa ? `'${pa.name}' 거래처에 저장된 메일이 없습니다` : "등록된 거래처가 아닙니다"}. 메일 주소를 직접 입력해주세요`);
  }
  return out;
}
window.closePoMail = () => $("poMailOverlay").classList.remove("on");
function renderPmFiles() {
  $("pmFiles").innerHTML = POMAIL.files.map((f, i) => `
    <span class="chip" style="display:inline-flex; align-items:center; gap:5px; margin:2px 4px 2px 0;">
      ${esc(f.name)} <span class="auto">(${Math.round(f.size / 1024)}KB)</span>
      <button data-pmrm="${i}" style="background:none;border:0;cursor:pointer;color:var(--crit)">✕</button></span>`).join("")
    || '<span class="auto" style="font-size:12px">첨부 없음</span>';
}
$("pmFiles").addEventListener("click", e => {
  const b = e.target.closest("[data-pmrm]"); if (!b) return;
  POMAIL.files.splice(+b.dataset.pmrm, 1); renderPmFiles();
});
$("pmAttach").onclick = () => $("pmFile").click();
$("pmFile").addEventListener("change", async e => {
  for (const f of e.target.files) {
    if (f.size > 10 * 1024 * 1024) { toast(`'${f.name}' — 파일당 10MB 이하만 첨부할 수 있습니다`); continue; }
    if (POMAIL.files.reduce((s, x) => s + x.size, 0) + f.size > 20 * 1024 * 1024) { toast("첨부 합계는 20MB까지입니다"); break; }
    const data = await new Promise((res, rej) => {
      const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f);
    });
    POMAIL.files.push({ name: f.name, size: f.size, data });
  }
  e.target.value = "";
  renderPmFiles();
});
/* 메일 리치 에디터 툴바 — 서식(execCommand)·글자색·이미지 삽입(본문 내장) */
$("pmToolbar").addEventListener("mousedown", e => {
  if (e.target.closest("button")) e.preventDefault();   // 클릭해도 본문 선택 영역 유지
});
$("pmToolbar").addEventListener("click", e => {
  const b = e.target.closest("button[data-cmd]");
  if (!b) return;
  $("pmMsg").focus();
  document.execCommand(b.dataset.cmd, false, null);
});
$("pmToolbar").addEventListener("change", e => {
  const sel = e.target.closest("select[data-cmd]");
  if (sel && sel.value) {
    $("pmMsg").focus();
    document.execCommand(sel.dataset.cmd, false, sel.value);
    sel.value = "";
  }
});
$("pmColor").addEventListener("input", e => {
  $("pmMsg").focus();
  document.execCommand("foreColor", false, e.target.value);
});
// 자주 쓰는 색 원클릭 (검정/빨강/파랑)
$("pmToolbar").addEventListener("click", e => {
  const c = e.target.closest("button[data-color]");
  if (!c) return;
  $("pmMsg").focus();
  document.execCommand("foreColor", false, c.dataset.color);
});
/* 본문 이미지 크기 조절 — 이미지를 클릭(또는 삽입 직후 자동 선택)하면 툴바에 크기 버튼·슬라이더가 나타난다 */
function pmClearImgSel() {
  POMAIL.selImg = null;
  $("pmImgSize").classList.remove("on");
  document.querySelectorAll("#pmMsg img.sel").forEach(i => i.classList.remove("sel"));
}
function pmSyncImgSize() {
  if (!POMAIL.selImg) return;
  let w = parseInt(POMAIL.selImg.style.width, 10) || 100;
  w = Math.max(10, Math.min(100, w));
  $("pmImgRange").value = w; $("pmImgPct").textContent = w + "%";
}
function pmSelectImg(img) {
  pmClearImgSel();
  POMAIL.selImg = img; img.classList.add("sel");
  $("pmImgSize").classList.add("on");
  pmSyncImgSize();
}
function pmSetImgW(w) {
  if (!POMAIL.selImg) return;
  POMAIL.selImg.style.width = w + "%";
  POMAIL.selImg.style.height = "auto";
  pmSyncImgSize();
}
$("pmMsg").addEventListener("click", e => {
  if (e.target.tagName === "IMG") pmSelectImg(e.target);
  else pmClearImgSel();
});
$("pmImgSize").addEventListener("click", e => {
  const w = e.target.closest("[data-imgw]");
  if (w) { pmSetImgW(+w.dataset.imgw); return; }
  if (e.target.closest("[data-imgdel]") && POMAIL.selImg) {
    POMAIL.selImg.remove();
    pmClearImgSel();
  }
});
$("pmImgRange").addEventListener("input", e => pmSetImgW(+e.target.value));
$("pmImgBtn").onclick = () => $("pmImgFile").click();
$("pmImgFile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (f.size > 5 * 1024 * 1024) return toast("본문 이미지는 5MB 이하만 넣을 수 있습니다");
  const data = await new Promise((res, rej) => {
    const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f);
  });
  $("pmMsg").focus();
  document.execCommand("insertImage", false, data);   // 본문에 내장(base64) — 수신 메일에서 바로 보임
  // 방금 넣은 이미지를 기본 50% 크기 + 선택 상태로 (바로 크기 조절 가능하게)
  const img = [...$("pmMsg").querySelectorAll("img")].find(i => i.src === data && !i.dataset.pmdone);
  if (img) { img.dataset.pmdone = "1"; img.style.width = "50%"; img.style.height = "auto"; pmSelectImg(img); }
});
/* 추가 서식 도구 — 형광펜·링크·구분선 (data-cmd 일반 버튼은 위 핸들러가 처리) */
$("pmHilite").onclick = () => {
  $("pmMsg").focus();
  try { document.execCommand("styleWithCSS", false, true); } catch (e) { }
  if (!document.execCommand("hiliteColor", false, "#FEF08A")) document.execCommand("backColor", false, "#FEF08A");
};
$("pmLink").onclick = () => {
  const url = prompt("링크 주소(URL)를 입력하세요 — 먼저 본문에서 링크로 만들 글자를 선택하세요", "https://");
  if (!url || !url.trim()) return;
  $("pmMsg").focus();
  document.execCommand("createLink", false, url.trim());
};
$("pmHr").onclick = () => { $("pmMsg").focus(); document.execCommand("insertHorizontalRule"); };
$("pmSend").onclick = async () => {
  let to, cc;
  try {
    to = resolveMailTokens($("pmTo").value, "받는 메일");
    cc = resolveMailTokens($("pmCc").value, "참조");
  } catch (e) { return toast("⚠ " + e.message); }
  if (!to.length) return toast("받는 메일 주소를 입력해주세요");
  // 본문 그대로 발송 — 이미지 선택 표시(sel)만 제거
  const tmp = $("pmMsg").cloneNode(true);
  tmp.querySelectorAll("img.sel").forEach(i => i.classList.remove("sel"));
  const msgHtml = tmp.innerHTML;
  if (!msgHtml.trim() && !POMAIL.files.length) return toast("메일 내용을 입력해주세요");
  // 메일 클라이언트가 본문을 읽기창 전체 폭으로 늘리지 않게 — 문서 폭 680px 고정
  const mailHtml = `<table style="width:680px; max-width:100%; border-collapse:collapse;"><tr><td>
      <div style="font-size:14px; line-height:1.7;">${msgHtml}</div>
    </td></tr></table>`;
  const attachments = POMAIL.files.map(f => ({ name: f.name, data: f.data }));
  $("pmSend").disabled = true;
  $("pmSend").textContent = "보내는 중…";
  try {
    if (POMAIL.mode === "general") {
      await api("/api/mail/send", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.join(","), cc: cc.join(","),
          subject: $("pmSubject").value.trim(), html: mailHtml, attachments }) });
      toast("✉ 메일을 보냈습니다" + (cc.length ? ` (참조 ${cc.length}명)` : ""));
      closePoMail();
      return;
    }
    // ── 발주서 메일 ──
    const b = poBody();
    // 저장 안 된 발주서는 발송 전에 자동 저장 — 보낸 발주서가 이력에 반드시 남게
    if (!PO.id) {
      const saved = await api("/api/po", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
      PO.id = saved.id;
      $("pmSubject").value = $("pmSubject").value.replace(/\s*#\d+$/, "") + ` #${PO.id}`;
    }
    await api("/api/po/send", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ po_id: PO.id, to: to.join(","), cc: cc.join(","),
        subject: $("pmSubject").value.trim(), html: mailHtml, attachments }) });
    // 등록 거래처인데 이메일이 없었으면 지금 보낸 주소를 저장 (다음부터 자동 입력)
    const pa = M.partner.find(p => p.id === b.partner_id);
    if (pa && !pa.email) {
      try {
        await api("/api/masters/partner/" + pa.id, { method: "PUT",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: to[0] }) });
        pa.email = to[0];
      } catch (e2) { }
    }
    toast("📧 발주서 메일을 보냈습니다" + (cc.length ? ` (참조 ${cc.length}명)` : ""));
    closePoMail();
    PO.locked = ROLE !== "admin";   // 보낸 발주서 — 이후 인쇄 등은 다시 저장하지 않음(보낸 내용 보존)
    loadPoHistory();
    if (POSTAT.data) loadPoStat();
  } catch (err) { /* api()가 오류 토스트 표시 */ }
  finally { $("pmSend").disabled = false; $("pmSend").textContent = "📧 보내기"; }
};

/* ── 메일 상용구(템플릿) — 팀 공용. 작성 화면에서 삽입/저장, 내 설정에서 관리 ── */
let MAIL_TMPL = [];
async function loadMailTemplates() {
  try { MAIL_TMPL = await api("/api/mailtemplates"); } catch (e) { MAIL_TMPL = []; }
  const sel = $("pmTmpl");
  if (sel) sel.innerHTML = '<option value="">📝 상용구 넣기…</option>'
    + MAIL_TMPL.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
  renderTmplManage();
}
function renderTmplManage() {
  const box = $("tmplList"); if (!box) return;
  box.innerHTML = MAIL_TMPL.length ? MAIL_TMPL.map(t => `
    <div style="display:flex; align-items:center; gap:8px; padding:6px 8px; border-bottom:1px solid var(--line-soft); font-size:12.5px;">
      <span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(t.name)}</span>
      <button class="btn ghost sm" data-tmpldel="${t.id}" style="color:var(--crit)">삭제</button>
    </div>`).join("")
    : '<div class="auto" style="padding:8px; font-size:12px;">저장된 상용구가 없습니다 — 메일 작성 화면에서 [💾 현재 본문 저장]으로 추가하세요</div>';
}
$("tmplList").addEventListener("click", async e => {
  const b = e.target.closest("[data-tmpldel]"); if (!b) return;
  if (!confirm("이 상용구를 삭제할까요?")) return;
  try { await api("/api/mailtemplates/" + b.dataset.tmpldel, { method: "DELETE" }); } catch (e2) { return; }
  await loadMailTemplates();
  toast("상용구를 삭제했습니다");
});
$("pmTmpl").addEventListener("change", e => {
  const t = MAIL_TMPL.find(x => x.id === +e.target.value);
  e.target.value = "";
  if (!t) return;
  $("pmMsg").focus();
  document.execCommand("insertHTML", false, t.body || "");   // 커서 위치에 삽입
});
$("pmTmplSave").onclick = async () => {
  const html = $("pmMsg").innerHTML.trim();
  if (!html) return toast("저장할 본문이 없습니다");
  const name = prompt("상용구 이름을 입력하세요 (예: 발주 인사말)");
  if (!name || !name.trim()) return;
  try {
    await api("/api/mailtemplates", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), body: html }) });
    await loadMailTemplates();
    toast("📝 상용구로 저장했습니다 — 다음부터 [상용구 넣기]로 불러올 수 있습니다");
  } catch (e) { /* api 토스트 */ }
};

/* ── 보낸 메일함 (내 설정 › 보낸 메일) ── */
const SENT = { items: [], cur: null };
async function loadSentMail() {
  let d;
  try { d = await api("/api/sentmail"); } catch (e) { return; }
  SENT.items = d.items || [];
  const isAdmin = ROLE === "admin";
  $("sentList").innerHTML = SENT.items.length ? SENT.items.map(m => `
    <div class="sentrow" data-sentid="${m.id}" style="padding:7px 10px; border-bottom:1px solid var(--line-soft); cursor:pointer; font-size:12.5px;">
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:700;">${esc(m.subject || "(제목 없음)")}</span>
        ${m.status === "failed" ? '<span class="chip warn">실패</span>' : '<span class="chip" style="background:var(--ok-soft);color:var(--ok);">발송</span>'}
      </div>
      <div class="auto" style="font-size:11px; margin-top:2px;">→ ${esc(m.to_addr || "")}${m.attach_names ? " · 📎" + esc(m.attach_names) : ""}</div>
      <div class="auto" style="font-size:10.5px;">${(m.at || "").slice(0, 16)}${isAdmin ? " · " + esc(m.username) : ""}${m.po_id ? " · 발주 #" + m.po_id : ""}</div>
    </div>`).join("")
    : '<div class="auto" style="padding:12px;">보낸 메일이 아직 없습니다</div>';
}
$("sentList").addEventListener("click", async e => {
  const r = e.target.closest("[data-sentid]"); if (!r) return;
  let m;
  try { m = await api("/api/sentmail/" + r.dataset.sentid); } catch (e2) { return; }
  SENT.cur = m;
  $("sentViewMeta").innerHTML = `<b>제목</b> ${esc(m.subject || "(없음)")}<br>`
    + `<b>받는사람</b> ${esc(m.to_addr || "")}${m.cc ? ` · <b>참조</b> ${esc(m.cc)}` : ""}<br>`
    + `<b>보낸시각</b> ${(m.at || "").slice(0, 16)}${m.status === "failed" ? ` · <span style="color:var(--crit)">실패: ${esc(m.error || "")}</span>` : ""}`
    + `${m.attach_names ? `<br><b>원본 첨부</b> 📎 ${esc(m.attach_names)} <span class="auto">(재발송에는 포함되지 않습니다)</span>` : ""}`;
  $("sentViewBody").innerHTML = m.body_html || "<span class='auto'>본문 없음</span>";
  $("sentViewOverlay").classList.add("on");
});
$("sentResend").onclick = async () => {
  if (!SENT.cur) return;
  if (!confirm(`이 메일을 같은 받는사람에게 다시 보낼까요?\n\n받는사람: ${SENT.cur.to_addr}\n제목: ${SENT.cur.subject}\n\n(원본 첨부는 포함되지 않습니다)`)) return;
  $("sentResend").disabled = true; $("sentResend").textContent = "보내는 중…";
  try {
    await api("/api/sentmail/" + SENT.cur.id + "/resend", { method: "POST" });
    toast("↪ 재발송했습니다");
    $("sentViewOverlay").classList.remove("on");
    loadSentMail();
  } catch (e) { /* api 토스트 */ }
  finally { $("sentResend").disabled = false; $("sentResend").textContent = "↪ 재발송"; }
};
async function doLkSearch() {
  const q = $("lkSearch").value.trim();
  if (!q) return toast("제품명을 입력하세요");
  const frm = $("lkFrom").value, to = $("lkTo").value;
  if (frm && to && frm > to) return toast("시작일이 종료일보다 늦습니다");
  const d = await api(`/api/search?q=${encodeURIComponent(q)}&frm=${frm}&to=${to}`);
  if (!d.products.length) { $("lkSearchOut").innerHTML = '<div class="auto">검색 결과 없음</div>'; return; }
  const label = frm || to
    ? `${frm || "처음"} ~ ${to || "오늘"} · ${d.history.length}건`
    : `최근 ${d.history.length}건`;
  const tp = d.history.reduce((s, h) => s + h.prod, 0);
  const ts = d.history.reduce((s, h) => s + h.ship, 0);
  $("lkSearchOut").innerHTML = `
    <div style="font-size:12px; font-weight:700; margin-bottom:6px; display:flex; align-items:center; gap:6px;">${esc(d.products[0].name)}
      <span style="font-weight:500;color:var(--muted)">${label}</span>
      <button class="btn ghost sm" style="margin-left:auto" onclick="lkCsv('${esc(d.products[0].name)}')" title="검색 결과를 CSV(엑셀)로 저장">📄 CSV</button></div>
    <div class="tbl-wrap" style="max-height:340px; overflow-y:auto;"><table id="lkResTbl">
    <thead><tr><th>날짜</th><th class="r">생산</th><th class="r">출고</th></tr></thead>
    <tbody class="num">${d.history.map(h => `<tr style="cursor:pointer" onclick="lkPick('${h.date}')">
      <td>${h.date.slice(2)}</td><td class="r">${h.prod ? NF(h.prod) : "·"}</td>
      <td class="r">${h.ship ? NF(h.ship) : "·"}</td></tr>`).join("")
      || '<tr><td colspan="3" class="auto">이 기간 기록 없음</td></tr>'}</tbody>
    ${d.history.length ? `<tfoot><tr style="font-weight:700; background:var(--bg);">
      <td>합계</td><td class="r num">${NF(tp)}</td><td class="r num">${NF(ts)}</td></tr></tfoot>` : ""}
    </table></div>`;
}
window.lkCsv = (label) => {
  const t = $("lkResTbl");
  if (!t) return toast("내보낼 검색 결과가 없습니다");
  tableToCsv(t.tHead, t.tBodies[0], csvName("기록조회", label));
};
// [전체] — 제품명 없이 기간 내 모든 제품의 생산·출고 기록
async function doLkSearchAll() {
  const frm = $("lkFrom").value, to = $("lkTo").value;
  if (frm && to && frm > to) return toast("시작일이 종료일보다 늦습니다");
  const d = await api(`/api/searchall?frm=${frm}&to=${to}`);
  const label = frm || to ? `${frm || "처음"} ~ ${to || "오늘"} · ${d.rows.length}건` : `최근 ${d.rows.length}건`;
  const tp = d.rows.reduce((s, h) => s + h.prod, 0), ts = d.rows.reduce((s, h) => s + h.ship, 0);
  $("lkSearchOut").innerHTML = `
    <div style="font-size:12px; font-weight:700; margin-bottom:6px; display:flex; align-items:center; gap:6px;">전체 기록
      <span style="font-weight:500;color:var(--muted)">${label}</span>
      <button class="btn ghost sm" style="margin-left:auto" onclick="lkCsv('전체기록')" title="검색 결과를 CSV(엑셀)로 저장">📄 CSV</button></div>
    <div class="tbl-wrap" style="max-height:340px; overflow-y:auto;"><table id="lkResTbl">
    <thead><tr><th>날짜</th><th>제품</th><th class="r">생산</th><th class="r">출고</th></tr></thead>
    <tbody class="num">${d.rows.map(h => `<tr style="cursor:pointer" onclick="lkPick('${h.date}')">
      <td>${h.date.slice(2)}</td><td>${esc(h.name)}</td><td class="r">${h.prod ? NF(h.prod) : "·"}</td>
      <td class="r">${h.ship ? NF(h.ship) : "·"}</td></tr>`).join("")
      || '<tr><td colspan="4" class="auto">이 기간 기록 없음</td></tr>'}</tbody>
    ${d.rows.length ? `<tfoot><tr style="font-weight:700; background:var(--bg);">
      <td>합계</td><td></td><td class="r num">${NF(tp)}</td><td class="r num">${NF(ts)}</td></tr></tfoot>` : ""}
    </table></div>`;
}
$("lkSearch").addEventListener("keydown", e => { if (e.key === "Enter") doLkSearch(); });
$("lkGo").onclick = doLkSearch;
$("lkAll").onclick = doLkSearchAll;
$("lkFrom").addEventListener("change", () => { if ($("lkSearch").value.trim()) doLkSearch(); });
$("lkTo").addEventListener("change", () => { if ($("lkSearch").value.trim()) doLkSearch(); });
window.lkPick = (date) => { lkCal.ym = date.slice(0, 7); lkCal.sel = date; lkCal.render(); loadLookup(date); };

/* ══ 분석 (수불부 대시보드 이식) ═══ */
const ANA = { raw: null, dates: [], P: {}, S: {}, stock: {}, from: null, to: null,
  agg: "d", metric: "stock", prods: [], deadThr: 7, trendSel: -1 };
const PALETTE = ["#121212", "#C2372C", "#3E7A50", "#C4841D", "#4A5FA5", "#8E44AD", "#0E7490", "#6E6A63"];

async function loadAna() {
  if (!ANA.raw) {
    const raw = await api("/api/analytics");
    ANA.raw = raw;
    const ds = new Set();
    raw.prod.forEach(r => ds.add(r.date)); raw.ship.forEach(r => ds.add(r.date));
    (raw.disp || []).forEach(r => ds.add(r.date));   // 폐기만 있는 날도 재고 계산에 포함
    ANA.dates = [...ds].sort();
    raw.prod.forEach(r => { (ANA.P[r.pid] = ANA.P[r.pid] || {})[r.date] = r.p; });
    raw.ship.forEach(r => { (ANA.S[r.pid] = ANA.S[r.pid] || {})[r.date] = r.s; });
    ANA.D = {};
    (raw.disp || []).forEach(r => { (ANA.D[r.pid] = ANA.D[r.pid] || {})[r.date] = r.q; });
    ANA.DF = {};   // 불량: pid → date → qty
    (raw.defect || []).forEach(r => { (ANA.DF[r.pid] = ANA.DF[r.pid] || {})[r.date] = r.d; });
    raw.products.forEach(p => {
      let acc = p.opening;
      ANA.stock[p.id] = ANA.dates.map(d => {
        acc += (ANA.P[p.id]?.[d] || 0) - (ANA.S[p.id]?.[d] || 0) - (ANA.D[p.id]?.[d] || 0); return acc; });
    });
    ANA.from = ANA.dates[0]; ANA.to = ANA.dates[ANA.dates.length - 1];
    $("anaFrom").value = ANA.from; $("anaTo").value = ANA.to;
  }
  renderAna();
  loadCosts();   // 원가·수익성 (admin — 기간과 무관, 1회 캐시)
}

function anaRange() {
  const i0 = ANA.dates.findIndex(d => d >= ANA.from);
  let i1 = ANA.dates.length - 1;
  for (let i = ANA.dates.length - 1; i >= 0; i--) if (ANA.dates[i] <= ANA.to) { i1 = i; break; }
  return [Math.max(i0, 0), i1];
}
function bucketKey(d) {
  if (ANA.agg === "d") return d;
  if (ANA.agg === "m") return d.slice(0, 7);
  const dt = new Date(d + "T00:00:00");
  const mon = new Date(dt); mon.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
  return fmtISO(mon);
}
function bucketLabel(k) {
  if (ANA.agg === "d") return k.slice(5).replace("-", "/");
  if (ANA.agg === "m") return Number(k.slice(5)) + "월";
  return k.slice(5).replace("-", "/") + "주";
}

function renderAna() {
  const [i0, i1] = anaRange();
  const idxs = []; for (let i = i0; i <= i1; i++) idxs.push(i);
  const pids = ANA.raw.products.map(p => p.id);
  const dayProd = idxs.map(i => pids.reduce((s, id) => s + (ANA.P[id]?.[ANA.dates[i]] || 0), 0));
  const dayShip = idxs.map(i => pids.reduce((s, id) => s + (ANA.S[id]?.[ANA.dates[i]] || 0), 0));
  const dayStock = idxs.map(i => pids.reduce((s, id) => s + ANA.stock[id][i], 0));
  const dayTypes = idxs.map(i => pids.filter(id => (ANA.P[id]?.[ANA.dates[i]] || 0) > 0).length);

  // KPI
  const totP = dayProd.reduce((a, b) => a + b, 0), totS = dayShip.reduce((a, b) => a + b, 0);
  const endStock = dayStock[dayStock.length - 1] || 0;
  const oos = pids.filter(id => ANA.stock[id][i1] <= 0 &&
    (Object.keys(ANA.P[id] || {}).length || Object.keys(ANA.S[id] || {}).length)).length;
  let maxPi = 0; dayProd.forEach((v, i) => { if (v > dayProd[maxPi]) maxPi = i; });
  let maxTi = 0; dayTypes.forEach((v, i) => { if (v > dayTypes[maxTi]) maxTi = i; });
  const kpi = (l, v, s) => `<div class="kpi"><div class="lbl">${l}</div>
    <div class="val num" style="font-size:20px">${v}</div><div class="delta num">${s || ""}</div></div>`;
  $("anaKpis").innerHTML =
    kpi("기간 생산량", NF(totP), `${idxs.length}일 기록`) +
    kpi("기간 출고량", NF(totS)) +
    kpi("기말 재고량", NF(endStock), ANA.dates[i1]) +
    kpi("결품", oos + "종", "기말 재고 ≤ 0") +
    kpi("일 최대 생산", NF(dayProd[maxPi] || 0), ANA.dates[i0 + maxPi]) +
    kpi("최다 품목 생산일", (dayTypes[maxTi] || 0) + "종", ANA.dates[i0 + maxTi]);

  // 추이 (집계 버킷)
  const bk = [], bmap = {};
  idxs.forEach((gi, k) => {
    const key = bucketKey(ANA.dates[gi]);
    if (!(key in bmap)) { bmap[key] = bk.length; bk.push({ key, p: 0, s: 0, st: 0, last: gi }); }
    const b = bk[bmap[key]];
    b.p += dayProd[k]; b.s += dayShip[k]; b.st = dayStock[k]; b.last = gi;
  });
  lineChart($("anaTrend"), {
    labels: bk.map(b => bucketLabel(b.key)),
    series: [
      { name: "재고", color: "#C2372C", values: bk.map(b => b.st), dash: "5 3" },
      { name: "출고", color: "#B0ADA6", values: bk.map(b => b.s) },
      { name: "생산", color: "#121212", values: bk.map(b => b.p), fill: "rgba(18,18,18,.05)" },
    ],
    zoom: true,
    onClick: i => { $("anaTrendD").innerHTML =
      `<b>${bk[i].key}</b> — 생산 <b>${NF(bk[i].p)}개</b> · 출고 <b>${NF(bk[i].s)}개</b> · 재고 <b>${NF(bk[i].st)}개</b>`; },
  });

  // 요일별 평균 (일별 데이터 기준)
  const dowSum = Array.from({ length: 7 }, () => ({ p: 0, s: 0, n: 0 }));
  idxs.forEach((gi, k) => {
    const w = new Date(ANA.dates[gi] + "T00:00:00").getDay();
    dowSum[w].p += dayProd[k]; dowSum[w].s += dayShip[k]; dowSum[w].n++;
  });
  drawDow($("anaDow"), dowSum);

  // 월별 집계
  const mm = {}; const morder = [];
  idxs.forEach((gi, k) => {
    const key = ANA.dates[gi].slice(0, 7);
    if (!(key in mm)) { mm[key] = { p: 0, s: 0, st: 0 }; morder.push(key); }
    mm[key].p += dayProd[k]; mm[key].s += dayShip[k]; mm[key].st = dayStock[k];
  });
  $("anaMonthly").innerHTML = morder.map(k => `<tr><td><b>${k}</b></td>
    <td class="r">${NF(mm[k].p)}</td><td class="r">${NF(mm[k].s)}</td><td class="r">${NF(mm[k].st)}</td></tr>`).join("")
    || `<tr><td colspan="4" class="auto">데이터 없음</td></tr>`;

  renderAnaTop(idxs);
  renderAnaDefect(idxs);
  renderRotation(idxs, i1);
}

/* 제품 TOP — 선택 기간 생산/출고 상위 10 (가로 막대 랭킹) */
function renderAnaTop(idxs) {
  const key = ANA.topMode || "prod";
  const src = key === "prod" ? ANA.P : ANA.S;
  const rows = ANA.raw.products.map(p => ({
    p, sum: idxs.reduce((s, gi) => s + (src[p.id]?.[ANA.dates[gi]] || 0), 0),
  })).filter(r => r.sum > 0).sort((a, b) => b.sum - a.sum).slice(0, 10);
  const max = rows.length ? rows[0].sum : 1;
  const medals = ["🥇", "🥈", "🥉"];
  $("anaTop").innerHTML = rows.length ? rows.map((r, i) => `
    <div class="rank-row">
      <span class="rk ${i < 3 ? "top" : ""}">${medals[i] || (i + 1)}</span>
      <div style="flex:1; min-width:0">
        <div class="rname">${esc(r.p.name)}</div>
        <div class="rbar" style="width:${Math.max(6, Math.round(r.sum / max * 100))}%"></div>
      </div>
      <span class="rqty num">${NF(r.sum)}개</span>
    </div>`).join("")
    : `<div class="auto">기간 내 ${key === "prod" ? "생산" : "출고"} 기록이 없습니다</div>`;
}
$("anaTopTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-top]"); if (!b) return;
  document.querySelectorAll("#anaTopTabs button").forEach(x => x.classList.toggle("on", x === b));
  ANA.topMode = b.dataset.top;
  renderAna();
});

/* 불량 분석 — 기간 불량량·불량률 + 사유별 집계 */
function renderAnaDefect(idxs) {
  const from = ANA.dates[idxs[0]], to = ANA.dates[idxs[idxs.length - 1]] || from;
  const pids = ANA.raw.products.map(p => p.id);
  const totProd = idxs.reduce((s, gi) => s + pids.reduce((s2, id) => s2 + (ANA.P[id]?.[ANA.dates[gi]] || 0), 0), 0);
  const totDef = idxs.reduce((s, gi) => s + pids.reduce((s2, id) => s2 + (ANA.DF[id]?.[ANA.dates[gi]] || 0), 0), 0);
  const rate = totProd > 0 ? (totDef / totProd * 100) : 0;
  $("anaDefKpi").innerHTML = [
    ["🚫 기간 불량", NF(totDef) + "개", totDef > 0 ? "var(--crit)" : ""],
    ["📉 불량률", rate.toFixed(2) + "%", rate > 1 ? "var(--crit)" : ""],
    ["🍩 기간 생산", NF(totProd) + "개", ""],
  ].map(([t, v, c]) => `<span class="pchip num" style="${c ? "color:" + c + "; border-color:" + c : ""}">${t} <b style="margin-left:4px">${v}</b></span>`).join("");
  // 사유별 집계 (기간 필터)
  const byReason = {};
  (ANA.raw.reasons || []).forEach(r => {
    if (r.date < from || r.date > to) return;
    byReason[r.reason] = (byReason[r.reason] || 0) + r.q;
  });
  const list = Object.entries(byReason).sort((a, b) => b[1] - a[1]);
  const tot = list.reduce((s, [, q]) => s + q, 0) || 1;
  $("anaDefReasons").innerHTML = list.length ? list.map(([reason, q]) => `<tr>
      <td>${reason === "사유 미입력" ? '<span class="auto">사유 미입력</span>' : "🏷 " + esc(reason)}</td>
      <td class="r">${NF(q)}</td>
      <td class="r">${Math.round(q / tot * 100)}%</td></tr>`).join("")
    : '<tr><td colspan="3" class="auto">기간 내 불량 기록이 없습니다 — 일일 입력의 불량 수량·사유가 여기 집계됩니다</td></tr>';
}
$("anaRotCsv").onclick = () => tableToCsv($("anaRotHead"), $("anaRotation"),
  csvName("재고회전", `${ANA.from}_${ANA.to}`));

/* 원가·수익성 (admin) — 배합비×자재단가 + 개당 노무비. 제품 클릭 = 자재별 구성 */
let COSTS = null;
async function loadCosts() {
  if (!canM("cost")) { $("anaCostCard").style.display = "none"; return; }
  $("anaCostCard").style.display = "";
  if (!COSTS) COSTS = await api("/api/costs");
  const d = COSTS;
  $("anaCostSub").textContent = `자재비 = 배합비 × 실입고 단가(없으면 기준 단가) · 노무비 배분: 최근 30일 ₩${NF(d.labor_total)} ÷ 양품 ${NF(d.good_total)}개 = 개당 ₩${NF(d.labor_rate)} (생산 수량 비례)`;
  // 신뢰도 경고: 단가 미입력 자재가 있으면 원가가 실제보다 낮게 계산됨
  const missTotal = d.rows.reduce((s, r) => s + r.missing, 0);
  $("anaCostWarn").innerHTML = (missTotal || d.no_bom)
    ? `<div class="mh-wrap" style="margin-bottom:10px;">📋 ${missTotal ? `<b>단가 미입력 자재 사용 ${NF(missTotal)}건</b> — 해당 제품 원가는 실제보다 낮게 계산됩니다 (기준정보 › 원/부재료에서 단가 입력)` : ""}
       ${d.no_bom ? ` · 배합비 없는 제품 ${d.no_bom}종은 제외` : ""}</div>` : "";
  const rows2 = [...d.rows].sort((a, b) => {
    const am = a.sell > 0 ? (a.sell - a.mat_cost - d.labor_rate) / a.sell : 9e9;
    const bm = b.sell > 0 ? (b.sell - b.mat_cost - d.labor_rate) / b.sell : 9e9;
    return am - bm;   // 마진율 낮은(문제) 제품부터 · 판매가 미입력은 뒤로
  });
  $("anaCostBody").innerHTML = rows2.map(r => {
    const cost = r.mat_cost + d.labor_rate;
    const margin = r.sell > 0 ? r.sell - cost : null;
    const rate = r.sell > 0 ? margin / r.sell * 100 : null;
    const color = rate == null ? "" : rate < 0 ? "var(--crit)" : rate < 20 ? "#B45309" : "var(--ok)";
    const std = r.mat_std != null ? r.mat_std : r.mat_cost, act = r.mat_act != null ? r.mat_act : r.mat_cost;
    const diff = act - std;   // 실제 − 표준 (양수 = 실입고가가 기준보다 비쌈 → 원가 상승)
    const dpct = std > 0 ? diff / std * 100 : null;
    const dcol = Math.abs(diff) < 0.5 ? "var(--muted)" : diff > 0 ? "var(--crit)" : "var(--ok)";
    return `<tr>
      <td><button class="uselink" data-cost="${r.id}" style="display:inline-flex; align-items:center; gap:7px;">
        ${r.image ? `<img src="/image/${encodeURIComponent(r.image)}" style="width:26px; height:26px; object-fit:cover; border-radius:5px; border:1px solid var(--line)">` : ""}
        <b>${esc(r.name)}</b></button>
        ${r.missing ? `<span class="chip warn" title="단가 미입력 자재 ${r.missing}종 — 원가가 실제보다 낮음">단가 ${r.missing}종 빠짐</span>` : ""}</td>
      <td class="r">${r.sell > 0 ? NF(r.sell) : '<span class="auto">미입력</span>'}</td>
      <td class="r auto">${NF(Math.round(std * 10) / 10)}</td>
      <td class="r">${NF(Math.round(act * 10) / 10)}</td>
      <td class="r" style="color:${dcol}; font-weight:700" title="실제 − 표준">${Math.abs(diff) < 0.5 ? "—" : (diff > 0 ? "+" : "") + NF(Math.round(diff * 10) / 10) + (dpct != null ? ` (${diff > 0 ? "+" : ""}${dpct.toFixed(1)}%)` : "")}</td>
      <td class="r">${NF(d.labor_rate)}</td>
      <td class="r" style="font-weight:700">${NF(Math.round(cost * 10) / 10)}</td>
      <td class="r" style="color:${color}">${margin == null ? "—" : NF(Math.round(margin * 10) / 10)}</td>
      <td class="r" style="color:${color}; font-weight:800">${rate == null ? "—" : rate.toFixed(1) + "%"}</td></tr>`;
  }).join("") || '<tr><td colspan="9" class="auto">배합비가 등록된 제품이 없습니다</td></tr>';
}
$("anaCostBody").addEventListener("click", e => {
  const b = e.target.closest("[data-cost]"); if (!b || !COSTS) return;
  const r = COSTS.rows.find(x => x.id === +b.dataset.cost); if (!r) return;
  $("costTitle").textContent = `${r.name} — 원가 구성`;
  const cost = r.mat_cost + COSTS.labor_rate;
  $("costHint").textContent = `판매가 ${r.sell > 0 ? "₩" + NF(r.sell) : "미입력"} · 원가 ₩${NF(Math.round(cost * 10) / 10)}`
    + (r.sell > 0 ? ` · 마진 ₩${NF(Math.round((r.sell - cost) * 10) / 10)}` : "");
  $("costBody").innerHTML = r.detail.map(m => {
    const sp = m.std_price != null ? m.std_price : m.price, ap = m.act_price != null ? m.act_price : m.price;
    const up = m.src === "실입고" && sp > 0 && Math.abs(ap - sp) >= 0.5;   // 실입고가 기준과 다름
    return `<tr ${ap <= 0 ? 'style="color:var(--warn)"' : ""}>
      <td>${esc(m.name)}${ap <= 0 ? ' <span class="chip warn">단가 미입력</span>'
        : m.src === "기준" ? ' <span class="chip" title="실입고 단가 기록이 없어 기준 단가로 계산">기준</span>' : ""}</td>
      <td class="r">${NF(m.qty)} ${esc(m.unit)}</td>
      <td class="r auto">${sp > 0 ? NF(sp) : "—"}</td>
      <td class="r" ${up ? `style="color:${ap > sp ? "var(--crit)" : "var(--ok)"}; font-weight:700"` : ""}>${ap > 0 ? NF(ap) : "—"}</td>
      <td class="r">${m.cost > 0 ? NF(m.cost) : "—"}</td></tr>`;
  }).join("")
    + `<tr style="font-weight:700; background:var(--bg)"><td>표준 자재비 (기준단가)</td><td></td><td></td><td></td><td class="r">${NF(Math.round((r.mat_std != null ? r.mat_std : r.mat_cost) * 10) / 10)}</td></tr>
       <tr style="font-weight:700; background:var(--bg)"><td>실제 자재비 (실입고단가)</td><td></td><td></td><td></td><td class="r">${NF(Math.round(r.mat_cost * 10) / 10)}</td></tr>
       <tr style="font-weight:700"><td>노무비 (개당 배분)</td><td></td><td></td><td></td><td class="r">${NF(COSTS.labor_rate)}</td></tr>
       <tr style="font-weight:800; background:var(--bg)"><td>원가 합계 (실제)</td><td></td><td></td><td></td><td class="r">${NF(Math.round(cost * 10) / 10)}</td></tr>`;
  $("costOverlay").classList.add("on");
});
window.closeCost = () => $("costOverlay").classList.remove("on");
$("anaCostCsv").onclick = () => tableToCsv($("anaCostHead"), $("anaCostBody"), csvName("원가수익성", todayISO()));

function drawDow(el, dowSum) {
  const avg = dowSum.map(d => ({ p: d.n ? d.p / d.n : 0, s: d.n ? d.s / d.n : 0 }));
  mkChart(el, {
    type: "bar",
    data: { labels: DOW.map(d => d + "요일"), datasets: [
      { label: "평균 생산", data: avg.map(a => Math.round(a.p)),
        backgroundColor: "#121212", borderRadius: 4, maxBarThickness: 22 },
      { label: "평균 출고", data: avg.map(a => Math.round(a.s)),
        backgroundColor: "#B0ADA6", borderRadius: 4, maxBarThickness: 22 },
    ]},
    options: baseOptions({}, 2),
  });
}

function renderRotation(idxs, i1) {
  const days = idxs.length || 1;
  const rows = ANA.raw.products.map(p => {
    const cur = ANA.stock[p.id][i1];
    const prodSum = idxs.reduce((s, gi) => s + (ANA.P[p.id]?.[ANA.dates[gi]] || 0), 0);
    const shipSum = idxs.reduce((s, gi) => s + (ANA.S[p.id]?.[ANA.dates[gi]] || 0), 0);
    const hasAct = Object.keys(ANA.P[p.id] || {}).length || Object.keys(ANA.S[p.id] || {}).length;
    if (!hasAct) return null;
    const avg = shipSum / days;
    const doi = avg > 0 ? cur / avg : (cur > 0 ? Infinity : 0);
    const shipDates = Object.entries(ANA.S[p.id] || {}).filter(([, v]) => v > 0).map(([d]) => d).sort();
    const lastShip = shipDates[shipDates.length - 1] || null;
    const elapsed = lastShip ? Math.round((new Date(ANA.to) - new Date(lastShip)) / 86400000) : null;
    return { p, cur, prodSum, shipSum, avg, doi, lastShip, elapsed };
  }).filter(Boolean).filter(r => r.cur > 0 || r.shipSum > 0)
    .sort((a, b) => (b.doi === Infinity ? 1e15 : b.doi) - (a.doi === Infinity ? 1e15 : a.doi));
  $("anaRotation").innerHTML = rows.map(r => {
    const dead = r.cur > 0 && (r.elapsed == null || r.elapsed >= ANA.deadThr);
    return `<tr ${dead ? 'style="color:var(--crit)"' : ""}>
      <td><button class="uselink" data-pdetail="${r.p.id}">${esc(r.p.name)}</button></td>
      <td class="r">${NF(r.cur)}</td><td class="r">${NF(r.prodSum)}</td><td class="r">${NF(r.shipSum)}</td>
      <td class="r">${NF(Math.round(r.avg))}</td>
      <td class="r">${r.doi === Infinity ? "∞" : NF(Math.round(r.doi * 10) / 10) + "일"}</td>
      <td class="r">${r.lastShip || "없음"}</td>
      <td class="r">${r.elapsed == null ? "—" : r.elapsed + "일"}</td></tr>`;
  }).join("") || `<tr><td colspan="8" class="auto">데이터 없음</td></tr>`;
  applyRotFilter();
}
/* 재고회전 표 제품 검색 (표시 필터) */
function applyRotFilter() {
  const q = ($("anaRotFilter").value || "").trim().toLowerCase();
  document.querySelectorAll("#anaRotation tr").forEach(tr => {
    const name = tr.cells[0] ? tr.cells[0].textContent.toLowerCase() : "";
    tr.style.display = !q || name.includes(q) ? "" : "none";
  });
}
$("anaRotFilter").addEventListener("input", applyRotFilter);

/* 분석 이벤트 */
$("anaFrom").addEventListener("change", e => { ANA.from = e.target.value; renderAna(); });
$("anaTo").addEventListener("change", e => { ANA.to = e.target.value; renderAna(); });
$("anaAll").onclick = () => {
  ANA.from = ANA.dates[0]; ANA.to = ANA.dates[ANA.dates.length - 1];
  $("anaFrom").value = ANA.from; $("anaTo").value = ANA.to; renderAna();
};
$("anaAgg").addEventListener("click", e => {
  const b = e.target.closest("button[data-agg]"); if (!b) return;
  document.querySelectorAll("#anaAgg button").forEach(x => x.classList.toggle("on", x === b));
  ANA.agg = b.dataset.agg; renderAna();
});
$("anaDeadThr").addEventListener("change", e => { ANA.deadThr = +e.target.value; renderAna(); });
$("anaRotation").addEventListener("click", e => {
  const b = e.target.closest("[data-pdetail]"); if (!b) return;
  openAnaP(+b.dataset.pdetail);
});

/* 제품 상세 모달 */
function openAnaP(pid) {
  const _m = document.querySelector("#anaOverlay .modal");
  if (_m) _m.style.width = "780px";   // 제품 상세는 기본 폭 (자재 이력이 넓혔던 것 되돌림)
  const p = ANA.raw.products.find(x => x.id === pid);
  const [i0, i1] = anaRange();
  let tp = 0, ts = 0;
  for (let i = i0; i <= i1; i++) {
    tp += ANA.P[pid]?.[ANA.dates[i]] || 0;
    ts += ANA.S[pid]?.[ANA.dates[i]] || 0;
  }
  const acts = [];
  for (let i = i1; i >= 0 && acts.length < 12; i--) {
    const d = ANA.dates[i];
    const pr = ANA.P[pid]?.[d] || 0, sh = ANA.S[pid]?.[d] || 0;
    if (pr || sh) acts.push({ d, pr, sh, st: ANA.stock[pid][i] });
  }
  // 추이 버킷 (현재 기간·집계 단위)
  const bkP = [], bmapP = {};
  for (let i = i0; i <= i1; i++) {
    const key = bucketKey(ANA.dates[i]);
    if (!(key in bmapP)) { bmapP[key] = bkP.length; bkP.push({ key, p: 0, s: 0, st: 0 }); }
    const b = bkP[bmapP[key]];
    b.p += ANA.P[pid]?.[ANA.dates[i]] || 0;
    b.s += ANA.S[pid]?.[ANA.dates[i]] || 0;
    b.st = ANA.stock[pid][i];
  }
  $("anaPTitle").textContent = p.name;
  $("anaPHint").textContent = `${p.category || "카테고리 미지정"} · 기간 ${ANA.from} ~ ${ANA.to}`;
  $("anaPBody").innerHTML = `
    <div class="kpis" style="grid-template-columns:repeat(3,1fr); margin-bottom:12px;">
      <div class="kpi"><div class="lbl">기간 생산</div><div class="val num" style="font-size:19px">${NF(tp)}</div></div>
      <div class="kpi"><div class="lbl">기간 출고</div><div class="val num" style="font-size:19px">${NF(ts)}</div></div>
      <div class="kpi"><div class="lbl">현재고</div><div class="val num" style="font-size:19px">${NF(ANA.stock[pid][i1])}</div></div>
    </div>
    <div style="font-size:12px; font-weight:800; color:var(--muted); margin-bottom:4px;">추이</div>
    <div class="legend" style="margin-bottom:4px;">
      <span><i style="background:#121212"></i>생산</span>
      <span><i style="background:#B0ADA6"></i>출고</span>
      <span><i style="background:#C2372C"></i>재고</span>
    </div>
    <div class="chartbox" style="height:200px"><canvas id="anaPChart"></canvas></div>
    <div style="font-size:12px; font-weight:800; color:var(--muted); margin-bottom:6px;">최근 활동 12건</div>
    <div class="tbl-wrap"><table>
      <thead><tr><th>날짜</th><th class="r">생산</th><th class="r">출고</th><th class="r">재고</th></tr></thead>
      <tbody class="num">${acts.map(a => `<tr><td>${a.d}</td>
        <td class="r">${a.pr ? "+" + NF(a.pr) : "·"}</td>
        <td class="r">${a.sh ? "−" + NF(a.sh) : "·"}</td>
        <td class="r">${NF(a.st)}</td></tr>`).join("")}</tbody>
    </table></div>`;
  lineChart($("anaPChart"), {
    labels: bkP.map(b => bucketLabel(b.key)),
    series: [
      { color: "#C2372C", values: bkP.map(b => b.st), dash: "5 3" },
      { color: "#B0ADA6", values: bkP.map(b => b.s) },
      { color: "#121212", values: bkP.map(b => b.p), fill: "rgba(18,18,18,.05)" },
    ],
    tipHtml: i => `<span class="tt">${bkP[i].key}</span>생산 <b>${NF(bkP[i].p)}</b><br>출고 <b>${NF(bkP[i].s)}</b><br>재고 <b>${NF(bkP[i].st)}</b>`,
  });
  $("anaOverlay").classList.add("on");
}
window.closeAnaP = () => $("anaOverlay").classList.remove("on");

/* 제품 이력 팝업 (기준정보 제품명 클릭): 생산일자별 현재고 LOT + 최근 생산/출고 */
async function openProdHistory(pid) {
  const _m = document.querySelector("#anaOverlay .modal");
  if (_m) _m.style.width = "min(1180px, 96vw)";   // 2단(좌 최근 생산·출고 · 우 LOT)
  const d = await api("/api/prodhistory/" + pid);
  $("anaPTitle").textContent = d.name;
  $("anaPHint").textContent =
    `${d.category || "—"}${d.spec ? " · " + esc(d.spec) : ""} · 현재고 ${NF(d.stock)}` +
    ` · 마지막 생산 ${d.last_prod || "기록 없음"} · 마지막 출고 ${d.last_ship || "기록 없음"}` +
    ` · 누적 생산 ${NF(d.total_prod)} / 누적 출고 ${NF(d.total_ship)}`;
  const now = Date.now();
  const canLot = canLotManage();
  const lotRows = d.lots.map(l => {
    const days = l.made ? Math.floor((now - new Date(l.made).getTime()) / 864e5) : null;
    const dleft = l.expiry ? Math.ceil((new Date(l.expiry).getTime() - now) / 864e5) : null;
    const expCell = l.planned
      ? `<span>${l.expiry || "—"}</span> <span class="auto" style="font-size:10.5px">(생산실적 분할)</span>`
      : canLot
      ? `<input class="mini-input datepick" type="text" readonly placeholder="📅 소비기한" data-plexp data-pid="${pid}" data-made="${esc(l.made)}"
           value="${esc(l.expiry || "")}" style="width:135px" title="이 LOT(생산일)의 소비기한 — 생산일마다 다르게 지정 가능">`
        + (dleft != null ? ` <span class="num" style="${dleft < 0 ? "color:var(--crit); font-weight:700" : dleft <= 7 ? "color:#B45309; font-weight:700" : ""}">${dleft >= 0 ? "D-" + dleft : "만료 +" + (-dleft) + "일"}</span>` : "")
      : `<span class="auto" ${dleft != null && dleft < 0 ? 'style="color:var(--crit); font-weight:700"' : ""}>${l.expiry
          ? l.expiry + (dleft != null ? ` (${dleft >= 0 ? "D-" + dleft : "만료 " + (-dleft) + "일"})` : "")
          : "—"}</span>`;
    return `<tr>
      <td>${l.made || "생산일 미상 (이월)"}</td>
      <td class="r" style="font-weight:700">${NF(l.qty)}</td>
      <td class="r">${days != null ? days + "일" : "—"}</td>
      <td>${expCell}</td></tr>`;
  }).join("") || '<tr><td colspan="4" class="auto">재고 LOT 없음</td></tr>';
  const lotTotal = d.lots.reduce((s, l) => s + l.qty, 0);
  const totalRow = d.lots.length ? `<tr style="font-weight:800; background:var(--bg);">
      <td>합계 (전체 수량)</td><td class="r">${NF(Math.round(lotTotal * 1000) / 1000)}</td>
      <td></td><td class="auto" style="font-weight:400">LOT ${d.lots.length}개</td></tr>` : "";
  const canEdit = ROLE !== "guest";
  const imgBlock = `<div style="display:flex; gap:14px; align-items:flex-start; margin-bottom:14px;">
    <div style="flex:none; width:120px; height:120px; border:1px solid var(--line); border-radius:10px; overflow:hidden; display:flex; align-items:center; justify-content:center; background:var(--bg);">
      ${d.image ? `<img src="/image/${encodeURIComponent(d.image)}?t=${now}" style="max-width:100%; max-height:100%; object-fit:contain;">` : '<span class="auto" style="font-size:11px">이미지 없음</span>'}
    </div>
    ${canEdit ? `<div style="display:flex; flex-direction:column; gap:6px;">
      <button class="btn sm" id="prodImgBtn">📷 이미지 ${d.image ? "변경" : "추가"}</button>
      ${d.image ? `<button class="btn ghost sm" id="prodImgDel" style="color:var(--crit)">이미지 삭제</button>` : ""}
      <span class="auto" style="font-size:11px; max-width:150px; line-height:1.5;">png·jpg·webp·gif (8MB↓)<br>Image 폴더에 제품명으로 저장</span>
    </div>` : ""}
  </div>`;
  const recentSec = `
    <h3 style="font-size:12.5px; margin:2px 0 6px;">🏭 최근 생산·출고 (${d.recent.length}일)</h3>
    <div class="tbl-wrap"><table style="width:100%;">
      <thead><tr><th>날짜</th><th class="r">생산</th><th class="r">출고</th><th>출고처</th></tr></thead>
      <tbody class="num">${d.recent.map(r => `<tr ${r.prod > 0 ? 'style="background:var(--ok-soft)"' : ""}>
        <td style="white-space:nowrap;">${r.date}</td>
        <td class="r" ${r.prod > 0 ? 'style="color:var(--ok); font-weight:700"' : ""}>${r.prod ? "+" + NF(r.prod) : "·"}</td>
        <td class="r">${r.ship ? NF(r.ship) : "·"}</td>
        <td class="auto" style="font-size:11.5px; white-space:normal; word-break:keep-all;">${r.ship ? esc(r.partners || "거래처 미상") : ""}</td></tr>`).join("")
        || '<tr><td colspan="4" class="auto">기록 없음</td></tr>'}</tbody></table></div>`;
  const lotSec = `
    <h3 style="font-size:12.5px; margin:2px 0 6px;">📦 생산일자별 현재고 (LOT)</h3>
    <div class="tbl-wrap"><table style="width:100%;">
      <thead><tr><th>생산일자</th><th class="r">수량</th><th class="r">보관일수</th><th>소비기한</th></tr></thead>
      <tbody class="num">${lotRows}${totalRow}</tbody></table></div>
    <p class="hint" style="margin:4px 0 12px;">${d.lot_base
      ? `수불부 LOT 스냅샷(${d.lot_base}) 기준 + 이후 생산·출고 반영 추정`
      : "생산·출고 기록 기반 추정"}${canLot ? " · 소비기한은 LOT(생산일)마다 개별 지정 — 비우면 " : " · "}${d.shelf_days ? `소비일 ${d.shelf_days}일 자동 계산` : "소비일 미등록 (제품 수정에서 입력하면 자동 계산)"}</p>`;
  $("anaPBody").innerHTML = `<div style="display:flex; gap:16px; align-items:stretch; flex-wrap:wrap; max-height:76vh;">
    <div style="flex:0 0 430px; min-width:300px; overflow-y:auto; overflow-x:hidden;">${imgBlock}${recentSec}</div>
    <div style="flex:1 1 auto; min-width:0; overflow:auto;">${lotSec}</div></div>`;
  // 이미지 버튼 연결
  prodImgPid = pid;
  const bImg = $("prodImgBtn");
  if (bImg) bImg.onclick = () => { $("prodImgInput").click(); };
  const bDel = $("prodImgDel");
  if (bDel) bDel.onclick = async () => {
    if (!confirm("이 제품 이미지를 삭제할까요?")) return;
    await api(`/api/product/${pid}/image`, { method: "DELETE" });
    toast("이미지 삭제됨");
    await reloadMaster("product");
    openProdHistory(pid);
    if (mTab === "product" && document.querySelector("#scr-items.on")) renderMasters();
  };
  $("anaOverlay").classList.add("on");
}
/* 거래처(판매처)명 클릭 → 그 거래처로 나간 출고 이력 팝업 (제품별 합계 + 날짜별 내역) */
async function openPartnerHistory(pid) {
  const d = await api("/api/partnerhistory/" + pid);
  const _m = document.querySelector("#anaOverlay .modal");
  if (_m) _m.style.width = "min(1080px, 96vw)";
  $("anaPTitle").textContent = d.name;
  $("anaPHint").textContent = `${d.type || "거래처"} · 총 출고 ${NF(Math.round(d.total))} · 출고 ${d.count}건`
    + (d.first ? ` · 기간 ${d.first} ~ ${d.last}` : " · 출고 기록 없음");
  const byProd = (d.by_product || []).map(p => `<tr>
      <td style="text-align:left; white-space:normal; word-break:keep-all;">${esc(p.product)}</td>
      <td class="r" style="font-weight:700;">${NF(Math.round(p.total))}</td>
      <td class="r auto">${p.cnt}건</td>
      <td class="auto" style="white-space:nowrap;">${esc(p.last || "")}</td></tr>`).join("")
    || '<tr><td colspan="4" class="auto">출고 기록 없음</td></tr>';
  const detail = (d.rows || []).map(r => `<tr>
      <td style="white-space:nowrap;">${esc(r.date)}</td>
      <td style="text-align:left; white-space:normal; word-break:keep-all;">${esc(r.product)}</td>
      <td class="r" style="font-weight:700;">${NF(Math.round(r.qty))}</td>
      <td class="auto" style="white-space:nowrap;">${r.made ? esc(r.made) : ""}${r.expiry ? ` <span style="color:#888;">→${esc(r.expiry)}</span>` : ""}</td></tr>`).join("")
    || '<tr><td colspan="4" class="auto">출고 기록 없음</td></tr>';
  $("anaPBody").innerHTML = `<div style="display:flex; gap:16px; align-items:stretch; flex-wrap:wrap; max-height:76vh;">
    <div style="flex:0 0 400px; min-width:280px; overflow-y:auto; overflow-x:hidden;">
      <h3 style="font-size:12.5px; margin:2px 0 6px;">📦 제품별 출고 합계</h3>
      <div class="tbl-wrap"><table style="width:100%;">
        <thead><tr><th style="text-align:left;">제품</th><th class="r">총 출고</th><th class="r">건수</th><th>최근</th></tr></thead>
        <tbody class="num">${byProd}</tbody></table></div>
    </div>
    <div style="flex:1 1 auto; min-width:0; overflow:auto;">
      <h3 style="font-size:12.5px; margin:2px 0 6px;">📋 날짜별 출고 내역 (${(d.rows || []).length}건)</h3>
      <div class="tbl-wrap"><table style="width:100%;">
        <thead><tr><th>날짜</th><th style="text-align:left;">제품</th><th class="r">수량</th><th>생산일 → 소비기한</th></tr></thead>
        <tbody class="num">${detail}</tbody></table></div>
    </div></div>`;
  $("anaOverlay").classList.add("on");
}
// 파일 선택 → base64로 업로드 (제품 이미지)
let prodImgPid = null;
$("prodImgInput").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f || !prodImgPid) return;
  if (f.size > 8 * 1024 * 1024) return toast("이미지는 8MB 이하만 가능합니다");
  const data = await new Promise((res, rej) => {
    const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f);
  });
  try {
    await api(`/api/product/${prodImgPid}/image`, { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data }) });
    toast("이미지가 저장되었습니다");
    const pid = prodImgPid;
    await reloadMaster("product");
    openProdHistory(pid);   // 팝업 새 이미지로 즉시 갱신
    if (mTab === "product" && document.querySelector("#scr-items.on")) renderMasters();
  } catch (err) { /* api()가 토스트 표시 */ }
});

// 제품 팝업의 LOT별 소비기한 인라인 저장 (LOT 관리 화면과 동일 API)
$("anaPBody").addEventListener("change", async e => {
  const inp = e.target.closest("[data-plexp]"); if (!inp) return;
  const pid = +inp.dataset.pid;
  await api("/api/lotexpiry", { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ product_id: pid, made: inp.dataset.made, expiry: inp.value }) });
  toast(inp.value ? `소비기한 ${inp.value} 저장됨` : "소비기한 제거됨 — 제품 소비일로 자동 계산");
  openProdHistory(pid);                                        // 팝업 D-day 갱신
  if (document.querySelector("#scr-lot.on")) loadLot();        // LOT 화면도 갱신
});

/* 자재 입·출고 이력 팝업 (기준정보 자재명 클릭) */
async function openMatHistory(mid) {
  const d = await api("/api/mathistory/" + mid);
  // 배합비 사용처 — 이 자재가 어느 제품 배합에 들어가 있는지 (교체 대상 파악용)
  let bomUse = [];
  try { bomUse = (await api("/api/bom")).filter(b => b.material_id === mid); } catch (e) { }
  // 단가 추이 — 발주 입고 때 입력한 실제 단가 (단가 열람 권한 없으면 조용히 생략)
  let priceD = null;
  try { priceD = await api("/api/matprice/" + mid); } catch (e) { }
  const pts = (priceD && priceD.points) || [];
  let priceSec = "";
  if (pts.length) {
    const last = pts[pts.length - 1], prev = pts.length > 1 ? pts[pts.length - 2] : null;
    const chg = prev && prev.price ? (last.price >= prev.price ? " · 직전 대비 ▲" : " · 직전 대비 ▼")
      + Math.abs((last.price - prev.price) / prev.price * 100).toFixed(1) + "%" : "";
    // 거래처별 단가 비교 — 소싱·협상용 (같은 자재를 여러 곳에서 살 때 어디가 싼지)
    const byPa = new Map();
    pts.forEach(p => {
      const k = p.partner || "미지정";
      if (!byPa.has(k)) byPa.set(k, []);
      byPa.get(k).push(p);
    });
    const paRows = [...byPa.entries()].map(([name, arr]) => {
      const prices = arr.map(x => x.price);
      const lastPt = arr[arr.length - 1];   // pts가 날짜순이라 그룹 내 마지막이 최신
      return { name, cnt: arr.length, last: lastPt.price, lastDate: lastPt.date,
        min: Math.min(...prices), avg: prices.reduce((s, v) => s + v, 0) / prices.length };
    });
    const cheapest = Math.min(...paRows.map(r => r.last));
    paRows.sort((a, b) => a.last - b.last);
    const paTable = byPa.size >= 1 ? `
      <table style="width:100%; margin-top:10px; font-size:11.5px;">
        <thead><tr style="color:var(--muted);"><th style="text-align:left;">거래처</th><th class="r">최근 단가</th><th class="r">평균</th><th class="r">최저</th><th class="r">건수</th><th style="text-align:right;">최근 발주</th></tr></thead>
        <tbody class="num">${paRows.map(r => `<tr>
          <td style="text-align:left; font-weight:700; white-space:normal; word-break:keep-all;">${esc(r.name)}${r.last === cheapest && byPa.size > 1 ? ' <span class="chip" style="background:var(--ok-soft); color:var(--ok);">최저가</span>' : ""}</td>
          <td class="r" style="font-weight:700;">${NF(r.last)}</td>
          <td class="r">${NF(Math.round(r.avg))}</td>
          <td class="r">${NF(r.min)}</td>
          <td class="r">${r.cnt}</td>
          <td class="auto" style="text-align:right;">${r.lastDate.slice(5)}</td></tr>`).join("")}</tbody>
      </table>` : "";
    const periodsTable = (priceD.periods && priceD.periods.length > 1) ? `
      <div style="font-size:11.5px; font-weight:700; margin:10px 0 4px;">📆 기간별 단가 <span class="auto" style="font-weight:400">— 이 단가로 원가·월간리포트가 계산됩니다</span></div>
      <table style="width:100%; font-size:11.5px;">
        <thead><tr style="color:var(--muted);"><th style="text-align:left;">적용 시작</th><th style="text-align:left;">종료</th><th class="r">단가</th><th style="text-align:left;">구분</th></tr></thead>
        <tbody class="num">${priceD.periods.slice().reverse().map(pr => `<tr>
          <td style="text-align:left;">${esc(pr.from)}</td>
          <td style="text-align:left;" class="auto">${pr.to ? esc(pr.to) + " 전날까지" : "현재까지"}</td>
          <td class="r" style="font-weight:700;">${NF(pr.price)}원</td>
          <td style="text-align:left;"><span class="chip cat" title="${pr.source === "지정" ? "관리자가 적용 시작일과 함께 지정" : "입고 단가"}">${pr.source}</span></td></tr>`).join("")}</tbody>
      </table>` : "";
    priceSec = `
    <div style="border:1px solid var(--line-soft); border-radius:10px; padding:10px 12px; margin-bottom:12px;">
      <div style="font-size:12.5px; font-weight:800; margin-bottom:4px;">💰 단가 추이
        <span class="auto" style="font-weight:500">— 단가 ${pts.length}건 · 최근 ${NF(last.price)}원/${esc(d.unit)}${chg}</span></div>
      <div style="height:150px;"><canvas id="mhPriceCv"></canvas></div>
      ${periodsTable}
      ${paTable}
    </div>`;
  } else if (priceD) {
    // 단가 기록이 아직 없어도 기능 안내는 보여준다 — 어디서 생기는 데이터인지 알 수 있게
    priceSec = `
    <div style="border:1px solid var(--line-soft); border-radius:10px; padding:10px 12px; margin-bottom:12px;">
      <div style="font-size:12.5px; font-weight:800;">💰 단가 추이
        <span class="auto" style="font-weight:500">— 아직 단가 기록이 없습니다.
        <b>일일 입력의 원부자재 입고</b> 또는 <b>발주 입고 처리</b>에서 단가를 입력하면 여기에 변동 그래프가 쌓입니다${priceD.base_price ? ` (기준 단가 ${NF(priceD.base_price)}원/${esc(d.unit)})` : ""}</span></div>
    </div>`;
  }
  const usedProds = [...new Set(bomUse.map(b => b.product_id))]
    .map(pid => productById(pid)).filter(Boolean);
  const bomSec = `
    <div style="border:1px solid var(--line-soft); border-radius:10px; padding:10px 12px; margin-bottom:12px;">
      <div style="font-size:12.5px; font-weight:800; margin-bottom:6px;">📋 배합비 사용처
        <span class="auto" style="font-weight:500">— ${usedProds.length ? `${usedProds.length}개 제품에 들어 있습니다` : "배합비에 사용되지 않습니다"}</span></div>
      ${usedProds.length ? `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:${ROLE === "admin" ? "10px" : "0"};">
        ${usedProds.map(p => `<span class="chip cat">${esc(p.name)}</span>`).join("")}</div>` : ""}
      ${ROLE !== "guest" && usedProds.length && !d.is_semi ? `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
        <span style="font-size:12px; font-weight:700;">이 자재를</span>
        <input class="mini-input" id="mhRepSel" list="mhRepDl" placeholder="🔍 자재 이름 검색"
          style="width:220px; text-align:left;" autocomplete="off">
        <datalist id="mhRepDl">${M.raw.concat(M.sub).filter(m => m.id !== mid)
          .map(m => `<option value="${esc(m.name)}">${m.kind === "raw" ? "원재료" : "부재료"}</option>`).join("")}</datalist>
        <span style="font-size:12px; font-weight:700;">(으)로 모든 배합에서</span>
        <button class="btn sm" id="mhRepBtn" style="color:var(--warn); border-color:var(--warn);">🔁 일괄 교체</button>
      </div>` : ""}
    </div>`;
  // 🧫 반제품 전용 섹션 — 레시피(원재료 구성 1배합당)·생산 이력. 반제품은 매입 단가가 없어 단가 섹션은 숨긴다.
  let semiSec = "";
  if (d.is_semi) {
    priceSec = "";
    const recRows = (d.recipe || []).map(x => `<tr>
        <td style="text-align:left; word-break:keep-all;">${esc(x.name || ("#" + x.material_id))}</td>
        <td class="r" style="font-weight:700;">${NF(x.qty_per_unit)}</td>
        <td class="auto" style="text-align:left;">${esc(x.unit || x.mat_unit || "")}</td></tr>`).join("")
      || `<tr><td colspan="3" class="auto" style="text-align:left;">레시피가 없습니다 — [🧪 레시피]에서 원재료 구성을 등록하세요</td></tr>`;
    const prodRows = (d.semi_prod || []).map(x => `<tr>
        <td>${esc(x.date)}</td><td class="r">${NF(x.batches)}</td>
        <td class="r" style="font-weight:700;">${NF(x.qty)}${esc(d.unit || "")}</td></tr>`).join("")
      || `<tr><td colspan="3" class="auto">생산 기록이 없습니다</td></tr>`;
    semiSec = `
    <div style="border:1px solid var(--line-soft); border-radius:10px; padding:10px 12px; margin-bottom:12px;">
      <div style="font-size:12.5px; font-weight:800; margin-bottom:6px;">🧫 반제품 레시피
        <span class="auto" style="font-weight:500">— 1배합당 생산량 ${d.batch_yield ? NF(d.batch_yield) + esc(d.unit || "") : "미등록"}</span></div>
      <table style="width:100%; font-size:11.5px; margin-bottom:10px;">
        <thead><tr style="color:var(--muted);"><th style="text-align:left;">원재료</th><th class="r">1배합당</th><th style="text-align:left;">단위</th></tr></thead>
        <tbody class="num">${recRows}</tbody></table>
      <div style="font-size:12px; font-weight:800; margin:4px 0 4px;">🏭 생산 이력
        <span class="auto" style="font-weight:500">— 배합수 × 1배합당 생산량</span></div>
      <table style="width:100%; font-size:11.5px;">
        <thead><tr style="color:var(--muted);"><th style="text-align:left;">날짜</th><th class="r">배합수</th><th class="r">생산량</th></tr></thead>
        <tbody class="num">${prodRows}</tbody></table>
    </div>`;
  }
  $("anaPTitle").textContent = d.name;
  $("anaPHint").textContent =
    `${d.is_semi ? "🧫 반제품" : kindKo(d.kind)} · 최근 ${d.rows.length}일` +
    ` · 마지막 ${d.is_semi ? "생산" : "입고"} ${d.last_in ? d.last_in.date + " (+" + NF(d.last_in.in_qty) + d.unit + ")" : "기록 없음"}` +
    ` · 마지막 ${d.is_semi ? "소비" : "사용"} ${d.last_use ? d.last_use.date + " (" + NF(d.last_use.used_qty) + d.unit + ")" : "기록 없음"}`;
  // 그 날짜에 직접 적힌 소비기한·제조일자 (입고분 우선, 없으면 입고 없는 재고 수동입력분)
  const rowExp = r => ((d.in_expiry && d.in_expiry[r.date]) || (d.man_expiry && d.man_expiry[r.date]) || "").split(",")[0].trim();
  const rowMade = r => ((d.in_made && d.in_made[r.date]) || (d.man_made && d.man_made[r.date]) || "").split(",")[0].trim();
  // 입력칸은 입고 있는 행 + 최초 시작 행 + 이미 수동 입력된 값이 있는 행 — 나머지는 이어진 값(carry-forward)만 회색으로 표시
  // (이미 적어둔 소비기한은 시작일이 앞 날짜로 밀려도 계속 수정·삭제할 수 있어야 함)
  const isExpEditable = r => (r.in_qty > 0 || r.date === d.start_date || !!(d.man_expiry && d.man_expiry[r.date]));
  const _ascRows = [...d.rows].sort((a, b) => (a.date < b.date ? -1 : 1));
  const effExp = {}; let _lastExp = "";
  for (const rr of _ascRows) { const s = rowExp(rr); if (s) _lastExp = s; effExp[rr.date] = _lastExp; }
  const modalEl = document.querySelector("#anaOverlay .modal");
  if (modalEl) modalEl.style.width = "min(1320px, 96vw)";   // 자재 이력: 2단(좌 정보 · 우 이력표)이라 넓게
  $("anaPBody").innerHTML = `<div style="display:flex; gap:16px; align-items:stretch; flex-wrap:wrap; max-height:76vh;">
    <div style="flex:0 0 452px; min-width:300px; overflow-y:auto; overflow-x:hidden;">${semiSec}${bomSec}${priceSec}</div>
    <div style="flex:1 1 auto; min-width:0; overflow:auto;"><div class="tbl-wrap"><table style="width:100%;">
    <thead><tr><th>날짜</th><th class="r">전일</th><th class="r">입고</th><th class="r">사용</th><th class="r">실재고</th><th>제조일자</th><th>소비기한</th><th>발주</th></tr></thead>
    <tbody class="num">${d.rows.map(r => `<tr ${r.in_qty > 0 ? 'style="background:var(--ok-soft)"' : ""}>
      <td><button class="uselink num" data-mhday="${r.date}" title="클릭하면 이 날짜의 일일 입력(재고 탭)으로 이동합니다">${r.date}</button>${r.src === "auto" ? ' <span class="chip cat">자동</span>' : ""}</td>
      <td class="r">${NF(r.prev_qty)}</td>
      <td class="r" ${r.in_qty > 0 ? 'style="color:var(--ok); font-weight:700"' : ""}>${r.in_qty ? "+" + NF(r.in_qty) : "·"}</td>
      <td class="r">${r.used_qty ? NF(r.used_qty) : "·"}</td>
      <td class="r" style="font-weight:700">${NF(r.real_qty)}</td>
      <td class="auto" style="white-space:nowrap;">${
        (isExpEditable(r) && ROLE !== "guest")
          ? `<input class="mini-input datepick" type="text" readonly data-mmade="${r.date}" value="${esc(rowMade(r))}" placeholder="📅 제조일자" title="${r.in_qty > 0 ? "이 입고분" : "이 재고"}의 제조일자 — 입력하면 저장됩니다 (수불부 반영)" style="font-size:11px; padding:3px 5px; width:92px; text-align:left;">`
          : (rowMade(r) ? `<span style="color:#aaa;">${esc(rowMade(r))}</span>` : "")
      }</td>
      <td class="auto" style="white-space:nowrap;">${
        (isExpEditable(r) && ROLE !== "guest")
          ? `<input class="mini-input datepick" type="text" readonly data-mexp="${r.date}" value="${esc(rowExp(r))}" placeholder="📅 소비기한" title="${r.in_qty > 0 ? "이 입고분" : "최초 보유 재고"}의 소비기한 — 입력하면 저장되고 이후 날짜로 이어집니다 (수불부 반영)" style="font-size:11px; padding:3px 5px; width:92px; text-align:left;">`
          : (effExp[r.date] ? `<span style="color:#aaa;" title="위 입고/시작일 소비기한이 이어진 값">${esc(effExp[r.date])}</span>` : "")
      }</td>
      <td class="auto">${esc(r.order_date || "")}${r.order_qty ? " (" + NF(r.order_qty) + ")" : ""}
        ${(d.in_po && d.in_po[r.date]) ? d.in_po[r.date].map(pid =>
          `<button class="uselink" data-poin="${pid}" style="font-size:11px; font-weight:700; margin-left:4px;" title="이 입고의 발주서 보기">📋 #${pid}</button>`).join("") : ""}</td></tr>${
      (d.disp && d.disp[r.date]) ? `<tr style="background:#fdecea; color:#c0392b;">
        <td style="font-weight:700;"><button class="uselink num" data-mhday="${r.date}" style="color:inherit; font-weight:700;" title="클릭하면 이 날짜의 일일 입력으로 이동합니다">${r.date}</button> 🗑 폐기</td>
        <td class="r auto">·</td><td class="r auto">·</td>
        <td class="r" style="font-weight:700;">−${NF(d.disp[r.date].qty)}</td>
        <td class="r auto">·</td>
        <td colspan="3" class="auto" style="color:#c0392b; text-align:left; white-space:nowrap;">${esc(d.disp[r.date].reason || "유통기한 만료")} 폐기${d.disp[r.date].exps ? " · 기한 " + esc(d.disp[r.date].exps) : ""} (실재고에서 차감됨)</td></tr>` : ""}`).join("")
      || '<tr><td colspan="8" class="auto">기록 없음</td></tr>'}</tbody></table></div></div></div>`;
  // 단가 추이 차트 — 기준 단가(회색 점선)와 함께. 이전 차트는 파기 후 재생성
  if (window.MHCHART) { try { window.MHCHART.destroy(); } catch (e) { } window.MHCHART = null; }
  if (pts.length) {
    const base = priceD.base_price || 0;
    window.MHCHART = new Chart($("mhPriceCv"), {
      type: "line",
      data: { labels: pts.map(p => p.date.slice(5)),
        datasets: [
          { label: "입고 단가", data: pts.map(p => p.price), borderColor: "#C2372C",
            backgroundColor: "#C2372C", pointRadius: 3.5, tension: 0.25, fill: false },
          ...(base > 0 ? [{ label: "기준 단가", data: pts.map(() => base), borderColor: "#B0ADA6",
            borderDash: [5, 4], pointRadius: 0, tension: 0, fill: false }] : [])] },
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: base > 0, labels: { boxWidth: 10, font: { size: 10 } } },
          tooltip: { callbacks: { label: c => c.datasetIndex === 0
            ? ` ${NF(c.parsed.y)}원 · ${pts[c.dataIndex].partner || "미지정"} (${pts[c.dataIndex].po_id ? "발주 #" + pts[c.dataIndex].po_id : "일일 입고"})`
            : ` 기준 단가 ${NF(c.parsed.y)}원` } } },
        scales: { y: { ticks: { callback: v => NF(v), font: { size: 10 } } },
                  x: { ticks: { font: { size: 10 } } } } }
    });
  }
  // 입고 기록의 발주 배지 클릭 → 그 발주서를 팝업으로 (자재 이력 → 발주서 추적)
  $("anaPBody").onclick = async e => {
    const dj = e.target.closest("[data-mhday]");
    if (dj) { closeAnaP(); gotoEntryMaterial(dj.dataset.mhday, mid); return; }
    const b2 = e.target.closest("[data-poin]");
    if (!b2) return;
    try {
      const po = await api("/api/po/" + b2.dataset.poin);
      openPoView(po);
    } catch (err) { /* api가 토스트 (삭제된 발주서 등) */ }
  };
  // 입고 건별 소비기한 입력·수정 → 즉시 저장 (수불부에 반영)
  $("anaPBody").onchange = async e => {
    const inp = e.target.closest("[data-mexp]");
    if (inp) {
      try {
        await api("/api/matin/expiry", { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ material_id: mid, date: inp.dataset.mexp, expiry: inp.value }) });
        toast(inp.value ? `${inp.dataset.mexp} 입고 소비기한 저장됨` : "소비기한 제거됨");
        openMatHistory(mid);   // 새로고침
      } catch (err) { /* api가 토스트 */ }
      return;
    }
    const made = e.target.closest("[data-mmade]");
    if (made) {
      try {
        await api("/api/matin/made", { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ material_id: mid, date: made.dataset.mmade, made: made.value }) });
        toast(made.value ? `${made.dataset.mmade} 입고 제조일자 저장됨` : "제조일자 제거됨");
        openMatHistory(mid);   // 새로고침
      } catch (err) { /* api가 토스트 */ }
    }
  };
  // 배합비 자재 일괄 교체 (admin) — 확인창에 대상 제품 수·이름 표시 후 실행
  const repBtn = $("mhRepBtn");
  if (repBtn) repBtn.onclick = async () => {
    const q = $("mhRepSel").value.trim();
    if (!q) return toast("교체할 자재 이름을 입력해주세요");
    // 이름으로 자재 찾기: 정확 일치 우선, 없으면 부분 일치가 1건일 때만 인정
    const all = M.raw.concat(M.sub);
    let tm = all.find(m => m.name === q);
    if (!tm) {
      const cands = all.filter(m => m.name.toLowerCase().includes(q.toLowerCase()));
      if (cands.length === 1) tm = cands[0];
      else if (cands.length > 1) return toast(`'${q}'와(과) 비슷한 자재가 ${cands.length}개 있습니다 — 목록에서 정확한 이름을 선택해주세요`);
    }
    if (!tm) return toast(`'${q}' — 등록된 자재가 아닙니다`);
    const to = tm.id;
    if (to === mid) return toast("같은 자재로는 교체할 수 없습니다");
    const toName = tm.name;
    const pNames = usedProds.map(p => p.name);
    const preview = pNames.slice(0, 8).join(", ") + (pNames.length > 8 ? ` 외 ${pNames.length - 8}개` : "");
    if (!confirm(`'${d.name}' → '${toName}' 교체\n\n${pNames.length}개 제품 배합비에서 바뀝니다:\n${preview}\n\n수량·구분·납품처는 그대로 유지됩니다. 진행할까요?`)) return;
    try {
      const r = await api("/api/bom_replace", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: mid, to }) });
      BOMALL = null; COSTS = null;   // 배합 캐시 무효화 (일일 입력 자동 채움·원가)
      toast(`🔁 ${r.products}개 제품 배합비에서 '${d.name}' → '${toName}' 교체 완료`);
      openMatHistory(to);   // 교체된 자재 기준으로 사용처 다시 표시
    } catch (e) { /* api()가 오류 토스트 표시 */ }
  };
  $("anaOverlay").classList.add("on");
}

/* ══ 표 헤더 클릭 정렬 (읽기 전용 표 전체) ══ */
document.addEventListener("click", e => {
  const th = e.target.closest("th");
  if (!th || !th.textContent.trim()) return;
  const table = th.closest("table");
  if (!table || !table.tBodies.length) return;
  const tbody = table.tBodies[0];
  if (tbody.querySelector("input, select")) return;   // 입력용 표는 제외
  if (tbody.rows.length < 2) return;
  const idx = [...th.parentNode.children].indexOf(th);
  const dir = th.dataset.sort === "asc" ? -1 : 1;
  table.querySelectorAll("th").forEach(h => {
    delete h.dataset.sort;
    h.textContent = h.textContent.replace(/ [▲▼]$/, "");
  });
  th.dataset.sort = dir === 1 ? "asc" : "desc";
  th.textContent = th.textContent + (dir === 1 ? " ▲" : " ▼");

  const PIN = /^(합계|월계|연간 누계|이론 합계|수불부 사용량|차이|용도별)/;
  const rows = [...tbody.rows];
  const pinned = rows.filter(r => PIN.test((r.cells[0]?.innerText || "").trim()));
  const sortable = rows.filter(r => !pinned.includes(r));
  const val = tr => {
    const t = (tr.cells[idx]?.innerText || "").trim();
    if (t === "∞") return Infinity;
    if (!t || ["—", "·", "없음", "-"].includes(t)) return null;
    if (/^\d{1,4}[-\/.]\d/.test(t)) return t;                 // 날짜류 → 문자열(시간순)
    const m = t.replace(/,/g, "").match(/^[+\-]?\d+(\.\d+)?/);
    if (m) return parseFloat(m[0]);
    return t;
  };
  sortable.sort((a, b) => {
    const va = val(a), vb = val(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;                                  // 빈값은 항상 뒤로
    if (vb == null) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    if (typeof va === "number") return -1 * dir;
    if (typeof vb === "number") return 1 * dir;
    return String(va).localeCompare(String(vb), "ko") * dir;
  });
  sortable.forEach(r => tbody.appendChild(r));
  pinned.forEach(r => tbody.appendChild(r));
});

/* ══ 출고 현황 ═════════════════════════ */
const SHIP = { mode: "d", date: "", q: "" };
async function loadShip() {
  if (!SHIP.date) SHIP.date = todayISO();
  const d = await api(`/api/shipstatus?mode=${SHIP.mode}&date=${SHIP.date}`);
  SHIP.data = d;
  const [a, b] = d.range;
  const dowLbl = SHIP.mode === "d" ? ` (${dowOf(d.date)})` : "";
  $("shipLbl").textContent = SHIP.mode === "d" ? d.date + dowLbl
    : SHIP.mode === "y" ? d.date.slice(0, 4) + "년"
    : `${a} ~ ${b}`;
  renderShipStatus();
}
function renderShipStatus() {
  const d = SHIP.data, admin = canM("ship_amt");   // 출고 금액 열람
  $("shipKpis").innerHTML = [
    ["총 출고량", NF(d.total_qty)],
    ["제품 수", d.by_product.length + "종"],
    ["거래처 수", d.by_partner.length + "곳"],
    ...(admin && d.total_amount ? [["출고 금액", NF(Math.round(d.total_amount)) + "원"]] : []),
  ].map(([t, v]) => `<span class="pchip num">${t} <b style="margin-left:4px">${v}</b></span>`).join("");
  const q = SHIP.q.toLowerCase();
  const amtCol = admin ? '<th class="r">금액(원)</th>' : "";
  // 제품별 집계
  const sumQ = arr => arr.reduce((a, r) => a + (Number(r.qty) || 0), 0);
  const sumA = arr => arr.reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const totRow = (label, arr) => `<tr style="font-weight:800; background:var(--bg);">
    <td>${label}</td><td class="r">${NF(Math.round(sumQ(arr)))}</td>
    ${admin ? `<td class="r">${NF(Math.round(sumA(arr)))}</td>` : ""}</tr>`;
  const bp = d.by_product.filter(r => !q || r.name.toLowerCase().includes(q));
  const prodTbl = `<div class="tbl-wrap"><table>
    <thead><tr><th>제품명</th><th class="r">출고량</th>${amtCol}</tr></thead>
    <tbody class="num">${bp.map(r => `<tr><td><b>${esc(r.name)}</b></td>
      <td class="r" style="font-weight:700">${NF(r.qty)}</td>
      ${admin ? `<td class="r">${r.amount ? NF(Math.round(r.amount)) : "—"}</td>` : ""}</tr>`).join("")
      || `<tr><td colspan="${admin ? 3 : 2}" class="auto">출고 없음</td></tr>`}
      ${bp.length ? totRow("합계", bp) : ""}</tbody></table></div>`;
  // 거래처별 집계
  const pt = d.by_partner.filter(r => !q || r.partner.toLowerCase().includes(q));
  const partTbl = `<div class="tbl-wrap"><table>
    <thead><tr><th>거래처</th><th class="r">출고량</th>${amtCol}</tr></thead>
    <tbody class="num">${pt.map(r => `<tr><td><b>${esc(r.partner)}</b></td>
      <td class="r" style="font-weight:700">${NF(r.qty)}</td>
      ${admin ? `<td class="r">${r.amount ? NF(Math.round(r.amount)) : "—"}</td>` : ""}</tr>`).join("")
      || `<tr><td colspan="${admin ? 3 : 2}" class="auto">출고 없음</td></tr>`}
      ${pt.length ? totRow("합계", pt) : ""}</tbody></table></div>`;
  // 개별 출고 내역 (거래처·LOT·소비기한)
  const rw = d.rows.filter(r => !q || (r.name + " " + r.partner).toLowerCase().includes(q));
  // 소비기한 D-day 표시 (만료 빨강 · 3일 이내 주황)
  const today = todayISO();
  const expCell = exp => {
    if (!exp) return '<td class="auto">—</td>';
    const dleft = Math.round((new Date(exp + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
    const style = dleft < 0 ? "color:var(--crit); font-weight:700" : dleft <= 3 ? "color:#B45309; font-weight:700" : "";
    return `<td class="num" style="${style}">${exp} <span style="font-size:11px">(${dleft < 0 ? "만료 +" + (-dleft) + "일" : "D-" + dleft})</span></td>`;
  };
  const detail = `<div class="tbl-wrap"><table id="shipDetailTbl">
    <thead><tr>${SHIP.mode !== "d" ? "<th>출고일</th>" : ""}<th>제품명</th><th>거래처</th>
      <th class="r">출고량</th><th class="r">생산 LOT</th><th>소비기한</th>${amtCol}</tr></thead>
    <tbody class="num">${rw.map(r => `<tr>
      ${SHIP.mode !== "d" ? `<td>${r.date}</td>` : ""}
      <td><b>${esc(r.name)}</b></td><td>${esc(r.partner)}</td>
      <td class="r">${NF(r.qty)}</td>
      <td class="r auto">${r.prod_date || "—"}</td>
      ${expCell(r.expiry)}
      ${admin ? `<td class="r">${r.amount ? NF(Math.round(r.amount)) : "—"}</td>` : ""}</tr>`).join("")
      || `<tr><td colspan="7" class="auto">이 기간 출고 내역이 없습니다</td></tr>`}
      ${rw.length ? `<tr style="font-weight:800; background:var(--bg);">
        <td${SHIP.mode !== "d" ? ' colspan="3"' : ' colspan="2"'}>합계 (${rw.length}건)</td>
        <td class="r">${NF(Math.round(sumQ(rw)))}</td><td></td><td></td>
        ${admin ? `<td class="r">${NF(Math.round(sumA(rw)))}</td>` : ""}</tr>` : ""}</tbody></table></div>`;
  $("shipSections").innerHTML =
    psec(1, "제품별 출고", `${SHIP.mode === "d" ? d.date : d.range.join(" ~ ")}`, prodTbl, !d.by_product.length) +
    psec(2, "거래처별 출고", "", partTbl, !d.by_partner.length) +
    psec(3, "출고 내역", `개별 출고 건 · 생산 LOT · 소비기한`, detail, !d.rows.length);
  renderShipCharts();
}
// 출고현황 차트 — 일별 추이(주/월/년) + 거래처 도넛
function renderShipCharts() {
  const d = SHIP.data;
  const showTrend = SHIP.mode !== "d";   // 일일은 단일값이라 추이 생략
  let trendShown = false;
  if (showTrend) {
    const byDay = {};
    d.rows.forEach(r => { byDay[r.date] = (byDay[r.date] || 0) + r.qty; });
    const days = Object.keys(byDay).sort();
    if (days.length) {
      let labels, vals;
      if (SHIP.mode === "y") {   // 년간은 월별 집계
        const byM = {};
        days.forEach(dt2 => { const k = dt2.slice(0, 7); byM[k] = (byM[k] || 0) + byDay[dt2]; });
        const keys = Object.keys(byM).sort();
        labels = keys.map(k => Number(k.slice(5)) + "월");
        vals = keys.map(k => byM[k]);
      } else {
        labels = days.map(x => x.slice(5).replace("-", "/") + (SHIP.mode === "w" ? ` ${dowOf(x)}` : ""));
        vals = days.map(x => byDay[x]);
      }
      barChart($("shipChart"), { labels, series: [{ name: "출고", values: vals, color: "#8B5E34" }] });
      trendShown = true;
    }
  }
  $("shipTrendBox").style.display = trendShown ? "" : "none";
  if (!trendShown && CHARTS.shipChart) { CHARTS.shipChart.destroy(); delete CHARTS.shipChart; }
  // 거래처 비중 도넛
  const bp = d.by_partner || [];
  $("shipDonutBox").style.display = bp.length ? "" : "none";
  if (bp.length) {
    const top = bp.slice(0, 6);
    const etc = bp.slice(6).reduce((s, r) => s + r.qty, 0);
    if (etc > 0) top.push({ partner: "기타", qty: etc });
    const tot = top.reduce((s, r) => s + r.qty, 0) || 1;
    mkChart($("shipDonut"), {
      type: "doughnut",
      data: { labels: top.map(r => r.partner), datasets: [{ data: top.map(r => r.qty),
        backgroundColor: top.map((_, i) => DONUT_PALETTE[i % DONUT_PALETTE.length]),
        borderColor: "#fff", borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: "60%",
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.label}: ${NF(c.parsed)}개 (${Math.round(c.parsed / tot * 100)}%)` } } } },
    });
    $("shipDonutLeg").innerHTML = top.map((r, i) => `<div class="dl-row">
      <span class="dl-dot" style="background:${DONUT_PALETTE[i % DONUT_PALETTE.length]}"></span>
      <span class="dl-name">${esc(r.partner)}</span>
      <span class="dl-val num">${NF(r.qty)}개 · ${Math.round(r.qty / tot * 100)}%</span></div>`).join("");
  } else if (CHARTS.shipDonut) { CHARTS.shipDonut.destroy(); delete CHARTS.shipDonut; }
}
$("shipCsv").onclick = () => {
  const t = $("shipDetailTbl");
  if (!t) return toast("내보낼 출고 내역이 없습니다");
  tableToCsv(t.tHead, t.tBodies[0], csvName("출고현황", $("shipLbl").textContent));
};
$("shipTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-st]"); if (!b) return;
  document.querySelectorAll("#shipTabs button").forEach(x => x.classList.toggle("on", x === b));
  SHIP.mode = b.dataset.st; loadShip();
});
$("shipSections").addEventListener("click", e => {
  const h = e.target.closest("[data-ptoggle]");
  if (h) h.closest(".psec").classList.toggle("closed");
});
function shipStep(dir) {
  const d = new Date(SHIP.date + "T00:00:00");
  if (SHIP.mode === "d") d.setDate(d.getDate() + dir);
  else if (SHIP.mode === "w") d.setDate(d.getDate() + dir * 7);
  else if (SHIP.mode === "m") d.setMonth(d.getMonth() + dir);
  else d.setFullYear(d.getFullYear() + dir);
  SHIP.date = fmtISO(d); loadShip();
}
$("shipPrev").onclick = () => shipStep(-1);
$("shipNext").onclick = () => shipStep(1);
$("shipFilter").addEventListener("input", e => { SHIP.q = e.target.value.trim(); renderShipStatus(); });
// 날짜 라벨 클릭 → 달력 팝업 (생산 현황과 동일)
const shipCal = Calendar("scal", d => { SHIP.date = d; hideShipCal(); loadShip(); });
function hideShipCal() { $("shipCalPop").style.display = "none"; }
$("shipLbl").addEventListener("click", () => {
  const pop = $("shipCalPop");
  if (pop.style.display === "none") {
    shipCal.ym = (SHIP.date || todayISO()).slice(0, 7);
    shipCal.sel = SHIP.date;
    shipCal.render();
    pop.style.display = "";
  } else hideShipCal();
});
document.addEventListener("click", e => {
  if (!e.target.closest("#shipCalPop") && !e.target.closest("#shipLbl")) hideShipCal();
});

/* ══ 인원 관리 (사람별 근무시간·노무비 — admin 전용) ═════════════ */
const STAFF = { mode: "m", date: "", q: "", data: null, page: 1, per: 20 };
async function loadStaff() {
  const d = await api(`/api/staffhours?mode=${STAFF.mode}&date=${STAFF.date}`);
  STAFF.data = d; STAFF.date = d.date;
  STAFF.page = 1;   // 기간이 바뀌면 첫 페이지부터
  const [a, b] = d.range;
  $("staffLbl").textContent = STAFF.mode === "d" ? `${d.date} (${dowOf(d.date)})`
    : STAFF.mode === "y" ? d.date.slice(0, 4) + "년"
    : STAFF.mode === "m" ? d.date.slice(0, 7).replace("-", "년 ") + "월"
    : `${a} ~ ${b}`;
  renderStaffMgmt();
}
// ※ 일일 입력의 renderStaff()와 이름이 겹치면 안 됨 — 인원 관리 화면 전용
function renderStaffMgmt() {
  const d = STAFF.data; if (!d) return;
  const money = canM("labor_amt");            // 노무비·시급 열람 (admin은 항상 true)
  const h1 = n => NF(Math.round((n || 0) * 10) / 10);
  const q = STAFF.q.toLowerCase();
  const mem = d.members.filter(r => !q || r.name.toLowerCase().includes(q));
  $("staffKpis").innerHTML = [
    ["정직원", d.members.length + "명"],
    ["총 근무시간", h1(d.total_hours) + "h"],
    ...(money ? [["총 노무비", NF(Math.round(d.total_labor)) + "원"]] : []),
    ...(d.agency.length ? [["용역 시간", h1(d.agency_hours) + "h"]] : []),
    ...(money && d.agency.length ? [["용역 노무비", NF(Math.round(d.agency_labor)) + "원"]] : []),
  ].map(([t, v]) => `<span class="pchip num">${t} <b style="margin-left:4px">${v}</b></span>`).join("");
  const laborCol = money ? '<th class="r">시급</th><th class="r">노무비(원)</th>' : "";
  const memPage = pageSlice(mem, STAFF.page, STAFF.per);   // 인원이 많아지면 20명씩 페이지
  const memberTbl = `<div class="tbl-wrap"><table id="staffTbl">
    <thead><tr><th>이름</th><th class="r">근무시간(h)</th><th class="r">근무일수</th><th class="r">일평균(h)</th>${laborCol}</tr></thead>
    <tbody class="num">${memPage.map(r => `<tr>
      <td><b class="namecell" data-staffid="${r.id}" title="클릭 = 이 사람의 출근일 상세">${esc(r.name)}</b></td>
      <td class="r" style="font-weight:700">${h1(r.hours)}</td>
      <td class="r">${r.days}일</td>
      <td class="r auto">${h1(r.avg)}</td>
      ${money ? `<td class="r auto">${r.wage ? NF(r.wage) : "—"}</td><td class="r">${r.labor ? NF(Math.round(r.labor)) : "—"}</td>` : ""}</tr>`).join("")
      || `<tr><td colspan="${money ? 6 : 4}" class="auto">이 기간 근무 기록이 없습니다 — 일일 입력 &gt; 인원·가동에서 기록하면 여기 집계됩니다</td></tr>`}
      ${mem.length ? `<tr style="font-weight:800; background:var(--bg);">
        <td>합계 (${mem.length}명)</td>
        <td class="r">${h1(mem.reduce((s, r) => s + (r.hours || 0), 0))}</td><td></td><td></td>
        ${money ? `<td></td><td class="r">${NF(Math.round(mem.reduce((s, r) => s + (r.labor || 0), 0)))}</td>` : ""}</tr>` : ""}
    </tbody></table></div>` + pagerHtml(mem.length, STAFF.page, STAFF.per);
  const agTbl = d.agency.length ? `<div class="tbl-wrap"><table>
    <thead><tr><th>용역 업체</th><th class="r" title="기간 내 투입 인원 합계 (하루 3명이 3일이면 9명)">총 인원</th><th class="r">근무일수</th><th class="r">시간(h)</th>${money ? '<th class="r">노무비(원)</th>' : ""}</tr></thead>
    <tbody class="num">${d.agency.map(r => `<tr>
      <td><b>${esc(r.partner)}</b></td>
      <td class="r">${NF(r.persondays)}명</td>
      <td class="r">${r.days}일</td>
      <td class="r" style="font-weight:700">${h1(r.hours)}</td>
      ${money ? `<td class="r">${NF(Math.round(r.labor))}</td>` : ""}</tr>`).join("")}
    </tbody></table></div>` : "";
  $("staffBody").innerHTML =
    `<div style="font-size:12.5px; font-weight:700; color:var(--muted); margin:2px 0 6px;">정직원</div>` + memberTbl +
    (d.agency.length ? `<div style="font-size:12.5px; font-weight:700; color:var(--muted); margin:16px 0 6px;">용역 <span class="auto" style="font-weight:400">— 이름 없이 업체별 합계 (총 인원 = 기간 내 투입 인원 합계)</span></div>` + agTbl : "");
}
$("staffTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-sh]"); if (!b) return;
  document.querySelectorAll("#staffTabs button").forEach(x => x.classList.toggle("on", x === b));
  STAFF.mode = b.dataset.sh; loadStaff();
});
function staffStep(dir) {
  const dd = new Date((STAFF.date || todayISO()) + "T00:00:00");
  if (STAFF.mode === "d") dd.setDate(dd.getDate() + dir);
  else if (STAFF.mode === "w") dd.setDate(dd.getDate() + dir * 7);
  else if (STAFF.mode === "m") dd.setMonth(dd.getMonth() + dir);
  else dd.setFullYear(dd.getFullYear() + dir);
  STAFF.date = fmtISO(dd); loadStaff();
}
$("staffPrev").onclick = () => staffStep(-1);
$("staffNext").onclick = () => staffStep(1);
// 인원 관리 날짜 라벨 클릭 → 달력 팝업 (근무 있는 날 점 표시)
const staffCal = Calendar("staffCal", d => {
  STAFF.date = d; hideStaffCal(); loadStaff();
}, "staffing");
function hideStaffCal() { $("staffCalPop").style.display = "none"; }
$("staffLbl").addEventListener("click", () => {
  const pop = $("staffCalPop");
  if (pop.style.display === "none") {
    staffCal.ym = (STAFF.date || todayISO()).slice(0, 7);
    staffCal.sel = STAFF.date; staffCal.render();
    pop.style.display = "";
  } else hideStaffCal();
});
document.addEventListener("click", e => {
  if (!e.target.closest("#staffCalPop") && !e.target.closest("#staffLbl")) hideStaffCal();
});
$("staffFilter").addEventListener("input", e => { STAFF.q = e.target.value.trim(); STAFF.page = 1; renderStaffMgmt(); });
$("staffCsv").onclick = () => {   // 페이지와 무관하게 전체(검색 반영) 데이터를 내보냄
  const d = STAFF.data; if (!d) return;
  const money = canM("labor_amt");
  const q = STAFF.q.toLowerCase();
  const mem = d.members.filter(r => !q || r.name.toLowerCase().includes(q));
  if (!mem.length) return toast("내보낼 데이터가 없습니다");
  const cell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["이름", "근무시간(h)", "근무일수", "일평균(h)", ...(money ? ["시급", "노무비(원)"] : [])];
  const lines = [head.map(cell).join(",")]
    .concat(mem.map(r => [r.name, Math.round((r.hours || 0) * 10) / 10, r.days,
      Math.round((r.avg || 0) * 10) / 10,
      ...(money ? [r.wage || "", r.labor ? Math.round(r.labor) : ""] : [])].map(cell).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvName("인원관리", $("staffLbl").textContent);
  a.click();
  URL.revokeObjectURL(a.href);
};
// 이름 클릭 → 출근일 상세 팝업 · 페이지 버튼 → 해당 페이지
$("staffBody").addEventListener("click", e => {
  const pg = e.target.closest("[data-pg]");
  if (pg && !pg.disabled) { STAFF.page = +pg.dataset.pg; renderStaffMgmt(); return; }
  const n = e.target.closest("[data-staffid]"); if (!n) return;
  openStaffDays(+n.dataset.staffid);
});
const SDAYS = { d: null, page: 1, per: 12 };
async function openStaffDays(id) {
  const d = await api(`/api/staffdays/${id}?mode=${STAFF.mode}&date=${STAFF.date}`);
  SDAYS.d = d; SDAYS.page = 1;
  const money = canM("labor_amt");
  const [a, b] = d.range;
  $("staffDayTitle").textContent = `${d.name} · 근무 상세`;
  $("staffDaySub").textContent = `${a} ~ ${b} · 출근 ${d.days}일 · 총 ${Math.round(d.total_hours * 10) / 10}h`
    + (money && d.total_labor ? ` · 노무비 ${NF(Math.round(d.total_labor))}원` : "");
  renderStaffDays();
  $("staffDayOverlay").classList.add("on");
}
function renderStaffDays() {
  const d = SDAYS.d; if (!d) return;
  const money = canM("labor_amt");
  const h2 = n => Math.round((n || 0) * 100) / 100;
  const rows_ = pageSlice(d.rows, SDAYS.page, SDAYS.per);
  $("staffDayBody").innerHTML = d.rows.length ? `<table style="width:100%;">
    <thead><tr><th>날짜</th><th>라인/공정</th><th class="r">출근</th><th class="r">퇴근</th><th class="r">휴게</th><th class="r">근무(h)</th>${money ? '<th class="r">노무비(원)</th>' : ""}</tr></thead>
    <tbody class="num">${rows_.map(r => `<tr>
      <td>${r.date} <span class="auto" style="font-size:10px">(${dowOf(r.date)})</span></td>
      <td>${esc(r.line)}${r.process ? ` <span class="auto" style="font-size:11px">${esc(r.process)}</span>` : ""}</td>
      <td class="r">${r.start || "—"}</td><td class="r">${r.end || "—"}</td>
      <td class="r auto">${r.brk ? NF(r.brk) + "분" : "—"}</td>
      <td class="r" style="font-weight:700">${h2(r.hours)}</td>
      ${money ? `<td class="r">${NF(r.labor)}</td>` : ""}</tr>`).join("")}</tbody></table>`
    + pagerHtml(d.rows.length, SDAYS.page, SDAYS.per)
    : `<div class="auto" style="padding:10px 0;">이 기간 출근 기록이 없습니다</div>`;
}
$("staffDayBody").addEventListener("click", e => {
  const b = e.target.closest("[data-pg]");
  if (b && !b.disabled) { SDAYS.page = +b.dataset.pg; renderStaffDays(); }
});
window.closeStaffDays = () => $("staffDayOverlay").classList.remove("on");

// ── 전체 출퇴근 원장 (인원 × 근무한 날짜 × 근무시간) ──
const SLED = { mode: "m", date: "", data: null, body: "staffLedgerBody", lbl: "sledLbl", tabs: "sledTabs" };
function sledUseModal() { SLED.body = "staffLedgerBody"; SLED.lbl = "sledLbl"; SLED.tabs = "sledTabs"; }
$("staffLedgerBtn").onclick = () => {
  // 원장은 기본 '월별'로 연다(하루만 보면 열이 1개뿐이라 원장 의미가 약함) — 안에서 일/주/년 전환 가능
  sledUseModal();
  SLED.mode = (STAFF.mode === "w" || STAFF.mode === "y") ? STAFF.mode : "m";
  SLED.date = STAFF.date || todayISO();
  $("staffLedgerOverlay").classList.add("on");
  loadStaffLedger();
};
window.closeStaffLedger = () => $("staffLedgerOverlay").classList.remove("on");
async function loadStaffLedger() {
  try {
    SLED.data = await api(`/api/staffledger?mode=${SLED.mode}&date=${SLED.date}`);
    SLED.date = SLED.data.date;
    const tabs = $(SLED.tabs || "sledTabs");
    if (tabs) [...tabs.children].forEach(b => b.classList.toggle("on", b.dataset.slm === SLED.mode));
    const [a, b] = SLED.data.range;
    const lbl = $(SLED.lbl || "sledLbl");
    if (lbl) lbl.textContent = SLED.mode === "d" ? `${SLED.date} (${dowOf(SLED.date)})`
      : SLED.mode === "y" ? SLED.date.slice(0, 4) + "년"
      : SLED.mode === "m" ? SLED.date.slice(0, 7).replace("-", "년 ") + "월"
      : `${a} ~ ${b}`;
    renderStaffLedger();
  } catch (e) { /* api 토스트 */ }
}
function renderStaffLedger() {
  const d = SLED.data; if (!d) return;
  const money = canM("labor_amt");
  const h1 = n => NF(Math.round((n || 0) * 10) / 10);
  const dates = d.dates || [];
  const bodyEl = $(SLED.body || "staffLedgerBody");
  if (!d.staff.length) {
    bodyEl.innerHTML = `<div class="auto" style="padding:20px; text-align:center;">이 기간 출근 기록이 없습니다 — 일일 입력 &gt; 인원·가동에서 기록하면 여기 모입니다</div>`;
    return;
  }
  const TH = "border:1px solid var(--line-soft); padding:4px 6px; background:var(--bg); white-space:nowrap; font-size:11px; text-align:center;";
  const TD = "border:1px solid var(--line-soft); padding:3px 5px; text-align:center; font-size:11px;";
  const nameCol = "position:sticky; left:0; background:#fff; text-align:left; font-weight:600; min-width:90px;";
  const head = `<tr>
    <th style="${TH} ${nameCol} z-index:3;">이름</th>
    ${dates.map(dt => `<th style="${TH}">${dt.slice(5)}<br><span class="auto" style="font-weight:400">${dowOf(dt)}</span></th>`).join("")}
    <th style="${TH}">근무일</th><th style="${TH}">합계(h)</th>${money ? `<th style="${TH}">노무비</th>` : ""}</tr>`;
  const CB = '<label class="lp-row-cb" title="인쇄 포함 (해제하면 이 행은 인쇄 안 됨)"><input type="checkbox" class="lp-row" checked></label>';
  const ED = 'class="lcell" contenteditable="true"';
  const body = d.staff.map(s => `<tr>
    <td style="${TD} ${nameCol} z-index:1;">${CB}${esc(s.name)}</td>
    ${dates.map(dt => { const c = s.cells[dt];
      if (!c) return `<td style="${TD} color:#ccc;">·</td>`;
      const time = c.s ? `<div style="font-size:8.5px; color:#888; font-weight:400; white-space:nowrap;">${esc(c.s)}~${esc(c.e || "?")}</div>` : "";
      return `<td style="${TD} font-weight:700;" ${ED}>${h1(c.h)}${time}</td>`; }).join("")}
    <td style="${TD} font-weight:600;">${s.days}</td>
    <td style="${TD} font-weight:700;">${h1(s.hours)}</td>${money ? `<td style="${TD}">${NF(s.labor)}</td>` : ""}</tr>`).join("");
  const totRow = `<tr style="font-weight:800; background:var(--bg);">
    <td style="${TD} ${nameCol} background:var(--bg);">일별 합계</td>
    ${dates.map(dt => { const t = d.date_tot[dt];
      return `<td style="${TD}">${t ? h1(t.h) : ""}<br><span class="auto" style="font-weight:400; font-size:9px;">${t ? t.n + "명" : ""}</span></td>`; }).join("")}
    <td style="${TD}"></td><td style="${TD}">${h1(d.grand_hours)}</td>${money ? `<td style="${TD}">${NF(d.grand_labor)}</td>` : ""}</tr>`;
  bodyEl.innerHTML = `<table style="border-collapse:collapse; width:100%;">
    <thead>${head}</thead><tbody class="num">${body}${totRow}</tbody></table>`;
  if (typeof ledgerModeSet === "function") ledgerModeSet("sledLMode", "");   // 새로 그리면 출력용 라벨 초기화
}
function sledSetMode(m) { SLED.mode = m; loadStaffLedger(); }
$("sledTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-slm]"); if (b) sledSetMode(b.dataset.slm);
});
function sledStep(dir) {
  const dd = new Date((SLED.date || todayISO()) + "T00:00:00");
  if (SLED.mode === "d") dd.setDate(dd.getDate() + dir);
  else if (SLED.mode === "w") dd.setDate(dd.getDate() + dir * 7);
  else if (SLED.mode === "m") dd.setMonth(dd.getMonth() + dir);
  else dd.setFullYear(dd.getFullYear() + dir);
  SLED.date = fmtISO(dd); loadStaffLedger();
}
$("sledPrev").onclick = () => sledStep(-1);
$("sledNext").onclick = () => sledStep(1);
function sledPrint(bodyId, lblId) {
  $("poPrintArea").innerHTML = `<div style="font-weight:800; font-size:15px; margin-bottom:6px;">인원 출퇴근 원장 · ${$(lblId).textContent}</div>` + $(bodyId).innerHTML;
  const st = document.createElement("style"); st.id = "ledgerPageStyle";
  st.textContent = "@page{size:A4 landscape; margin:7mm;} @media print{#poPrintArea{padding:0 !important;}}";
  document.head.appendChild(st); document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); st.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done); window.print(); setTimeout(done, 1500);
}
$("sledPrintBtn").onclick = () => sledPrint("staffLedgerBody", "sledLbl");
// 인원 수불부 탭(메인 수불부 모달) 컨트롤 — 같은 SLED 상태·함수 재사용
$("ledgerStaffTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-slm]"); if (b) sledSetMode(b.dataset.slm);
});
$("lsPrev").onclick = () => sledStep(-1);
$("lsNext").onclick = () => sledStep(1);
$("lsPrintBtn").onclick = () => sledPrint("ledgerStaff", "ledgerStaffLbl");

/* ══ LOT 관리 ═════════════════════════ */
const LOT = { data: null, filter: "all", q: "", shipQ: "", openMap: {},   // openMap: 제품별 펼침 상태 (세션 유지)
  lotLimit: 100, shipFrom: "", shipTo: "", shipLimit: 50,
  dispQ: "", dispFrom: "", dispTo: "", dispLimit: 50 };
async function loadLot() {
  LOT.data = await api("/api/lotboard");
  renderLot();
}
const LOT_CHIP = {
  expired: '<span class="chip warn">만료</span>',
  soon: '<span class="chip" style="background:#FEF3E2; color:#B45309;">임박</span>',
  ok: '<span class="chip ok">정상</span>',
  unknown: '<span class="chip cat">기한미상</span>',
};
function renderLot() {
  const d = LOT.data;
  if (!d) return;
  const s = d.summary;
  $("lotKpis").innerHTML = [
    ["⚠️ 만료 LOT", s.expired, s.expired > 0 ? "var(--crit)" : ""],
    ["⏰ 임박 LOT (≤7일)", s.soon, s.soon > 0 ? "#B45309" : ""],
    ["✅ 정상 LOT", s.ok, ""],
    ["❔ 기한미상 LOT", s.unknown, ""],
    ["📦 총 재고량", NF(s.total_qty), ""],
    ...(s.total_amount ? [["💰 재고금액", NF(s.total_amount) + "원", ""]] : []),
  ].map(([t, v, c]) => `<span class="pchip num" style="${c ? "color:" + c + "; border-color:" + c : ""}">
      ${t} <b style="margin-left:4px">${v}</b></span>`).join("");
  // 만료 LOT 일괄 폐기 버튼 (관리 가능 + 만료 있을 때만)
  const bulkBtn = $("lotBulkDisp");
  bulkBtn.style.display = (canLotManage() && s.expired > 0) ? "" : "none";
  bulkBtn.textContent = `🗑 만료 LOT 일괄 폐기 (${s.expired})`;
  // 사이드바 배지: 만료 + 임박
  const warn = s.expired + s.soon;
  $("navLotCnt").style.display = warn > 0 ? "" : "none";
  $("navLotCnt").textContent = warn;
  const q = LOT.q.toLowerCase();
  const canLot = canLotManage();
  const matched = d.lots.filter(l =>
    (LOT.filter === "all" || l.status === "expired" || l.status === "soon")
    && (!q || l.name.toLowerCase().includes(q)));
  // 목록 개수 제한 (0 = 전체) — 소비기한 임박 순으로 이미 정렬돼 있어 급한 LOT부터 표시
  const lim = LOT.lotLimit || 0;
  const list = lim > 0 ? matched.slice(0, lim) : matched;
  $("lotCnt").textContent = (lim > 0 && matched.length > lim)
    ? `${list.length}건 표시 / 조건 ${matched.length}건 / 전체 ${d.lots.length}건 · 기준 ${d.date}`
    : `${list.length}건 / 전체 ${d.lots.length}건 · 기준 ${d.date}`;
  // 제품별 그룹: 헤더 행(합계·가장 임박 기한) + 펼치면 LOT 행 — 목록이 길어져도 한눈에
  const groups = [];
  const byPid = {};
  list.forEach(l => {
    if (!byPid[l.product_id]) { byPid[l.product_id] = []; groups.push(l.product_id); }
    byPid[l.product_id].push(l);
  });
  const ORDER = { expired: 0, soon: 1, ok: 2, unknown: 3 };
  const dday = v => v == null ? "—" : v >= 0 ? "D-" + v : "만료 +" + (-v) + "일";
  const ddayStyle = v => v != null && v < 0 ? "color:var(--crit); font-weight:700"
    : v != null && v <= 7 ? "color:#B45309; font-weight:700" : "";
  const lotRow = l => `<tr>
      <td class="auto" style="padding-left:26px;">└</td>
      <td class="r">${l.made
        ? `<button class="uselink num" data-golot="${l.made}" title="이 생산일의 기록 보기">${l.made}</button>`
        : '<span class="auto">미상 (이월)</span>'}</td>
      <td class="r">${NF(l.qty)}</td>
      <td class="r">${l.days_kept != null ? l.days_kept + "일" : "—"}</td>
      <td class="r">${l.planned
        ? `${l.expiry || "—"} <span class="auto" style="font-size:10.5px">(생산실적)</span>`
        : (canLot
          ? `<input class="mini-input datepick" type="text" readonly placeholder="📅 소비기한" data-lexp data-pid="${l.product_id}" data-made="${esc(l.made)}"
               value="${esc(l.expiry || "")}" style="width:135px" title="이 LOT의 소비기한 — 비우면 제품 소비일로 자동 계산">`
          : (l.expiry || "—"))}</td>
      <td class="r" style="${ddayStyle(l.days_left)}">${dday(l.days_left)}</td>
      <td>${LOT_CHIP[l.status]}</td>
      <td>${canLot ? `<button class="btn ghost sm" style="color:var(--crit)"
        data-disp="${l.product_id}" data-made="${esc(l.made)}" data-exp="${esc(l.expiry || "")}" data-qty="${l.qty}">폐기</button>` : ""}</td></tr>`;
  // 그룹 = 급한 순 정렬 (만료 → 임박 → 정상 → 기한미상, 같은 상태끼리는 D-day 오름차순)
  const gmeta = {};
  groups.forEach(pid => {
    const ls = byPid[pid];
    gmeta[pid] = {
      worst: ls.reduce((w, l) => ORDER[l.status] < ORDER[w.status] ? l : w, ls[0]),
      minD: ls.reduce((m, l) => l.days_left != null && (m == null || l.days_left < m) ? l.days_left : m, null),
    };
  });
  groups.sort((a, b) => (ORDER[gmeta[a].worst.status] - ORDER[gmeta[b].worst.status])
    || ((gmeta[a].minD ?? 9e9) - (gmeta[b].minD ?? 9e9))
    || byPid[a][0].name.localeCompare(byPid[b][0].name, "ko"));
  $("lotBody").innerHTML = groups.map(pid => {
    const ls = byPid[pid];
    const total = ls.reduce((s, l) => s + l.qty, 0);
    const { worst, minD } = gmeta[pid];
    const minExp = ls.filter(l => l.expiry).map(l => l.expiry).sort()[0] || "";
    // 임박·만료가 있는 제품은 자동 펼침 (사용자 토글은 세션 동안 유지)
    const open = LOT.openMap[pid] ?? (ORDER[worst.status] <= 1);
    const thumb = ls[0].image
      ? `<img src="/image/${encodeURIComponent(ls[0].image)}" style="width:26px; height:26px; object-fit:cover; border-radius:5px; border:1px solid var(--line); vertical-align:middle; margin-right:6px;">`
      : "";
    const head = `<tr class="lotg" data-lg="${pid}">
      <td><span class="tri">${open ? "▾" : "▸"}</span>
        ${thumb}<button class="uselink" data-phist="${pid}">${esc(ls[0].name)}</button></td>
      <td class="r auto" style="font-weight:500">LOT ${ls.length}개</td>
      <td class="r">${NF(Math.round(total * 1000) / 1000)}</td>
      <td class="r auto" style="font-weight:500">—</td>
      <td class="r auto" style="font-weight:500">${minExp ? "~" + minExp : "—"}</td>
      <td class="r" style="${ddayStyle(minD)}">${dday(minD)}</td>
      <td>${LOT_CHIP[worst.status]}</td><td></td></tr>`;
    return head + (open ? ls.map(lotRow).join("") : "");
  }).join("")
    || `<tr><td colspan="8" class="auto">${LOT.filter === "warn" ? "임박·만료 LOT이 없습니다 👍" : "재고가 있는 LOT이 없습니다 — 생산을 저장하면 생산일자별 LOT이 생깁니다"}</td></tr>`;
  renderShipHist();
  renderDispHist();
}
// 기간 필터 라벨 (둘 다 비면 전체, 같으면 하루, 아니면 범위)
function dateScope(from, to) {
  if (!from && !to) return "전체";
  if (from && from === to) return from;
  return `${from || "처음"}~${to || "현재"}`;
}
// 출고 이력(납품) — 소비기한·거래처 확인용 · 기간·개수 필터
function renderShipHist() {
  const d = LOT.data; if (!d) return;
  const sq = (LOT.shipQ || "").toLowerCase();
  const all = d.shipments || [];
  let filt = all;
  if (LOT.shipFrom) filt = filt.filter(r => r.date >= LOT.shipFrom);
  if (LOT.shipTo) filt = filt.filter(r => r.date <= LOT.shipTo);
  if (sq) filt = filt.filter(r => (r.name + " " + r.partner).toLowerCase().includes(sq));
  const lim = LOT.shipLimit || 0;
  const list = lim > 0 ? filt.slice(0, lim) : filt;
  const scope = dateScope(LOT.shipFrom, LOT.shipTo);
  $("shipHistCnt").textContent = (lim > 0 && filt.length > lim)
    ? `${list.length}건 표시 / ${scope} ${filt.length}건 (전체 ${all.length})`
    : `${list.length}건 / ${scope}${(LOT.shipFrom || LOT.shipTo) ? "" : " " + all.length + "건"}`;
  $("shipHistBody").innerHTML = list.map(r => `<tr>
      <td><button class="uselink num" data-golot="${r.date}" title="이 날짜 기록 보기">${r.date}</button></td>
      <td><b>${esc(r.name)}</b></td>
      <td>${esc(r.partner)}</td>
      <td class="r">${NF(r.qty)}</td>
      <td class="r auto">${r.prod_date ? r.prod_date : "—"}</td></tr>`).join("")
    || `<tr><td colspan="5" class="auto">출고 이력이 없습니다</td></tr>`;
}
// 폐기 이력 — 날짜·개수 필터
function renderDispHist() {
  const d = LOT.data; if (!d) return;
  const canLot = canLotManage();
  const dq = (LOT.dispQ || "").toLowerCase();
  const all = d.disposals || [];
  let filt = all;
  if (LOT.dispFrom) filt = filt.filter(r => r.date >= LOT.dispFrom);
  if (LOT.dispTo) filt = filt.filter(r => r.date <= LOT.dispTo);
  if (dq) filt = filt.filter(r => (r.name || "").toLowerCase().includes(dq));
  const lim = LOT.dispLimit || 0;
  const list = lim > 0 ? filt.slice(0, lim) : filt;
  const scope = dateScope(LOT.dispFrom, LOT.dispTo);
  $("dispHistCnt").textContent = (lim > 0 && filt.length > lim)
    ? `${list.length}건 표시 / ${scope} ${filt.length}건 (전체 ${all.length})`
    : `${list.length}건 / ${scope}${(LOT.dispFrom || LOT.dispTo) ? "" : " " + all.length + "건"}`;
  $("dispBody").innerHTML = list.map(r => `<tr>
      <td>${r.date}</td><td><b>${esc(r.name)}</b></td>
      <td class="r">${r.prod_date || "—"}${r.expiry ? `<div class="auto" style="font-size:11px;">기한 ${esc(r.expiry)}</div>` : ""}</td><td class="r">${NF(r.qty)}</td>
      <td>${esc(r.reason || "—")}</td><td class="auto">${esc(r.note || "")}</td>
      <td>${canLot ? `<button class="btn ghost sm" data-dispundo="${r.id}">취소</button>` : ""}</td></tr>`).join("")
    || `<tr><td colspan="7" class="auto">폐기 이력이 없습니다</td></tr>`;
}
// LOT 관리(폐기·소비기한)는 생산 담당만 — guest는 보기 전용
function canLotManage() {
  return ROLE === "admin" || (ROLE !== "guest" && MYDUTY.has("lot"));
}
$("lotTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-lf]"); if (!b) return;
  document.querySelectorAll("#lotTabs button").forEach(x => x.classList.toggle("on", x === b));
  LOT.filter = b.dataset.lf; renderLot();
});
$("lotFilter").addEventListener("input", e => { LOT.q = e.target.value.trim(); renderLot(); });
$("lotFilter").addEventListener("focus", () => {
  $("qaProducts").innerHTML = M.product.map(o => `<option value="${esc(o.name)}">`).join("");
});
$("lotLimit").addEventListener("change", e => { LOT.lotLimit = +e.target.value; renderLot(); });
// 출고 이력 필터
$("shipHistFilter").addEventListener("input", e => { LOT.shipQ = e.target.value.trim(); renderShipHist(); });
$("shipHistFilter").addEventListener("focus", () => {
  $("qaProducts").innerHTML = M.product.map(o => `<option value="${esc(o.name)}">`).join("");
});
$("shipHistFrom").addEventListener("change", e => { LOT.shipFrom = e.target.value; renderShipHist(); });
$("shipHistTo").addEventListener("change", e => { LOT.shipTo = e.target.value; renderShipHist(); });
$("shipHistDateClear").addEventListener("click", () => {
  LOT.shipFrom = ""; LOT.shipTo = ""; $("shipHistFrom").value = ""; $("shipHistTo").value = ""; renderShipHist();
});
$("shipHistLimit").addEventListener("change", e => { LOT.shipLimit = +e.target.value; renderShipHist(); });
// 폐기 이력 필터
$("dispHistFilter").addEventListener("input", e => { LOT.dispQ = e.target.value.trim(); renderDispHist(); });
$("dispHistFilter").addEventListener("focus", () => {
  $("qaProducts").innerHTML = M.product.map(o => `<option value="${esc(o.name)}">`).join("");
});
$("dispHistFrom").addEventListener("change", e => { LOT.dispFrom = e.target.value; renderDispHist(); });
$("dispHistTo").addEventListener("change", e => { LOT.dispTo = e.target.value; renderDispHist(); });
$("dispHistDateClear").addEventListener("click", () => {
  LOT.dispFrom = ""; LOT.dispTo = ""; $("dispHistFrom").value = ""; $("dispHistTo").value = ""; renderDispHist();
});
$("dispHistLimit").addEventListener("change", e => { LOT.dispLimit = +e.target.value; renderDispHist(); });
$("shipHistBody").addEventListener("click", e => {
  const go = e.target.closest("[data-golot]");
  if (go) gotoLookup(go.dataset.golot);
});
/* 폐기 모달 — LOT(생산일+소비기한)별로 폐기 수량 지정. made를 주면(LOT 관리의 그 LOT) 그 LOT 전량을 미리 채움 */
let dispCtx = null;
async function openDisp(pid, made, qty, exp) {
  const p = productById(pid);
  dispCtx = { product_id: pid, made: made ?? null, exp: exp || "", lots: [] };
  $("dispTarget").innerHTML = `${esc(p ? p.name : "?")} <span class="auto">(현재고 ${NF(qty)}개)</span>`;
  $("dispDate").value = todayISO();
  $("dispReason").value = "소비기한 만료";
  $("dispNote").value = "";
  $("dispOverlay").classList.add("on");
  await dispLoadLots(true);
}
async function dispLoadLots(prefill) {
  let d = { lots: [] };
  try { d = await api(`/api/lots/${dispCtx.product_id}?date=${$("dispDate").value || todayISO()}&disp=1`); } catch (e) { }
  const keep = {}; (dispCtx.lots || []).forEach(l => { if (l.q) keep[l.made + "|" + l.expiry] = l.q; });
  const by = new Map();   // 같은 생산일·소비기한(거래처별 구간)은 한 줄로
  (d.lots || []).forEach(l => { const k = l.made + "|" + l.expiry; const x = by.get(k) || { made: l.made, expiry: l.expiry, qty: 0, q: "" }; x.qty += Number(l.qty) || 0; by.set(k, x); });
  dispCtx.lots = [...by.values()].map(l => ({ ...l, qty: Math.round(l.qty * 1000) / 1000,
    q: prefill ? (dispCtx.made != null && dispCtx.made !== undefined && l.made === dispCtx.made && (!dispCtx.exp || l.expiry === dispCtx.exp) ? Math.round(l.qty * 1000) / 1000 : "")
      : (keep[l.made + "|" + l.expiry] ?? "") }));
  dispRender();
}
function dispRender() {
  $("dispLots").innerHTML = dispCtx.lots.map((l, i) => `<tr data-dl="${i}">
      <td>${l.made ? esc(l.made) : '<span class="auto">이월(생산일 미상)</span>'}</td><td>${esc(l.expiry || "—")}</td>
      <td class="r" style="font-weight:700;">${NF(l.qty)}</td>
      <td class="r"><input class="mini-input num" data-dlq value="${l.q}" placeholder="0" style="width:96px;" inputmode="decimal"></td>
      <td><button class="btn ghost sm" data-dlall type="button">전량</button></td></tr>`).join("")
    || `<tr><td colspan="5" class="auto" style="padding:12px; text-align:center;">남은 LOT이 없습니다</td></tr>`;
  dispSum();
}
function dispSum() {
  const t = dispCtx.lots.reduce((a, l) => a + (Number(l.q) || 0), 0);
  const over = dispCtx.lots.some(l => (Number(l.q) || 0) - l.qty > 0.5);
  $("dispSum").innerHTML = over ? `<span style="color:var(--crit); font-weight:700;">LOT 재고보다 많이 넣은 줄이 있습니다</span>`
    : `폐기 합계 <b>${NF(t)}개</b>`;
}
$("dispLots").addEventListener("input", e => {
  const inp = e.target.closest("[data-dlq]"); if (!inp) return;
  dispCtx.lots[+inp.closest("tr").dataset.dl].q = inp.value; dispSum();
});
$("dispLots").addEventListener("click", e => {
  const b = e.target.closest("[data-dlall]"); if (!b) return;
  const l = dispCtx.lots[+b.closest("tr").dataset.dl]; l.q = l.qty; dispRender();
});
$("dispAll").onclick = () => { dispCtx.lots.forEach(l => l.q = l.qty); dispRender(); };
$("dispNone").onclick = () => { dispCtx.lots.forEach(l => l.q = ""); dispRender(); };
$("dispDate").addEventListener("change", () => dispLoadLots(false));   // 그 날짜 기준 남은 LOT
window.closeDisp = () => $("dispOverlay").classList.remove("on");
$("dispSave").onclick = async () => {
  const items = dispCtx.lots.filter(l => Number(l.q) > 0).map(l => ({ prod_date: l.made, expiry: l.expiry, qty: Number(l.q) }));
  if (!items.length) return toast("폐기할 LOT에 수량을 입력하세요");
  const bad = dispCtx.lots.find(l => (Number(l.q) || 0) - l.qty > 0.5);
  if (bad) return toast(`LOT ${bad.made || "이월"} · ${bad.expiry || "기한 미상"} 재고 ${NF(bad.qty)}개보다 많습니다`);
  await api("/api/disposal", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ product_id: dispCtx.product_id, items, date: $("dispDate").value,
      reason: $("dispReason").value, note: $("dispNote").value.trim() }) });
  closeDisp();
  toast("폐기 처리됨 — 재고에서 차감되었습니다");
  ANA.raw = null;
  await reloadMaster("product");
  loadLot();
  if (document.querySelector("#scr-items.on")) renderMasters();   // 기준정보에서 폐기했으면 현재고 열 갱신
};
$("lotBody").addEventListener("click", e => {
  const d = e.target.closest("[data-disp]");
  if (d) { const p = productById(+d.dataset.disp); openDisp(+d.dataset.disp, d.dataset.made, p ? Number(p.stock) || +d.dataset.qty : +d.dataset.qty, d.dataset.exp); return; }
  const ph = e.target.closest("[data-phist]");
  if (ph) { openProdHistory(+ph.dataset.phist); return; }
  const go = e.target.closest("[data-golot]");
  if (go) { gotoLookup(go.dataset.golot); return; }   // 생산일 클릭 → 그날 기록 조회로 이동
  const g = e.target.closest("tr.lotg");              // 제품 그룹 행 클릭 = 접기/펼치기
  if (g) {
    const pid = +g.dataset.lg;
    const ORDER = { expired: 0, soon: 1, ok: 2, unknown: 3 };
    const cur = LOT.openMap[pid] ?? (LOT.data.lots.some(l =>
      l.product_id === pid && ORDER[l.status] <= 1));
    LOT.openMap[pid] = !cur;
    renderLot();
  }
});
// LOT별 소비기한 인라인 입력 → 즉시 저장 (비우면 제품 소비일 폴백)
$("lotBody").addEventListener("change", async e => {
  const inp = e.target.closest("[data-lexp]"); if (!inp) return;
  await api("/api/lotexpiry", { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ product_id: +inp.dataset.pid, made: inp.dataset.made, expiry: inp.value }) });
  toast(inp.value ? `소비기한 ${inp.value} 저장됨` : "소비기한 제거됨 — 제품 소비일로 자동 계산");
  loadLot();
});
window.gotoLookup = (date) => {
  document.querySelector('#nav button[data-scr="lookup"]').click();
  lkCal.ym = date.slice(0, 7); lkCal.sel = date; lkCal.render(); loadLookup(date);
};
$("dispBody").addEventListener("click", async e => {
  const u = e.target.closest("[data-dispundo]"); if (!u) return;
  if (!confirm("이 폐기 기록을 취소할까요? 차감됐던 재고가 복구됩니다.")) return;
  await api("/api/disposal/" + u.dataset.dispundo, { method: "DELETE" });
  toast("폐기 취소됨 — 재고 복구");
  ANA.raw = null;
  await reloadMaster("product");
  loadLot();
});
// 만료 LOT 일괄 폐기 — 만료된 LOT 전부를 '소비기한 만료' 사유로 한 번에 처리 (건별 취소 가능)
$("lotBulkDisp").onclick = async () => {
  const expired = (LOT.data?.lots || []).filter(l => l.status === "expired" && l.qty > 0);
  if (!expired.length) return toast("만료된 LOT이 없습니다");
  const lines = expired.map(l => `· ${l.name} — LOT ${l.made || "미상"} · ${NF(l.qty)}개 (만료 +${-l.days_left}일)`);
  if (!confirm(`만료 LOT ${expired.length}건을 전부 폐기 처리할까요?\n(사유: 소비기한 만료 · 폐기 이력에서 건별 취소 가능)\n\n${lines.join("\n")}`)) return;
  let ok = 0, fail = 0;
  for (const l of expired) {
    try {
      await api("/api/disposal", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: l.product_id, prod_date: l.made, qty: l.qty,
          date: todayISO(), reason: "소비기한 만료", note: "일괄 폐기" }) });
      ok++;
    } catch (err) { fail++; }
  }
  toast(`만료 LOT 일괄 폐기: ${ok}건 완료${fail ? ` · ${fail}건 실패` : ""}`);
  ANA.raw = null;
  await reloadMaster("product");
  loadLot();
};

/* ── 숫자패드 (일일 입력 · 배합비의 숫자칸 클릭 시) ── */
const numPad = $("numPad");
let padTarget = null;
let padSkipScrollHide = false;   // Tab 이동 중 focus 스크롤로 패드가 닫히는 것 방지
function padEligible(el) {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === "date") return false;
  if (el.type === "time") return false;   // 출퇴근 시각칸은 브라우저 시계 선택기만 사용 (키패드 겹침 방지)
  if (el.classList.contains("datepick")) return false;   // 날짜칸은 달력 팝업 사용
  if (el.dataset.f === "order_date" || el.dataset.f === "note") return false;
  if (el.hasAttribute("list")) return false;   // 🔍 검색칸(자동완성 datalist)은 글자 입력 — 키패드 제외
  if (el.dataset.nopad !== undefined) return false;   // 🔍 글자 검색칸(datalist 없이 직접 드롭다운) 명시 제외
  if (!el.classList.contains("mini-input")) return false;
  // 배합비 표는 #scr-items 안에 있음 (#mt-bom 요소는 존재하지 않아 배합비 키패드가 안 뜨던 버그 수정)
  // 소비기한 분할 모달·폐기 모달의 숫자칸도 키패드 지원
  return !!(el.closest("#scr-entry") || el.closest("#lotSplitOverlay") || el.closest("#dispOverlay")
    || el.closest("#scr-sched")
    || (el.closest("#scr-items") && mTab === "bom"));
}
function evalExpr(s) {
  s = String(s).replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/,/g, "").trim();
  if (!/^[-0-9.+*/() ]+$/.test(s) || !/\d/.test(s)) return null;
  s = s.replace(/[+\-*/. ]+$/, "");
  try {
    const r = Function('"use strict";return (' + s + ")")();
    return Number.isFinite(r) ? Math.round(r * 1000) / 1000 : null;
  } catch (e) { return null; }
}
/** 키패드 상단: 이전 저장값 ↔ 현재 입력값 (수정 중 원래 값을 확인할 수 있게) */
function renderPadInfo() {
  const box = $("padInfo");
  if (!padTarget) { box.innerHTML = ""; return; }
  const prev = savedValueOf(padTarget);
  const curRaw = String(padTarget.value ?? "").replace(/,/g, "").trim();
  const cur = curRaw === "" ? null : Number(curRaw);
  const fmt = v => v == null || !isFinite(v) ? "—" : NF(Math.round(v * 1000) / 1000);
  let diff = "";
  if (prev != null && cur != null && isFinite(cur)) {
    const d = Math.round((cur - Number(prev)) * 1000) / 1000;
    diff = d === 0 ? '<span class="diff" style="color:var(--ok)">변경 없음</span>'
      : `<span class="diff" style="color:${d > 0 ? "var(--ok)" : "var(--crit)"}">${d > 0 ? "+" : ""}${NF(d)}</span>`;
  }
  box.innerHTML = `<span class="pv prev"><span class="lbl">이전 저장값</span><b>${prev == null ? "—" : fmt(Number(prev))}</b></span>
    ${diff}
    <span class="pv cur" style="text-align:right"><span class="lbl">현재 입력값</span><b>${curRaw === "" ? "—" : (isFinite(cur) ? fmt(cur) : esc(curRaw))}</b></span>`;
}
function showPad(el) {
  padTarget = el;
  numPad.style.display = "grid";
  renderPadInfo();
  const r = el.getBoundingClientRect(), pw = 5 * 50 + 4 * 6 + 20;
  const ph = 4 * 44 + 3 * 6 + 20 + numPad.querySelector("#padInfo").offsetHeight;   // 상단 정보 높이 포함
  let x = Math.min(r.left, innerWidth - pw - 8);
  let y = r.bottom + 6;
  if (y + ph > innerHeight - 8) y = r.top - ph - 6;
  numPad.style.left = Math.max(8, x) + "px";
  numPad.style.top = Math.max(8, y) + "px";
}
function hidePad() { numPad.style.display = "none"; padTarget = null; }
/** 수식(45*3 등)이 남아 있으면 계산해 값으로 확정 — 계산 불가면 false (이동·닫기 중단) */
function padCommit(t) {
  if (/[+*/]|(?<=\d)-/.test(t.value)) {
    const r = evalExpr(t.value);
    if (r == null) { toast("수식을 계산할 수 없습니다"); return false; }
    t.value = r;
    t.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return true;
}
/** Tab 이동 대상 — 같은 화면(모달) 안의 보이는 숫자칸들을 화면 순서대로 */
function padInputs(el) {
  const scope = el.closest("#lotSplitOverlay, #dispOverlay, #scr-entry, #scr-items, #scr-sched") || document;
  return [...scope.querySelectorAll("input.mini-input")]
    .filter(x => padEligible(x) && !x.disabled && !x.readOnly && x.offsetParent !== null);
}
document.addEventListener("focusin", e => { if (padEligible(e.target)) showPad(e.target); });
document.addEventListener("click", e => { if (padEligible(e.target)) showPad(e.target); });
// 숫자칸 키보드 — Enter = 확인(수식 계산 후 닫기), Tab = 다음 숫자칸 (Shift+Tab = 이전)
document.addEventListener("keydown", e => {
  if (!padEligible(e.target)) return;
  if (e.key !== "Enter" && e.key !== "Tab") return;
  const el = e.target;
  if (!padCommit(el)) { e.preventDefault(); return; }   // 수식 오류면 그 칸에 머무름
  if (e.key === "Enter") { e.preventDefault(); hidePad(); el.blur(); return; }
  const list = padInputs(el);
  const to = list[list.indexOf(el) + (e.shiftKey ? -1 : 1)];
  if (!to) return;                                      // 처음·끝이면 기본 Tab 동작에 맡김
  e.preventDefault();
  // focus()가 그 칸을 보이게 스크롤하면 scroll 핸들러가 패드를 닫아버린다 —
  // 이동하는 동안만 닫기를 막고, 스크롤이 끝난 위치에 패드를 다시 띄운다.
  padSkipScrollHide = true;
  to.focus(); to.select();                              // 바로 덮어쓸 수 있게 선택 상태로
  setTimeout(() => { padSkipScrollHide = false; if (document.activeElement === to) showPad(to); }, 60);
});
numPad.addEventListener("mousedown", e => {
  e.preventDefault();                       // 버튼을 눌러도 입력칸 포커스 유지
  const b = e.target.closest("button[data-k]"); if (!b || !padTarget) return;
  const k = b.dataset.k;
  if (k === "OK") {
    const t = padTarget;
    if (!padCommit(t)) return;
    hidePad(); t.blur(); return;
  }
  let v = padTarget.value;
  if (k === "C") v = "";
  else if (k === "⌫") v = v.slice(0, -1);
  else if ("+-*/".includes(k)) v = v.replace(/[+\-*/]$/, "") + k;   // 연산자 연타 방지
  else v += k;
  padTarget.value = v;
  padTarget.dispatchEvent(new Event("input", { bubbles: true }));   // 데이터 바인딩 + 자동계산
  renderPadInfo();                                                 // 현재 입력값·차이 갱신
});
// 키보드로 직접 칠 때도 현재 입력값 표시 갱신
document.addEventListener("input", e => {
  if (padTarget && e.target === padTarget) renderPadInfo();
});
document.addEventListener("mousedown", e => {
  if (numPad.style.display === "none") return;
  if (e.target.closest("#numPad")) return;
  if (padEligible(e.target)) return;        // 다른 숫자칸 클릭 → focusin이 재배치
  hidePad();
});
window.addEventListener("scroll", () => { if (!padSkipScrollHide) hidePad(); }, true);
// 수식(45*3 등)을 남긴 채 칸을 떠나면 자동 계산
document.addEventListener("change", e => {
  if (!padEligible(e.target)) return;
  if (/[+*/]|(?<=\d)-/.test(e.target.value)) {
    const r = evalExpr(e.target.value);
    if (r != null) {
      e.target.value = r;
      e.target.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
});

/* ── 숫자칸 글자 입력 경고 — 숫자·콤마·소수점·사칙연산 수식만 허용 ── */
function isNumericField(el) {
  if (!(el instanceof HTMLInputElement) || el.type === "date") return false;
  if (el.hasAttribute("list")) return false;                                  // 검색칸
  if (el.dataset.f === "order_date" || el.dataset.f === "note" || el.dataset.bf === "note")
    return false;                                                             // 메모성 텍스트칸
  return (el.classList.contains("mini-input") && el.classList.contains("num"))
      || el.matches('#mstForm [inputmode="decimal"]');
}
let _numWarnAt = 0;
document.addEventListener("input", e => {
  const el = e.target;
  if (!isNumericField(el)) return;
  if (el.dataset._numClean) return;   // 아래 재발화 루프 방지
  if (!/[^\d+\-*/.,()×÷−\s]/.test(el.value)) { el.classList.remove("bad-num"); return; }
  // 허용 외 문자는 즉시 제거 (진짜 차단) — 잠깐 빨갛게 + 안내
  const pos = el.selectionStart;
  const removed = (el.value.match(/[^\d+\-*/.,()×÷−\s]/g) || []).length;
  el.value = el.value.replace(/[^\d+\-*/.,()×÷−\s]/g, "");
  try { el.setSelectionRange(Math.max(0, pos - removed), Math.max(0, pos - removed)); } catch (_) {}
  el.dataset._numClean = "1";
  el.dispatchEvent(new Event("input", { bubbles: true }));   // 정리된 값을 상태에 재반영
  delete el.dataset._numClean;
  el.classList.add("bad-num");
  setTimeout(() => el.classList.remove("bad-num"), 900);
  if (Date.now() - _numWarnAt > 2500) {   // 토스트 도배 방지
    toast("숫자만 입력할 수 있습니다 (수식 45*3 가능) — 글자는 자동으로 지워집니다");
    _numWarnAt = Date.now();
  }
});

/* ── 모달 공통 닫기 ───────────────────
   메일 작성(poMailOverlay)은 배경 클릭으로 닫지 않는다 — 작성 중인 메일이 실수로 사라지지 않게 (닫기는 [취소] 버튼으로) */
["mstOverlay", "useOverlay", "stopOverlay", "anaOverlay", "dispOverlay", "lotSplitOverlay", "packSetOverlay", "staffDayOverlay", "poOverlay", "meOverlay", "poListOverlay", "poViewOverlay", "poRecvOverlay", "poCsvOverlay", "poSettleOverlay", "poBulkOverlay", "monthRepOverlay", "planOverlay", "sentViewOverlay", "ledgerOverlay"].forEach(id => {
  $(id).addEventListener("click", e => { if (e.target.id === id) $(id).classList.remove("on"); });
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    ["mstOverlay", "useOverlay", "stopOverlay", "anaOverlay", "packSetOverlay", "staffDayOverlay", "poOverlay", "poMailOverlay", "meOverlay", "poListOverlay", "poViewOverlay", "poRecvOverlay", "poCsvOverlay", "poSettleOverlay", "poBulkOverlay", "monthRepOverlay", "planOverlay", "sentViewOverlay", "ledgerOverlay"].forEach(id => $(id).classList.remove("on"));
    hidePad();
  }
});

/* ── 관리 도구 (admin): 백업/복원 + 데이터 점검 ── */
function setAdminTab(tab) {
  document.querySelectorAll("#adminTabs [data-atab]").forEach(b => b.classList.toggle("on", b.dataset.atab === tab));
  document.querySelectorAll("#adminOverlay .admin-pane").forEach(p => p.style.display = p.dataset.apane === tab ? "" : "none");
  const md = $("adminOverlay").querySelector(".modal");
  md.style.width = tab === "nav" ? "780px" : ""; md.style.maxWidth = tab === "nav" ? "96vw" : "560px";   // 메뉴 편집은 넓게
  if (tab === "nav" && !NAVED.dirty) navEdOpen();
}
document.getElementById("adminTabs")?.addEventListener("click", e => {
  const b = e.target.closest("[data-atab]"); if (b) setAdminTab(b.dataset.atab);
});
async function openAdmin() {
  $("adminOverlay").classList.add("on");
  $("integOut").innerHTML = "";
  $("integFix").style.display = "none";
  $("updApply").style.display = "none";
  $("updNotes").textContent = "";
  $("updMsg").textContent = "";
  UPD.latest = null;
  NAVED.dirty = false;   // 저장 안 한 메뉴 편집은 관리 창을 다시 열면 버림
  setAdminTab("upd");   // 열 때 항상 첫 탭(업데이트)
  loadBackups();
  loadBackupSettings();
  loadTunnel();
  loadFirewall();
  updCheck(true);   // 열 때 조용히 현재 버전 표시(있으면 새 버전도)
}
window.closeAdmin = () => $("adminOverlay").classList.remove("on");
$("btnAdmin").onclick = () => { openAdmin(); applyTheme(); };

/* ── 왼쪽 메뉴 구성 — 관리 > 메뉴 편집 (admin): 이름·순서·그룹/하위 그룹·숨기기. 서버 저장 → 모든 사용자 공통.
   메뉴 버튼은 새로 만들지 않고 그대로 옮겨 붙인다 (권한별 표시·배지 id·클릭 처리 유지).
   저장본에 없는 메뉴(새 버전에서 추가된 화면)는 원래 그룹, 없으면 맨 아래에 자동으로 붙는다. */
const NAV_CHEV = '<svg class="chev" width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NAVBTN = {}, NAV_ORIG = {};   // 메뉴 키 → 버튼 / 원래 이름
const NAV = { items: [], ver: "" };
function navParseDom(box) {   // 처음 HTML의 메뉴 구성 → 기본값
  const out = [];
  [...box.children].forEach(el => {
    if (el.matches("button[data-scr], button#navLedger")) {
      const key = el.dataset.scr || el.id;
      NAVBTN[key] = el; NAV_ORIG[key] = el.querySelector("em").textContent;
      out.push({ t: "menu", key, label: "", hidden: false });
    } else if (el.matches(".nav-sep, .nav-subsep")) {
      out.push({ t: "group", id: el.dataset.grp || el.dataset.subgrp, label: el.querySelector("span").textContent,
        items: navParseDom(el.nextElementSibling) });
    }
  });
  return out;
}
const NAV_DEFAULT = navParseDom($("nav"));
function navWalk(items, fn, depth = 0, parent = null) {
  items.forEach((n, i) => { fn(n, items, i, depth, parent); if (n.t === "group") navWalk(n.items, fn, depth + 1, n); });
}
function navMerge(saved) {   // 저장본 + 기본값: 없어진 메뉴는 빼고, 새 메뉴는 원래 그룹에 추가
  const items = JSON.parse(JSON.stringify(saved || NAV_DEFAULT));
  const seen = new Set();
  const clean = arr => arr.filter(n => {
    if (n.t === "group") { n.items = clean(n.items || []); return true; }
    if (!NAVBTN[n.key] || seen.has(n.key)) return false;
    seen.add(n.key); return true;
  });
  const out = clean(items);
  navWalk(NAV_DEFAULT, (n, _a, _i, _d, parent) => {
    if (n.t !== "menu" || seen.has(n.key)) return;
    let host = null;
    if (parent) navWalk(out, g => { if (g.t === "group" && g.id === parent.id) host = g; });
    const arr = host ? host.items : out, nn = { t: "menu", key: n.key, label: "", hidden: false };
    const prev = _i > 0 ? _a[_i - 1] : null, pi = prev && prev.t === "menu" ? arr.findIndex(x => x.key === prev.key) : -1;
    if (pi >= 0) arr.splice(pi + 1, 0, nn); else if (_i === 0 && host) arr.unshift(nn); else arr.push(nn);
    seen.add(n.key);
  });
  return out;
}
function navHideEmpty() {   // 보이는 메뉴가 하나도 없는 그룹은 제목도 숨김 (권한·숨기기·빈 그룹)
  $("nav").querySelectorAll(".nav-sep, .nav-subsep").forEach(sep => {
    const any = [...sep.nextElementSibling.querySelectorAll("button")]
      .some(b => !b.classList.contains("nav-off") && b.style.display !== "none");
    sep.style.display = any ? "" : "none";
  });
}
function navSyncHeading(scr, orig, name) {   // 화면 안 큰 제목에 메뉴 이름이 있으면 같이 바꿈 (예: 📊 매입 통계)
  const h = document.querySelector(`#scr-${scr} h2`); if (!h) return;
  h.childNodes.forEach(t => {
    if (t.nodeType !== 3) return;
    if (t.navOrig === undefined) t.navOrig = t.textContent;
    if (t.navOrig.includes(orig)) t.textContent = t.navOrig.replace(orig, name);
  });
}
function navApply(items) {
  NAV.items = items;
  const nav = $("nav"), mode = $("navModeToggle");
  Object.values(NAVBTN).forEach(b => b.remove());
  [...nav.children].forEach(el => { if (el !== mode) el.remove(); });
  const build = (arr, depth) => {
    const frag = document.createDocumentFragment();
    arr.forEach(n => {
      if (n.t === "menu") {
        const b = NAVBTN[n.key], name = n.label || NAV_ORIG[n.key];
        b.querySelector("em").textContent = name;
        b.classList.toggle("nav-off", !!n.hidden);
        b.style.paddingLeft = depth >= 3 ? "36px" : "";
        if (b.dataset.scr) { TITLES[b.dataset.scr] = name; navSyncHeading(b.dataset.scr, NAV_ORIG[n.key], name); }
        frag.appendChild(b);
      } else {
        const sub = depth > 0, sep = document.createElement("div"), body = document.createElement("div");
        sep.className = sub ? "nav-subsep" : "nav-sep"; body.className = sub ? "nav-subgrp" : "nav-grp";
        sep.dataset[sub ? "subgrp" : "grp"] = n.id; body.dataset[sub ? "subgrp" : "grp"] = n.id;
        const sp = document.createElement("span"); sp.textContent = n.label;
        sep.appendChild(sp); sep.insertAdjacentHTML("beforeend", NAV_CHEV);
        if (depth >= 2) sep.style.marginLeft = "24px";
        body.appendChild(build(n.items, depth + 1));
        frag.append(sep, body);
      }
    });
    return frag;
  };
  nav.insertBefore(build(items, 0), mode);
  applyNavGroups(); applyNavSub(); applyNavPin(); navHideEmpty();
  const cur = nav.querySelector("button.on[data-scr]");
  if (cur) { navEnsureGroupOpen(cur.dataset.scr); $("scrTitle").textContent = TITLES[cur.dataset.scr]; }
}
async function navLayoutLoad() {
  let d = { layout: null, ver: "" };
  try { d = await api("/api/navlayout"); } catch (e) { }
  NAV.ver = d.ver || "";
  navApply(navMerge(d.layout));
}
// ── 메뉴 편집 화면 ──
const NAVED = { items: [], dirty: false, flat: [], drag: null };
function navEdOpen() { NAVED.items = JSON.parse(JSON.stringify(NAV.items)); NAVED.dirty = false; navEdRender(); }
const navSubDepth = n => n.t === "group" ? 1 + Math.max(0, ...n.items.map(navSubDepth)) : 0;   // 이 항목이 차지하는 그룹 단수
const navContains = (g, n) => g === n || (g.t === "group" && g.items.some(x => navContains(x, n)));
function navCanPlace(n, group, level) {   // group(level 단계) 안에 n을 넣을 수 있나 — 자기 안으로 불가, 그룹은 3단계까지
  if (navContains(n, group)) return false;
  return level + navSubDepth(n) <= 2;
}
function navEdRender() {
  const flat = []; navWalk(NAVED.items, (n, arr, i, depth, parent) => flat.push({ n, arr, i, depth, parent }));
  NAVED.flat = flat;
  const groups = flat.filter(x => x.n.t === "group");
  $("nedTree").innerHTML = flat.map((x, idx) => {
    const { n, depth, parent, arr, i } = x, g = n.t === "group";
    const opts = `<option value="">최상위</option>` + groups.filter(o => navCanPlace(n, o.n, o.depth))
      .map(o => `<option value="${esc(o.n.id)}" ${parent === o.n ? "selected" : ""}>${"　".repeat(o.depth)}${esc(o.n.label || "(이름 없음)")}</option>`).join("");
    return `<div class="ned-row ${g ? "grp" : ""} ${n.hidden ? "off" : ""}" data-i="${idx}" style="margin-left:${depth * 20}px;">
      <span class="ned-grip" title="끌어서 옮기기">⠿</span><span>${g ? "📁" : ""}</span>
      <input data-nf="label" value="${esc(n.label || (g ? "" : NAV_ORIG[n.key] || ""))}" placeholder="${g ? "그룹 이름" : esc(NAV_ORIG[n.key] || "")}" maxlength="30"
        ${g ? "" : `title="원래 이름: ${esc(NAV_ORIG[n.key] || "")} — 비워 두면 원래 이름"`}>
      <button data-na="up" title="위로" ${!parent && i === 0 ? "disabled" : ""}>▲</button>
      <button data-na="down" title="아래로" ${!parent && i === arr.length - 1 ? "disabled" : ""}>▼</button>
      <select data-nf="parent" title="어느 그룹에 넣을지">${opts}</select>
      ${g ? `${depth < 2 ? '<button data-na="addsub" title="이 그룹 안에 하위 그룹 만들기">＋하위</button>' : ""}<button data-na="del" title="그룹만 지우기 — 안의 메뉴는 바깥으로 나옵니다">삭제</button>`
        : `<label style="display:inline-flex; align-items:center; gap:3px; font-size:11.5px; font-weight:400; cursor:pointer;" title="체크 해제 = 모든 사용자의 왼쪽 메뉴에서 숨김"><input type="checkbox" data-nf="show" ${n.hidden ? "" : "checked"}>표시</label>`}
    </div>`;
  }).join("");
}
function navEdMove(n, targetArr, index) {   // n을 지금 자리에서 빼서 targetArr[index]에 넣기
  const x = NAVED.flat.find(f => f.n === n);
  x.arr.splice(x.i, 1);
  if (targetArr === x.arr && index > x.i) index--;
  targetArr.splice(index, 0, n);
  NAVED.dirty = true; navEdRender();
}
const navFlatOf = n => NAVED.flat.find(f => f.n === n);
$("nedTree").addEventListener("input", e => {
  if (e.target.dataset.nf !== "label") return;
  NAVED.flat[+e.target.closest(".ned-row").dataset.i].n.label = e.target.value;
  NAVED.dirty = true;
});
$("nedTree").addEventListener("change", e => {
  const row = e.target.closest(".ned-row"); if (!row) return;
  const x = NAVED.flat[+row.dataset.i], f = e.target.dataset.nf;
  if (f === "label") { navEdRender(); return; }   // 그룹 이름이 위치 목록에도 반영되도록
  if (f === "show") { x.n.hidden = !e.target.checked; NAVED.dirty = true; navEdRender(); return; }
  if (f === "parent") {
    const g = groupById(e.target.value);
    const target = g ? g.items : NAVED.items;
    navEdMove(x.n, target, target.length);
  }
});
function groupById(id) { let hit = null; if (id) navWalk(NAVED.items, g => { if (g.t === "group" && g.id === id) hit = g; }); return hit; }
$("nedTree").addEventListener("click", e => {
  const b = e.target.closest("[data-na]"); if (!b) return;
  const x = NAVED.flat[+b.closest(".ned-row").dataset.i], { n, arr, i, parent } = x, a = b.dataset.na;
  if (a === "up" || a === "down") {
    const up = a === "up";
    if (up ? i > 0 : i < arr.length - 1) { arr.splice(i, 1); arr.splice(up ? i - 1 : i + 1, 0, n); NAVED.dirty = true; navEdRender(); }
    else if (parent) { const p = navFlatOf(parent); navEdMove(n, p.arr, up ? p.i : p.i + 1); }   // 그룹 끝에서 더 움직이면 그룹 밖으로
    return;
  }
  if (a === "addsub") { navEdNewGroup(n.items); return; }
  if (a === "del") {   // 그룹만 지우고 안의 항목은 그 자리로
    arr.splice(i, 1, ...n.items); NAVED.dirty = true; navEdRender();
  }
});
function navEdNewGroup(arr) {
  const id = "g" + Date.now().toString(36);
  arr.push({ t: "group", id, label: "새 그룹", items: [] });
  const o = navOpenSet(); o.add(id); navSaveSet(o);
  const so = navSubOpenSet(); so.add(id); navSubSaveSet(so);
  NAVED.dirty = true; navEdRender();
  const inp = [...$("nedTree").querySelectorAll(".ned-row")].find(r => NAVED.flat[+r.dataset.i].n.id === id)?.querySelector('[data-nf="label"]');
  if (inp) { inp.scrollIntoView({ block: "nearest" }); inp.focus(); inp.select(); }
}
$("nedAddGroup").onclick = () => navEdNewGroup(NAVED.items);
// 끌어서 옮기기 — ⠿를 잡고 이동: 행의 위쪽 = 앞에, 아래쪽 = 뒤에, 그룹 가운데 = 그 안으로 (마우스·터치 공용)
function navDropInfo(e) {
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const row = hit && hit.closest(".ned-row"); if (!row || NAVED.drag == null) return null;
  const to = NAVED.flat[+row.dataset.i], from = NAVED.flat[NAVED.drag];
  const rect = row.getBoundingClientRect(), ratio = (e.clientY - rect.top) / rect.height;
  const zone = ratio < .3 ? "before" : ratio > .7 ? "after" : (to.n.t === "group" ? "in" : (ratio < .5 ? "before" : "after"));
  if (navContains(from.n, to.n)) return null;   // 자기 자신·자기 안으로는 불가
  if (zone === "in") { if (!navCanPlace(from.n, to.n, to.depth)) return null; }
  else if (to.depth - 1 + navSubDepth(from.n) > 2) return null;
  return { row, to, from, zone };
}
const navClearDrop = () => $("nedTree").querySelectorAll(".ned-row").forEach(r => r.classList.remove("ned-before", "ned-after", "ned-in"));
$("nedTree").addEventListener("pointerdown", e => {
  if (!e.target.classList.contains("ned-grip")) return;
  e.preventDefault();
  const srcRow = e.target.closest(".ned-row"), tree = $("nedTree");
  NAVED.drag = +srcRow.dataset.i;
  srcRow.classList.add("ned-drag");
  const move = ev => {
    navClearDrop();
    const d = navDropInfo(ev);
    if (d) d.row.classList.add("ned-" + d.zone);
    const r = tree.getBoundingClientRect();   // 목록 끝으로 가면 자동 스크롤
    if (ev.clientY < r.top + 28) tree.scrollTop -= 14; else if (ev.clientY > r.bottom - 28) tree.scrollTop += 14;
  };
  const up = ev => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    const d = ev.type === "pointerup" ? navDropInfo(ev) : null;
    navClearDrop(); srcRow.classList.remove("ned-drag"); NAVED.drag = null;
    if (!d) return;
    if (d.zone === "in") navEdMove(d.from.n, d.to.n.items, d.to.n.items.length);
    else navEdMove(d.from.n, d.to.arr, d.zone === "before" ? d.to.i : d.to.i + 1);
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
});
$("nedSave").onclick = async () => {
  let bad = false; navWalk(NAVED.items, n => { if (n.t === "group" && !String(n.label || "").trim()) bad = true; });
  if (bad) return toast("그룹 이름을 입력해주세요");
  let r; try { r = await api("/api/navlayout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ layout: NAVED.items }) }); } catch (e) { return; }
  NAV.ver = r.ver;
  navApply(navMerge(NAVED.items));
  NAVED.dirty = false; navEdOpen();
  toast("왼쪽 메뉴에 적용했습니다 — 다른 사용자는 20초 안에 자동으로 바뀝니다");
};
$("nedReset").onclick = async () => {
  if (!confirm("왼쪽 메뉴를 처음 구성으로 되돌릴까요?\n바꾼 이름·순서·그룹이 모두 사라집니다.")) return;
  let r; try { r = await api("/api/navlayout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reset: true }) }); } catch (e) { return; }
  NAV.ver = r.ver;
  navApply(navMerge(null));
  navEdOpen();
  toast("왼쪽 메뉴를 기본값으로 되돌렸습니다");
};

/* ── 화면 테마 (라이트 / 다크 / 시스템) — 이 기기(localStorage 'ms_theme')에 저장 ── */
function _themeEffective(mode) {
  if (mode === "dark" || mode === "light") return mode;
  return (window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
}
function applyTheme(mode) {
  if (mode) { try { localStorage.setItem("ms_theme", mode); } catch (e) {} }
  let m = mode;
  if (!m) { try { m = localStorage.getItem("ms_theme"); } catch (e) {} m = m || "light"; }
  const eff = _themeEffective(m);
  document.documentElement.dataset.theme = eff;
  document.documentElement.dataset.themeMode = m;
  document.querySelectorAll("[data-theme-set]").forEach(b => b.classList.toggle("primary", b.dataset.themeSet === m));
  const lbl = $("themeCur");
  if (lbl) lbl.textContent = "현재 테마: " + ({ light: "라이트", dark: "다크", system: "시스템 설정 따름" }[m] || m)
    + (m === "system" ? ` (지금 ${eff === "dark" ? "다크" : "라이트"})` : "");
  if (mode) toast(`화면 테마: ${{ light: "라이트", dark: "다크", system: "시스템 따름" }[m] || m}`);
}
document.querySelectorAll("[data-theme-set]").forEach(b => b.onclick = () => applyTheme(b.dataset.themeSet));
if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if ((document.documentElement.dataset.themeMode || "light") === "system") applyTheme("system");
});
applyTheme();   // 저장된 테마 적용(무플래시 스크립트와 동기화)

/* ── 외부 접속(cloudflared 터널) ── */
let TUN = { timer: null };
async function loadTunnel() {
  let d;
  try { d = await api("/api/tunnel"); } catch (e) { return; }
  const on = d.enabled && (d.running || d.starting);
  $("tunToggle").textContent = d.enabled ? "외부 접속 끄기" : "외부 접속 켜기";
  $("tunToggle").classList.toggle("primary", !d.enabled);
  $("tunToggle").disabled = !d.available;
  if (!d.available) {
    $("tunState").innerHTML = '<span style="color:var(--warn)">cloudflared.exe가 프로그램 폴더에 없습니다</span>';
    $("tunUrlRow").style.display = "none"; $("tunSec").textContent = ""; return;
  }
  $("tunState").textContent = !d.enabled ? "꺼짐"
    : d.url ? "🟢 접속 가능" : d.starting ? "주소 만드는 중… (최대 1분)" : (d.error ? "⚠ " + d.error : "연결 대기 중…");
  $("tunState").style.color = d.url ? "var(--ok)" : (d.error && !d.starting ? "var(--warn)" : "var(--muted)");
  if (d.url) { $("tunUrl").value = d.url; $("tunUrlRow").style.display = "flex"; }
  else $("tunUrlRow").style.display = "none";
  $("tunSec").innerHTML = d.enabled
    ? "⚠ 인터넷에 열려 있습니다 — <b>모든 계정 비밀번호를 강력하게</b> 설정하고, 주소는 직원에게만 알려주세요. (로그인 8회 실패 시 10분 차단됩니다)"
    : "";
  // 켜졌는데 아직 주소가 안 나왔으면 잠시 후 다시 확인
  clearTimeout(TUN.timer);
  if (d.enabled && !d.url && $("adminOverlay").classList.contains("on"))
    TUN.timer = setTimeout(loadTunnel, 2500);
}
$("tunToggle").onclick = async () => {
  const turningOn = $("tunToggle").textContent.includes("켜기");
  if (turningOn && !confirm("외부(인터넷) 접속을 켭니다.\n\n· 회사 밖에서도 접속할 수 있는 주소가 만들어집니다\n· 인터넷에 열리므로 계정 비밀번호를 반드시 강력하게 설정하세요\n\n진행할까요?")) return;
  $("tunToggle").disabled = true;
  try {
    await api("/api/tunnel", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on: turningOn }) });
    toast(turningOn ? "외부 접속을 켰습니다 — 주소가 곧 표시됩니다 (채팅에도 올라옵니다)" : "외부 접속을 껐습니다");
  } catch (e) { /* api 토스트 */ }
  finally { $("tunToggle").disabled = false; loadTunnel(); }
};
/* ── 방화벽 점검·다시 허용 (서버 PC 화면에 UAC 허용 창) ── */
async function loadFirewall() {
  $("fwState").textContent = "확인 중… (몇 초 걸립니다)"; $("fwState").style.color = "var(--muted)";
  let d; try { d = await api("/api/firewall"); } catch (e) { $("fwState").textContent = ""; return; }
  if (d.busy) { $("fwState").textContent = "⏳ 서버 PC에 허용 창이 떠 있습니다 — 서버 PC에서 [예]를 눌러주세요"; setTimeout(loadFirewall, 4000); return; }
  if (d.supported === false) { $("fwState").textContent = "Windows가 아니라 해당 없음"; return; }
  if (d.error) { $("fwState").textContent = d.error; return; }
  $("fwState").innerHTML = d.need_fix
    ? `<span style="color:var(--crit); font-weight:700;">❌ 막혀 있음</span> <span class="auto">(${esc(d.profile)} 네트워크 · 차단 규칙 ${d.block}개 · 허용 ${d.allow + d.port}개)</span>`
    : `<span style="color:var(--ok); font-weight:700;">✅ 허용됨</span> <span class="auto">(${esc(d.profile)} 네트워크)</span>`;
}
$("fwCheck").onclick = loadFirewall;
$("fwFix").onclick = async () => {
  if (!confirm("서버 PC 화면에 Windows 허용 창이 뜹니다.\n서버 PC 앞에서 [예]를 눌러야 처리됩니다.\n\n진행할까요?")) return;
  try { await api("/api/firewall/fix", { method: "POST" }); toast("🛡 서버 PC에 허용 창을 띄웠습니다 — [예]를 눌러주세요"); setTimeout(loadFirewall, 3000); } catch (e) { }
};
$("tunCopy").onclick = () => {
  const v = $("tunUrl").value;
  if (!v) return;
  navigator.clipboard?.writeText(v).then(() => toast("주소를 복사했습니다"),
    () => { $("tunUrl").select(); document.execCommand("copy"); toast("주소를 복사했습니다"); });
};

/* ── 내 메일(SMTP) 설정 — 발주서 메일이 각자 자기 계정으로 발송된다 ([내 설정] > 메일) ── */
async function loadSmtp() {
  try {
    const s = await api("/api/mysmtp");
    $("smtpHost").value = s.host || "";
    $("smtpPort").value = s.port || "";
    $("smtpUser").value = s.user || "";
    $("smtpFrom").value = s.from || "";
    $("smtpPass").value = "";
    $("smtpPass").placeholder = s.has_pass ? "저장됨 — 변경 시에만 입력" : "앱 비밀번호";
    $("smtpState").textContent = s.configured ? "✅ 설정됨" : "미설정";
    $("smtpState").style.color = s.configured ? "var(--ok)" : "var(--muted)";
  } catch (e) { /* api가 토스트 */ }
}
$("smtpSave").onclick = async () => {
  try {
    await api("/api/mysmtp", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: $("smtpHost").value, port: $("smtpPort").value,
        user: $("smtpUser").value, pass: $("smtpPass").value, from: $("smtpFrom").value }) });
    toast("내 메일 설정 저장됨 — [📨 테스트 발송]으로 바로 확인해보세요");
    loadSmtp();
  } catch (e) { /* api가 토스트 */ }
};
/* ── 내 사인 — 발주서 서명란용. 업로드 시 흰 배경을 투명 처리(밝기→투명도 변환: 흰색=투명, 진할수록 불투명) ── */
function renderSignPreview() {
  $("signPreview").innerHTML = MYSIGN.img
    ? `<img src="${MYSIGN.img}" alt="사인">`
    : `<span class="auto">등록된 사인이 없습니다 — 발주서에는 <b>${esc(USERNAME || "")}</b> 이름 도장으로 표시됩니다</span>`;
  $("signState").textContent = MYSIGN.img ? "✅ 등록됨" : "";
}
function processSignImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxW = 400;
      const scale = Math.min(1, maxW / img.width);
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      const cx = cv.getContext("2d");
      cx.drawImage(img, 0, 0, cv.width, cv.height);
      const d = cx.getImageData(0, 0, cv.width, cv.height);
      const p = d.data;
      for (let i = 0; i < p.length; i += 4) {
        // 밝기 → 투명도: 흰 배경(밝음)=투명, 펜 선(어두움)=불투명 — 경계도 자연스럽게 처리
        const lum = (p[i] + p[i + 1] + p[i + 2]) / 3;
        const a = Math.max(0, Math.min(255, Math.round((235 - lum) * 255 / 160)));
        p[i + 3] = Math.min(p[i + 3], a);
      }
      cx.putImageData(d, 0, 0);
      resolve(cv.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}
$("signUpload").onclick = () => $("signFile").click();
$("signFile").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (f.size > 10 * 1024 * 1024) return toast("이미지는 10MB 이하만 올릴 수 있습니다");
  try {
    const raw = await new Promise((res, rej) => {
      const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = rej; rd.readAsDataURL(f);
    });
    const png = await processSignImage(raw);
    await api("/api/mysign", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ img: png }) });
    MYSIGN.img = png;
    renderSignPreview();
    toast("✍ 사인 등록됨 — 흰 배경은 투명 처리했습니다 (발주서 서명란에 들어갑니다)");
  } catch (err) { toast("사인 이미지를 처리하지 못했습니다"); }
});
$("signDelete").onclick = async () => {
  if (!MYSIGN.img) return;
  try {
    await api("/api/mysign", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ img: "" }) });
    MYSIGN.img = "";
    renderSignPreview();
    toast("사인이 삭제됐습니다 — 발주서에는 이름 도장으로 표시됩니다");
  } catch (e) { }
};
/* ── 사인 직접 그리기 패드 — 그림판처럼 마우스/터치로 그려서 등록. 획 목록을 보관해 한 획 취소 지원 ── */
const SIGNPAD = { cv: null, cx: null, strokes: [], cur: null };
function signPadRedraw() {
  const { cv, cx } = SIGNPAD;
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
  cx.lineCap = "round"; cx.lineJoin = "round"; cx.strokeStyle = "#111";
  for (const s of SIGNPAD.strokes) {
    cx.lineWidth = s.w;
    cx.beginPath();
    s.pts.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1]));
    if (s.pts.length === 1) cx.lineTo(s.pts[0][0] + 0.1, s.pts[0][1]);   // 클릭만 해도 점이 찍히게
    cx.stroke();
  }
}
(function initSignPad() {
  const cv = $("signPad"); if (!cv) return;
  SIGNPAD.cv = cv; SIGNPAD.cx = cv.getContext("2d");
  signPadRedraw();
  const pos = e => {
    const r = cv.getBoundingClientRect();
    return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height];
  };
  cv.addEventListener("pointerdown", e => {
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (_) { }
    SIGNPAD.cur = { w: +$("signPenW").value, pts: [pos(e)] };
    SIGNPAD.strokes.push(SIGNPAD.cur);
    signPadRedraw();
  });
  cv.addEventListener("pointermove", e => {
    if (!SIGNPAD.cur) return;
    SIGNPAD.cur.pts.push(pos(e));
    signPadRedraw();
  });
  const up = () => { SIGNPAD.cur = null; };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", up);
})();
$("signPadUndo").onclick = () => { SIGNPAD.strokes.pop(); SIGNPAD.cur = null; signPadRedraw(); };
$("signPadClear").onclick = () => { SIGNPAD.strokes = []; SIGNPAD.cur = null; signPadRedraw(); };
$("signPadSave").onclick = async () => {
  if (!SIGNPAD.strokes.length) return toast("먼저 사인을 그려주세요");
  // 잉크 영역만 잘라내기(여백 24px) — 구석에 작게 그려도 서명란에 알맞은 크기로 들어가게
  const { cv } = SIGNPAD;
  const d = SIGNPAD.cx.getImageData(0, 0, cv.width, cv.height).data;
  let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
    const i = (y * cv.width + x) * 4;
    if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 200) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < x0) return toast("먼저 사인을 그려주세요");
  const pad = 24;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(cv.width, x1 + pad); y1 = Math.min(cv.height, y1 + pad);
  const crop = document.createElement("canvas");
  crop.width = x1 - x0; crop.height = y1 - y0;
  crop.getContext("2d").drawImage(cv, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
  try {
    const png = await processSignImage(crop.toDataURL("image/png"));
    await api("/api/mysign", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ img: png }) });
    MYSIGN.img = png;
    renderSignPreview();
    toast("✍ 그린 사인이 등록됐습니다 (발주서 서명란에 들어갑니다)");
  } catch (e) { /* api가 토스트 */ }
};

$("smtpTest").onclick = async () => {
  $("smtpTest").disabled = true;
  $("smtpTest").textContent = "보내는 중…";
  try {
    const r = await api("/api/mysmtp/test", { method: "POST" });
    toast(`📨 테스트 메일을 보냈습니다 → ${r.to} — 받은편지함을 확인해보세요`);
  } catch (e) { /* api가 오류 토스트 (로그인 실패 등 원인 표시) */ }
  finally { $("smtpTest").disabled = false; $("smtpTest").textContent = "📨 테스트 발송"; }
};

/* ── 프로그램 업데이트 ── */
const UPD = { latest: null };
async function updCheck(quiet) {
  $("updMsg").textContent = quiet ? "" : "확인 중…";
  $("updApply").style.display = "none";
  let d;
  try { d = await api("/api/update/check"); }
  catch (e) { $("updMsg").textContent = "확인 실패"; return; }
  $("updCur").textContent = "v" + d.current + (d.frozen ? "" : " (개발)");
  if (d.error) { $("updMsg").textContent = quiet ? "" : "⚠ " + d.error; return; }
  if (!d.latest) { $("updMsg").textContent = ""; return; }
  if (d.newer) {
    UPD.latest = d.latest;
    $("updMsg").innerHTML = `<span style="color:var(--crit); font-weight:700">🆕 새 버전 v${esc(d.latest)}</span>`;
    $("updNotes").textContent = d.notes || "";
    $("updApply").style.display = d.frozen ? "" : "none";
    if (!d.frozen) $("updMsg").innerHTML += ' <span class="auto">— exe 실행 시에만 자동 교체됩니다</span>';
  } else {
    $("updMsg").innerHTML = '<span style="color:var(--ok)">✓ 최신 버전입니다</span>';
    $("updNotes").textContent = "";
  }
}
$("updCheck").onclick = () => updCheck(false);
$("updApply").onclick = async () => {
  if (!UPD.latest) return;
  const online = (CHAT.count || 1) - 1;   // 나 제외 접속자
  if (!confirm(`v${UPD.latest}(으)로 업데이트합니다.\n\n`
    + `• 데이터(DB)는 그대로 유지되고, 교체 전 자동 백업됩니다\n`
    + `• 프로그램이 잠깐 재시작됩니다`
    + (online > 0 ? `\n• 지금 다른 사용자 ${online}명이 접속 중입니다 — 잠시 끊깁니다` : "")
    + `\n\n진행할까요?`)) return;
  $("updApply").disabled = true;
  $("updMsg").textContent = "⬇️ 다운로드 중… 완료되면 자동으로 재시작됩니다 (창이 잠깐 닫힐 수 있어요)";
  try {
    await api("/api/update/apply", { method: "POST" });
    $("updMsg").innerHTML = '✅ 다운로드 완료 — 곧 재시작됩니다. <b>이 창(브라우저)은 30초 뒤 새로고침</b>하세요.';
    setTimeout(() => location.reload(), 30000);
  } catch (e) {
    $("updApply").disabled = false;
    $("updMsg").textContent = "⚠ 업데이트 실패 — 기존 버전이 그대로 유지됩니다";
  }
};
async function loadBackupSettings() {
  try {
    const s = await api("/api/backupsettings");
    $("bkDir").value = s.custom ? s.dir : "";
    $("bkDir").placeholder = "기본 백업 폴더 (" + s.default_dir + ")";
    $("bkInterval").value = s.interval_hours;
    $("bkKeep").value = s.keep_days;
    $("bkDirNow").textContent = "현재 저장 위치: " + s.dir + (s.custom ? "" : " (기본)");
  } catch (e) { /* api 토스트 */ }
}
$("bkPick").onclick = async () => {
  const btn = $("bkPick"); btn.disabled = true; const t0 = btn.textContent; btn.textContent = "선택 창 열림…";
  try {
    const r = await api("/api/pickfolder", { method: "POST" });
    if (r.path) { $("bkDir").value = r.path; toast("폴더 선택됨 — [설정 저장]을 누르세요"); }
  } catch (e) { /* api 토스트 */ }
  finally { btn.disabled = false; btn.textContent = t0; }
};
$("bkSaveCfg").onclick = async () => {
  const body = { dir: $("bkDir").value.trim(),
    interval_hours: Number($("bkInterval").value.replace(/,/g, "")) || 0,
    keep_days: Number($("bkKeep").value.replace(/,/g, "")) || 0 };
  try {
    const r = await api("/api/backupsettings", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    toast("백업 설정을 저장했습니다");
    $("bkDirNow").textContent = "현재 저장 위치: " + r.dir;
    loadBackups();
  } catch (e) { /* api 토스트 */ }
};
async function loadBackups() {
  const list = await api("/api/backups");
  const fmt = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB";
  $("bkList").innerHTML = list.length ? list.map(b => `
    <div style="display:flex; align-items:center; gap:8px; padding:7px 10px; border-bottom:1px solid var(--line-soft); font-size:12.5px;">
      <span class="num" style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis;">${esc(b.name)}</span>
      <span class="auto num" style="font-size:11px;">${b.at} · ${fmt(b.size)}</span>
      <button class="btn ghost sm" data-bkrestore="${esc(b.name)}" style="color:var(--crit)">복원</button>
    </div>`).join("")
    : '<div class="auto" style="padding:10px;">백업이 아직 없습니다 — 프로그램을 실행해 두면 매일 자동 생성됩니다</div>';
}
$("bkNow").onclick = async () => {
  const r = await api("/api/backup", { method: "POST" });
  toast(`💾 백업 완료: ${r.name}`);
  loadBackups();
};
$("bkList").addEventListener("click", async e => {
  const b = e.target.closest("[data-bkrestore]"); if (!b) return;
  const name = b.dataset.bkrestore;
  if (!confirm(`'${name}' 시점으로 복원할까요?\n\n· 현재 DB가 그 시점 상태로 되돌아갑니다\n· 복원 직전 상태도 자동 백업됩니다 (되돌리기 가능)\n· 복원 후 화면이 새로고침됩니다`)) return;
  const r = await api("/api/backup/restore", { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  toast(`복원 완료 — 직전 상태는 ${r.safety} 에 저장됨. 새로고침합니다`);
  setTimeout(() => location.reload(), 1500);
});
$("integRun").onclick = async () => {
  $("integOut").innerHTML = '<span class="auto">점검 중…</span>';
  const d = await api("/api/integrity");
  const line = (label, arr) => arr.length
    ? `<div style="color:var(--crit)">⚠ ${label}: <b>${arr.length}건</b> — ${arr.slice(0, 5).map(esc).join(", ")}${arr.length > 5 ? " …" : ""}</div>`
    : `<div style="color:var(--ok)">✅ ${label}: 이상 없음</div>`;
  $("integOut").innerHTML =
    `<div class="auto" style="font-size:11.5px; margin-bottom:4px;">자재 ${d.materials}종 검사</div>` +
    line("전일재고 체인", d.chain) +
    line("자동차감 정합", d.auto_bad) +
    line("자재 음수 재고", d.negative) +
    line("완제품 음수 재고", d.product_negative) +
    (d.orphans ? `<div style="color:var(--crit)" title="지워진 인원·가동 기록을 가리키는 짝 잃은 데이터">⚠ 연결 끊긴 기록: ${d.orphans}건</div>`
      : '<div style="color:var(--ok)">✅ 연결 끊긴 기록: 없음</div>') +
    (d.ok ? '<div style="margin-top:6px; font-weight:700; color:var(--ok)">데이터가 깨끗합니다 👍</div>' : "");
  $("integFix").style.display = (d.chain.length || d.auto_bad.length) ? "" : "none";
};
$("integFix").onclick = async () => {
  if (!confirm("전 자재의 재고 체인을 재계산합니다.\n(실사 값은 그대로 두고 전일재고·자동차감만 다시 이어 붙입니다)\n진행할까요?")) return;
  const r = await api("/api/integrity/fix", { method: "POST" });
  toast(`🔧 자재 ${r.fixed}종 체인 재계산 완료`);
  $("integRun").click();
};

/* ── 모바일: 햄버거 사이드바 ── */
function sideOpen(on) {
  document.querySelector(".side").classList.toggle("open", on);
  $("sideDim").classList.toggle("on", on);
}
$("menuBtn").onclick = () => sideOpen(!document.querySelector(".side").classList.contains("open"));
$("sideDim").onclick = () => sideOpen(false);
$("nav").addEventListener("click", () => sideOpen(false));   // 메뉴 선택 시 서랍 닫기

/* ══ AI에게 묻기 (Google Gemini 무료 등급) ══════════════════════════
   질문 → 서버가 '질문 문장 + DB 구조'만 AI에 보내 조회 SQL을 받음 → 이 PC에서 읽기 전용 실행 → 표·차트·엑셀 */
const AI = { cfg: null, last: null, favs: [] };
async function aiInit() {
  try { AI.cfg = await api("/api/ai/config"); } catch (e) { AI.cfg = null; }
  const c = AI.cfg;
  // 승인 전 사용자에게도 버튼을 보여 준다 — 누르면 승인 요청 화면
  $("aiFab").style.display = c && (c.enabled || ROLE === "admin") ? "" : "none";
  AI.state = (c && c.state) || {};
  aiFabBadge();
}
// 관리자: 승인 대기 건수 배지
function aiFabBadge() {
  const n = ROLE === "admin" ? Number((AI.state || {}).wait) || 0 : 0;
  $("aiFab").innerHTML = "✨ AI에게 묻기" + (n ? ` <span style="background:#e03131; color:#fff; border-radius:999px; padding:1px 7px; font-size:11.5px;">승인 요청 ${n}</span>` : "");
}
// 20초 폴링(/api/me)에서 AI 상태가 바뀌었으면 바로 반영 — 사용자: 승인·거절 안내 / 관리자: 새 요청 알림
async function aiStatePoll(st) {
  if (!st || !AI.state) return;
  const old = AI.state; if (JSON.stringify(old) === JSON.stringify(st)) return;
  if (ROLE === "admin") {
    AI.state = st; aiFabBadge();
    if ((st.wait || 0) > (old.wait || 0)) toast(`🙋 AI 승인 요청이 ${st.wait}건 있습니다 — [✨ AI에게 묻기]에서 처리하세요`);
    if ($("aiOverlay").classList.contains("on")) aiAdminBar();
    return;
  }
  const was = (old.req || {}), now = (st.req || {});
  if (st.allowed && !old.allowed) toast("✅ AI에게 묻기 사용이 승인되었습니다");
  else if ((st.money || []).length > (old.money || []).length) toast("✅ AI 답변에서 금액 보기가 승인되었습니다 — 다시 질문해 보세요");
  else if (["use", "money"].some(k => now[k] === "no" && was[k] !== "no")) toast("AI 승인 요청이 거절되었습니다 — 관리자에게 문의하세요");
  await aiInit();
  if ($("aiOverlay").classList.contains("on")) aiGate();
}
// 승인 전이면 질문칸 대신 승인 요청 안내
function aiGate() {
  const c = AI.cfg || {}, ok = !!c.allowed;
  $("aiQ").disabled = $("aiAsk").disabled = !ok;
  $("aiChips").style.display = ok ? "flex" : "none";
  $("aiUsage").textContent = ok ? aiUsageText() : "";
  if (ok) { if (AI.gated) { AI.gated = false; $("aiResult").innerHTML = ""; aiRenderChips(); } return true; }
  AI.gated = true; AI.last = null;
  const st = ((AI.state || {}).req || {}).use;
  $("aiResult").innerHTML = `<div style="padding:26px 16px; text-align:center; line-height:1.7;">
    <div style="font-size:30px;">🔒</div><div style="font-size:15px; font-weight:800;">AI에게 묻기는 관리자 승인 후 사용할 수 있습니다</div>
    ${st === "wait" ? `<div style="color:#b45f06; font-weight:700; margin-top:6px;">⏳ 승인 요청을 보냈습니다 — 관리자가 승인하면 바로 사용할 수 있습니다</div>`
      : `<div class="auto" style="margin:4px 0 12px;">${st === "no" ? "이전 요청이 거절되었습니다 — 관리자에게 문의하세요." : "아래 버튼을 누르면 관리자에게 요청이 갑니다."}</div>
         <button class="btn primary" data-aireq="use">🙋 ${st === "no" ? "다시 요청하기" : "사용 승인 요청"}</button>`}</div>`;
  return false;
}
// 금액 승인이 필요한 질문의 답 자리
function aiMoneyBlockHtml(r) {
  const what = (r.labels || []).length ? `<b>${esc(r.labels.join(", "))}</b>` : "<b>가격·금액</b>";
  return `<div style="border:1px solid #f3d19c; background:#fff7e6; border-radius:10px; padding:16px; line-height:1.7;">
    <div style="font-size:15px; font-weight:800;">🔒 가격·금액이 필요한 질문입니다 — 관리자에게 문의하세요</div>
    <div style="font-size:13px;">${what} 보기 승인이 없어 결과를 보여 드리지 않았습니다. 수량·날짜만 묻는 질문은 지금도 답할 수 있습니다.</div>
    <div style="margin-top:10px;">${r.req === "wait" ? `<span style="color:#b45f06; font-weight:700;">⏳ 금액 보기 승인을 요청해 둔 상태입니다</span> ` : ""}
      <button class="btn ${r.req === "wait" ? "ghost sm" : "primary"}" data-aireq="money">🙋 ${r.req === "wait" ? "이 질문으로 다시 요청" : "금액 보기 승인 요청"}</button></div></div>`;
}
async function aiRequest(kind) {
  const b = AI.blocked || {};
  try {
    const r = await api("/api/ai/request", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(kind === "money" ? { kind, keys: b.keys || [], question: b.q || "" } : { kind }) });
    toast(r.already ? "이미 승인되어 있습니다" : "🙋 관리자에게 승인 요청을 보냈습니다");
    await aiInit();
    if (kind === "use") aiGate();
    else { AI.blocked = { ...b, req: "wait" }; $("aiResult").innerHTML = aiMoneyBlockHtml(AI.blocked); }
  } catch (e) { }
}
// 관리자 — 질문 창 위쪽 승인 대기 안내
function aiAdminBar() {
  const n = ROLE === "admin" ? Number((AI.state || {}).wait) || 0 : 0;
  $("aiReqBar").style.display = n ? "" : "none";
  $("aiReqBar").innerHTML = n ? `🙋 <b>AI 승인 요청 ${n}건</b>이 기다리고 있습니다 <button class="btn sm" id="aiReqOpen" style="margin-left:8px;">확인하고 처리하기</button>` : "";
}
function aiUsageText() {
  const c = AI.cfg; if (!c) return "";
  return c.enabled ? `오늘 ${c.used_today} / ${c.daily_limit}회` : "⚠ AI 키가 아직 등록되지 않았습니다";
}
async function openAi() {
  await aiInit();
  $("aiUsage").textContent = aiUsageText();
  $("aiCfgBtn").style.display = ROLE === "admin" ? "" : "none";
  try { AI.favs = await api("/api/ai/fav"); } catch (e) { AI.favs = []; }
  aiRenderChips();
  aiAdminBar();
  if (aiGate() && !AI.last && !AI.blocked) $("aiResult").innerHTML = AI.cfg && !AI.cfg.enabled
    ? `<div class="auto" style="padding:14px;">관리자가 <b>[⚙ AI 설정]</b>에서 API 키를 등록하면 사용할 수 있습니다.</div>` : "";
  $("aiOverlay").classList.add("on");
  setTimeout(() => { if (!$("aiQ").disabled) $("aiQ").focus(); }, 60);
}
$("aiReqBar").addEventListener("click", e => { if (e.target.closest("#aiReqOpen")) openAiCfg(); });
window.closeAi = () => $("aiOverlay").classList.remove("on");
$("aiFab").onclick = openAi;
function aiRenderChips() {
  const ex = (AI.cfg && AI.cfg.examples) || [];
  const fav = AI.favs.map(f => `<span class="chip" style="display:inline-flex; align-items:center; gap:4px; background:#fff7d6; border-color:#e9cf6f;">
      <button class="uselink" data-aiq="${esc(f.question)}" style="font-weight:700;">★ ${esc(f.question)}</button>
      <button class="uselink" data-aifavdel="${f.id}" title="자주 쓰는 질문에서 빼기" style="color:var(--muted);">✕</button></span>`).join("");
  $("aiChips").innerHTML = fav + ex.map(q => `<button class="chip" data-aiq="${esc(q)}" style="cursor:pointer;">${esc(q)}</button>`).join("");
}
$("aiChips").addEventListener("click", async e => {
  const d = e.target.closest("[data-aifavdel]");
  if (d) { try { await api("/api/ai/fav/" + d.dataset.aifavdel, { method: "DELETE" }); AI.favs = await api("/api/ai/fav"); aiRenderChips(); } catch (err) { } return; }
  const b = e.target.closest("[data-aiq]");
  if (b) { $("aiQ").value = b.dataset.aiq; aiAsk(); }
});
$("aiQ").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); aiAsk(); } });
$("aiAsk").onclick = aiAsk;
async function aiAsk() {
  const q = $("aiQ").value.trim();
  if (!q) return toast("질문을 입력해주세요");
  $("aiAsk").disabled = true; AI.blocked = null;
  $("aiResult").innerHTML = `<div class="auto" style="padding:16px;">⏳ 조회 방법을 만드는 중… (10초 안팎)</div>`;
  let r;
  try {   // api()는 오류 문구를 토스트로만 보여서, 여기선 직접 받아 결과 칸에 크게 표시
    const resp = await fetch("/api/ai/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q }) });
    if (resp.status === 401) { showLogin(""); throw new Error("다시 로그인해주세요"); }
    const j = await resp.json().catch(() => ({}));
    if (resp.status === 403) { await aiInit(); if (!aiGate()) return; }   // 그사이 승인이 해제됨
    if (!resp.ok) throw new Error(typeof j.detail === "string" ? j.detail : "질문에 실패했습니다");
    r = j;
  } catch (e) {
    $("aiResult").innerHTML = `<div style="padding:14px; color:var(--crit);">${esc(e.message || "질문에 실패했습니다")}</div>`
      + aiExampleHelp();
    return;
  } finally {
    $("aiAsk").disabled = !!AI.gated;
    if (AI.cfg && !AI.gated) { AI.cfg.used_today++; $("aiUsage").textContent = aiUsageText(); }
  }
  if (r.money_blocked) {
    AI.last = null; AI.blocked = { q, keys: r.keys || [], labels: r.labels || [], req: r.req || "" };
    $("aiResult").innerHTML = aiMoneyBlockHtml(AI.blocked);
    return;
  }
  if (!r.ok) {
    AI.last = null;
    $("aiResult").innerHTML = `<div style="padding:14px;">🤔 ${esc(r.note || "DB 데이터로 답할 수 없는 질문입니다")}</div>` + aiExampleHelp();
    return;
  }
  AI.last = Object.assign({ q }, r);
  aiRenderResult();
}
function aiExampleHelp() {
  const ex = (AI.cfg && AI.cfg.examples) || [];
  return `<div class="auto" style="padding:0 14px 10px; font-size:12.5px;">이렇게 물어보세요: ${ex.slice(0, 4).map(q => `<button class="uselink" data-aiq2="${esc(q)}">${esc(q)}</button>`).join(" · ")}</div>`;
}
$("aiResult").addEventListener("click", async e => {
  const rq = e.target.closest("[data-aireq]");
  if (rq) { rq.disabled = true; await aiRequest(rq.dataset.aireq); return; }
  const b2 = e.target.closest("[data-aiq2]");
  if (b2) { $("aiQ").value = b2.dataset.aiq2; aiAsk(); return; }
  if (e.target.closest("#aiFavAdd") && AI.last) {
    try { await api("/api/ai/fav", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: AI.last.q }) });
      AI.favs = await api("/api/ai/fav"); aiRenderChips(); toast("☆ 자주 쓰는 질문에 저장했습니다 — 다음부터 한 번 눌러 최신 데이터로 다시 뽑습니다"); } catch (err) { }
    return;
  }
  if (e.target.closest("#aiCsv") && AI.last) aiCsv();
});
const aiFmt = v => typeof v === "number" ? NF(v) : esc(v ?? "");
function aiRenderResult() {
  const r = AI.last; if (!r) return;
  const numCol = r.columns.map((c, i) => r.rows.length && r.rows.every(row => row[i] == null || typeof row[i] === "number"));
  const canChart = r.chart !== "none" && r.rows.length > 1 && r.rows.length <= 400 && numCol.some(Boolean);
  const table = r.rows.length
    ? `<div class="tbl-wrap"><table style="font-size:12.5px;"><thead><tr>${r.columns.map((c, i) => `<th${numCol[i] ? ' class="r"' : ""}>${esc(c)}</th>`).join("")}</tr></thead>
        <tbody class="num">${r.rows.map(row => `<tr>${row.map((v, i) => `<td${numCol[i] ? ' class="r"' : ""}>${aiFmt(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<div class="auto" style="padding:14px;">조건에 맞는 데이터가 없습니다.</div>`;
  $("aiResult").innerHTML = `
    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
      <b style="font-size:15px;">${esc(r.title)}</b>
      <span class="auto" style="font-size:12px;">${NF(r.rows.length)}행${r.truncated ? " (앞 2,000행만 표시)" : ""}</span>
      <span class="spacer"></span>
      <button class="btn ghost sm" id="aiFavAdd" title="이 질문을 자주 쓰는 질문으로 저장">☆ 저장</button>
      ${r.rows.length ? `<button class="btn ghost sm" id="aiCsv">📥 엑셀 받기</button>` : ""}
    </div>
    ${r.note ? `<div class="auto" style="font-size:12px; margin-bottom:6px;">ℹ ${esc(r.note)}</div>` : ""}
    ${canChart ? `<div style="height:240px; margin-bottom:10px;"><canvas id="aiChart"></canvas></div>` : ""}
    ${table}
    <details style="margin-top:8px;"><summary class="auto" style="cursor:pointer; font-size:12px;">조회 방법 보기 (숫자 검증용)</summary>
      <pre style="white-space:pre-wrap; font-size:11.5px; background:var(--surface-2, #f6f6f6); padding:8px; border-radius:6px; margin:6px 0 0;">${esc(r.sql)}</pre></details>`;
  if (canChart) {
    let xi = r.columns.indexOf(r.x); if (xi < 0) xi = numCol.findIndex(n => !n); if (xi < 0) xi = 0;
    let ys = (r.y || []).map(y => r.columns.indexOf(y)).filter(i => i >= 0 && numCol[i]);
    if (!ys.length) ys = numCol.map((n, i) => n && i !== xi ? i : -1).filter(i => i >= 0).slice(0, 3);
    const pal = ["#1f5fd6", "#2f9e5b", "#d9730d", "#8e44ad"];
    mkChart($("aiChart"), { type: r.chart === "line" ? "line" : "bar",
      data: { labels: r.rows.map(row => String(row[xi] ?? "")),
        datasets: ys.map((i, k) => ({ label: r.columns[i], data: r.rows.map(row => row[i]),
          backgroundColor: pal[k % 4] + (r.chart === "line" ? "33" : "cc"), borderColor: pal[k % 4], borderWidth: 2, tension: .25, pointRadius: 2 })) },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: ys.length > 1 } },
        scales: { y: { ticks: { callback: AXIS_FMT } } } } });
  }
}
function aiCsv() {
  const r = AI.last;
  const cell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [r.columns.map(cell).join(","), ...r.rows.map(row => row.map(cell).join(","))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvName("AI조회", (r.title || "결과") + "_" + todayISO());
  a.click();
  URL.revokeObjectURL(a.href);
}
/* ── AI 설정 (관리자) ── */
async function openAiCfg() {
  let c; try { c = await api("/api/ai/config"); } catch (e) { return; }
  AI.cfg = c;
  $("aiKey").value = "";
  $("aiKeyHint").textContent = c.key_set ? `(등록됨 ${c.key_hint})` : "(미등록)";
  $("aiModel").innerHTML = c.models.map(m => `<option value="${esc(m)}"${m === c.model ? " selected" : ""}>${esc(m)}${m === c.models[0] ? " (기본)" : ""}</option>`).join("");
  $("aiLimit").value = c.daily_limit;
  const LB = c.money_labels || [], LBL = Object.fromEntries(LB);
  const mchk = (attr, on, lock) => LB.map(([k, l]) => { const lk = lock && lock.includes(k);
    return `<label style="display:inline-flex; align-items:center; gap:4px; cursor:${lk ? "default" : "pointer"}; white-space:nowrap; width:auto; margin:0; font-weight:400; font-size:12.5px;${lk ? " color:var(--muted);" : ""}"
      ${lk ? 'title="사용자 관리의 금액 권한으로 이미 볼 수 있습니다"' : ""}><input type="checkbox" ${attr} value="${k}"${lk || on.includes(k) ? " checked" : ""}${lk ? " disabled" : ""} style="width:auto;"> ${esc(l)}</label>`; }).join("");
  // 승인 대기 요청
  const rq = c.requests || [];
  $("aiReqBox").style.display = rq.length ? "" : "none";
  $("aiReqBox").innerHTML = rq.length ? `<div style="font-weight:800; margin-bottom:6px;">🙋 승인 요청 ${rq.length}건</div>` + rq.map(r => {
    const ks = (r.keys || "").split(",").filter(Boolean), seen = (c.screen_money || {})[r.username] || [];
    return `<div data-aireqrow="${r.id}" style="border:1px solid #f3d19c; background:#fffaf0; border-radius:8px; padding:8px 10px; margin-bottom:6px;">
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;"><b>${esc(r.username)}</b>
        <span class="chip" style="font-size:11px;">${r.kind === "use" ? "✨ AI 사용" : "💰 AI 답변에서 금액 보기"}</span>
        <span class="auto" style="font-size:11.5px;">${esc((r.at || "").slice(5, 16))}</span><span class="spacer"></span>
        <button class="btn sm primary" data-aiok="${r.id}">승인</button><button class="btn ghost sm" data-aino="${r.id}" style="color:var(--crit);">거절</button></div>
      ${r.question ? `<div style="font-size:12.5px; margin-top:4px;">질문: “${esc(r.question)}”</div>` : ""}
      ${r.kind === "money" ? `<div class="auto" style="font-size:11.5px; margin:6px 0 3px;">보여 줄 금액 종류${ks.length ? " (질문에 필요한 항목이 체크되어 있습니다)" : "를 체크하세요"}</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px 14px;">${mchk("data-aireqk", ks, seen)}</div>` : ""}</div>`; }).join("") : "";
  // 계정별 AI 사용 · 금액 보기
  $("aiUsers").innerHTML = (c.all_users || []).map(u => {
    const on = (c.money || {})[u] || [], seen = (c.screen_money || {})[u] || [], all = LB.map(x => x[0]).filter(k => on.includes(k) || seen.includes(k));
    return `<div data-airow="${esc(u)}" style="display:flex; align-items:flex-start; gap:12px; border-bottom:1px solid var(--line-soft); padding:5px 0; width:100%;">
      <label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer; white-space:nowrap; width:130px; margin:0; font-weight:600;">
        <input type="checkbox" data-aiuser="${esc(u)}"${(c.users || []).includes(u) ? " checked" : ""} style="width:auto;"> ${esc(u)}</label>
      <details style="flex:1;"><summary style="cursor:pointer; font-size:12.5px;">💰 금액 보기: ${all.length ? esc(all.map(k => LBL[k]).join(", ")) : '<span class="auto">안 보임</span>'}</summary>
        <div style="display:flex; flex-wrap:wrap; gap:6px 14px; padding:6px 0 4px;">${mchk("data-aimoney", on, seen)}</div></details></div>`; }).join("") || '<span class="auto">관리자 외 계정이 없습니다</span>';
  $("aiTestMsg").textContent = "";
  try {
    const lg = await api("/api/ai/log?limit=30");
    $("aiLog").innerHTML = lg.length ? `<table style="font-size:11.5px;"><thead><tr><th>시각</th><th>사용자</th><th>질문</th><th class="r">행</th><th>결과</th></tr></thead><tbody>${lg.map(x =>
      `<tr><td class="num">${esc((x.at || "").slice(5, 16))}</td><td>${esc(x.username)}</td><td style="white-space:normal;">${esc(x.question)}</td><td class="r num">${x.rows}</td>
       <td style="white-space:normal; color:${x.ok ? "var(--ok)" : "var(--crit)"};">${x.ok ? "성공" : esc(x.error === "unanswerable" ? "답할 수 없는 질문" : x.error === "money_blocked" ? "🔒 금액 승인 필요" : x.error)}</td></tr>`).join("")}</tbody></table>`
      : '<div class="auto">아직 기록이 없습니다</div>';
  } catch (e) { $("aiLog").innerHTML = ""; }
  $("aiCfgOverlay").classList.add("on");
}
$("aiReqBox").addEventListener("click", async e => {
  const ok = e.target.closest("[data-aiok]"), no = e.target.closest("[data-aino]"); if (!ok && !no) return;
  const id = ok ? ok.dataset.aiok : no.dataset.aino, row = e.target.closest("[data-aireqrow]");
  const ks = [...row.querySelectorAll("[data-aireqk]")].filter(x => x.checked).map(x => x.value);
  if (ok && row.querySelector("[data-aireqk]") && !ks.length) return toast("보여 줄 금액 종류를 하나 이상 체크하세요");
  try {
    await api("/api/ai/request/" + id, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: ok ? "ok" : "no", keys: ks }) });
    toast(ok ? "✅ 승인했습니다 — 접속 중이면 20초 안에 적용됩니다" : "요청을 거절했습니다");
  } catch (err) { }
  await openAiCfg(); await aiInit(); aiAdminBar();
});
window.closeAiCfg = () => $("aiCfgOverlay").classList.remove("on");
$("aiCfgBtn").onclick = openAiCfg;
async function aiCfgSave(quiet) {
  const body = { model: $("aiModel").value, daily_limit: +$("aiLimit").value || 100,
    users: [...document.querySelectorAll("#aiUsers [data-aiuser]")].filter(x => x.checked).map(x => x.dataset.aiuser),
    money: Object.fromEntries([...document.querySelectorAll("#aiUsers [data-airow]")].map(r => [r.dataset.airow,
      [...r.querySelectorAll("[data-aimoney]")].filter(x => x.checked && !x.disabled).map(x => x.value)])) };
  const k = $("aiKey").value.trim(); if (k) body.key = k;
  try {
    await api("/api/ai/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    $("aiKey").value = "";
    if (!quiet) { toast("⚙ AI 설정을 저장했습니다"); }
    await aiInit(); aiAdminBar();
    const c = AI.cfg || {}; $("aiKeyHint").textContent = c.key_set ? `(등록됨 ${c.key_hint})` : "(미등록)";
    $("aiUsage").textContent = aiUsageText();
    return true;
  } catch (e) { return false; }
}
$("aiCfgSave").onclick = () => aiCfgSave(false);
$("aiKeyDel").onclick = async () => {
  if (!confirm("등록된 AI 키를 삭제할까요? 삭제하면 AI 질문을 쓸 수 없습니다.")) return;
  try { await api("/api/ai/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clear_key: true }) });
    toast("AI 키를 삭제했습니다"); openAiCfg(); aiInit(); } catch (e) { }
};
$("aiTest").onclick = async () => {
  if (!(await aiCfgSave(true))) return;   // 입력한 키를 먼저 저장하고 시험
  $("aiTestMsg").innerHTML = "⏳ 연결 확인 중…";
  try {
    const resp = await fetch("/api/ai/test", { method: "POST" });
    const r = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(typeof r.detail === "string" ? r.detail : "연결 실패");
    $("aiTestMsg").innerHTML = `<span style="color:var(--ok); font-weight:700;">✅ 연결 성공</span> — 모델 ${esc(r.model)}`;
  } catch (e) { $("aiTestMsg").innerHTML = `<span style="color:var(--crit);">❌ ${esc(e.message || "연결 실패")}</span>`; }
};

/* ══ 스케줄 기준표 — 파렛트(PLT) 적재수량 · 소비기한 기준 (확인용, 새 제품 추가 가능) ══ */
const SREF = { d: null, edit: false };
const SREF_COLS = {
  plt: [["name", "품목 (입수)", 150], ["layout", "적재 (박스×단)", 120], ["boxes", "파렛트당 박스", 90], ["qty", "파렛트당 수량", 100], ["note", "비고", 160]],
  exp: [["target", "대상 제품", 140], ["base", "기준일", 100], ["period", "소비기한", 80], ["note", "비고", 140]],
};
async function openSref() {
  try { SREF.d = await api("/api/schedrefs"); } catch (e) { return; }
  SREF.edit = false; renderSref();
  $("srefOverlay").classList.add("on");
}
window.closeSref = () => $("srefOverlay").classList.remove("on");
function srefRead() {   // 편집 중인 입력값을 SREF.d에 반영
  if (!SREF.edit) return;
  ["plt", "exp"].forEach(k => {
    SREF.d[k] = [...document.querySelectorAll(`#srefBody tr[data-sk="${k}"]`)].map(tr => {
      const o = {}; tr.querySelectorAll("[data-sf]").forEach(el => { o[el.dataset.sf] = el.value; }); return o;
    });
  });
}
function renderSref() {
  const d = SREF.d, ed = SREF.edit, guest = ROLE === "guest";
  $("srefMeta").textContent = d.updated_at ? `마지막 저장 ${d.updated_at} · ${d.updated_by}` : "기본 기준표 (아직 저장 전)";
  $("srefEdit").style.display = ed || guest ? "none" : "";
  $("srefSave").style.display = $("srefCancel").style.display = ed ? "" : "none";
  const TH = "background:#f3f3f3; border:1px solid #bbb; padding:5px 8px; font-size:12.5px; white-space:nowrap;";
  const TD = "border:1px solid #ccc; padding:4px 8px; font-size:13px;";
  const tbl = (k, title) => `<div style="flex:1 1 ${k === "plt" ? 560 : 420}px; min-width:300px;">
    <div style="font-weight:800; margin-bottom:6px;">${title}</div>
    <table style="border-collapse:collapse; width:100%;"><thead><tr>${SREF_COLS[k].map(([f, t, w]) => `<th style="${TH} min-width:${ed ? w : 0}px;">${t}</th>`).join("")}${ed ? `<th style="${TH}"></th>` : ""}</tr></thead>
    <tbody>${(d[k] || []).map((r, i) => `<tr data-sk="${k}">${SREF_COLS[k].map(([f]) => ed
        ? `<td style="${TD} padding:2px;"><input class="mini-input" data-sf="${f}" value="${esc(r[f] || "")}" style="width:100%; text-align:left;"></td>`
        : `<td style="${TD}${f === "name" || f === "target" ? " font-weight:700;" : ""}${f === "qty" || f === "boxes" ? " text-align:right;" : ""}">${esc(r[f] || "")}</td>`).join("")}
        ${ed ? `<td style="${TD} padding:2px; text-align:center;"><button class="btn ghost sm" data-srefdel="${k}|${i}" style="color:var(--crit);" title="이 줄 삭제">✕</button></td>` : ""}</tr>`).join("")
      || `<tr><td colspan="${SREF_COLS[k].length + 1}" style="${TD} color:#999; text-align:center;">항목이 없습니다</td></tr>`}</tbody></table>
    ${ed ? `<button class="btn sm" data-srefadd="${k}" style="margin-top:6px;">＋ 줄 추가</button>` : ""}</div>`;
  $("srefBody").innerHTML = tbl("plt", "📦 파렛트(PLT) 적재수량") + tbl("exp", "⏰ 소비기한 기준");
}
$("schedRefs").onclick = openSref;
$("srefEdit").onclick = () => { SREF.edit = true; renderSref(); };
$("srefCancel").onclick = openSref;   // 저장된 값으로 되돌림
$("srefBody").addEventListener("click", e => {
  const add = e.target.closest("[data-srefadd]");
  if (add) {
    srefRead(); const k = add.dataset.srefadd;
    SREF.d[k].push(Object.fromEntries(SREF_COLS[k].map(([f]) => [f, ""]))); renderSref();
    const rowsK = document.querySelectorAll(`#srefBody tr[data-sk="${k}"]`);
    rowsK[rowsK.length - 1]?.querySelector("input")?.focus();
    return;
  }
  const del = e.target.closest("[data-srefdel]");
  if (del) { srefRead(); const [k, i] = del.dataset.srefdel.split("|"); SREF.d[k].splice(+i, 1); renderSref(); }
});
// 적재 칸에 '8박스×6단'처럼 넣으면 파렛트당 박스를 비어 있을 때 자동 계산 (8×6=48)
$("srefBody").addEventListener("change", e => {
  if (e.target.dataset.sf !== "layout") return;
  const tr = e.target.closest("tr"), bx = tr.querySelector('[data-sf="boxes"]');
  const mm = e.target.value.match(/(\d+)\s*박스\s*[x×X*]\s*(\d+)\s*단/);
  if (mm && bx && !bx.value.trim()) bx.value = String(+mm[1] * +mm[2]);
});
$("srefSave").onclick = async () => {
  srefRead();
  try {
    await api("/api/schedrefs", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plt: SREF.d.plt, exp: SREF.d.exp }) });
    toast("📋 기준표를 저장했습니다");
    openSref();
  } catch (e) { }
};

/* ══ 견적 계산 (신제품 계약 단가) · 배합 실적 분석 — 원가 권한 ══════════════
   개당 원가 = 재료비(블록별 1배합 재료비 ÷ 1배합 생산 개수, 로스 반영) + 포장비 + 노무비(인원×시간당 인건비÷시간당 생산)
             + 제조경비(가동 1시간당 경비÷시간당 생산) + 물류(파렛트·운임) + 초기 비용(계약 총물량으로 나눔)
   견적 단가 = 개당 원가 ÷ (1 − 목표 이익률) */
const QT = { d: null, id: null, list: [], rates: null, costs: null, prices: {}, by: {}, plt: [] };
const QT_FIELDS = [
  ["speed", "시간당 생산 개수", 3000], ["heads", "투입 인원 (명)", 10], ["hourly", "1인 시간당 인건비 (원)", 12000],
  ["burden", "부대비용 % (4대보험·퇴직·식대 등)", 18.3], ["ohRate", "가동 1시간당 제조경비 (원)", 88000],
  ["pltQty", "파렛트당 적재 개수", 5040], ["pltPrice", "파렛트 단가 (원)", 3700],
  ["freight", "1회 운임 (원)", 500000], ["shipQty", "1회 출고 개수", 40000],
  ["init", "초기 비용 (인쇄판·개발 등, 원)", 0], ["monthQty", "월 계약 물량 (개)", 100000], ["months", "계약 기간 (개월)", 12],
  ["margin", "목표 이익률 (%)", 15],
];
const _qn = v => Number(String(v ?? "").replace(/,/g, "")) || 0;
const _qf = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toLocaleString("ko-KR");
function qtBlank() {
  return { blocks: [{ name: "반죽", yield: "", rows: [{ mid: null, name: "", qty: "", price: "" }] }], packs: [],
    loss: 3, f: Object.fromEntries(QT_FIELDS.map(x => [x[0], x[2]])), cmp: "", srcPid: null };
}
function qtUnit(m) {   // 레시피 입력 단위 — kg 자재는 g로 넣고 원/kg 단가로 계산
  const u = String(m?.unit || "").trim().toLowerCase();
  if (!m) return { lbl: "g", div: 1000, pu: "원/kg" };
  if (u === "kg") return { lbl: "g", div: 1000, pu: "원/kg" };
  if (u === "g") return { lbl: "g", div: 1, pu: "원/g" };
  if (u === "l") return { lbl: "ml", div: 1000, pu: "원/L" };
  if (u === "ml") return { lbl: "ml", div: 1, pu: "원/ml" };
  return { lbl: m.unit || "개", div: 1, pu: "원/" + (m.unit || "개") };
}
function qtAutoPrice(mid) { const m = materialById(mid); return QT.prices[mid] || (m && Number(m.unit_price)) || 0; }
function qtRowPrice(r) { return String(r.price ?? "").trim() !== "" ? _qn(r.price) : (r.mid ? qtAutoPrice(r.mid) : 0); }
function qtRowAmt(r) { return _qn(r.qty) / qtUnit(materialById(r.mid)).div * qtRowPrice(r); }
function qtPackAmt(p) { const per = _qn(p.per) || 1; return (String(p.price ?? "").trim() !== "" ? _qn(p.price) : (p.mid ? qtAutoPrice(p.mid) : 0)) / per; }
async function loadQuote() {
  const tasks = [];
  if (!QT.rates) tasks.push(api("/api/quote/rates").then(r => QT.rates = r).catch(() => { }));
  if (!QT.costs) tasks.push(api("/api/costs").then(r => QT.costs = r).catch(() => { }));
  if (!Object.keys(QT.prices).length && (canM("mat_price") || canM("mat_amt")))
    tasks.push(api("/api/matlastprice").then(r => { QT.prices = r || {}; }).catch(() => { }));
  tasks.push(api("/api/schedrefs").then(r => { QT.plt = (r.plt || []).filter(x => _qn(x.qty) > 0); }).catch(() => { }));
  tasks.push(qtLoadList());
  await Promise.all(tasks);
  $("qtPartnerDl").innerHTML = (M.partner || []).map(p => `<option value="${esc(p.name)}">`).join("");
  $("qtFromProd").innerHTML = `<option value="">기존 제품 배합 불러오기…</option>` + (M.product || []).filter(p => p.status !== "단종")
    .map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  if (!document.getElementById("qtMatDl")) {
    const dl = document.createElement("div");
    dl.innerHTML = `<datalist id="qtMatDl">${M.raw.concat(M.semi || []).map(m => `<option value="${esc(m.name)}">`).join("")}</datalist>
      <datalist id="qtPackDl">${M.sub.map(m => `<option value="${esc(m.name)}">`).join("")}</datalist>`;
    document.body.appendChild(dl);
  }
  if (!QT.d) qtNew(true);
  qtRenderAll();
  if (!$("qyFrom").value) qySetRange("prev");
}
async function qtLoadList() {
  try { QT.list = await api("/api/quotes"); } catch (e) { QT.list = []; }
  $("qtList").innerHTML = `<option value="">📂 저장된 견적 (${QT.list.length})</option>` + QT.list.map(q =>
    `<option value="${q.id}"${q.id === QT.id ? " selected" : ""}>${esc(q.name)}${q.partner ? " · " + esc(q.partner) : ""}</option>`).join("");
}
function qtNew(quiet) {
  QT.d = qtBlank(); QT.id = null;
  const r = QT.rates;
  if (r && r.agency_rate > 0) QT.d.f.hourly = Math.round(r.agency_rate);   // 실적 평균 시급이 있으면 기본값으로
  $("qtName").value = ""; $("qtPartner").value = ""; $("qtMeta").textContent = "";
  if (!quiet) { qtRenderAll(); toast("새 견적을 시작합니다"); }
}
function qtRenderAll() { qtRenderBlocks(); qtRenderPacks(); qtRenderFields(); qtCalc(); }
function qtRenderBlocks() {
  const d = QT.d;
  $("qtLoss").value = d.loss;
  $("qtBlocks").innerHTML = d.blocks.map((b, bi) => {
    let sum = 0;
    const rowsH = b.rows.map((r, ri) => {
      const m = materialById(r.mid), u = qtUnit(m), amt = qtRowAmt(r); sum += amt;
      const auto = r.mid ? qtAutoPrice(r.mid) : 0;
      return `<tr data-qb="${bi}" data-qr="${ri}">
        <td><input class="mini-input" data-qk="name" list="qtMatDl" value="${esc(m ? m.name : r.name || "")}" placeholder="🔍 재료 검색 또는 직접 입력" style="width:100%; min-width:170px; text-align:left;"></td>
        <td class="r"><input class="mini-input num" data-qk="qty" value="${r.qty ?? ""}" style="width:86px" inputmode="decimal"></td>
        <td class="auto" style="font-size:11.5px;">${esc(u.lbl)}</td>
        <td class="r"><input class="mini-input num" data-qk="price" value="${r.price ?? ""}" placeholder="${auto ? _qf(auto, 0) : "단가"}" style="width:84px" inputmode="decimal" title="${u.pu} — 비우면 최근 입고 단가"></td>
        <td class="auto" style="font-size:11px;">${u.pu}</td>
        <td class="r" data-qamt>${amt ? _qf(amt, 0) : "—"}</td>
        <td><button class="btn ghost sm" data-qdel="row" style="color:var(--crit);">✕</button></td></tr>`;
    }).join("");
    const y = _qn(b.yield), per = y ? sum / y : 0;
    const act = d.srcPid && bi === 0 && QT.by[d.srcPid] ? QT.by[d.srcPid] : null;
    return `<div class="qt-block" data-qb="${bi}" style="border:1px solid var(--line-soft); border-radius:10px; padding:8px 10px; margin-bottom:8px;">
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:13px; margin-bottom:6px;">
        <input class="mini-input" data-qbk="name" value="${esc(b.name || "")}" style="width:110px; text-align:left; font-weight:700;" placeholder="블록 이름">
        <label>1배합 생산 개수 <input class="mini-input num" data-qbk="yield" value="${b.yield ?? ""}" style="width:90px" inputmode="decimal"></label>
        ${act ? `<button class="btn ghost sm" data-qact="${bi}" title="배합 실적 분석: 최근 3개월 실제 생산량 ÷ 배합 수 — 로스가 이미 반영된 현실 값">최근 3개월 실제 1배합 ${_qf(act.per_batch, 0)}개로 바꾸기</button>` : ""}
        <span class="spacer"></span>
        <span class="auto" data-qbsum="${bi}">1배합 ${_qf(sum, 0)}원 · 개당 <b>${per ? _qf(per) : "—"}</b>원</span>
        ${d.blocks.length > 1 ? `<button class="btn ghost sm" data-qdel="block" style="color:var(--crit);">블록 삭제</button>` : ""}
      </div>
      <div class="tbl-wrap"><table style="font-size:12.5px;"><thead><tr><th>재료</th><th class="r">1배합 사용량</th><th></th><th class="r">단가</th><th></th><th class="r">금액(원)</th><th></th></tr></thead>
      <tbody class="num">${rowsH}</tbody></table></div>
      <button class="btn ghost sm" data-qaddrow="${bi}" style="margin-top:4px;">＋ 재료</button></div>`;
  }).join("");
}
function qtRenderPacks() {
  $("qtPacks").innerHTML = QT.d.packs.length ? `<div class="tbl-wrap"><table style="font-size:12.5px;"><thead><tr><th>포장재</th><th class="r">단가(원)</th><th class="r">몇 개당 1개</th><th class="r">개당(원)</th><th></th></tr></thead><tbody class="num">${
    QT.d.packs.map((p, i) => { const m = materialById(p.mid), auto = p.mid ? qtAutoPrice(p.mid) : 0, a = qtPackAmt(p);
      return `<tr data-qp="${i}"><td><input class="mini-input" data-qk="name" list="qtPackDl" value="${esc(m ? m.name : p.name || "")}" placeholder="🔍 트레이·필름·박스" style="width:100%; min-width:170px; text-align:left;"></td>
        <td class="r"><input class="mini-input num" data-qk="price" value="${p.price ?? ""}" placeholder="${auto ? _qf(auto, 1) : "단가"}" style="width:84px" inputmode="decimal"></td>
        <td class="r"><input class="mini-input num" data-qk="per" value="${p.per ?? 1}" style="width:70px" inputmode="decimal"></td>
        <td class="r" data-qamt>${a ? _qf(a, 2) : "—"}</td>
        <td><button class="btn ghost sm" data-qdel="pack" style="color:var(--crit);">✕</button></td></tr>`; }).join("")}</tbody></table></div>`
    : `<div class="auto" style="font-size:12.5px;">[＋ 포장재]로 트레이·필름·박스를 넣으세요</div>`;
}
function qtRenderFields() {
  const f = QT.d.f;
  $("qtFields").innerHTML = QT_FIELDS.map(([k, t]) => `<label>${t}
      ${k === "pltQty" && QT.plt.length ? `<select class="mini-input" data-qplt style="text-align:left; margin-bottom:3px;"><option value="">기준표에서 고르기…</option>${QT.plt.map(x => `<option value="${_qn(x.qty)}">${esc(x.name)} · ${esc(x.qty)}개</option>`).join("")}</select>` : ""}
      <input class="mini-input num" data-qf="${k}" value="${f[k] ?? ""}" inputmode="decimal" style="text-align:right;"></label>`).join("");
  const r = QT.rates;
  $("qtRateHint").innerHTML = r ? [
    r.agency_rate > 0 ? `최근 90일 용역 평균 <b>${_qf(r.agency_rate, 0)}원/시간</b> (용역비 ÷ 근무시간, 연장 할증 포함${r.agency_nowage_hrs > 0 ? ` · 시급이 비어 있는 용역 기록 ${_qf(r.agency_nowage_hrs, 0)}시간 제외` : ""}) <button class="uselink" data-qrate="agency">적용</button> — 용역비에 보험료가 들어 있으면 부대비용 %는 0으로`
      : "",
    "부대비용 % 기본 18.3 = 4대보험 회사 부담 약 10% + 퇴직금 적립 약 8.3% (직원 기준 — 데이터가 아닌 기본값)",
    r.missing_wage.length ? `<span style="color:var(--crit);">⚠ 재직 직원 ${r.missing_wage.length}명 시급 미입력</span> — 직원 평균은 계산할 수 없어 직접 넣어야 합니다 (인원 관리에서 시급 입력)` : (r.staff_rate > 0 ? `직원 평균 <b>${_qf(r.staff_rate, 0)}원/시간</b> <button class="uselink" data-qrate="staff">적용</button>` : ""),
    "가동 1시간당 제조경비 = 월 제조경비 ÷ 월 라인 가동시간 (경비 등록 기능이 생기면 자동 계산 예정)",
  ].filter(Boolean).join("<br>") : "";
}
function qtCost() {
  const d = QT.d, f = k => _qn(d.f[k]);
  const blocks = d.blocks.map(b => { const s = b.rows.reduce((a, r) => a + qtRowAmt(r), 0), y = _qn(b.yield); return y ? s / y : 0; });
  const mat = blocks.reduce((a, x) => a + x, 0) / Math.max(0.01, 1 - _qn(d.loss) / 100);
  const pack = d.packs.reduce((a, p) => a + qtPackAmt(p), 0);
  const sp = f("speed") || 1;
  const lab = f("heads") * f("hourly") * (1 + f("burden") / 100) / sp;
  const oh = f("ohRate") / sp;
  const lg = (f("pltQty") ? f("pltPrice") / f("pltQty") : 0) + (f("shipQty") ? f("freight") / f("shipQty") : 0);
  const init = f("init") / Math.max(1, f("monthQty") * f("months"));
  const items = [["재료비", mat], ["포장비", pack], ["노무비", lab], ["제조경비", oh], ["물류", lg], ["초기 비용", init]];
  return { items, mat, tot: items.reduce((a, x) => a + x[1], 0) };
}
function qtCalc() {
  const d = QT.d, c = qtCost(), tot = c.tot, mg = _qn(d.f.margin), mq = _qn(d.f.monthQty);
  const COL = ["#7F77DD", "#5DCAA5", "#F0997B", "#ED93B1", "#85B7EB", "#B4B2A9"];
  const price = m => m < 100 ? Math.ceil(tot / (1 - m / 100)) : 0;
  const cmpRows = (QT.costs?.rows || []).filter(r => r.mat_act > 0);
  const cr = cmpRows.find(r => String(r.id) === String(d.cmp));
  const by = cr && QT.by[cr.id];
  const blocksOk = d.blocks.every(b => _qn(b.yield) > 0 || !b.rows.some(r => _qn(r.qty) > 0));
  $("qtResult").innerHTML = `
    <div style="display:flex; align-items:baseline; gap:8px;"><span class="auto">개당 원가</span><b style="font-size:28px;">${tot ? _qf(tot) : "—"}</b><span class="auto">원</span></div>
    ${!blocksOk ? `<div style="color:var(--crit); font-size:12px;">⚠ 1배합 생산 개수가 빈 블록이 있어 재료비가 빠졌습니다</div>` : ""}
    <div style="display:flex; height:12px; border-radius:4px; overflow:hidden; margin:8px 0 10px; background:var(--line-soft);">${tot ? c.items.map((x, i) => `<span style="width:${x[1] / tot * 100}%; background:${COL[i]};" title="${x[0]}"></span>`).join("") : ""}</div>
    ${c.items.map((x, i) => `<div style="display:flex; justify-content:space-between; font-size:13px; padding:4px 0; border-bottom:1px solid var(--line-soft);"><span><i style="display:inline-block; width:9px; height:9px; border-radius:2px; background:${COL[i]}; margin-right:6px;"></i>${x[0]}</span><span class="num">${_qf(x[1], 2)}원 <span class="auto">${tot ? (x[1] / tot * 100).toFixed(0) : 0}%</span></span></div>`).join("")}
    <div style="font-size:13px; font-weight:700; margin:14px 0 6px;">견적 단가</div>
    <div style="display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:6px;">
      ${[...new Set([mg, 10, 15, 20])].slice(0, 4).map((m, i) => `<div style="background:var(--bg); border-radius:8px; padding:8px 10px; ${i === 0 ? "border:2px solid var(--solid);" : ""}">
        <div class="auto" style="font-size:11.5px;">이익률 ${m}%${i === 0 ? " (목표)" : ""}</div><div class="num" style="font-size:18px; font-weight:800;">${tot ? _qf(price(m), 0) : "—"}원</div>
        <div class="auto" style="font-size:11px;">월 이익 ${tot && mq ? _qf((price(m) - tot) * mq / 10000, 0) + "만원" : "—"}</div></div>`).join("")}
    </div>
    <div class="auto" style="font-size:11.5px; margin-top:6px;">이익률 기준: 단가 = 원가 ÷ (1 − 이익률). 원가에 %를 더하는 방식(마크업)보다 조금 높게 나옵니다.</div>
    <div style="font-size:13px; font-weight:700; margin:14px 0 6px;">원재료 가격이 오르면 (목표 단가 유지 시)</div>
    ${[5, 10, 20].map(r => { const t2 = tot + c.mat * r / 100, p = price(mg), m2 = p ? (p - t2) / p * 100 : 0;
      return `<div style="display:flex; justify-content:space-between; font-size:12.5px; padding:3px 0;"><span>재료비 +${r}%</span><span class="num">원가 ${_qf(t2)}원 · 이익률 <b style="color:${m2 < 5 ? "var(--crit)" : "inherit"}">${m2.toFixed(1)}%</b></span></div>`; }).join("")}
    <div style="font-size:13px; font-weight:700; margin:14px 0 6px;">비슷한 기존 제품과 비교</div>
    <select class="mini-input" id="qtCmp" style="width:100%; text-align:left;"><option value="">제품 선택…</option>${cmpRows.map(r => `<option value="${r.id}"${String(r.id) === String(d.cmp) ? " selected" : ""}>${esc(r.name)}</option>`).join("")}</select>
    ${cr ? `<div style="font-size:12.5px; margin-top:6px; line-height:1.7;">재료비(배합비×실입고단가) <b class="num">${_qf(cr.mat_act)}원</b> · 현재 판매가 <b class="num">${cr.sell ? _qf(cr.sell, 0) + "원" : "—"}</b>
      ${by ? `<br>최근 3개월 1배합 실제 <b class="num">${_qf(by.per_batch, 0)}개</b> (기준 ${_qf(by.std_yield, 0)}개 · ${by.vs_std > 0 ? "+" : ""}${by.vs_std ?? "—"}%)` : ""}
      <br><span class="auto">이 견적 재료비 ${_qf(c.mat)}원 — 차이 ${cr.mat_act ? ((c.mat / cr.mat_act - 1) * 100).toFixed(0) : "—"}%</span></div>` : ""}`;
}
// ── 입력 이벤트 (레시피·포장·항목) — 값만 바꾸고 결과/금액 칸만 다시 그려 입력 포커스 유지
$("qtBlocks").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-qr]"), bk = e.target.dataset.qbk;
  if (bk) { const b = QT.d.blocks[+e.target.closest("[data-qb]").dataset.qb]; b[bk] = e.target.value; qtUpdateSums(); qtCalc(); return; }
  if (!tr) return;
  const r = QT.d.blocks[+tr.dataset.qb].rows[+tr.dataset.qr], k = e.target.dataset.qk;
  if (k === "qty" || k === "price") { r[k] = e.target.value; tr.querySelector("[data-qamt]").textContent = qtRowAmt(r) ? _qf(qtRowAmt(r), 0) : "—"; qtUpdateSums(); qtCalc(); }
});
function qtUpdateSums() {
  QT.d.blocks.forEach((b, bi) => { const el = document.querySelector(`[data-qbsum="${bi}"]`); if (!el) return;
    const s = b.rows.reduce((a, r) => a + qtRowAmt(r), 0), y = _qn(b.yield);
    el.innerHTML = `1배합 ${_qf(s, 0)}원 · 개당 <b>${y ? _qf(s / y) : "—"}</b>원`; });
}
function qtResolveMat(list, name) {
  const q = name.trim(); if (!q) return null;
  return list.find(m => m.name === q) || null;
}
$("qtBlocks").addEventListener("change", e => {
  if (e.target.dataset.qk !== "name") return;
  const tr = e.target.closest("tr[data-qr]"); const r = QT.d.blocks[+tr.dataset.qb].rows[+tr.dataset.qr];
  const m = qtResolveMat(M.raw.concat(M.semi || [], M.sub), e.target.value);
  r.mid = m ? m.id : null; r.name = m ? "" : e.target.value.trim();
  qtRenderBlocks(); qtCalc();
});
$("qtLoss").addEventListener("input", e => { QT.d.loss = e.target.value; qtCalc(); });
$("qtBlocks").addEventListener("click", e => {
  const add = e.target.closest("[data-qaddrow]");
  if (add) { QT.d.blocks[+add.dataset.qaddrow].rows.push({ mid: null, name: "", qty: "", price: "" }); qtRenderBlocks(); return; }
  const act = e.target.closest("[data-qact]");
  if (act) { const by = QT.by[QT.d.srcPid]; if (by) { QT.d.blocks[+act.dataset.qact].yield = Math.round(by.per_batch);
    if (_qn(QT.d.loss) > 1) { QT.d.loss = 0; toast("실제 1배합 개수에는 로스가 이미 들어 있어 로스율을 0%로 바꿨습니다"); }
    qtRenderBlocks(); qtCalc(); } return; }
  const del = e.target.closest("[data-qdel]"); if (!del) return;
  const bi = +e.target.closest("[data-qb]").dataset.qb;
  if (del.dataset.qdel === "block") { if (confirm("이 블록을 삭제할까요?")) QT.d.blocks.splice(bi, 1); }
  else QT.d.blocks[bi].rows.splice(+e.target.closest("tr[data-qr]").dataset.qr, 1);
  qtRenderBlocks(); qtCalc();
});
$("qtAddBlock").onclick = () => { QT.d.blocks.push({ name: "토핑", yield: "", rows: [{ mid: null, name: "", qty: "", price: "" }] }); qtRenderBlocks(); };
$("qtAddPack").onclick = () => { QT.d.packs.push({ mid: null, name: "", price: "", per: 1 }); qtRenderPacks(); };
$("qtPacks").addEventListener("input", e => {
  const tr = e.target.closest("tr[data-qp]"); if (!tr) return; const p = QT.d.packs[+tr.dataset.qp], k = e.target.dataset.qk;
  if (k === "price" || k === "per") { p[k] = e.target.value; tr.querySelector("[data-qamt]").textContent = qtPackAmt(p) ? _qf(qtPackAmt(p), 2) : "—"; qtCalc(); }
});
$("qtPacks").addEventListener("change", e => {
  if (e.target.dataset.qk !== "name") return;
  const p = QT.d.packs[+e.target.closest("tr[data-qp]").dataset.qp];
  const m = qtResolveMat(M.sub.concat(M.raw), e.target.value);
  p.mid = m ? m.id : null; p.name = m ? "" : e.target.value.trim();
  if (m && Number(m.pack_count) > 0 && _qn(p.per) <= 1) p.per = Number(m.pack_count);
  qtRenderPacks(); qtCalc();
});
$("qtPacks").addEventListener("click", e => {
  const del = e.target.closest("[data-qdel]"); if (!del) return;
  QT.d.packs.splice(+e.target.closest("tr[data-qp]").dataset.qp, 1); qtRenderPacks(); qtCalc();
});
$("qtFields").addEventListener("input", e => { const k = e.target.dataset.qf; if (k) { QT.d.f[k] = e.target.value; qtCalc(); } });
$("qtFields").addEventListener("change", e => {
  if (e.target.matches("[data-qplt]") && e.target.value) { QT.d.f.pltQty = e.target.value; qtRenderFields(); qtCalc(); }
});
$("qtRateHint").addEventListener("click", e => {
  const b = e.target.closest("[data-qrate]"); if (!b || !QT.rates) return;
  const ag = b.dataset.qrate === "agency";
  QT.d.f.hourly = Math.round(ag ? QT.rates.agency_rate : QT.rates.staff_rate);
  if (ag && _qn(QT.d.f.burden) > 0 && confirm("용역 시급을 적용합니다.\n용역비에는 보통 4대보험이 포함돼 있어 부대비용 %를 0으로 바꿀까요?\n(식대 등 따로 드는 비용이 있으면 그만큼만 넣으세요)")) QT.d.f.burden = 0;
  qtRenderFields(); qtCalc();
});
$("qtResult").addEventListener("change", e => { if (e.target.id === "qtCmp") { QT.d.cmp = e.target.value; qtEnsureBy(e.target.value).then(qtCalc); } });
async function qtEnsureBy(pid) {   // 그 제품의 최근 3개월 1배합 실제 생산 개수
  if (!pid || QT.by[pid] !== undefined) return;
  const t = new Date(), f = new Date(t); f.setMonth(f.getMonth() - 3);
  try { const d = await api(`/api/batchyield?frm=${fmtISO(f)}&to=${fmtISO(t)}`);
    d.rows.forEach(r => { if (r.per_batch) QT.by[r.product_id] = r; });
    if (QT.by[pid] === undefined) QT.by[pid] = null;
  } catch (e) { QT.by[pid] = null; }
}
// 기존 제품 배합 불러오기 — 블록별 1배합 사용량(g)·1배합 생산 개수 + 부재료는 포장으로
$("qtLoadBom").onclick = async () => {
  const pid = +$("qtFromProd").value; if (!pid) return toast("불러올 제품을 고르세요");
  await ensureBomAll();
  const list = BOMALL[pid] || []; if (!list.length) return toast("이 제품은 배합비가 등록돼 있지 않습니다");
  const hasInput = QT.d.blocks.some(b => b.rows.some(r => r.mid || r.name)) || QT.d.packs.length;
  if (hasInput && !confirm("지금 입력한 레시피·포장을 지우고 이 제품의 배합으로 바꿀까요?")) return;
  const p = productById(pid), py = Number(p?.batch_yield) || 0, blocks = {}, packs = [];
  list.forEach(b => {
    const m = materialById(b.material_id); if (!m) return;
    if (m.kind === "sub") { packs.push({ mid: m.id, name: "", price: "", per: Number(m.pack_count) > 0 ? Number(m.pack_count) : 1 }); return; }
    const bk = b.block || "반죽", y = Number(b.block_yield) || py;
    const g = blocks[bk] = blocks[bk] || { name: bk, yield: y ? Math.round(y) : "", rows: [] };
    const qty = Number(b.batch_qty) > 0 ? Number(b.batch_qty) : (Number(b.qty_per_unit) || 0) * (y || 0);
    g.rows.push({ mid: m.id, name: "", qty: Math.round(qty * 100) / 100, price: "" });
  });
  QT.d.blocks = Object.values(blocks).length ? Object.values(blocks) : qtBlank().blocks;
  QT.d.packs = packs; QT.d.srcPid = pid; QT.d.cmp = String(pid);
  await qtEnsureBy(pid);
  qtRenderAll();
  toast(`'${p?.name || ""}' 배합을 불러왔습니다 — 신제품에 맞게 고치세요`);
};
// 저장·불러오기·삭제
$("qtSave").onclick = async () => {
  const name = $("qtName").value.trim(); if (!name) { $("qtName").focus(); return toast("견적 이름을 입력해주세요"); }
  try { const r = await api("/api/quotes", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: QT.id, name, partner: $("qtPartner").value.trim(), data: QT.d }) });
    QT.id = r.id; await qtLoadList(); toast("💾 견적을 저장했습니다"); } catch (e) { }
};
$("qtNew").onclick = () => qtNew(false);
$("qtList").onchange = async () => {
  const q = QT.list.find(x => String(x.id) === $("qtList").value); if (!q) return;
  QT.d = Object.assign(qtBlank(), q.data || {}); QT.d.f = Object.assign(qtBlank().f, (q.data || {}).f || {});
  QT.id = q.id; $("qtName").value = q.name; $("qtPartner").value = q.partner || "";
  $("qtMeta").textContent = `저장 ${(q.updated_at || q.created_at || "").slice(0, 16)} · ${q.updated_by || q.created_by || ""}`;
  if (QT.d.srcPid) await qtEnsureBy(QT.d.srcPid);
  if (QT.d.cmp) await qtEnsureBy(QT.d.cmp);
  qtRenderAll();
};
$("qtDel").onclick = async () => {
  if (!QT.id) return toast("저장된 견적을 먼저 고르세요");
  if (!confirm(`'${$("qtName").value}' 견적을 삭제할까요?`)) return;
  try { await api("/api/quotes/" + QT.id, { method: "DELETE" }); qtNew(true); qtRenderAll(); await qtLoadList(); toast("삭제했습니다"); } catch (e) { }
};
$("qtTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-qt]"); if (!b) return;
  document.querySelectorAll("#qtTabs button").forEach(x => x.classList.toggle("on", x === b));
  const y = b.dataset.qt === "yield";
  $("qtCalc").style.display = y ? "none" : ""; $("qtYield").style.display = y ? "" : "none"; $("qtCalcBar").style.display = y ? "none" : "flex";
  if (y) loadBatchYield();
});
// ── 배합 실적 분석 ──
const QY = { d: null, open: new Set() };
function qySetRange(k) {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  const [a, b] = k === "month" ? [new Date(y, m, 1), t] : k === "prev" ? [new Date(y, m - 1, 1), new Date(y, m, 0)] : [new Date(y, m - 3, t.getDate()), t];
  $("qyFrom").value = fmtISO(a); $("qyTo").value = fmtISO(b);
}
document.querySelectorAll("[data-qyr]").forEach(b => b.onclick = () => { qySetRange(b.dataset.qyr); loadBatchYield(); });
["qyFrom", "qyTo"].forEach(k => $(k).addEventListener("change", loadBatchYield));
$("qyFilter").addEventListener("input", renderBatchYield);
async function loadBatchYield() {
  try { QY.d = await api(`/api/batchyield?frm=${$("qyFrom").value}&to=${$("qyTo").value}`); } catch (e) { return; }
  renderBatchYield();
}
function renderBatchYield() {
  const d = QY.d; if (!d) return;
  const q = $("qyFilter").value.trim().toLowerCase();
  const rowsF = d.rows.filter(r => !q || r.name.toLowerCase().includes(q));
  const pct = (v, good) => v == null ? "—" : `<span style="color:${v < good ? "var(--crit)" : "var(--ok)"}; font-weight:700;">${v}%</span>`;
  $("qyBody").innerHTML = `<div class="tbl-wrap"><table style="font-size:12.5px;"><thead><tr><th>제품</th><th class="r">생산일</th><th class="r">배합</th><th class="r">계획</th><th class="r">생산</th><th class="r">달성률</th><th class="r">1배합 실제</th><th class="r">기준</th><th class="r">기준 대비</th><th class="r">불량</th></tr></thead><tbody class="num">${
    rowsF.map(r => {
      const o = QY.open.has(r.product_id);
      const sub = o ? r.rows.map(x => `<tr style="background:var(--bg); font-size:12px;"><td style="padding-left:22px;">${esc(x.date)} (${dowOf(x.date)})${x.line ? ` · ${esc(x.line)}` : ""}</td><td></td>
        <td class="r">${x.batches ? NF(x.batches) : '<span style="color:var(--crit)">미입력</span>'}</td><td class="r">${NF(x.plan)}</td><td class="r">${NF(x.qty)}</td>
        <td class="r">${x.rate == null ? "—" : x.rate + "%"}</td><td class="r">${x.per_batch == null ? "—" : NF(Math.round(x.per_batch))}</td><td></td><td></td><td class="r">${x.defect ? NF(x.defect) : ""}</td></tr>`).join("") : "";
      return `<tr data-qyp="${r.product_id}" style="cursor:pointer;"><td><b>${o ? "▾" : "▸"} ${esc(r.name)}</b>${r.nobatch_days ? ` <span class="chip warn" title="배합 수를 넣지 않은 생산일 — 배합당 계산에서 빠짐">배합 미입력 ${r.nobatch_days}일</span>` : ""}</td>
        <td class="r">${r.days}</td><td class="r">${NF(r.batches)}</td><td class="r">${NF(r.plan)}</td><td class="r">${NF(r.qty)}</td>
        <td class="r">${pct(r.rate, 90)}</td><td class="r"><b>${r.per_batch == null ? "—" : NF(Math.round(r.per_batch))}</b></td>
        <td class="r">${r.std_yield ? NF(Math.round(r.std_yield)) : '<span class="auto">기준 없음</span>'}</td>
        <td class="r">${r.vs_std == null ? "—" : `<span style="color:${r.vs_std < -5 ? "var(--crit)" : "inherit"}">${r.vs_std > 0 ? "+" : ""}${r.vs_std}%</span>`}</td>
        <td class="r">${r.defect ? NF(r.defect) : ""}</td></tr>${sub}`;
    }).join("") || `<tr><td colspan="10" class="auto">이 기간 생산 기록이 없습니다</td></tr>`}</tbody></table></div>`;
}
$("qyBody").addEventListener("click", e => {
  const tr = e.target.closest("tr[data-qyp]"); if (!tr) return;
  const id = +tr.dataset.qyp; QY.open.has(id) ? QY.open.delete(id) : QY.open.add(id); renderBatchYield();
});

/* ══ 파렛트 관리 — 완제품과 함께 나간 파렛트를 거래처별로 기록 (원부자재 재고와 분리) ══ */
const PL = { d: null, editId: null };
function plSetRange(k) {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth(), off = (t.getDay() + 6) % 7;
  let a, b;
  if (k === "month") { a = new Date(y, m, 1); b = new Date(y, m + 1, 0); }
  else if (k === "prevmonth") { a = new Date(y, m - 1, 1); b = new Date(y, m, 0); }
  else { a = new Date(t); a.setDate(t.getDate() - off - (k === "prevweek" ? 7 : 0)); b = new Date(a); b.setDate(a.getDate() + 6); }
  $("plFrom").value = fmtISO(a); $("plTo").value = fmtISO(b);
}
async function loadPallet() {
  if (!$("plFrom").value) plSetRange("month");
  if (!$("plDate").value) $("plDate").value = todayISO();
  $("plPartnerDl").innerHTML = (M.partner || []).filter(p => p.status !== "중지").map(p => `<option value="${esc(p.name)}">`).join("");
  $("plFormCard").style.display = ROLE === "guest" ? "none" : "";
  try { PL.d = await api(`/api/pallets?frm=${$("plFrom").value}&to=${$("plTo").value}`); } catch (e) { return; }
  const cur = $("plType").value;
  $("plType").innerHTML = PL.d.types.length
    ? ctrOptions(PL.d.types, null)
    : `<option value="">파렛트·빵상자가 없습니다 — 기준정보 > 부재료에서 '파렛트' 또는 '빵상자' 체크</option>`;
  if (cur && PL.d.types.some(t => String(t.id) === cur)) $("plType").value = cur;
  renderPallet();
}
function renderPallet() {
  const d = PL.d; if (!d) return;
  const types = d.types, byType = {}, byP = {}, byKind = {};
  let total = 0;
  d.moves.forEach(mv => {
    total += mv.qty;
    const kk = +mv.ptype === 2 ? "빵상자" : "파렛트"; byKind[kk] = (byKind[kk] || 0) + mv.qty;
    byType[mv.type_name] = (byType[mv.type_name] || 0) + mv.qty;
    const p = byP[mv.partner] = byP[mv.partner] || { partner: mv.partner, total: 0, t: {}, days: new Set() };
    p.total += mv.qty; p.t[mv.material_id] = (p.t[mv.material_id] || 0) + mv.qty; p.days.add(mv.date);
  });
  const kindKpi = ["파렛트", "빵상자"].filter(k => byKind[k]).map(k => [`기간 출고 · ${k}`, NF(byKind[k]) + "개"]);
  $("plKpis").innerHTML = [...(kindKpi.length ? kindKpi : [["기간 출고", "0개"]]), ...Object.entries(byType).map(([k, v]) => [k, NF(v) + "개"])]
    .map(([t, v]) => `<span class="pchip num">${esc(t)} <b style="margin-left:4px">${v}</b></span>`).join("")
    // 파렛트 현재고 — 출고는 차감, 입고는 일일 입력 > 원부자재 입고
    + `<span style="flex-basis:100%;"></span>` + types.map(t => `<span class="pchip num" title="${t.onhand < 0 ? "입고보다 출고가 많습니다 — 일일 입력 > 원부자재 입고에 보유 수량을 넣어주세요" : ""}">현재고 · ${esc(t.name)} <b style="margin-left:4px;${t.onhand < 0 ? "color:var(--crit);" : ""}">${NF(t.onhand)}${esc(t.unit || "")}</b></span>`).join("");
  // 출고 거래처 칩 — 입력 날짜의 완제품 출고 거래처를 누르면 거래처 칸에 들어감
  const dsel = $("plDate").value, shipDay = d.ship.filter(s => s.date === dsel && s.partner);
  $("plShipChips").innerHTML = shipDay.length
    ? `<span class="auto">${esc(dsel)} 완제품 출고 거래처:</span>` + shipDay.map(s => `<button class="chip" data-plpick="${esc(s.partner)}" style="cursor:pointer;">${esc(s.partner)} · ${NF(s.qty)}개</button>`).join("")
    : `<span class="auto">${esc(dsel || "")} 완제품 출고 기록이 없습니다 (거래처를 직접 입력하세요)</span>`;
  const usedTypes = types.filter(t => Object.values(byP).some(p => p.t[t.id]));
  const prow = Object.values(byP).sort((a, b) => b.total - a.total);
  $("plByPartner").innerHTML = prow.length ? `<div class="tbl-wrap"><table style="font-size:13px;"><thead><tr><th>거래처</th>${usedTypes.map(t => `<th class="r">${esc(t.name)}</th>`).join("")}<th class="r">합계</th><th class="r">출고일 수</th></tr></thead>
    <tbody class="num">${prow.map(p => `<tr><td><b>${esc(p.partner)}</b></td>${usedTypes.map(t => `<td class="r">${p.t[t.id] ? NF(p.t[t.id]) : ""}</td>`).join("")}<td class="r"><b>${NF(p.total)}</b></td><td class="r">${p.days.size}</td></tr>`).join("")}
    <tr style="background:var(--bg); font-weight:700;"><td>합계</td>${usedTypes.map(t => `<td class="r">${NF(prow.reduce((a, p) => a + (p.t[t.id] || 0), 0))}</td>`).join("")}<td class="r">${NF(total)}</td><td></td></tr></tbody></table></div>`
    : `<div class="auto">이 기간 파렛트·빵상자 출고 기록이 없습니다</div>`;
  const canW = ROLE !== "guest";
  $("plList").innerHTML = d.moves.length ? `<div class="tbl-wrap"><table style="font-size:12.5px;"><thead><tr><th>날짜</th><th>종류</th><th>거래처</th><th class="r">수량</th><th>비고</th><th>입력</th><th></th></tr></thead>
    <tbody class="num">${d.moves.map(mv => `<tr><td>${esc(mv.date)} (${dowOf(mv.date)})</td><td>${esc(mv.type_name)}</td><td><b>${esc(mv.partner)}</b></td><td class="r">${NF(mv.qty)}</td>
      <td class="auto">${esc(mv.note || "")}</td><td class="auto">${esc(mv.created_by || "")}</td>
      <td style="white-space:nowrap;">${mv.src === "ship" ? `<span class="auto" title="출고 입력 > 완제품 출고 행에서 넣은 파렛트·빵상자 — 그 화면에서 수정">일일 입력 출고</span>`
        : canW ? `<button class="btn ghost sm" data-pledit="${mv.id}">수정</button> <button class="btn ghost sm" data-pldel="${mv.id}" style="color:var(--crit);">삭제</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="auto">기록이 없습니다</div>`;
}
document.querySelectorAll("[data-plr]").forEach(b => b.onclick = () => { plSetRange(b.dataset.plr); loadPallet(); });
["plFrom", "plTo"].forEach(k => $(k).addEventListener("change", loadPallet));
$("plDate").addEventListener("change", renderPallet);
$("plShipChips").addEventListener("click", e => { const b = e.target.closest("[data-plpick]"); if (b) { $("plPartner").value = b.dataset.plpick; $("plQty").focus(); } });
function plResetForm() {
  PL.editId = null; $("plQty").value = ""; $("plNote").value = "";
  $("plAdd").textContent = "＋ 추가"; $("plCancelEdit").style.display = "none";
}
$("plCancelEdit").onclick = plResetForm;
$("plAdd").onclick = async () => {
  const pname = $("plPartner").value.trim(), pa = (M.partner || []).find(p => p.name === pname);
  const body = { id: PL.editId || undefined, date: $("plDate").value || todayISO(), material_id: +$("plType").value || null,
    partner_id: pa ? pa.id : null, partner_name: pa ? "" : pname, qty: $("plQty").value, note: $("plNote").value };
  try {
    await api("/api/pallets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    toast(PL.editId ? "수정했습니다" : `${pname || "거래처"} ${ctrKindOf(body.material_id)} ${$("plQty").value}개 출고 기록`);
    plResetForm();
    const dd = body.date;
    if (dd < $("plFrom").value || dd > $("plTo").value) { $("plFrom").value = dd.slice(0, 8) + "01"; $("plTo").value = dd; }
    loadPallet();
  } catch (e) { }
};
$("plQty").addEventListener("keydown", e => { if (e.key === "Enter") $("plAdd").click(); });
$("plList").addEventListener("click", async e => {
  const ed = e.target.closest("[data-pledit]");
  if (ed) {
    const mv = PL.d.moves.find(x => x.id === +ed.dataset.pledit); if (!mv) return;
    PL.editId = mv.id; $("plDate").value = mv.date; $("plType").value = mv.material_id; $("plPartner").value = mv.partner === "거래처 미지정" ? "" : mv.partner;
    $("plQty").value = mv.qty; $("plNote").value = mv.note || "";
    $("plAdd").textContent = "💾 수정 저장"; $("plCancelEdit").style.display = "";
    $("plFormCard").scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  const del = e.target.closest("[data-pldel]");
  if (del && confirm("이 파렛트·빵상자 출고 기록을 삭제할까요?")) {
    try { await api("/api/pallets/" + del.dataset.pldel, { method: "DELETE" }); loadPallet(); } catch (err) { }
  }
});
$("plCsv").onclick = () => {
  const d = PL.d; if (!d || !d.moves.length) return toast("내보낼 기록이 없습니다");
  const cell = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["날짜", "종류", "거래처", "수량", "비고", "입력"].map(cell).join(",")]
    .concat(d.moves.slice().reverse().map(mv => [mv.date, mv.type_name, mv.partner, mv.qty, mv.note || "", mv.created_by || ""].map(cell).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = csvName("파렛트출고", d.from + "_" + d.to); a.click(); URL.revokeObjectURL(a.href);
};

/* ── 로그인 / 부팅 ───────────────────── */
function showLogin(msg) {
  $("loginOverlay").style.display = "flex";
  if (msg && $("loginMsg")) $("loginMsg").textContent = msg;   // 강제 로그아웃 등 사유 표시
  setTimeout(() => $("loginId").focus(), 60);
}
async function startApp(me) {
  ROLE = me.role; USERNAME = me.username; DUTY = me.duty || "all";
  MYDUTY = ROLE === "admin" ? new Set(DUTY_KEYS) : dutySet(DUTY);
  MPERM = new Set(me.money_perms || []);
  $("loginOverlay").style.display = "none";
  $("userBox").style.display = "";
  // 약한/기본 비밀번호 경고 — 인터넷 노출 시 위험. [내 설정]에서 바꾸도록 유도
  if (me.weak_pw) {
    setTimeout(() => {
      toast("⚠ 비밀번호가 너무 쉽습니다 — [내 설정]에서 강력한 비밀번호로 바꿔주세요 (외부 접속 보안)");
      if (confirm("현재 비밀번호가 너무 쉽습니다.\n외부 접속을 켜두면 보안에 위험합니다.\n\n지금 비밀번호를 바꾸시겠어요?")) openMe("info");
    }, 800);
  }
  const dutyLbl = (ROLE === "admin" || MYDUTY.size === DUTY_KEYS.length) ? ""
    : MYDUTY.size === 0 ? " · 담당 없음(입력 불가)"
    : " · " + [...MYDUTY].map(k => DUTY_LABELS[k]).join("·");
  $("userLbl").textContent = `${me.username} · ${({ admin: "관리자", op: "운영", guest: "게스트(보기 전용)" })[me.role] || me.role}${dutyLbl}`;
  if (ROLE === "admin") {
    $("tabUsers").style.display = "";
    $("tabAudit").style.display = "";
    $("btnAdmin").style.display = "";
    $("navStaff").style.display = "";   // 인원 관리 탭 — admin만
    $("mrBtn").style.display = "";      // 월간 마감 리포트 — 노무비 포함이라 admin만
  }
  // 담당별 일일 입력: 자기 탭이 기본 + 담당 아닌 탭 저장 버튼 비활성 (서버도 403으로 강제)
  const canProd = ROLE === "admin" || PROD_DUTIES.some(k => MYDUTY.has(k));
  const canStock = ROLE === "admin" || MYDUTY.has("stock");
  const canShipE = ROLE === "admin" || MYDUTY.has("shipment");
  const noDuty = "담당이 지정되지 않아 일일 입력을 저장할 수 없습니다";
  $("btnSaveDay").disabled = !canProd;
  $("btnSaveDay").title = canProd ? ""
    : (MYDUTY.size === 0 ? noDuty : "생산 입력 담당이 아니어서 저장할 수 없습니다");
  $("btnSaveShip").disabled = !canShipE;
  $("btnSaveShip").title = canShipE ? ""
    : (MYDUTY.size === 0 ? noDuty : "출고 담당이 아니어서 저장할 수 없습니다");
  $("btnSaveStock").disabled = !canStock;
  $("btnSaveStock").title = canStock ? ""
    : (MYDUTY.size === 0 ? noDuty : "재고·입고 담당이 아니어서 저장할 수 없습니다");
  await loadMasters();
  await navLayoutLoad();   // 관리자가 바꾼 왼쪽 메뉴 구성
  await loadDash();
  loadLowStock();   // 사이드바 '발주 필요' 알림 (자재 담당·admin)
  aiInit();         // ✨ AI에게 묻기 버튼 (승인 전 계정은 승인 요청 화면)
  $("navPoStat").style.display = canStock ? "" : "none";   // 발주 현황 탭 — 자재 담당·admin
  $("postCompany").style.display = ROLE === "admin" ? "" : "none";   // 공급자 정보(회사·도장) — admin
  { const iv = $("navInvoice"); if (iv) iv.style.display = (canM("prod_price") || canM("ship_amt")) ? "" : "none"; }   // 거래명세서 — 단가 열람 권한
  { const rv = $("navRecv"); if (rv) rv.style.display = canM("ship_amt") ? "" : "none"; }   // 미수금 — 출고 금액 권한
  { const sr = $("navSalesRep"); if (sr) sr.style.display = canM("ship_amt") ? "" : "none"; }   // 매출 통계 — 출고 금액 권한
  { const pc = $("navPCard"); if (pc) pc.style.display = canM("ship_amt") ? "" : "none"; }   // 거래처 원장 — 출고 금액 권한
  { const pr = $("navPurchRep"); if (pr) pr.style.display = canM("mat_amt") ? "" : "none"; }   // 매입 통계 — 자재 금액 권한
  { const pl = $("navPnl"); if (pl) pl.style.display = canM("ship_amt") ? "" : "none"; }
  { const qn = $("navQuote"); if (qn) qn.style.display = canM("cost") ? "" : "none"; }   // 견적 계산 — 원가 권한   // 손익 요약 — 출고 금액 권한
  navHideEmpty();   // 권한으로 다 숨겨진 그룹은 제목도 숨김
  api("/api/mysign").then(s => { MYSIGN.img = s.img || ""; }).catch(() => { });   // 내 사인 (발주서 서명란)
  $("dbStatus").innerHTML = `🟢 제품 ${M.product.length} · 자재 ${M.raw.length + M.sub.length}`;
  // 권한 실시간 반영: admin이 권한을 바꾸면(서버 세션은 즉시 교체됨) 화면도 20초 내 자동 새로고침
  setInterval(async () => {
    try {
      const r = await fetch("/api/me");
      if (r.status === 401) { location.reload(); return; }
      const me2 = await r.json();
      if ((me2.nav_ver || "") !== NAV.ver) navLayoutLoad();   // 관리자가 메뉴 구성을 바꿈 → 바로 반영
      aiStatePoll(me2.ai);   // AI 승인 상태·승인 요청
      const mp2 = (me2.money_perms || []).slice().sort().join(",");
      if (me2.role !== ROLE || (me2.duty || "all") !== DUTY
          || (ROLE !== "admin" && mp2 !== [...MPERM].sort().join(","))) {
        toast("권한/담당이 변경되었습니다 — 화면을 새로 불러옵니다");
        setTimeout(() => location.reload(), 1200);
      }
    } catch (e) { /* 서버 재시작 등 일시 오류 무시 */ }
  }, 20000);
  startPresence();
}

/* ── 접속 인원 + 채팅 ───────────────────── */
const CHAT = { lastId: 0, open: false, unread: 0, started: false, day: null,
  viewDay: null,      // null = 오늘 대화(실시간), 날짜 문자열 = 지난 대화 보기(읽기 전용)
  me: "", users: [], reads: {}, mentionUnread: 0, pending: null, mentList: [], mentIdx: -1,
  ver: null, replyTo: null, editId: null, pinned: [], searchMode: false };
const CHAT_TITLE0 = document.title;   // 탭 배지용 원래 제목
let _chatActx = null;                 // 알림 소리 (WebAudio — 첫 사용자 조작 후 활성)
function chatBeep() {
  try {
    if (!_chatActx) _chatActx = new (window.AudioContext || window.webkitAudioContext)();
    const o = _chatActx.createOscillator(), g = _chatActx.createGain();
    o.connect(g); g.connect(_chatActx.destination); o.type = "sine"; o.frequency.value = 660;
    const n = _chatActx.currentTime;
    g.gain.setValueAtTime(0.001, n); g.gain.exponentialRampToValueAtTime(0.15, n + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, n + 0.25); o.start(); o.stop(n + 0.26);
  } catch (e) { /* 오디오 차단 시 무시 */ }
}
// 데스크톱 알림 — 채팅이 닫혀 있거나 다른 탭을 보고 있을 때만
function chatNotify(msgs) {
  const hidden = document.hidden || !CHAT.open;
  const others = (msgs || []).filter(m => m.username !== CHAT.me && m.kind !== "system" && !m.deleted);
  if (!others.length || !hidden) return;
  chatBeep();
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const m = others[others.length - 1];
  const mine = (m.mentions || "").includes("," + CHAT.me + ",");
  try {
    const n = new Notification(mine ? `📢 ${m.username}님이 호출했습니다` : `💬 ${m.username}`,
      { body: (m.text || "(첨부)").slice(0, 90), tag: "reby-chat", renotify: true });
    n.onclick = () => { window.focus(); if (!CHAT.open) toggleChat(); n.close(); };
  } catch (e) { /* 무시 */ }
}
function updateTabTitle() {
  document.title = (CHAT.unread > 0 ? `(${CHAT.unread > 99 ? "99+" : CHAT.unread}${CHAT.mentionUnread > 0 ? "❗" : ""}) ` : "") + CHAT_TITLE0;
}
function startPresence() {
  if (CHAT.started) return;
  CHAT.started = true;
  $("chatWidget").style.display = "flex";
  $("chatToggle").onclick = toggleChat;
  $("chatClose").onclick = () => { $("chatPanel").classList.remove("on"); CHAT.open = false; };
  $("chatSend").onclick = chatSend;
  $("chatInput").addEventListener("keydown", chatInputKey);
  $("chatInput").addEventListener("input", chatMentionUpdate);
  $("chatMentions").addEventListener("mousedown", e => {   // mousedown: 입력 포커스 유지
    const b = e.target.closest("[data-ment]"); if (!b) return;
    e.preventDefault(); chatMentionPick(b.dataset.ment);
  });
  $("chatPrev").onclick = () => chatStep("prev");
  $("chatNext").onclick = () => chatStep("next");
  $("chatToday").onclick = chatGoToday;
  $("chatAttach").onclick = () => $("chatFile").click();
  $("chatFile").addEventListener("change", chatPickFile);
  $("chatFileDel").onclick = () => { CHAT.pending = null; $("chatFileRow").classList.remove("on"); };
  $("chatReplyDel").onclick = chatClearReply;
  // 메시지 액션 (반응·답장·수정·삭제·고정·인용 이동) — 이벤트 위임
  $("chatMsgs").addEventListener("click", chatMsgClick);
  $("chatPinned").addEventListener("click", chatPinnedClick);
  // 검색
  $("chatSearchBtn").onclick = () => {
    const on = $("chatSearchRow").classList.toggle("on");
    if (on) { $("chatSearchInp").focus(); } else chatSearchClose();
  };
  $("chatSearchX").onclick = chatSearchClose;
  $("chatSearchInp").addEventListener("keydown", e => {
    if (e.key === "Enter") chatDoSearch();
    if (e.key === "Escape") chatSearchClose();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && CHAT.open) { CHAT.unread = 0; renderChatBadge(); } });
  pollPresence();
  setInterval(pollPresence, 8000);
}
async function chatReloadToday() {
  const el = $("chatMsgs");
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  const r = await api("/api/chat/day?d=" + encodeURIComponent(CHAT.day || todayISO()));
  el.innerHTML = chatDayHeader(r.day) + r.messages.map(m => chatMsgHtml(m, CHAT.me)).join("");
  CHAT.lastId = r.messages.length ? r.messages[r.messages.length - 1].id : CHAT.lastId;
  applyReactions(r.reactions); renderPinned(r.pinned);
  refreshReadMarks(CHAT.me, r.reads);
  if (atBottom) el.scrollTop = el.scrollHeight;
}
/* 메시지 액션 클릭 처리 */
function chatMsgClick(e) {
  const go = e.target.closest("[data-cgo]");
  if (go) { chatScrollTo(+go.dataset.cgo); return; }
  const sr = e.target.closest("[data-csrday]");
  if (sr) { chatOpenSearchHit(sr.dataset.csrday, +sr.dataset.csrid); return; }
  if (ROLE === "guest") return;   // 게스트 = 읽기 전용
  if (CHAT.viewDay) {   // 지난 대화 = 읽기 전용 (반응/수정 등 불가)
    const re0 = e.target.closest("[data-remoji]");
    if (re0) toast("지난 대화에는 반응할 수 없습니다 — [오늘]에서 이용하세요");
    return;
  }
  const re = e.target.closest("[data-remoji]");
  if (re) { const host = re.closest("[data-mid]"); chatReact(+host.dataset.mid, re.dataset.remoji); return; }
  const pk = e.target.closest("[data-cpick]");
  if (pk) { pk.closest("[data-mid]").querySelector(".cpickrow").classList.toggle("on"); return; }
  const rp = e.target.closest("[data-creply]");
  if (rp) { chatSetReply(+rp.dataset.creply); return; }
  const ed = e.target.closest("[data-cedit]");
  if (ed) { chatStartEdit(+ed.dataset.cedit); return; }
  const dl = e.target.closest("[data-cdel]");
  if (dl) { chatDelete(+dl.dataset.cdel); return; }
  const pn = e.target.closest("[data-cpin]");
  if (pn) { chatPin(+pn.dataset.cpin, pn.dataset.pinned !== "1"); return; }
}
function chatPinnedClick(e) {
  const go = e.target.closest("[data-cpingo]");
  if (go) { chatScrollTo(+go.dataset.cpingo); return; }
  const un = e.target.closest("[data-cunpin]");
  if (un) { chatPin(+un.dataset.cunpin, false); return; }
}
function chatScrollTo(mid) {
  const el = $("chatMsgs").querySelector(`[data-mid="${mid}"]`);
  if (!el) { toast("그 메시지는 이 대화에 없습니다"); return; }
  el.scrollIntoView({ block: "center" });
  el.style.transition = "background .3s"; const o = el.style.background;
  el.style.background = "#FEF08A"; setTimeout(() => { el.style.background = o; }, 700);
}
async function chatReact(mid, emoji) {
  try {
    await api(`/api/chat/${mid}/react`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emoji }) });
  } catch (e) { return; }
  pollPresence();
}
function chatSetReply(mid) {
  const el = $("chatMsgs").querySelector(`[data-mid="${mid}"]`); if (!el) return;
  CHAT.editId = null;
  CHAT.replyTo = { id: mid, user: el.dataset.user || "", text: decodeURIComponent(el.dataset.text || "") };
  $("chatReplyLbl").innerHTML = `↩ <b>${esc(CHAT.replyTo.user)}</b>에게 답장: ${esc(CHAT.replyTo.text.slice(0, 40))}`;
  $("chatReplyRow").style.display = "flex";
  $("chatInput").focus();
}
function chatStartEdit(mid) {
  const el = $("chatMsgs").querySelector(`[data-mid="${mid}"]`); if (!el) return;
  CHAT.replyTo = null; CHAT.editId = mid;
  $("chatInput").value = decodeURIComponent(el.dataset.text || "");
  $("chatReplyLbl").innerHTML = "✏ 메시지 수정 중 — Enter로 저장, ✕로 취소";
  $("chatReplyRow").style.display = "flex";
  $("chatInput").focus();
}
function chatClearReply() {
  CHAT.replyTo = null; CHAT.editId = null;
  $("chatReplyRow").style.display = "none";
  if ($("chatInput")) { /* 수정 취소 시 입력창은 비운다 */ if (document.activeElement === $("chatInput")) $("chatInput").value = ""; }
}
async function chatDelete(mid) {
  if (!confirm("이 메시지를 삭제할까요?")) return;
  try { await api(`/api/chat/${mid}`, { method: "DELETE" }); } catch (e) { return; }
  pollPresence();
}
async function chatPin(mid, on) {
  try {
    await api(`/api/chat/${mid}/pin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: on }) });
  } catch (e) { return; }
  pollPresence();
}
/* 검색 */
async function chatDoSearch() {
  const q = $("chatSearchInp").value.trim();
  if (!q) return;
  let r;
  try { r = await api("/api/chat/search?q=" + encodeURIComponent(q)); } catch (e) { return; }
  CHAT.searchMode = true;
  const hi = (s) => esc(s).replace(new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi"), '<mark>$1</mark>');
  $("chatMsgs").innerHTML = `<div class="cday">🔍 "${esc(q)}" 검색 — ${r.results.length}건</div>` +
    (r.results.map(m => `<div class="csr" data-csrday="${m.day}" data-csrid="${m.id}">
      <div>${hi((m.text || "").slice(0, 120))}</div>
      <div class="csrmeta">${esc(m.username)} · ${m.day} ${(m.at || "").slice(11, 16)}</div></div>`).join("")
      || '<div class="cday">검색 결과가 없습니다</div>');
}
function chatSearchClose() {
  $("chatSearchRow").classList.remove("on"); $("chatSearchInp").value = "";
  CHAT.searchMode = false;
  if (CHAT.viewDay) chatOpenDay(CHAT.viewDay); else chatGoToday();
}
async function chatOpenSearchHit(day, mid) {
  chatSearchClose();
  if (day === (CHAT.day || todayISO())) { await chatGoToday(); }
  else { await chatOpenDay(day); }
  setTimeout(() => chatScrollTo(mid), 150);
}
const chatDayHeader = d => `<div class="cday">— ${d} (${dowOf(d)}) —</div>`;
const REACT_EMOJIS = ["👍", "✅", "❤️", "😂", "👀", "🙏"];
// 메시지 한 건 → HTML (시스템 / 멘션 / 첨부 / 읽음 / 답장 / 반응 / 고정 / 수정·삭제)
function chatMsgHtml(m, me) {
  const t = (m.at || "").slice(11, 16);
  const past = !!CHAT.viewDay || ROLE === "guest";   // 지난 대화·게스트 = 읽기 전용 (액션 툴바 숨김)
  const canPin = ROLE !== "guest";
  if (m.deleted)
    return `<div class="cmsg them" data-mid="${m.id}"><span class="cdel">🚫 삭제된 메시지</span><span class="cat">${t}</span></div>`;
  if (m.kind === "system") {
    const pin = (canPin && !past)
      ? `<div class="cacts"><button data-cpin="${m.id}" data-pinned="${m.pinned ? 1 : 0}" title="${m.pinned ? "고정 해제" : "공지 고정"}">${m.pinned ? "📌" : "📍"}</button></div>` : "";
    return `<div class="cmsg" data-mid="${m.id}" data-sys="1" style="align-self:center; max-width:92%; background:none; border:0; padding:0;">
      ${pin}<div class="csys">${esc(m.text).replace(/\n/g, "<br>")}<span class="cat">${t}</span></div>
      <div class="creacts" data-racts></div></div>`;
  }
  const mine = m.username === me;
  const mentioned = !mine && (m.mentions || "").includes("," + me + ",");
  let body = esc(m.text);
  // @이름 하이라이트 — 긴 이름부터 한 번에 치환 (짧은 이름이 긴 이름 안을 파고들지 않게)
  const names = (CHAT.users || []).slice().sort((a, b) => b.length - a.length)
    .map(u => esc(u).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (names.length) {
    body = body.replace(new RegExp("@(" + names.join("|") + ")", "g"),
      (s, u) => `<span class="cment${u === esc(me) ? " me" : ""}">@${u}</span>`);
  }
  let att = "";
  if (m.file) {
    const url = "/chatfile/" + encodeURIComponent(m.file);
    att = m.fkind === "image"
      ? `<a href="${url}" target="_blank"><img class="cimg" src="${url}" alt="${esc(m.fname)}"></a>`
      : `<a class="cfile" href="${url}" download="${esc(m.fname)}">📎 ${esc(m.fname)}</a>`;
  }
  const reply = m.reply_to
    ? `<div class="creply" data-cgo="${m.reply_to}">↩ <b>${esc(m.r_user || "")}</b> ${m.r_deleted ? "(삭제된 메시지)" : esc((m.r_text || "").slice(0, 50))}</div>` : "";
  const acts = past ? "" : `<div class="cacts">
    <button data-cpick="${m.id}" title="반응">😊</button>
    <button data-creply="${m.id}" title="답장">↩</button>
    ${mine ? `<button data-cedit="${m.id}" title="수정">✏</button>` : ""}
    ${(mine || ROLE === "admin") ? `<button data-cdel="${m.id}" title="삭제">🗑</button>` : ""}
    ${canPin ? `<button data-cpin="${m.id}" data-pinned="${m.pinned ? 1 : 0}" title="${m.pinned ? "고정 해제" : "공지 고정"}">${m.pinned ? "📌" : "📍"}</button>` : ""}
  </div>`;
  const pickrow = past ? "" : `<div class="cpickrow">${REACT_EMOJIS.map(e =>
    `<button class="creact" data-remoji="${e}">${e}</button>`).join("")}</div>`;
  return `<div class="cmsg ${mine ? "me" : "them"}${mentioned ? " mentioned" : ""}" data-mid="${m.id}"
      data-user="${esc(m.username)}" data-text="${encodeURIComponent(m.text || "")}">
    ${acts}${reply}${mine ? "" : `<div class="cwho">${esc(m.username)}</div>`}${body}${att}
    ${pickrow}<div class="creacts" data-racts></div>
    <span class="cat">${mine ? `<span class="cread" data-cread="${m.id}"></span>` : ""}${t}${m.edited ? '<span class="cedited">(수정됨)</span>' : ""}</span></div>`;
}
// 이모지 반응 칩 채우기 — 폴링/재로드마다 최신 반응 맵으로 갱신
function applyReactions(map) {
  map = map || {};
  document.querySelectorAll("#chatMsgs [data-racts]").forEach(el => {
    const host = el.closest("[data-mid]"); if (!host) return;
    const r = map[+host.dataset.mid];
    el.innerHTML = r ? Object.entries(r).map(([emo, users]) =>
      `<button class="creact${users.includes(CHAT.me) ? " on" : ""}" data-remoji="${emo}"
        title="${users.map(esc).join(", ")}">${emo} ${users.length}</button>`).join("") : "";
  });
}
// 공지 고정 배너 (상단)
function renderPinned(list) {
  CHAT.pinned = list || [];
  const box = $("chatPinned");
  if (!CHAT.pinned.length) { box.classList.remove("on"); box.innerHTML = ""; return; }
  box.classList.add("on");
  box.innerHTML = CHAT.pinned.map(m => {
    const txt = m.deleted ? "(삭제됨)" : (m.text || "(첨부)");
    return `<div class="cpin"><span>📌</span>
      <span class="cpx cpgo" data-cpingo="${m.id}"><b>${esc(m.username)}</b> ${esc(txt.slice(0, 90))}${txt.length > 90 ? "…" : ""}</span>
      ${ROLE !== "guest" ? `<button data-cunpin="${m.id}" title="고정 해제">✕</button>` : ""}</div>`;
  }).join("");
}
// 내 메시지의 '읽음 N' — 나 말고 그 메시지 id까지 읽은 사람 수
function refreshReadMarks(me, reads) {
  const es = Object.entries(reads || {});
  $("chatMsgs").querySelectorAll("[data-cread]").forEach(el => {
    const id = +el.dataset.cread;
    const n = es.filter(([u, v]) => u !== me && v >= id).length;
    el.textContent = n > 0 ? `읽음 ${n} ` : "";
  });
}
function renderChatNav() {
  const past = !!CHAT.viewDay;
  const d = CHAT.viewDay || CHAT.day || "";
  $("chatDayNav").classList.toggle("past", past);
  $("chatDayLbl").textContent = d ? `${d} (${dowOf(d)})${past ? " · 지난 대화" : ""}` : "";
  $("chatToday").style.display = past ? "" : "none";
  $("chatInput").disabled = $("chatSend").disabled = $("chatAttach").disabled = past;
  $("chatInput").placeholder = past ? "지난 대화 보기 — [오늘]에서 대화하세요" : "메시지 입력… (@이름으로 호출)";
}
// ◀ ▶ — 대화가 있는 이전/다음 날짜로 이동 (없는 날은 건너뜀)
async function chatStep(dir) {
  const base = CHAT.viewDay || CHAT.day || new Date().toISOString().slice(0, 10);
  try {
    const r = await api("/api/chat/day?d=" + encodeURIComponent(base));
    const to = dir === "prev" ? r.prev : r.next;
    if (!to) { toast(dir === "prev" ? "이전 대화가 없습니다" : "다음 대화가 없습니다"); return; }
    await chatOpenDay(to);
  } catch (e) { /* api()가 토스트 */ }
}
async function chatOpenDay(d) {
  const r = await api("/api/chat/day?d=" + encodeURIComponent(d));
  if (r.day === r.today) { await chatGoToday(); return; }
  chatClearReply();
  CHAT.viewDay = r.day;
  $("chatMsgs").innerHTML = chatDayHeader(r.day) +
    (r.messages.map(m => chatMsgHtml(m, CHAT.me)).join("") || '<div class="cday">대화 없음</div>');
  applyReactions(r.reactions); renderPinned(r.pinned);
  refreshReadMarks(CHAT.me, r.reads);
  renderChatNav();
  $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight;
}
async function chatGoToday() {
  CHAT.viewDay = null; CHAT.day = null; CHAT.lastId = 0;   // day=null → 폴링이 날짜 헤더부터 새로 그림
  $("chatMsgs").innerHTML = "";
  await pollPresence();
  renderChatNav();
  $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight;
}
/* @멘션 자동완성 */
function chatMentionUpdate() {
  const inp = $("chatInput"), box = $("chatMentions");
  const m = inp.value.slice(0, inp.selectionStart).match(/@([^\s@]*)$/);
  const list = m ? (CHAT.users || []).filter(u => u.toLowerCase().startsWith(m[1].toLowerCase())).slice(0, 6) : [];
  if (!list.length) { box.classList.remove("on"); CHAT.mentList = []; CHAT.mentIdx = -1; return; }
  CHAT.mentList = list; CHAT.mentIdx = 0;
  box.innerHTML = list.map((u, i) => `<button data-ment="${esc(u)}" class="${i === 0 ? "on" : ""}">@${esc(u)}</button>`).join("");
  box.classList.add("on");
}
function chatMentionPick(u) {
  const inp = $("chatInput"), pos = inp.selectionStart;
  const before = inp.value.slice(0, pos).replace(/@([^\s@]*)$/, "@" + u + " ");
  inp.value = before + inp.value.slice(pos);
  inp.focus();
  inp.selectionStart = inp.selectionEnd = before.length;
  $("chatMentions").classList.remove("on"); CHAT.mentList = []; CHAT.mentIdx = -1;
}
function chatInputKey(e) {
  const open = CHAT.mentList.length > 0;
  if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    CHAT.mentIdx = (CHAT.mentIdx + (e.key === "ArrowDown" ? 1 : -1) + CHAT.mentList.length) % CHAT.mentList.length;
    [...$("chatMentions").children].forEach((b, i) => b.classList.toggle("on", i === CHAT.mentIdx));
    return;
  }
  if (open && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); chatMentionPick(CHAT.mentList[CHAT.mentIdx]); return; }
  if (open && e.key === "Escape") { $("chatMentions").classList.remove("on"); CHAT.mentList = []; return; }
  if (e.key === "Escape" && (CHAT.editId || CHAT.replyTo)) { chatClearReply(); return; }
  if (e.key === "Enter") chatSend();
}
/* 첨부 */
async function chatPickFile(e) {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) { toast("첨부는 8MB 이하만 가능합니다"); return; }
  const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
  CHAT.pending = { data, name: f.name };
  $("chatFileName").textContent = "📎 " + f.name;
  $("chatFileRow").classList.add("on");
  $("chatInput").focus();
}
function toggleChat() {
  CHAT.open = !CHAT.open;
  $("chatPanel").classList.toggle("on", CHAT.open);
  if (CHAT.open) {
    CHAT.unread = 0; CHAT.mentionUnread = 0; renderChatBadge();
    renderChatNav();
    // 첫 열림에 데스크톱 알림 권한 요청 + 소리(오디오컨텍스트) 활성 (사용자 조작 필요)
    if ("Notification" in window && Notification.permission === "default") {
      try { Notification.requestPermission(); } catch (e) { }
    }
    try { if (_chatActx && _chatActx.state === "suspended") _chatActx.resume(); } catch (e) { }
    pollPresence();     // 열자마자 '읽음'을 기록해 상대에게 읽음 표시가 뜨게
    setTimeout(() => { $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight; $("chatInput").focus(); }, 30);
  }
}
function renderChatBadge() {
  const b = $("chatBadge");
  const ment = CHAT.mentionUnread > 0;
  b.textContent = (ment ? "@" : "") + (CHAT.unread > 99 ? "99+" : CHAT.unread);
  b.classList.toggle("on", CHAT.unread > 0 || ment);
  b.classList.toggle("ment", ment);           // 나를 부른 메시지가 있으면 주황
  $("chatToggle").title = ment ? "나를 호출한 메시지가 있습니다" : "";
  updateTabTitle();                           // 탭 제목에 미읽음 개수 배지
}
// 업데이트/재시작 안내 오버레이 — 관리자가 업데이트를 시작하면 접속 중인 모든 화면에 표시.
// 서버가 내려갔다(다운로드→교체) 다시 뜨면 자동 새로고침해 새 버전으로 전환한다.
let _srvBusy = null;
function showServerBusy(kind, ver) {
  if (!_srvBusy) {
    const ov = document.createElement("div");
    ov.id = "srvBusyOv";
    ov.style.cssText = "position:fixed; inset:0; z-index:99995; background:rgba(18,19,22,.90); color:#fff; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; text-align:center; padding:24px;";
    ov.innerHTML = `<div style="font-size:44px;">🔄</div>
      <div id="srvBusyMsg" style="font-size:20px; font-weight:800; line-height:1.55;"></div>
      <div style="font-size:14px; color:#cfcfcf; line-height:1.6;">작업을 잠시 멈춰 주세요. 준비되면 <b>자동으로 새로고침</b>됩니다.</div>
      <div style="width:28px; height:28px; border:3px solid #555; border-top-color:#fff; border-radius:50%; animation:spin .8s linear infinite; margin-top:4px;"></div>`;
    document.body.appendChild(ov);
    _srvBusy = ov; _srvBusy.down = 0;
    // 서버가 내려갔다(교체 중) 다시 살아나면 새로고침. 아직 살아있는 동안엔 새로고침하지 않는다.
    _srvBusy._t = setInterval(async () => {
      try {
        const r = await fetch("/api/ping", { cache: "no-store" });
        if (r && _srvBusy && _srvBusy.down >= 2) location.reload();   // 내려갔다 다시 응답 → 새 버전 준비됨
      } catch (e) { if (_srvBusy) _srvBusy.down++; }
    }, 1500);
  }
  const msg = $("srvBusyMsg");
  if (msg) msg.innerHTML = kind === "updating"
    ? `프로그램 업데이트 진행 중입니다${ver ? " <span style='color:#9ad;'>(v" + ver + ")</span>" : ""}`
    : "프로그램이 재시작 중입니다<br><span style='font-weight:400; font-size:15px; color:#ccc;'>(업데이트/재실행)</span>";
}
let _presOnline = false, _presFails = 0;
async function pollPresence() {
  try {
    const past = !!CHAT.viewDay;      // 지난 대화 보기 중엔 오늘 메시지를 화면에 그리지 않는다
    const busy = past || CHAT.searchMode;   // 지난 대화·검색 결과 표시 중엔 오늘 메시지 렌더 건너뜀
    const usedAfter = CHAT.lastId;
    // 패널을 열고 오늘 대화를 보고 있으면 '여기까지 읽음'을 같이 기록 (읽음 표시)
    const readQ = (CHAT.open && !busy && CHAT.lastId) ? `&read=${CHAT.lastId}` : "";
    // 일일 입력 화면을 보고 있으면 그 날짜를 알려 '동시 편집' 감지에 참여 (다른 화면이면 빠짐)
    const editQ = (document.querySelector("#scr-entry.on") && E.date) ? `&edit=${E.date}` : "";
    let d = await api(`/api/presence?after=${usedAfter}${readQ}${editQ}`);
    _presOnline = true; _presFails = 0;
    if (d && d.updating) showServerBusy("updating", d.update_ver);   // 관리자가 업데이트 시작 → 즉시 안내
    if (editQ) {
      const prev = (E.viewers || []).join(",");
      E.viewers = d.viewers || [];
      if (prev !== E.viewers.join(",")) renderEntryViewers();   // 들어오고 나감을 실시간 반영
      // 내가 연 뒤 다른 사람이 저장했으면 알림 (내 저장 중에는 건너뜀 — 곧 loadDay가 버전을 맞춘다)
      if (!SAVING && d.day_ver !== undefined && d.day_ver !== E.version) showDayUpdated(d.day_ver, d.day_by);
    } else if ((E.viewers || []).length) {
      E.viewers = [];
    }
    $("chatCount").textContent = d.count;
    $("chatOnline").textContent = "🟢 " + (d.online.join(", ") || "-");
    CHAT.me = d.me;
    if (d.users) CHAT.users = d.users;
    CHAT.reads = d.reads || {};
    CHAT.mentionUnread = d.mention_unread || 0;
    // 채팅창은 하루 단위 — 날짜가 바뀌면(자정 넘김) 창을 비우고 그날 대화만 새로 시작
    if (d.day && d.day !== CHAT.day) {
      const first = CHAT.day == null;
      CHAT.day = d.day;
      CHAT.lastId = 0;
      if (!busy) {
        $("chatMsgs").innerHTML = chatDayHeader(d.day);
        if (!first) { CHAT.unread = 0; }                    // 날짜가 바뀌면 미읽음도 초기화
        // 위 요청은 옛 lastId로 나갔으므로, 그날 대화를 처음부터 다시 받아 채운다
        if (usedAfter !== 0) d = await api("/api/presence?after=0");
      }
      renderChatNav();
    }
    // 기준정보 실시간 동기화 — 다른 접속자가 제품/자재/거래처/배합비 등을 바꾸면 캐시 자동 갱신
    if (d.mver != null) {
      if (CHAT.mver == null) CHAT.mver = d.mver;             // 첫 폴링: 기준값만 기억 (부팅 때 이미 로딩됨)
      else if (d.mver !== CHAT.mver) {
        CHAT.mver = d.mver;
        await loadMasters();
        BOMALL = null; COSTS = null;
        try { ANA.raw = null; } catch (e) {}
        // 기준정보 화면을 보고 있으면 목록도 갱신 (빠른 편집·배합비 편집 중엔 방해하지 않음)
        if (document.querySelector("#scr-items.on") && !mQuick && mTab !== "bom") renderMasters();
      }
    }
    if (busy) { renderChatBadge(); return; }   // 지난 대화·검색 보는 중 — 오늘 메시지는 배지로만 알림
    // 기존 메시지 변경(수정·삭제·반응·고정) 감지 → 그날 대화를 통째로 다시 그림 (새 메시지 흐름과 별개)
    let reloaded = false;
    if (d.chat_ver != null && CHAT.ver != null && d.chat_ver !== CHAT.ver) {
      await chatReloadToday(); reloaded = true;
    }
    if (d.chat_ver != null) CHAT.ver = d.chat_ver;
    if (d.messages && d.messages.length) {
      if (!reloaded) {
        const atBottom = (() => { const el = $("chatMsgs"); return el.scrollHeight - el.scrollTop - el.clientHeight < 40; })();
        $("chatMsgs").insertAdjacentHTML("beforeend", d.messages.map(m => chatMsgHtml(m, d.me)).join(""));
        if (CHAT.open && atBottom) $("chatMsgs").scrollTop = $("chatMsgs").scrollHeight;
      }
      CHAT.lastId = d.last_id;
      const fresh = d.messages.filter(m => m.username !== d.me && m.kind !== "system" && !m.deleted).length;
      if (!CHAT.open && fresh) CHAT.unread += fresh;
      chatNotify(d.messages);   // 데스크톱 알림·소리 (닫혀 있거나 다른 탭일 때)
    } else if (d.last_id) {
      CHAT.lastId = d.last_id;
    }
    applyReactions(d.reactions); renderPinned(d.pinned);
    renderChatBadge();
    refreshReadMarks(d.me, d.reads);   // 다른 사람이 읽으면 내 메시지의 '읽음 N'이 늘어난다
  } catch (e) {
    // 연결이 여러 번 끊기면 = 서버 재시작/업데이트 중일 가능성 → 안내 오버레이(자동 새로고침)
    _presFails++;
    if (_presOnline && _presFails >= 2) showServerBusy("reconnect");
  }
}
async function chatSend() {
  if (CHAT.viewDay) return;                       // 지난 대화 보기는 읽기 전용
  const inp = $("chatInput"), text = inp.value.trim(), file = CHAT.pending;
  // 수정 모드 — 본문만 PUT (첨부·답장 없음)
  if (CHAT.editId) {
    if (!text) return;
    const eid = CHAT.editId;
    try {
      await api(`/api/chat/${eid}`, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }) });
    } catch (e) { return; }
    inp.value = ""; chatClearReply();
    $("chatMentions").classList.remove("on"); CHAT.mentList = [];
    pollPresence();
    return;
  }
  if (!text && !file) return;
  const reply_to = CHAT.replyTo ? CHAT.replyTo.id : 0;
  inp.value = "";
  CHAT.pending = null; $("chatFileRow").classList.remove("on");
  chatClearReply();
  $("chatMentions").classList.remove("on"); CHAT.mentList = [];
  try {
    await api("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, file, reply_to }) });
  } catch (e) {   // 실패하면 입력 내용·첨부를 되돌려 준다
    inp.value = text; CHAT.pending = file;
    if (file) $("chatFileRow").classList.add("on");
    return;
  }
  pollPresence();
}
async function doLogin(force) {
  $("loginMsg").textContent = "";
  const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: $("loginId").value, password: $("loginPw").value, force: !!force }) });
  if (r.status === 409) {   // 같은 아이디가 이미 다른 곳에서 접속 중
    let d = {}; try { d = (await r.json()).detail || {}; } catch (e) {}
    if (d && d.code === "already_online") {
      if (confirm(`'${d.username || $("loginId").value}' 아이디가 이미 다른 곳에서 접속 중입니다.\n\n기존 접속을 끊고 이곳에서 접속할까요?`))
        return doLogin(true);   // 강제 접속 — 기존 세션 종료
      $("loginMsg").textContent = "이미 접속 중이라 로그인하지 않았습니다.";
      return;
    }
  }
  if (!r.ok) {
    let msg = "로그인 실패";
    try { const j = await r.json(); if (typeof j.detail === "string") msg = j.detail; } catch (e) {}
    $("loginMsg").textContent = msg;
    return;
  }
  location.reload();   // 세션 쿠키 반영 후 깨끗하게 재시작
}
$("loginBtn").onclick = () => doLogin();
$("loginPw").addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
$("loginId").addEventListener("keydown", e => { if (e.key === "Enter") $("loginPw").focus(); });
$("btnLogout").onclick = async () => { await fetch("/api/logout", { method: "POST" }); location.reload(); };
/* ── 내 설정 — 아이디별 상세 설정 (탭: 개인정보 / 메일 · 이후 탭 추가 대비) ── */
function openMe(tab) {
  $("pwOld").value = ""; $("pwNew").value = "";
  $("meWho").textContent = $("userLbl").textContent;   // 아이디 · 역할 · 담당 그대로 표시
  meTab(tab || "info");
  loadSmtp();
  loadMailTemplates();   // 상용구 관리 목록
  renderSignPreview();
  $("meOverlay").classList.add("on");
}
window.closeMe = () => $("meOverlay").classList.remove("on");
function meTab(t) {
  document.querySelectorAll("#meTabs button").forEach(b => b.classList.toggle("on", b.dataset.metab === t));
  document.querySelectorAll("[id^='mePane_']").forEach(p => { p.style.display = p.id === "mePane_" + t ? "" : "none"; });
  if (t === "sent") loadSentMail();   // 보낸 메일함은 탭 열 때 로드
}
$("meTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-metab]");
  if (b) meTab(b.dataset.metab);
});
$("btnPw").onclick = () => openMe("info");
$("userLbl").onclick = () => openMe("info");
$("pwSaveBtn").onclick = async () => {
  await api("/api/password", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ old: $("pwOld").value, new: $("pwNew").value }) });
  $("pwOld").value = ""; $("pwNew").value = "";
  toast("비밀번호가 변경되었습니다");
};

// ══ 주간 생산·출고 스케줄 ══════════════════════════════════════════
// 계획이 자주 바뀌므로 주(월요일 기준) 단위 JSON 한 덩어리로 편집·저장한다(느슨한 구조).
// 편집기(제품군 카드) → SCHED.data 갱신 → 미리보기(=인쇄본) 실시간 갱신. 전체화면은 새 창(#schedfull) 재사용.
const SCHED = { week: "", data: null, saved: "", weeks: [], kind: "ship", gridMode: (localStorage.getItem("ms_schedGrid") || "col"), editMode: false, dirty: false };

// ── 생산 스케줄 = 출고 스케줄과 동일한 편집기, 저장 데이터셋만 다름(kind='prod') ──
function _schedBase() { return SCHED.kind === "prod" ? "/api/prodschedule" : "/api/schedule"; }
function _schedKindTitle() { return SCHED.kind === "prod" ? "주간 생산 스케줄" : "주간 출고 스케줄"; }
// 생산 스케줄은 '출고일' 대신 '요일'로 — 라벨/값/편집 select
const _SCHED_DOWS = ["월", "화", "수", "목", "금", "토", "일"];
function _schedDateLabel() { return SCHED.kind === "prod" ? "생산 요일" : "출고일"; }
function _schedDowOf(v) {   // 날짜(YYYY-MM-DD)면 요일로, 이미 요일이면 그대로, 없으면 ""
  v = (v == null ? "" : String(v)).trim(); if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { try { return dowOf(v); } catch (e) { return ""; } }
  return v;
}
function _schedDowRank(v) { const i = _SCHED_DOWS.indexOf(_schedDowOf(v)); return i < 0 ? 99 : i; }
// 생산 스케줄 열 머리 표기 — 요일(YY.MM.DD) 예: 월(26.08.31)
function _schedProdLbl(iso) {
  const d = _schedDowOf(iso);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? `${d}(${iso.slice(2).replace(/-/g, ".")})` : (iso || "—");
}
// 생산 스케줄 행(시간) — 기본 08:00~19:00 30분 간격. 편집 가능. ([⭐ 기본값]으로 저장한 목록이 있으면 그게 우선)
function _schedTimesDefault() {
  const a = []; for (let h = 8; h <= 19; h++) { a.push((h < 10 ? "0" : "") + h + ":00"); if (h < 19) a.push((h < 10 ? "0" : "") + h + ":30"); } return a;
}
function _schedTimes(d) {
  if (!Array.isArray(d.times) || !d.times.length) {
    const sd = (typeof SCHED !== "undefined" && SCHED.styleDefault && Array.isArray(SCHED.styleDefault.times) && SCHED.styleDefault.times.length) ? SCHED.styleDefault.times : null;
    d.times = sd ? sd.slice() : _schedTimesDefault();   // 사용자가 저장한 시간 기본값이 있으면 그걸로 시작
  }
  return d.times;
}
// 제품이 걸치는 시간(행) 수(item.span) → 열별 커버 행 집합 + 시작행별 span (rowspan 렌더용)
// 미리보기용 — 같은 요일 열에서 시간이 바로 이어지는 같은 제품(라벨 동일)을 한 칸으로 합침: 수량 합산, 걸친 행 합침, 박스 재계산. 원본 데이터는 바꾸지 않는다.
function _schedMergeSameForView(groups) {
  const nRows = Math.max((SCHED.data && Array.isArray(SCHED.data.times) ? SCHED.data.times.length : 0), ...groups.map(g => (g.items || []).length), 1);
  const num = v => { const n = Number(String(v == null ? "" : v).replace(/,/g, "")); return isFinite(n) ? n : 0; };
  const eff = (its, k) => {   // 실제 걸친 행 수(다음 제품 직전까지로 제한)
    let sp = Math.max(1, Math.floor(+its[k].span || 1)), cap = nRows - k;
    for (let j = k + 1; j < k + sp && j < nRows; j++) { const x = its[j]; if (x && (x.label || "").trim() && !x.spacer) { cap = j - k; break; } }
    return Math.min(sp, cap);
  };
  return groups.map(g => {
    const its = (g.items || []).map(x => x ? Object.assign({}, x) : x);
    for (let k = 0; k < its.length; k++) {
      const it = its[k]; if (!it || it.spacer || !(it.label || "").trim()) continue;
      let sp = eff(its, k), merged = false;
      while (true) {
        const nx = its[k + sp];
        if (!nx || nx.spacer || (nx.label || "").trim() !== (it.label || "").trim()) break;
        const sp2 = eff(its, k + sp);
        it.packsView = _schedPackParts(it).concat(_schedPackParts(nx));   // 개입별 부분 수량 유지(개입이 다르면 줄을 나눠 표시)
        it.qty = String(num(it.qty) + num(nx.qty));
        if (!it.memo && nx.memo) it.memo = nx.memo;
        its[k + sp] = _schedBlankItem();
        sp += sp2; merged = true;
      }
      if (merged) {
        it.span = sp;
        const q = num(it.qty), pk = num(it.pack);
        it.boxes = (q > 0 && pk > 0) ? String(Math.floor(q / pk + 1e-3)) : "";   // 합산 수량으로 박스 재계산
      }
    }
    return Object.assign({}, g, { items: its });
  });
}
function _schedSpanMap(groups, nRows, prod) {
  const cover = groups.map(() => new Set()), span = groups.map(() => ({}));
  if (prod) groups.forEach((g, gi) => {
    const its = g.items || [];
    its.forEach((it, k) => {
      if (!it || it.spacer || !(it.label || "").trim()) return;
      let s = Math.max(1, Math.floor(+it.span || 1)), cap = nRows - k;
      for (let j = k + 1; j < k + s && j < nRows; j++) { const x = its[j]; if (x && (x.label || "").trim() && !x.spacer) { cap = j - k; break; } }
      s = Math.min(s, cap); span[gi][k] = s;
      for (let j = k + 1; j < k + s; j++) cover[gi].add(j);
    });
  });
  return { cover, span };
}
function _schedNextTime(t) {   // "17:30" → "18:00"
  const m = /^(\d{1,2}):(\d{2})$/.exec((t || "").trim()); if (!m) return "";
  let mm = (+m[1]) * 60 + (+m[2]) + 30; mm %= 1440;
  return (mm / 60 | 0).toString().padStart(2, "0") + ":" + (mm % 60).toString().padStart(2, "0");
}
// 새 생산 스케줄 기본 열 — 월~금 5개(요일·날짜 자동). 토·일은 사용자가 +날짜로 추가.
// 생산 열 날짜 자동 배정 — g.lane=true인 열은 '같은 요일의 추가 라인'이라 바로 앞 열과 같은 날짜, 그 외는 순서대로 월,화,…
function _schedProdAssignDates(groups, week) {
  let di = -1;
  groups.forEach((g, i) => {
    if (g.lane && i > 0) g.shipDate = groups[i - 1].shipDate;
    else { di++; g.shipDate = _schedAddDays(week, di); }
    if (g.lane && i === 0) g.lane = false;
  });
}
// 같은 날짜 열이 여럿이면 '1라인·2라인' 꼬리표
function _schedProdLaneLbl(groups, gi) {
  const d = groups[gi].shipDate; const same = groups.filter(g => g.shipDate === d);
  if (same.length < 2) return "";
  return ` ${same.indexOf(groups[gi]) + 1}라인`;
}
function _schedProdBlankGroups(week) {
  const gs = [];
  for (let i = 0; i < 5; i++) gs.push({ name: "", shipDate: _schedAddDays(week, i), partner: "", memo: "", w: 1, items: [_schedBlankItem()] });
  return gs;
}
function _schedDowSelect(gi, cur) {   // 편집용 요일 select (data-g/data-f=shipDate)
  const val = _schedDowOf(cur);
  const opts = ['<option value="">요일</option>'].concat(_SCHED_DOWS.map(d => `<option value="${d}"${d === val ? " selected" : ""}>${d}</option>`)).join("");
  return `<select data-g="${gi}" data-f="shipDate" class="mini-input" style="text-align:center; font-weight:800; cursor:pointer; width:70px;">${opts}</select>`;
}
// 문서 큰 제목 — 비었거나 옛 기본값("주간 생산·출고 스케줄")이면 모드별 제목으로, 사용자가 바꾼 제목은 그대로
function _schedDocTitle(d) {
  const t = (d && d.title || "").trim();
  return (!t || t === "주간 생산·출고 스케줄") ? _schedKindTitle() : t;
}
function _schedApplyKindUI() {
  const prod = SCHED.kind === "prod";
  const imp = $("schedFromShip"); if (imp) imp.style.display = prod ? "" : "none";
  const pk = $("schedPickBtn"); if (pk) pk.style.display = prod ? "" : "none";
  const kb = $("schedKindBadge"); if (kb) kb.textContent = prod ? "\ud83d\uddd3 \uc0dd\uc0b0 \uc2a4\ucf00\uc904" : "\ud83d\ude9a \ucd9c\uace0 \uc2a4\ucf00\uc904";
  const th = $("schedTopTitle"); if (th) th.textContent = prod ? "\ud83d\uddd3 \uc8fc\uac04 \uc0dd\uc0b0 \uc2a4\ucf00\uc904" : "\ud83d\uddd3 \uc8fc\uac04 \ucd9c\uace0 \uc2a4\ucf00\uc904";
}
function loadProdSched() {
  SCHED.kind = "prod";
  document.querySelectorAll(".screen").forEach(s => s.classList.toggle("on", s.id === "scr-sched"));
  _schedApplyKindUI();
  loadSchedule();
}
async function schedImportFromShip() {
  if (SCHED.kind !== "prod") return;
  if (SCHED.data && (SCHED.data.groups || []).length && !confirm("\ud604\uc7ac \uc0dd\uc0b0 \uc2a4\ucf00\uc904 \ud45c\ub97c \uc774 \uc8fc\uc758 \ucd9c\uace0 \uc2a4\ucf00\uc904 \ub0b4\uc6a9\uc73c\ub85c \ub36e\uc5b4\uc4f8\uae4c\uc694?")) return;
  try {
    const r = await api("/api/schedule?week=" + SCHED.week);
    const d = (r.data && Object.keys(r.data).length) ? r.data : null;
    if (!d) { toast("\uc774 \uc8fc\uc758 \ucd9c\uace0 \uc2a4\ucf00\uc904\uc774 \ube44\uc5b4 \uc788\uc2b5\ub2c8\ub2e4"); return; }
    SCHED.data = _schedNorm(JSON.parse(JSON.stringify(d)), SCHED.week);
    SCHED.dirty = true;
    renderSchedule();
    toast("\ucd9c\uace0 \uc2a4\ucf00\uc904\uc5d0\uc11c \ud45c\ub97c \ubd88\ub7ec\uc654\uc2b5\ub2c8\ub2e4 \u2014 \uc0dd\uc0b0\uc5d0 \ub9de\uac8c \ud3b8\uc9d1 \ud6c4 \uc800\uc7a5\ud558\uc138\uc694");
  } catch (e) { /* api \ud1a0\uc2a4\ud2b8 */ }
}
if ($("schedFromShip")) $("schedFromShip").onclick = schedImportFromShip;
// ── 출고 제품 담기 팝업 — 출고 표를 그대로 보여주고, 제품 클릭 시 생산 표(선택 날짜 열)에 추가 ──
const SPICK = { ship: null };
async function openSchedPick() {
  if (SCHED.kind !== "prod") return;
  SPICK.week = SCHED.week;   // 팝업이 보여주는 출고 주(◀ ▶로 다른 주 출고분도 당겨 담을 수 있음)
  if (!(await _schedPickLoad(SPICK.week))) return;
  if (!SCHED.editMode) { SCHED.editMode = true; _schedSyncEditUI(); renderSchedule(); }   // 담기는 편집 중에만 — 팝업 열면 자동으로 편집 모드
  _schedPickFillTargets();
  _schedPickRender();
  _schedPickShow();
}
// 팝업 출고 주 로드 — 그 주 출고 스케줄 + '다른 주 생산 스케줄'에 이미 담긴 수량(당겨 생산분)도 합산해 카드 잔량에 반영
async function _schedPickLoad(week) {
  let data = {};
  try { const r = await api("/api/schedule?week=" + week); data = (r && r.data) || {}; } catch (e) { toast("출고 스케줄을 불러오지 못했습니다"); return false; }
  SPICK.ship = data;
  SPICK.otherPlaced = await _schedPickOtherPlaced(week);
  if ($("schedPickWeek")) $("schedPickWeek").textContent = week + " 주" + (week === SCHED.week ? "" : (week > SCHED.week ? " — 다음 주 출고분(당겨 생산)" : " — 지난 주 출고분"));
  return true;
}
async function _schedPickOtherPlaced(shipWeek) {
  const weeks = new Set([_schedAddDays(shipWeek, -7), shipWeek, _schedAddDays(shipWeek, 7), _schedAddDays(SCHED.week, -7), _schedAddDays(SCHED.week, 7)]);
  weeks.delete(SCHED.week);   // 현재 편집 중인 주는 화면 데이터(SCHED.data)로 계산
  const m = {};
  await Promise.all([...weeks].map(async w => {
    try {
      const r = await api("/api/prodschedule?week=" + w); const d = r && r.data;
      if (!d || !Array.isArray(d.groups)) return;
      d.groups.forEach(g => (g.items || []).forEach(x => {
        if (!x || x.spacer || !(x.label || "").trim()) return;
        const sm = _schedItemSrcs(x); if (sm) Object.keys(sm).forEach(k => { m[k] = (m[k] || 0) + _schedQtyNum(sm[k]); });
      }));
    } catch (e) {}
  }));
  return m;
}
// [↩ 빼기] — 이 출처(카드)로 담은 수량을 이번 주 생산 표에서 되돌린다. 합쳐진 칸이면 그 몫만 차감, 단독 칸이면 칸을 비움.
function _schedPickUndo(key) {
  if (!SCHED.data) return;
  const lbl = String(key).split("|")[0]; let removed = 0, cells = 0;
  (SCHED.data.groups || []).forEach(g => (g.items || []).forEach((x, i, arr) => {
    if (!x || x.spacer || !(x.label || "").trim()) return;
    const m = _schedItemSrcs(x);
    if (m) {
      const hit = Object.keys(m).filter(k => _schedKeyEq(k, key)); if (!hit.length) return;
      const amt = hit.reduce((a, k) => a + _schedQtyNum(m[k]), 0);
      const rest = {}; Object.keys(m).forEach(k => { if (!hit.includes(k)) rest[k] = m[k]; });
      removed += amt; cells++;
      const left = _schedQtyNum(x.qty) - amt;
      if (!Object.keys(rest).length || left <= 0) { arr[i] = _schedBlankItem(); return; }   // 이 출처뿐이면 칸 비움
      x.qty = String(left);
      if (Object.keys(rest).length === 1) { x.src = Object.keys(rest)[0]; delete x.srcs; } else { x.srcs = rest; x.src = Object.keys(rest)[0]; }
      if (x.srcMeta) hit.forEach(k => { delete x.srcMeta[k]; });
      if (x.boxesAuto !== false) x.boxes = _schedBoxesFor(x, x.qty, x.pack);
    } else if ((x.label || "").trim() === lbl) { removed += _schedQtyNum(x.qty); cells++; arr[i] = _schedBlankItem(); }   // 예전 항목(출처 없음)
  }));
  if (!cells) {
    const other = (SPICK.otherPlaced || {}); const inOther = Object.keys(other).some(k => _schedKeyEq(k, key) && _schedQtyNum(other[k]) > 0);
    toast(inOther ? "이번 주가 아닌 다른 주 생산 스케줄에 담겨 있어요 — 그 주를 열어 빼 주세요" : "이번 주 생산 표에 담긴 항목이 없습니다"); return;
  }
  SCHED.dirty = true; renderSchedule(); _schedPickRefresh();
  toast(NF(removed) + "개를 생산 표에서 뺐습니다");
}
if ($("schedPickBody")) $("schedPickBody").addEventListener("click", e => {
  const u = e.target.closest("[data-undo]"); if (!u) return;
  e.preventDefault(); e.stopPropagation(); _schedPickUndo(u.dataset.undo);
});
async function _schedPickGo(delta) {
  const w = delta === 0 ? SCHED.week : _schedAddDays(SPICK.week || SCHED.week, delta * 7);
  SPICK.week = w;
  if (await _schedPickLoad(w)) _schedPickRender();
}
if ($("schedPickPrev")) { $("schedPickPrev").onclick = () => _schedPickGo(-1); $("schedPickNext").onclick = () => _schedPickGo(1); $("schedPickThis").onclick = () => _schedPickGo(0); }
function _schedPickFillTargets() {
  const sel = $("schedPickTarget"); if (!sel) return;
  const prev = sel.value;
  const groups = (SCHED.data && SCHED.data.groups) || [];
  sel.innerHTML = groups.map((g, i) => `<option value="${i}">${g.shipDate ? esc(_schedMD(g.shipDate)) : "열 " + (i + 1)}</option>`).join("")
    + `<option value="__new__">＋ 새 날짜 열</option>`;
  if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
}
// 출고 제품의 출처 키 — 출고 표의 줄 하나가 카드 하나(제품명|거래처|출고일|개입). 완전히 같은 줄이 또 있으면 #2, #3…으로 구분.
// 생산 표에 담긴 항목은 src(하나) 또는 srcs({키: 수량}, 여러 출처를 한 칸에 합친 경우)로 출처를 기억해 카드별 남은 수량을 계산한다.
// 출고 스케줄에서 박스를 손으로 고친 경우(예 10개입인데 12,800개 → 128박스 = 100개/박스) '한 박스당 개수'를 키에 담아 생산 스케줄이 그대로 따라간다
function _schedPerBoxOf(it) {
  if (!it || it.boxesAuto !== false) return "";   // 자동 계산된 박스는 비율이 아님(개입으로 계산) — 직접 입력한 박스만 '박스당 개수'로 넘긴다
  const num = v => { const n = Number(String(v == null ? "" : v).replace(/[^\d.]/g, "")); return isFinite(n) ? n : 0; };
  const q = num(it.qty), b = num(it.boxes);
  return (q > 0 && b > 0) ? String(Math.round(q / b * 1000) / 1000) : "";
}
function _schedPerBoxKey(key) { const seg = String(key || "").replace(/#\d+$/, "").split("|"); const n = seg.length >= 7 ? Number(seg[6]) : 0; return isFinite(n) && n > 0 ? n : 0; }
// 담긴 항목의 출처(카드) 메타 — 담을 때 저장하고(srcMeta), 생산 스케줄을 열 때마다 출고 스케줄의 최신 값으로 갱신된다.
// 예전 항목(속성 키만 있음)은 키 토막에서 읽는다.
function _schedSrcMeta(it, key) {
  const m = it && it.srcMeta && it.srcMeta[key];
  if (m && typeof m === "object") return m;
  if (!key || String(key).startsWith("u:")) return null;
  const seg = _schedKeySegs(key);
  return { attr: key, label: seg[0] || "", partner: seg[1] || "", shipDate: seg[2] || "", pack: seg[3] || "", expiry: seg[4] || "", expiry2: seg[5] || "", perBox: seg.length >= 7 ? seg[6] : "" };
}
function _schedPerBoxOfSrc(it, key) { const m = _schedSrcMeta(it, key); const n = m ? Number(m.perBox) : 0; return isFinite(n) && n > 0 ? n : 0; }
// 항목의 박스 수 — 출처에 '박스당 개수'가 있으면 그걸로, 없으면 개입으로
function _schedBoxesFor(it, qty, pack) {
  const q = _schedQtyNum(qty), pb = _schedPerBoxOfSrc(it, it && it.src), pk = _schedQtyNum(pack);
  if (q > 0 && pb > 0) return String(Math.floor(q / pb + 1e-3));
  return (q > 0 && pk > 0) ? String(Math.floor(q / pk + 1e-3)) : "";
}
// 출고 표의 줄 하나 = 카드 하나. 키 = "u:<uid>"(출고 항목 고유번호, 서버가 부여) — uid가 아직 없는 항목은 속성 키(제품|거래처|출고일|개입|소비|예정|박스당개수).
// 반환 keyOf(Map item→key). 카드 메타는 cardMeta(key→{attr, label, partner, shipDate, pack, expiry, expiry2, perBox, qty, week})에 채움.
// 출고 열의 공통 소비기한/예정 — 출고 표는 열에 날짜 하나만 보여 주므로, 날짜가 빈 제품은 그 열의 날짜를 따른다(열에 날짜가 2종 이상이면 애매하니 빈 값 그대로).
function _schedGroupExp(g, f) { const u = [...new Set(((g && g.items) || []).map(x => ((x && x[f]) || "").trim()).filter(Boolean))]; return u.length === 1 ? u[0] : ""; }
function _schedShipKeys(groups, week, cardMeta) {
  const cnt = new Map(), keyOf = new Map();
  groups.forEach(g => (g.items || []).forEach(it => {
    if (!it || !(it.label || "").trim()) return;
    const attr0 = [(it.label || "").trim(), (it.partner || g.partner || "").trim(), g.shipDate || "", String(it.pack || "").trim(), (it.expiry || "").trim(), (it.expiry2 || "").trim(), _schedPerBoxOf(it)].join("|");
    const n = cnt.get(attr0) || 0; cnt.set(attr0, n + 1);
    const attr = n ? attr0 + "#" + (n + 1) : attr0;
    const key = it.uid ? "u:" + it.uid : attr;
    keyOf.set(it, key);
    if (cardMeta) cardMeta[key] = { attr, label: (it.label || "").trim(), partner: (it.partner || g.partner || "").trim(), shipDate: g.shipDate || "", pack: String(it.pack || "").trim(), expiry: (it.expiry || "").trim(), expiry2: (it.expiry2 || "").trim(), perBox: _schedPerBoxOf(it), qty: _schedQtyNum(it.qty), week: week || "" };
    if (cardMeta) ["expiry", "expiry2"].forEach(f => { if (!cardMeta[key][f]) cardMeta[key][f] = _schedGroupExp(g, f); });   // attr(키)은 원래 값 그대로 두고 표시용 메타만 채움
  }));
  return keyOf;
}
const _schedQtyNum = v => { const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, "")); return isFinite(n) ? n : 0; };
// 항목의 출처별 수량 맵 — srcs가 있으면 그것, 아니면 {src: qty}
function _schedItemSrcs(x) {
  if (x.srcs && typeof x.srcs === "object") return x.srcs;
  return x.src ? { [x.src]: _schedQtyNum(x.qty) } : null;
}
// 생산 표 전체에서 이 출처(카드)로 담긴 수량 합계 (예전 항목(출처 없음)은 제품명으로 매칭)
// 키 비교 — 같으면 true. 예전(소비기한 없는 4토막) 키는 앞 4토막이 같으면 같은 출처로 본다(호환).
// 담긴 항목의 출처 키(a)가 카드 키(b)와 같은 출처인가.
//  - 정확히 같으면 같음.
//  - 출고 스케줄을 고쳐 키 뒷부분(소비기한·박스 비율)이 바뀐 경우: a와 정확히 같은 카드가 없을 때
//    제품|거래처|출고일|개입(앞 4토막)이 같은 카드(여럿이면 첫 번째)와 같은 출처로 본다. 앞 4토막도 없으면 제품|거래처|출고일 3토막이 유일할 때.
//  - 예전(짧은) 키는 앞 토막이 같으면 같음.
function _schedKeySegs(k) { return String(k || "").replace(/#\d+$/, "").split("|"); }
function _schedCardAttr(k) { const cm = (typeof SPICK !== "undefined" && SPICK.cardMeta) || {}; return (cm[k] && cm[k].attr) || k; }
function _schedKeyResolve(a) {
  const keys = (typeof SPICK !== "undefined" && Array.isArray(SPICK.keys)) ? SPICK.keys : null;
  if (!keys) return null;
  if (keys.includes(a)) return a;
  if (String(a).startsWith("u:")) return null;   // uid 키인데 카드가 없음 = 출고 항목이 지워짐 → 연결 안 됨
  const sa = _schedKeySegs(a); if (sa.length < 3) return null;
  const same = (k, n) => { const sk = _schedKeySegs(_schedCardAttr(k)); if (sk.length < n) return false; for (let i = 0; i < n; i++) if (sk[i] !== sa[i]) return false; return true; };
  const c4 = sa.length >= 4 ? keys.filter(k => same(k, 4)) : [];
  if (c4.length) return c4[0];
  const c3 = keys.filter(k => same(k, 3));
  if (c3.length === 1) return c3[0];
  if (c3.length) return null;
  const c2 = keys.filter(k => same(k, 2));   // 출고일까지 바뀐 경우: 제품|거래처가 유일하면 그 카드로
  return c2.length === 1 ? c2[0] : null;
}
function _schedKeyEq(a, b) {
  if (a === b) return true;
  if (String(a).startsWith("u:")) return false;                              // uid 키는 정확히 같을 때만
  if (String(b).startsWith("u:")) return _schedKeyResolve(a) === b;          // 예전 속성 키 → 카드(uid)로 해석
  const sa = _schedKeySegs(a), sb = _schedKeySegs(b);
  const n = Math.min(sa.length, sb.length); if (n < 4) return false;
  for (let i = 0; i < 4; i++) if (sa[i] !== sb[i]) return false;
  if (sa.length !== sb.length) return true;              // 예전(짧은) 키 호환
  const r = _schedKeyResolve(a);                          // 뒷부분만 다름 → 카드 목록에서 어느 카드 것인지 결정
  return r == null ? true : r === b;
}
// 담긴 항목을 현재 카드 목록(SPICK.keys/cardMeta, 출고 주 scopeWeek)에 맞춰 갱신:
//  1) 예전 속성 키는 맞는 카드의 uid 키로 바꾼다(출고 스케줄을 고쳐도 연결 유지). 다른 주 출고분 키는 건드리지 않는다.
//  2) 연결된 출처의 메타(소비기한·개입·박스당개수)를 출고 스케줄 최신 값으로 갱신하고, 출처가 하나뿐인 칸은 칸의 소비기한·개입·박스도 따라 바꾼다.
function _schedRelinkPlaced(scopeWeek) {
  if (!SCHED.data || !Array.isArray(SPICK.keys)) return 0;
  const cm = SPICK.cardMeta || {}; let n = 0;
  // 출고 표에서 줄을 지웠다 다시 넣으면 uid가 바뀌어 연결이 끊긴다(소비기한 갱신 안 됨) → 제품|거래처|출고일|개입이 같고
  // 아직 아무 칸에도 안 담긴 카드가 딱 하나면 그 카드로 다시 연결한다.
  const placed = new Set(), remap = {};
  (SCHED.data.groups || []).forEach(g => (g.items || []).forEach(x => { if (x && !x.spacer) Object.keys(_schedItemSrcs(x) || {}).forEach(k => placed.add(k)); }));
  const orphan = (x, k) => {
    if (!String(k).startsWith("u:") || SPICK.keys.includes(k)) return null;
    if (k in remap) return remap[k];
    const m = x.srcMeta && x.srcMeta[k]; if (!m || m.week !== scopeWeek) return null;
    const c = SPICK.keys.filter(t => cm[t] && !placed.has(t) && ["label", "partner", "shipDate", "pack"].every(f => (cm[t][f] || "") === (m[f] || "")));
    if (c.length !== 1) return null;
    placed.add(c[0]); return (remap[k] = c[0]);
  };
  const inScope = () => true;   // 속성 키는 카드 목록에서 해석되면 연결(출고 스케줄엔 다른 주 날짜도 들어가므로 주로 거르지 않음)
  (SCHED.data.groups || []).forEach(g => (g.items || []).forEach(x => {
    if (!x || x.spacer || !(x.label || "").trim()) return;
    const cur = _schedItemSrcs(x); if (!cur) return;
    const out = {}; let ch = false;
    Object.keys(cur).forEach(k => {
      let t = k;
      if (!SPICK.keys.includes(k) && inScope(k)) { const r = _schedKeyResolve(k) || orphan(x, k); if (r) t = r; }
      if (t !== k) ch = true;
      out[t] = _schedQtyNum(out[t] || 0) + _schedQtyNum(cur[k]);
    });
    const meta = Object.assign({}, x.srcMeta || {});
    Object.keys(out).forEach(k => { if (cm[k]) { const nm = Object.assign({}, cm[k]); if (JSON.stringify(meta[k] || null) !== JSON.stringify(nm)) { meta[k] = nm; ch = true; } } });
    Object.keys(meta).forEach(k => { if (!(k in out)) delete meta[k]; });
    if (!ch) return;
    n++;
    const keys = Object.keys(out);
    if (keys.length === 1) { x.src = keys[0]; delete x.srcs; } else { x.srcs = out; x.src = keys[0]; }
    x.srcMeta = meta;
    if (keys.length === 1 && meta[keys[0]]) {   // 출처가 하나 → 칸의 소비기한·개입도 출고 최신 값으로
      const mm = meta[keys[0]];
      x.expiry = mm.expiry || ""; x.expiry2 = mm.expiry2 || ""; if (mm.pack) x.pack = mm.pack;
    }
    if (x.boxesAuto !== false) x.boxes = _schedBoxesFor(x, x.qty, x.pack);
  }));
  if (n) SCHED.dirty = true;
  return n;
}
// 생산 스케줄을 열 때: 담긴 항목들이 참조하는 출고 주(이번 주 + 메타의 주)를 읽어 소비기한·개입·박스를 최신으로 맞춘다
async function _schedRefreshFromShip() {
  if (SCHED.kind !== "prod" || !SCHED.data) return;
  const weeks = new Set([SCHED.week]);
  (SCHED.data.groups || []).forEach(g => (g.items || []).forEach(x => {
    const cur = x && _schedItemSrcs(x); if (!cur) return;
    Object.keys(cur).forEach(k => { const m = _schedSrcMeta(x, k); if (m && m.week) weeks.add(m.week); else if (m && m.shipDate) weeks.add(_schedMonday(m.shipDate)); });
  }));
  const list = [...weeks].filter(Boolean).slice(0, 6);
  const keep = { keys: SPICK.keys, cardMeta: SPICK.cardMeta };
  let changed = 0;
  SCHED.shipCards = [];   // 출고 카드(키·제품·출고 수량) — 생산에 담긴 수량이 출고 수량보다 많은지 검사용
  for (const w of list) {
    let d = null; try { const r = await api("/api/schedule?week=" + w); d = r && r.data; } catch (e) { d = null; }
    if (!d || !Array.isArray(d.groups)) continue;
    const cm = {}; const keyOf = _schedShipKeys(d.groups, w, cm);
    SPICK.keys = [...keyOf.values()]; SPICK.cardMeta = cm;
    changed += _schedRelinkPlaced(w);
    d.groups.forEach(g => (g.items || []).forEach(it => { const k = keyOf.get(it);
      if (k && (it.label || "").trim()) SCHED.shipCards.push({ key: k, label: it.label, shipQ: _schedQtyNum(it.qty), shipDate: it.shipDate || g.shipDate || "" }); }));
  }
  SPICK.keys = keep.keys; SPICK.cardMeta = keep.cardMeta;
  return changed;
}
// 이 주 생산 표에 이 출처(카드)로 담긴 수량 (다른 주 생산분 제외)
function _schedPlacedHere(key) {
  let sum = 0;
  ((SCHED.data && SCHED.data.groups) || []).forEach(g => (g.items || []).forEach(x => {
    if (!x || x.spacer || !(x.label || "").trim()) return;
    const m = _schedItemSrcs(x); if (m) Object.keys(m).forEach(k => { if (_schedKeyEq(k, key)) sum += _schedQtyNum(m[k]); });
  }));
  return sum;
}
// 출고 스케줄에서 수량이 줄어 생산 표에 출고보다 많이 담긴 제품 목록
function _schedOverList() {
  if (SCHED.kind !== "prod") return [];
  return (SCHED.shipCards || []).map(c => ({ ...c, placed: _schedPlacedHere(c.key) }))
    .filter(c => c.shipQ > 0 && c.placed - c.shipQ > 1e-9);
}
function _schedWarnRender() {
  const el = $("schedQtyWarn"); if (!el) return;
  const over = _schedOverList();
  if (!over.length) { el.style.display = "none"; el.innerHTML = ""; return; }
  el.style.display = "";
  el.innerHTML = `<b>⚠ 출고 스케줄 수량이 바뀌었습니다 — 생산 표에 출고보다 많이 담긴 제품 ${over.length}개</b>`
    + over.map(c => `<div style="margin-top:3px;">· <b>${esc(c.label)}</b>${c.shipDate ? ` <span style="opacity:.75;">(${esc(_schedMD(c.shipDate))} 출고)</span>` : ""} — 출고 <b>${NF(c.shipQ)}</b>개인데 생산 표에 <b>${NF(c.placed)}</b>개 (<b>${NF(c.placed - c.shipQ)}</b>개 초과)
        <button class="btn ghost sm" data-schedtrim="${esc(c.key)}" style="margin-left:6px; padding:0 8px; color:#8a1f11; border-color:#e5b4b4; background:#fff;" title="생산 표의 이 제품 수량을 출고 수량(${NF(c.shipQ)}개)으로 줄입니다 — 저장해야 확정">출고 수량으로 맞추기</button></div>`).join("")
    + `<div style="margin-top:4px; font-size:11.5px; opacity:.8;">이미 생산했다면 그대로 두셔도 됩니다 · 맞추기는 생산 표 수량만 줄이고 [💾 저장]을 눌러야 확정됩니다</div>`;
}
// 초과분만큼 이 출처로 담긴 칸 수량을 줄인다 (뒤쪽 칸부터) — 0이 되면 칸 비움
function _schedTrimToShip(key) {
  const c = (SCHED.shipCards || []).find(x => x.key === key); if (!c) return;
  let excess = _schedPlacedHere(key) - c.shipQ; if (!(excess > 0)) return;
  const cells = [];
  (SCHED.data.groups || []).forEach(g => (g.items || []).forEach((x, i, arr) => {
    if (!x || x.spacer || !(x.label || "").trim()) return;
    const m = _schedItemSrcs(x); if (!m) return;
    const hit = Object.keys(m).filter(k => _schedKeyEq(k, key)); if (hit.length) cells.push({ x, i, arr, hit });
  }));
  const cut0 = excess;
  for (let n = cells.length - 1; n >= 0 && excess > 0; n--) {
    const { x, i, arr, hit } = cells[n]; const m = Object.assign({}, _schedItemSrcs(x));
    for (const k of hit) {
      if (excess <= 0) break;
      const v = _schedQtyNum(m[k]), cut = Math.min(v, excess);
      m[k] = v - cut; excess -= cut; x.qty = String(Math.max(0, _schedQtyNum(x.qty) - cut));
      if (m[k] <= 0) { delete m[k]; if (x.srcMeta) delete x.srcMeta[k]; }
    }
    const keys = Object.keys(m);
    if (_schedQtyNum(x.qty) <= 0) { arr[i] = _schedBlankItem(); continue; }
    if (!keys.length) { x.src = ""; delete x.srcs; }
    else if (keys.length === 1 && _schedQtyNum(m[keys[0]]) === _schedQtyNum(x.qty)) { x.src = keys[0]; delete x.srcs; }
    else { x.srcs = m; x.src = keys[0]; }
    if (x.boxesAuto !== false) x.boxes = _schedBoxesFor(x, x.qty, x.pack);
  }
  SCHED.dirty = true; renderSchedule(); _schedPickRefresh();
  toast(`'${c.label}' 생산 수량을 ${NF(cut0 - excess)}개 줄여 출고 수량 ${NF(c.shipQ)}개에 맞췄습니다 — 저장해야 확정됩니다`);
}
document.addEventListener("click", e => {
  const t = e.target.closest("[data-schedtrim]"); if (!t) return;
  e.preventDefault(); e.stopPropagation(); _schedTrimToShip(t.dataset.schedtrim);
});
function _schedPlacedQty(key) {
  const lbl = key.split("|")[0]; let sum = 0;
  ((SCHED.data && SCHED.data.groups) || []).forEach(g => (g.items || []).forEach(x => {
    if (x.spacer || !(x.label || "").trim()) return;
    const m = _schedItemSrcs(x);
    if (m) Object.keys(m).forEach(k => { if (_schedKeyEq(k, key)) sum += _schedQtyNum(m[k]); });
    else if ((x.label || "").trim() === lbl) sum += _schedQtyNum(x.qty);
  }));
  const other = (typeof SPICK !== "undefined" && SPICK.otherPlaced) || {};   // 다른 주 생산 스케줄에 당겨 담은 수량
  Object.keys(other).forEach(k => { if (_schedKeyEq(k, key)) sum += _schedQtyNum(other[k]); });
  return sum;
}
// dest 칸에 수량·출처를 합친다(같은 제품을 같은 칸에 또 놓았을 때)
function _schedMergeInto(dest, addQty, addSrcs, addMeta) {
  const cur = Object.assign({}, _schedItemSrcs(dest) || {});
  Object.keys(addSrcs || {}).forEach(k => { cur[k] = _schedQtyNum(cur[k] || 0) + _schedQtyNum(addSrcs[k]); });
  dest.qty = String(_schedQtyNum(dest.qty) + _schedQtyNum(addQty));
  if (Object.keys(cur).length) { dest.srcs = cur; dest.src = Object.keys(cur)[0]; }
  if (addMeta) dest.srcMeta = Object.assign({}, dest.srcMeta || {}, addMeta);
  if (dest.boxesAuto !== false) dest.boxes = _schedBoxesFor(dest, dest.qty, dest.pack);
}
// 합쳐진 칸의 수량을 직접 고치면 차이를 마지막 출처부터 반영해 출처별 수량 합 = 칸 수량을 유지
function _schedSrcsAfterQtyEdit(x) {
  if (!x.srcs) return;
  const keys = Object.keys(x.srcs); let delta = _schedQtyNum(x.qty) - keys.reduce((a, k) => a + _schedQtyNum(x.srcs[k]), 0);
  for (let i = keys.length - 1; i >= 0 && delta !== 0; i--) {
    const v = _schedQtyNum(x.srcs[keys[i]]), nv = Math.max(0, v + delta); delta -= (nv - v); x.srcs[keys[i]] = nv;
  }
  if (delta > 0) x.srcs[keys[keys.length - 1]] = _schedQtyNum(x.srcs[keys[keys.length - 1]]) + delta;
}
function _schedPickRender() {
  const host = $("schedPickBody"); if (!host) return;
  const groups = (SPICK.ship && SPICK.ship.groups) || [];
  const cm = {}; const keyOf = _schedShipKeys(groups, SPICK.week || SCHED.week, cm);   // 출고 표의 줄 하나 = 카드 하나(uid 키)
  SPICK.keys = [...keyOf.values()]; SPICK.cardMeta = cm;
  if (_schedRelinkPlaced(SPICK.week || SCHED.week)) renderSchedDoc();   // 출고 스케줄이 바뀐 뒤에도 담긴 항목이 카드에 계속 연결·최신 표시
  // 수량 기준: 카드 수량 − 담긴 수량 = 남은 수량. 일부만 담았으면 남은 수량으로 다시 끌 수 있고(다른 요일·시간 OK), 0이면 잠김
  const cols = groups.map(g => {
    const cards = (g.items || []).filter(it => (it.label || "").trim()).map(it => {
      const key = keyOf.get(it), shipQ = _schedQtyNum(it.qty), used = _schedPlacedQty(key);
      const rem = shipQ - used, budget = shipQ > 0;
      const over = budget && rem < -1e-9;   // 출고 수량이 줄어 담긴 수량이 더 많음
      const full = budget ? rem <= 0 : false, partial = budget && used > 0 && rem > 0, anyPlaced = used > 0;
      const payload = esc(JSON.stringify({ label: it.label, qty: partial ? String(rem) : it.qty, shipQty: shipQ, src: key, meta: cm[key] || null, pack: it.pack, partner: it.partner || g.partner || "", expiry: cm[key].expiry, expiry2: cm[key].expiry2 }));
      const badge = over ? `<span class="chip" style="font-size:9.5px; background:#fdecea; color:#c0392b; font-weight:800;" title="출고 스케줄 수량이 ${NF(shipQ)}개로 바뀌었는데 생산 표에는 ${NF(used)}개가 담겨 있습니다 — 초과분을 빼거나 [맞추기]를 누르세요">초과 ${NF(-rem)}</span>${_schedPlacedHere(key) - shipQ > 1e-9 ? ` <span data-schedtrim="${esc(key)}" title="생산 표 수량을 출고 수량(${NF(shipQ)}개)으로 줄입니다" style="font-size:10px; color:#c0392b; cursor:pointer; border:1px solid #e5b4b4; border-radius:5px; padding:0 5px; background:#fff;">맞추기</span>` : ""}`
        : full ? `<span class="chip ok" style="font-size:9.5px;">담김 완료</span>`
        : partial ? `<span class="chip" style="font-size:9.5px; background:#fff3e0; color:#b45f06;">남음 ${NF(rem)}</span>`
        : (anyPlaced ? `<span class="chip ok" style="font-size:9.5px;">담김</span>` : "");
      const undo = anyPlaced ? ` <span class="sched-pick-undo" data-undo="${esc(key)}" title="이 카드로 담은 ${NF(used)}개를 생산 표에서 다시 빼냅니다 (합쳐진 칸이면 이 몫만 차감)" style="float:right; font-size:10px; color:#b33; cursor:pointer; border:1px solid #e5b4b4; border-radius:5px; padding:0 5px; background:#fff; line-height:16px;">↩ 빼기</span>` : "";
      return `<button type="button" class="sched-pick-card" draggable="${full ? "false" : "true"}" data-pick="${payload}" ${full ? 'aria-disabled="true" title="출고 수량을 모두 담았습니다 — [↩ 빼기]로 되돌리거나 생산 표에서 수량을 줄이면 다시 담을 수 있어요"' : (partial ? `title="남은 ${NF(rem)}개를 끌어다 놓으면 담깁니다"` : "")}
        style="display:block; width:100%; text-align:left; border:1px solid var(--line); border-left:3px solid ${over ? "#c0392b" : full ? "#37a24a" : (partial ? "#e08a1e" : "var(--accent,#2f6df0)")}${over ? "; background:#fff6f5" : ""}; border-radius:8px; padding:5px 8px; margin-bottom:5px; background:#fff; cursor:${full ? "default" : "grab"}; font-size:12px;">
        ${undo}<span style="${full && !over ? "opacity:.45;" : ""}"><b>${esc(it.label)}</b> <span class="num">${esc(numFmtText(it.qty))}</span>${it.pack ? ` <span class="auto" style="font-size:10.5px">${esc(numFmtText(it.pack))}</span>` : ""}</span> ${badge}</button>`;
    }).join("") || `<div class="auto" style="font-size:11.5px; padding:6px;">제품 없음</div>`;
    return `<div style="flex:0 0 165px; border:1px solid var(--line); border-radius:8px; padding:6px; background:#fff;">
      <div style="font-weight:800; font-size:12.5px; text-align:center; padding-bottom:4px; border-bottom:1px solid var(--line-soft); margin-bottom:6px;">${esc(g.name || "—")}${g.partner ? `<div class="auto" style="font-weight:500; font-size:10.5px;">${esc(g.partner)}</div>` : ""}${g.shipDate ? `<div class="auto" style="font-weight:500; font-size:10px;">${esc(_schedMD(g.shipDate))}</div>` : ""}</div>
      ${cards}</div>`;
  }).join("") || `<div class="auto" style="padding:20px; text-align:center;">이 주의 출고 스케줄에 제품이 없습니다</div>`;
  host.innerHTML = `<div style="display:flex; gap:8px; align-items:flex-start; min-width:min-content;">${cols}</div>`;
  if ($("schedPickCount")) $("schedPickCount").textContent = "제품을 아래 생산 표의 요일 열로 끌어다 놓으세요";
}
function _schedPickRefresh() { const ov = $("schedPickOverlay"); if (ov && ov.classList.contains("on")) _schedPickRender(); }
// 출고 제품 카드 하나를 gi(요일 열)에 담기 — 드롭 전용
// 출고 제품 카드를 (열 gcol, 행 grow) 칸에 담기 — 드롭 위치의 셀에 정확히
function _schedPickAdd(it, gcol, grow) {
  const groups = SCHED.data.groups || (SCHED.data.groups = []);
  if (gcol == null || gcol < 0 || !groups[gcol]) return;
  const g = groups[gcol]; g.items = g.items || [];
  // 수량 기준 — 남은 수량이 없으면 못 담고, 있으면 남은 수량으로 담는다(같은 제품을 여러 요일·시간으로 나누어 담기 OK)
  let qty = it.qty;
  if (it.src && it.shipQty > 0) {
    const rem = it.shipQty - _schedPlacedQty(it.src);
    if (rem <= 0) { toast("'" + it.label + "'은(는) 출고 수량을 모두 담았습니다"); return; }
    qty = String(rem);
  }
  const isEmpty = i => { const x = g.items[i]; return !x || (!(x.label || "").trim() && !x.spacer); };
  let k = grow;
  if (k == null || k < 0) { k = g.items.findIndex((x, i) => isEmpty(i)); if (k < 0) k = g.items.length; }
  else if (!isEmpty(k)) {
    const occ = g.items[k];
    if ((occ.label || "").trim() === (it.label || "").trim()) {   // 같은 제품 위에 놓음 → 수량 합치기
      _schedMergeInto(occ, qty, it.src ? { [it.src]: _schedQtyNum(qty) } : null, (it.src && it.meta) ? { [it.src]: it.meta } : null);
      SCHED.dirty = true; renderSchedule();
      toast("'" + it.label + "' " + NF(_schedQtyNum(qty)) + "개를 합쳐 " + NF(_schedQtyNum(occ.qty)) + "개가 되었습니다"); return;
    }
    toast("그 칸엔 다른 제품이 있어요"); return;
  }
  while (g.items.length <= k) g.items.push(_schedBlankItem());
  const ni = g.items[k];
  ni.label = it.label; ni.qty = qty; ni.pack = it.pack; ni.partner = it.partner; ni.expiry = it.expiry; ni.expiry2 = it.expiry2; ni.spacer = false; ni.src = it.src || ""; delete ni.srcs;
  ni.srcMeta = (it.src && it.meta) ? { [it.src]: it.meta } : undefined;
  if (ni.boxesAuto !== false) ni.boxes = _schedBoxesFor(ni, qty, it.pack);   // 출고 스케줄에서 손으로 고친 박스 비율을 따름
  SCHED.dirty = true;
  if (!SCHED.editMode) { SCHED.editMode = true; _schedSyncEditUI(); }
  renderSchedule();
  toast("'" + it.label + "' " + (NF(_schedQtyNum(qty)) || "") + "개 담았습니다");
}
// 생산 표 안에서 항목을 (열,행)에서 (열,행)으로 이동 — 대상 칸이 차있으면 서로 맞바꿈
function _schedMoveItem(fromGc, fromGr, toGc, toGr) {
  const groups = (SCHED.data && SCHED.data.groups) || [];
  if (!groups[fromGc] || !groups[toGc]) return;
  const g1 = groups[fromGc]; g1.items = g1.items || [];
  const from = g1.items[fromGr]; if (!from || !(from.label || "").trim()) return;
  if (fromGc === toGc && fromGr === toGr) return;
  const g2 = groups[toGc]; g2.items = g2.items || [];
  if (toGr == null || toGr < 0) toGr = g2.items.length;
  while (g2.items.length <= toGr) g2.items.push(_schedBlankItem());
  const dest = g2.items[toGr], destFilled = dest && (dest.label || "").trim() && !dest.spacer;
  if (destFilled && (dest.label || "").trim() === (from.label || "").trim()) {   // 같은 제품 → 수량 합치기
    _schedMergeInto(dest, from.qty, _schedItemSrcs(from), from.srcMeta || null);
    g1.items[fromGr] = _schedBlankItem(); SCHED.dirty = true; renderSchedule();
    toast("'" + from.label + "' 합쳐서 " + NF(_schedQtyNum(dest.qty)) + "개"); return;
  }
  if (destFilled) { g1.items[fromGr] = dest; g2.items[toGr] = from; }        // 맞바꿈
  else { g2.items[toGr] = from; g1.items[fromGr] = _schedBlankItem(); }       // 이동(원 자리 빈칸)
  SCHED.dirty = true; renderSchedule();
  toast("'" + from.label + "' 이동됨");
}
// ── 통합 드래그: 팝업 카드(추가) + 표 안 항목 핸들(이동) → 생산 표 셀(열·행)에 드롭, 대상 셀 하이라이트 ──
let _schedPickDrag = null, _schedItemDrag = null;
function _schedHiClear() { document.querySelectorAll("#schedDoc .sched-gcol-hi").forEach(el => el.classList.remove("sched-gcol-hi")); }
function _schedHiCell(cell) { _schedHiClear(); if (cell) cell.classList.add("sched-gcol-hi"); }
// 제품 칸의 빈 곳(입력칸·버튼 제외)을 잡으면 그 칸 전체를 끌 수 있게 — 항상 draggable로 두면 안의 입력칸 글자 선택이 안 되므로 mousedown 때만 켠다
let _schedCellArm = null;
document.addEventListener("mousedown", e => {
  if (e.button !== 0) return;
  const grab = e.target.closest("#schedDoc .sched-cell-grab"); if (!grab) return;
  if (e.target.closest("input,select,textarea,button,.sched-ectl,.sched-shandle")) return;
  const td = grab.closest("td[data-gcol]"); if (!td) return;
  td.setAttribute("draggable", "true"); _schedCellArm = td;
}, true);
function _schedCellDisarm() { if (_schedCellArm) { _schedCellArm.removeAttribute("draggable"); _schedCellArm = null; } }
document.addEventListener("mouseup", _schedCellDisarm);
document.addEventListener("dragstart", e => {
  const c = e.target.closest(".sched-pick-card");
  if (c) { try { _schedPickDrag = JSON.parse(c.dataset.pick); } catch (x) { _schedPickDrag = null; } _schedItemDrag = null; try { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData("text/plain", ""); } catch (x) {} return; }
  const h = e.target.closest(".sched-ihandle");
  if (h) { const p = (h.dataset.sdrag || "").split(":"); _schedItemDrag = { gi: +p[0], ii: +p[1] }; _schedPickDrag = null; try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); } catch (x) {} return; }
  const td = e.target.closest("#schedDoc td[data-gcol][draggable='true']");   // 칸 전체 잡고 끌기
  if (td) { _schedItemDrag = { gi: +td.dataset.gcol, ii: +td.dataset.grow }; _schedPickDrag = null; try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); } catch (x) {} }
});
// 드래그 중 화면 위·아래 가장자리에 가면 표(스크롤 영역)와 페이지를 자동으로 스크롤 — 가려진 맨 위(08:00) 행에도 놓을 수 있게
//  dragover는 마우스가 멈추면 0.35초에 한 번만 오므로 이벤트마다 스크롤하면 거의 안 움직인다 →
//  마지막 위치를 기억해 두고 드래그 중엔 매 프레임(rAF) 계속 스크롤. 가장자리에 깊이 들어갈수록 빨라짐.
//  표(스크롤 영역)의 경계는 '화면에 보이는 부분' 기준 — 표 아래쪽이 화면 밖이어도 창 아래 가장자리에서 표가 스크롤된다.
const _dragScroll = { y: null, raf: 0 };
function _schedDragAutoScroll(e) {
  _dragScroll.y = e.clientY;
  if (!_dragScroll.raf) _dragScroll.raf = requestAnimationFrame(_schedDragScrollTick);
}
function _schedDragScrollStop() { _dragScroll.y = null; if (_dragScroll.raf) { cancelAnimationFrame(_dragScroll.raf); _dragScroll.raf = 0; } }
function _schedDragScrollTick() {
  _dragScroll.raf = 0;
  if ((!_schedPickDrag && !_schedItemDrag && !_spanDrag) || _dragScroll.y == null) return;
  const y = _dragScroll.y, EDGE = 90, TOPBAR = 140;   // 상단 140px = 고정 도구줄에 가려지는 영역
  const speed = d => Math.min(24, 4 + Math.max(0, d) / 5);   // px/프레임 (약 240~1400px/초)
  const host = $("schedDoc");
  if (host && host.scrollHeight > host.clientHeight + 2) {
    const r = host.getBoundingClientRect();
    const top = Math.max(r.top, TOPBAR), bottom = Math.min(r.bottom, window.innerHeight);
    const maxTop = host.scrollHeight - host.clientHeight;
    if (y < top + EDGE && host.scrollTop > 0) host.scrollTop = Math.max(0, host.scrollTop - speed(top + EDGE - y));
    else if (y > bottom - EDGE && host.scrollTop < maxTop) host.scrollTop = Math.min(maxTop, host.scrollTop + speed(y - (bottom - EDGE)));
  }
  const maxWin = document.documentElement.scrollHeight - window.innerHeight;
  if (y < TOPBAR && window.scrollY > 0) window.scrollBy(0, -speed(TOPBAR - y));
  else if (y > window.innerHeight - EDGE && window.scrollY < maxWin - 1) window.scrollBy(0, speed(y - (window.innerHeight - EDGE)));
  if (_spanDrag) _schedSpanUpdate(y);   // 스크롤로 커서 아래 행이 바뀌면 걸칠 행도 따라감
  _dragScroll.raf = requestAnimationFrame(_schedDragScrollTick);
}
document.addEventListener("dragover", e => {
  if (!_schedPickDrag && !_schedItemDrag) return;
  _schedDragAutoScroll(e);
  if (!e.target.closest("#schedDoc")) { _schedHiClear(); return; }
  e.preventDefault();
  _schedHiCell(e.target.closest("#schedDoc [data-gcol]"));
});
document.addEventListener("drop", e => {
  if (!_schedPickDrag && !_schedItemDrag) return;
  const inDoc = e.target.closest("#schedDoc");
  const cell = e.target.closest("#schedDoc [data-gcol]");
  const gcol = cell ? +cell.dataset.gcol : null;
  const grow = (cell && cell.dataset.grow != null) ? +cell.dataset.grow : null;
  const pick = _schedPickDrag, item = _schedItemDrag;
  _schedPickDrag = null; _schedItemDrag = null; _schedHiClear(); _schedDragScrollStop();
  if (!inDoc || gcol == null) return;
  e.preventDefault();
  if (pick) _schedPickAdd(pick, gcol, grow);
  else if (item) _schedMoveItem(item.gi, item.ii, gcol, grow);
});
document.addEventListener("dragend", () => { _schedPickDrag = null; _schedItemDrag = null; _schedHiClear(); _schedCellDisarm(); _schedDragScrollStop(); });
// 생산 스케줄의 작은 빈 칸을 더블클릭 → 그 칸만 입력칸(편집기)으로 연다
document.addEventListener("dblclick", e => {
  const td = e.target.closest("#schedDoc td.sched-empty"); if (!td || !SCHED.data || SCHED.kind !== "prod") return;
  const gi = +td.dataset.gcol, ii = +td.dataset.grow; const g = (SCHED.data.groups || [])[gi]; if (!g) return;
  g.items = g.items || [];
  while (g.items.length <= ii) g.items.push({ label: "", qty: "", pack: "", boxes: "", partner: "", memo: "" });
  SCHED._openCell = gi + ":" + ii; SCHED.dirty = true;
  renderSchedDoc();
  const inp = document.querySelector(`#schedDoc input[data-g="${gi}"][data-i="${ii}"][data-f="label"]`); if (inp) inp.focus();
});
// ── 제품 셀 아래 손잡이를 끌어 '시간 길이'(여러 행에 걸치기) 조절 ──
let _spanDrag = null;
document.addEventListener("mousedown", e => {
  const h = e.target.closest(".sched-shandle"); if (!h) return;
  const p = (h.dataset.sspan || "").split(":"); const gi = +p[0], ii = +p[1];
  const grp = ((SCHED.data && SCHED.data.groups) || [])[gi]; const it = grp && (grp.items || [])[ii]; if (!it) return;
  // 끌기 시작 시점의 시간 행 위치를 스냅샷 — 끄는 동안 표를 다시 그리지 않으므로(행이 커지며 경계가 움직이는 되먹임 방지) 이 기준으로만 판단
  const rows = [...document.querySelectorAll("#schedDoc [data-stime]")].map(td => ({ k: +td.dataset.stime, top: td.getBoundingClientRect().top })).filter(r => !isNaN(r.k));
  const nRows = (SCHED.data.times && SCHED.data.times.length) || grp.items.length;
  let cap = nRows - ii;   // 다음 제품 직전까지만 늘릴 수 있음
  for (let j = ii + 1; j < grp.items.length; j++) { const x = grp.items[j]; if (x && (x.label || "").trim() && !x.spacer) { cap = j - ii; break; } }
  _spanDrag = { gi, ii, rows, cap, span: it.span || 1, start: it.span || 1 };
  _schedSpanHi(ii, _spanDrag.span);
  e.preventDefault(); e.stopPropagation();
}, true);
// 끄는 동안 걸칠 시간 행을 시간칸 강조로 미리 보여준다(표 재렌더 없음)
function _schedSpanHi(ii, span) {
  document.querySelectorAll("#schedDoc [data-stime]").forEach(td => {
    const k = +td.dataset.stime; const tr = td.closest("tr"); if (tr) tr.classList.toggle("sched-span-hi", k >= ii && k < ii + span);
  });
}
// 커서 Y → 걸칠 행 수 갱신 (드래그 중엔 표를 다시 그리지 않으므로 현재 DOM 위치를 그대로 써도 됨 — 스크롤돼도 정확)
function _schedSpanUpdate(y) {
  if (!_spanDrag) return;
  let row = _spanDrag.ii;
  document.querySelectorAll("#schedDoc [data-stime]").forEach(td => { if (td.getBoundingClientRect().top <= y) row = +td.dataset.stime; });
  const span = Math.max(1, Math.min(row - _spanDrag.ii + 1, _spanDrag.cap));
  if (span !== _spanDrag.span) { _spanDrag.span = span; _schedSpanHi(_spanDrag.ii, span); }
}
document.addEventListener("mousemove", e => {
  if (!_spanDrag) return;
  _schedSpanUpdate(e.clientY);
  _schedDragAutoScroll(e);   // 표 아래(위) 가장자리에 대고 있으면 자동 스크롤 → 화면 밖 시간까지 늘릴 수 있음
});
document.addEventListener("mouseup", () => {
  if (!_spanDrag) return;
  _schedDragScrollStop();
  const d = _spanDrag; _spanDrag = null;
  document.querySelectorAll("#schedDoc .sched-span-hi").forEach(tr => tr.classList.remove("sched-span-hi"));
  const grp = ((SCHED.data && SCHED.data.groups) || [])[d.gi]; const it = grp && (grp.items || [])[d.ii]; if (!it) return;
  if (d.span !== d.start) { it.span = d.span; SCHED.dirty = true; renderSchedDoc(); }   // 놓을 때 한 번만 적용
});
// 팝업 이동(제목 잡고 끌기)
let _pickMove = null;
function _schedPickInit() {
  const hdr = $("schedPickHdr"), modal = $("schedPickModal");
  if (!hdr || !modal || hdr._wired) return; hdr._wired = true;
  hdr.addEventListener("mousedown", e => {
    if (e.target.closest("select,input,button,a")) return;
    const r = modal.getBoundingClientRect();
    _pickMove = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.preventDefault();
  });
  document.addEventListener("mousemove", e => {
    if (!_pickMove) return;
    _pickPos = { left: Math.max(0, Math.min(window.innerWidth - 120, e.clientX - _pickMove.dx)),
                 top: Math.max(0, Math.min(window.innerHeight - 60, e.clientY - _pickMove.dy)) };
    modal.style.left = _pickPos.left + "px"; modal.style.top = _pickPos.top + "px";   // transform(scale)은 좌표에 영향 없음
  });
  document.addEventListener("mouseup", () => { _pickMove = null; });
}
function _schedPickShow() {
  const ov = $("schedPickOverlay"), modal = $("schedPickModal");
  ov.classList.add("on");
  ov.style.pointerEvents = "none"; ov.style.background = "transparent";   // 배경 통과 → 뒤 생산 표로 드롭 가능
  if (modal) modal.style.pointerEvents = "auto";
  _pickPos = { left: 24, top: 84 };   // 열 때마다 좌상단 기본 위치
  _schedPickApplyZoom();               // 좌상단 고정 위치 + 현재 줌 적용
  _schedPickInit();
  _schedPickInitResize();
}
// 마우스로 창 크기 조절 — 우하단 핸들을 끌면 비율(zoom)만 바뀜
let _pickResize = null;
function _schedPickInitResize() {
  const h = $("schedPickResize"), modal = $("schedPickModal");
  if (!h || !modal || h._wired) return; h._wired = true;
  h.addEventListener("mousedown", e => {
    const z = _schedPickZoom() || 1, r = modal.getBoundingClientRect();
    _pickResize = { x: e.clientX, w: r.width, baseW: (r.width / z) || 1 };
    e.preventDefault(); e.stopPropagation();
  });
  document.addEventListener("mousemove", e => {
    if (!_pickResize) return;
    let z = (_pickResize.w + (e.clientX - _pickResize.x)) / _pickResize.baseW;
    z = Math.max(0.5, Math.min(1.6, Math.round(z * 100) / 100));
    try { localStorage.setItem("schedPickZoom", z); } catch (x) {}
    _schedPickApplyZoom();
  });
  document.addEventListener("mouseup", () => { _pickResize = null; });
}
// 팝업 크기(비율) 조절 — 내용 유지, zoom으로만 축소/확대. 기본 80%.
function _schedPickZoom() { let z; try { z = parseFloat(localStorage.getItem("schedPickZoom")); } catch (e) {} return z > 0 ? z : 0.9; }
let _pickPos = null;   // 팝업의 화면상 좌상단 위치(줌과 무관하게 유지)
function _schedPickApplyZoom() {
  const b = $("schedPickBody"); if (b) b.style.zoom = "";
  const z = _schedPickZoom();
  const m = $("schedPickModal");
  if (m) {
    if (!_pickPos) _pickPos = { left: 24, top: 84 };
    m.style.zoom = "";
    m.style.position = "fixed"; m.style.margin = "0";
    m.style.left = _pickPos.left + "px"; m.style.top = _pickPos.top + "px";
    m.style.transformOrigin = "top left"; m.style.transform = "scale(" + z + ")";   // 좌상단 기준으로 커짐/작아짐
  }
  const l = $("schedPickZoomLbl"); if (l) l.textContent = Math.round(z * 100) + "%";
}
function _schedPickSetZoom(d) { const z = Math.max(0.5, Math.min(1.5, Math.round((_schedPickZoom() + d) * 20) / 20)); try { localStorage.setItem("schedPickZoom", z); } catch (e) {} _schedPickApplyZoom(); }
if ($("schedPickZoomOut")) $("schedPickZoomOut").onclick = () => _schedPickSetZoom(-0.1);
if ($("schedPickZoomIn")) $("schedPickZoomIn").onclick = () => _schedPickSetZoom(0.1);
function _schedPickHide() {
  const ov = $("schedPickOverlay"); ov.classList.remove("on");
  ov.style.pointerEvents = ""; ov.style.background = "";
}
if ($("schedPickBtn")) $("schedPickBtn").onclick = openSchedPick;
if ($("schedPickClose")) $("schedPickClose").onclick = _schedPickHide;
// 표시 설정 패널 접기/펴기 — 마지막 상태를 브라우저에 저장(출고·생산 공통)
function _schedStyleOpen() { try { return localStorage.getItem("schedStyleOpen") !== "0"; } catch (e) { return true; } }
function _schedApplyStylePanel() {
  const open = _schedStyleOpen();
  const p = $("schedStyle"); if (p) p.style.display = open ? "flex" : "none";   // flex 유지(빈 문자열이면 인라인 flex가 지워져 세로로 쌓임)
  const c = $("schedStyleCaret"); if (c) c.textContent = open ? "▾" : "▸";
}
if ($("schedStyleToggle")) $("schedStyleToggle").addEventListener("click", () => {
  try { localStorage.setItem("schedStyleOpen", _schedStyleOpen() ? "0" : "1"); } catch (e) {}
  _schedApplyStylePanel();
});
// 저장하지 않은 변경이 있으면 확인 후 진행 — 없으면 바로 proceed(). [저장하고 이동]/[저장 안 함]/[취소]
function _schedGuard(proceed, onCancel) {
  if (!SCHED.dirty) { proceed(); return; }
  const msg = $("leaveGuardMsg"); if (msg) msg.textContent = "주간 스케줄에 저장하지 않은 변경이 있습니다. 저장하고 이동할까요?";
  $("leaveGuardOverlay").classList.add("on");
  $("leaveSaveGo").onclick = async () => { $("leaveGuardOverlay").classList.remove("on"); if (await saveSchedule()) proceed(); else if (onCancel) onCancel(); };
  $("leaveDiscard").onclick = () => { $("leaveGuardOverlay").classList.remove("on"); SCHED.dirty = false; proceed(); };
  $("leaveCancel").onclick = () => { $("leaveGuardOverlay").classList.remove("on"); if (onCancel) onCancel(); };
}
const _SCHED_DOW = ["일", "월", "화", "수", "목", "금", "토"];
function _schedMonday(iso) {
  const d = new Date((iso || todayISO()) + "T00:00:00");
  if (isNaN(d)) return _schedMonday(todayISO());
  const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return fmtISO(m);
}
function _schedAddDays(iso, n) { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return fmtISO(d); }
function _schedDayDiff(a, b) { return Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000); }
// 스케줄 안의 모든 날짜(주간 출고일·제품군 출고일·소비기한·예정)를 days만큼 이동
function _schedShiftDates(d, days) {
  if (!days) return;
  const sh = iso => iso ? _schedAddDays(iso, days) : iso;
  if (Array.isArray(d.shipDates)) d.shipDates = d.shipDates.map(sh);
  (d.groups || []).forEach(g => { g.shipDate = sh(g.shipDate); (g.items || []).forEach(it => { it.expiry = sh(it.expiry); it.expiry2 = sh(it.expiry2); }); });
}
function _schedMD(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00"); if (isNaN(d)) return esc(iso);
  return `${d.getMonth() + 1}/${d.getDate()}(${_SCHED_DOW[d.getDay()]})`;
}
function _schedUid() { const a = new Uint8Array(4); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.floor(Math.random() * 256); }); return [...a].map(b => b.toString(16).padStart(2, "0")).join(""); }
function _schedBlankItem() { const o = { product_id: null, label: "", qty: "", pack: "", boxes: "", boxesAuto: true, expiry: "", expiry2: "", partner: "", memo: "", color: "" }; if (typeof SCHED !== "undefined" && SCHED.kind === "ship") o.uid = _schedUid(); return o; }
function _schedBlank(week) {
  const dates = []; for (let i = 0; i < 6; i++) dates.push(_schedAddDays(week, i));
  return { title: "주간 생산·출고 스케줄", note: "※ 스케줄은 현장 상황에 맞게 변경될 수 있음",
    author: (window.ME && ME.username) || "", legend: "", refNote: "",
    fontScale: 1, fontFamily: "", textColor: "", shipDates: dates, groups: [] };
}
function _schedNorm(d, week) {
  d = d || {};
  d.title = d.title || "주간 생산·출고 스케줄";
  if (d.note == null) d.note = "※ 스케줄은 현장 상황에 맞게 변경될 수 있음";
  d.author = d.author || ""; d.legend = d.legend || ""; d.refNote = d.refNote || "";
  if (!(d.fontScale > 0)) d.fontScale = 1; d.fontFamily = d.fontFamily || ""; d.textColor = d.textColor || "";
  if (!d.elem || typeof d.elem !== "object") d.elem = {};
  for (const k of ["label", "qty", "sub", "date", "exp"]) { d.elem[k] = d.elem[k] || {}; if (!(d.elem[k].s > 0)) d.elem[k].s = 100; d.elem[k].c = d.elem[k].c || ""; }
  if (!Array.isArray(d.shipDates) || !d.shipDates.length) { d.shipDates = []; for (let i = 0; i < 6; i++) d.shipDates.push(_schedAddDays(week, i)); }
  if (!Array.isArray(d.rowW)) d.rowW = [];   // 행(줄) 높이 가중치 배열(기본 비어있음 → 1)
  d.rowsEqual = !!d.rowsEqual;   // 행 높이 균일 맞춤 여부
  if (d.fillPage == null) d.fillPage = true;   // 페이지 꽉 채우기(기본 켜짐)
  if (!Array.isArray(d.groups)) d.groups = [];
  d.groups.forEach(g => {
    g.name = g.name || ""; g.shipDate = g.shipDate || ""; g.memo = g.memo || "";
    if (!(g.w > 0)) g.w = 1;   // 열 폭 가중치(기본 1)
    if (g.partner == null) g.partner = "";   // 거래처는 제품군(열) 단위 — 열마다 하나로 통일
    if (!Array.isArray(g.items)) g.items = [];
    g.items.forEach(it => { for (const k of ["label", "boxes", "expiry", "expiry2", "partner", "memo", "color"]) it[k] = it[k] || "";
      if (it.qty == null) it.qty = ""; if (it.pack == null) it.pack = "";
      // 박스 자동계산 여부: 명시적으로 false면 수동, 그 외엔 박스가 비었거나 숫자면 자동
      it.boxesAuto = it.boxesAuto === false ? false : !/[^0-9,\s]/.test(String(it.boxes || "")); });
    // 거래처: 열 공통(g.partner) + 항목별 덮어쓰기(it.partner, 비우면 열 공통 사용)
    // 옛 데이터 이월 — 열 거래처가 비었으면 항목에서 대표값을 가져온다
    if (!g.partner) { const p = g.items.find(it => (it.partner || "").trim()); if (p) g.partner = p.partner; }
    // 항목 거래처가 열 공통과 같으면 비운다(공통으로 흡수) — 다르면 개별(덮어쓰기)로 유지
    g.items.forEach(it => { if ((it.partner || "").trim() && it.partner.trim() === (g.partner || "").trim()) it.partner = ""; });
  });
  return d;
}
async function loadSchedule(dateOpt) {
  const week = _schedMonday(dateOpt || SCHED.week || todayISO());
  try {
    const r = await api(_schedBase() + "?week=" + week);
    SCHED.week = r.week_start; SCHED.weeks = r.weeks || [];
    SCHED.styleDefault = (r.style_default && Object.keys(r.style_default).length) ? r.style_default : null;
    const hasData = r.data && Object.keys(r.data).length;
    SCHED.data = _schedNorm(hasData ? r.data : _schedBlank(r.week_start), r.week_start);
    if (!hasData && SCHED.kind === "prod" && !(SCHED.data.groups || []).length) SCHED.data.groups = _schedProdBlankGroups(r.week_start);   // 생산: 월~금 기본
    if (!hasData && SCHED.styleDefault) _applySchedStyle(SCHED.data, SCHED.styleDefault);   // 새 주는 저장된 표시 설정으로 시작
    SCHED.saved = r.updated_at ? `저장됨 · ${String(r.updated_at).slice(0, 16)}${r.updated_by ? " · " + r.updated_by : ""}` : "아직 저장 안 됨 (새 스케줄)";
  } catch (e) { SCHED.week = week; SCHED.data = _schedNorm(_schedBlank(week), week); SCHED.saved = ""; }
  SCHED.dirty = false;   // 막 불러온 상태 = 저장된 상태 (이후 편집하면 true)
  if (SCHED.kind === "prod") {   // 출고 스케줄에서 고친 소비기한·개입·박스를 담긴 항목에 반영 (바뀐 게 있으면 저장 필요 표시)
    let ch = 0; try { ch = await _schedRefreshFromShip(); } catch (e) { ch = 0; }
    if (ch) { SCHED.dirty = true; SCHED.saved += " · 출고 스케줄 변경 반영됨(저장 필요)"; }
  }
  if ($("schedDate")) $("schedDate").value = SCHED.week;
  renderSchedule();
}
// ── 제품군 클립보드 (주 사이 복사·붙여넣기) ───────────────────────────────
// '복사'를 누르면 그 제품군을 (출처 주와 함께) 저장해 두고, 다른 주로 이동해 [제품군 붙여넣기]로 붙인다.
// localStorage에 담아 주 이동·새로고침 후에도 유지된다.
const _SCLIP_KEY = "ms_schedClip";
function _schedClipSet(group) {
  try { localStorage.setItem(_SCLIP_KEY, JSON.stringify({ week: SCHED.week, group: JSON.parse(JSON.stringify(group)) })); } catch (e) {}
}
function _schedClipGet() {
  try { const c = JSON.parse(localStorage.getItem(_SCLIP_KEY) || "null"); return (c && c.group) ? c : null; } catch (e) { return null; }
}
// (붙여넣기 버튼은 각 제품군 머리의 [복사] 옆에 표시된다 — gctl + data-schedgpaste 핸들러 참고)

// ── 지난주 불러오기 (선택형) ─────────────────────────────────────────────
// 이전에 저장된 주를 골라, 전체를 덮어쓰거나 필요한 제품군(열)·행·제품만 골라 이번 주에 추가.
// 날짜(출고일·소비기한·예정)는 불러오는 주→이번 주 차이만큼 자동 이동한다.
const _SPREV = { week: "", src: null, sel: new Set() };
// 내용이 있는(선택 가능한) 항목인지 — 빈 칸/스페이서/완전 공백은 선택 대상에서 제외
function _sprevSelectable(it) { return !!(it && !it.spacer && (String(it.label || "").trim() || String(it.qty || "").trim())); }
function _sprevGroupIdx(g) { return (g.items || []).map((it, ii) => _sprevSelectable(it) ? ii : -1).filter(ii => ii >= 0); }

async function schedLoadPrev() {   // 버튼 핸들러 — 모달을 연다
  if (!SCHED.data) return;
  const prevs = (SCHED.weeks || []).filter(w => w < SCHED.week).sort().reverse();
  if (!prevs.length) { toast("불러올 이전 주 스케줄이 없습니다"); return; }
  _sprevEnsureDom();
  const sel = $("sprevWeek");
  sel.innerHTML = prevs.map(w => `<option value="${w}">${w} (${_schedMD(w)}~ 주)</option>`).join("");
  $("schedPrevOverlay").classList.add("on");
  await _sprevLoadWeek(prevs[0]);
}

function _sprevEnsureDom() {
  if ($("schedPrevOverlay")) return;
  const ov = document.createElement("div");
  ov.className = "overlay"; ov.id = "schedPrevOverlay";
  ov.innerHTML = `
    <div class="modal" style="width:min(1100px,97vw);">
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:6px;">
        <h3 style="margin:0;">📋 지난주 불러오기</h3>
        <label style="margin-left:auto; font-size:13px; color:var(--muted);">불러올 주
          <select id="sprevWeek" class="inp sm" style="margin-left:6px;"></select></label>
      </div>
      <div style="font-size:12.5px; color:var(--muted); margin-bottom:8px; line-height:1.55;">
        전체를 이번 주로 <b>덮어쓰거나</b>, 필요한 <b>제품군(열)·행·제품</b>만 골라 이번 주에 <b>추가</b>할 수 있습니다.
        열/행 머리의 체크로 한 번에 선택하고, 칸을 개별로 켜고 끌 수도 있습니다.
        날짜는 이번 주로 자동 이동됩니다.</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px; align-items:center;">
        <button class="btn ghost sm" id="sprevSelAll">전체 선택</button>
        <button class="btn ghost sm" id="sprevSelNone">전체 해제</button>
        <span id="sprevCount" style="font-size:12px; color:var(--muted); margin-left:4px;"></span>
      </div>
      <div id="sprevGrid" style="overflow:auto; max-height:54vh; border:1px solid var(--line); border-radius:8px;"></div>
      <div class="modal-foot">
        <button class="btn" id="sprevCancel">닫기</button>
        <button class="btn ghost" id="sprevOverwrite" title="이번 주 편집 내용을 이 주 전체로 덮어씁니다">전체 덮어쓰기</button>
        <button class="btn primary" id="sprevImport">선택 불러오기</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", e => { if (e.target === ov) _sprevClose(); });   // 바깥 클릭 닫기
  $("sprevWeek").addEventListener("change", e => _sprevLoadWeek(e.target.value));
  $("sprevSelAll").onclick = () => _sprevSetAll(true);
  $("sprevSelNone").onclick = () => _sprevSetAll(false);
  $("sprevCancel").onclick = _sprevClose;
  $("sprevOverwrite").onclick = _sprevOverwrite;
  $("sprevImport").onclick = _sprevImport;
  $("sprevGrid").addEventListener("change", _sprevGridChange);
}
function _sprevClose() { const ov = $("schedPrevOverlay"); if (ov) ov.classList.remove("on"); _SPREV.src = null; _SPREV.sel.clear(); }

async function _sprevLoadWeek(week) {
  _SPREV.week = week; _SPREV.src = null; _SPREV.sel.clear();
  $("sprevGrid").innerHTML = `<div style="padding:24px; text-align:center; color:var(--muted);">불러오는 중…</div>`;
  try {
    const r = await api(_schedBase() + "?week=" + week);
    if (!r.data || !Object.keys(r.data).length) { $("sprevGrid").innerHTML = `<div style="padding:24px; text-align:center; color:var(--muted);">${week} 스케줄이 비어 있습니다</div>`; _sprevRenderCount(); return; }
    const src = _schedNorm(JSON.parse(JSON.stringify(r.data)), week);
    _schedShiftDates(src, _schedDayDiff(week, SCHED.week));   // 날짜를 이번 주로 이동
    _SPREV.src = src;
    // 기본값: 전체 선택
    src.groups.forEach((g, gi) => _sprevGroupIdx(g).forEach(ii => _SPREV.sel.add(gi + ":" + ii)));
    _sprevRenderGrid();
  } catch (e) { $("sprevGrid").innerHTML = `<div style="padding:24px; text-align:center; color:var(--crit);">불러오지 못했습니다</div>`; }
}

function _sprevRenderGrid() {
  const src = _SPREV.src, grid = $("sprevGrid"); if (!src) { _sprevRenderCount(); return; }
  const groups = src.groups, sel = _SPREV.sel;
  const NFq = v => { v = String(v == null ? "" : v).replace(/,/g, ""); if (v === "") return ""; const n = Number(v); return isNaN(n) ? esc(v) : n.toLocaleString("ko-KR"); };
  const maxItems = Math.max(0, ...groups.map(g => (g.items || []).length));
  const allIdx = groups.flatMap((g, gi) => _sprevGroupIdx(g).map(ii => gi + ":" + ii));
  const allOn = allIdx.length > 0 && allIdx.every(k => sel.has(k));
  const th = groups.map((g, gi) => {
    const idx = _sprevGroupIdx(g), on = idx.length > 0 && idx.every(ii => sel.has(gi + ":" + ii));
    return `<th style="padding:5px 8px; border-left:1px solid var(--line); vertical-align:bottom; min-width:120px;">
      <label style="display:flex; align-items:center; gap:5px; cursor:pointer; font-weight:800;">
        <input type="checkbox" data-scol="${gi}" ${on ? "checked" : ""} ${idx.length ? "" : "disabled"}>
        <span>${esc(g.name || "(이름 없음)")}</span></label>
      ${g.partner ? `<div style="font-size:11px; color:#2f3fa0; font-weight:600; margin-left:20px;">${esc(g.partner)}</div>` : ""}
      ${g.shipDate ? `<div style="font-size:11px; color:var(--muted); margin-left:20px;">출고 ${_schedMD(g.shipDate)}</div>` : ""}</th>`;
  }).join("");
  let body = "";
  for (let k = 0; k < maxItems; k++) {
    const rowIdx = groups.map((g, gi) => _sprevSelectable((g.items || [])[k]) ? gi : -1).filter(gi => gi >= 0);
    const rowOn = rowIdx.length > 0 && rowIdx.every(gi => sel.has(gi + ":" + k));
    const cells = groups.map((g, gi) => {
      const it = (g.items || [])[k];
      if (!_sprevSelectable(it)) return `<td style="border-left:1px solid var(--line-soft); background:rgba(0,0,0,.015);"></td>`;
      const key = gi + ":" + k, on = sel.has(key);
      const q = NFq(it.qty);
      return `<td style="padding:3px 8px; border-left:1px solid var(--line-soft);">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;">
          <input type="checkbox" data-si="${key}" ${on ? "checked" : ""}>
          <span style="font-weight:700;">${esc(it.label || "")}</span>
          ${q ? `<span style="margin-left:auto; font-weight:800; color:#1e5f2f;">${q}</span>` : ""}</label>
        ${(it.partner || it.memo) ? `<div style="font-size:11px; color:var(--muted); margin-left:20px;">${esc([it.partner, it.memo].filter(Boolean).join(" · "))}</div>` : ""}</td>`;
    }).join("");
    body += `<tr>
      <td style="padding:3px 8px; white-space:nowrap; position:sticky; left:0; background:var(--surface); border-right:1px solid var(--line);">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer; color:var(--muted); font-size:12px;">
          <input type="checkbox" data-srow="${k}" ${rowOn ? "checked" : ""} ${rowIdx.length ? "" : "disabled"}>행 ${k + 1}</label></td>
      ${cells}</tr>`;
  }
  grid.innerHTML = `<table style="border-collapse:collapse; width:100%; font-size:13px;">
    <thead><tr style="position:sticky; top:0; background:var(--surface); z-index:2; box-shadow:0 1px 0 var(--line);">
      <th style="padding:5px 8px; text-align:left; position:sticky; left:0; background:var(--surface); z-index:3; border-right:1px solid var(--line);">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer; font-weight:800;">
          <input type="checkbox" data-sall ${allOn ? "checked" : ""} ${allIdx.length ? "" : "disabled"}>전체</label></th>
      ${th}</tr></thead>
    <tbody>${body || `<tr><td style="padding:20px; color:var(--muted);">표시할 제품이 없습니다</td></tr>`}</tbody></table>`;
  _sprevRenderCount();
}
function _sprevRenderCount() {
  const n = _SPREV.sel.size, imp = $("sprevImport"), c = $("sprevCount");
  if (c) c.textContent = n ? `${n}개 제품 선택됨` : "선택된 제품 없음";
  if (imp) { imp.textContent = n ? `선택 불러오기 (${n})` : "선택 불러오기"; imp.disabled = !n; imp.style.opacity = n ? "" : ".5"; }
}
function _sprevGridChange(e) {
  const t = e.target; if (!t || t.type !== "checkbox" || !_SPREV.src) return;
  const src = _SPREV.src, sel = _SPREV.sel, groups = src.groups;
  const setKey = (k, on) => { if (on) sel.add(k); else sel.delete(k); };
  if (t.dataset.si != null) { setKey(t.dataset.si, t.checked); }
  else if (t.dataset.scol != null) { const gi = +t.dataset.scol; _sprevGroupIdx(groups[gi]).forEach(ii => setKey(gi + ":" + ii, t.checked)); }
  else if (t.dataset.srow != null) { const k = +t.dataset.srow; groups.forEach((g, gi) => { if (_sprevSelectable((g.items || [])[k])) setKey(gi + ":" + k, t.checked); }); }
  else if (t.dataset.sall != null) { _sprevSetAll(t.checked); return; }
  _sprevRenderGrid();
}
function _sprevSetAll(on) {
  const src = _SPREV.src; if (!src) return;
  _SPREV.sel.clear();
  if (on) src.groups.forEach((g, gi) => _sprevGroupIdx(g).forEach(ii => _SPREV.sel.add(gi + ":" + ii)));
  _sprevRenderGrid();
}

function _sprevOverwrite() {
  const src = _SPREV.src; if (!src) { toast("먼저 불러올 주를 선택하세요"); return; }
  if ((SCHED.data.groups || []).length && !confirm(`이번 주(${SCHED.week}) 편집 내용을 ${_SPREV.week} 스케줄 전체로 덮어쓸까요?\n(저장 전이라 되돌릴 수 없습니다)`)) return;
  SCHED.data = _schedNorm(JSON.parse(JSON.stringify(src)), SCHED.week);
  SCHED.saved = `${_SPREV.week} 전체 불러옴 — 수정 후 저장하세요 (아직 저장 안 됨)`; SCHED.dirty = true;
  _sprevClose(); renderSchedule();
  toast(`${_SPREV.week} 스케줄 전체를 불러왔습니다. 필요한 부분만 수정 후 💾 저장하세요`);
}
function _sprevImport() {
  const src = _SPREV.src, sel = _SPREV.sel; if (!src || !sel.size) { toast("불러올 제품을 선택하세요"); return; }
  // 선택된 항목을 원본 제품군별로 모아 이번 주에 추가 — 같은 이름의 제품군이 있으면 그 열에 항목을 덧붙이고, 없으면 새 열을 만든다
  const byGroup = new Map();
  sel.forEach(k => { const [gi, ii] = k.split(":").map(Number); (byGroup.get(gi) || byGroup.set(gi, []).get(gi)).push(ii); });
  let addedItems = 0, newCols = 0;
  const cur = SCHED.data.groups;
  [...byGroup.keys()].sort((a, b) => a - b).forEach(gi => {
    const sg = src.groups[gi]; if (!sg) return;
    const items = byGroup.get(gi).sort((a, b) => a - b).map(ii => JSON.parse(JSON.stringify(sg.items[ii])));
    const nm = (sg.name || "").trim();
    const tgt = nm ? cur.find(g => (g.name || "").trim() === nm) : null;
    if (tgt) { tgt.items.push(...items); if (!tgt.partner && sg.partner) tgt.partner = sg.partner; }
    else { cur.push({ name: sg.name, shipDate: sg.shipDate, partner: sg.partner, memo: sg.memo, w: sg.w || 1, items }); newCols++; }
    addedItems += items.length;
  });
  SCHED.data = _schedNorm(SCHED.data, SCHED.week);
  SCHED.saved = `${_SPREV.week}에서 ${addedItems}개 제품 불러옴 — 수정 후 저장하세요 (아직 저장 안 됨)`; SCHED.dirty = true;
  _sprevClose(); renderSchedule();
  toast(`${addedItems}개 제품을 이번 주에 추가했습니다${newCols ? ` (새 제품군 ${newCols}개 포함)` : ""}. 필요한 부분 수정 후 💾 저장하세요`);
}
// 저장된 표시 설정(폰트·크기·색상·요소별)을 스케줄 데이터에 적용
function _applySchedStyle(d, st) {
  if (!st) return;
  if (st.fontScale > 0) d.fontScale = st.fontScale;
  if (st.fontFamily != null) d.fontFamily = st.fontFamily;
  if (st.textColor != null) d.textColor = st.textColor;
  if (st.elem && typeof st.elem === "object") {
    for (const k of ["label", "qty", "sub", "date", "exp"]) {
      if (st.elem[k]) { d.elem[k] = d.elem[k] || {};
        if (st.elem[k].s > 0) d.elem[k].s = st.elem[k].s;
        if (st.elem[k].c != null) d.elem[k].c = st.elem[k].c; }
    }
  }
}
let _schedDocT = null;
function _schedDocLater() { clearTimeout(_schedDocT); _schedDocT = setTimeout(renderSchedDoc, 220); }
// 고정 헤더의 top을 앱 상단바(.topbar) 높이에 맞춰, 상단바에 가려지지 않게 한다
function _schedPositionSticky() {
  const hdr = $("schedStickyHdr"); if (!hdr) return;
  const tb = document.querySelector(".topbar");
  hdr.style.top = ((tb ? tb.offsetHeight : 0) - 1) + "px";
}
window.addEventListener("resize", _schedPositionSticky);
function renderSchedule() {
  const d = SCHED.data; if (!d) return;
  _schedPositionSticky();
  const end = _schedAddDays(SCHED.week, 5);
  if ($("schedWeekLabel")) $("schedWeekLabel").textContent = `${SCHED.week} ~ ${end}`;
  if ($("schedSaved")) $("schedSaved").textContent = SCHED.saved || "";
  _schedTodayChip();
  // 편집=미리보기 한 화면으로 통합 — 별도 편집기(메타/제품군 카드·열)·보기전환 토글은 숨긴다(모든 편집은 아래 미리보기에서).
  ["schedMeta", "schedGroups", "schedViewToggle", "schedRefBox"].forEach(id => { const el = $(id); if (el) { el.style.display = "none"; if (id === "schedGroups") el.innerHTML = ""; } });
  _schedSyncEditUI();
  renderSchedStyle();
  _schedApplyStylePanel();
  renderSchedDoc();
}
// 표시 설정 — 글자 크기(배율)·글씨체·글자 색. 스케줄에 저장되어 인쇄·전체화면에도 동일 적용.
const _SCHED_FAMS = [["", "기본"], ["'맑은 고딕','Malgun Gothic',sans-serif", "맑은 고딕"],
  ["'굴림',Gulim,sans-serif", "굴림"], ["'돋움',Dotum,sans-serif", "돋움"],
  ["'바탕',Batang,serif", "바탕(명조)"], ["'궁서',Gungsuh,serif", "궁서"]];
function renderSchedStyle() {
  const d = SCHED.data, el = $("schedStyle"); if (!d || !el) return;
  const scale = d.fontScale || 1;
  el.innerHTML = `
    <span style="font-size:12px; font-weight:800;">🅰 표시 설정</span>
    <span style="display:flex; align-items:center; gap:6px; font-size:12px;">글자 크기
      <button class="btn ghost sm" id="schedFsMinus" style="padding:0 9px;">－</button>
      <input type="range" id="schedFsRange" min="0.8" max="1.8" step="0.05" value="${scale}" style="width:120px;">
      <button class="btn ghost sm" id="schedFsPlus" style="padding:0 9px;">＋</button>
      <b id="schedFsPct" style="min-width:44px; text-align:right;">${Math.round(scale * 100)}%</b></span>
    <span style="display:flex; align-items:center; gap:6px; font-size:12px;">글씨체
      <select id="schedFamSel" style="font-size:12px; padding:4px 6px; border:1px solid var(--line); border-radius:6px;">
        ${_SCHED_FAMS.map(([v, n]) => `<option value="${esc(v)}" ${v === (d.fontFamily || "") ? "selected" : ""}>${n}</option>`).join("")}
      </select></span>
    <span style="display:flex; align-items:center; gap:6px; font-size:12px;">글자 색
      <input type="color" id="schedColor" value="${esc(d.textColor || "#111111")}" style="width:36px; height:26px; padding:0; border:1px solid var(--line); border-radius:5px; cursor:pointer;">
      <button class="btn ghost sm" id="schedColorReset" style="padding:0 9px;">기본색</button></span>
    <span style="font-size:12px; font-weight:800; margin-left:6px;">요소별</span>
    ${[["label", "제품명"], ["qty", "수량"], ["sub", "개입/박스"], ["date", "날짜"], ...(SCHED.kind === "prod" ? [["exp", "소비기한"]] : [])].map(([k, nm]) => {
      const s = (d.elem[k] && d.elem[k].s) || 100, c = (d.elem[k] && d.elem[k].c) || "";
      return `<span style="display:flex; align-items:center; gap:4px; font-size:12px; border:1px solid var(--line); border-radius:6px; padding:2px 7px;">${nm}
        <input type="number" data-elsz="${k}" value="${s}" min="40" max="300" step="5" style="width:52px; font-size:12px; padding:2px 4px; border:1px solid var(--line); border-radius:5px; text-align:right;">%
        <input type="color" data-elcl="${k}" value="${esc(c || "#111111")}" title="색 지정 — 우클릭/기본 버튼으로 해제" style="width:28px; height:22px; padding:0; border:1px solid var(--line); border-radius:4px; cursor:pointer;">
        <button class="btn ghost sm" data-elclr="${k}" title="색 기본값" style="padding:0 5px;">×</button></span>`;
    }).join("")}
    <button class="btn sm" id="schedStyleDefault" title="현재 글자/폰트/색 설정을 기본값으로 저장 — 새 주 스케줄이 이 설정으로 시작합니다" style="background:var(--solid); color:var(--solid-ink);">⭐ 기본값으로 저장</button>`;
  const setScale = v => { d.fontScale = Math.max(0.8, Math.min(1.8, Math.round(v * 20) / 20)); $("schedFsRange").value = d.fontScale; $("schedFsPct").textContent = Math.round(d.fontScale * 100) + "%"; renderSchedDoc(); };
  $("schedFsRange").oninput = e => setScale(parseFloat(e.target.value));
  $("schedFsMinus").onclick = () => setScale((d.fontScale || 1) - 0.05);
  $("schedFsPlus").onclick = () => setScale((d.fontScale || 1) + 0.05);
  $("schedFamSel").onchange = e => { d.fontFamily = e.target.value; renderSchedDoc(); };
  $("schedColor").oninput = e => { d.textColor = e.target.value; renderSchedDoc(); };
  $("schedColorReset").onclick = () => { d.textColor = ""; $("schedColor").value = "#111111"; renderSchedDoc(); };
  el.querySelectorAll("[data-elsz]").forEach(inp => inp.oninput = e => { d.elem[e.target.dataset.elsz].s = Math.max(40, Math.min(300, +e.target.value || 100)); renderSchedDoc(); });
  el.querySelectorAll("[data-elcl]").forEach(inp => inp.oninput = e => { d.elem[e.target.dataset.elcl].c = e.target.value; renderSchedDoc(); });
  el.querySelectorAll("[data-elclr]").forEach(btn => btn.onclick = e => { const k = e.target.dataset.elclr; d.elem[k].c = ""; const ci = el.querySelector(`[data-elcl="${k}"]`); if (ci) ci.value = "#111111"; renderSchedDoc(); });
  const sd = $("schedStyleDefault"); if (sd) sd.onclick = saveSchedStyleDefault;
}
async function saveSchedStyleDefault() {
  const d = SCHED.data; if (!d) return;
  const style = { fontScale: d.fontScale, fontFamily: d.fontFamily, textColor: d.textColor,
    elem: JSON.parse(JSON.stringify(d.elem || {})) };
  if (SCHED.kind !== "prod") {   // '소비기한'은 생산 스케줄 전용 — 출고에서 기본값을 저장해도 생산 쪽 설정을 덮지 않는다
    const pe = SCHED.styleDefault && SCHED.styleDefault.elem && SCHED.styleDefault.elem.exp;
    if (pe) style.elem.exp = pe; else delete style.elem.exp;
  }
  const prodTimes = (SCHED.kind === "prod" && Array.isArray(d.times) && d.times.length) ? d.times.slice() : null;
  const keepTimes = SCHED.styleDefault && Array.isArray(SCHED.styleDefault.times) ? SCHED.styleDefault.times.slice() : null;
  if (prodTimes || keepTimes) style.times = prodTimes || keepTimes;   // 생산 시간 목록도 기본값에 포함
  try {
    await api("/api/schedule/style", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ style }) });
    SCHED.styleDefault = style;
    toast(prodTimes ? "표시 설정·시간을 기본값으로 저장했습니다 — 새 생산 스케줄이 이 시간으로 시작합니다"
                    : "표시 설정을 기본값으로 저장했습니다 — 새 주 스케줄이 이 설정으로 시작합니다");
  } catch (e) { /* api 토스트 */ }
}
function renderSchedGroups() {
  const d = SCHED.data; if (!d) return;
  const prodDl = `<datalist id="schedProdDl">${(M.product || []).map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>`
    + `<datalist id="schedPartnerDl">${(M.partner || []).filter(p => p.status !== "중지" && (p.type || "").includes("판매")).map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>`;
  const IN = "font-size:12px; padding:4px 6px; border:1px solid var(--line); border-radius:6px;";
  if (SCHED.gridMode === "col") { $("schedGroups").innerHTML = prodDl + _schedColsHTML(d); return; }
  const cards = d.groups.map((g, gi) => {
    const rows = g.items.map((it, ii) => `<tr>
        <td><input data-g="${gi}" data-i="${ii}" data-f="label" list="schedProdDl" value="${esc(it.label)}" placeholder="제품/품목" style="${IN} width:148px;"></td>
        <td style="white-space:nowrap;"><input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="qty" value="${esc(it.qty)}" inputmode="numeric" placeholder="수량" style="${IN} width:78px; text-align:right;"><span class="auto" style="font-size:11px;"> 개</span></td>
        <td><input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="pack" value="${esc(it.pack)}" inputmode="numeric" placeholder="개입" style="${IN} width:56px; text-align:right;"></td>
        <td><input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="boxes" value="${esc(it.boxes)}" inputmode="numeric" placeholder="자동" title="비워두면 수량÷개입으로 자동 계산됩니다" style="${IN} width:70px; text-align:right;${it.boxesAuto ? " color:var(--muted);" : ""}"></td>
        <td><input data-g="${gi}" data-i="${ii}" data-f="expiry" class="datepick" readonly value="${esc(it.expiry)}" placeholder="📅 소비기한" style="${IN} width:104px;"></td>
        <td><input data-g="${gi}" data-i="${ii}" data-f="expiry2" class="datepick" readonly value="${esc(it.expiry2)}" placeholder="📅 예정" style="${IN} width:104px;"></td>
        <td><input data-g="${gi}" data-i="${ii}" data-f="partner" list="schedPartnerDl" value="${esc(it.partner)}" placeholder="거래처 검색" style="${IN} width:96px;"></td>
        <td><input data-g="${gi}" data-i="${ii}" data-f="memo" value="${esc(it.memo)}" placeholder="비고" style="${IN} width:96px;"></td>
        <td style="white-space:nowrap;">
          <button class="btn ghost sm" data-schedimove="${gi}:${ii}:-1" title="위로" style="padding:0 5px;"${ii === 0 ? " disabled" : ""}>▲</button>
          <button class="btn ghost sm" data-schedimove="${gi}:${ii}:1" title="아래로" style="padding:0 5px;"${ii === g.items.length - 1 ? " disabled" : ""}>▼</button>
          <button class="btn ghost sm" data-schedidel="${gi}:${ii}" title="항목 삭제" style="color:var(--crit); padding:0 6px;">×</button></td></tr>`).join("");
    return `<div class="card" style="padding:10px 12px; margin-bottom:10px; border:1px solid var(--line);">
      <div style="display:flex; gap:8px; align-items:center; margin-bottom:8px; flex-wrap:wrap;">
        <input data-g="${gi}" data-f="name" value="${esc(g.name)}" placeholder="제품군명 (예: 달광도넛◎)" style="${IN} flex:2 1 200px; font-weight:800;">
        <input data-g="${gi}" data-f="shipDate" class="datepick" readonly value="${esc(g.shipDate)}" placeholder="📅 출고일" style="${IN} width:130px;">
        <input data-g="${gi}" data-f="memo" value="${esc(g.memo)}" placeholder="제품군 비고" style="${IN} flex:1 1 140px;">
        <button class="btn ghost sm" data-schedgmove="${gi}:-1" title="왼쪽으로(앞 열)" ${gi === 0 ? "disabled" : ""} style="padding:0 8px;">◀</button>
        <button class="btn ghost sm" data-schedgmove="${gi}:1" title="오른쪽으로(뒷 열)" ${gi === d.groups.length - 1 ? "disabled" : ""} style="padding:0 8px;">▶</button>
        <button class="btn ghost sm" data-schedgdel="${gi}" style="color:var(--crit);">제품군 삭제</button>
      </div>
      <div style="overflow-x:auto;"><table style="border-collapse:collapse; font-size:12px;">
        <thead><tr class="auto" style="font-size:11px;"><th style="text-align:left; padding:0 4px;">제품/품목</th><th>수량</th><th>개입</th><th>박스</th><th>소비기한</th><th>예정 소비기한</th><th>거래처</th><th>비고</th><th>순서·삭제</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <button class="btn ghost sm" data-schediadd="${gi}" style="margin-top:7px;">＋ 항목 추가</button>
    </div>`;
  }).join("") || `<div class="auto" style="padding:14px 4px; font-size:12.5px;">아직 제품군이 없습니다 — 상단 <b>＋ 제품군</b>으로 추가하세요. (예: 달광도넛◎ · The촉촉한 · 소보로E …)</div>`;
  $("schedGroups").innerHTML = prodDl + cards;
}
// 미리보기형(열) 편집 레이아웃 — 인쇄와 같은 '제품군=세로 열' 배치. 기존 카드와 같은 data-* 속성을 써서
// _schedFieldUpdate/_schedClick 처리 로직을 그대로 재사용한다. 엑셀 붙여넣기는 _schedPaste가 담당.
function _schedColsHTML(d) {
  const C = "font-size:12px; padding:4px 6px; border:1px solid var(--line); border-radius:6px; box-sizing:border-box;";
  const cols = d.groups.map((g, gi) => {
    const items = g.items.map((it, ii) => `
      <div style="border:1px dashed var(--line); border-radius:8px; padding:6px; margin-bottom:6px; background:var(--bg);">
        <input data-g="${gi}" data-i="${ii}" data-f="label" list="schedProdDl" value="${esc(it.label)}" placeholder="제품/품목" style="${C} width:100%; font-weight:700;">
        <div style="display:flex; gap:4px; margin-top:4px;">
          <input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="qty" value="${esc(it.qty)}" inputmode="numeric" placeholder="수량" style="${C} flex:1 1 0; min-width:0; text-align:right;">
          <input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="pack" value="${esc(it.pack)}" inputmode="numeric" placeholder="개입" style="${C} width:54px; text-align:right;">
          <input class="mini-input" data-g="${gi}" data-i="${ii}" data-f="boxes" value="${esc(it.boxes)}" inputmode="numeric" placeholder="자동" title="비워두면 수량÷개입으로 자동 계산" style="${C} width:58px; text-align:right;${it.boxesAuto ? " color:var(--muted);" : ""}">
        </div>
        <div style="display:flex; gap:4px; margin-top:4px;">
          <input data-g="${gi}" data-i="${ii}" data-f="expiry" class="datepick" readonly value="${esc(it.expiry)}" placeholder="📅 소비기한" style="${C} flex:1 1 0; min-width:0;">
          <input data-g="${gi}" data-i="${ii}" data-f="expiry2" class="datepick" readonly value="${esc(it.expiry2)}" placeholder="📅 예정" style="${C} flex:1 1 0; min-width:0;">
        </div>
        <div style="display:flex; gap:4px; margin-top:4px; align-items:center;">
          <input data-g="${gi}" data-i="${ii}" data-f="partner" list="schedPartnerDl" value="${esc(it.partner)}" placeholder="거래처" style="${C} flex:1 1 0; min-width:0;">
          <input data-g="${gi}" data-i="${ii}" data-f="memo" value="${esc(it.memo)}" placeholder="비고" style="${C} flex:1 1 0; min-width:0;">
          <button class="btn ghost sm" data-schedimove="${gi}:${ii}:-1" title="위로" style="padding:0 5px;"${ii === 0 ? " disabled" : ""}>▲</button>
          <button class="btn ghost sm" data-schedimove="${gi}:${ii}:1" title="아래로" style="padding:0 5px;"${ii === g.items.length - 1 ? " disabled" : ""}>▼</button>
          <button class="btn ghost sm" data-schedidel="${gi}:${ii}" title="항목 삭제" style="color:var(--crit); padding:0 6px;">×</button>
        </div>
      </div>`).join("");
    return `<div style="flex:0 0 auto; width:252px; border:1px solid var(--line); border-radius:10px; padding:8px; background:var(--surface);">
      <div style="display:flex; flex-direction:column; gap:5px; margin-bottom:7px;">
        <input data-g="${gi}" data-f="name" value="${esc(g.name)}" placeholder="제품군명 (예: 달광도넛◎)" style="${C} font-weight:800;">
        <input data-g="${gi}" data-f="shipDate" class="datepick" readonly value="${esc(g.shipDate)}" placeholder="📅 출고일" style="${C}">
        <input data-g="${gi}" data-f="memo" value="${esc(g.memo)}" placeholder="제품군 비고" style="${C}">
        <div style="display:flex; gap:4px; align-items:center;">
          <button class="btn ghost sm" data-schedgmove="${gi}:-1" title="왼쪽으로(앞 열)" ${gi === 0 ? "disabled" : ""} style="padding:0 8px;">◀</button>
          <button class="btn ghost sm" data-schedgmove="${gi}:1" title="오른쪽으로(뒷 열)" ${gi === d.groups.length - 1 ? "disabled" : ""} style="padding:0 8px;">▶</button>
          <span style="flex:1;"></span>
          <button class="btn ghost sm" data-schedgdel="${gi}" style="color:var(--crit);">제품군 삭제</button>
        </div>
      </div>
      ${items}
      <button class="btn ghost sm" data-schediadd="${gi}" style="width:100%; margin-top:2px;">＋ 항목</button>
    </div>`;
  }).join("");
  const addCol = d.groups.length ? `<div style="flex:0 0 auto; display:flex;"><button class="btn sm" data-schedgaddcol="1" style="min-height:70px; white-space:nowrap;">＋<br>제품군</button></div>` : "";
  const body = cols || `<div class="auto" style="padding:14px 4px; font-size:12.5px;">아직 제품군이 없습니다 — <b>＋ 제품군</b>으로 추가하세요.</div>`;
  const hint = `<div class="auto" style="font-size:11.5px; margin-bottom:7px; line-height:1.5;">💡 엑셀에서 표 범위(제품명·수량·개입 …)를 복사한 뒤, 채울 칸을 클릭하고 <b>Ctrl+V</b>로 붙여넣으면 여러 항목이 한 번에 채워집니다. <span style="color:var(--muted);">붙여넣기 열 순서: 제품명·수량·개입·박스·소비기한·예정·거래처·비고</span></div>`;
  return hint + `<div style="display:flex; gap:10px; overflow-x:auto; padding-bottom:6px; align-items:flex-start;">${body}${addCol}</div>`;
}
// 한 필드 값을 데이터에 반영(카드/열/붙여넣기 공통 규칙) — 숫자 콤마 제거·박스 자동계산·제품 매칭
function _schedSetField(gi, ii, f, val) {
  const g = SCHED.data && SCHED.data.groups[gi]; if (!g) return;
  if (ii == null) { g[f] = val; return; }
  const it = g.items[ii]; if (!it) return;
  it[f] = (f === "qty" || f === "pack") ? String(val).replace(/,/g, "") : val;
  if (f === "label") { const p = (M.product || []).find(x => x.name === val); it.product_id = p ? p.id : null; }
  if (f === "boxes") it.boxesAuto = String(val).trim() === "";
  if ((f === "qty" || f === "pack") && it.boxesAuto !== false) {
    const q = Number(String(it.qty).replace(/,/g, "")), p = Number(String(it.pack).replace(/,/g, ""));
    it.boxes = (q > 0 && p > 0) ? (_schedPerBoxOfSrc(it, it.src) > 0 ? String(Math.floor(q / _schedPerBoxOfSrc(it, it.src) + 1e-3)) : String(Math.floor(q / p + 1e-3))) : "";
  }
}
// 엑셀(TSV) 붙여넣기 — 탭/줄바꿈이 있으면 여러 칸·여러 항목으로 분배. 항목이 모자라면 자동 생성.
function _schedPaste(e) {
  const inp = e.target.closest("[data-f]"); if (!inp || !SCHED.data) return;
  if (inp.dataset.i == null || inp.dataset.i === "") return;   // 항목 칸에서만 (제품군명 등은 일반 붙여넣기)
  const txt = ((e.clipboardData || window.clipboardData) || {}).getData ? (e.clipboardData || window.clipboardData).getData("text") : "";
  if (!txt || !/[\t\n\r]/.test(txt)) return;   // 단일 값이면 기본 붙여넣기(→ input 이벤트로 처리)
  const ORDER = ["label", "qty", "pack", "boxes", "expiry", "expiry2", "partner", "memo"];
  const startF = ORDER.indexOf(inp.dataset.f); if (startF < 0) return;
  e.preventDefault();
  SCHED.dirty = true;
  const gi = +inp.dataset.g, ii0 = +inp.dataset.i;
  const g = SCHED.data.groups[gi]; if (!g) return;
  const rows = txt.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map(r => r.split("\t"));
  rows.forEach((cells, ri) => {
    const tgt = ii0 + ri;
    while (g.items.length <= tgt) { const ni = _schedBlankItem(); ni.pack = (g.items[0] || {}).pack || ""; g.items.push(ni); }
    cells.forEach((v, ci) => { const fi = startF + ci; if (fi < ORDER.length) _schedSetField(gi, tgt, ORDER[fi], String(v).trim()); });
  });
  renderSchedDoc();
  toast(`엑셀 데이터 ${rows.length}행을 붙여넣었습니다`);
}
function _schedFieldUpdate(e) {
  if (!SCHED.data) return;
  const st = e.target.closest("[data-stime]");   // 생산 시간 행 편집
  if (st) {
    SCHED.dirty = true; const dd = SCHED.data; dd.times = _schedTimes(dd);
    const k = +st.dataset.stime; dd.times[k] = st.value;
    // 입력 확정(change) 시: 아래 행들을 이 시간부터 30분 간격으로 자동 갱신 (예: 09:00→08:00 이면 08:30, 09:00, …)
    if (e.type === "change" && /^\d{1,2}:\d{2}$/.test((st.value || "").trim())) {
      for (let j = k + 1; j < dd.times.length; j++) dd.times[j] = _schedNextTime(dd.times[j - 1]);
      renderSchedDoc();
    }
    return;
  }
  const inp = e.target.closest("[data-f]"); if (!inp) return;
  SCHED.dirty = true;
  const d = SCHED.data, f = inp.dataset.f;
  const hasG = inp.dataset.g != null && inp.dataset.g !== "";
  // 최상위(제목·안내·범례·작성자·참고) — data-g 없음. 입력칸이 곧 표시라 재렌더 불필요(포커스 유지).
  if (!hasG) { d[f] = inp.value; return; }
  const g = d.groups[+inp.dataset.g]; if (!g) return;
  const hasI = inp.dataset.i != null && inp.dataset.i !== "";
  if (hasI) {
    const it = g.items[+inp.dataset.i]; if (!it) return;
    it[f] = (f === "qty" || f === "pack") ? inp.value.replace(/,/g, "") : inp.value;
    if (f === "label") { const p = (M.product || []).find(x => x.name === inp.value); it.product_id = p ? p.id : null; }
    if (f === "boxes") it.boxesAuto = String(inp.value).trim() === "";   // 직접 입력하면 자동계산 해제
    if ((f === "qty" || f === "pack") && it.boxesAuto !== false) {
      const q = Number(String(it.qty).replace(/,/g, "")), p = Number(String(it.pack).replace(/,/g, ""));
      it.boxes = (q > 0 && p > 0) ? (_schedPerBoxOfSrc(it, it.src) > 0 ? String(Math.floor(q / _schedPerBoxOfSrc(it, it.src) + 1e-3)) : String(Math.floor(q / p + 1e-3))) : "";
      const bi = document.querySelector(`#schedDoc [data-g="${inp.dataset.g}"][data-i="${inp.dataset.i}"][data-f="boxes"]`);
      if (bi && bi.value !== it.boxes) bi.value = it.boxes;   // 재렌더 없이 값만 갱신(포커스 유지)
    }
    if (f === "qty" && SCHED.kind === "prod") { _schedSrcsAfterQtyEdit(it); _schedPickRefresh(); }   // 출처별 수량 보정 + 담기 팝업의 '남음' 갱신
  } else if (f === "gexp" || f === "gexp2") {
    // 제품군 단위 소비기한/예정 — 그 제품군의 모든 항목에 일괄 적용
    const key = f === "gexp" ? "expiry" : "expiry2";
    (g.items || []).forEach(it => { it[key] = inp.value; });
  } else { g[f] = inp.value; }   // 제품군명·출고일·거래처(열 공통)·제품군 비고
  // 날짜(출고일·소비기한·예정)는 선택 즉시 다시 그려 '주간 출고일' 리본·소비기한 표시를 갱신.
  // 그 외 텍스트 편집은 재렌더하지 않음 — 다음 칸으로 이동해 타이핑 중일 때 그 칸이 사라지는 것을 방지(포커스 유지).
  if (e && e.type === "change" && (f === "shipDate" || f === "gexp" || f === "gexp2" || f === "color")) renderSchedDoc();
}
function _schedClick(e) {
  if (!SCHED.data) return;
  // 구조를 바꾸는 버튼(제품군·항목 추가/복사/붙여넣기/이동/삭제/빈칸/색기본/행높이)을 누르면 '저장 안 됨'으로 표시
  if (e.target.closest("[data-schedgmove],[data-schedgdel],[data-schedgcopy],[data-schedgpaste],[data-schediblank],[data-schedicopy],[data-schedidel],[data-schedimove],[data-schediadd],[data-schedgaddcol],[data-schedglane],[data-schedicolorclr],[data-schedrowh],[data-schedtadd]")) SCHED.dirty = true;
  const tsave = e.target.closest("[data-schedtsave]");
  if (tsave) { saveSchedStyleDefault(); return; }   // 시간 목록을 기본값으로 저장
  const tadd = e.target.closest("[data-schedtadd]");
  if (tadd) {   // 생산 스케줄: 시간(행) 한 칸 추가 — 마지막 시간 +30분
    const d = SCHED.data; d.times = _schedTimes(d);
    d.times.push(_schedNextTime(d.times[d.times.length - 1]) || "");
    renderSchedDoc(); return;
  }
  const gln = e.target.closest("[data-schedglane]");
  if (gln) {   // 같은 요일 라인 추가 — 바로 오른쪽에 빈 열(lane) 삽입, 날짜는 앞 열과 동일
    const gi = +gln.dataset.schedglane, src = SCHED.data.groups[gi];
    if (src) { SCHED.data.groups.splice(gi + 1, 0, { name: "", shipDate: src.shipDate, partner: "", memo: "", w: src.w || 1, lane: true, items: [_schedBlankItem()] }); SCHED.dirty = true; renderSchedDoc(); }
    return;
  }
  const gac = e.target.closest("[data-schedgaddcol]");
  if (gac) {
    const gs = SCHED.data.groups, prevPack = gs.length ? ((gs[gs.length - 1].items[0] || {}).pack || "") : "";
    const it = _schedBlankItem(); it.pack = prevPack;
    gs.push({ name: "", shipDate: "", partner: "", memo: "", items: [it] });
    renderSchedDoc(); return;
  }
  const gcp = e.target.closest("[data-schedgcopy]");
  if (gcp) {   // 제품군 복사 — 오른쪽에 바로 복제 + 다른 주에도 붙여넣을 수 있게 클립보드에 저장
    const gi = +gcp.dataset.schedgcopy, src = SCHED.data.groups[gi];
    if (src) {
      SCHED.data.groups.splice(gi + 1, 0, JSON.parse(JSON.stringify(src)));
      _schedClipSet(src);   // 주 이동 후 각 제품군의 '붙여넣기'로 붙일 수 있도록 보관
      renderSchedDoc();
      toast(`'${src.name || "제품군"}'을(를) 복사했습니다 — 다른 주로 이동해도 [복사] 옆 [📋붙여넣기]로 붙일 수 있습니다`);
    }
    return;
  }
  const gpst = e.target.closest("[data-schedgpaste]");
  if (gpst) {   // 복사해 둔 제품군을 이 열 오른쪽에 붙여넣기 (출고일·소비기한 날짜는 이번 주로 자동 이동)
    const gi = +gpst.dataset.schedgpaste, clip = _schedClipGet();
    if (!clip) { toast("붙여넣을 제품군이 없습니다 — 먼저 제품군의 [복사]를 누르세요"); return; }
    const g = JSON.parse(JSON.stringify(clip.group));
    const wrap = { shipDates: [], groups: [g] };   // 주간 shipDates는 건드리지 않도록 임시 래퍼
    _schedShiftDates(wrap, _schedDayDiff(clip.week || SCHED.week, SCHED.week));
    SCHED.data.groups.splice(gi + 1, 0, g);
    _schedNorm(SCHED.data, SCHED.week);
    renderSchedDoc();
    toast(`'${g.name || "제품군"}'을(를) 붙여넣었습니다. 필요한 부분 수정 후 💾 저장하세요`);
    return;
  }
  const ib = e.target.closest("[data-schediblank]");
  if (ib) {   // 이 항목 위에 '빈 칸(공백)' 삽입 → 한 칸 아래로 띄움. 항목이 아니라 공백(spacer)이다.
    const [gi, ii] = ib.dataset.schediblank.split(":").map(Number);
    const sp = _schedBlankItem(); sp.spacer = true;
    SCHED.data.groups[gi].items.splice(ii, 0, sp);
    renderSchedDoc(); return;
  }
  const rh = e.target.closest("[data-schedrowh]");
  if (rh) {   // 이 행(줄) 높이 조절 (가중치 ±)
    const [k, dir] = rh.dataset.schedrowh.split(":").map(Number);
    if (!Array.isArray(SCHED.data.rowW)) SCHED.data.rowW = [];
    const cur = SCHED.data.rowW[k] > 0 ? SCHED.data.rowW[k] : 1;
    SCHED.data.rowW[k] = Math.max(0.4, Math.min(4, cur + dir * 0.2));
    renderSchedDoc(); return;
  }
  const gw = e.target.closest("[data-schedgwidth]");
  if (gw) {   // 이 제품군 열 폭 조절 (가중치 ±) — 좁게/넓게
    const [gi, dir] = gw.dataset.schedgwidth.split(":").map(Number);
    const g = SCHED.data.groups[gi]; if (!g) return;
    g.w = Math.max(0.4, Math.min(4, (g.w > 0 ? g.w : 1) + dir * 0.2));
    renderSchedDoc(); return;
  }
  const gm = e.target.closest("[data-schedgmove]");
  if (gm) {
    const [gi, dir] = gm.dataset.schedgmove.split(":").map(Number);
    const a = SCHED.data.groups, j = gi + dir;
    if (j >= 0 && j < a.length) {
      const la = !!a[gi].lane, lb = !!a[j].lane;   // 라인 여부는 '자리'에 붙어 있다 — 같은 요일 1·2라인끼리 바꿔도 앞 열이 1라인으로 남게
      const t = a[gi]; a[gi] = a[j]; a[j] = t;
      if (SCHED.kind === "prod" && a[Math.max(gi, j)] && (gi > j ? la : lb)) { a[gi].lane = la; a[j].lane = lb; }
      renderSchedDoc(); }
    return;
  }
  const gd = e.target.closest("[data-schedgdel]");
  if (gd) { const gi = +gd.dataset.schedgdel; if (confirm("이 제품군을 삭제할까요?")) {
    const gs = SCHED.data.groups, del = gs[gi], nx = gs[gi + 1];
    // 생산: 요일의 첫 라인(1라인)을 지우면 바로 뒤 추가 라인(2라인)이 그 요일의 첫 열이 된다 — 앞 요일로 밀려가지 않게
    if (SCHED.kind === "prod" && del && !del.lane && nx && nx.lane) nx.lane = false;
    gs.splice(gi, 1); renderSchedDoc(); } return; }
  const iclr = e.target.closest("[data-schedicolorclr]");
  if (iclr) {   // 이 제품 글자색을 전체(표시 설정) 색으로 되돌림
    const [gi, ii] = iclr.dataset.schedicolorclr.split(":").map(Number);
    const it = (SCHED.data.groups[gi] || {}).items[ii];
    if (it) { it.color = ""; renderSchedDoc(); }
    return;
  }
  const icp = e.target.closest("[data-schedicopy]");
  if (icp) {   // 항목 복사 — 바로 아래에 같은 내용으로 추가
    const [gi, ii] = icp.dataset.schedicopy.split(":").map(Number);
    const g = SCHED.data.groups[gi], src = g && g.items[ii];
    if (src) { g.items.splice(ii + 1, 0, JSON.parse(JSON.stringify(src))); renderSchedDoc(); }
    return;
  }
  const ia = e.target.closest("[data-schediadd]");
  if (ia) {
    const g = SCHED.data.groups[+ia.dataset.schediadd];
    const first = g.items[0] || {};
    const ni = _schedBlankItem();
    // 개입수·소비기한·예정 소비기한은 첫 항목을 따라간다 (거래처는 열 공통이라 항목엔 없음)
    ni.pack = first.pack || ""; ni.expiry = first.expiry || ""; ni.expiry2 = first.expiry2 || "";
    g.items.push(ni);
    renderSchedDoc(); return;
  }
  const top = e.target.closest("[data-scheditop]");
  if (top) {   // 맨 위로: 위쪽에서 첫 빈 행(라벨 없는 항목·spacer 아님)을 찾아 그리로 이동, 없으면 0행과 맞바꿈
    const [gi, ii] = top.dataset.scheditop.split(":").map(Number);
    const arr = (SCHED.data.groups[gi] || {}).items || []; if (!arr[ii] || ii === 0) return;
    const nRows = Math.max((SCHED.data.times || []).length, arr.length);
    const cover = _schedSpanMap([{ items: arr }], nRows, true).cover[0];   // 위 제품이 여러 시간에 걸쳐 덮고 있는 행은 빈 행이 아님
    let k = arr.findIndex((x, i) => i < ii && !cover.has(i) && (!x || (!(x.label || "").trim() && !x.spacer)));
    if (k < 0) { toast("위쪽에 빈 시간이 없습니다"); return; }
    _schedMoveItem(gi, ii, gi, k); return;
  }
  const mv = e.target.closest("[data-schedimove]");
  if (mv) {
    const [gi, ii, dir] = mv.dataset.schedimove.split(":").map(Number);
    const arr = SCHED.data.groups[gi].items, j = ii + dir;
    if (j >= 0 && j < arr.length) { const t = arr[ii]; arr[ii] = arr[j]; arr[j] = t; renderSchedDoc(); }
    return;
  }
  const idl = e.target.closest("[data-schedidel]");
  if (idl) {
    const [gi, ii] = idl.dataset.schedidel.split(":").map(Number); const arr = SCHED.data.groups[gi].items;
    if (SCHED.kind === "prod") arr[ii] = _schedBlankItem();   // 생산(시간표): 아래 제품이 올라오지 않게 그 자리를 빈 칸으로
    else arr.splice(ii, 1);                                   // 출고(목록): 줄 제거
    renderSchedDoc(); return;
  }
}
// 개입/박스를 한 덩어리로 — 예: "45개입/10박스". 박스가 숫자면 'N박스', 자유문구(96박스/2PLT)면 그대로.
// 합쳐진 칸의 개입별 부분 수량 [{pack, qty}] — 출처(srcs 키의 4번째 = 개입) 또는 미리보기 합침(packsView)에서. 개입이 하나면 [{pack, qty}] 하나.
function _schedPackParts(it) {
  const num = v => { const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, "")); return isFinite(n) ? n : 0; };
  const norm = p => String(p == null ? "" : p).replace(/,/g, "").trim();
  const ex = v => String(v == null ? "" : v).trim();
  let raw = null;
  if (Array.isArray(it.packsView) && it.packsView.length) raw = it.packsView.map(x => ({ pack: norm(x.pack), qty: num(x.qty), expiry: ex(x.expiry), expiry2: ex(x.expiry2), perBox: num(x.perBox), partner: ex(x.partner) }));
  else if (it.srcs && typeof it.srcs === "object") raw = Object.keys(it.srcs).map(k => {
    const mm = _schedSrcMeta(it, k) || {};
    return { pack: norm(mm.pack) || norm(it.pack), qty: num(it.srcs[k]),
             expiry: mm.expiry != null ? ex(mm.expiry) : ex(it.expiry), expiry2: mm.expiry2 != null ? ex(mm.expiry2) : ex(it.expiry2),
             perBox: num(mm.perBox), partner: ex(mm.partner) || ex(it.partner) };
  });
  if (!raw) { const mm = _schedSrcMeta(it, it.src) || {}; return [{ pack: norm(it.pack), qty: num(it.qty), expiry: ex(it.expiry), expiry2: ex(it.expiry2), perBox: _schedPerBoxOfSrc(it, it.src), partner: ex(mm.partner || it.partner) }]; }
  const m = new Map();   // 거래처|개입|소비기한|예정|박스당개수 단위로 합산 — 거래처가 다르면 다른 줄(합쳐진 칸에서 거래처별 박스 확인용)
  raw.forEach(x => { const k = [x.partner, x.pack, x.expiry, x.expiry2, x.perBox || ""].join("|"); const c = m.get(k); if (c) c.qty += x.qty; else m.set(k, Object.assign({}, x)); });
  return [...m.values()];
}
// 줄 끝 소비기한 표기 — " · 소비 2026-11-12 (예정 2026-11-19)"
function _schedExpText(p) { return ((p.expiry ? "소비 " + p.expiry : "") + (p.expiry2 ? " (예정 " + p.expiry2 + ")" : "")).trim(); }
function _schedExpSuffix(p) { const t = _schedExpText(p); return t ? " · " + t : ""; }
// 표시 줄 목록 [{main:"30개입/168박스", exp:"소비 2026-11-12 (예정 …)"}] — 개입·소비기한이 2종 이상이면 줄을 나눔
function _schedPackBoxParts(it, withExp) {
  const parts = _schedPackParts(it).filter(p => p.pack !== "");
  if (parts.length < 2) { const one = _schedPackBox(it); const exp = withExp ? _schedExpText(parts[0] || { expiry: (it.expiry || "").trim(), expiry2: (it.expiry2 || "").trim() }) : ""; const partner = withExp ? ((parts[0] && parts[0].partner) || (it.partner || "").trim()) : ""; return (one || exp) ? [{ main: one, partner, exp }] : []; }
  const multiPartner = !!withExp;   // 생산 스케줄: 줄 수와 상관없이 모든 박스 줄에 거래처 표시(출고 스케줄은 열 머리에 거래처가 있으므로 생략)
  return parts.map(p => { const pk = Number(p.pack); const per = p.perBox > 0 ? p.perBox : pk; const bx = _schedBoxText(p.qty, per); return { main: `${pk.toLocaleString("ko-KR")}개입` + (bx ? "/" + bx : ""), partner: (multiPartner && p.partner) ? p.partner : "", exp: withExp ? _schedExpText(p) : "" }; });
}
function _schedPackBoxLines(it, withExp) { return _schedPackBoxParts(it, withExp).map(p => p.main + (p.partner ? " · " + p.partner : "") + (p.exp ? (p.main ? " · " : "") + p.exp : "")); }
// 줄 HTML — 개입/박스는 강조색, 소비기한은 회색·작은 글씨
function _schedPackBoxHtml(it, withExp, subSize, subColor, expSize, expColor) {
  const expFs = expSize || Math.max(8, Math.round(subSize * 0.82)), expCol = expColor || "#8a8a8a";
  // 소비기한은 개입/박스 '아래 줄'에 회색·작은 글씨. '소비 …'와 '(예정 …)'는 각각 한 덩어리로(중간에서 안 끊김).
  const expHtml = p => { const m = /^(소비 \S+)\s*(\(예정 [^)]*\))?$/.exec(p.exp || ""); const chunks = m ? [m[1], m[2]].filter(Boolean) : [p.exp]; return `<div style="color:${expCol}; font-weight:500; font-size:${expFs}px; line-height:1.2;">${chunks.map(c => `<span style="display:inline-block; max-width:100%; word-break:keep-all; overflow-wrap:anywhere;">${esc(c)}</span>`).join(" ")}</div>`; };   // 덩어리 유지 — 칸보다 길면(글자 확대) 그때만 줄바꿈
  return _schedPackBoxParts(it, withExp).map(p => (p.main ? `<div style="color:${subColor}; font-weight:700;">${esc(p.main)}${p.partner ? `<span style="color:#2f3fa0; font-weight:700;"> · ${esc(p.partner)}</span>` : ""}</div>` : "") + (p.exp ? expHtml(p) : "")).join("");
}
// 수량 q를 한 박스 per개로 나눈 표기 — "5박스+45" (남는 낱개가 있으면 +로 표시). per가 수동 비율(소수)이면 반올림 오차는 무시.
function _schedBoxText(q, per) {
  q = Number(q) || 0; per = Number(per) || 0; if (!(q > 0 && per > 0)) return "";
  const n = Math.floor(q / per + 1e-3), rem = Math.max(0, Math.round(q - n * per));
  return n.toLocaleString("ko-KR") + "박스" + (rem > 0 ? "+" + rem.toLocaleString("ko-KR") : "");
}
function _schedPackBox(it) {
  const packN = String(it.pack == null ? "" : it.pack).replace(/,/g, "").trim();
  const pack = packN !== "" ? `${Number(packN).toLocaleString("ko-KR")}개입` : "";
  let boxes = String(it.boxes || "").trim();
  const q0 = Number(String(it.qty).replace(/,/g, "")), p0 = Number(packN);
  if (!boxes || it.boxesAuto !== false) {   // 박스 미입력(또는 자동 계산) 시 개입수로 환산 — 남는 낱개는 "+N" (직접 입력한 박스만 그대로)
    const per = (_schedPerBoxOfSrc && _schedPerBoxOfSrc(it, it.src)) || p0;
    if (!isNaN(q0) && per > 0 && q0) boxes = _schedBoxText(q0, per);
  } else if (/^[0-9,]+$/.test(boxes)) {
    boxes = Number(boxes.replace(/,/g, "")).toLocaleString("ko-KR") + "박스";
  }
  return pack && boxes ? `${pack}/${boxes}` : (pack || boxes || "");
}
// 제품군 열 폭 — 각 제품군의 가중치 g.w(기본 1)에 비례한 % 폭. 사용자가 열마다 좁게/넓게 조절.
function _schedGroupCols(groups) {
  const T = groups.reduce((s, g) => s + (g.w > 0 ? g.w : 1), 0) || 1;
  return groups.map(g => `<col style="width:${(((g.w > 0 ? g.w : 1) / T) * 100).toFixed(3)}%;">`).join("");
}
function buildScheduleDoc(d, week) {
  const NFq = v => { v = String(v == null ? "" : v).replace(/,/g, ""); if (v === "") return ""; const n = Number(v); return isNaN(n) ? esc(v) : n.toLocaleString("ko-KR"); };
  const groups = (SCHED.kind === "prod") ? _schedMergeSameForView(d.groups || []) : (d.groups || []);   // 생산 미리보기: 이어지는 같은 제품 합쳐 표시
  const n = groups.length || 1;
  const scale = d.fontScale > 0 ? d.fontScale : 1;
  const S = px => Math.max(8, Math.round(px * scale));   // 글자 배율 적용
  const fam = d.fontFamily || "inherit";
  const ink = d.textColor || "#111";
  // 열 수에 맞춰 기본 글자 크기 자동(적을수록 크게) × 사용자 배율. table-layout:fixed + 줄바꿈으로 오른쪽 잘림 방지.
  const baseFs = n <= 3 ? 20 : n <= 4 ? 18 : n <= 5 ? 17 : n <= 6 ? 16 : n <= 7 ? 15 : 14;
  const fs = S(baseFs), nameFs = S(baseFs + 3), titleFs = S(30), labelFs = S(baseFs + 1), qtyFs = S(baseFs + 8);
  // 요소별(제품명·수량·개입박스·날짜) 크기(%)·색 — 표시 설정에서 조절
  const EL = d.elem || {};
  const em = (k, base) => Math.max(8, Math.round(base * ((EL[k] && EL[k].s > 0 ? EL[k].s : 100) / 100)));
  const ec = (k, def) => (EL[k] && EL[k].c) ? EL[k].c : def;
  const labelSize = em("label", fs), qtySize = em("qty", qtyFs), subSize = em("sub", S(baseFs - 1)), dateSize = em("date", fs), expSize = em("exp", subSize * 0.82), expColor = ec("exp", "#8a8a8a");
  // white-space:normal 로 앱 전역 td{white-space:nowrap} 를 눌러 줄바꿈 허용 → 오른쪽 잘림 방지
  const TD = `border:1px solid #333; padding:7px 8px; vertical-align:top; font-size:${fs}px; line-height:1.4; white-space:normal; word-break:break-word; overflow-wrap:anywhere;`;
  const LB = `border:1px solid #333; padding:8px 4px; background:#f2f1ec; font-weight:800; text-align:center; font-size:${labelFs}px; word-break:keep-all; line-height:1.15; color:#111;`;
  // 발주량 칸(제품) 전용 — 제품끼리는 가로 점선으로 구분(좌우는 실선). 구역 경계(출고일/소비기한 접점)는 인접 실선이 이겨 실선 유지.
  const TDI = `border-left:1px solid #333; border-right:1px solid #333; border-top:1px dashed #999; border-bottom:1px dashed #999; padding:7px 8px; vertical-align:top; font-size:${fs}px; line-height:1.4; white-space:normal; word-break:break-word; overflow-wrap:anywhere;`;
  const labelW = labelFs * 4 + 16;   // '소비기한'(4자)이 배율과 무관하게 항상 들어가도록 라벨 폭 확보
  const colgroup = `<colgroup><col style="width:${labelW}px;">${_schedGroupCols(groups)}</colgroup>`;
  // 주간 출고일 리본: 각 날짜에 출고되는 물품(항목) 개수 — 제품군 출고일 기준, 없으면 0개
  // 실제 입력된 제품군 출고일만 모아 날짜순으로 표시(일요일 포함) — 출고일이 하나도 없으면 리본도 비움
  const _prod = SCHED.kind === "prod";   // 생산 스케줄: 상단에 날짜(요일)만, 제품군명·거래처 숨김
  if (_prod) _schedProdAssignDates(groups, week);   // 날짜 자동(열 순서대로 월,화,… · lane 열은 앞 열과 같은 날짜)
  const _shipMap = {};
  (groups || []).forEach(g => { if (g.shipDate) _shipMap[g.shipDate] = (_shipMap[g.shipDate] || 0) + (g.items || []).length; });
  const ribbon = Object.keys(_shipMap).sort().map(x =>
    `<span style="display:inline-block; min-width:84px; text-align:center; border:1px solid #999; border-radius:5px; padding:2px 9px; margin:2px; font-size:${S(13)}px; line-height:1.25;">${_schedMD(x)}<br><b style="color:#0a7a2f;">${_shipMap[x]}개</b></span>`
  ).join("") || `<span class="auto" style="font-size:${S(12)}px; color:#bbb;">${_prod ? "날짜 미지정" : "출고일 미입력"}</span>`;
  const nameRow = groups.map((g, gi) => `<th style="${TD} text-align:center; font-weight:800; font-size:${_prod ? em("date", nameFs) : nameFs}px;${_prod ? ` color:${ec("date", "inherit")};` : ""} background:#e7e4dd;">${_prod ? esc(_schedProdLbl(g.shipDate)) + (_schedProdLaneLbl(groups, gi) ? `<span style="font-size:${S(11)}px; font-weight:600; color:#666;">${esc(_schedProdLaneLbl(groups, gi))}</span>` : "") : esc(g.name || "—")}</th>`).join("");
  const shipRow = groups.map(g => `<td style="${TD} text-align:center; font-weight:800; font-size:${dateSize}px; color:${ec("date", "inherit")};">${g.shipDate ? _schedMD(g.shipDate) : "—"}</td>`).join("");
  const partnerRow = groups.map(g => `<td style="${TD} text-align:center; font-weight:700; color:#2f3fa0;">${esc(g.partner || "") || "—"}</td>`).join("");
  // 발주량: '항목=표의 한 행'으로 렌더 → 같은 행(가로줄)의 칸들은 높이가 같아 열끼리 위치가 정확히 맞는다.
  const _timesP = _prod ? _schedTimes(d) : null;
  const maxItems = _prod ? Math.max(_timesP.length, ...groups.map(g => (g.items || []).length))
                         : Math.max(1, ...groups.map(g => (g.items || []).length));
  const rowWFn = k => (d.rowW && d.rowW[k] > 0) ? d.rowW[k] : 1;   // 행(줄) 높이 가중치(기본 1)
  const rowPad = k => Math.max(1, Math.round(S(5) + S(10) * (rowWFn(k) - 1)));   // 가중치를 세로 여백(px)으로 — 1이면 기본, 클수록 큰 폭으로 높아짐 → 줄 높이 조절
  const _spP = _schedSpanMap(groups, maxItems, _prod);
  const itemCell = (it, pad, gpartner, span) => {
    const P = `padding-top:${pad}px; padding-bottom:${pad}px;`;
    const RS = span > 1 ? ` rowspan="${span}"` : "";
    if (!it || it.spacer) return `<td style="${TDI} ${P}">${it ? "&nbsp;" : ""}</td>`;
    const pbLines = _schedPackBoxLines(it, _prod), pb = pbLines.join(" · ");   // 생산: 줄마다 소비기한(출고 스케줄에서 가져온 값) 표시
    // 항목 거래처가 열 공통과 다를 때만 개별 표시(같으면 열 거래처 줄로 충분)
    const ovp = (!_prod && it.partner && it.partner.trim() && it.partner.trim() !== (gpartner || "").trim()) ? it.partner : "";   // 생산은 박스 줄마다 거래처가 붙으므로 별도 줄 생략
    // 제품별 개별 글자색 — 비우면 전체(표시 설정) 색을 그대로 사용
    const icol = (it.color || "").trim();
    const isBlank = !(it.label || NFq(it.qty) || pb || ovp || it.memo);
    if (isBlank) return `<td style="${TDI} ${P}">&nbsp;</td>`;
    return `<td style="${TDI} ${P}${_prod ? " vertical-align:middle; text-align:center;" : ""}"${RS}>
      <div style="font-weight:700; font-size:${labelSize}px; color:${icol || ec("label", "inherit")};">${esc(it.label || "") || "&nbsp;"}</div>
      <div style="font-size:${qtySize}px; font-weight:900; line-height:1.05; margin:1px 0; color:${icol || ec("qty", "inherit")};">${NFq(it.qty) ? NFq(it.qty) + '<span style="font-size:' + Math.round(qtySize * 0.6) + 'px; font-weight:700;">개</span>' : "&nbsp;"}</div>
      ${(pb || ovp) ? `<div style="font-size:${subSize}px;">${_schedPackBoxHtml(it, _prod, subSize, ec("sub", "#c26a1f"), expSize, expColor)}${ovp ? ` <span style="color:#2f3fa0;">· ${esc(ovp)}</span>` : ""}</div>` : ""}
      ${it.memo ? `<div style="color:#888; font-size:${subSize}px;">${esc(it.memo)}</div>` : ""}</td>`;
  };
  const orderRows = Array.from({ length: maxItems }, (_, k) =>
    `<tr class="order-row">${_prod ? `<td style="${LB} font-size:${labelFs}px;">${esc(_timesP[k] || "")}</td>` : (k === 0 ? `<td style="${LB}" rowspan="${maxItems}">발주량</td>` : "")}${groups.map((g, gi) => _spP.cover[gi].has(k) ? "" : itemCell((g.items || [])[k], rowPad(k), g.partner, _spP.span[gi][k] || 1)).join("")}</tr>`
  ).join("");
  const expRow = groups.map(g => {
    const exps = [...new Set((g.items || []).map(it => it.expiry).filter(Boolean))];
    return `<td style="${TD} text-align:center; font-weight:700; font-size:${dateSize}px; color:${ec("date", "inherit")};">${exps.length ? exps.map(esc).join("<br>") : "—"}</td>`;
  }).join("");
  const exp2Row = groups.map(g => {
    const exps = [...new Set((g.items || []).map(it => it.expiry2).filter(Boolean))];
    return `<td style="${TD} text-align:center; font-size:${dateSize}px; color:${ec("date", "#666")};">${exps.length ? exps.map(esc).join("<br>") : "—"}</td>`;
  }).join("");
  const memoRow = groups.map(g => `<td style="${TD} text-align:center; color:#444;">${esc(g.memo || "")}</td>`).join("");
  const empty = groups.length ? "" : `<div style="text-align:center; color:#bbb; padding:40px; font-size:${S(15)}px;">제품군을 추가하면 여기에 표가 나타납니다</div>`;
  return `<div class="sched-doc" style="color:${ink}; font-family:${fam}; display:flex; flex-direction:column;">
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:2px;">
      <div style="width:210px; font-size:${S(12)}px; color:#555;">${week} ~ ${_schedAddDays(week, 5)}<br>작성자 : <b>${esc(d.author || "—")}</b><br>출력 : ${_schedNowStr()}</div>
      <h1 style="text-align:center; letter-spacing:8px; font-size:${titleFs}px; margin:0; flex:1 1 0; min-width:0; word-break:keep-all;">${esc(_schedDocTitle(d))}</h1>
      <div style="width:230px; font-size:${S(12)}px; text-align:right; white-space:pre-wrap; color:#333;">${esc(d.legend || "")}</div>
    </div>
    <div style="text-align:center; color:#666; font-size:${S(13)}px; margin:2px 0 8px;">${esc(d.note || "")}</div>
    <div style="text-align:center; margin-bottom:8px;"><b style="color:#555; font-size:${S(13)}px;">${_prod ? "생산일(요일)" : "주간 출고일"}</b> ${ribbon || "—"}</div>
    ${empty || `<div class="sched-tblwrap" style="flex:1 1 auto;"><table class="sched-main" style="width:100%; height:100%; border-collapse:collapse; table-layout:fixed;">
      ${colgroup}
      <thead><tr><th style="${LB}">${_prod ? "날짜" : "제품"}</th>${nameRow}</tr></thead>
      <tbody>
        ${_prod ? "" : `<tr><td style="${LB}">거래처</td>${partnerRow}</tr>`}
        ${_prod ? "" : `<tr><td style="${LB}">${_schedDateLabel()}</td>${shipRow}</tr>`}
        ${orderRows}
        ${_prod ? "" : `<tr><td style="${LB}">소비기한</td>${expRow}</tr>
        <tr><td style="${LB} font-size:${labelFs - 1}px;">예정<br>소비기한</td>${exp2Row}</tr>`}
        <tr><td style="${LB}">비고</td>${memoRow}</tr>
      </tbody></table></div>`}
    ${d.refNote ? `<div style="margin-top:10px; border:1px solid #999; border-radius:6px; padding:9px 11px; font-size:${S(12)}px; white-space:pre-wrap; color:#333; flex:0 0 auto;">${esc(d.refNote)}</div>` : ""}
  </div>`;
}
// 인쇄본에 찍는 출력 시각 (미리보기/인쇄 시점에 다시 그리므로 인쇄 순간의 시각)
function _schedNowStr() { const n = new Date(), p = x => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())} ${p(n.getHours())}:${p(n.getMinutes())}`; }
// 편집형 미리보기 — buildScheduleDoc와 '같은 레이아웃'이되 셀 값이 입력칸(sched-ei)이다. 편집=미리보기 한 화면.
// data-* 속성은 카드 편집과 동일 → _schedFieldUpdate/_schedClick/_schedPaste를 그대로 재사용한다. 인쇄는 데이터에서 다시 그리므로 영향 없음.
function buildScheduleDocEdit(d, week) {
  const groups = d.groups || [];
  const n = groups.length || 1;
  const scale = d.fontScale > 0 ? d.fontScale : 1;
  const S = px => Math.max(8, Math.round(px * scale));
  const fam = d.fontFamily || "inherit";
  const ink = d.textColor || "#111";
  const baseFs = n <= 3 ? 20 : n <= 4 ? 18 : n <= 5 ? 17 : n <= 6 ? 16 : n <= 7 ? 15 : 14;
  const fs = S(baseFs), nameFs = S(baseFs + 3), titleFs = S(30), labelFs = S(baseFs + 1), qtyFs = S(baseFs + 8);
  const EL = d.elem || {};
  const em = (k, base) => Math.max(8, Math.round(base * ((EL[k] && EL[k].s > 0 ? EL[k].s : 100) / 100)));
  const ec = (k, def) => (EL[k] && EL[k].c) ? EL[k].c : def;
  const labelSize = em("label", fs), qtySize = em("qty", qtyFs), subSize = em("sub", S(baseFs - 1)), dateSize = em("date", fs), expSize = em("exp", subSize * 0.82), expColor = ec("exp", "#8a8a8a");
  const TD = `border:1px solid #333; padding:6px 7px; vertical-align:top; font-size:${fs}px; line-height:1.4; white-space:normal; word-break:break-word; overflow-wrap:anywhere;`;
  const LB = `border:1px solid #333; padding:8px 4px; background:#f2f1ec; font-weight:800; text-align:center; font-size:${labelFs}px; word-break:keep-all; line-height:1.15; color:#111;`;
  // 발주량 칸(제품) 전용 — 제품끼리는 가로 점선으로 구분(좌우는 실선).
  const TDI = `border-left:1px solid #333; border-right:1px solid #333; border-top:1px dashed #999; border-bottom:1px dashed #999; padding:6px 7px; vertical-align:top; font-size:${fs}px; line-height:1.4; white-space:normal; word-break:break-word; overflow-wrap:anywhere;`;
  const labelW = labelFs * 4 + 16;
  const colgroup = `<colgroup><col style="width:${labelW}px;">${_schedGroupCols(groups)}<col style="width:${Math.round(labelW * 0.7)}px;"></colgroup>`;
  const g_ = (gi, f, val, cls, extra) => `<input class="sched-ei ${cls || ""}" data-g="${gi}" data-f="${f}" value="${esc(val)}"${extra || ""}>`;
  const it_ = (gi, ii, f, val, cls, extra) => `<input class="sched-ei ${cls || ""}" data-g="${gi}" data-i="${ii}" data-f="${f}" value="${esc(val)}"${extra || ""}>`;
  // 주간 출고일 / 생산일(요일) 리본
  const _prod = SCHED.kind === "prod";   // 생산: 상단에 날짜(요일)만, 제품군명·거래처 숨김
  if (_prod) _schedProdAssignDates(groups, week);   // 날짜 자동(열 순서대로 월,화,… · lane 열은 앞 열과 같은 날짜)
  const _shipMap = {};
  groups.forEach(g => { if (g.shipDate) _shipMap[g.shipDate] = (_shipMap[g.shipDate] || 0) + (g.items || []).length; });
  const ribbon = Object.keys(_shipMap).sort().map(x =>
    `<span style="display:inline-block; min-width:84px; text-align:center; border:1px solid #999; border-radius:5px; padding:2px 9px; margin:2px; font-size:${S(13)}px; line-height:1.25;">${_schedMD(x)}<br><b style="color:#0a7a2f;">${_shipMap[x]}개</b></span>`
  ).join("") || `<span class="auto" style="font-size:${S(12)}px; color:#bbb;">${_prod ? "날짜 미지정" : "출고일 미입력"}</span>`;
  const _gclip = _schedClipGet();   // 복사해 둔 제품군이 있으면 '붙여넣기'를 복사 옆에 표시
  const gctl = gi =>`<div class="sched-ectl" style="position:absolute; top:calc(100% - 7px); left:50%; transform:translateX(-50%);">
    <button data-schedgmove="${gi}:-1" title="왼쪽으로" ${gi === 0 ? "disabled" : ""}>◀</button>
    <button data-schedgmove="${gi}:1" title="오른쪽으로" ${gi === groups.length - 1 ? "disabled" : ""}>▶</button>
    ${_prod ? `<button data-schedglane="${gi}" title="같은 요일에 라인(열)을 하나 더 — 라인이 2개일 때 요일 열을 둘로 나눠 씁니다" style="color:#1e5f2f;">＋라인</button>` : ""}
    <button data-schedgcopy="${gi}" title="이 제품군을 복사 — 오른쪽에 추가되고, 다른 주에서도 붙여넣을 수 있습니다">복사</button>
    ${_gclip ? `<button data-schedgpaste="${gi}" title="복사한 '${esc(_gclip.group.name || "제품군")}'을(를) 이 열 오른쪽에 붙여넣기 (날짜 자동 이동)" style="color:#1e5f2f;">📋붙여넣기</button>` : ""}
    <span class="sep"></span>
    <button class="danger" data-schedgdel="${gi}" title="제품군 삭제">✕</button></div>`;
  // 생산: 상단 머리 = 날짜 자동 표기 '요일(YY.MM.DD)' (편집 불필요). 출고: 제품군명 입력.
  const nameCell = (g, gi) => _prod
    ? `<div style="font-weight:800;">${esc(_schedProdLbl(g.shipDate))}${_schedProdLaneLbl(groups, gi) ? `<span style="font-size:${S(11)}px; font-weight:600; color:#666;">${esc(_schedProdLaneLbl(groups, gi))}</span>` : ""}</div>`
    : g_(gi, "name", g.name, "", ` placeholder="제품군명" style="text-align:center; font-weight:800;"`);
  const nameRow = groups.map((g, gi) => `<th class="sched-celledit" style="${TD} text-align:center; font-weight:800; font-size:${_prod ? em("date", nameFs) : nameFs}px;${_prod ? ` color:${ec("date", "inherit")};` : ""} background:#e7e4dd; position:relative;">${nameCell(g, gi)}${gctl(gi)}</th>`).join("")
    + `<th style="${TD} text-align:center; background:#f2f1ec;"><button class="sched-addbtn" data-schedgaddcol="1" title="${_prod ? "날짜(열) 추가" : "제품군(열) 추가"}" style="padding:6px 8px; font-size:${labelFs}px;">＋<br>${_prod ? "날짜" : "제품군"}</button></th>`;
  const shipRow = groups.map((g, gi) => `<td style="${TD} text-align:center; font-weight:800; font-size:${dateSize}px; color:${ec("date", "inherit")};">${g_(gi, "shipDate", g.shipDate, "datepick", ` readonly placeholder="📅 출고일" style="text-align:center; font-weight:800; cursor:pointer;"`)}</td>`).join("") + `<td style="${TD}"></td>`;
  const partnerRow = groups.map((g, gi) => `<td style="${TD} text-align:center; font-weight:700; color:#2f3fa0;">${g_(gi, "partner", g.partner, "", ` list="schedPartnerDl" placeholder="거래처(열 공통)" style="text-align:center; font-weight:700; color:#2f3fa0;"`)}</td>`).join("") + `<td style="${TD}"></td>`;
  // 발주량(출고): 항목=행. 생산: 시간=행(기본 08:00~19:00 30분, 편집).
  const _times = _prod ? _schedTimes(d) : null;
  const maxItems = _prod ? Math.max(_times.length, ...groups.map(g => (g.items || []).length))
                         : Math.max(1, ...groups.map(g => (g.items || []).length));
  const rowWFn = k => (d.rowW && d.rowW[k] > 0) ? d.rowW[k] : 1;   // 행(줄) 높이 가중치(기본 1)
  const rowPad = k => Math.max(1, Math.round(S(5) + S(10) * (rowWFn(k) - 1)));   // 가중치를 세로 여백(px)으로 — 1이면 기본, 클수록 큰 폭으로 높아짐
  const itemCellEdit = (g, gi, ii, pad, span) => {
    const P = `padding-top:${pad}px; padding-bottom:${pad}px;`;
    const RS = span > 1 ? ` rowspan="${span}"` : "";
    const it = (g.items || [])[ii];
    if (!it) return `<td class="sched-empty" style="${TDI} ${P}" data-gcol="${gi}" data-grow="${ii}" title="출고 제품을 끌어다 놓기 · 더블클릭하면 직접 입력"></td>`;
    // 생산: 아무것도 없는 빈 항목은 미리보기처럼 '작은 빈 칸'으로(시간 행이 제품 높이로만 커지게). 더블클릭하면 입력칸이 열림.
    if (_prod && !it.spacer && !((it.label || "").trim() || it.qty || it.pack || it.boxes || (it.partner || "").trim() || (it.memo || "").trim()) && SCHED._openCell !== gi + ":" + ii)
      return `<td class="sched-empty" style="${TDI} ${P}" data-gcol="${gi}" data-grow="${ii}" title="출고 제품을 끌어다 놓기 · 더블클릭하면 직접 입력"><div style="min-height:${Math.round(subSize * 1.4)}px;"></div></td>`;
    if (it.spacer) return `<td style="${TDI} ${P}" data-gcol="${gi}" data-grow="${ii}"><div class="sched-celledit" style="position:relative; min-height:${Math.round(qtySize)}px; display:flex; align-items:center; justify-content:center; color:#c4c4c4; font-size:${subSize}px;">· 빈 칸 ·<div class="sched-ectl" style="position:absolute; top:0; right:0;">
      <button data-schedimove="${gi}:${ii}:-1" title="위로" ${ii === 0 ? "disabled" : ""}>▲</button>
      <button data-schedimove="${gi}:${ii}:1" title="아래로" ${ii === (g.items.length - 1) ? "disabled" : ""}>▼</button>
      <button class="danger" data-schedidel="${gi}:${ii}" title="빈 칸 삭제">✕</button></div></div></td>`;
    const icol = (it.color || "").trim();  // 제품별 개별 글자색(비우면 전체 색)
    return `<td style="${TDI} ${P}${_prod ? " vertical-align:middle;" : ""}" data-gcol="${gi}" data-grow="${ii}"${RS}><div class="sched-celledit${(it.label || "").trim() ? " sched-cell-grab" : ""}" style="position:relative;${_prod ? " text-align:center;" : ""}">
      ${(it.label || "").trim() ? `<span class="sched-ihandle" draggable="true" data-sdrag="${gi}:${ii}" title="${_prod ? "끌어서 다른 요일·시간으로 이동" : "끌어서 다른 칸으로 이동(찬 칸이면 맞바꿈)"}" style="position:absolute; top:-3px; left:-3px; cursor:grab; color:#777; font-size:15px; line-height:1; z-index:2; padding:0 3px;">⠿</span>` : ""}
      ${_prod && (it.label || "").trim() ? `<span class="sched-shandle" data-sspan="${gi}:${ii}" title="아래로 끌어 시간 길이 조절" style="position:absolute; left:0; right:0; bottom:-4px; height:9px; cursor:ns-resize; z-index:2; text-align:center; line-height:7px; font-size:10px; color:#7a9bd8;">⣀</span>` : ""}
      ${it_(gi, ii, "label", it.label, "", ` list="schedProdDl" placeholder="제품/품목" style="font-weight:700; font-size:${labelSize}px; color:${icol || ec("label", "inherit")};${_prod ? " text-align:center;" : ""}"`)}
      <div style="display:flex; align-items:baseline; gap:2px; margin:1px 0;">
        ${it_(gi, ii, "qty", it.qty, "", ` inputmode="numeric" placeholder="수량" style="font-size:${qtySize}px; font-weight:900; text-align:right; flex:1 1 auto; color:${icol || ec("qty", "inherit")};"`)}
        <span style="font-size:${Math.round(qtySize * 0.6)}px; font-weight:700;">개</span></div>
      <div style="display:flex; align-items:center; gap:1px; font-size:${subSize}px; flex-wrap:wrap;">
        ${it_(gi, ii, "pack", it.pack, "", ` inputmode="numeric" placeholder="개입" style="width:40px; text-align:right; color:${ec("sub", "#c26a1f")}; font-weight:700;"`)}<span style="color:${ec("sub", "#c26a1f")};">개입/</span>
        ${it_(gi, ii, "boxes", it.boxes, "", ` inputmode="numeric" placeholder="자동" style="width:40px; text-align:right; color:${ec("sub", "#c26a1f")}; font-weight:700;"`)}<span style="color:${ec("sub", "#c26a1f")};">박스</span>${(() => { if (it.boxesAuto === false) return ""; const q = _schedQtyNum(it.qty), per = _schedPerBoxOfSrc(it, it.src) || _schedQtyNum(it.pack); if (!(q > 0 && per > 0)) return ""; const rem = Math.round(q - Math.floor(q / per + 1e-3) * per); return rem > 0 ? `<span style="color:${ec("sub", "#c26a1f")}; font-weight:700;" title="박스로 나누고 남는 낱개">+${rem}</span>` : ""; })()}</div>
      ${(() => { if (!_prod) return ""; const PP = _schedPackBoxParts(it, true); if (PP.length >= 2) return `<div style="font-size:${subSize}px; line-height:1.25;" title="출처를 합친 칸 — 개입·소비기한별 박스">${_schedPackBoxHtml(it, true, subSize, ec("sub", "#c26a1f"), expSize, expColor)}</div>`; const ex = _schedExpText({ expiry: (it.expiry || "").trim(), expiry2: (it.expiry2 || "").trim() }); return ex ? `<div style="font-size:${expSize}px; color:${expColor}; line-height:1.25;">${esc(ex)}</div>` : ""; })()}
      <div style="display:flex; gap:2px; font-size:${subSize}px;">
        ${it_(gi, ii, "partner", it.partner, "", ` list="schedPartnerDl" placeholder="거래처(개별·비우면 열 공통)" title="비우면 위 '거래처' 줄(열 공통)을 씁니다. 이 항목만 다르면 여기 입력하세요." style="flex:1 1 0; color:#2f3fa0;"`)}
        ${it_(gi, ii, "memo", it.memo, "", ` placeholder="비고" style="flex:1 1 0; color:#888;"`)}</div>
      <div style="display:flex; justify-content:flex-end;"><div class="sched-ectl">
        <input type="color" data-g="${gi}" data-i="${ii}" data-f="color" value="${esc(icol || d.textColor || '#111111')}" title="이 제품 글자색(개별) — 비우려면 옆 '기본'">
        <button data-schedicolorclr="${gi}:${ii}" title="이 제품 글자색을 전체(표시 설정) 색으로 되돌림"${icol ? "" : ' style="color:#aab;"'}>기본</button>
        <span class="sep"></span>
        <button data-schedicopy="${gi}:${ii}" title="이 항목을 복사해 바로 아래에 추가">복사</button>
        <button data-schediblank="${gi}:${ii}" title="이 항목 위에 빈 칸을 넣어 한 칸 아래로 내림">빈칸</button>
        ${_prod ? `<button data-scheditop="${gi}:${ii}" title="이 열의 맨 위(08:00)로 이동 — 위쪽이 차 있으면 그 아래 첫 빈 행" ${ii === 0 ? "disabled" : ""}>⤒</button>` : ""}
        <button data-schedimove="${gi}:${ii}:-1" title="위로 이동" ${ii === 0 ? "disabled" : ""}>▲</button>
        <button data-schedimove="${gi}:${ii}:1" title="아래로 이동" ${ii === (g.items.length - 1) ? "disabled" : ""}>▼</button>
        <span class="sep"></span>
        <button class="danger" data-schedidel="${gi}:${ii}" title="항목 삭제">✕</button></div></div>
    </div></td>`;
  };
  // 생산: 제품이 여러 시간(행)에 걸침 — item.span. 커버되는 아래 칸은 셀 생략(rowspan).
  const _sp = _schedSpanMap(groups, maxItems, _prod);
  // 행 높이 맞춤은 렌더 후 실측해서 가장 높은 줄에 맞춘다(_schedEqualizeRows). '발주량' 라벨은 rowspan 병합.
  const timeCell = k => _prod
    ? `<td style="${LB} padding:2px;"><input class="sched-ei" data-stime="${k}" value="${esc((_times[k] || ""))}" placeholder="시간" style="text-align:center; font-weight:800; font-size:${labelFs}px; width:100%;"></td>`
    : (k === 0 ? `<td style="${LB}" rowspan="${maxItems + 1}">발주량</td>` : "");
  const orderRows = Array.from({ length: maxItems }, (_, k) =>
    `<tr class="order-row">${timeCell(k)}${groups.map((g, gi) => _sp.cover[gi].has(k) ? "" : itemCellEdit(g, gi, k, rowPad(k), _sp.span[gi][k] || 1)).join("")}<td style="${TDI}"></td></tr>`
  ).join("")
    + (_prod
      ? `<tr><td style="${LB}"><button class="sched-addbtn" data-schedtadd="1" title="시간(행) 추가" style="width:100%; padding:4px; font-size:${labelFs}px;">＋ 시간</button><button class="sched-addbtn" data-schedtsave="1" title="지금 시간 목록을 기본값으로 저장 — 새 생산 스케줄이 이 시간으로 시작합니다" style="width:100%; padding:3px; margin-top:3px; font-size:${Math.max(10, labelFs - 2)}px; color:#1e5f2f; border-color:#bcd9bc; background:#eef6ee;">⭐ 기본값</button></td>${groups.map((g, gi) => `<td style="${TDI}" data-gcol="${gi}" data-grow="${maxItems}"></td>`).join("")}<td style="${TDI}"></td></tr>`
      : `<tr>${groups.map((g, gi) => `<td style="${TD}" data-gcol="${gi}"><button class="sched-addbtn" data-schediadd="${gi}" style="width:100%; padding:4px; font-size:${Math.max(12, subSize)}px;">＋ 항목</button></td>`).join("")}<td style="${TD}"></td></tr>`);
  const gExp = (g, key) => { const u = [...new Set((g.items || []).map(it => it[key]).filter(Boolean))]; return u[0] || ""; };
  const expRow = groups.map((g, gi) => `<td style="${TD} text-align:center; font-weight:700; font-size:${dateSize}px; color:${ec("date", "inherit")};">${g_(gi, "gexp", gExp(g, "expiry"), "datepick", ` readonly placeholder="📅 소비기한" style="text-align:center; font-weight:700; cursor:pointer;"`)}</td>`).join("") + `<td style="${TD}"></td>`;
  const exp2Row = groups.map((g, gi) => `<td style="${TD} text-align:center; font-size:${dateSize}px; color:${ec("date", "#666")};">${g_(gi, "gexp2", gExp(g, "expiry2"), "datepick", ` readonly placeholder="📅 예정" style="text-align:center; cursor:pointer;"`)}</td>`).join("") + `<td style="${TD}"></td>`;
  const memoRow = groups.map((g, gi) => `<td style="${TD} text-align:center; color:#444;">${g_(gi, "memo", g.memo, "", ` placeholder="비고" style="text-align:center;"`)}</td>`).join("") + `<td style="${TD}"></td>`;
  const empty = groups.length ? "" : `<div style="text-align:center; color:#999; padding:34px; display:flex; gap:10px; justify-content:center; align-items:center; flex-wrap:wrap;">
    <button class="sched-addbtn" data-schedgaddcol="1" style="padding:10px 16px; font-size:${S(15)}px;">＋ 제품군 추가</button>
    ${_gclip ? `<button class="sched-addbtn" data-schedgpaste="-1" title="복사한 '${esc(_gclip.group.name || "제품군")}'을(를) 붙여넣기 (날짜 자동 이동)" style="padding:10px 16px; font-size:${S(15)}px; border-style:solid; border-color:#bcd9bc; background:#eef6ee; color:#1e5f2f;">📋 '${esc((_gclip.group.name || "제품군").slice(0, 14))}' 붙여넣기</button>` : ""}</div>`;
  return `<div class="sched-doc" style="color:${ink}; font-family:${fam}; display:flex; flex-direction:column;">
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:2px;">
      <div style="width:220px; font-size:${S(12)}px; color:#555;">${week} ~ ${_schedAddDays(week, 5)}<br>작성자 : ${g_("", "author", d.author, "", ` placeholder="작성자" style="font-weight:700; width:120px; color:#333;"`)}</div>
      <h1 style="text-align:center; flex:1 1 0; min-width:0; margin:0;">${g_("", "title", _schedDocTitle(d), "", ` placeholder="제목" style="text-align:center; letter-spacing:8px; font-size:${titleFs}px; font-weight:800;"`)}</h1>
      <div style="width:230px; font-size:${S(12)}px; color:#333;">${g_("", "legend", d.legend, "", ` placeholder="범례 (우상단)" style="text-align:right;"`)}</div>
    </div>
    <div style="text-align:center; color:#666; font-size:${S(13)}px; margin:2px 0 8px;">${g_("", "note", d.note, "", ` placeholder="안내문 (제목 아래)" style="text-align:center; color:#666;"`)}</div>
    <div style="text-align:center; margin-bottom:8px;"><b style="color:#555; font-size:${S(13)}px;">${_prod ? "생산일(요일)" : "주간 출고일"}</b> ${ribbon}</div>
    ${empty || `<div class="sched-tblwrap" style="flex:1 1 auto;"><table class="sched-main" style="width:100%; height:100%; border-collapse:collapse; table-layout:fixed;">
      ${colgroup}
      <thead><tr><th style="${LB}">${_prod ? "날짜" : "제품"}</th>${nameRow}</tr></thead>
      <tbody>
        ${_prod ? "" : `<tr><td style="${LB}">거래처</td>${partnerRow}</tr>`}
        ${_prod ? "" : `<tr><td style="${LB}">${_schedDateLabel()}</td>${shipRow}</tr>`}
        ${orderRows}
        ${_prod ? "" : `<tr><td style="${LB}">소비기한</td>${expRow}</tr>
        <tr><td style="${LB} font-size:${labelFs - 1}px;">예정<br>소비기한</td>${exp2Row}</tr>`}
        <tr><td style="${LB}">비고</td>${memoRow}</tr>
      </tbody></table></div>`}
    <div style="margin-top:10px; border:1px solid #999; border-radius:6px; padding:7px 10px; font-size:${S(12)}px; color:#333; flex:0 0 auto; display:flex; align-items:center; gap:6px;"><b style="white-space:nowrap; color:#666;">참고</b>${g_("", "refNote", d.refNote, "", ` placeholder="참고 사항 (선택)" style="flex:1 1 0;"`)}</div>
  </div>`;
}
// A4 가로 1장의 인쇄 가능 영역(96dpi · 8mm 여백) — 인쇄 콘텐츠는 항상 이 크기에 맞춰진다
const SCHED_A4 = { w: 1062, h: 733 };
// A4 가로 전체 용지(297×210mm @96dpi) + 여백(8mm≈30px) — 미리보기/전체화면을 실제 용지 비율로 보여준다
const SCHED_A4_SHEET = { w: 1122, h: 793 };
const SCHED_A4_PAD = 30;
// 콘텐츠(sched-doc)를 A4 흰 용지 안에 여백 두고 넣은 '한 장' HTML
function _schedSheetHtml(data, week) {
  return `<div style="width:${SCHED_A4_SHEET.w}px; height:${SCHED_A4_SHEET.h}px; background:#fff; box-sizing:border-box; padding:${SCHED_A4_PAD}px; overflow:hidden;">
    <div style="width:${SCHED_A4.w}px; height:${SCHED_A4.h}px; overflow:hidden;">${buildScheduleDoc(data, week)}</div></div>`;
}
// .sched-doc 를 A4 가로 1장에 '가로·세로 모두 꽉 차게' 맞춘다(잘림 없음).
//  - 짧으면 '발주량' 행이 남는 높이를 흡수해 채움.
//  - 넘치면 문서 폭을 넓혀(줄바꿈 감소로 높이↓) A4 비율(높이/폭)에 맞춘 뒤,
//    그 폭을 다시 A4 폭으로 되돌리는 배율로 축소 → 가로도 꽉 참.
function _fitSchedPage(doc) {
  if (!doc) return;
  const W0 = SCHED_A4.w, H0 = SCHED_A4.h, TARGET = H0 / W0;
  const fill = doc.dataset.fill !== "0";     // 기본: 페이지 꽉 채움
  const equal = doc.dataset.rowsEqual === "1";
  // 스케일 적용 + A4 한 장 안에서 항상 가운데 정렬(translate)
  const applyCentered = s => {
    const dw = parseFloat(doc.style.width) || W0, h = doc.scrollHeight;
    const tx = Math.max(0, (W0 - dw * s) / 2), ty = Math.max(0, (H0 - h * s) / 2);
    doc.style.transformOrigin = "top left";
    doc.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)})`;
  };
  const clearFill = () => {
    doc.querySelectorAll(".sched-main").forEach(t => t.style.height = "");
    doc.querySelectorAll(".sched-main tr:not(.order-row)").forEach(tr => tr.style.height = "");
  };
  doc.style.transform = "none"; doc.style.transformOrigin = "top left"; doc.style.minHeight = ""; doc.style.width = W0 + "px";
  // ── 행 높이 맞춤: 줄 높이는 이미 균일(실측). 꽉 채우기면 남는 세로를 '균등하게' 늘려 채운 뒤 축소·가운데 ──
  if (equal) {
    const rows = [...doc.querySelectorAll(".sched-main tr.order-row")];
    if (fill && rows.length) {
      const each0 = parseFloat(rows[0].style.height) || rows[0].offsetHeight;
      const other = doc.scrollHeight - each0 * rows.length;
      const each = Math.max(each0, Math.floor((H0 - other) / rows.length));   // 내용보다 작아지진 않게, 남으면 균등 확대
      rows.forEach(r => r.style.height = each + "px");
    }
    applyCentered(Math.min(1, H0 / doc.scrollHeight) * 0.998);
    return;
  }
  clearFill();
  let h = doc.scrollHeight;
  // 꽉 채우기 아님 → 원래 크기로 A4에 맞춰 축소만(가로 폭 그대로), 가운데 정렬
  if (!fill) { applyCentered(Math.min(1, H0 / h) * 0.998); return; }
  if (h <= H0) {
    doc.style.minHeight = H0 + "px";
    doc.querySelectorAll(".sched-main").forEach(t => t.style.height = "100%");
    doc.querySelectorAll(".sched-main tr:not(.order-row)").forEach(tr => tr.style.height = "0");
    if (doc.scrollHeight > H0 + 1) { doc.style.minHeight = ""; clearFill(); applyCentered(H0 / doc.scrollHeight * 0.996); return; }
    applyCentered(1); return;
  }
  // 넘침 → (높이/폭) 비율을 A4에 맞추도록 폭 조절 후 축소
  let W = W0;
  for (let k = 0; k < 7; k++) {
    doc.style.width = Math.round(W) + "px"; h = doc.scrollHeight;
    const ratio = h / W;
    if (Math.abs(ratio - TARGET) <= 0.008) break;
    W = Math.max(W0, Math.min(W0 * 4, W * (ratio / TARGET)));
  }
  doc.style.width = Math.round(W) + "px";
  doc.style.minHeight = Math.round(W * TARGET) + "px";
  doc.querySelectorAll(".sched-main").forEach(t => t.style.height = "100%");
  doc.querySelectorAll(".sched-main tr:not(.order-row)").forEach(tr => tr.style.height = "0");
  h = doc.scrollHeight;
  applyCentered(Math.min(1, W0 / W, H0 / h) * 0.998);
}
// 여러 시간에 걸친 제품(rowspan) — 브라우저는 걸친 셀의 높이를 첫 행에 몰아주므로(첫 행만 커짐),
// 걸친 셀의 내용 높이를 행 수로 나눠 각 행의 최소 높이로 주어 균등하게 커지게 한다. (생산 스케줄)
function _schedEvenSpans(host) {
  if (!host || SCHED.kind !== "prod") return;
  const rows = [...host.querySelectorAll(".sched-main tr.order-row")]; if (!rows.length) return;
  rows.forEach(tr => { tr.style.height = ""; });
  const need = new Map();   // 행 index → 필요한 최소 높이(px)
  host.querySelectorAll(".sched-main td[rowspan]").forEach(td => {
    const n = +td.getAttribute("rowspan") || 1; if (n < 2) return;
    const i0 = rows.indexOf(td.parentElement); if (i0 < 0) return;
    const h = [...td.children].reduce((a, c) => a + c.offsetHeight, 0) + 14;   // 내용 높이 + 패딩 여유
    const per = Math.ceil(h / n);
    for (let i = i0; i < i0 + n && i < rows.length; i++) need.set(i, Math.max(need.get(i) || 0, per));
  });
  need.forEach((px, i) => { rows[i].style.height = px + "px"; });
}
// 행 높이 맞춤 — A4 폭에서 각 발주량 줄의 실제 높이를 재서 '가장 높은 줄'에 모두 맞춘다(진짜 균일). 이후 _fitSchedPage가 축소.
function _schedEqualizeRows(doc) {
  if (!doc) return;
  doc.dataset.rowsEqual = "1";
  doc.style.width = SCHED_A4.w + "px";   // 인쇄와 같은 폭에서 측정(줄바꿈 동일)
  const rows = [...doc.querySelectorAll(".sched-main tr.order-row")];
  if (rows.length < 2) return;
  rows.forEach(r => { r.style.height = ""; });
  const maxH = Math.max(...rows.map(r => r.offsetHeight));
  if (maxH > 0) rows.forEach(r => { r.style.height = maxH + "px"; });
}
function renderSchedDoc() {
  const host = $("schedDoc"); if (!host || !SCHED.data) return;
  _schedWarnRender();   // 출고 수량 감소로 생산 초과된 제품 경고
  const SH = SCHED_A4_SHEET;
  const avail = Math.max(320, host.clientWidth - 22);
  // 제품명·거래처 자동완성 목록(편집칸에서 사용) — 스케일 밖에 둔다
  const dl = `<datalist id="schedProdDl">${(M.product || []).map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>`
    + `<datalist id="schedPartnerDl">${(M.partner || []).filter(p => p.status !== "중지" && (p.type || "").includes("판매")).map(p => `<option value="${esc(p.name)}">`).join("")}</datalist>`;
  // ── 편집 모드: A4 한 장에 욱여넣어 축소하지 않고, '편하게 큰 크기'로 두고 길어지면 세로 스크롤 ──
  //    (항목을 아무리 추가해도 칸 크기가 작아지지 않아 입력이 편함. 완료하면 아래 미리보기 분기로 A4에 맞춰 보여줌)
  if (SCHED.editMode) {
    const z = Math.min(1, avail / SH.w);   // 패널 폭에 맞춤(축소만, 확대는 안 함) — 넓은 화면이면 실제 크기
    host.style.overflow = "auto"; host.style.height = "auto"; host.style.maxHeight = "calc(100vh - 300px)";
    host.innerHTML = dl + `<div style="zoom:${z.toFixed(4)}; width:${SH.w}px; margin:0 auto;">
      <div style="background:#fff; box-sizing:border-box; padding:${SCHED_A4_PAD}px; box-shadow:0 1px 6px rgba(0,0,0,.15);">
        <div style="width:${SCHED_A4.w}px;">${buildScheduleDocEdit(SCHED.data, SCHED.week)}</div></div></div>`;
    _schedEvenSpans(host);   // 여러 시간에 걸친 제품은 행 높이를 균등 분배
    _schedPickRefresh();   // 표가 바뀌면(추가·삭제·이동) 담기 팝업의 '담김' 표시도 갱신
    return;
  }
  // ── 미리보기(완료) 모드: A4 한 장에 맞춰 축소 + 가운데 정렬 (실제 인쇄본과 동일) ──
  host.style.overflow = "visible"; host.style.height = ""; host.style.maxHeight = "";
  const outer = Math.min(1, avail / SH.w);
  const inner = buildScheduleDoc(SCHED.data, SCHED.week);
  const sheet = `<div style="width:${SH.w}px; height:${SH.h}px; background:#fff; box-sizing:border-box; padding:${SCHED_A4_PAD}px; overflow:hidden;">
    <div style="width:${SCHED_A4.w}px; height:${SCHED_A4.h}px; overflow:hidden;">${inner}</div></div>`;
  host.innerHTML = dl + `<div style="width:${Math.round(SH.w * outer)}px; height:${Math.round(SH.h * outer)}px; margin:0 auto; overflow:hidden; box-shadow:0 1px 6px rgba(0,0,0,.15);">
    <div style="width:${SH.w}px; height:${SH.h}px; transform-origin:top left; transform:scale(${outer.toFixed(4)});">${sheet}</div></div>`;
  host.style.height = Math.round(SH.h * outer + 8) + "px";
  const docEl = host.querySelector(".sched-doc");
  docEl.dataset.fill = SCHED.data.fillPage === false ? "0" : "1";   // 페이지 꽉 채우기 여부
  _schedEvenSpans(host);   // 여러 시간에 걸친 제품은 행 높이를 균등 분배
  if (SCHED.data.rowsEqual) _schedEqualizeRows(docEl);   // 줄 높이 균일 맞춤(실측)
  _fitSchedPage(docEl);
}
async function saveSchedule() {
  if (!SCHED.data) return false;
  try {
    await api(_schedBase(), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ week_start: SCHED.week, data: SCHED.data }) });
    toast((SCHED.kind === "prod" ? "생산" : "출고") + " 스케줄이 저장되었습니다");
    await loadSchedule(SCHED.week);   // 재로딩 시 SCHED.dirty = false
    loadSchedToday();                 // 사이드바 '수정' 배지 갱신
    return true;
  } catch (e) { return false; /* api 토스트 */ }
}
// 편집/미리보기 버튼·안내문·＋제품군 버튼을 현재 editMode에 맞춰 갱신
function _schedSyncEditUI() {
  const b = $("schedEditToggle"); if (b) b.textContent = SCHED.editMode ? "✔ 편집 완료" : "✏️ 편집";
  ["schedAddGroup", "schedColEqual", "schedRowEqual", "schedFillPage"].forEach(id => { const el = $(id); if (el) el.style.display = SCHED.editMode ? "" : "none"; });
  { const rb = $("schedRowEqual"); if (rb) rb.textContent = (SCHED.data && SCHED.data.rowsEqual) ? "↕ 행 높이 자동" : "↕ 행 높이 맞춤"; }
  { const fb = $("schedFillPage"); if (fb) fb.textContent = (SCHED.data && SCHED.data.fillPage === false) ? "⛶ 꽉 채우기" : "🎯 원래 크기"; }
  const hdr = $("schedDocHdr"); if (hdr) hdr.innerHTML = SCHED.editMode
    ? '📝 편집 중 <span class="auto" style="font-weight:400;">— 각 칸을 클릭해 입력하세요. 엑셀 표를 복사해 칸에 <b>Ctrl+V</b>로 붙여넣을 수 있습니다. 마치면 <b>✔ 편집 완료</b>를 누르세요.</span>'
    : '📄 미리보기 <span class="auto" style="font-weight:400;">— 실제 인쇄·전체화면에 이 모양으로 출력됩니다. 수정하려면 위 <b>✏️ 편집</b> 버튼을 누르세요.</span>';
}
// ── 엑셀(CSV) 내보내기/불러오기 — 열: 제품군·출고일·제품명·수량·개입·박스·소비기한·예정·거래처·비고 ──
const _SCHED_CSV_HEAD = ["제품군", "출고일", "제품명", "수량", "개입", "박스", "소비기한", "예정소비기한", "거래처", "비고"];
function _csvCell(v) { v = v == null ? "" : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function schedExportCsv() {
  const d = SCHED.data; if (!d) return;
  const lines = [_SCHED_CSV_HEAD.join(",")];
  (d.groups || []).forEach(g => {
    const real = (g.items || []).filter(it => !it.spacer);   // 빈 칸(공백)은 엑셀에 내보내지 않음
    const its = real.length ? real : [{}];
    its.forEach(it => lines.push([g.name, g.shipDate, it.label, it.qty, it.pack, it.boxes, it.expiry, it.expiry2, (it.partner || g.partner || ""), it.memo].map(_csvCell).join(",")));
  });
  const csv = "﻿" + lines.join("\r\n");   // BOM → 엑셀에서 한글 안 깨짐
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  a.download = `주간스케줄_${SCHED.week || "sched"}.csv`;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  toast("엑셀(CSV)로 내보냈습니다");
}
// 단순 CSV 파서(따옴표·쉼표·개행). 쉼표 없고 탭만 있으면 TSV로 인식.
function _parseDelimited(text) {
  text = text.replace(/^﻿/, "");
  const nl = text.indexOf("\n"); const firstLine = nl < 0 ? text : text.slice(0, nl);
  const delim = (firstLine.indexOf(",") < 0 && firstLine.indexOf("\t") >= 0) ? "\t" : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c === "\r") { /* skip */ }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ""));
}
function schedImportCsv(text) {
  if (!SCHED.data) return;
  let rows = _parseDelimited(text);
  if (!rows.length) { toast("불러올 내용이 없습니다"); return; }
  const h0 = (rows[0] || []).map(s => String(s).trim());
  if (h0.includes("제품군") || h0.includes("제품명") || h0.includes("품목")) rows = rows.slice(1);
  if (!rows.length) { toast("데이터 행이 없습니다 (헤더만 있음)"); return; }
  const groups = [], idx = {};
  rows.forEach(r => {
    const [gname, ship, label, qty, pack, boxes, exp, exp2, partner, memo] = r.map(x => (x == null ? "" : String(x).trim()));
    const key = gname || "(제품군 없음)";
    if (!(key in idx)) { idx[key] = groups.length; groups.push({ name: gname, shipDate: ship || "", partner: "", memo: "", items: [] }); }
    const g = groups[idx[key]]; if (ship && !g.shipDate) g.shipDate = ship;
    if (partner && !g.partner) g.partner = partner;   // 열 공통 거래처 = 첫 행 값(같은 값은 _schedNorm이 흡수, 다른 행만 개별로 남음)
    const it = _schedBlankItem();
    it.label = label; it.qty = (qty || "").replace(/,/g, ""); it.pack = (pack || "").replace(/,/g, "");
    it.boxes = boxes; it.boxesAuto = boxes === ""; it.expiry = exp; it.expiry2 = exp2; it.partner = partner; it.memo = memo;
    const p = (M.product || []).find(x => x.name === label); it.product_id = p ? p.id : null;
    g.items.push(it);
  });
  const totalItems = groups.reduce((a, g) => a + g.items.length, 0);
  if (!confirm(`불러온 데이터로 이번 주 스케줄을 덮어쓸까요?\n제품군 ${groups.length}개 · 항목 ${totalItems}개\n(저장 전이라 되돌릴 수 없습니다)`)) return;
  SCHED.data.groups = groups;
  _schedNorm(SCHED.data, SCHED.week);
  SCHED.editMode = true;   // 불러오면 바로 확인·수정하도록 편집 모드
  SCHED.saved = "엑셀 불러옴 — 수정 후 💾 저장하세요 (아직 저장 안 됨)"; SCHED.dirty = true;
  renderSchedule();
  toast(`엑셀에서 제품군 ${groups.length}개·항목 ${totalItems}개를 불러왔습니다`);
}
function schedPrint(dataArg, weekArg) {
  // dataArg가 스케줄 객체(groups 보유)일 때만 사용 — 버튼 onclick의 이벤트 객체가 들어와도 무시
  const data = (dataArg && dataArg.groups) ? dataArg : SCHED.data;
  const week = (typeof weekArg === "string" && weekArg) ? weekArg : SCHED.week;
  if (!data) return;
  // 미리보기와 '완전히 같은' A4 용지(1122×793, 여백 30px=8mm 포함)를 그대로 인쇄한다.
  // @page margin:0 이라 용지 전체가 한 페이지에 1:1 매핑 → 좌우/상하 꽉 참, 미리보기=인쇄.
  const box = document.createElement("div");
  box.style.cssText = `position:fixed; left:-10000px; top:0;`;
  box.innerHTML = _schedSheetHtml(data, week);
  document.body.appendChild(box);
  const _pdoc = box.querySelector(".sched-doc");
  _pdoc.dataset.fill = data.fillPage === false ? "0" : "1";
  if (data.rowsEqual) _schedEqualizeRows(_pdoc);
  _fitSchedPage(_pdoc);
  box.style.left = ""; box.style.top = ""; box.style.position = "";   // 인쇄 영역에선 일반 배치
  $("poPrintArea").innerHTML = "";
  $("poPrintArea").appendChild(box);
  const st = document.createElement("style"); st.id = "schedPageStyle";
  st.textContent = `@page{size:A4 landscape; margin:0;} @media print{ #poPrintArea{padding:0 !important;} }`;
  document.head.appendChild(st);
  document.body.classList.add("po-print");
  const done = () => { document.body.classList.remove("po-print"); st.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}
function schedFullscreen() {
  const w = window.open(location.pathname + "#schedfull=" + encodeURIComponent(SCHED.week), "_blank");
  if (!w) toast("팝업이 차단되었습니다 — 브라우저에서 이 사이트의 팝업을 허용해주세요");
}
// 새 창(#schedfull=주)에서 부팅되면 앱 UI 위에 전체화면 표시 오버레이를 띄우고 10초마다 자동 새로고침
let _schedLocked = false;
async function schedEnterFullMode(week) {
  document.title = "주간 스케줄 · 현장 표시";
  window._schedFullWeek = week;
  let ov = $("schedFullOv");
  if (!ov) { ov = document.createElement("div"); ov.id = "schedFullOv";
    ov.style.cssText = "position:fixed; inset:0; background:#2b2b2b; z-index:99998; overflow:auto; padding:12px;";
    document.body.appendChild(ov); }
  const load = async () => {
    let d;
    try { const r = await api(_schedBase() + "?week=" + week); d = _schedNorm((r.data && Object.keys(r.data).length) ? r.data : _schedBlank(week), week); }
    catch (e) { d = _schedNorm(_schedBlank(week), week); }
    window._schedFullData = d;
    const barH = _schedLocked ? 4 : 56;
    const SH = SCHED_A4_SHEET;
    const availW = Math.max(320, ov.clientWidth - 24), availH = Math.max(240, ov.clientHeight - barH);
    const sc = Math.min(availW / SH.w, availH / SH.h);
    const now = new Date().toLocaleTimeString("ko-KR");
    const bar = _schedLocked
      ? `<div style="position:fixed; top:6px; right:10px; z-index:5;"><button id="schedUnlock" title="잠금 해제(비밀번호)" style="border:1px solid #555; background:rgba(0,0,0,.35); color:#fff; border-radius:8px; padding:5px 10px; cursor:pointer; font-size:13px;">🔒</button></div>`
      : `<div style="display:flex; justify-content:flex-end; align-items:center; gap:8px; margin-bottom:10px;">
          <span style="color:#ccc; font-size:12px;">🔄 10초마다 자동 새로고침 · ${now}</span>
          <button id="schedFsPrint" style="border:1px solid #888; background:#fff; border-radius:7px; padding:5px 12px; cursor:pointer;">🖨 인쇄</button>
          <button id="schedFsBtn" style="border:1px solid #000; background:#111; color:#fff; border-radius:7px; padding:5px 12px; cursor:pointer;">⛶ 전체화면</button>
          <button id="schedFsLock" title="화면 잠금 — 해제하려면 비밀번호가 필요합니다" style="border:1px solid #b8860b; background:#fff8e1; border-radius:7px; padding:5px 12px; cursor:pointer;">🔒 잠금</button>
          <button id="schedFsClose" style="border:1px solid #888; background:#fff; border-radius:7px; padding:5px 12px; cursor:pointer;">닫기</button>
        </div>`;
    ov.innerHTML = bar + `<div style="width:${Math.round(SH.w * sc)}px; height:${Math.round(SH.h * sc)}px; margin:0 auto; overflow:hidden; box-shadow:0 6px 24px rgba(0,0,0,.5);">
        <div style="width:${SH.w}px; height:${SH.h}px; transform-origin:top left; transform:scale(${sc.toFixed(4)});">
          ${_schedSheetHtml(d, week)}</div></div>`;
    const _fdoc = ov.querySelector(".sched-doc");
    _fdoc.dataset.fill = d.fillPage === false ? "0" : "1";
    if (d.rowsEqual) _schedEqualizeRows(_fdoc);
    _fitSchedPage(_fdoc);
    if (_schedLocked) {
      $("schedUnlock").onclick = ev => { ev.stopPropagation(); _schedUnlockPrompt(); };
    } else {
      $("schedFsBtn").onclick = () => { const el = document.documentElement;
        (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()).catch(() => {}); };
      $("schedFsPrint").onclick = () => schedPrint(window._schedFullData, week);
      $("schedFsLock").onclick = _schedDoLock;
      $("schedFsClose").onclick = () => { if (window._schedFullT) clearInterval(window._schedFullT); location.hash = ""; try { window.close(); } catch (e) {} ov.remove(); };
    }
  };
  window._schedFullReload = load;
  await load();
  if (window._schedFullT) clearInterval(window._schedFullT);
  window._schedFullT = setInterval(() => { if (!document.getElementById("schedUnlockBox")) load(); }, 10000);
}
// 잠금: 전체화면 진입 + 잠금 상태. ESC로 브라우저 전체화면이 풀려도 오버레이가 화면을 계속 덮고,
//       아무 곳이나 누르면 다시 전체화면으로 들어가 현장 화면을 유지한다. 해제는 비밀번호 필요.
function _schedDoLock() {
  _schedLocked = true;
  document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
  document.addEventListener("keydown", _schedLockKey, true);
  document.addEventListener("click", _schedLockClick, true);
  if (window._schedFullReload) window._schedFullReload();
}
function _schedLockKey(e) { if (_schedLocked) { e.preventDefault(); e.stopPropagation(); } }
function _schedLockClick(e) {
  if (!_schedLocked) return;
  if (e.target.closest("#schedUnlock, #schedUnlockBox")) return;   // 잠금해제 UI는 통과
  if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
}
function _schedUnlockPrompt() {
  if (document.getElementById("schedUnlockBox")) return;
  const box = document.createElement("div");
  box.id = "schedUnlockBox";
  box.style.cssText = "position:fixed; inset:0; z-index:100000; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center;";
  box.innerHTML = `<div style="background:#fff; border-radius:12px; padding:22px 24px; width:320px; box-shadow:0 10px 40px rgba(0,0,0,.4);">
      <div style="font-weight:800; font-size:15px; margin-bottom:10px;">🔒 화면 잠금 해제</div>
      <div style="font-size:12px; color:#666; margin-bottom:10px;">로그인 비밀번호를 입력하세요.</div>
      <input id="schedUnlockPw" type="password" autocomplete="off" style="width:100%; padding:8px 10px; border:1px solid #ccc; border-radius:8px; font-size:14px;">
      <div id="schedUnlockErr" style="color:var(--crit,#c0392b); font-size:12px; height:16px; margin:4px 2px;"></div>
      <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:6px;">
        <button id="schedUnlockCancel" style="border:1px solid #999; background:#fff; border-radius:8px; padding:7px 14px; cursor:pointer;">취소</button>
        <button id="schedUnlockOk" style="border:1px solid #111; background:#111; color:#fff; border-radius:8px; padding:7px 14px; cursor:pointer;">해제</button>
      </div></div>`;
  document.body.appendChild(box);
  const pw = box.querySelector("#schedUnlockPw"); pw.focus();
  const close = () => box.remove();
  const tryUnlock = async () => {
    try {
      const r = await api("/api/verify-pw", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw.value }) });
      if (r && r.ok) {
        _schedLocked = false;
        document.removeEventListener("keydown", _schedLockKey, true);
        document.removeEventListener("click", _schedLockClick, true);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        close();
        if (window._schedFullReload) window._schedFullReload();
      } else { box.querySelector("#schedUnlockErr").textContent = "비밀번호가 올바르지 않습니다"; pw.select(); }
    } catch (e) { box.querySelector("#schedUnlockErr").textContent = "확인 중 오류가 발생했습니다"; }
  };
  box.querySelector("#schedUnlockOk").onclick = tryUnlock;
  box.querySelector("#schedUnlockCancel").onclick = close;
  pw.addEventListener("keydown", e => { if (e.key === "Enter") tryUnlock(); if (e.key === "Escape") close(); e.stopPropagation(); });
}
// 스케줄 화면 버튼 배선 (모듈 로드 시)
(function wireSchedule() {
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  // 주 이동 전 저장 안 한 변경이 있으면 확인 (저장/버림/취소)
  on("schedPrev", () => _schedGuard(() => loadSchedule(_schedAddDays(SCHED.week, -7))));
  on("schedNext", () => _schedGuard(() => loadSchedule(_schedAddDays(SCHED.week, 7))));
  on("schedThis", () => _schedGuard(() => loadSchedule(todayISO())));
  on("schedLoadPrev", schedLoadPrev);
  // 표시 설정(글자 크기·색·요소별) 변경도 '저장 안 됨'으로 표시 — 한 번만 배선
  { const ss = $("schedStyle"); if (ss) { ss.addEventListener("input", () => { SCHED.dirty = true; }); ss.addEventListener("change", () => { SCHED.dirty = true; }); } }
  on("schedAddGroup", () => {
    if (!SCHED.data) return;
    // 새 제품군의 첫 항목 개입수는 직전 제품군을 따라간다 (예: 45개입 통일)
    const gs = SCHED.data.groups, prevPack = gs.length ? ((gs[gs.length - 1].items[0] || {}).pack || "") : "";
    const it = _schedBlankItem(); it.pack = prevPack;
    gs.push({ name: "", shipDate: "", partner: "", memo: "", items: [it] });
    renderSchedDoc();
  });
  on("schedSave", saveSchedule);
  on("schedPrintBtn", () => schedPrint());
  on("schedPdf", () => { toast("인쇄 창에서 대상을 'PDF로 저장'으로 선택하세요"); setTimeout(schedPrint, 400); });
  on("schedFull", schedFullscreen);
  const dd = $("schedDate"); if (dd) dd.addEventListener("change", e => {
    const v = e.target.value; if (!v) return;
    _schedGuard(() => loadSchedule(v), () => { dd.value = SCHED.week; });   // 취소 시 날짜칸을 현재 주로 되돌림
  });
  on("schedEditToggle", () => { SCHED.editMode = !SCHED.editMode; _schedSyncEditUI(); renderSchedDoc(); });
  on("schedColEqual", () => {
    if (!SCHED.data) return;
    SCHED.data.groups.forEach(g => { g.w = 1; });
    renderSchedDoc(); toast("모든 열 폭을 똑같이 맞췄습니다");
  });
  on("schedRowEqual", () => {
    if (!SCHED.data) return;
    SCHED.data.rowsEqual = !SCHED.data.rowsEqual;
    _schedSyncEditUI(); renderSchedDoc();
    toast(SCHED.data.rowsEqual ? "모든 줄 높이를 똑같이 맞췄습니다" : "줄 높이를 내용에 맞춰 자동으로 되돌렸습니다");
  });
  on("schedFillPage", () => {
    if (!SCHED.data) return;
    SCHED.data.fillPage = SCHED.data.fillPage === false ? true : false;
    _schedSyncEditUI(); renderSchedDoc();
    toast(SCHED.data.fillPage ? "A4 한 장을 꽉 채웁니다" : "원래 크기로(가운데 정렬) 돌아갑니다");
  });
  on("schedExport", schedExportCsv);
  on("schedImport", () => { const f = $("schedImportFile"); if (f) f.click(); });
  const impf = $("schedImportFile");
  if (impf) impf.addEventListener("change", e => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const rd = new FileReader(); rd.onload = () => { schedImportCsv(String(rd.result || "")); e.target.value = ""; }; rd.readAsText(file, "utf-8");
  });
  // 편집=미리보기: 모든 편집 이벤트를 미리보기(#schedDoc)에서 받는다 (편집 모드에서만 입력칸이 있음)
  const del = $("schedDoc");
  if (del) { del.addEventListener("input", _schedFieldUpdate); del.addEventListener("change", _schedFieldUpdate); del.addEventListener("click", _schedClick); del.addEventListener("paste", _schedPaste); }
})();
window.addEventListener("load", () => {
  const m = (location.hash || "").match(/#schedfull=([^&]+)/);
  if (m) setTimeout(() => schedEnterFullMode(decodeURIComponent(m[1])), 700);
});

(async function boot() {
  const t = new Date();
  $("todayLbl").textContent = `${todayISO()} (${DOW[t.getDay()]})`;
  const r = await fetch("/api/me");
  if (r.status === 401) { let m=""; try{m=(await r.json()).detail}catch(e){} showLogin(typeof m==="string"?m:""); return; }
  const me = await r.json();
  // 전체화면(현장 표시) 창은 앱 UI/비밀번호 안내 없이 스케줄만 띄운다 (load 리스너가 schedEnterFullMode 호출)
  if ((location.hash || "").startsWith("#schedfull")) { window.ME = me; return; }
  await startApp(me);
})();

// 기준정보 부재료 폼 — 🪵 파렛트 / 📦 빵상자 체크는 둘 중 하나만 (is_pallet = 1 / 2, 둘 다 해제 = 0)
document.addEventListener("change", e => {
  const c = e.target.closest && e.target.closest("[data-ctr]"); if (!c) return;
  const box = c.closest(".fld"); if (!box) return;
  box.querySelectorAll("[data-ctr]").forEach(x => { if (x !== c) x.checked = false; });
  const h = box.querySelector('[data-mf="is_pallet"]'); if (h) h.value = c.checked ? c.dataset.ctr : "0";
});

// 생산 현황 인원 칸 — 업무별 인원 내역 (예: 배합사 3 · OP 2)
function staffRoleTxt(r) {
  let a = []; try { a = JSON.parse(r.roles || "[]"); } catch (e) { a = []; }
  a = (Array.isArray(a) ? a : []).filter(x => x && (x.role || Number(x.n) > 0));
  return a.length ? ` <span class="auto" style="font-size:11px; font-weight:500;">(${a.map(x => `${esc(x.role || "업무")} ${NF(Number(x.n) || 0)}`).join(" · ")})</span>` : "";
}

// ── 샘플 생산 — 생산 입력 › 자재 사용 '🧪 샘플 생산' 기록만 모아 보기 ──────────────
const SMP = { data: null, tab: "detail" };
function loadSamples() {
  if (!$("smFrom").value || !$("smTo").value) { const [f, t] = quickPeriod("this"); $("smFrom").value = f; $("smTo").value = t; }
  smQuery();
}
async function smQuery() {
  QPMARK.sm?.();
  let d; try { d = await api(`/api/samples?frm=${$("smFrom").value}&to=${$("smTo").value}`); } catch (e) { return; }
  SMP.data = d; renderSamples();
}
function renderSamples() {
  const d = SMP.data; if (!d) return;
  const admin = canM("mat_amt");
  const price = r => { const m = materialById(r.material_id); return m && m.unit_price > 0 ? m.unit_price : 0; };
  const amt = r => price(r) * (Number(r.qty) || 0);
  $("smProdDl").innerHTML = [...new Set(d.rows.map(r => r.product))].sort((a, b) => a.localeCompare(b, "ko")).map(x => `<option value="${esc(x)}">`).join("");
  const pq = $("smProd").value.trim();
  const list = d.rows.filter(r => !pq || r.product.includes(pq));
  const sessions = new Set(list.map(r => r.date + "|" + r.skey));
  const gq = (q, unit) => unitFactor(unit, "g") === 1000 ? [Math.round((Number(q) || 0) * 1e6) / 1e3, isLiter(unit) ? "ml" : "g"] : [Math.round((Number(q) || 0) * 1000) / 1000, unit];   // kg → g 표시
  const total = list.reduce((a, r) => a + amt(r), 0);
  const miss = list.filter(r => !price(r)).length;
  $("smSummary").innerHTML = `기간 ${esc(d.from)} ~ ${esc(d.to)}${pq ? ` · 제품 '${esc(pq)}'` : ""} · 샘플 <span style="color:#1f5fd6">${NF(sessions.size)}건</span> (${NF(new Set(list.map(r => r.date)).size)}일 · 제품 ${NF(new Set(list.map(r => r.skey)).size)}종) · 자재 ${NF(list.length)}줄`
    + (admin ? ` · 자재비 <b>₩${NF(Math.round(total))}</b>${miss ? ` <span class="auto" style="font-weight:500;">(단가 미입력 ${miss}줄 제외)</span>` : ""}` : "");
  const empty = n => `<tr><td colspan="${n}" class="auto" style="padding:16px; text-align:center;">조건에 맞는 샘플 기록이 없습니다 — 생산 입력 › 자재 사용의 '🧪 샘플 생산'에서 입력합니다</td></tr>`;
  const kc = r => r.kind ? `<span class="kchip kchip-${r.kind}">${kindKo(r.kind)}</span> ` : "";
  if (SMP.tab === "detail") {
    $("smHead").innerHTML = `<tr><th>일자</th><th>샘플 제품</th><th>자재</th><th class="r">사용량</th><th>단위</th>${admin ? '<th class="r">금액(원)</th>' : ""}</tr>`;
    let prev = "";
    const groups = {}; list.forEach(r => { const k = r.date + "|" + r.skey; (groups[k] = groups[k] || []).push(r); });
    $("smBody").innerHTML = Object.values(groups).map(rs => {
      const g = rs[0], first = g.date !== prev; prev = g.date;
      const gsum = rs.reduce((a, r) => a + amt(r), 0);
      return rs.map((r, i) => `<tr${i === 0 ? ` style="border-top:${first ? 2 : 1}px solid var(--line);"` : ""}>
        <td style="white-space:nowrap;">${i === 0 ? `<button class="uselink num" data-smday="${esc(r.date)}" title="클릭하면 이 날짜의 생산 입력으로 이동합니다"${first ? "" : ' style="color:var(--faint);"'}>${esc(r.date)} (${dowOf(r.date)})</button>` : ""}</td>
        <td>${i === 0 ? `<b>${esc(r.product)}</b>` : ""}</td>
        <td>${kc(r)}${esc(r.material)}</td><td class="r">${NF(gq(r.qty, r.unit)[0])}</td><td class="auto">${esc(gq(r.qty, r.unit)[1])}</td>
        ${admin ? `<td class="r">${price(r) ? NF(Math.round(amt(r))) : '<span class="auto">단가 미입력</span>'}</td>` : ""}</tr>`).join("")
        + (admin && rs.length > 1 ? `<tr><td></td><td></td><td class="auto" colspan="3" style="text-align:right; font-size:12px;">${esc(g.product)} 샘플 자재비</td><td class="r" style="font-weight:700;">${NF(Math.round(gsum))}</td></tr>` : "");
    }).join("") + (list.length && admin ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="5">합계 ${NF(sessions.size)}건</td><td class="r">${NF(Math.round(total))}</td></tr>` : "") || empty(admin ? 6 : 5);
  } else if (SMP.tab === "product") {
    $("smHead").innerHTML = `<tr><th>샘플 제품</th><th class="r">샘플 횟수</th><th>샘플 날짜</th><th class="r">자재 종류</th>${admin ? '<th class="r">자재비(원)</th>' : ""}</tr>`;
    const by = {}; list.forEach(r => { const g = by[r.skey] = by[r.skey] || { name: r.product, dates: new Set(), mats: new Set(), amt: 0 }; g.dates.add(r.date); g.mats.add(r.material_id); g.amt += amt(r); });
    const rows = Object.entries(by).sort((a, b) => b[1].dates.size - a[1].dates.size || a[1].name.localeCompare(b[1].name, "ko"));
    $("smBody").innerHTML = rows.map(([pid, g]) => `<tr><td><button class="uselink" data-smpick="${esc(g.name)}" title="이 제품만 일자별로 보기"><b>${esc(g.name)}</b></button></td>
      <td class="r">${NF(g.dates.size)}</td><td class="auto" style="white-space:normal;">${[...g.dates].sort().map(x => x.slice(5)).join(", ")}</td><td class="r">${NF(g.mats.size)}</td>
      ${admin ? `<td class="r">${NF(Math.round(g.amt))}</td>` : ""}</tr>`).join("")
      + (rows.length && admin ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="4">합계</td><td class="r">${NF(Math.round(total))}</td></tr>` : "") || empty(admin ? 5 : 4);
  } else {
    $("smHead").innerHTML = `<tr><th>자재</th><th class="r">총 사용량</th><th>단위</th><th class="r">사용 횟수</th>${admin ? '<th class="r">금액(원)</th>' : ""}</tr>`;
    const by = {}; list.forEach(r => { const g = by[r.material_id] = by[r.material_id] || { r, qty: 0, n: 0, amt: 0 }; g.qty += Number(r.qty) || 0; g.n++; g.amt += amt(r); });
    const rows = Object.values(by).sort((a, b) => (a.r.kind === "raw" ? 0 : 1) - (b.r.kind === "raw" ? 0 : 1) || b.amt - a.amt || a.r.material.localeCompare(b.r.material, "ko"));
    $("smBody").innerHTML = rows.map(g => `<tr><td>${kc(g.r)}${esc(g.r.material)}</td><td class="r">${NF(gq(g.qty, g.r.unit)[0])}</td><td class="auto">${esc(gq(g.qty, g.r.unit)[1])}</td><td class="r">${NF(g.n)}</td>
      ${admin ? `<td class="r">${price(g.r) ? NF(Math.round(g.amt)) : '<span class="auto">단가 미입력</span>'}</td>` : ""}</tr>`).join("")
      + (rows.length && admin ? `<tr style="background:var(--bg); font-weight:800;"><td colspan="4">합계</td><td class="r">${NF(Math.round(total))}</td></tr>` : "") || empty(admin ? 5 : 4);
  }
}
$("smTabs").addEventListener("click", e => {
  const b = e.target.closest("[data-smtab]"); if (!b) return;
  SMP.tab = b.dataset.smtab; [...$("smTabs").children].forEach(x => x.classList.toggle("on", x === b)); renderSamples();
});
$("smLoad").onclick = smQuery;
["input", "change"].forEach(ev => $("smProd").addEventListener(ev, renderSamples));
$("smClear").onclick = () => { $("smProd").value = ""; renderSamples(); };
$("smCsv").onclick = () => tableToCsv($("smHead"), $("smBody"), csvName("샘플생산_" + SMP.tab, todayISO()));
$("smBody").addEventListener("click", e => {
  const day = e.target.closest("[data-smday]");
  if (day) { gotoEntryProd(day.dataset.smday); return; }
  const p = e.target.closest("[data-smpick]");
  if (p) { $("smProd").value = p.dataset.smpick; SMP.tab = "detail"; [...$("smTabs").children].forEach(x => x.classList.toggle("on", x.dataset.smtab === "detail")); renderSamples(); }
});
function gotoEntryProd(date) {
  entryNavBtn("prod").click();
  entryCal.ym = date.slice(0, 7); entryCal.sel = date; entryCal.render(); loadDay(date);
}
