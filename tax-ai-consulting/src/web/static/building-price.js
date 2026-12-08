/**
 * 건물 기준시가 계산기 화면 (building-price.html)
 *
 * 계산은 src/core/building-standard-price.js 가 맡고, 이 파일은
 *   1) 입력 폼(필지·평가대상 부분을 행으로 추가/삭제) 그리기
 *   2) 입력값을 모아 엔진 호출
 *   3) 결과 표와 산식 팝업 그리기
 * 만 한다.
 */

import {
  calcBuildingStandardPrice, calcMechanicalParking, getNotice, BSP_YEARS, BSP_YEAR,
} from '../../core/building-standard-price.js';
import { won, fmt, bindMoneyInputs, moneyVal, initFxDialog, bindFxButtons } from './notice-ui.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const num = (v) => Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0;
const idx = (n) => (n / 100).toFixed(2);                       // 지수 115 → "1.15"
// 조정률: 1.2 → "1.20", 0.252 처럼 소수 셋째 자리 이상이면 그대로
const adjText = (r) => (String(r).length > r.toFixed(2).length ? String(r) : r.toFixed(2));
const rate4 = (r) => (Math.round(r * 1e4) / 1e4).toFixed(4);   // 잔가율 0.694 → "0.6940"
const showFx = initFxDialog();
let fxMap = {};

// ── 적용 연도 ────────────────────────────────────────────────
// N = 지금 선택한 연도의 고시 한 벌(기준액·구조·용도·위치지수·조정률 표). 연도를 바꾸면 applyYear() 가 새로 넣는다.
let N = getNotice(BSP_YEAR);
const is2026 = () => N.year === BSP_YEAR;
const book = (pages) => (is2026() ? ` (책 ${pages}쪽)` : '');   // 책 쪽수는 2026년 해설 본문 기준이라 그 해에만 붙인다

// ── select 옵션 HTML (연도마다 다르므로 함수로 만든다) ─────────
const GROUP_ROMAN = { 1: 'Ⅰ', 2: 'Ⅱ', 3: 'Ⅲ', 4: 'Ⅳ' };
const short = (t, n = 64) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const structOptions = () => N.structures.map((s) =>
  `<option value="${s.key}">${esc(s.name)} — ${s.index} · ${GROUP_ROMAN[s.group]}그룹</option>`).join('');

// 용도는 수십 개라 「주거시설·숙박시설…」 묶음(optgroup)으로 나눠 보여 준다.
// 과거 연도는 고시 원문이 길어 목록에는 앞부분만 보이고, 고르면 아래에 전체 설명이 나온다.
const useOptions = () => {
  const cats = [];
  for (const u of N.uses) {
    let c = cats.find((x) => x.cat === u.cat);
    if (!c) cats.push(c = { cat: u.cat, items: [] });
    c.items.push(u);
  }
  return cats.map((c) => `<optgroup label="${esc(c.cat)}">${c.items.map((u) =>
    `<option value="${u.no}" title="${esc(u.name)}">${u.no ? `${u.no}. ` : ''}${esc(short(u.name))} — ${u.index}</option>`).join('')}</optgroup>`).join('');
};

const adjOptions = (nos, noneLabel = '해당 없음') => {
  const T = N.scheme.table;
  return `<option value="0">${noneLabel}</option>` + nos.map((n) =>
    `<option value="${n}">${n}. ${esc(T[n].name)}${T[n].index != null ? ` (${T[n].index})` : ''}</option>`).join('');
};
const houseKindOptions = () => `
  <option value="none">해당 없음 (기숙사 등)</option>
  <option value="detached">${N.year >= 2015 ? '단독주택 (다중·다가구 포함)' : '단독주택 (다중·다가구는 제외)'}</option>
  <option value="multi">공동주택 (아파트·연립·다세대${N.year >= 2015 ? '·도시형' : ''})</option>`;
const defaultUseNo = () => (N.uses.find((u) => u.name.startsWith('제1종')) || N.uses[0]).no;   // 근린생활시설

// ── ② 부속토지 필지 행 ─────────────────────────────────────────
function addLot(area = '', price = '') {
  const row = document.createElement('div');
  row.className = 'bp-row lot';
  row.innerHTML = `
    <div><label>토지면적 ㎡ <span style="font-weight:400">(1필지면 비워도 됨)</span></label><input class="lot-area" inputmode="decimal" value="${area}"></div>
    <div><label>㎡당 개별공시지가 (원)</label><input class="lot-price" data-kind="money" inputmode="numeric" value="${price}"><div class="money-hint"></div></div>
    <button type="button" class="btn-del lot-del">삭제</button>`;
  $('lots').appendChild(row);
  bindMoneyInputs(row);
  row.querySelector('.lot-del').addEventListener('click', () => {
    if ($('lots').children.length > 1) row.remove();
  });
}

// ── ④ 평가 대상 부분 카드 ──────────────────────────────────────
let partSeq = 0;
function addPart(init = {}) {
  partSeq += 1;
  const card = document.createElement('div');
  card.className = 'bp-part';
  card.innerHTML = `
    <div class="bp-part-head"><b class="part-title"></b><button type="button" class="btn-del part-del">이 부분 삭제</button></div>
    <div class="bp-grid">
      <div><label>이름 (선택 — 예: 1층 상가)</label><input class="p-label" value="${esc(init.label || '')}"></div>
      <div><label>면적 ㎡</label><input class="p-area" inputmode="decimal" value="${init.area ?? ''}"></div>
      <div><label>신축연도</label><input class="p-year" inputmode="numeric" value="${init.builtYear ?? ''}" placeholder="예: 1996"></div>
      <div class="wide"><label>구조 <span style="font-weight:400">(구조지수 · 내용연수 그룹)</span></label><select class="p-structure">${structOptions()}</select></div>
      <div class="wide"><label>용도 <span style="font-weight:400">(용도번호 · 용도지수)</span></label><select class="p-use">${useOptions()}</select>
        <p class="opt-note p-use-note"></p></div>
    </div>
    <details class="p-adj" open>
      <summary>상속·증여 조정 항목 (조정률 · 리모델링)</summary>
      <div class="bp-grid">
        <div class="wide"><label>Ⅰ 지붕재료 <span style="font-weight:400">(구조지수 100 미만인 구조에만 적용)</span></label>
          <select class="p-roof">${adjOptions(N.scheme.roof, '선택 안 함')}</select></div>
        <div class="p-house-wrap"><label>Ⅲ 주택 구분</label>
          <select class="p-housekind">${houseKindOptions()}</select></div>
        <div class="p-house-wrap"><label>Ⅲ 단독주택 연면적 / 공동주택 전유면적 ㎡</label>
          <input class="p-housearea" inputmode="decimal" placeholder="비우면 단독주택은 위 면적 사용"></div>
        <div class="p-hitech-wrap wide" hidden><label class="chk" style="margin-top:0"><input type="checkbox" class="p-hitech"> Ⅲ 첨단기능아파트 <span class="p-hitech-idx"></span></label></div>
        <div class="wide"><label>Ⅳ 층·부속시설 <span style="font-weight:400">(여러 개 해당하면 가장 낮은 지수 하나)</span></label>
          <select class="p-iv">${adjOptions(N.scheme.iv)}</select></div>
        <div><label>Ⅴ 일부 개축 (개축 부분만)</label><select class="p-v">${adjOptions(N.scheme.v)}</select></div>
        <div><label>Ⅵ 무벽건물 (납세자 입증)</label><select class="p-vi">${adjOptions(N.scheme.vi)}</select></div>
        <div class="wide"><label>Ⅶ 구조안전진단·철거대상·훼손 <span style="font-weight:400">(관계기관 신고 + 납세자 입증)</span></label>
          <select class="p-vii">${adjOptions(N.scheme.vii)}</select></div>
        <div class="p-damage-wrap" hidden><label>정상 사용 면적비율 (%)</label><input class="p-damage" inputmode="decimal" value="100"></div>
        <div><label>리모델링(대수선) 연도</label><input class="p-remodel" inputmode="numeric" placeholder="없으면 비움"></div>
        <div><label>Ⅱ 최고층수·연면적 조정</label>
          <select class="p-ii">
            <option value="auto">자동 판정 (③ 기준)</option>
            <option value="none">적용 안 함</option>
            <option value="90">직접 지정 90</option><option value="100">직접 지정 100</option><option value="110">직접 지정 110</option>
            <option value="120">직접 지정 120</option><option value="130">직접 지정 130</option><option value="140">직접 지정 140</option>
          </select></div>
      </div>
      <p class="opt-note">구분 Ⅰ~Ⅶ에 여러 개 해당하면 <b>각 구분의 조정률을 모두 곱합니다</b>.
        전부 개축한 건물은 조정률 없이 개축연도를 신축연도로 적습니다.</p>
    </details>`;
  $('parts').appendChild(card);

  const q = (sel) => card.querySelector(sel);
  q('.p-structure').value = init.structure || 'rc';
  q('.p-use').value = String(init.use ?? defaultUseNo());
  if (init.roof) q('.p-roof').value = String(init.roof);

  q('.p-use').addEventListener('change', () => syncUse(card));
  q('.p-vii').addEventListener('change', () => syncDamage(card));
  q('.part-del').addEventListener('click', () => {
    if ($('parts').children.length > 1) { card.remove(); renumberParts(); }
  });
  syncUse(card);
  renumberParts();
  syncPurpose();
}

// 용도가 주거시설일 때만 Ⅲ 주택 구분을 보여 준다. 아파트(1번)는 공동주택으로 고정.
function syncUse(card) {
  const q = (sel) => card.querySelector(sel);
  const use = N.uses.find((u) => u.no === Number(q('.p-use').value)) || N.uses[0];
  const residential = use.cat === '주거시설';
  card.querySelectorAll('.p-house-wrap').forEach((el) => { el.hidden = !residential; });
  if (use.no === 1) q('.p-housekind').value = 'multi';
  q('.p-housekind').disabled = use.no === 1;
  // 첨단기능아파트(2009~2014년 고시에만 있는 항목)
  const hitech = N.scheme.hitech;
  q('.p-hitech-wrap').hidden = !(residential && hitech);
  if (!(residential && hitech)) q('.p-hitech').checked = false;
  if (hitech) q('.p-hitech-idx').textContent = `(${hitech}번 · ${N.scheme.table[hitech].index})`;
  // 목록에서 잘린 용도 설명 전체 보여 주기
  q('.p-use-note').textContent = use.name.length > 64 ? `${use.no}번: ${use.name}` : '';
}
const syncDamage = (card) => {
  card.querySelector('.p-damage-wrap').hidden = Number(card.querySelector('.p-vii').value) !== N.scheme.damage;
};

// ── 적용 연도를 바꿨을 때: 그 해 표로 선택 목록을 다시 만든다 ─────
function applyYear() {
  const prev = N;
  N = getNotice(Number($('noticeYear').value));
  const sameScheme = prev.scheme.key === N.scheme.key;      // 조정률 번호 체계가 같으면 선택을 유지

  // 지능형(인텔리전트) 건축물
  const ibsPrev = $('ibs').value;
  $('ibs').innerHTML = adjOptions(N.scheme.ibs, '없음');
  if (sameScheme) $('ibs').value = ibsPrev;

  // 평가 대상 부분 카드
  const refill = (sel, html, keep) => {
    const old = sel.value;
    sel.innerHTML = html;
    if (keep && [...sel.options].some((o) => o.value === old)) sel.value = old;
  };
  document.querySelectorAll('.bp-part').forEach((card) => {
    const q = (s) => card.querySelector(s);
    // 구조: 같은 구조가 그 해 표에 있으면 유지, 없으면 철근콘크리트조
    const oldStruct = q('.p-structure').value;
    q('.p-structure').innerHTML = structOptions();
    q('.p-structure').value = N.structures.some((s) => s.key === oldStruct) ? oldStruct : 'rc';
    // 용도: 번호가 해마다 달라 "설명이 같은 것"을 찾아 유지, 없으면 근린생활시설
    const oldUse = prev.uses.find((u) => u.no === Number(q('.p-use').value));
    q('.p-use').innerHTML = useOptions();
    const head = (u) => u.name.replace(/[^가-힣]/g, '').slice(0, 6);
    const same = oldUse && N.uses.find((u) => u.cat === oldUse.cat && head(u) === head(oldUse));
    q('.p-use').value = String(same ? same.no : defaultUseNo());
    refill(q('.p-roof'), adjOptions(N.scheme.roof, '선택 안 함'), true);
    refill(q('.p-housekind'), houseKindOptions(), true);
    refill(q('.p-iv'), adjOptions(N.scheme.iv), sameScheme);
    refill(q('.p-v'), adjOptions(N.scheme.v), sameScheme);
    refill(q('.p-vi'), adjOptions(N.scheme.vi), sameScheme);
    refill(q('.p-vii'), adjOptions(N.scheme.vii), sameScheme);
    syncUse(card);
    syncDamage(card);
  });
  syncYearText();
}

/** 안내 문구 안의 연도·금액을 선택한 연도에 맞춘다 */
function syncYearText() {
  const g = N.groups[N.mech.group];
  document.querySelectorAll('.y-year').forEach((el) => { el.textContent = N.year; });
  document.querySelectorAll('.y-base').forEach((el) => { el.textContent = fmt(N.basePrice); });
  $('mechNote').innerHTML = `기준시가 = ${fmt(N.mech.unit)}원 × 경과연수별잔가율(내용연수 ${g.life}년) × 주차대수.
    신축가격기준액·구조지수·위치지수·면적·조정률은 적용하지 않습니다(기계설비 포함).`;
  // 2015년까지는 조정률 Ⅱ의 층수·연면적 구간이 지금과 달라 따로 알려 준다
  $('wholeNotePast').hidden = N.year >= 2016;
  $('wholeNotePast').textContent = `${N.year}년 고시 구간 — 최고층수: 5층 이하 90 · 6~15층 100 · 16~24층 110 · 25층 이상 120 / 연면적: 1천㎡ 미만 90 · 1천~3천㎡ 100 · 3천㎡ 이상 110.`;
}

function renumberParts() {
  [...$('parts').children].forEach((c, i) => { c.querySelector('.part-title').textContent = `부분 ${i + 1}`; });
}

// ── 목적·건물 종류에 따라 보이는 입력 바꾸기 ─────────────────────
const purpose = () => document.querySelector('input[name="purpose"]:checked').value;
const kind = () => document.querySelector('input[name="kind"]:checked').value;

function syncPurpose() {
  const inherit = purpose() === 'inherit';
  const mech = kind() === 'mech';
  $('secLand').hidden = mech;
  $('secParts').hidden = mech;
  $('secMech').hidden = !mech;
  $('secWhole').hidden = mech || !inherit;
  document.querySelectorAll('.p-adj').forEach((d) => { d.hidden = !inherit; });
}

// ── 입력값 모으기 ─────────────────────────────────────────────
function collect() {
  const lots = [...document.querySelectorAll('#lots .lot')].map((r) => ({
    area: num(r.querySelector('.lot-area').value),
    price: moneyVal(r.querySelector('.lot-price')),
  }));
  const parts = [...$('parts').children].map((c, i) => {
    const q = (sel) => c.querySelector(sel);
    const area = num(q('.p-area').value);
    const houseKind = q('.p-housekind').value;
    const houseAreaIn = num(q('.p-housearea').value);
    const ii = q('.p-ii').value;
    return {
      label: q('.p-label').value.trim() || `부분 ${i + 1}`,
      structure: q('.p-structure').value,
      use: Number(q('.p-use').value),
      area,
      builtYear: num(q('.p-year').value),
      remodelYear: num(q('.p-remodel').value) || undefined,
      roof: Number(q('.p-roof').value) || undefined,
      houseKind,
      houseArea: houseAreaIn || (houseKind === 'detached' ? area : 0),   // 단독주택은 비우면 평가면적 사용
      adjIV: Number(q('.p-iv').value) ? [Number(q('.p-iv').value)] : [],
      adjV: Number(q('.p-v').value),
      adjVI: Number(q('.p-vi').value),
      adjVII: Number(q('.p-vii').value) ? [Number(q('.p-vii').value)] : [],
      damageRatio: num(q('.p-damage').value),
      adjII: ii === 'auto' || ii === 'none' ? ii : Number(ii),
      hitech: q('.p-hitech').checked,
    };
  });
  return {
    year: N.year,
    purpose: purpose(),
    lots,
    noLandPrice: $('noLand').checked,
    topFloors: num($('topFloors').value),
    totalArea: num($('totalArea').value),
    ibs: Number($('ibs').value),
    parts,
  };
}

/** 입력 오류 메시지 목록 (없으면 빈 배열) */
function validate(input) {
  const errs = [];
  input.parts.forEach((p) => {
    if (!(p.area > 0)) errs.push(`${p.label}: 면적을 입력하세요.`);
    if (!(p.builtYear >= 1800 && p.builtYear <= N.year)) errs.push(`${p.label}: 신축연도를 1800~${N.year} 사이로 입력하세요 (적용 연도 ${N.year}년보다 뒤일 수 없습니다).`);
    if (p.remodelYear && (p.remodelYear < p.builtYear || p.remodelYear > N.year)) errs.push(`${p.label}: 리모델링 연도는 신축연도~${N.year} 사이여야 합니다.`);
  });
  if (!input.noLandPrice && !input.lots.some((l) => l.price > 0)) errs.push('㎡당 개별공시지가를 입력하세요.');
  if (input.lots.filter((l) => l.price > 0).length > 1 && input.lots.some((l) => l.price > 0 && !(l.area > 0))) {
    errs.push('필지가 여러 개면 가중평균을 위해 모든 필지의 토지면적을 입력하세요.');
  }
  return errs;
}

const showResult = (html) => {
  $('result').innerHTML = html;
  $('empty').style.display = 'none';
  $('result').style.display = 'block';
};
const errorBox = (msgs) => `<div class="bp-warn"><b>입력을 확인하세요</b><br>${msgs.map(esc).join('<br>')}</div>`;

// ── 산식 팝업 내용 ─────────────────────────────────────────────
function locationFx(r) {
  const loc = r.location;
  if (loc.fixed) return `<p>수상가옥 등 부속토지의 개별공시지가를 산정하기 곤란한 경우 위치지수는 <b>100</b>으로 합니다.</p>`;
  const lots = r.inputLots.filter((l) => l.price > 0);
  const rows = N.location.map(([from, index], i) => {
    const to = N.location[i + 1]?.[0];
    const on = i + 1 === loc.no;
    return `<tr${on ? ' style="background:#eaf2f8;font-weight:800"' : ''}><td class="num">${i + 1}</td>
      <td class="num">${fmt(from)}원 이상${to ? ` ~ ${fmt(to)}원 미만` : ''}</td><td class="num">${index}</td></tr>`;
  });
  // 표가 길어 해당 구간 앞뒤 3줄만 보여 준다
  const from = Math.max(loc.no - 4, 0);
  return `
    <p>건물 부속토지의 ㎡당 개별공시지가(양도·취득·상속·증여일 현재 공시분)로 ${r.year}년 고시 위치지수표(${N.location.length}개 구간)에서 구간을 찾습니다.</p>
    ${lots.length > 1 ? `<div class="fx-formula">가중평균 공시지가 = Σ(면적 × 공시지가) ÷ Σ면적
= (${lots.map((l) => `${fmt(l.area)}㎡ × ${fmt(l.price)}`).join(' + ')}) ÷ ${fmt(r.land.totalArea)}㎡
= ${fmt(Math.round(r.land.avgPrice))}원/㎡</div>` : ''}
    <table><tr><th class="num">번호</th><th class="num">㎡당 개별공시지가</th><th class="num">지수</th></tr>
      ${rows.slice(from, loc.no + 3).join('')}</table>
    <div class="fx-now">이번 계산: ${fmt(Math.round(r.land.avgPrice))}원/㎡ → ${loc.no}번 구간 → 위치지수 <b>${loc.index}</b></div>`;
}

function residualFx(p) {
  const rs = p.residual;
  const yr = rs.year - rs.elapsed;
  const dep = Math.round((1 - rs.final) * 10) / 10;             // 1 − 최종잔존가치율 (0.9 또는 0.8)
  let html = `
    <div class="fx-formula">잔가율 = 1 − (1 − ${rs.final}) × 경과연수 ÷ 내용연수   (하한 ${rs.final})
경과연수 = ${rs.year} − 신축연도</div>
    <p>${esc(p.structure.name)} → <b>${rs.groupLabel}</b> (내용연수 ${rs.life}년, 최종잔존가치율 ${rs.final * 100}%, 연 상각률 ${rs.yearlyRate}).
      신축연도는 사용승인일(그 전에 사실상 사용했으면 그 날)이 속하는 연도이고, 증축분은 증축연도입니다.</p>
    <div class="fx-now">이번 계산: ${yr}년 신축 → ${rs.elapsed}년 경과
→ 1 − ${dep} × ${rs.elapsed} ÷ ${rs.life} = <b>${rate4(rs.baseRate)}</b>${rs.baseRate === rs.final && rs.elapsed >= rs.life ? ' (내용연수 경과 — 최종잔존가치율)' : ''}</div>`;
  if (rs.remodel) {
    html += `
      <p style="margin-top:12px"><b>리모델링(대수선) 건축물 — 상속·증여만</b></p>
      <div class="fx-formula">Rn = 1 − (1 − ${rs.final}) × (n − 0.3ⓝ) ÷ N
ⓝ: 리모델링 시점의 경과연수 · n − 0.3ⓝ &gt; N 이면 ${rs.final}</div>
      <div class="fx-now">${rs.remodel.year}년 리모델링 → ⓝ = ${rs.remodel.elapsedAtRemodel}년
→ 1 − ${dep} × (${rs.elapsed} − 0.3 × ${rs.remodel.elapsedAtRemodel}) ÷ ${rs.life} = <b>${rate4(rs.rate)}</b>
(할증 ${rate4(rs.remodel.surcharge)} = 연 상각률 × ${rs.remodel.elapsedAtRemodel}년 × 30%)</div>`;
  }
  return html;
}

function adjFx(p) {
  if (!p.adjApplied) return `<p>개별건물의 특성에 따른 조정률은 <b>상속세·증여세에만</b> 적용하고, 양도소득세 계산에는 적용하지 않습니다.</p>`;
  const items = p.adjustment.items;
  if (!items.length) return `<p>해당하는 조정 항목이 없어 조정률 <b>1.00</b>입니다.</p>`;
  return `
    <p>구분 Ⅰ~Ⅶ에서 해당하는 지수를 <b>모두 곱합니다</b>. 같은 구분 안에서는 Ⅱ·Ⅲ은 가장 높은 것, Ⅳ·Ⅶ은 가장 낮은 것 하나만 적용합니다.</p>
    <table><tr><th>구분</th><th>적용 항목</th><th class="num">지수</th></tr>
      ${items.map((it) => `<tr><td>${it.sec}</td><td>${it.no ? `${it.no}. ` : ''}${esc(it.name)}</td><td class="num">${it.index}</td></tr>`).join('')}</table>
    <div class="fx-now">이번 계산: ${items.map((it) => idx(it.index)).join(' × ')} = <b>${adjText(p.adjustment.rate)}</b></div>`;
}

function perM2Fx(p) {
  return `
    <div class="fx-formula">㎡당 금액 = 건물신축가격기준액 × 구조지수 × 용도지수 × 위치지수 × 잔가율${p.adjApplied ? ' × 조정률' : ''}
(1,000원 미만 버림)</div>
    <div class="fx-now">이번 계산: ${fmt(N.basePrice)} × ${idx(p.structureIndex)} × ${idx(p.useIndex)} × ${idx(p.locIndex)} × ${rate4(p.residual.rate)}${p.adjApplied ? ` × ${adjText(p.adjustment.rate)}` : ''}
= ${fmt(Math.floor(p.rawPerM2))}원 → <b>${won(p.perM2)}</b>
기준시가 = ${won(p.perM2)} × ${fmt(p.area)}㎡ = <b>${won(p.value)}</b></div>`;
}

// ── 계산 + 결과 그리기 ─────────────────────────────────────────
function calculateMech() {
  const builtYear = num($('mechYear').value);
  const slots = num($('mechSlots').value);
  const errs = [];
  if (!(builtYear >= 1800 && builtYear <= N.year)) errs.push(`신축연도를 1800~${N.year} 사이로 입력하세요.`);
  if (!(slots > 0)) errs.push('주차대수를 입력하세요.');
  if (errs.length) return showResult(errorBox(errs));

  const r = calcMechanicalParking({ builtYear, slots, year: N.year });
  fxMap = {};
  showResult(`
    <div class="result-headline">
      <div class="label">기계식주차전용빌딩 기준시가 (${r.year}.1.1. 시행 고시)</div>
      <div class="amount">${won(r.value)}</div>
      <div class="sub">${fmt(r.unit)}원 × 잔가율 ${rate4(r.residual.rate)} × ${fmt(slots)}대</div>
    </div>
    <div class="notice-wrap"><table class="notice">
      <tr><th>구분</th><th class="num">적용</th></tr>
      <tr><td class="rowlabel">주차 1대당 기준액</td><td class="num">${won(r.unit)}</td></tr>
      <tr><td class="rowlabel">경과연수별잔가율<small>${r.residual.groupLabel}(내용연수 ${r.residual.life}년) · ${builtYear}년 신축 · ${r.residual.elapsed}년 경과</small></td><td class="num">${rate4(r.residual.rate)}</td></tr>
      <tr><td class="rowlabel">주차대수</td><td class="num">${fmt(slots)}대</td></tr>
      <tr class="total"><td>기준시가</td><td class="num">${won(r.value)}</td></tr>
    </table></div>
    <div class="lawref"><b>근거</b><br>국세청 고시 「${r.year}.1.1. 시행 건물 기준시가」 용도지수표 「기계식주차전용빌딩」${book('15·17')} — 기계설비 포함, 구조·위치지수·면적·조정률 미적용</div>`);
}

function calculate() {
  if (kind() === 'mech') return calculateMech();

  const input = collect();
  const errs = validate(input);
  if (errs.length) return showResult(errorBox(errs));

  const r = calcBuildingStandardPrice(input);
  r.inputLots = input.lots;
  const inherit = r.purpose === 'inherit';
  const multi = r.parts.length > 1;

  // 책의 계산표처럼 「구분 | 부분1 | 부분2 …」 형태로 세로 항목을 나열한다
  const line = (label, cells, opts = {}) => `
    <tr class="${opts.total ? 'total' : ''}"><td class="rowlabel">${label}</td>${cells.map((c) => `<td class="c">${c}</td>`).join('')}</tr>`;
  const fxBtn = (key, text) => `<button class="fx-btn" data-fx="${key}">${text}</button>`;
  const sub = (s) => `<small>${s}</small>`;

  fxMap = { loc: { title: `위치지수${book('32~33')}`, html: locationFx(r) } };
  r.parts.forEach((p, i) => {
    fxMap[`res${i}`] = { title: `경과연수별잔가율 — ${p.label} ${book('34~38')}`, html: residualFx(p) };
    fxMap[`adj${i}`] = { title: `개별건물의 특성에 따른 조정률 — ${p.label} ${book('39~44')}`, html: adjFx(p) };
    fxMap[`m2${i}`] = { title: `㎡당 금액 — ${p.label}`, html: perM2Fx(p) };
  });

  const locText = r.location.fixed ? '산정 곤란 → 100' : `${r.location.no}번 구간 · ${fmt(Math.round(r.land.avgPrice))}원/㎡`;
  const table = `
    <div class="notice-wrap"><table class="notice">
      <tr><th>구분 <span style="font-weight:400;font-size:13px;color:#5f7180">(밑줄 항목 클릭 = 산식 보기)</span></th>
        ${r.parts.map((p) => `<th class="c">${esc(p.label)}</th>`).join('')}</tr>
      ${line('건물신축가격기준액', r.parts.map(() => `${fmt(r.basePrice)}원/㎡`))}
      ${line('구조지수', r.parts.map((p) => `${idx(p.structureIndex)}${sub(`${p.structure.no ? `${p.structure.no}. ` : ''}${esc(p.structure.name.split(' (')[0])}`)}`))}
      ${line('용도지수', r.parts.map((p) => `${idx(p.useIndex)}${sub(`${p.use.no ? `${p.use.no}. ` : ''}${esc(p.use.cat)}`)}`))}
      ${line(fxBtn('loc', '위치지수'), r.parts.map((p) => `${idx(p.locIndex)}${sub(locText)}`))}
      ${line('경과연수별잔가율', r.parts.map((p, i) => `${fxBtn(`res${i}`, rate4(p.residual.rate))}${sub(
        `${p.residual.groupLabel} · ${r.year - p.residual.elapsed}년 신축 · ${p.residual.elapsed}년 경과${p.residual.remodel ? ' · 리모델링 반영' : ''}`)}`))}
      ${line('조정률', r.parts.map((p, i) => (p.adjApplied
        ? `${fxBtn(`adj${i}`, adjText(p.adjustment.rate))}${sub(
          p.adjustment.items.map((it) => `${it.no ? `${it.no}번 ` : `${it.sec} `}${it.index}`).join(' × ') || '해당 항목 없음')}`
        : `—${sub('양도세 계산 시 미적용')}`)))}
      ${line('㎡당 금액 (천원 미만 버림)', r.parts.map((p, i) => fxBtn(`m2${i}`, won(p.perM2))))}
      ${line('면적', r.parts.map((p) => `${fmt(p.area)}㎡`))}
      ${line('기준시가', r.parts.map((p) => won(p.value)), { total: true })}
    </table></div>`;

  showResult(`
    ${r.warnings.length ? `<div class="bp-warn"><b>확인</b><br>${r.warnings.map(esc).join('<br>')}</div>` : ''}
    <div class="result-headline">
      <div class="label">건물 기준시가 — ${inherit ? '상속세·증여세' : '양도소득세'}용 (${r.year}.1.1. 시행 고시)</div>
      <div class="amount">${won(r.total)}</div>
      <div class="sub">${multi ? `${r.parts.map((p) => `${esc(p.label)} ${won(p.value)}`).join(' + ')} · ` : ''}평가면적 합계 ${fmt(Math.round(r.totalArea * 100) / 100)}㎡ · 건물분만(토지 제외)</div>
    </div>
    ${table}
    <p style="font-size:13.5px;color:#566573;margin:8px 0 0">
      ${inherit
        ? '상속·증여재산은 <b>시가</b>(매매·감정·수용가액 등)가 우선이고, 시가를 산정하기 어려운 경우에만 이 기준시가로 평가합니다. 임대 중인 건물은 임대료 환산가액과 비교해 큰 금액으로 평가합니다(상증법 §61⑤).'
        : '양도소득세에서 건물 기준시가는 취득가액을 알 수 없어 <b>환산취득가액</b>을 계산할 때 등에 씁니다. 취득 당시 기준시가는 맨 위 <b>「적용 연도」를 취득연도로 바꿔</b> 한 번 더 계산하세요(공시지가도 취득 당시 것). 2001~2008년 고시와 2000.12.31. 이전 취득분(2001.1.1. 고시 × 산정기준율)은 이 계산기에 없습니다.'}
    </p>
    <div class="lawref"><b>근거 법령</b><br>${r.lawRef.join('<br>')}</div>
    <div class="disclaimer">※ 참고용 계산입니다. ${r.year}.1.1.~12.31. 양도·취득·상속·증여분에만 맞는 값이며, 다른 연도는 그 해 고시(기준액·지수·잔가율)가 다릅니다.${r.year < BSP_YEAR ? ' 과거 연도는 책 참고자료의 고시 표만 옮긴 것이라, 표에 없는 세부 적용요령은 2026년 해설 기준으로 처리했습니다.' : ''}
      구조·용도는 공부(건축물대장·등기부)와 사실상 현황이 다르면 <b>사실상 현황</b>을 따릅니다. 신고 전 홈택스 「건물기준시가 자동계산」과 대조하세요.</div>`);
}

// ── 초기화 ────────────────────────────────────────────────────
$('noticeYear').innerHTML = BSP_YEARS.map((y) => `<option value="${y}">${y}년 (${y}.1.1. 시행 고시 · 기준액 ${fmt(getNotice(y).basePrice)}원)</option>`).join('');
$('noticeYear').addEventListener('change', applyYear);
$('ibs').innerHTML = adjOptions(N.scheme.ibs, '없음');
addLot('', '2,177,000');
addPart({ label: '', structure: 'rahmen', use: 41, area: 65.42, builtYear: 1996, roof: 1 });   // 책 62쪽 사례를 기본값으로
$('addLot').addEventListener('click', () => addLot());
$('addPart').addEventListener('click', () => addPart());
document.querySelectorAll('input[name="purpose"], input[name="kind"]').forEach((el) => el.addEventListener('change', syncPurpose));
$('calcBtn').addEventListener('click', calculate);
bindFxButtons($('result'), () => fxMap, showFx);
syncPurpose();
syncYearText();
