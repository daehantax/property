/**
 * 양도소득세 다주택 중과 판정기 화면
 *   판정 엔진: src/core/transfer-heavy-detail.js 의 judgeTransferHeavyDetail
 *   - 주택 수 3개 이상 → 시행령 §167의3 (3주택 판정기, +30%p)
 *   - 주택 수 2개      → 시행령 §167의10 (2주택 판정기, +20%p)
 *
 * 화면 구조(초보자용 설명)
 *   state  : 입력값 전체를 담는 객체. 화면의 모든 입력칸은 data-f="경로" 로 state 와 연결된다.
 *            예) data-f="others.0.sp.regDate" → state.others[0].sp.regDate
 *   render : state 를 보고 입력 폼 HTML 을 다시 그린다 (특례 종류를 바꾸면 세부 입력칸이 달라지므로).
 *   judge  : state 를 엔진에 넘기고 결과를 그린다.
 */

import {
  judgeTransferHeavyDetail, ZONES, ADJ_AREAS, KIND_LABEL, SPECIALS, RENTAL_TYPES, H12_TYPES, CTA_TYPES, LAW_104_7,
} from '../../core/transfer-heavy-detail.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const koreanUnit = (n) => {
  n = Number(n);
  if (!isFinite(n) || n === 0) return '';
  const e = Math.floor(n / 100000000);
  const m = Math.round((n % 100000000) / 10000);
  return [e ? `${fmt(e)}억` : '', m ? `${fmt(m)}만` : ''].filter(Boolean).join(' ') + '원';
};

// ── 기본값·예시 ─────────────────────────────────────────────
const newSp = () => ({ type: 'ga', sub: 'ga', cta: 'a99_2', registered: true, rent5: true, confirm: true });
const newHouse = (over = {}) => ({
  label: '보유주택', owner: 'self', kind: 'house', units: 2, multiAsOne: false, presaleAcqDate: '',
  coInheritMinor: false, zone: 'capitalCity', price: 900_000_000, acqDate: '2019-06-01',
  special: 'none', sp: newSp(), ...over,
});
const newTarget = (over = {}) => newHouse({
  label: '양도주택', adjArea: 'table', price: 1_200_000_000, acqDate: '2018-03-02',
  preNoticeContract: false, oneHouseSpecial: false, inRedevZone: false, sellToImprover: false,
  grace: { tlp: false, tlpApplied: false, tlpApproved: false, contractDate: '', deposit: false }, ...over,
});
const base = () => ({ saleDate: today(), marriage: { applies: false, date: '', newAcqDate: '' }, target: newTarget(), others: [newHouse({ label: '보유주택A' })] });

const PRESETS = {
  three: () => ({ ...base(), others: [newHouse({ label: '보유주택A' }), newHouse({ label: '보유주택B', zone: 'metroCity', price: 500_000_000 })] }),
  rental: () => ({
    ...base(),
    others: ['임대주택A', '임대주택B'].map((label) => newHouse({
      label, price: 700_000_000, special: 'rental',
      sp: { ...newSp(), type: 'ga', regDate: '2017-11-01', startDate: '2017-12-01', priceRef: 450_000_000, isApt: false },
    })),
  }),
  inherit: () => ({ ...base(), others: [newHouse({ label: '상속주택', special: 'inherit', sp: { ...newSp(), inheritDate: '2023-04-10' } })] }),
  grace: () => ({
    ...base(), saleDate: '2026-10-20',
    target: newTarget({ adjArea: 'table', grace: { tlp: false, tlpApplied: false, tlpApproved: false, contractDate: '2026-05-06', deposit: true } }),
  }),
};

let state = base();

// ── state 경로 읽기·쓰기 ("others.0.sp.type") ───────────────────────────
const getPath = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), state);
function setPath(path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const obj = keys.reduce((o, k) => (o[k] ??= {}), state);
  obj[last] = value;
}

// ── 입력칸 HTML 조각 (모두 data-f 로 state 와 연결. data-re 가 있으면 값이 바뀔 때 폼을 다시 그림) ──
const fld = (label, inner, cls = '') => `<div class="${cls}"><label>${label}</label>${inner}</div>`;
const text = (path) => `<input data-f="${path}" value="${esc(getPath(path))}">`;
const date = (path) => `<input type="date" data-f="${path}" value="${esc(getPath(path) || '')}">`;
const num = (path) => `<input data-f="${path}" data-t="num" inputmode="decimal" value="${esc(getPath(path) ?? '')}">`;
const money = (path) => `<input data-f="${path}" data-t="money" inputmode="numeric" value="${getPath(path) ? fmt(getPath(path)) : ''}"><div class="money-hint">${koreanUnit(getPath(path))}</div>`;
const sel = (path, options, re = false) => {
  const cur = getPath(path);
  return `<select data-f="${path}"${re ? ' data-re="1"' : ''}>${options.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
};
const chk = (path, label, re = false) =>
  `<label class="chk full"><input type="checkbox" data-f="${path}"${re ? ' data-re="1"' : ''}${getPath(path) ? ' checked' : ''}><span>${label}</span></label>`;
const hint = (t) => `<div class="hint full">${t}</div>`;
const opts = (obj, pick = (v) => v.label ?? v) => Object.entries(obj).map(([k, v]) => [k, pick(v)]);

/** 아파트 매입임대 양도기한(⑪항) 연장 사유 입력 */
const deadlineFields = (p) => `
  ${hint('아파트 매입임대는 원칙적으로 2027.12.31까지 양도해야 중과 배제(⑪항). 아래에 해당하면 기한이 늦춰집니다.')}
  ${fld('조정대상지역 신규 지정 공고일 <small>(2027.1.1 이후 지정된 경우)</small>', date(`${p}.newAdjNotice`))}
  ${fld('정비사업 이전고시일 <small>(재건축·재개발 대상)</small>', date(`${p}.transferNotice`))}
  ${chk(`${p}.expropriated`, '정비사업의 협의·수용재결·매도청구소송으로 양도 (기한 내 양도로 간주)')}`;

/** 특례(중과 제외 사유)별 세부 입력칸 */
function specialFields(h, path) {
  const p = `${path}.sp`;
  const sp = h.sp;
  const box = (title, inner) => `<div class="subbox"><b>${title}</b><div class="grid2">${inner}</div></div>`;
  switch (h.special) {
    case 'rental': {
      const T = RENTAL_TYPES[sp.type] || RENTAL_TYPES.ga;
      const priceLabel = T.priceBase === 'acq' ? '취득 당시 기준시가' : '임대개시일 당시 기준시가';
      return box('장기임대주택 요건 (§167의3 ①2호)', `
        ${fld('임대주택 유형 (목)', sel(`${p}.type`, opts(RENTAL_TYPES), true), 'full')}
        ${chk(`${p}.registered`, '세무서 사업자등록 + 시·군·구 임대사업자등록을 모두 했음')}
        ${fld('임대사업자 등록일', date(`${p}.regDate`))}
        ${fld('임대개시일 <small>(등록 후 실제 임대 시작)</small>', date(`${p}.startDate`))}
        ${fld(priceLabel, money(`${p}.priceRef`))}
        ${T.minCount > 1 ? fld(`임대 호수 <small>(${T.minCount}호 이상)</small>`, num(`${p}.count`)) : ''}
        ${T.rent5 ? chk(`${p}.rent5`, '임대료·보증금 증가율 5% 이하를 지켰음') : ''}
        ${T.national ? chk(`${p}.national`, '국민주택규모 (전용 85㎡ 이하)') : ''}
        ${T.area ? chk(`${p}.areaOk`, '대지 298㎡ 이하 · 연면적(전용) 149㎡ 이하') : ''}
        ${T.unsold0809 ? chk(`${p}.unsoldOk`, '미분양주택을 2008.6.11~2009.6.30에 최초 분양계약·계약금 납부') + chk(`${p}.same5`, '같은 시·군에 미분양매입임대 5호 이상') : ''}
        ${T.kind === '매입' ? chk(`${p}.isApt`, '<b>아파트</b>임 (도시형 생활주택 제외)', true) : ''}
        ${chk(`${p}.abolished`, '폐지된 임대유형임 — 종전 단기임대(4년) 또는 아파트 장기일반 매입임대 (자동말소·자진말소 특례 대상)')}
        ${sp.type === 'ra' ? chk(`${p}.oldShort`, '종전 단기민간임대(4년)로 등록') : ''}
        ${T.noAdjNewAcq ? chk(`${p}.adjNewAcq`, '⚠ 1주택 이상 보유 상태에서 2018.9.14 이후 조정대상지역에서 새로 취득한 주택임 (공고일 이전 계약분 제외)') : ''}
        ${T.noShortToLong ? chk(`${p}.shortToLong`, '⚠ 2020.7.11 이후 단기 → 장기일반으로 변경 신고한 주택임') : ''}
        ${T.conv ? chk(`${p}.conv`, '분양전환하는 주택 (임대사업자에게 매각 포함)') : ''}
        ${fld('임대의무기간 종료(자동말소)일 <small>(예정일 포함)</small>', date(`${p}.dutyEndDate`))}
        ${fld('자진말소일 <small>(의무기간 내 말소 신청 시)</small>', date(`${p}.volCancelDate`))}
        ${chk(`${p}.halfServed`, '자진말소 당시 임대의무기간의 1/2 이상 임대했음 (사목)')}
        ${T.aptDeadline && sp.isApt ? deadlineFields(p) : ''}`);
    }
    case 'reducedRental':
      return box('감면대상 장기임대주택 (3호)', `
        ${fld('임대개시일', date(`${p}.startDate`))}
        ${chk(`${p}.isApt`, '<b>아파트</b> 매입임대임 (종전 장기일반·단기)', true)}
        ${sp.isApt ? fld('임대의무기간 종료(자동말소)일', date(`${p}.dutyEndDate`)) + deadlineFields(p) : ''}`);
    case 'employee':
      return box('장기사원용주택 (4호)', `${fld('무상제공 개시일', date(`${p}.startDate`))}${hint('사용자의 특수관계인이 아닌 종업원에게 10년 이상 무상 제공해야 합니다.')}`);
    case 'ctaReduced': {
      const C = CTA_TYPES[sp.cta] || CTA_TYPES.a99_2;
      const head = fld('감면 조문', sel(`${p}.cta`, opts(CTA_TYPES), true), 'full');
      if (C.kind === 'public') {
        return box('조특법 감면주택 (5호)', `${head}
          ${fld('사업인정고시일', date(`${p}.noticeDate`))}
          ${chk(`${p}.c1`, '공익사업 시행자에게 양도 / 정비구역 사업시행자에게 양도 / 수용 중 하나에 해당')}
          ${hint('위의 「취득일」이 사업인정고시일보다 2년 이상 앞서야 합니다.')}`);
      }
      return box('조특법 감면주택 (5호)', `${head}
        ${fld(C.selfBuilt ? '최초 매매계약·계약금 납부일 <small>(자기 건설은 사용승인일)</small>' : '최초 매매계약·계약금 납부일', date(`${p}.contractDate`))}
        ${C.priceLimit ? fld(C.priceLabel, money(`${p}.acqPrice`)) : ''}
        ${C.areaLimit ? fld('연면적·전용면적 (㎡)', num(`${p}.area`)) : ''}
        ${C.toNational ? chk(`${p}.national`, '국민주택(전용 85㎡ 이하)임 — 기간이 1999.12.31까지로 연장', true) : ''}
        ${C.toSeoul5 ? chk(`${p}.seoul5`, '서울·과천·분당·일산·평촌·산본·중동 소재 — 기간이 2002.12.31까지로 단축', true) : ''}
        ${C.fromNonRes ? chk(`${p}.nonResident`, '비거주자임 — 기간이 2009.3.16부터', true) : ''}
        ${C.outsideSeoul ? chk(`${p}.outsideSeoul`, '서울특별시 밖 소재') : ''}
        ${chk(`${p}.c1`, C.confirm)}
        ${C.extra ? chk(`${p}.c2`, C.extra) : ''}
        ${C.nonCapital ? hint('위의 「권역」을 수도권 밖으로 선택해야 합니다.') : ''}`);
    }
    case 'heritage':
      return box('국가유산주택 (6호)', hint('시행령 §155⑥1호의 지정·등록 문화유산 주택입니다.'));
    case 'inherit':
      return box('상속주택 (7호)', `${fld('상속개시일 (상속받은 날)', date(`${p}.inheritDate`))}${hint('§155②의 상속주택(피상속인 주택이 여럿이면 선순위 1채)만 해당합니다. 5년이 지나면 중과 제외가 끝납니다.')}`);
    case 'foreclosure':
      return box('저당권 실행·대물변제 취득 (8호)', hint('위의 「취득일」부터 3년이 지나지 않아야 합니다.'));
    case 'daycare':
      return box('장기어린이집 (8호의2)', `
        ${fld('어린이집 사용 개시일', date(`${p}.startDate`))}
        ${fld('사용 종료일 <small>(계속 사용 중이면 비움)</small>', date(`${p}.stopDate`))}
        ${hint('인가(가정어린이집 등) 또는 국공립 위탁 + 고유번호 부여 후 5년 이상 사용, 사용 종료 후 6개월 이내에 양도해야 합니다.')}`);
    case 'h12': {
      const s = sp.sub || 'ga';
      return box('주택 수에서 빠지는 주택 (12호)', `
        ${fld('유형 (목)', sel(`${p}.sub`, opts(H12_TYPES), true), 'full')}
        ${s === 'ga' || s === 'na' ? fld('전용면적 (㎡)', num(`${p}.area`)) : ''}
        ${fld(s === 'ga' || s === 'na' ? '취득가액' : '취득일 현재 기준시가', money(`${p}.acqPrice`))}
        ${s === 'ga' ? fld('준공일', date(`${p}.builtDate`)) + chk(`${p}.isApt`, '⚠ 아파트임 (도시형 생활주택 제외) — 해당하면 대상 아님') : ''}
        ${s === 'ga' ? chk(`${p}.etcOk`, '사업주체·분양사업자에게서 최초로 매매계약, 계약 전 입주 사실 없음') : ''}
        ${s === 'na' ? chk(`${p}.etcOk`, '선착순 공급 미분양 + 매매계약서에 지자체 미분양 확인 날인') : ''}
        ${s === 'da' ? chk(`${p}.areaOk`, '취득 당시 인구감소지역 (수도권은 접경지역만 · 광역시는 군 지역만)') : ''}
        ${s === 'ra' ? chk(`${p}.areaOk`, '취득 당시 인구감소관심지역 (수도권 밖 · 광역시는 군 지역만)') : ''}
        ${s === 'da' || s === 'ra' ? chk(`${p}.diffSigungu`, '취득 전에 보유한 주택(입주권·분양권 포함)과 다른 시·군·구') : ''}
        ${hint('위의 「취득일」로 취득 시기 요건을 판정합니다.')}`);
    }
    case 'relocate':
      return box('취학·근무 등 사유 취득 주택 (§167의10 ①3호 · §167의11 ①4호)', `
        ${fld('취득 당시 기준시가', money(`${p}.acqPrice`))}
        ${fld('사유 해소일 <small>(계속 중이면 비움)</small>', date(`${p}.reasonEndDate`))}
        ${chk(`${p}.lived1y`, '취득 후 1년 이상 거주했음')}
        ${hint('학교·직장·요양지와 같은 시·군의 주택이어야 하고, 3주택 이상에서는 인정되지 않습니다.')}`);
    case 'nonCapital155':
      return box('§155⑧ 수도권 밖 주택 (§167의10 ①4호 · §167의11 ①5호)', hint('취학·근무상 형편·질병 요양 등 부득이한 사유로 취득한 수도권 밖 주택입니다. 권역을 수도권 밖으로 선택하세요.'));
    case 'lawsuit':
      return box('소유권 소송 주택 (§167의10 ①7호 · §167의11 ①8호)', `${fld('확정판결일 <small>(소송 진행 중이면 비움)</small>', date(`${p}.judgmentDate`))}`);
    default: return '';
  }
}

/** 주택 한 채의 공통 입력칸 */
function houseFields(h, path, isTarget) {
  const specials = Object.entries(SPECIALS).map(([k, v]) => [k, v.label]);
  return `<div class="grid2">
    ${fld('이름', text(`${path}.label`))}
    ${fld('유형', sel(`${path}.kind`, opts(KIND_LABEL, (v) => v), true))}
    ${h.kind === 'multi' ? fld('다가구 가구 수', num(`${path}.units`)) + chk(`${path}.multiAsOne`, '하나의 매매단위로 양도 — 단독주택 1채로 보기 선택 (②1호)') : ''}
    ${h.kind === 'presale' ? fld('분양권 취득일 <small>(2021.1.1 이후분만 산입)</small>', date(`${path}.presaleAcqDate`), 'full') : ''}
    ${isTarget ? fld('조정대상지역 여부 <small>(양도일 현재)</small>', sel(`${path}.adjArea`, opts(ADJ_AREAS)), 'full') : ''}
    ${fld('권역 <small>(3억 이하 제외·임대 가액 한도 판정)</small>', sel(`${path}.zone`, opts(ZONES)), 'full')}
    ${fld(h.kind === 'inway' ? '종전 주택의 가격 <small>(관리처분계획상)</small>' : h.kind === 'presale' ? '분양권 공급가격 <small>(선택품목 제외)</small>' : '양도 당시 기준시가 <small>(주택+토지)</small>', money(`${path}.price`))}
    ${fld('취득일', date(`${path}.acqDate`))}
    ${fld('중과 제외 사유', sel(`${path}.special`, specials, true), 'full')}
  </div>
  ${specialFields(h, path)}
  <details class="more"${h.coInheritMinor || h.owner === 'spouse' ? ' open' : ''}><summary>주택 수 계산 관련 추가 사항</summary>
    ${chk(`${path}.coInheritMinor`, '공동상속주택의 소수지분임 (상속지분이 가장 큰 상속인이 아님 → 주택 수 제외)')}
    ${isTarget ? '' : fld('소유자 <small>(혼인 합가 특례용)</small>', sel(`${path}.owner`, [['self', '양도자 본인·기존 세대원'], ['spouse', '혼인한 배우자가 혼인 전부터 보유']]))}
  </details>`;
}

function render() {
  const t = state.target;
  $('formBody').innerHTML = `
    <div class="card">
      <h4>① 양도일</h4>
      ${fld('양도일 (잔금청산일)', date('saleDate'))}
      <div class="hint">2026.5.10 이후 양도분부터 조정대상지역 다주택 중과가 다시 시행됩니다.</div>
    </div>

    <div class="card">
      <h4>② 양도하는 주택</h4>
      ${houseFields(t, 'target', true)}
      <details class="more"${t.preNoticeContract || t.oneHouseSpecial || t.inRedevZone ? ' open' : ''}><summary>양도주택에만 해당하는 제외 사유 (11호·13호·15호·2주택 9호)</summary>
        ${chk('target.preNoticeContract', '조정대상지역 <b>공고일 이전</b>에 이 주택의 매매계약을 맺고 계약금을 받았음 (11호, 증빙 필요)')}
        ${chk('target.oneHouseSpecial', '일시적 2주택·상속·동거봉양·혼인 등 §155 또는 조특법 특례로 <b>1세대1주택 비과세 요건</b>을 모두 충족 (3주택 13호 / 2주택 15호)')}
        ${chk('target.inRedevZone', '정비구역 또는 소규모주택정비 사업시행구역 안의 주택임 (2주택 9호 「1억 이하」 적용 제외)', true)}
        ${t.inRedevZone ? chk('target.sellToImprover', '주거환경개선사업 시행자에게 양도 (9호 다시 적용)') : ''}
      </details>
      <details class="more"${t.grace.contractDate || t.grace.tlp ? ' open' : ''}><summary>2026.5.9 유예 종료 경과규정 (12호의2) — 5.9 이전 계약·토지거래허가</summary>
        <div class="grid2" style="margin-top:8px">
          ${fld('매매계약 체결일', date('target.grace.contractDate'))}
          <div></div>
          ${chk('target.grace.deposit', '계약금을 받은 사실이 증빙서류로 확인됨')}
          ${chk('target.grace.tlp', '토지거래허가 대상 주택임', true)}
          ${t.grace.tlp ? chk('target.grace.tlpApplied', '2026.5.9까지 토지거래허가를 신청했음') + chk('target.grace.tlpApproved', '그 신청에 대한 허가를 받았음') : ''}
          ${hint('보유 2년 이상 주택만 해당. 계약일부터 4개월(위 조정대상지역 구분이 「서울 21개구·경기 12개 지역」이면 6개월) 이내 양도해야 합니다.')}
        </div>
      </details>
    </div>

    <div class="card">
      <h4>③ 세대가 보유한 다른 주택 <span style="font-weight:400;color:#5f7180">(배우자·같은 세대원 합산, 입주권·분양권 포함)</span></h4>
      ${state.others.map((o, i) => `<div class="row-mini"><button type="button" class="del" data-del="${i}" title="삭제">×</button><h5>${esc(o.label) || `주택 ${i + 1}`}</h5>${houseFields(o, `others.${i}`, false)}</div>`).join('') || '<p class="muted">다른 주택이 없으면 비워 두세요.</p>'}
      <button type="button" class="add-btn" id="addBtn">＋ 주택 추가</button>
    </div>

    <div class="card">
      <h4>④ 혼인 합가 특례 (§167의3 ⑨ · §167의4 ⑤)</h4>
      ${chk('marriage.applies', '각자 주택(입주권·분양권 포함)을 가진 두 사람이 혼인해서 <b>3 이상</b>이 되었음 (혼인일부터 5년 이내 양도 시 배우자 보유분 차감)', true)}
      ${state.marriage.applies ? `<div class="grid2">${fld('혼인일', date('marriage.date'))}${fld('혼인 후 새 주택·입주권·분양권 취득일 <small>(없으면 비움)</small>', date('marriage.newAcqDate'))}${hint('배우자가 혼인 전부터 가진 주택은 위 ③에서 「소유자」를 배우자로 지정하세요.')}</div>` : ''}
    </div>`;
}

// ── 입력 이벤트: 값이 바뀌면 state 에 저장 ─────────────────────────────
function onInput(e) {
  const el = e.target;
  const path = el.dataset?.f;
  if (!path) return;
  let v;
  if (el.type === 'checkbox') v = el.checked;
  else if (el.dataset.t === 'money') {
    const raw = el.value.replace(/[^\d]/g, '');
    el.value = raw ? fmt(raw) : '';
    v = Number(raw) || 0;
    const h = el.nextElementSibling;
    if (h?.classList.contains('money-hint')) h.textContent = koreanUnit(v);
  } else if (el.dataset.t === 'num') v = Number(el.value.replace(/[^\d.]/g, '')) || 0;
  else v = el.value;
  setPath(path, v);
  if (el.dataset.re && e.type === 'change') render();
}

// ── 결과 화면 ───────────────────────────────────────────────
const ckList = (checks) => (checks?.length
  ? `<ul class="cks">${checks.map((c) => `<li class="${c.pass === true ? 'y' : c.pass === false ? 'n' : 'q'}">${esc(c.label)}${c.note ? ` <small>— ${esc(c.note)}</small>` : ''}</li>`).join('')}</ul>`
  : '');
const ST = { pass: ['pass', '해당 ○'], fail: ['fail', '미해당'], na: ['na', '입력 없음'] };

function judge() {
  const r = judgeTransferHeavyDetail(state);
  const idx = r.isHeavy ? (r.surcharge === 0.3 ? 2 : 1) : (r.applicable === 'three' ? 2 : r.applicable === 'two' ? 1 : 0);
  const legend = [['1주택 이하·비조정', '중과 없음'], ['2주택 판정기', '§167의10·§167의11 · +20%p'], ['3주택 판정기', '§167의3·§167의4 · +30%p']]
    .map(([b, t], i) => `<div class="${i === idx ? 'on' : ''}"><b>${b}</b>${t}</div>`).join('');
  const prefix = r.prefix || '';

  const houseRows = r.houses.map((x) => `<tr>
      <td><b>${esc(x.h.label)}</b>${x.role === 'target' ? ' <span class="st bad">양도</span>' : ''}<br><small>${esc(KIND_LABEL[x.h.kind])}</small></td>
      <td class="c">${x.counted ? `<span class="st bad">산입${x.units > 1 ? ` ×${x.units}` : ''}</span>` : '<span class="st pass">제외</span>'}</td>
      <td>${esc(x.countReason)}${x.special ? `<div style="margin-top:6px"><span class="st ${x.special.ok ? 'pass' : 'fail'}">${esc(x.special.ho)} ${x.special.ok ? '요건 충족' : '요건 미충족'}</span> <small>${esc(x.special.title)}</small>${ckList(x.special.checks)}</div>` : ''}</td>
    </tr>`).join('');

  const itemRows = r.items.map((i) => `<tr class="${i.status === 'pass' ? 'pass' : ''}">
      <td class="c"><b>${esc(i.no)}</b></td>
      <td>${esc(i.title)}${i.status !== 'na' ? `<div class="hint">${esc(i.detail)}</div>${ckList(i.checks)}` : ''}</td>
      <td class="c"><span class="st ${ST[i.status][0]}">${ST[i.status][1]}</span></td>
    </tr>`).join('');

  const lawRows = LAW_104_7.map((l) => `<tr class="${l.no === r.lawHo ? 'pass' : ''}">
      <td class="c"><b>${l.no}</b></td><td>${esc(l.text)}</td><td class="c">+${l.add * 100}%p</td>
      <td class="c">${esc(l.decree)}${l.no === r.lawHo ? `<br><span class="st ${r.isHeavy ? 'bad' : 'pass'}">${r.isHeavy ? '적용' : '검토 → 제외'}</span>` : ''}</td>
    </tr>`).join('');

  $('result').innerHTML = `
    <div class="verdict ${r.isHeavy ? 'heavy' : 'light'}">
      <span class="tag">${r.isHeavy ? '중과 대상' : '중과 없음'}</span>
      <div class="head">${r.isHeavy ? `${r.heavyType} · 기본세율 +${(r.surcharge * 100).toFixed(0)}%p` : (r.rightRate ? `중과 아님 · ${esc(r.rightRate.label)}` : '중과 없음 (기본세율)')}</div>
      <div class="sub">${esc(r.summary)}<br>${r.isHeavy ? `장기보유특별공제 <b>배제</b> (법 §95②) · 법 §104⑦${r.lawHo}${r.shortTerm ? `<br><b>단기보유 비교과세</b>: ${esc(r.shortTerm.text)}` : ''}` : (r.rightRate ? '법 §104① 세율 적용' : '장기보유특별공제 적용 가능')}${r.article ? ` · 적용 조문: ${esc(r.article)}` : ''}</div>
    </div>
    <div class="legend">${legend}</div>

    <h4 class="sec">소득세법 §104⑦ — 어느 호에 해당하는가</h4>
    <table class="tb"><thead><tr><th>호</th><th>중과 대상 (모두 「주택」을 양도하는 경우)</th><th>가산</th><th>시행령</th></tr></thead><tbody>${lawRows}</tbody></table>
    <div class="hint">조합원입주권·분양권은 주택 수를 셀 때만 포함됩니다(2호·4호). 입주권·분양권 자체를 팔 때는 이 조항이 아니라 법 §104①의 세율(분양권 60~70%, 입주권 2년 이상 기본세율)이 적용됩니다.${r.isHeavy ? '' : (r.lawHo ? ' 표시된 호는 주택 수 기준으로 검토 대상이 된 호이며, 제외 사유에 해당해 중과하지 않습니다.' : '')}</div>

    <h4 class="sec">판정 단계</h4>
    <ol class="steps">${r.steps.map((s) => `<li><span class="n">${s.no}</span><div><b>${esc(s.title)}</b>${esc(s.text)}</div></li>`).join('')}</ol>

    <h4 class="sec">주택 수 계산 — 1세대 ${r.houseCount}주택${r.marriageDeduct ? ` (혼인 특례로 ${r.marriageDeduct}주택 차감)` : ''}</h4>
    <table class="tb"><thead><tr><th>주택</th><th>주택 수</th><th>사유 · 제외 요건 점검</th></tr></thead><tbody>${houseRows}</tbody></table>

    ${r.items.length ? `<h4 class="sec">양도주택의 호별 점검 — ${esc(prefix)}각 호</h4>
    <table class="tb"><thead><tr><th>호</th><th>중과 제외 주택</th><th>판정</th></tr></thead><tbody>${itemRows}</tbody></table>
    <div class="hint">하나라도 「해당 ○」이면 중과하지 않습니다. 「입력 없음」은 왼쪽에서 그 사유를 선택·체크하지 않았다는 뜻입니다.</div>` : ''}

    ${r.warnings.length ? `<ul class="warns">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <div class="lawref">${r.lawRef.map(esc).join(' · ')}</div>
    <div class="muted">※ 참고용 판정입니다. 조문은 2026.12.1. 개정분까지 반영했으며, 임대등록 요건·부칙 경과규정·세대 구성 등 사실관계에 따라 결과가 달라질 수 있으니 신고 전 반드시 조문과 증빙을 확인하세요.</div>`;
  $('empty').style.display = 'none';
  $('result').style.display = 'block';
}

// ── 이벤트 연결 ──────────────────────────────────────────────
$('formBody').addEventListener('input', onInput);
$('formBody').addEventListener('change', onInput);
$('formBody').addEventListener('click', (e) => {
  if (e.target.id === 'addBtn') {
    state.others.push(newHouse({ label: `보유주택${String.fromCharCode(65 + state.others.length)}`, price: 500_000_000 }));
    render();
  } else if (e.target.dataset.del !== undefined) {
    state.others.splice(Number(e.target.dataset.del), 1);
    render();
  }
});
document.querySelector('.presets').addEventListener('click', (e) => {
  const k = e.target.dataset.preset;
  if (!k) return;
  state = PRESETS[k]();
  render();
  judge();
});
$('judgeBtn').addEventListener('click', judge);

render();
