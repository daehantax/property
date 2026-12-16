/**
 * 양도소득세 다주택 중과 상세 판정기
 *   - 3주택 이상: 소득세법 시행령 §167의3 (기본세율 +30%p)
 *   - 2주택    : 소득세법 시행령 §167의10 (기본세율 +20%p)
 *   - 조합원입주권·분양권이 수에 포함되면 §167의4(합 3 이상) · §167의11(1주택+권리 1개)
 * 기준 조문: 2026.12.1. 개정분까지 반영된 시행령 원문 (호 번호는 조문 그대로 사용)
 *
 * ─ 판정 순서 (국세청 「2026 주택과 세금」 책 294쪽의 4단계와 같다) ─────────────
 *   1단계  양도주택이 조정대상지역에 있는가                       (법 §104⑦)
 *   2단계  주택 수 계산 — 제1호(지방 3억 이하)·제12호(소형신축 등) 주택은 수에서 뺀다
 *          → 3개 이상이면 §167의3, 2개면 §167의10 으로 간다
 *   3단계  양도주택이 그 조문의 「각 호」(중과 제외 주택)에 해당하는가
 *   4단계  어느 호에도 해당하지 않으면 중과 (+20%p / +30%p, 장기보유특별공제 배제)
 *
 * ※ 주의: 장기임대주택·상속주택 등(제2호~제8호의2)은 「주택 수에는 들어가지만」
 *         그 주택을 팔 때 중과하지 않는 주택이다. 주택 수에서 빠지는 것은 제1호·제12호뿐이다.
 *
 * ─ 입력 모델 ────────────────────────────────────────────
 *   input  = { saleDate, marriage:{ applies, date, newAcqDate }, target:House, others:House[] }
 *   House  = {
 *     label, owner:'self'|'spouse',
 *     kind: 'house'|'multi'(다가구)|'inway'(조합원입주권)|'presale'(분양권),
 *     units, multiAsOne          다가구: 가구 수 / 하나의 주택으로 보기(거주자 선택, ②1호)
 *     presaleAcqDate             분양권 취득일 (2021.1.1 이후 취득분만 주택 수 산입)
 *     coInheritMinor             공동상속주택 소수지분 (②2호 — 주택 수 제외)
 *     zone: 'capitalCity'|'metroCity'|'capitalRural'|'local'   (권역 — 아래 ZONES 참고)
 *     price                      양도 당시 기준시가(주택+부수토지)
 *     acqDate                    취득일
 *     special, sp                중과 제외 사유(SPECIALS)와 그 세부 입력
 *     ── 양도주택 전용 ──
 *     adjArea: 'none'|'gangnam4'|'table'|'otherAdj'   조정대상지역 구분
 *     preNoticeContract          제11호: 조정지역 공고일 이전 매매계약·계약금
 *     oneHouseSpecial            제13호(2주택은 제15호): §155·조특법 1세대1주택 특례로 비과세 요건 충족
 *     inRedevZone, sellToImprover  2주택 제9호 단서(정비구역 등)
 *     grace: { tlp, tlpApplied, tlpApproved, contractDate, deposit }   제12호의2 경과규정
 *   }
 */

import { REFORM2026 } from './constants.js';

export const SURCHARGE_2 = 0.20;
export const SURCHARGE_3 = 0.30;
export const LOCAL_LOW_PRICE = 300_000_000;      // 제1호: 지방 기준시가 3억원
export const TWO_HOUSE_SMALL_PRICE = 100_000_000; // §167의10 ① 9호: 기준시가 1억원
export const HEAVY_RESTART = '2026-05-10';        // 중과 재시행일 (2026.5.9까지 한시 유예)
export const APT_RENTAL_DEADLINE = '2027-12-31';  // §167의3 ⑪: 아파트 매입임대 양도기한

/**
 * 소득세법 §104⑦ 각 호 — 중과되는 것은 「조정대상지역에 있는 주택」을 양도할 때뿐이다.
 * 조합원입주권·분양권은 주택 수를 셀 때만 들어가고(2호·4호), 그 자체를 팔 때는 ⑦항 대상이 아니다.
 */
export const LAW_104_7 = [
  { no: '1호', add: 0.20, text: '조정대상지역 주택으로서 1세대 2주택에 해당하는 주택', decree: '시행령 §167의10' },
  { no: '2호', add: 0.20, text: '조정대상지역 주택으로서 1세대가 1주택과 조합원입주권 또는 분양권을 1개 보유한 경우의 해당 주택 (장기임대주택 등 제외)', decree: '시행령 §167의11' },
  { no: '3호', add: 0.30, text: '조정대상지역 주택으로서 1세대 3주택 이상에 해당하는 주택', decree: '시행령 §167의3' },
  { no: '4호', add: 0.30, text: '조정대상지역 주택으로서 1세대가 주택과 조합원입주권 또는 분양권을 보유하고 그 수의 합이 3 이상인 경우의 해당 주택 (장기임대주택 등 제외)', decree: '시행령 §167의4' },
];

/**
 * 조합원입주권·분양권 자체를 양도할 때의 세율 (법 §104①, 2021.6.1 이후 양도분 — 책 318쪽)
 *   분양권      : 1년 미만 70%, 1년 이상 60% (조정대상지역·주택 수와 무관)
 *   조합원입주권: 1년 미만 70%, 1년 이상 2년 미만 60%, 2년 이상 기본세율(6~45%)
 */
export function rightTransferRate(kind, acqDate, saleDate) {
  const known = isDate(acqDate) && isDate(saleDate);
  const y1 = known && heldYears(acqDate, saleDate, 1);
  const y2 = known && heldYears(acqDate, saleDate, 2);
  if (kind === 'presale') {
    if (!known) return { rate: null, label: '보유 1년 미만 70%, 1년 이상 60%' };
    return y1 ? { rate: 0.60, label: '60% (보유 1년 이상 분양권)' } : { rate: 0.70, label: '70% (보유 1년 미만 분양권)' };
  }
  if (!known) return { rate: null, label: '보유 1년 미만 70%, 2년 미만 60%, 2년 이상 기본세율' };
  if (!y1) return { rate: 0.70, label: '70% (보유 1년 미만 조합원입주권)' };
  if (!y2) return { rate: 0.60, label: '60% (보유 1년 이상 2년 미만 조합원입주권)' };
  return { rate: null, basic: true, label: '기본세율 6~45% (보유 2년 이상 조합원입주권)' };
}

/** 권역: capital=수도권 여부(임대주택 가액 한도 등), ho1=제1호(3억 이하 제외) 대상 지역 여부 */
export const ZONES = {
  capitalCity: { label: '수도권 (서울 / 인천·경기의 동 지역)', capital: true, ho1: false },
  capitalRural: { label: '수도권 중 경기도 읍·면, 인천 강화·옹진군', capital: true, ho1: true },
  metroCity: { label: '지방 광역시·세종시의 동 지역', capital: false, ho1: false },
  local: { label: '그 밖의 지방 (도 지역, 광역시 군, 세종 읍·면)', capital: false, ho1: true },
};

export const ADJ_AREAS = {
  none: { label: '조정대상지역 아님', adjusted: false, months: 4 },
  gangnam4: { label: '조정대상지역 — 서초·강남·송파·용산구', adjusted: true, months: 4 },
  table: { label: '조정대상지역 — 서울 21개구·경기 12개 지역 (2025.10.16 지정, 12호의2 표)', adjusted: true, months: 6 },
  otherAdj: { label: '조정대상지역 — 그 밖의 지역(신규 지정)', adjusted: true, months: 4 },
};

export const KIND_LABEL = { house: '주택', multi: '다가구주택', inway: '조합원입주권', presale: '분양권' };

/** 중과 제외 사유 목록. only2=true 는 2주택(§167의10)에서만 인정되는 사유 */
export const SPECIALS = {
  none: { label: '해당 없음 (일반 주택)' },
  rental: { label: '장기임대주택 (§167의3 ①2호 가~자목)', ho: '2호' },
  reducedRental: { label: '조특법 §97·§97의2·§98 감면대상 장기임대주택 (3호)', ho: '3호' },
  employee: { label: '장기사원용주택 — 종업원 무상제공 10년 (4호)', ho: '4호' },
  ctaReduced: { label: '조특법 감면주택 §77·§98의2·§99의2 등 (5호)', ho: '5호' },
  heritage: { label: '국가유산주택 (6호)', ho: '6호' },
  inherit: { label: '상속주택 — 상속일부터 5년 이내 (7호)', ho: '7호' },
  foreclosure: { label: '저당권 실행·대물변제 취득 — 3년 이내 (8호)', ho: '8호' },
  daycare: { label: '장기어린이집 — 5년 이상 사용 (8호의2)', ho: '8호의2' },
  h12: { label: '소형신축·준공후미분양·인구감소(관심)지역 주택 (12호) — 주택 수 제외', ho: '12호' },
  relocate: { label: '[2주택 전용] 취학·근무·질병 사유로 취득한 다른 시·군 주택 (§167의10 ①3호·§167의11 ①4호)', ho: '3호', only2: true },
  nonCapital155: { label: '[2주택 전용] §155⑧ 수도권 밖 주택 (§167의10 ①4호·§167의11 ①5호)', ho: '4호', only2: true },
  lawsuit: { label: '[2주택 전용] 소유권 소송 중이거나 판결로 취득 — 3년 이내 (§167의10 ①7호·§167의11 ①8호)', ho: '7호', only2: true },
};

/** 장기임대주택(①2호) 목별 요건표 */
export const RENTAL_TYPES = {
  ga: { mok: '가목', label: '가목 — 매입임대 5년 (2018.3.31까지 등록)', years: 5, minCount: 1, kind: '매입', priceBase: 'start', capital: 600_000_000, nonCapital: 300_000_000, rent5: true, regBy: '2018-03-31', aptDeadline: true, abolishedDeemed: true },
  na: { mok: '나목', label: '나목 — 기존 매입임대 2호 이상 (2003.10.29 이전 등록, 국민주택규모)', years: 5, minCount: 2, kind: '매입', priceBase: 'acq', capital: 300_000_000, nonCapital: 300_000_000, regBy: '2003-10-29', national: true, aptDeadline: true },
  da: { mok: '다목', label: '다목 — 건설임대 2호 이상 5년 (2018.3.31까지 등록)', years: 5, minCount: 2, kind: '건설', area: true, priceBase: 'start', capital: 600_000_000, nonCapital: 600_000_000, rent5: true, regBy: '2018-03-31', conv: true, abolishedDeemed: true },
  ra: { mok: '라목', label: '라목 — 지방 미분양 매입임대 5호 이상 (2008.6.11~2009.6.30 분양계약)', years: 5, minCount: 1, kind: '매입', area: true, priceBase: 'acq', capital: 300_000_000, nonCapital: 300_000_000, nonCapitalOnly: true, unsold0809: true, noAptAfter200711: true, noShortToLong: true, aptDeadline: true, abolishedDeemed: true },
  ma: { mok: '마목', label: '마목 — 장기일반민간임대 매입 (8년 · 2020.8.18 이후 등록분 10년)', years: 10, oldYears: 8, minCount: 1, kind: '매입', priceBase: 'start', capital: 600_000_000, nonCapital: 300_000_000, rent5: true, noAdjNewAcq: true, noAptAfter200711: true, noShortToLong: true, aptDeadline: true, abolishedDeemed: true },
  ba: { mok: '바목', label: '바목 — 장기일반민간임대 건설 2호 이상 (8년 · 2020.8.18 이후 등록분 10년)', years: 10, oldYears: 8, minCount: 2, kind: '건설', area: true, priceBase: 'start', capital: 900_000_000, nonCapital: 900_000_000, rent5: true, conv: true, noShortToLong: true },
  a: { mok: '아목', label: '아목 — 6년 단기민간임대 매입 (비아파트)', years: 6, minCount: 1, kind: '매입', priceBase: 'start', capital: 400_000_000, nonCapital: 200_000_000, rent5: true, noAdjNewAcq: true },
  ja: { mok: '자목', label: '자목 — 6년 단기민간임대 건설 2호 이상', years: 6, minCount: 2, kind: '건설', area: true, priceBase: 'start', capital: 600_000_000, nonCapital: 600_000_000, rent5: true },
};

/** 제12호 목별 */
export const H12_TYPES = {
  ga: '가목 — 소형 신축주택 (60㎡ 이하, 비아파트, 2024.1.10~2027.12.31 취득·준공)',
  na: '나목 — 지방 준공 후 미분양주택 (85㎡ 이하·7억 이하, 2024.1.10~2027.12.31 취득)',
  da: '다목 — 인구감소지역 주택 (2026.1.1 이후 취득)',
  ra: '라목 — 인구감소관심지역 주택 (2026.1.1 이후 취득)',
};

// ── 날짜 도우미 (모두 'YYYY-MM-DD' 문자열. ISO 형식이라 문자열 비교 = 날짜 비교) ──────────
const pad = (n) => String(n).padStart(2, '0');
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();   // 그 달의 말일 (2/30 같은 날짜 방지)
  return `${ny}-${pad(nm)}-${pad(Math.min(d, last))}`;
}
export const addYears = (s, n) => addMonths(s, n * 12);
export function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
/** from 부터 to 까지 「n년 이상」인가 (취득일·임대개시일 당일을 포함해 센다) */
const heldYears = (from, to, n) => isDate(from) && isDate(to) && to >= addDays(addYears(from, n), -1);
const dot = (s) => (isDate(s) ? s.replace(/-/g, '.') : '미입력');
const eok = (n) => {
  const e = n / 100_000_000;
  return `${Number.isInteger(e) ? e : e.toFixed(1)}억원`;
};
const won = (n) => `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;

/** 체크 한 줄: pass=true(충족) / false(미충족) / null(판정 보류·확인 필요) */
const ck = (label, pass, note = '') => ({ label, pass, note });
// 미입력(null)은 충족으로 보지 않는다 — 날짜·금액을 넣지 않은 채 「중과 없음」이 나오는 것을 막기 위함
const allPass = (checks) => checks.every((c) => c.pass === true);

/**
 * §167의3 ⑪ — 아파트 매입임대주택의 중과배제 양도기한
 * 기본 2027.12.31. 다만 아래 날짜가 더 늦으면 그 날까지.
 */
export function aptRentalDeadline(sp = {}) {
  const cands = [{ date: APT_RENTAL_DEADLINE, why: '기본 기한 (⑪ 본문)' }];
  if (isDate(sp.dutyEndDate) && sp.dutyEndDate >= '2027-01-01') {
    cands.push({ date: addYears(sp.dutyEndDate, 1), why: `임대의무기간이 2027.1.1 이후 종료 → 등록말소일(${dot(sp.dutyEndDate)})부터 1년 (⑪1호)` });
  }
  if (isDate(sp.newAdjNotice) && sp.newAdjNotice >= '2027-01-01') {
    cands.push({ date: addYears(sp.newAdjNotice, 1), why: `2027.1.1 이후 조정대상지역 신규 지정 → 공고일(${dot(sp.newAdjNotice)})부터 1년 (⑪2호)` });
  }
  if (isDate(sp.transferNotice)) {
    cands.push({ date: addYears(sp.transferNotice, 1), why: `재건축·재개발 등 정비사업 대상 → 이전고시일(${dot(sp.transferNotice)})부터 1년 (⑪3호)` });
  }
  cands.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { date: cands[0].date, why: cands[0].why, expropriated: !!sp.expropriated };
}

/**
 * 장기일반민간임대(마목·바목) 임대기간 8년 → 10년 경계일.
 * 근거: 소득세법 시행령 부칙(2020.10.7. 개정) 제5조 — 「2020년 8월 18일 전에」 민특법 §5에 따라 등록을 신청
 *       (임대주택 추가를 위한 등록사항 변경 신고 포함)한 민간임대주택은 종전 규정(8년)에 따른다.
 *       같은 부칙 제4조② — 2020.8.18 이후 등록 신청분은 개정규정(10년) 적용.
 */
export const LONG_RENTAL_10Y_FROM = '2020-08-18';
/**
 * 목별 필요 임대기간(년). 마목·바목은 등록일이 2020.8.17 이전이면 8년, 이후(또는 등록일 미입력)면 10년.
 * 등록일을 모르면 납세자에게 불리한 10년으로 본다.
 */
export function rentalYearsRequired(type, regDate) {
  const T = RENTAL_TYPES[type] || RENTAL_TYPES.ga;
  if (T.oldYears && isDate(regDate) && regDate < LONG_RENTAL_10Y_FROM) return T.oldYears;
  return T.years;
}

/**
 * 장기임대주택(①2호) 요건 판정
 * @param role 'target'(이 주택을 양도) | 'other'(다른 주택을 양도 — ④항에 따라 임대기간 미충족이어도 인정)
 */
export function evalRental(h, role, saleDate) {
  const sp = h.sp || {};
  const T = RENTAL_TYPES[sp.type] || RENTAL_TYPES.ga;
  const zone = ZONES[h.zone] || ZONES.capitalCity;
  const checks = [];
  const warnings = [];
  const years = rentalYearsRequired(sp.type, sp.regDate);   // 마목·바목: 등록일에 따라 8년 또는 10년
  const abolished = !!sp.abolished || !!sp.isApt;   // 민특법 부칙(법률 17482호) §5① 적용 = 폐지된 유형

  checks.push(ck('사업자등록(소득세법 §168) + 임대사업자등록(민특법 §5)', sp.registered !== false, sp.registered === false ? '두 가지 등록을 모두 해야 함' : ''));
  if (T.regBy) {
    checks.push(ck(`${dot(T.regBy)}까지 사업자등록등`, isDate(sp.regDate) ? sp.regDate <= T.regBy : null, `등록일 ${dot(sp.regDate)}`));
  }
  if (T.minCount > 1) {
    checks.push(ck(`${T.kind}임대주택 ${T.minCount}호 이상 임대`, (Number(sp.count) || 0) >= T.minCount, `임대 호수 ${Number(sp.count) || 0}호`));
  }
  if (T.national) checks.push(ck('국민주택규모(전용 85㎡ 이하 등)', !!sp.national));
  if (T.area) checks.push(ck('대지 298㎡ 이하 · 주택 연면적(공동주택은 전용면적) 149㎡ 이하', !!sp.areaOk));
  if (T.nonCapitalOnly) checks.push(ck('수도권 밖 소재', !zone.capital));
  if (T.unsold0809) {
    checks.push(ck('미분양주택으로서 2008.6.11~2009.6.30 최초 분양계약·계약금 납부', !!sp.unsoldOk));
    checks.push(ck('같은 시·군에 미분양매입임대 5호 이상 (가목 5호·나목 2호 이상과 합산 가능)', !!sp.same5));
  }

  // 가액 요건
  const limit = zone.capital ? T.capital : T.nonCapital;
  const baseLabel = T.priceBase === 'acq' ? '취득 당시' : '임대개시일 당시';
  const refPrice = Number(sp.priceRef) || 0;
  checks.push(ck(`${baseLabel} 기준시가 ${eok(limit)} 이하${T.capital !== T.nonCapital ? (zone.capital ? ' (수도권)' : ' (수도권 밖)') : ''}`,
    refPrice > 0 ? refPrice <= limit : null, refPrice > 0 ? won(refPrice) : '기준시가 미입력'));
  if (T.rent5) checks.push(ck('임대료등 증가율 5% 이하 (증액 후 1년 내 재증액 금지)', sp.rent5 !== false));

  // 제외 사유 (해당하면 탈락)
  if (T.noAdjNewAcq) {
    checks.push(ck('1주택 이상 보유 상태에서 2018.9.14 이후 새로 취득한 조정대상지역 주택이 아닐 것 (공고일 이전 계약분은 예외)', !sp.adjNewAcq));
  }
  if (T.noAptAfter200711) {
    const bad = !!sp.isApt && isDate(sp.regDate) && sp.regDate >= '2020-07-11';
    const badShort = sp.type === 'ra' && !!sp.oldShort && isDate(sp.regDate) && sp.regDate >= '2020-07-11';
    checks.push(ck('2020.7.11 이후 등록 신청한 아파트 장기일반 매입임대(라목은 단기임대 포함)가 아닐 것', !(bad || badShort), `등록일 ${dot(sp.regDate)}`));
  }
  if (T.noShortToLong) checks.push(ck('2020.7.11 이후 단기 → 장기일반으로 변경 신고한 주택이 아닐 것', !sp.shortToLong));
  if (sp.type === 'a' && sp.isApt) checks.push(ck('6년 단기민간임대는 아파트 제외 (민특법 §2 6호의2)', false));

  // 임대기간 요건
  let periodOk; let periodNote;
  const volOk = isDate(sp.volCancelDate);
  const autoEnded = isDate(sp.dutyEndDate) && isDate(saleDate) && sp.dutyEndDate <= saleDate;
  if (volOk) {
    // 사목: 자진말소 — 임대의무기간 1/2 이상 임대 + 말소 후 1년 이내 양도
    const can = T.abolishedDeemed && abolished;
    periodOk = can && !!sp.halfServed;
    periodNote = can
      ? `자진말소(${dot(sp.volCancelDate)}) — 임대의무기간 1/2 이상 임대 ${sp.halfServed ? '충족' : '미충족'} (사목·⑤2호 라목)`
      : '자진말소 특례(사목)는 가·다·라·마목의 폐지유형(종전 단기, 아파트 장기일반 매입)만 적용';
    if (can && role === 'target') {
      const dl = addYears(sp.volCancelDate, 1);
      checks.push(ck(`등록 말소 후 1년 이내 양도 (기한 ${dot(dl)})`, isDate(saleDate) ? saleDate <= dl : null, `양도일 ${dot(saleDate)}`));
    }
  } else if (autoEnded && T.abolishedDeemed && abolished) {
    periodOk = true;
    periodNote = `임대의무기간 종료일(${dot(sp.dutyEndDate)}) 자동말소 → 임대기간요건 충족으로 간주 (①2호 단서)`;
  } else if (T.conv && sp.conv) {
    periodOk = true;
    periodNote = '분양전환(임대사업자에게 매각 포함)하는 건설임대주택';
  } else {
    const end = autoEnded ? sp.dutyEndDate : saleDate;
    periodOk = isDate(sp.startDate) && isDate(end) ? heldYears(sp.startDate, end, years) : null;
    periodNote = `임대개시일 ${dot(sp.startDate)} ~ ${dot(end)} (등록 후 실제 임대한 날부터 계산, ③항)`;
  }
  if (role === 'other' && periodOk !== true && !volOk) {
    // ④항: 일반주택을 먼저 양도할 때는 임대기간을 아직 못 채워도 장기임대주택으로 본다
    checks.push(ck(`${years}년 이상 임대`, true, `아직 미충족이어도 인정(④항). ${periodNote}`));
    warnings.push(`${h.label}: 일반주택 양도 후 임대기간(${years}년)을 채우지 못하면 그 사유가 생긴 달의 말일부터 2개월 이내에 중과세액과의 차액을 신고·납부해야 합니다 (⑤항). 임대의무호수를 6개월 넘게 임대하지 않은 경우도 같습니다.`);
  } else {
    checks.push(ck(`${years}년 이상 임대`, periodOk, periodNote));
  }
  if (T.oldYears) {
    warnings.push(isDate(sp.regDate)
      ? `${h.label}: ${T.mok} 임대기간을 ${years}년으로 판정했습니다 (등록일 ${dot(sp.regDate)} — 2020.8.18 전 등록 신청분은 종전 8년, 2020.8.18 이후는 10년. 임대주택 추가를 위한 변경 신고일 포함 — 2020.10.7 개정 시행령 부칙 §4②·§5).`
      : `${h.label}: ${T.mok}은 등록일에 따라 임대기간이 8년(2020.8.17 이전 등록) 또는 10년입니다. 등록일을 입력하지 않아 10년으로 판정했습니다.`);
  }
  if (sp.type === 'ga') warnings.push(`${h.label}: 가목의 기준시가 6억(3억) 요건은 2011.10.13 이전 등록분은 「취득 당시」 기준입니다 (책 300쪽).`);

  // 아파트 매입임대 양도기한 (가목2)·나목2)·라목8)·마목4))
  let deadline = null;
  if (T.aptDeadline && sp.isApt) {
    if (volOk && sp.type !== 'na') {
      checks.push(ck('아파트 매입임대 양도기한', true, '사목(자진말소) 해당 → 말소 후 1년 기한을 적용'));
    } else {
      deadline = aptRentalDeadline(sp);
      if (role === 'target') {
        const ok = deadline.expropriated || (isDate(saleDate) ? saleDate <= deadline.date : null);
        checks.push(ck(`아파트 매입임대는 ${dot(deadline.date)}까지 양도 (⑪항)`, ok,
          deadline.expropriated ? '정비사업 협의·수용재결·매도청구로 양도 → 기한 내 양도로 간주 (⑪3호 단서)' : deadline.why));
      } else {
        warnings.push(`${h.label}: 아파트 매입임대주택 — 이 임대주택 자체를 팔 때는 ${dot(deadline.date)}까지 양도해야 중과가 배제됩니다 (⑪항, ${deadline.why}).`);
      }
    }
  }

  return { ok: allPass(checks), ho: `2호 ${T.mok}${volOk && T.abolishedDeemed && abolished ? '·사목' : ''}`, title: `장기임대주택 ${T.label}`, checks, warnings, deadline };
}

/**
 * 제5호 — 조세특례제한법에 따라 양도소득세가 감면되는 주택 (조문별 요건표)
 *   from~to : 최초 매매계약·계약금 납부일(또는 취득일)이 들어가야 하는 기간
 *   책 303~305쪽의 설명을 기본으로 하고, 책에 기간이 없는 §98의5~§98의8·§99의3은 조문 내용을 옮겼다.
 */
export const CTA_TYPES = {
  a77: { art: '§77', label: '§77 — 공익사업용 토지 등 (수용·협의양도)', kind: 'public' },
  a98_2: { art: '§98의2', label: '§98의2 — 지방 미분양주택 (2008.11.3~2010.12.31 취득)', from: '2008-11-03', to: '2010-12-31', nonCapital: true,
    confirm: '사업주체와 최초로 매매계약을 맺은 미분양주택 (계약서에 시장·군수·구청장의 미분양주택 확인 날인)' },
  a98_3: { art: '§98의3', label: '§98의3 — 서울 밖 미분양주택 (2009.2.12~2010.2.11 계약)', from: '2009-02-12', to: '2010-02-11', fromNonRes: '2009-03-16', outsideSeoul: true,
    confirm: '사업주체등과 최초로 매매계약을 맺은 미분양주택·신축주택 (미분양주택 확인 날인)',
    extra: '수도권 과밀억제권역 안이면 대지 660㎡ 이하·주택 연면적 149㎡ 이하 (과밀억제권역 밖이면 면적 제한 없음)' },
  a98_5: { art: '§98의5', label: '§98의5 — 수도권 밖 미분양주택 (2010.5.14~2011.4.30 계약)', from: '2010-05-14', to: '2011-04-30', nonCapital: true,
    confirm: '2010.2.11 현재 미분양주택을 사업주체등과 최초로 매매계약 (미분양주택 확인 날인)' },
  a98_6: { art: '§98의6', label: '§98의6 — 준공 후 미분양주택 (2011.12.31까지 계약)', from: '2011-03-29', to: '2011-12-31', priceLimit: 600_000_000, priceLabel: '취득 당시 기준시가', areaLimit: 149,
    confirm: '준공 후 미분양주택으로서 ① 사업주체등이 2년 이상 임대한 주택을 최초 매매계약으로 취득했거나 ② 최초 매매계약으로 취득해 5년 이상 임대한 주택 (확인 날인)' },
  a98_7: { art: '§98의7', label: '§98의7 — 미분양주택 (2012.9.24~2012.12.31 계약, 9억 이하)', from: '2012-09-24', to: '2012-12-31', priceLimit: 900_000_000, priceLabel: '취득가액',
    confirm: '2012.9.24 현재 미분양주택을 사업주체등과 최초로 매매계약 (미분양주택 확인 날인)' },
  a98_8: { art: '§98의8', label: '§98의8 — 준공 후 미분양주택 (2015년 계약, 6억·135㎡ 이하, 5년 임대)', from: '2015-01-01', to: '2015-12-31', priceLimit: 600_000_000, priceLabel: '취득가액', areaLimit: 135,
    confirm: '2014.12.31 현재 준공 후 미분양주택을 사업주체등과 최초로 매매계약 (준공 후 미분양주택 확인 날인)',
    extra: '취득 후 임대사업자 등록을 하고 5년 이상 임대했음' },
  a99: { art: '§99', label: '§99 — 신축주택 (1998.5.22~1999.6.30, 국민주택은 ~1999.12.31)', from: '1998-05-22', to: '1999-06-30', toNational: '1999-12-31', selfBuilt: true,
    confirm: '자기가 건설한 신축주택(주택조합·정비조합 조합원 포함)이거나 주택건설사업자와 최초로 매매계약을 맺고 계약금을 납부한 신축주택',
    extra: '고급주택(당시 기준)에 해당하지 않음' },
  a99_2: { art: '§99의2', label: '§99의2 — 신축·미분양·1세대1주택자의 주택 (2013.4.1~2013.12.31 계약)', from: '2013-04-01', to: '2013-12-31', priceLimit: 600_000_000, priceLabel: '취득가액', areaLimit: 85, priceOrArea: true,
    confirm: '신축주택·미분양주택 또는 1세대1주택자의 주택을 최초로 매매계약 (시장·군수·구청장의 감면대상주택 확인 날인)' },
  a99_3: { art: '§99의3', label: '§99의3 — 신축주택 (2001.5.23~2003.6.30, 서울·과천·5대 신도시는 ~2002.12.31)', from: '2001-05-23', to: '2003-06-30', toSeoul5: '2002-12-31', selfBuilt: true,
    confirm: '자기가 건설한 신축주택(주택조합·정비조합 조합원 포함)이거나 주택건설사업자와 최초로 매매계약을 맺고 계약금을 납부한 신축주택',
    extra: '고가주택(당시 기준 고급주택)에 해당하지 않음' },
};

/** 제5호(조특법 감면주택) 요건 판정 */
export function evalCta(h, role, saleDate) {
  const sp = h.sp || {};
  const C = CTA_TYPES[sp.cta] || CTA_TYPES.a99_2;
  const zone = ZONES[h.zone] || ZONES.capitalCity;
  const checks = [];
  const warnings = [];
  if (C.kind === 'public') {
    // §77: 사업인정고시일부터 소급하여 2년 이전에 취득한 주택을 공익사업 시행자 등에게 양도 (책 303쪽)
    const lim = isDate(sp.noticeDate) ? addYears(sp.noticeDate, -2) : null;
    checks.push(ck('사업인정고시일부터 소급하여 2년 이전에 취득', lim && isDate(h.acqDate) ? h.acqDate <= lim : null, `사업인정고시일 ${dot(sp.noticeDate)}${lim ? ` → ${dot(lim)} 이전 취득 필요` : ''} · 취득일 ${dot(h.acqDate)}`));
    checks.push(ck('공익사업 시행자에게 양도 / 정비구역 토지등을 사업시행자에게 양도 / 토지보상법 등에 따른 수용 중 하나', !!sp.c1));
    if (role === 'target') {
      checks.push(ck('2026.12.31 이전 양도 (감면 적용기한)', isDate(saleDate) ? (saleDate <= '2026-12-31' ? true : null) : null,
        isDate(saleDate) && saleDate > '2026-12-31' ? '2027년 이후 양도 — 적용기한 연장 여부를 조문에서 확인해야 함' : `양도일 ${dot(saleDate)}`));
    }
    warnings.push(`${h.label}: §77 감면은 수용·협의양도되는 그 주택에 적용됩니다. 사업인정고시일 전에 협의 양도한 경우 등 세부 요건은 조문을 확인하세요.`);
  } else {
    let to = C.to;
    if (C.toNational && sp.national) to = C.toNational;
    if (C.toSeoul5 && sp.seoul5) to = C.toSeoul5;
    const from = C.fromNonRes && sp.nonResident ? C.fromNonRes : C.from;
    const inWin = (d) => isDate(d) && d >= from && d <= to;
    const any = isDate(sp.contractDate) || isDate(h.acqDate);
    checks.push(ck(`${dot(from)}~${dot(to)} 기간 중 ${C.selfBuilt ? '최초 매매계약·계약금 납부 (자기 건설은 사용승인·사용검사)' : '최초 매매계약·계약금 납부 또는 취득'}`,
      any ? (inWin(sp.contractDate) || (!C.selfBuilt && inWin(h.acqDate))) : null, `계약일 ${dot(sp.contractDate)} · 취득일 ${dot(h.acqDate)}`));
    if (C.nonCapital) checks.push(ck('수도권 밖 소재', !zone.capital));
    if (C.outsideSeoul) checks.push(ck('서울특별시 밖 소재', !!sp.outsideSeoul));
    const price = Number(sp.acqPrice) || 0;
    const area = Number(sp.area) || 0;
    if (C.priceOrArea) {
      const pOk = price > 0 && price <= C.priceLimit;
      const aOk = area > 0 && area <= C.areaLimit;
      checks.push(ck(`${C.priceLabel} ${eok(C.priceLimit)} 이하 또는 연면적(공동주택은 전용면적) ${C.areaLimit}㎡ 이하 — 둘 중 하나`, price > 0 || area > 0 ? (pOk || aOk) : null, `${won(price)} · ${area}㎡`));
    } else {
      if (C.priceLimit) checks.push(ck(`${C.priceLabel} ${eok(C.priceLimit)} 이하`, price > 0 ? price <= C.priceLimit : null, won(price)));
      if (C.areaLimit) checks.push(ck(`주택 연면적(공동주택은 전용면적) ${C.areaLimit}㎡ 이하`, area > 0 ? area <= C.areaLimit : null, `${area}㎡`));
    }
    checks.push(ck(C.confirm, !!sp.c1));
    if (C.extra) checks.push(ck(C.extra, !!sp.c2));
    warnings.push(`${h.label}: 조특법 ${C.art} 감면주택은 감면(과세특례) 기간이 지난 뒤 양도해도 「감면되는 주택」이면 중과 제외 대상입니다. 매매계약서의 확인 날인 등 증빙을 갖추고, 세부 요건은 조특법 ${C.art}와 시행령을 확인하세요.`);
  }
  return { ok: allPass(checks), ho: `5호 (조특법 ${C.art})`, title: `조특법 감면주택 ${C.label}`, checks, warnings };
}

/** 제12호(주택 수에도 넣지 않는 주택) 요건 판정 */
export function evalH12(h) {
  const sp = h.sp || {};
  const zone = ZONES[h.zone] || ZONES.capitalCity;
  const checks = [];
  const acq = h.acqDate;
  const inWin = (d) => (isDate(d) ? d >= '2024-01-10' && d <= '2027-12-31' : null);
  const area = Number(sp.area) || 0;
  const price = Number(sp.acqPrice) || 0;
  if (sp.sub === 'na') {
    checks.push(ck('2024.1.10~2027.12.31 취득', inWin(acq), `취득일 ${dot(acq)}`));
    checks.push(ck('전용면적 85㎡ 이하', area > 0 ? area <= 85 : null, `${area}㎡`));
    checks.push(ck('취득가액 7억원 이하', price > 0 ? price <= 700_000_000 : null, won(price)));
    checks.push(ck('수도권 밖 소재', !zone.capital));
    checks.push(ck('재정경제부령 요건 (사업주체가 선착순 공급 · 계약서에 지자체 미분양 확인 날인 등)', !!sp.etcOk));
  } else if (sp.sub === 'da') {
    const lim = zone.capital ? 400_000_000 : 900_000_000;
    checks.push(ck('2026.1.1 이후 취득', isDate(acq) ? acq >= '2026-01-01' : null, `취득일 ${dot(acq)}`));
    checks.push(ck('취득 당시 인구감소지역 (수도권은 접경지역만, 광역시는 군 지역만)', !!sp.areaOk));
    checks.push(ck('취득 전 보유 주택(입주권·분양권으로 공급받을 주택 포함)과 다른 시·군·구', !!sp.diffSigungu));
    checks.push(ck(`취득일 현재 기준시가 ${eok(lim)} 이하${zone.capital ? ' (수도권 인구감소지역)' : ' (수도권 밖 인구감소지역)'}`, price > 0 ? price <= lim : null, won(price)));
  } else if (sp.sub === 'ra') {
    checks.push(ck('2026.1.1 이후 취득', isDate(acq) ? acq >= '2026-01-01' : null, `취득일 ${dot(acq)}`));
    checks.push(ck('수도권 밖 소재', !zone.capital));
    checks.push(ck('취득 당시 인구감소관심지역 (광역시는 군 지역만)', !!sp.areaOk));
    checks.push(ck('취득 전 보유 주택과 다른 시·군·구', !!sp.diffSigungu));
    checks.push(ck('취득일 현재 기준시가 4억원 이하', price > 0 ? price <= 400_000_000 : null, won(price)));
  } else {
    const lim = zone.capital ? 600_000_000 : 300_000_000;
    checks.push(ck('2024.1.10~2027.12.31 취득', inWin(acq), `취득일 ${dot(acq)}`));
    checks.push(ck('2024.1.10~2027.12.31 준공', inWin(sp.builtDate), `준공일 ${dot(sp.builtDate)}`));
    checks.push(ck('전용면적 60㎡ 이하', area > 0 ? area <= 60 : null, `${area}㎡`));
    checks.push(ck(`취득가액 ${eok(lim)} 이하${zone.capital ? ' (수도권)' : ' (수도권 밖)'}`, price > 0 ? price <= lim : null, won(price)));
    checks.push(ck('아파트가 아닐 것 (도시형 생활주택인 아파트는 가능)', !sp.isApt));
    checks.push(ck('재정경제부령 요건 (사업주체·분양사업자로부터 최초 매매계약, 계약 전 입주 사실 없음 등)', !!sp.etcOk));
  }
  const mok = { ga: '가목', na: '나목', da: '다목', ra: '라목' }[sp.sub] || '가목';
  return { ok: allPass(checks), ho: `12호 ${mok}`, title: H12_TYPES[sp.sub] || H12_TYPES.ga, checks, warnings: [] };
}

/**
 * 주택 한 채의 「중과 제외 사유」 판정 (special 값에 따라 분기)
 * @returns null(사유 없음) | { key, ok, ho, title, checks, warnings, only2 }
 */
export function evalSpecial(h, role, saleDate) {
  const sp = h.sp || {};
  const key = h.special || 'none';
  const S = SPECIALS[key];
  if (!S || key === 'none') return null;
  let r;
  if (key === 'rental') r = evalRental(h, role, saleDate);
  else if (key === 'h12') r = evalH12(h);
  else if (key === 'ctaReduced') r = evalCta(h, role, saleDate);
  else {
    const checks = [];
    const warnings = [];
    const lenient = role === 'other';   // ④항: 일반주택 양도 시 의무기간 미충족이어도 인정
    if (key === 'reducedRental') {
      checks.push(ck('조특법 §97·§97의2·§98에 따라 양도소득세가 감면되는 임대주택 + 국민주택', sp.confirm !== false));
      const ok5 = heldYears(sp.startDate, saleDate, 5);
      checks.push(ck('5년 이상 임대', lenient ? true : (isDate(sp.startDate) ? ok5 : null), lenient && !ok5 ? '미충족이어도 인정(④항) — 사후 미충족 시 추징(⑤항)' : `임대개시일 ${dot(sp.startDate)}`));
      if (sp.isApt) {
        const dl = aptRentalDeadline(sp);
        if (role === 'target') checks.push(ck(`아파트 매입임대는 ${dot(dl.date)}까지 양도 (3호 후단·⑪항)`, dl.expropriated || (isDate(saleDate) ? saleDate <= dl.date : null), dl.why));
        else warnings.push(`${h.label}: 아파트 매입임대 — 이 주택 자체는 ${dot(dl.date)}까지 양도해야 중과 배제 (3호 후단)`);
      }
    } else if (key === 'employee') {
      checks.push(ck('종업원(특수관계인 제외)에게 무상 제공하는 사용자 소유 주택', sp.confirm !== false));
      const ok10 = heldYears(sp.startDate, saleDate, 10);
      checks.push(ck('무상제공기간 10년 이상', lenient ? true : (isDate(sp.startDate) ? ok10 : null), lenient && !ok10 ? '미충족이어도 인정(④항) — 사후 미충족 시 추징(⑤항)' : `무상제공 개시일 ${dot(sp.startDate)}`));
    } else if (key === 'heritage') {
      checks.push(ck('§155⑥1호 국가유산주택 (지정·등록 문화유산 등)', sp.confirm !== false));
    } else if (key === 'inherit') {
      checks.push(ck('§155②에 해당하는 상속주택 (피상속인의 주택이 여럿이면 선순위 1채)', sp.confirm !== false));
      const dl = isDate(sp.inheritDate) ? addYears(sp.inheritDate, 5) : null;
      checks.push(ck('상속받은 날부터 5년이 지나지 않았을 것', dl && isDate(saleDate) ? saleDate <= dl : null, `상속일 ${dot(sp.inheritDate)}${dl ? ` → ${dot(dl)}까지` : ''}`));
    } else if (key === 'foreclosure') {
      checks.push(ck('저당권 실행 또는 채권변제를 대신하여 취득한 주택', sp.confirm !== false));
      const dl = isDate(h.acqDate) ? addYears(h.acqDate, 3) : null;
      checks.push(ck('취득일부터 3년이 지나지 않았을 것', dl && isDate(saleDate) ? saleDate <= dl : null, `취득일 ${dot(h.acqDate)}${dl ? ` → ${dot(dl)}까지` : ''}`));
    } else if (key === 'daycare') {
      checks.push(ck('영유아보육법 §13① 인가(가목) 또는 §24② 국공립 위탁(나목) + 고유번호 부여', sp.confirm !== false));
      const end = isDate(sp.stopDate) ? sp.stopDate : saleDate;
      const ok5 = heldYears(sp.startDate, end, 5);
      checks.push(ck('5년 이상 어린이집으로 사용 (가목↔나목 전환 시 기간 합산)', lenient ? true : (isDate(sp.startDate) ? ok5 : null), lenient && !ok5 ? '미충족이어도 인정(④항) — 사후 미충족 시 추징(⑤항)' : `사용 개시일 ${dot(sp.startDate)}`));
      if (isDate(sp.stopDate)) {
        const dl = addMonths(sp.stopDate, 6);
        checks.push(ck('어린이집으로 사용하지 않게 된 날부터 6개월 이내', isDate(saleDate) ? saleDate <= dl : null, `사용 종료일 ${dot(sp.stopDate)} → ${dot(dl)}까지`));
      }
    } else if (key === 'relocate') {
      checks.push(ck('세대원 일부가 취학·근무상 형편·질병 요양 등 부득이한 사유로 다른 시·군으로 주거 이전하기 위해 취득 (학교·직장·요양지와 같은 시·군 소재)', sp.confirm !== false));
      const p = Number(sp.acqPrice) || 0;
      checks.push(ck('취득 당시 기준시가 3억원 이하', p > 0 ? p <= 300_000_000 : null, won(p)));
      checks.push(ck('취득 후 1년 이상 거주', !!sp.lived1y));
      if (isDate(sp.reasonEndDate)) {
        const dl = addYears(sp.reasonEndDate, 3);
        checks.push(ck('사유가 해소된 날부터 3년이 지나지 않았을 것', isDate(saleDate) ? saleDate <= dl : null, `사유 해소일 ${dot(sp.reasonEndDate)} → ${dot(dl)}까지`));
      } else checks.push(ck('사유가 해소된 날부터 3년이 지나지 않았을 것', true, '사유 계속 중(해소일 미입력)'));
    } else if (key === 'nonCapital155') {
      checks.push(ck('§155⑧에 따른 수도권 밖 소재 주택 (취학·근무상 형편 등 부득이한 사유로 취득)', sp.confirm !== false));
      checks.push(ck('수도권 밖 소재', !(ZONES[h.zone] || {}).capital));
    } else if (key === 'lawsuit') {
      if (isDate(sp.judgmentDate)) {
        const dl = addYears(sp.judgmentDate, 3);
        checks.push(ck('소송 결과로 취득한 주택 — 확정판결일부터 3년이 지나지 않았을 것', isDate(saleDate) ? saleDate <= dl : null, `확정판결일 ${dot(sp.judgmentDate)} → ${dot(dl)}까지`));
      } else checks.push(ck('주택 소유권에 관한 소송이 진행 중', sp.confirm !== false, '확정판결일 미입력 = 소송 진행 중으로 봄'));
    }
    r = { ok: allPass(checks), ho: S.ho, title: S.label, checks, warnings };
  }
  return { key, only2: !!S.only2, ...r };
}

/** 제12호의2 — 2026.5.9 한시 유예 종료에 따른 경과규정 (보유기간 2년 이상 주택) */
export function evalGrace(target, saleDate) {
  const g = target.grace || {};
  const area = ADJ_AREAS[target.adjArea] || ADJ_AREAS.none;
  const months = area.months;
  const held2 = heldYears(target.acqDate, saleDate, 2);
  const checks = [ck('보유기간 2년 이상 (재개발·재건축 조합원의 신축주택은 기존 건물 취득일부터)', isDate(target.acqDate) && isDate(saleDate) ? held2 : null, `취득일 ${dot(target.acqDate)} ~ 양도일 ${dot(saleDate)}`)];
  let mok = '가목';
  if (isDate(saleDate) && saleDate <= '2026-05-09') {
    checks.push(ck('2026.5.9까지 양도 (가목)', true, `양도일 ${dot(saleDate)}`));
  } else if (g.tlp) {
    mok = '나목';
    checks.push(ck('토지거래허가 대상 — 2026.5.9까지 허가 신청 (나목1)', !!g.tlpApplied));
    checks.push(ck('그 신청에 대한 토지거래허가를 받았을 것 (나목2)', !!g.tlpApproved));
    checks.push(ck('매매계약 체결 + 계약금 수령 증빙 (나목3)', !!g.deposit && isDate(g.contractDate), `계약일 ${dot(g.contractDate)}`));
    if (isDate(g.contractDate)) {
      const dl = g.contractDate >= HEAVY_RESTART
        ? (months === 6 ? '2026-11-09' : '2026-09-09')
        : addMonths(g.contractDate, months);
      checks.push(ck(`${dot(dl)}까지 양도 (나목4 — ${g.contractDate >= HEAVY_RESTART ? '2026.5.10 이후 계약분은 고정 기한' : `계약일부터 ${months}개월`})`, isDate(saleDate) ? saleDate <= dl : null, `양도일 ${dot(saleDate)}`));
    }
  } else {
    mok = '다목';
    checks.push(ck('2026.5.9까지 매매계약 체결 + 계약금 수령 증빙 (다목1)', !!g.deposit && isDate(g.contractDate) && g.contractDate <= '2026-05-09', `계약일 ${dot(g.contractDate)}`));
    if (isDate(g.contractDate)) {
      const dl = addMonths(g.contractDate, months);
      checks.push(ck(`계약일부터 ${months}개월 이내(${dot(dl)}까지) 양도 (다목2)`, isDate(saleDate) ? saleDate <= dl : null, `양도일 ${dot(saleDate)}`));
    }
  }
  // 미입력(null)은 「충족」으로 보지 않는다 — 경과규정은 증빙이 있어야 하므로 엄격하게
  return { ok: checks.every((c) => c.pass === true), ho: `12호의2 ${mok}`, title: '2026.5.9 중과 유예 종료 경과규정', checks, warnings: [], months };
}

/** 주택 한 채가 주택 수로 몇 개인지 (다가구는 가구별, 거주자가 선택하면 1개) */
const unitsOf = (h) => (h.kind === 'multi' && !h.multiAsOne ? Math.max(1, Number(h.units) || 1) : 1);
const nameOf = (h) => `${h.label}(${KIND_LABEL[h.kind] || '주택'})`;

/**
 * 종합 판정
 * @returns {{
 *   applicable:'three'|'two'|'none'|'notAdjusted'|'notHouse', article, houseCount, isHeavy, surcharge, ltdExcluded,
 *   heavyType, steps[], houses[], items[], exemptItems[], warnings[], lawRef[] }}
 */
export function judgeTransferHeavyDetail(input) {
  const saleDate = input.saleDate;
  const target = { owner: 'self', kind: 'house', zone: 'capitalCity', special: 'none', ...input.target, isTarget: true };
  const others = (input.others || []).map((o) => ({ owner: 'self', kind: 'house', zone: 'capitalCity', special: 'none', ...o }));
  const all = [target, ...others];
  const warnings = [];
  const steps = [];
  const area = ADJ_AREAS[target.adjArea] || ADJ_AREAS.none;
  const lawRef = ['소득세법 §104⑦(다주택 중과세율)', '소득세법 §104①(분양권·입주권·단기 양도 세율)', '소득세법 §95②(장기보유특별공제 배제)', '소득세법 시행령 §167의3(3주택 이상)·§167의4(주택+입주권·분양권 3 이상)', '소득세법 시행령 §167의10(2주택)·§167의11(1주택+입주권·분양권)', '국세청 「2026 주택과 세금」 책 292~317쪽'];

  // ── 주택별 판정: 주택 수 산입 여부 + 중과 제외 사유 ──────────────────────
  const houses = all.map((h) => {
    const role = h.isTarget ? 'target' : 'other';
    const zone = ZONES[h.zone] || ZONES.capitalCity;
    const price = Number(h.price) || 0;
    const special = evalSpecial(h, role, saleDate);
    const units = unitsOf(h);
    let counted = true; let countReason = '주택 수 산입';
    const ho1 = zone.ho1 && price > 0 && price <= LOCAL_LOW_PRICE;
    if (h.coInheritMinor) {
      counted = false; countReason = '공동상속주택 소수지분 → 상속지분이 가장 큰 상속인의 주택으로 계산 (②2호)';
    } else if (h.kind === 'presale' && isDate(h.presaleAcqDate) && h.presaleAcqDate < '2021-01-01') {
      counted = false; countReason = '2020.12.31 이전 취득 분양권 → 주택 수 미산입';
    } else if (ho1) {
      counted = false; countReason = `제1호: ${zone.label} 소재 · 양도 당시 기준시가 ${won(price)}(3억원 이하) → 주택 수 미산입`;
      if (h.kind === 'inway' || h.kind === 'presale') countReason += ' (입주권은 종전주택 가격, 분양권은 공급가액 기준 — §167의4·§167의11)';
    } else if (special?.key === 'h12' && special.ok) {
      counted = false; countReason = `제${special.ho}: 주택 수 미산입`;
    } else if (h.kind === 'multi') {
      countReason = h.multiAsOne ? '다가구주택 — 하나의 매매단위로 양도, 거주자 선택에 따라 1주택 (②1호)' : `다가구주택 — 구획된 ${units}가구를 각각 1주택으로 계산 (②1호)`;
    } else if (h.kind === 'inway') countReason = '조합원입주권 — 주택 수 산입 (법 §104⑦2호·4호)';
    else if (h.kind === 'presale') countReason = '분양권(2021.1.1 이후 취득) — 주택 수 산입 (법 §104⑦2호·4호)';
    if (special?.key === 'h12' && !special.ok) countReason += ' · 제12호 요건 미충족';
    (special?.warnings || []).forEach((w) => warnings.push(w));
    return { h, label: nameOf(h), role, units, counted, countReason, ho1, special };
  });

  // ── 2단계: 주택 수 (혼인 합가 특례 ⑨항 반영) ──────────────────────────
  const rawCount = houses.filter((x) => x.counted).reduce((s, x) => s + x.units, 0);
  let marriageDeduct = 0; let marriageNote = null;
  const m = input.marriage || {};
  if (m.applies) {
    const dl = isDate(m.date) ? addYears(m.date, 5) : null;
    const within = dl && isDate(saleDate) && saleDate <= dl;
    const newAcqBlocks = isDate(m.newAcqDate) && isDate(saleDate) && m.newAcqDate <= saleDate;
    if (rawCount < 3) {
      marriageNote = '혼인 합가 특례(§167의3⑨·§167의4⑤) 미적용: 혼인으로 주택(입주권·분양권 포함) 수가 3 이상이 된 경우에만 차감합니다. 2주택은 §167의10 ①15호(§155⑤ 혼인 합가 비과세 요건 충족)로 판단하세요.';
    } else if (within && !newAcqBlocks) {
      marriageDeduct = houses.filter((x) => x.counted && x.h.owner === 'spouse').reduce((s, x) => s + x.units, 0);
      marriageNote = `혼인 합가 특례(§167의3⑨·§167의4⑤): 혼인일 ${dot(m.date)}부터 5년 이내 양도 → 배우자 보유 ${marriageDeduct}주택을 차감`;
    } else {
      marriageNote = `혼인 합가 특례(⑨항) 미적용: ${!within ? `혼인일부터 5년(${dot(dl)}) 경과 또는 혼인일 미입력` : `혼인 후 새 주택 취득(${dot(m.newAcqDate)}) 이후의 양도`}`;
    }
  }
  const houseCount = rawCount - marriageDeduct;
  const spouseOut = (x) => marriageDeduct > 0 && x.h.owner === 'spouse';
  const hasRights = houses.some((x) => x.counted && (x.h.kind === 'inway' || x.h.kind === 'presale'));

  const base = {
    tax: '양도소득세', saleDate, houseCount, rawCount, marriageDeduct, marriageNote,
    houses, steps, warnings, lawRef, items: [], exemptItems: [],
    isHeavy: false, surcharge: 0, ltdExcluded: false, heavyType: null, article: null,
  };

  // 양도 대상이 주택이 아닌 경우
  if (target.kind === 'inway' || target.kind === 'presale') {
    const rr = rightTransferRate(target.kind, target.kind === 'presale' && isDate(target.presaleAcqDate) ? target.presaleAcqDate : target.acqDate, saleDate);
    const kl = KIND_LABEL[target.kind];
    steps.push({ no: 1, title: '양도 자산이 「주택」인가', pass: false, text: `${kl} 양도 — 법 §104⑦은 조정대상지역에 있는 「주택」을 양도할 때만 +20/+30%p를 더합니다. ${kl} 자체의 양도는 다른 주택이 몇 채든 ⑦항 중과 대상이 아닙니다.` });
    steps.push({ no: 2, title: '적용 세율 (법 §104①)', pass: null, text: `${rr.label} — 조정대상지역 여부·주택 수와 무관` });
    warnings.push(target.kind === 'presale'
      ? '분양권은 부동산을 취득할 수 있는 권리이므로 장기보유특별공제가 없습니다. 「일반 세율」이 아니라 60%(1년 미만 70%) 단일세율이라는 점에 유의하세요.'
      : '조합원입주권은 2년 이상 보유하면 기본세율입니다. 장기보유특별공제는 원조합원의 관리처분계획인가 전 종전 부동산 보유기간분 양도차익에만 적용됩니다(승계조합원은 없음). 1세대1주택 요건을 갖춘 입주권 비과세는 「재건축·재개발」 판정기에서 확인하세요.');
    warnings.push(`반대로 이 ${kl}을(를) 가진 상태에서 조정대상지역의 「주택」을 팔면, ${kl}이 주택 수에 들어가 그 주택이 중과됩니다 (법 §104⑦2호·4호).`);
    return { ...base, applicable: 'notHouse', rightRate: rr, summary: `${kl} 양도 — 다주택 중과(법 §104⑦) 대상 아님 · 세율 ${rr.label}` };
  }

  // ── 1단계: 조정대상지역 ───────────────────────────────────────
  steps.push({ no: 1, title: '양도주택이 조정대상지역에 있는가', pass: area.adjusted, text: area.adjusted ? `${area.label} → 중과 검토 대상` : '조정대상지역이 아님 → 주택 수와 관계없이 중과 없음 (기본세율 + 장기보유특별공제)' });
  steps.push({ no: 2, title: '주택 수 계산 (제1호·제12호 제외)', pass: houseCount >= 2, text: `1세대 ${houseCount}주택${marriageNote ? ` — ${marriageNote}` : ''}${hasRights ? ' · 조합원입주권·분양권 포함' : ''}` });
  if (!area.adjusted) return { ...base, applicable: 'notAdjusted', summary: '조정대상지역 밖의 주택 — 중과 없음' };

  // 양도주택 자체가 주택 수에 들어가지 않는 주택(제1호·제12호·공동상속 소수지분)이면 중과하지 않는다
  if (!houses[0].counted) {
    steps.push({ no: 3, title: '중과 제외 주택 해당 여부', pass: true, text: `양도주택: ${houses[0].countReason}` });
    steps.push({ no: 4, title: '결론', pass: true, text: '중과 제외 → 기본세율 · 장기보유특별공제 적용 가능' });
    return { ...base, applicable: 'none', exemptItems: [{ no: houses[0].ho1 ? '1호' : (houses[0].special?.key === 'h12' ? '12호' : '②2호'), title: houses[0].countReason, status: 'pass', detail: '', checks: houses[0].special?.checks || [] }], summary: '양도주택이 주택 수에 산입되지 않는 주택 — 중과 없음' };
  }

  if (houseCount <= 1) {
    steps.push({ no: 3, title: '중과 제외 주택 해당 여부', pass: null, text: '1주택이므로 검토 불필요' });
    return { ...base, applicable: 'none', summary: '중과 주택 수 기준 1주택 — 중과 없음 (1세대1주택 비과세는 별도 판정)' };
  }

  // 조문 선택 — 법 §104⑦ 각 호와 1:1 대응
  //   a10 = §167의10 (주택만 2채, 법 1호)      a11 = §167의11 (1주택 + 입주권·분양권 1개, 법 2호)
  //   a3  = §167의3  (주택만 3채 이상, 법 3호)  a4  = §167의4  (주택 + 입주권·분양권 합 3 이상, 법 4호)
  const three = houseCount >= 3;
  const mode = three ? (hasRights ? 'a4' : 'a3') : (hasRights ? 'a11' : 'a10');
  const MODES = {
    a3: { lawHo: '3호', prefix: '§167의3 ①', article: '시행령 §167의3 (1세대 3주택 이상)' },
    a4: { lawHo: '4호', prefix: '§167의4 ③', article: '시행령 §167의4 (주택 + 조합원입주권·분양권 합 3 이상)' },
    a10: { lawHo: '1호', prefix: '§167의10 ①', article: '시행령 §167의10 (1세대 2주택)' },
    a11: { lawHo: '2호', prefix: '§167의11 ①', article: '시행령 §167의11 (1주택 + 조합원입주권 또는 분양권 1개)' },
  };
  const { lawHo, prefix, article } = MODES[mode];

  // ── 3단계: 양도주택이 각 호에 해당하는가 ─────────────────────────────
  const T = houses[0];
  const sp = T.special;
  const items = [];   // { no, title, status:'pass'|'fail'|'na', detail, checks }
  const push = (no, title, status, detail, checks) => items.push({ no, title, status, detail, checks: checks || [] });
  const spItem = (key, no, title) => {
    if (sp?.key === key) push(no, title, sp.ok ? 'pass' : 'fail', sp.ok ? `${sp.ho} 요건 충족` : `${sp.ho} 요건 미충족`, sp.checks);
    else push(no, title, 'na', '입력 안 함');
  };
  // 여러 조문에 공통으로 나오는 호 (호 번호만 조문마다 다르다)
  const LOW3 = '수도권·광역시·세종(동 지역) 외 지역의 기준시가 3억원 이하 주택 — 주택 수에도 미산입';
  const itemLow = (no, title = LOW3) => push(no, title, T.ho1 ? 'pass' : 'fail',
    T.ho1 ? T.countReason : `${(ZONES[target.zone] || ZONES.capitalCity).label} · 기준시가 ${won(target.price)} → 미해당`);
  const itemCombined = (no) => {   // §167의3 ①2호~8호·8호의2 를 한 호로 인용하는 조문용
    const in2 = sp && !sp.only2 && sp.key !== 'h12';
    push(no, '§167의3 ①2호~8호·8호의2 주택 (장기임대·감면임대·사원용·조특법 감면·국가유산·상속 5년·저당권 3년·어린이집)',
      in2 ? (sp.ok ? 'pass' : 'fail') : 'na', in2 ? `§167의3 ①${sp.ho} ${sp.ok ? '요건 충족' : '요건 미충족'}` : '입력 안 함', in2 ? sp.checks : []);
  };
  const itemPreNotice = (no) => push(no, '조정대상지역 공고일 이전에 매매계약 체결·계약금 수령 (증빙서류)', target.preNoticeContract ? 'pass' : 'na', target.preNoticeContract ? '입력: 해당' : '입력 안 함');
  const grace = evalGrace(target, saleDate);
  const itemGrace = (no) => push(no, '보유 2년 이상 + 2026.5.9까지 양도 또는 경과규정(토지거래허가·계약일 기준 4~6개월)', grace.ok ? 'pass' : 'fail', grace.ok ? `${grace.ho.replace('12호의2 ', '')} 충족` : '경과규정 미충족', grace.checks);
  const itemOneHouse = (no, basis) => push(no, `${basis}에 따라 1세대1주택으로 보아 §154①(비과세) 요건을 모두 충족하는 주택`, target.oneHouseSpecial ? 'pass' : 'na', target.oneHouseSpecial ? '입력: 해당 (비과세 요건은 「1세대1주택 비과세」·「재건축·재개발」 판정기로 확인)' : '입력 안 함');
  const itemSmall = (no) => {
    const p = Number(target.price) || 0;
    const small = p > 0 && p <= TWO_HOUSE_SMALL_PRICE;
    const zoneBlock = !!target.inRedevZone && !target.sellToImprover;
    push(no, '양도 당시 기준시가 1억원 이하 주택 (정비구역·사업시행구역 소재 주택은 제외)', small && !zoneBlock ? 'pass' : 'fail',
      !small ? `기준시가 ${won(p)} → 1억원 초과` : zoneBlock ? '1억원 이하이나 정비구역·소규모주택정비 사업시행구역 소재 → 제외' : `기준시가 ${won(p)}${target.inRedevZone ? ' · 주거환경개선사업 시행자에게 양도' : ''}`);
  };
  const RELOC = '취학·근무상 형편·질병 요양 등 사유로 다른 시·군에 취득한 주택 (취득 당시 3억 이하, 1년 이상 거주, 사유 해소 후 3년 이내)';
  const LAWSUIT = '소유권 소송이 진행 중이거나 소송 결과로 취득한 주택 (확정판결일부터 3년 이내)';

  // 「일반주택」: 제외 사유가 인정되는 주택을 빼고 「주택」이 1개만 남는가
  //   §167의3 ①10호 · §167의4 ③4호 · §167의10 ①10호. 조합원입주권·분양권은 주택이 아니므로 세지 않는다.
  const isRight = (x) => x.h.kind === 'inway' || x.h.kind === 'presale';
  const exemptForGeneral = (x) => {
    const s = x.special;
    if (!s || !s.ok || s.key === 'h12') return false;
    return three ? !s.only2 : true;
  };
  const generalPool = houses.filter((x) => x.counted && !isRight(x) && !spouseOut(x) && !exemptForGeneral(x));
  const generalUnits = generalPool.reduce((s, x) => s + x.units, 0);
  const isGeneral = generalUnits === 1 && generalPool[0] === T;
  const itemGeneral = (no, range) => push(no, `일반주택 — ${range} 주택을 빼면 1개의 주택만 소유`, isGeneral ? 'pass' : 'fail',
    isGeneral ? `제외 주택${hasRights ? '과 조합원입주권·분양권' : ''}을 빼면 이 주택이 유일한 일반주택` : `제외 주택을 빼고 남는 일반주택이 ${generalUnits}개 (${generalPool.map((x) => x.h.label).join(', ') || '없음'})`);

  if (mode === 'a3') {
    itemLow('1호');
    spItem('rental', '2호', '장기임대주택 (가~자목)');
    spItem('reducedRental', '3호', '조특법 §97·§97의2·§98 감면대상 장기임대주택 (5년 이상 임대 국민주택)');
    spItem('employee', '4호', '장기사원용주택 (종업원 무상제공 10년 이상)');
    spItem('ctaReduced', '5호', '조특법 감면주택 (§77, §98의2·3, §98의5~8, §99, §99의2·3)');
    spItem('heritage', '6호', '국가유산주택 (§155⑥1호)');
    spItem('inherit', '7호', '상속주택 (§155②, 상속일부터 5년 이내)');
    spItem('foreclosure', '8호', '저당권 실행·대물변제로 취득한 주택 (취득일부터 3년 이내)');
    spItem('daycare', '8호의2', '장기어린이집 (5년 이상 사용, 미사용 후 6개월 이내)');
    itemGeneral('10호', '제1호~제8호·제8호의2');
    itemPreNotice('11호');
    spItem('h12', '12호', '소형 신축주택·준공 후 미분양·인구감소(관심)지역 주택 — 주택 수에도 미산입');
    itemGrace('12호의2');
    itemOneHouse('13호', '§155·조특법');
  } else if (mode === 'a4') {
    itemLow('1호', '제2항의 주택 — 지방 3억원 이하 주택 · §167의3 ①12호 주택 (수 계산에도 미산입)');
    itemCombined('2호');
    itemGeneral('4호', '제1호·제2호');
    itemPreNotice('5호');
    spItem('h12', '6호', '§167의3 ①12호 주택 (소형 신축·준공 후 미분양·인구감소지역)');
    itemGrace('6호의2');
    itemOneHouse('7호', '§155·§156의2·§156의3·조특법');
  } else if (mode === 'a10') {
    itemLow('1호');
    itemCombined('2호');
    spItem('relocate', '3호', RELOC);
    spItem('nonCapital155', '4호', '§155⑧에 따른 수도권 밖 소재 주택');
    spItem('lawsuit', '7호', LAWSUIT);
    itemSmall('9호');
    itemGeneral('10호', '제1호~제7호');
    itemPreNotice('11호');
    spItem('h12', '12호', '§167의3 ①12호 주택 (소형 신축·준공 후 미분양·인구감소지역) — 주택 수에도 미산입');
    itemGrace('12호의2');
    itemOneHouse('15호', '§155·조특법');
  } else {
    itemCombined('2호');
    itemLow('3호', '제2항의 주택 — 지방 3억원 이하 주택 · §167의3 ①12호 주택 (수 계산에도 미산입)');
    spItem('relocate', '4호', RELOC);
    spItem('nonCapital155', '5호', '§155⑧에 따른 수도권 밖 소재 주택');
    spItem('lawsuit', '8호', LAWSUIT);
    itemSmall('9호');
    itemPreNotice('10호');
    spItem('h12', '11호', '§167의3 ①12호 주택 (소형 신축·준공 후 미분양·인구감소지역)');
    itemGrace('12호');
    itemOneHouse('13호', '§156의2·§156의3·조특법');
    if (target.oneHouseSpecial) warnings.push('§167의11 ①13호는 §156의2(주택+조합원입주권)·§156의3(주택+분양권)·조특법 특례만 인용합니다. §155(일시적 2주택 등)는 들어 있지 않으니, 체크한 특례가 §156의2·§156의3에 해당하는지 확인하세요.');
  }
  if (three && sp?.only2) warnings.push(`${T.label}: 「${SPECIALS[sp.key].label}」은 2주택(§167의10·§167의11)에서만 인정되는 사유입니다. 3주택 이상에서는 중과 제외 사유가 아닙니다.`);
  if (hasRights) warnings.push('조합원입주권은 「종전 주택의 가격」(도시정비법 §74①5호), 분양권은 「공급계약서상 공급가격(선택품목 제외)」이 3억원 이하이고 지방 소재이면 수 계산에서 빠집니다. 입주권·분양권의 「기준시가」 칸에는 그 금액을 넣으세요.');

  const exemptItems = items.filter((i) => i.status === 'pass');
  const isHeavy = exemptItems.length === 0;
  // 2026.12.2 국회 통과 개정: 2027·2028년 양도분은 가산세율 한시 완화(+5/+10%p, +10/+15%p)
  const reform = isDate(saleDate) ? REFORM2026.HEAVY_SURCHARGE[Number(saleDate.slice(0, 4))] : null;
  const surcharge = isHeavy ? (reform ? (three ? reform.threePlus : reform.two) : (three ? SURCHARGE_3 : SURCHARGE_2)) : 0;
  steps.push({ no: 3, title: `양도주택이 중과 제외 주택인가 (${prefix} 각 호)`, pass: !isHeavy,
    text: isHeavy ? '어느 호에도 해당하지 않음' : `해당: ${exemptItems.map((i) => `${prefix}${i.no}`).join(', ')}` });
  steps.push({ no: 4, title: '결론', pass: !isHeavy,
    text: isHeavy ? `기본세율 +${Math.round(surcharge * 100)}%p 중과 · 장기보유특별공제 배제` : '중과 제외 → 기본세율 · 장기보유특별공제 적용 가능' });

  if (isHeavy && sp && !sp.ok && !(three && sp.only2)) warnings.push(`${T.label}: 선택한 제외 사유(${sp.title})의 요건 중 미충족(✕) 또는 미입력(?) 항목이 있어 인정되지 않았습니다. 아래 호별 표를 확인하고 날짜·금액을 입력하세요.`);
  if (isDate(saleDate) && saleDate < '2022-05-10') warnings.push('양도일이 2022.5.9 이전입니다. 이 판정기는 현행 조문 기준이므로 당시 시행 조문(중과 +10/+20%p 또는 +20/+30%p)을 따로 확인하세요.');
  if (reform) warnings.push(`${saleDate.slice(0, 4)}년 양도분은 2026.12.2 국회 통과 개정에 따라 다주택 중과 가산세율을 한시 완화(2027년 +5/+10%p, 2028년 +10/+15%p)해 적용했습니다. 공포된 조문으로 확인하세요(「세법 동향」 참고).`);
  // ⑦항 후단: 보유 2년 미만이면 「기본세율+가산」 세액과 「단기세율(1년 미만 70%, 2년 미만 60%)」 세액 중 큰 것
  let shortTerm = null;
  if (isHeavy && isDate(target.acqDate) && isDate(saleDate) && !heldYears(target.acqDate, saleDate, 2)) {
    const rate = heldYears(target.acqDate, saleDate, 1) ? 0.60 : 0.70;
    shortTerm = { rate, text: `보유기간 2년 미만 → ① 기본세율+${Math.round(surcharge * 100)}%p로 계산한 산출세액과 ② 단기세율 ${rate * 100}%(법 §104①${rate === 0.7 ? '3' : '2'}호)로 계산한 산출세액 중 큰 금액 (법 §104⑦ 후단)` };
    warnings.push(shortTerm.text);
  }
  warnings.push('같은 날 2개 이상의 주택을 양도하면 거주자가 선택한 순서대로 양도한 것으로 봅니다 (⑥항 → §154⑨ 준용).');
  if (!isHeavy && sp?.ok && ['rental', 'reducedRental', 'employee', 'daycare'].includes(sp.key)) warnings.push('신고 시 과세표준신고서와 함께 「장기임대주택 등 일반주택 중과배제 신청서」·임대차계약서 사본·임차인 주민등록표 등본 등을 제출해야 합니다 (⑦항).');

  return {
    ...base, applicable: three ? 'three' : 'two', mode, prefix, article, items, exemptItems, grace, lawHo, shortTerm,
    isHeavy, surcharge, ltdExcluded: isHeavy,
    heavyType: isHeavy ? (three ? '3주택 이상 중과' : '2주택 중과') : null,
    summary: isHeavy
      ? `1세대 ${houseCount}주택 · ${three ? '3주택 이상' : '2주택'} 중과 (기본세율 +${Math.round(surcharge * 100)}%p)`
      : `1세대 ${houseCount}주택이지만 중과 제외 (${exemptItems.map((i) => `${prefix}${i.no}`).join(', ')})`,
  };
}
