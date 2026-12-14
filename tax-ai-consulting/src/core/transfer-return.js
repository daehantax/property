/**
 * 양도소득세 신고서 작성 모듈
 *
 * 소득세법 시행규칙 [별지 제84호서식] 「양도소득과세표준 신고 및 납부계산서」(2026.3.20 개정)와
 * 부표 1 「양도소득금액 계산명세서」, 부표 3 「취득가액 및 필요경비계산 상세 명세서」의
 * 칸을 채울 값을 계산한다. (국내 토지·건물 1건 — 주택 / 토지 / 건물 / 비사업용 토지)
 *
 * 세율표·장기보유특별공제율은 양도세 계산 엔진(transfer-tax.js)의 것을 그대로 쓰고,
 * 여기서는 서식 순서대로 원 단위(원 미만 버림)로 다시 계산한 뒤 엔진 결과와 대조한다.
 *
 * 근거
 *  - 예정신고: 양도일이 속하는 달의 말일부터 2개월(부담부증여 3개월) — 소득세법 §105, 국세청 「2026 주택과 세금」 216쪽
 *  - 확정신고: 다음 해 5.1~5.31 — §110, 책 216쪽
 *  - 분납: 납부할 세액 1천만원 초과 시 납부기한 후 2개월 이내 — §112, 시행령 §175
 *  - 환산취득가액·개산공제(취득 당시 기준시가의 3%, 미등기 0.3%) — §97②, 시행령 §163⑥, 책 202쪽
 *  - 환산취득가액·감정가액 가산세 5% — §114의2, 책 203쪽
 *  - 무신고 20%·과소신고 10%·납부지연 1일 22/100,000 — 국세기본법 §47의2·§47의3·§47의4, 책 189쪽
 *  - 기한후신고·수정신고 가산세 감면 — 국세기본법 §48②
 *  - 전자신고세액공제 2만원(납세자 본인이 직접 전자신고) — 조세특례제한법 §104의8①, 서식 작성방법 12번
 *  - 개인지방소득세(양도소득분): 양도세 신고기한 + 2개월 — 지방세법 §103의5·§103의7
 */

import { baseBracket, deductRates, heavySurcharge, holdingPeriod, calcSaleIncomeTax } from './transfer-tax.js';
import { calcRedevTransferTax, ltdTable1, ltdTable2, fullYears } from './redev-transfer-tax.js';
import {
  SINGLE_HH_NONTAX_THRESHOLD, HEAVY_RESUME_DATE, NONBIZ_LAND_SURCHARGE, UNREGISTERED_RATE,
  LANDTRADE_DEADLINE_OLD_ADJ, LANDTRADE_DEADLINE_NEW_ADJ,
} from './constants.js';

// ── 코드표 (별지 제84호서식 작성방법) ─────────────────────────────────────────

/** 신고 구분 */
export const FILING_TYPES = {
  preliminary: { label: '예정신고', law: '소득세법 §105' },
  final: { label: '확정신고', law: '소득세법 §110' },
  amended: { label: '수정신고', law: '국세기본법 §45' },
  late: { label: '기한 후 신고', law: '국세기본법 §45의3' },
};

/** 자산 종류 (부표1 ③) — 이 모듈이 다루는 4가지 */
export const ASSET_KINDS = {
  주택: { label: '주택' },
  토지: { label: '토지 (사업용)' },
  건물: { label: '건물 (상가·사무실 등 주택 외)' },
  비사업토지: { label: '비사업용 토지' },
  입주권: { label: '조합원입주권 (재건축·재개발)' },
  분양권: { label: '분양권' },
};
/** 부동산을 취득할 수 있는 권리 (주택이 아니므로 다주택 중과·미등기 규정이 없다) */
const isRightKind = (kind) => kind === '입주권' || kind === '분양권';

/** 세율구분 코드 (본표 ③, 부표1 ①) — 2021.6.1 이후 양도분 기준 */
export const RATE_CODES = {
  10: '일반세율(6~45%) 토지·건물·부동산에 관한 권리',
  15: '1년 이상 2년 미만 보유 토지·건물 (40%)',
  20: '1년 미만 보유 토지·건물 (50%)',
  39: '1년 이상 2년 미만 보유 주택·조합원입주권 (60%)',
  46: '1년 미만 보유 주택·조합원입주권·분양권 (70%)',
  23: '1년 이상 보유 분양권 (60%)',
  30: '미등기 양도 (70%)',
  11: '비사업용 토지 (기본세율 +10%p)',
  35: '1년 이상 2년 미만 보유 비사업용 토지 (40%)',
  36: '1년 미만 보유 비사업용 토지 (50%)',
  47: '조정대상지역 1세대 2주택 (기본세율 +20%p)',
  82: '1년 이상 2년 미만 보유 조정대상지역 1세대 2주택 (60%)',
  84: '1년 미만 보유 조정대상지역 1세대 2주택 (70%)',
  48: '조정대상지역 주택 + 조합원입주권·분양권 각 1개 (기본세율 +20%p)',
  83: '1년 이상 2년 미만 보유 조정대상지역 주택 + 입주권·분양권 각 1개 (60%)',
  85: '1년 미만 보유 조정대상지역 주택 + 입주권·분양권 각 1개 (70%)',
  49: '조정대상지역 1세대 3주택 이상 (기본세율 +30%p)',
  86: '1년 이상 2년 미만 보유 조정대상지역 1세대 3주택 이상 (60%)',
  88: '1년 미만 보유 조정대상지역 1세대 3주택 이상 (70%)',
  50: '조정대상지역 주택·입주권·분양권 합 3 이상 (기본세율 +30%p)',
  87: '1년 이상 2년 미만 보유 조정대상지역 주택·입주권·분양권 합 3 이상 (60%)',
  89: '1년 미만 보유 조정대상지역 주택·입주권·분양권 합 3 이상 (70%)',
};

/** 자산종류 코드 (부표1 ③) */
export const ASSET_CODES = { 토지: '1', 고가주택: '2', 일반주택: '3', 기타건물: '4', 조합원입주권: '24', 분양권: '25' };

/** 장기보유특별공제 코드 (부표1 ⑯) */
export const LTD_CODES = {
  '01': '1세대1주택 (소득세법 §95② 표2 — 보유 연 4% + 거주 연 4%)',
  '02': '1세대1주택 외 (표1 — 보유 연 2%, 최대 30%)',
  '03': '적용 배제 (보유 3년 미만·미등기·중과 대상 다주택·분양권·승계취득 입주권)',
};

/** 취득가액 종류 (부표1 ⑫) — efile 은 전자신고 파일의 취득가액종류 코드 */
export const ACQ_TYPES = {
  actual: { label: '실지거래가액', efile: '01' },
  comparable: { label: '매매사례가액', efile: '02' },
  appraisal: { label: '감정가액', efile: '03' },
  converted: { label: '환산취득가액', efile: '04' },
};

/** 증빙종류 코드 (부표3 작성방법 1) */
export const EVIDENCE_CODES = {
  '01': '현금영수증', '02': '신용카드 영수증', '03': '세금계산서', '04': '계산서', '05': '계약서', 10: '기타',
};

/**
 * 부표3 항목. code = 서식의 구분코드(3자리), ecode = 전자신고 파일의 구분코드(5자리).
 * group: acq1 타인으로부터 매입(①) / acq2 자기 건설(②) / add 가산(③) / sub 차감(④)
 *        cap 자본적 지출(⑥) / suit 취득 후 쟁송비용(⑦) / etc 기타비용(⑧) / sale 양도비(⑩⑪)
 * need = 서식에서 음영이 아닌 칸(거래상대방·지급일·증빙을 적는 행)
 */
export const SCH3_ITEMS = [
  { key: 'buyPrice', code: '111', ecode: '11101', group: 'acq1', label: '매입가액', need: false },
  { key: 'acqTax', code: '112', ecode: '11201', group: 'acq1', label: '취득세 (농어촌특별세·지방교육세 포함)', need: false },
  { key: 'regTax', code: '113', ecode: '11301', group: 'acq1', label: '등록세 (2010년 이전 취득분)', need: false },
  { key: 'acqLegalFee', code: '114', ecode: '11401', group: 'acq1', label: '법무사비용', need: true },
  { key: 'acqBrokerFee', code: '115', ecode: '11501', group: 'acq1', label: '취득 중개수수료', need: true },
  { key: 'acqOther', code: '116', ecode: '11601', group: 'acq1', label: '기타 부대비용', need: true },
  { key: 'selfBuilt', code: '120', ecode: '12001', group: 'acq2', label: '자기가 제조·생산·건설한 자산 (신축 원가)', need: true },
  { key: 'suitLawyerAcq', code: '131', ecode: '13101', group: 'add', label: '취득 시 쟁송비 — 변호사비용', need: true },
  { key: 'suitOtherAcq', code: '132', ecode: '13201', group: 'add', label: '취득 시 쟁송비 — 기타비용', need: false },
  { key: 'buyerPaidTax', code: '133', ecode: '13301', group: 'add', label: '매수자 부담 양도소득세', need: false },
  { key: 'addOther', code: '134', ecode: '13401', group: 'add', label: '가산항목 기타 (약정 이자상당액 등)', need: true },
  { key: 'depreciation', code: '141', ecode: '14101', group: 'sub', label: '감가상각비 (사업소득 필요경비 산입분)', need: false },
  { key: 'capImprove', code: '260', ecode: '26001', group: 'cap', label: '용도변경·개량·이용편의를 위한 지출', need: true },
  { key: 'capElevator', code: '260', ecode: '26002', group: 'cap', label: '엘리베이터·냉난방 설치', need: true },
  { key: 'capEvac', code: '260', ecode: '26003', group: 'cap', label: '피난시설 등 설치', need: true },
  { key: 'capRestore', code: '260', ecode: '26004', group: 'cap', label: '재해 등으로 인한 자산의 원상복구', need: true },
  { key: 'devCharge', code: '261', ecode: '26101', group: 'cap', label: '개발부담금·재건축부담금', need: false },
  { key: 'capRepair', code: '260', ecode: '26005', group: 'cap', label: '자산가치 증가 등 수선비 (확장·샤시·보일러 교체 등)', need: true },
  { key: 'capOther', code: '260', ecode: '26009', group: 'cap', label: '자본적 지출 기타', need: true },
  { key: 'suitLawyerAfter', code: '271', ecode: '27101', group: 'suit', label: '취득 후 쟁송비용 — 변호사비용', need: true },
  { key: 'suitOtherAfter', code: '272', ecode: '27201', group: 'suit', label: '취득 후 쟁송비용 — 기타 소송·화해비용', need: false },
  { key: 'beneficiaryCharge', code: '281', ecode: '28101', group: 'etc', label: '수익자부담금', need: false },
  { key: 'landClear', code: '280', ecode: '28001', group: 'etc', label: '토지 장애 철거비', need: true },
  { key: 'roadCost', code: '280', ecode: '28002', group: 'etc', label: '도로시설비 등', need: true },
  { key: 'erosionCost', code: '280', ecode: '28003', group: 'etc', label: '사방사업 소요비용', need: true },
  { key: 'etcOther', code: '280', ecode: '28009', group: 'etc', label: '기타비용 기타 (이월과세 증여세 상당액 등)', need: true },
  { key: 'saleBrokerFee', code: '290', ecode: '29001', group: 'sale', label: '양도 시 중개수수료 등 직접 지출비용 (신고서 작성비용·공증비용·인지대 포함)', need: true },
  { key: 'bondLoss', code: '291', ecode: '29101', group: 'sale', label: '국민주택채권·토지개발채권 매각차손 등', need: false },
];
const SCH3_BY_KEY = Object.fromEntries(SCH3_ITEMS.map((it) => [it.key, it]));

// ── 공통 유틸 ───────────────────────────────────────────────────────────────

const won = (v) => {
  const n = Math.trunc(Number(String(v ?? '').replace(/[,\s원]/g, '')) || 0);
  return Number.isFinite(n) ? n : 0;
};
const pos = (v) => Math.max(won(v), 0);
const isISO = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;   // 2월 30일처럼 없는 날짜는 거른다
};
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(toDate(s).getTime() + n * 86_400_000));
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86_400_000);
const digits = (s) => String(s ?? '').replace(/\D/g, '');

/**
 * 「기한이 지난 후 n개월 이내」의 마지막 날.
 * 기간은 기한 다음 날부터 세고(초일 불산입), 그 날로부터 n개월 뒤 해당일의 전날에 끝난다 (국세기본법 §4 → 민법 §157·§160).
 * 예) 기한 11.30 → 12.1 부터 1개월 → 12.31 까지
 */
function periodEnd(due, n) {
  return addDays(addMonths(addDays(due, 1), n), -1);
}
/** 금액 × 백분율 (정수 계산 — 0.9·0.24 같은 소수 곱셈의 1원 오차를 없앤다) */
const pctOf = (amount, pct) => Math.floor((amount * pct) / 100);
const pctInt = (rate) => Math.round(rate * 100);

/** 해당 월의 말일 (m: 1~12, 넘치면 다음 해로) */
function endOfMonth(y, m) {
  return iso(new Date(Date.UTC(y, m, 0)));
}
/** s 로부터 n 개월 뒤 같은 날(없으면 그 달 말일) */
function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

/** 양력 고정 공휴일 + 근로자의 날 (국세기본법 §5① — 토요일·공휴일·대체공휴일·근로자의 날이면 다음 날) */
const FIXED_HOLIDAYS = ['01-01', '03-01', '05-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25'];
/**
 * 기한이 토·일·양력 공휴일이면 다음 평일로 미룬다.
 * 설·추석 연휴, 대체공휴일, 임시공휴일, 선거일은 반영하지 않는다(달의 말일에 걸리는 일이 드물다 — 화면에서 안내).
 */
export function nextBusinessDay(s) {
  let d = s;
  for (let i = 0; i < 10; i += 1) {
    const wd = toDate(d).getUTCDay();
    if (wd !== 0 && wd !== 6 && !FIXED_HOLIDAYS.includes(d.slice(5))) return d;
    d = addDays(d, 1);
  }
  return d;
}

// ── 주민등록번호 ─────────────────────────────────────────────────────────────

/**
 * 주민등록번호(외국인등록번호) 형식 점검. 번호 자체는 어디에도 남기지 않고 결과만 돌려준다.
 * 2020.10 이후 새로 부여·변경된 번호는 뒷자리가 임의번호라 옛 검증식과 맞지 않을 수 있어
 * 검증번호 불일치는 오류가 아니라 「확인」 대상으로만 알린다.
 * @returns {{ ok:boolean, checksumOk:boolean, reason:string }}
 */
export function checkRrn(rrn) {
  const d = digits(rrn);
  if (d.length !== 13) return { ok: false, checksumOk: false, reason: '13자리가 아닙니다' };
  const mm = Number(d.slice(2, 4)), dd = Number(d.slice(4, 6)), g = Number(d[6]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return { ok: false, checksumOk: false, reason: '생년월일 부분이 날짜가 아닙니다' };
  if (g === 0 && d.slice(6) !== '0000000') return { ok: false, checksumOk: false, reason: '뒷자리 첫 숫자를 확인하세요' };
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  const sum = w.reduce((a, x, i) => a + x * Number(d[i]), 0);
  const chk = g >= 5 && g <= 8 ? (13 - (sum % 11)) % 10 : (11 - (sum % 11)) % 10;   // 5~8: 외국인등록번호
  return { ok: true, checksumOk: chk === Number(d[12]), reason: '' };
}

/** 화면·보관용 인쇄에 쓰는 가림 표시: 900101-1****** */
export function maskRrn(rrn) {
  const d = digits(rrn);
  if (d.length < 7) return d ? `${d.slice(0, 6)}` : '';
  return `${d.slice(0, 6)}-${d[6]}******`;
}
export const formatRrn = (rrn) => { const d = digits(rrn); return d.length === 13 ? `${d.slice(0, 6)}-${d.slice(6)}` : d; };

// ── 신고·납부기한 ────────────────────────────────────────────────────────────

/**
 * 신고·납부기한 계산
 * @param {object} p
 * @param {string} p.saleDate 양도일 'YYYY-MM-DD'
 * @param {'preliminary'|'final'|'amended'|'late'} [p.filingType='preliminary']
 * @param {boolean} [p.burdenGift=false] 부담부증여의 채무 인수분(양도로 보는 부분) — 예정신고기한 3개월
 * @param {'preliminary'|'final'} [p.baseReturn] 수정·기한후신고가 대상으로 하는 원래 신고(기본: 예정신고)
 */
export function filingDeadlines(p) {
  if (!isISO(p.saleDate)) throw new Error('양도일을 확인하세요.');
  const [y, m] = p.saleDate.split('-').map(Number);
  const months = p.burdenGift ? 3 : 2;
  const prelimRaw = endOfMonth(y, m + months);
  const finalRaw = `${y + 1}-05-31`;
  const prelim = nextBusinessDay(prelimRaw);
  const final = nextBusinessDay(finalRaw);
  const type = p.filingType || 'preliminary';
  const base = type === 'final' ? 'final' : type === 'preliminary' ? 'preliminary' : (p.baseReturn || 'preliminary');
  const due = base === 'final' ? final : prelim;
  // 개인지방소득세: 소득세 신고기한에 2개월을 더한 날 (지방세법 §103의5) — 소득세 기한이 항상 말일이라 2개월 뒤 말일
  const [ry, rm] = (base === 'final' ? finalRaw : prelimRaw).split('-').map(Number);
  const localRaw = endOfMonth(ry, rm + 2);
  return {
    taxYear: y,
    preliminary: prelim,
    final,
    finalStart: `${y + 1}-05-01`,
    due,                                             // 이 신고의 법정 신고·납부기한
    installmentDue: nextBusinessDay(periodEnd(due, 2)),      // 분납기한 (납부기한이 지난 후 2개월 이내 — 소득세법 §112)
    localDue: nextBusinessDay(localRaw),                     // 개인지방소득세 신고·납부기한
    basis: base,
    note: '기한이 토요일·일요일·양력 공휴일·근로자의 날이면 다음 평일로 계산했습니다. 설·추석 연휴, 대체·임시공휴일은 반영하지 않으므로 달의 말일이 연휴에 걸리면 직접 확인하세요.',
  };
}

// ── 세율구분 ────────────────────────────────────────────────────────────────

/** 다주택 중과 적용 여부 (2026.5.10 이후 양도, 조정대상지역, 중과 주택수 2 이상, 토지거래허가 보완책 제외) */
function isHeavy(kind, house, saleDate) {
  if (kind !== '주택' || !house) return false;
  if (!(Number(house.isAdj) === 1 && Number(house.ownCount) >= 2)) return false;
  if (saleDate < HEAVY_RESUME_DATE) return false;
  if (house.landtradeApply) {
    const dl = house.isNewAdj ? LANDTRADE_DEADLINE_NEW_ADJ : LANDTRADE_DEADLINE_OLD_ADJ;
    if (saleDate <= dl) return false;
  }
  return true;
}

/** 세율구분 코드 (2자리) */
export function rateCodeOf({ kind, unregistered, holdYears, heavy, ownCount, withRight }) {
  if (unregistered) return '30';
  const b = holdYears < 1 ? 2 : holdYears < 2 ? 1 : 0;   // 0: 2년 이상, 1: 1~2년, 2: 1년 미만
  if (kind === '주택') {
    if (heavy) {
      const three = Number(ownCount) >= 3;
      const table = three
        ? (withRight ? ['50', '87', '89'] : ['49', '86', '88'])
        : (withRight ? ['48', '83', '85'] : ['47', '82', '84']);
      return table[b];
    }
    return ['10', '39', '46'][b];
  }
  if (kind === '입주권') return ['10', '39', '46'][b];
  if (kind === '분양권') return b === 2 ? '46' : '23';   // 1년 미만 70%, 1년 이상은 보유기간과 관계없이 60%
  if (kind === '비사업토지') return ['11', '35', '36'][b];
  return ['10', '15', '20'][b];
}

// ── 부표 3 ──────────────────────────────────────────────────────────────────

/**
 * 부표3 「취득가액 및 필요경비계산 상세 명세서」
 * @param {Array<{key:string, amount:number, vendor?:string, bizNo?:string, payDate?:string, evidence?:string}>} rows
 */
export function buildSchedule3(rows = []) {
  const out = [];
  for (const r of rows) {
    const it = SCH3_BY_KEY[r.key];
    const amount = pos(r.amount);
    if (!it || amount <= 0) continue;
    out.push({
      key: it.key, code: it.code, ecode: it.ecode, group: it.group, label: it.label, need: it.need, amount,
      vendor: String(r.vendor || '').trim(), bizNo: digits(r.bizNo), payDate: isISO(r.payDate) ? r.payDate : '',
      evidence: EVIDENCE_CODES[r.evidence] ? String(r.evidence) : '',
    });
  }
  const sum = (g) => out.filter((r) => r.group === g).reduce((a, r) => a + r.amount, 0);
  const acq1 = sum('acq1'), acq2 = sum('acq2'), add = sum('add'), sub = sum('sub');
  const cap = sum('cap'), suit = sum('suit'), etc = sum('etc'), sale = sum('sale');
  return {
    rows: out,
    acq1, acq2, add, sub,
    acqTotal: acq1 + acq2 + add - sub,          // ⑤ 계 (①+③−④ 또는 ②+③−④)
    cap, suit, etc,
    capEtcTotal: cap + suit + etc,              // ⑨ 계 (⑥+⑦+⑧)
    saleTotal: sale,                            // ⑫ 계 (⑩+⑪)
    otherTotal: cap + suit + etc + sale,        // ⑬ 기타 필요경비 계 (⑨+⑫)
  };
}

// ── 가산세 ──────────────────────────────────────────────────────────────────

/** 기한후신고 무신고가산세 감면율 % (국세기본법 §48②2호) */
function lateReduction(due, filingDate) {
  if (filingDate <= periodEnd(due, 1)) return 50;
  if (filingDate <= periodEnd(due, 3)) return 30;
  if (filingDate <= periodEnd(due, 6)) return 20;
  return 0;
}
/** 수정신고 과소신고가산세 감면율 % (국세기본법 §48②1호) */
function amendReduction(due, filingDate) {
  if (filingDate <= periodEnd(due, 1)) return 90;
  if (filingDate <= periodEnd(due, 3)) return 75;
  if (filingDate <= periodEnd(due, 6)) return 50;
  if (filingDate <= periodEnd(due, 12)) return 30;
  if (filingDate <= periodEnd(due, 18)) return 20;
  if (filingDate <= periodEnd(due, 24)) return 10;
  return 0;
}
export const LATE_PAYMENT_DAILY_RATE = 22 / 100_000;   // 2022.2.15 이후 1일 0.022%

// ── 신고서 작성 ──────────────────────────────────────────────────────────────

/**
 * 양도소득세 신고서 값 계산
 *
 * @param {object} input
 * @param {object} input.filing   { type, byAgent, eFile, filingDate, payDate, baseReturn, burdenGift }
 * @param {object} input.taxpayer { name, rrn, foreigner, nonResident, address, phone, email, ... }
 * @param {Array}  input.buyers   [{ name, rrn, shareNum, shareDen, relation }]
 * @param {object} input.asset    { kind, saleDate, acquireDate, saleCause, acquireCause, address, regNo,
 *                                  landArea, bldgArea, shareNum, shareDen, unregistered }
 * @param {object} input.amounts  { salePrice, acqType, acqValue, stdSale:{bldg,land}, stdAcq:{bldg,land}, sch3:[...] }
 * @param {object} [input.house]  { isWvr, stayYears, ownCount, isAdj, wholeSalePrice, withRight, landtradeApply, isNewAdj }
 * @param {object} [input.adjust] { prevIncome, prevTax, reductionTax, reductionIncome, reductionKind, reductionRate,
 *                                  ruralBase, foreignTaxCredit, withholdingCredit, pensionCredit,
 *                                  convertedPenaltyBase, penaltyManual:{file,pay,book}, installment }
 * @returns {{ ok:boolean, checks:Array<{level:'error'|'warn'|'info', field:string, msg:string}>, form?:object,
 *            deadlines?:object, local?:object, summary?:object }}
 */
export function buildTransferReturn(input) {
  const checks = [];
  const note = (level, field, msg) => checks.push({ level, field, msg });
  const filing = input.filing || {};
  const asset = input.asset || {};
  const amounts = input.amounts || {};
  const house = input.house || {};
  const adj = input.adjust || {};
  const type = FILING_TYPES[filing.type] ? filing.type : 'preliminary';
  const kind = ASSET_KINDS[asset.kind] ? asset.kind : '주택';
  const isHouse = kind === '주택';
  const isRight = isRightKind(kind);
  const right = input.right || {};
  // 원조합원 입주권: 관리처분계획인가일 현재 기존주택을 가지고 있던 조합원 (인가 전·후 양도차익을 나눠 계산)
  const original = kind === '입주권' && right.memberType !== 'successor';
  const unregistered = !!asset.unregistered && !isRight;

  // ── 날짜 ──
  if (!isISO(asset.saleDate)) note('error', 'saleDate', '양도일을 입력하세요.');
  if (!isISO(asset.acquireDate)) note('error', 'acquireDate', '취득일을 입력하세요.');
  const hp = isISO(asset.saleDate) && isISO(asset.acquireDate) ? holdingPeriod(asset.acquireDate, asset.saleDate) : { valid: false };
  if (isISO(asset.saleDate) && isISO(asset.acquireDate) && !hp.valid) note('error', 'saleDate', '양도일이 취득일보다 빠를 수 없습니다.');
  if (isISO(asset.saleDate) && asset.saleDate < '2023-01-01') {
    note('error', 'saleDate', '2022년 이전 양도분은 세율표(과세표준 구간)가 달라 이 도구로 작성할 수 없습니다.');
  }
  if (checks.some((c) => c.level === 'error')) return { ok: false, checks };
  if (asset.saleDate >= '2027-01-01') {
    note('warn', 'saleDate', '2027년 이후 양도분은 2026년 세제개편(다주택 중과 한시 완화 등) 확정 내용에 따라 세액이 달라질 수 있습니다. 여기서는 현행법으로 계산했습니다.');
  }

  const saleDate = asset.saleDate;
  const holdYears = hp.years;
  const deadlines = filingDeadlines({ saleDate, filingType: type, burdenGift: !!filing.burdenGift, baseReturn: filing.baseReturn });

  // ── 부표3·취득가액·필요경비 ──
  const salePrice = pos(amounts.salePrice);
  if (salePrice <= 0) note('error', 'salePrice', '양도가액을 입력하세요.');
  const acqTypeIn = ACQ_TYPES[amounts.acqType] ? amounts.acqType : 'actual';
  if (isRight && acqTypeIn !== 'actual') note('warn', 'acqType', '조합원입주권·분양권은 실지거래가액으로만 작성합니다. 취득가액을 확인할 수 없는 입주권(기준시가 환산)은 이 도구로 작성할 수 없습니다.');
  const acqType = isRight ? 'actual' : acqTypeIn;
  // 입주권: 납부한 청산금(분담금)은 취득가액에 더한다 (시행령 §166①) — 부표3에 매입가액 행으로 넣는다
  let settle = kind === '입주권' ? (right.settle || 'none') : 'none';
  if (!original && settle === 'received') settle = 'none';
  const settleAmount = settle === 'none' ? 0 : pos(right.settleAmount);
  if (settleAmount === 0) settle = 'none';
  const sch3Rows = [...(amounts.sch3 || [])];
  if (settle === 'paid') sch3Rows.push({ key: 'buyPrice', amount: settleAmount, vendor: '납부한 청산금(분담금)' });
  const sch3 = buildSchedule3(sch3Rows);
  const stdSale = { bldg: pos(amounts.stdSale?.bldg), land: pos(amounts.stdSale?.land) };
  const stdAcq = { bldg: pos(amounts.stdAcq?.bldg), land: pos(amounts.stdAcq?.land) };
  stdSale.total = stdSale.bldg + stdSale.land;
  stdAcq.total = stdAcq.bldg + stdAcq.land;

  let acquirePrice = 0, otherExpense = 0, expenseBasis = '';
  let lumpDeduct = 0;   // 필요경비 개산공제
  if (acqType === 'actual') {
    acquirePrice = sch3.acqTotal;
    otherExpense = sch3.otherTotal;
    expenseBasis = '실지거래가액 — 부표3의 ⑤ 취득가액 계와 ⑬ 기타 필요경비 계';
    if (sch3.acq1 > 0 && sch3.acq2 > 0) note('warn', 'sch3', '부표3의 ① 매입 자산과 ② 자기 건설 자산에 모두 금액이 있습니다. 한 가지만 해당하는지 확인하세요.');
    if (acquirePrice <= 0) note('error', 'sch3', '취득가액(매입가액 등)을 입력하세요.');
  } else {
    if (acqType === 'converted') {
      if (stdSale.total <= 0 || stdAcq.total <= 0) {
        note('error', 'stdPrice', '환산취득가액은 양도 당시·취득 당시 기준시가가 모두 있어야 계산됩니다.');
      } else {
        // 환산취득가액 = 양도가액 × 취득 당시 기준시가 ÷ 양도 당시 기준시가 (시행령 §176의2②)
        acquirePrice = Math.floor((salePrice * stdAcq.total) / stdSale.total);
      }
    } else {
      acquirePrice = pos(amounts.acqValue);
      if (acquirePrice <= 0) note('error', 'acqValue', `${ACQ_TYPES[acqType].label}을 입력하세요.`);
      if (stdAcq.total <= 0) note('warn', 'stdPrice', '필요경비 개산공제(취득 당시 기준시가의 3%)를 계산하려면 취득 당시 기준시가를 입력하세요.');
    }
    // 필요경비 개산공제: 취득 당시 기준시가 × 3% (미등기 0.3%) — 시행령 §163⑥
    lumpDeduct = Math.floor(stdAcq.total * (unregistered ? 0.003 : 0.03));
    otherExpense = lumpDeduct;
    expenseBasis = `${ACQ_TYPES[acqType].label} + 필요경비 개산공제(취득 당시 기준시가의 ${unregistered ? '0.3' : '3'}%)`;
    if (acqType === 'converted' && sch3.otherTotal > acquirePrice + lumpDeduct) {
      // §97② 단서: (환산취득가액 + 개산공제) < (자본적 지출 + 양도비) 이면 후자만 필요경비로 할 수 있다
      note('info', 'acqType', `자본적 지출·양도비 합계(${sch3.otherTotal.toLocaleString()}원)가 환산취득가액+개산공제보다 커서, 자본적 지출·양도비만 필요경비로 계산했습니다(소득세법 §97② 단서).`);
      acquirePrice = 0;
      otherExpense = sch3.otherTotal;
      lumpDeduct = 0;
      expenseBasis = '자본적 지출액 + 양도비 (소득세법 §97② 단서)';
    } else if (sch3.otherTotal > 0 || sch3.acqTotal > 0) {
      note('info', 'sch3', '실지거래가액이 아니면 부표3의 금액은 필요경비에 넣지 않고 개산공제만 적용합니다.');
    }
  }

  // ── 조합원입주권(원조합원): 관리처분계획인가 전·후 양도차익 (시행령 §166①, 책 208~211쪽) ──
  let rightCalc = null;
  if (original) {
    const A = pos(right.appraisal);
    if (!isISO(right.approvalDate)) note('error', 'right.approvalDate', '관리처분계획인가일을 입력하세요.');
    else if (right.approvalDate < asset.acquireDate) note('error', 'right.approvalDate', '원조합원은 기존주택 취득일이 관리처분계획인가일보다 앞서야 합니다. 인가일 이후에 샀다면 「승계조합원」을 고르세요.');
    else if (saleDate < right.approvalDate) note('error', 'right.approvalDate', '양도일이 관리처분계획인가일보다 빠릅니다. 인가 전 양도는 입주권이 아니라 주택 양도입니다.');
    if (A <= 0) note('error', 'right.appraisal', '기존건물과 부수토지의 평가액(권리가액)을 입력하세요. 관리처분계획서·조합원 분양계약서에 나옵니다.');
    if (settle === 'received' && settleAmount >= A && A > 0) note('error', 'right.settleAmount', '지급받은 청산금이 평가액보다 작아야 합니다.');
    const baseAcq = sch3.acqTotal - (settle === 'paid' ? settleAmount : 0);   // 기존주택 취득가액
    const capEtc = sch3.capEtcTotal;
    const preOther = Math.min(pos(right.preOther), capEtc);                    // 인가 전 자본적 지출 등
    if (pos(right.preOther) > capEtc) note('warn', 'right.preOther', '「인가 전 지출분」이 부표3의 자본적 지출 등 합계보다 큽니다. 합계까지만 반영했습니다.');
    const postOther = capEtc - preOther + sch3.saleTotal;                      // 인가 후 필요경비 + 양도비
    if (!checks.some((c) => c.level === 'error')) {
      let pre, post;
      if (settle === 'received') {
        // 인가 전 차익 × (평가액 − 받은 청산금) ÷ 평가액, 인가 후 = 양도가액 − (평가액 − 받은 청산금) − 경비
        const t = ((A - baseAcq - preOther) * (A - settleAmount)) / A;
        pre = t >= 0 ? Math.floor(t) : Math.ceil(t);
        post = salePrice - (A - settleAmount) - postOther;
        acquirePrice = salePrice - postOther - pre - post;   // 부표1 ⑫에 적을 금액(청산금 수령분에 해당하는 취득가액·경비를 뺀 값)
        otherExpense = postOther;
        expenseBasis = '조합원입주권(청산금 수령) — 취득가액·인가 전 필요경비는 (평가액 − 받은 청산금) ÷ 평가액 비율만큼만 반영';
        note('warn', 'right.settle', `지급받은 청산금 ${settleAmount.toLocaleString('ko-KR')}원은 이 신고서에 들어 있지 않습니다. 종전주택의 일부 양도로 보아 따로 신고합니다(양도시기: 소유권이전고시일의 다음 날).`);
      } else {
        pre = A - baseAcq - preOther;
        post = salePrice - (A + settleAmount) - postOther;
        expenseBasis = '조합원입주권 — 부표3의 ⑤ 취득가액 계(납부한 청산금 포함)와 ⑬ 기타 필요경비 계';
      }
      rightCalc = { appraisal: A, approvalDate: right.approvalDate, settle, settleAmount, baseAcq, preOther, postOther, preGain: pre, postGain: post };
    }
  } else if (kind === '입주권') {
    expenseBasis = '승계취득 조합원입주권 — 입주권 매입가액(프리미엄 포함)과 승계 후 납부한 분담금';
  } else if (kind === '분양권') {
    expenseBasis = '분양권 — 불입한 분양대금(계약금·중도금)과 프리미엄 등 실제 취득에 든 금액';
  }
  if (checks.some((c) => c.level === 'error')) return { ok: false, checks };

  // ── 양도차익 (부표1) ──
  const totalGain = salePrice - acquirePrice - otherExpense;
  // 원조합원 입주권의 비과세(§89①4): 요건을 갖추면 주택과 같이 12억 초과분만 과세
  let isWvr = isHouse && !unregistered ? (house.isWvr || '기타') : (original && right.exempt ? '1세대1주택' : '기타');
  const wholeSalePrice = pos(isRight ? right.wholeSalePrice : house.wholeSalePrice) || salePrice;   // 지분 양도·부담부증여는 주택 전체 가액으로 12억 판정
  const partial = (Number(asset.shareNum) || 1) < (Number(asset.shareDen) || 1) || !!filing.burdenGift;
  if (((isHouse && house.isWvr === '1세대1주택') || (original && right.exempt)) && partial && pos(isRight ? right.wholeSalePrice : house.wholeSalePrice) <= 0) {
    note('error', 'wholeSalePrice', '지분 양도·부담부증여의 1세대1주택은 「주택 전체 양도가액」을 입력해야 합니다. 12억원 초과 여부는 주택 전체 가액으로 판정합니다(소득세법 시행령 §156).');
  }
  const heavy = isHeavy(kind, house, saleDate) && !unregistered;
  if (heavy && isWvr === '1세대1주택') {
    note('warn', 'isWvr', '1세대1주택 비과세와 다주택 중과를 함께 선택했습니다. 비과세 요건을 갖춘 주택이면 중과 주택수·조정대상지역 입력을 비우세요.');
    isWvr = '기타';
  }
  let taxableGain = totalGain;
  let nontaxGain = 0;
  if (isWvr === '1세대1주택') {
    if (wholeSalePrice <= SINGLE_HH_NONTAX_THRESHOLD) {
      taxableGain = 0;
      nontaxGain = totalGain;
      note('info', 'isWvr', '양도가액이 12억원 이하인 1세대1주택은 전액 비과세라 신고할 세액이 없습니다(신고 의무도 없습니다). 비과세 요건을 다시 확인하세요.');
    } else {
      // 고가주택: 양도차익 × (양도가액 − 12억) ÷ 양도가액 (시행령 §160①)
      const t = (totalGain * (wholeSalePrice - SINGLE_HH_NONTAX_THRESHOLD)) / wholeSalePrice;
      taxableGain = totalGain >= 0 ? Math.floor(t) : Math.ceil(t);
      nontaxGain = totalGain - taxableGain;
    }
  }

  // ── 장기보유특별공제 ──
  const stayYears = isHouse ? Math.max(Math.trunc(Number(house.stayYears) || 0), 0)
    : original ? Math.max(Math.trunc(Number(right.stayYears) || 0), 0) : 0;
  let ltdRate = 0, ltdCode = '03', holdRate = 0, stayRate = 0;
  let ltd = 0;
  if (original && rightCalc) {
    // 입주권: 관리처분인가 전 양도차익에만, 기존주택 취득일 ~ 인가일의 보유·거주기간으로 공제 (시행령 §166⑤, 책 211쪽)
    const ltdHold = fullYears(asset.acquireDate, rightCalc.approvalDate);
    rightCalc.ltdHoldYears = ltdHold;
    if (isWvr === '1세대1주택' && stayYears >= 2) {
      const t = ltdTable2(ltdHold, stayYears);
      holdRate = Math.round(t.hold * 100); stayRate = Math.round(t.stay * 100);
    } else {
      holdRate = Math.round(ltdTable1(ltdHold) * 100);
    }
    ltdRate = holdRate + stayRate;
    ltdCode = ltdRate === 0 ? '03' : stayRate > 0 ? '01' : '02';
    // 고가 입주권이면 인가 전 차익도 12억 초과분 비율만큼만 과세대상
    const prePos = Math.max(rightCalc.preGain, 0);
    rightCalc.preTaxable = isWvr !== '1세대1주택' ? prePos
      : wholeSalePrice <= SINGLE_HH_NONTAX_THRESHOLD ? 0
        : Math.floor((prePos * (wholeSalePrice - SINGLE_HH_NONTAX_THRESHOLD)) / wholeSalePrice);
    if (rightCalc.postGain < 0 && prePos > 0) note('warn', 'right', '관리처분인가 후 양도차익이 음수(손실)입니다. 장기보유특별공제는 인가 전 양도차익 기준으로 계산했으니, 평가액(권리가액)과 양도가액을 다시 확인하세요.');
    ltd = Math.floor((rightCalc.preTaxable * ltdRate) / 100);
  } else if (!isRight && !unregistered && !heavy && holdYears >= 3) {
    const r = deductRates(isWvr, holdYears, stayYears, 0, kind);
    holdRate = r.holdDeductRate; stayRate = r.stayDeductRate;
    ltdRate = holdRate + stayRate;
    ltdCode = stayRate > 0 ? '01' : '02';
    if (ltdRate === 0) ltdCode = '03';
    ltd = Math.floor((Math.max(taxableGain, 0) * ltdRate) / 100);
  }
  const income = taxableGain - ltd;   // 부표1 ⑱ = 본표 ④

  // ── 본표 ──
  const prevIncome = won(adj.prevIncome);                 // ⑤ 같은 해 이미 신고한 양도소득금액
  const reductionIncome = pos(adj.reductionIncome);       // ⑥ 소득금액 차감 방식 감면
  const basicLimit = unregistered ? 0 : 2_500_000;
  const basic = Math.max(Math.min(basicLimit, income + prevIncome - reductionIncome), 0);   // ⑦ (연 250만원, 미등기 제외)
  const taxBase = Math.max(income + prevIncome - reductionIncome - basic, 0);                // ⑧

  const rateCode = rateCodeOf({ kind, unregistered, holdYears, heavy, ownCount: house.ownCount, withRight: !!house.withRight });
  // 세율: 해당하는 세율로 각각 계산해 가장 큰 산출세액을 적용한다 (§104① 후단, 서식 부표1 작성방법 1)
  const bracket = baseBracket(taxBase);
  const candidates = [];
  const baseTax = Math.max(pctOf(taxBase, pctInt(bracket.baseR)) - bracket.baseDc, 0);
  if (unregistered) {
    candidates.push({ label: '미등기 양도 70%', rate: UNREGISTERED_RATE, dc: 0, tax: pctOf(taxBase, pctInt(UNREGISTERED_RATE)), flat: true });
  } else {
    candidates.push({ label: `기본세율 ${Math.round(bracket.baseR * 100)}%`, rate: bracket.baseR, dc: bracket.baseDc, tax: baseTax, flat: false });
    const flat = kind === '분양권' ? (holdYears < 1 ? 0.7 : 0.6)                       // 분양권: 1년 미만 70%, 1년 이상 60% (책 318쪽)
      : (isHouse || kind === '입주권') ? (holdYears < 1 ? 0.7 : holdYears < 2 ? 0.6 : 0)   // 주택·입주권
        : (holdYears < 1 ? 0.5 : holdYears < 2 ? 0.4 : 0);
    if (flat) candidates.push({ label: kind === '분양권' ? `분양권 ${Math.round(flat * 100)}% (보유 ${holdYears < 1 ? '1년 미만' : '1년 이상'})` : `단기 보유 ${Math.round(flat * 100)}%`, rate: flat, dc: 0, tax: pctOf(taxBase, pctInt(flat)), flat: true });
    if (heavy) {
      const r = bracket.baseR + heavySurcharge(Number(house.ownCount), 0);
      candidates.push({ label: `다주택 중과 ${Math.round(r * 100)}% (기본세율 +${Math.round(heavySurcharge(Number(house.ownCount), 0) * 100)}%p)`, rate: r, dc: bracket.baseDc, tax: Math.max(pctOf(taxBase, pctInt(r)) - bracket.baseDc, 0), flat: false });
    }
    if (kind === '비사업토지') {
      const r = bracket.baseR + NONBIZ_LAND_SURCHARGE;
      candidates.push({ label: `비사업용 토지 ${Math.round(r * 100)}% (기본세율 +10%p)`, rate: r, dc: bracket.baseDc, tax: Math.max(pctOf(taxBase, pctInt(r)) - bracket.baseDc, 0), flat: false });
    }
  }
  const applied = candidates.reduce((a, c) => (c.tax > a.tax ? c : a), candidates[0]);
  const computedTax = applied.tax;   // ⑩
  if (!unregistered && candidates.length > 1 && applied === candidates[0] && candidates.some((c) => c.flat)) {
    note('warn', 'rateCode', `단기 보유 단일세율보다 기본세율로 계산한 세액이 커서 기본세율(${applied.label})을 적용했습니다(§104① 후단). 세율구분 코드(${rateCode})는 단기 보유 코드 그대로이니, 홈택스가 계산한 산출세액이 ${applied.tax.toLocaleString('ko-KR')}원과 같은지 꼭 확인하세요.`);
  }

  if (prevIncome !== 0 && (applied.flat || heavy || kind === '비사업토지')) {
    note('warn', 'prevIncome', '같은 해에 이미 신고한 양도소득이 있고 이번 자산이 단일세율·중과세율 대상이면 「자산별 세액 합계」와 「합산 기본세율 세액」 중 큰 쪽을 적용하는 비교과세(§104⑤)가 필요합니다. 여기서는 전체 과세표준에 이번 자산의 세율을 적용했으니 직접 검토하세요.');
  }

  // ── 세액공제·감면 ──
  const reductionTax = Math.min(pos(adj.reductionTax), computedTax);                 // ⑪
  let remain = computedTax - reductionTax;
  const foreignTaxCredit = Math.min(pos(adj.foreignTaxCredit), remain); remain -= foreignTaxCredit;   // ⑫
  const withholdingCredit = Math.min(pos(adj.withholdingCredit), remain); remain -= withholdingCredit; // ⑬
  const pensionCredit = Math.min(pos(adj.pensionCredit), remain); remain -= pensionCredit;             // ⑭
  // ⑮ 전자신고세액공제: 납세자 본인이 직접 전자신고(예정·확정)할 때 2만원. 세무대리인 대리신고는 적지 않는다.
  const eFileEligible = !!filing.eFile && !filing.byAgent && (type === 'preliminary' || type === 'final');
  const eFileCredit = eFileEligible ? Math.min(20_000, remain) : 0;
  remain -= eFileCredit;
  if (filing.eFile && filing.byAgent) note('info', 'eFile', '세무대리인이 대리 신고하면 신고서의 ⑮ 전자신고세액공제는 적지 않습니다(서식 작성방법 12번).');

  const prevTax = pos(adj.prevTax);   // ⑰ 기신고·결정·경정세액

  // ── 가산세 ⑯ ──
  const beforePenalty = remain - prevTax;   // 가산세를 빼고 본 납부할 세액
  const filingDate = isISO(filing.filingDate) ? filing.filingDate : '';
  const payDate = isISO(filing.payDate) ? filing.payDate : filingDate;
  const manual = adj.penaltyManual || {};
  const hasManual = (k) => manual[k] !== undefined && manual[k] !== null && manual[k] !== '';
  let penFile = 0, penPay = 0, penBook = 0;
  const penaltyNotes = [];
  if (type === 'late') {
    if (!filingDate) note('warn', 'filingDate', '기한 후 신고는 신고일을 입력해야 무신고가산세 감면과 납부지연가산세를 계산합니다.');
    const red = filingDate ? lateReduction(deadlines.due, filingDate) : 0;
    if (filingDate && filingDate <= deadlines.due) note('error', 'filingDate', `신고일(${filingDate})이 법정 신고기한(${deadlines.due}) 이내입니다. 기한 후 신고가 아니므로 신고 구분을 예정신고(또는 확정신고)로 바꾸세요.`);
    penFile = Math.floor((Math.max(beforePenalty, 0) * 20 * (100 - red)) / 10_000);
    penaltyNotes.push(`무신고가산세 20%${red ? ` — 기한 후 ${red === 50 ? '1개월' : red === 30 ? '3개월' : '6개월'} 이내 신고로 ${red}% 감면` : ''}`);
  } else if (type === 'amended') {
    if (!filingDate) note('warn', 'filingDate', '수정신고는 신고일을 입력해야 과소신고가산세 감면과 납부지연가산세를 계산합니다.');
    const red = filingDate ? amendReduction(deadlines.due, filingDate) : 0;
    penFile = Math.floor((Math.max(beforePenalty, 0) * 10 * (100 - red)) / 10_000);
    penaltyNotes.push(`과소신고가산세 10%${red ? ` — ${red}% 감면(수정신고 시기)` : ''}`);
  }
  if ((type === 'late' || type === 'amended') && payDate && payDate > deadlines.due) {
    const days = daysBetween(deadlines.due, payDate);   // 납부기한 다음 날부터 납부일까지
    penPay = Math.floor((Math.max(beforePenalty, 0) * days * 22) / 100_000);
    penaltyNotes.push(`납부지연가산세 ${days}일 × 0.022%`);
  } else if ((type === 'preliminary' || type === 'final') && filingDate && filingDate > deadlines.due) {
    note('warn', 'filingDate', `신고일(${filingDate})이 법정 신고기한(${deadlines.due})을 지났습니다. 신고 구분을 「기한 후 신고」로 바꾸세요.`);
  }
  // 환산취득가액·감정가액 가산세 5% (신축·증축 후 5년 이내 양도 건물) — 「기장불성실 등」 칸
  const convertedApplies = acqType === 'converted' || acqType === 'appraisal';
  if (!convertedApplies && pos(adj.convertedPenaltyBase) > 0) note('warn', 'convertedPenaltyBase', '환산취득가액·감정가액 가산세는 취득가액 종류가 환산취득가액 또는 감정가액일 때만 해당하므로 계산에 넣지 않았습니다.');
  const convertedPenaltyBase = convertedApplies ? pos(adj.convertedPenaltyBase) : 0;
  if (convertedPenaltyBase > 0) {
    penBook = pctOf(convertedPenaltyBase, 5);
    penaltyNotes.push('환산취득가액·감정가액 적용 가산세 5% (소득세법 §114의2)');
  }
  // 무신고·납부지연 가산세 직접 입력은 수정·기한 후 신고에만 쓴다 (예정·확정신고에 남은 값이 섞이지 않게)
  const manualOk = type === 'late' || type === 'amended';
  if (manualOk && hasManual('file')) penFile = pos(manual.file);
  if (manualOk && hasManual('pay')) penPay = pos(manual.pay);
  if (hasManual('book')) penBook = pos(manual.book);
  if (type === 'amended' || type === 'late') {
    note('info', 'penalty', '가산세는 일반 무신고·과소신고 기준으로 자동 계산한 값입니다. 부당행위, 예정신고 무신고 후 확정신고 등 다른 감면·중과 사유가 있으면 가산세 직접 입력 칸에 고쳐 넣으세요.');
  }
  const penaltyTotal = penFile + penPay + penBook;

  // ── ⑱ 납부할 세액 ~ ㉑ ──
  const payable = remain + penaltyTotal - prevTax;   // ⑱ = ⑩−⑪−⑫−⑬−⑭−⑮+⑯−⑰
  // 분납 한도: 1천만 초과 2천만 이하 → 1천만 초과분, 2천만 초과 → 50% 이하
  const installmentMax = payable > 20_000_000 ? Math.floor(payable / 2) : payable > 10_000_000 ? payable - 10_000_000 : 0;
  let installment = pos(adj.installment);
  if (adj.installment === 'max') installment = installmentMax;
  if (installment > installmentMax) {
    note('warn', 'installment', `분납할 세액이 한도(${installmentMax.toLocaleString()}원)를 넘어 한도로 맞췄습니다.`);
    installment = installmentMax;
  }
  const payNow = payable > 0 ? payable - installment : 0;   // ⑳
  const refund = payable < 0 ? -payable : 0;                // ㉑

  // ── 농어촌특별세 (감면세액의 20% — 농어촌특별세법 §5①1호) ──
  const ruralBase = Math.min(pos(adj.ruralBase), reductionTax);
  const ruralTax = Math.floor(ruralBase * 0.2);
  if (reductionTax > 0 && !adj.reductionKind) note('warn', 'reductionKind', '감면세액이 있으면 감면 종류(근거 조문)를 적고 감면신청서를 따로 제출해야 합니다.');

  // ── 개인지방소득세 (참고) — 과세표준 × 지방소득세율 = 국세 산출세액의 10%, 10원 미만 버림 ──
  const localComputed = Math.floor(computedTax / 10);
  const localReduction = Math.floor(reductionTax / 10);
  const localTax = Math.floor(Math.max(localComputed - localReduction - Math.floor(prevTax / 10), 0) / 10) * 10;

  // ── 자산종류·코드 ──
  const assetCode = kind === '입주권' ? ASSET_CODES.조합원입주권 : kind === '분양권' ? ASSET_CODES.분양권 : kind === '주택'
    ? (wholeSalePrice > SINGLE_HH_NONTAX_THRESHOLD ? ASSET_CODES.고가주택 : ASSET_CODES.일반주택)
    : kind === '건물' ? ASSET_CODES.기타건물 : ASSET_CODES.토지;
  const blankOr = (v, d) => (v === undefined || v === null || String(v).trim() === '' ? d : Number(v));
  const shareNum = blankOr(asset.shareNum, 1), shareDen = blankOr(asset.shareDen, 1);
  if (!(shareNum > 0) || !(shareDen > 0)) note('error', 'share', '양도 지분의 분자·분모는 1 이상의 숫자여야 합니다.');
  if (shareNum > shareDen) note('error', 'share', '양도 지분의 분자가 분모보다 큽니다.');
  const round2 = (x) => Math.round(x * 100) / 100;
  const landArea = Math.max(Number(asset.landArea) || 0, 0), bldgArea = Math.max(Number(asset.bldgArea) || 0, 0);

  // ── 점검 ──
  if (kind === '분양권') note('info', 'kind', '분양권은 장기보유특별공제가 없고, 세율은 보유 1년 미만 70%·1년 이상 60%입니다(2021.6.1 이후 양도분, 책 318쪽). 보유기간은 당첨일(전매 취득은 잔금 지급일)부터 셉니다.');
  if (kind === '입주권' && !original) note('info', 'kind', '승계취득한 조합원입주권은 장기보유특별공제와 §89①4 비과세 대상이 아닙니다(책 211쪽). 세율은 보유 1년 미만 70%·2년 미만 60%·2년 이상 기본세율입니다.');
  if (original) note('info', 'kind', '원조합원 입주권: 세율 판정 보유기간은 기존주택 취득일부터 양도일까지, 장기보유특별공제는 관리처분인가 전 양도차익에 기존주택 취득일~인가일 기간으로 적용했습니다(시행령 §166, 책 208~211쪽).');
  if (isRight && asset.unregistered) note('info', 'unregistered', '조합원입주권·분양권에는 미등기 양도 세율을 적용하지 않습니다.');
  if (totalGain < 0) note('info', 'gain', '양도차손입니다. 납부할 세액이 없어도 예정신고는 해야 합니다(책 216쪽).');
  if (isHouse && isWvr === '1세대1주택' && holdYears < 2) note('warn', 'isWvr', '보유기간이 2년 미만이면 1세대1주택 비과세 요건을 갖추지 못합니다. 비과세 여부를 확인하세요.');
  if (isHouse && saleDate >= HEAVY_RESUME_DATE && Number(house.isAdj) === 1 && Number(house.ownCount) >= 2 && !heavy) {
    note('info', 'heavy', '토지거래허가 신청분 보완책으로 중과에서 제외했습니다. 허가 신청일·양도기한을 확인하세요.');
  }
  if (!String(input.taxpayer?.name || '').trim()) note('error', 'taxpayer.name', '신고인 성명을 입력하세요.');
  const rrn = checkRrn(input.taxpayer?.rrn);
  if (!rrn.ok) note('error', 'taxpayer.rrn', `신고인 주민등록번호: ${rrn.reason}.`);
  else if (!rrn.checksumOk) note('warn', 'taxpayer.rrn', '신고인 주민등록번호의 검증번호가 옛 규칙과 맞지 않습니다. 2020년 10월 이후 부여·변경된 번호가 아니라면 오타인지 확인하세요.');
  const buyers = (input.buyers || []).filter((b) => String(b?.name || '').trim() || digits(b?.rrn));
  if (!buyers.length) note('warn', 'buyers', '양수인을 입력하세요(성명·주민등록번호·지분).');
  buyers.forEach((b, i) => {
    if (!String(b.name || '').trim()) note('error', `buyers.${i}.name`, `양수인 ${i + 1}의 성명을 입력하세요.`);
    const d = digits(b.rrn);
    if (d.length !== 13 && d.length !== 10) note('warn', `buyers.${i}.rrn`, `양수인 ${i + 1}의 주민등록번호(13자리) 또는 사업자등록번호(10자리)를 확인하세요.`);
  });
  if (buyers.length) {
    const s = buyers.reduce((a, b) => a + (Number(b.shareNum) || 1) / (Number(b.shareDen) || 1), 0);
    if (Math.abs(s - 1) > 0.0005) note('warn', 'buyers', `양수인 지분의 합이 1이 아닙니다(합계 ${round2(s)}).`);
  }
  if (!String(asset.address || '').trim()) note('warn', 'asset.address', '양도자산 소재지를 입력하세요.');
  if (asset.regNo && digits(asset.regNo).length !== 14) note('warn', 'asset.regNo', '부동산고유번호는 등기사항증명서 오른쪽 위의 14자리 숫자입니다.');
  if (acqType !== 'actual' && convertedPenaltyBase === 0 && kind !== '토지' && kind !== '비사업토지' && isISO(asset.acquireDate)
    && (asset.acquireCause === '신축') && holdYears < 5 && (acqType === 'converted' || acqType === 'appraisal')) {
    note('warn', 'convertedPenaltyBase', '신축 후 5년 이내에 양도하면서 환산취득가액·감정가액을 쓰면 그 금액의 5% 가산세가 있습니다. 가산세 대상 금액을 입력하세요.');
  }
  for (const r of sch3.rows) {
    if (acqType === 'actual' && r.need && !r.vendor) note('warn', `sch3.${r.key}`, `부표3 「${r.label}」: 거래상대방 상호(성명)·지급일·증빙종류를 적어야 합니다.`);
  }

  // ── 엔진 대조 (같은 해 다른 양도·소득금액 감면이 없을 때) ──
  let engine = null;
  if (original && rightCalc && prevIncome === 0 && reductionIncome === 0 && settle !== 'received') {
    // 「재건축·재개발 양도세」 계산기와 대조 (비과세 판정이 서로 같을 때만 비교)
    const e = calcRedevTransferTax({
      mode: 'inway', memberType: 'original', settle: settle === 'paid' ? 'paid' : 'none', settleAmount,
      acquireDate: asset.acquireDate, approvalDate: rightCalc.approvalDate, saleDate, salePrice,
      appraisal: rightCalc.appraisal, acquirePrice: rightCalc.baseAcq,
      capexList: [{ name: '인가 전', amount: rightCalc.preOther, phase: 'pre' }, { name: '인가 후·양도비', amount: rightCalc.postOther, phase: 'post' }],
      houseStatus: right.exempt ? 'single' : 'two', livePrevYears: stayYears,
    });
    if (e.ok) {
      const same = (e.verdict !== 'taxable') === (isWvr === '1세대1주택');
      if (!same) note('warn', 'right.exempt', right.exempt
        ? '비과세 요건 충족으로 입력했지만, 「재건축·재개발 양도세」 계산기의 판정(§89①4 — 인가일 현재 기존주택 2년 이상 보유 등)으로는 과세 대상입니다. 요건을 다시 확인하세요.'
        : '입력한 값으로는 §89①4 비과세 요건을 갖춘 것으로 보입니다. 비과세 대상이면 「1세대1주택 비과세 요건 충족」을 선택하세요.');
      else {
        engine = { transferTax: e.transferTax, diff: e.transferTax - computedTax };
        if (Math.abs(engine.diff) > 10) note('error', 'engine', `내부 대조 불일치: 신고서 산출세액 ${computedTax.toLocaleString()}원 ≠ 재건축·재개발 계산 엔진 ${e.transferTax.toLocaleString()}원. 입력값을 확인하세요.`);
      }
    }
  } else if (!isRight && prevIncome === 0 && reductionIncome === 0 && salePrice > 0) {
    const e = calcSaleIncomeTax(
      salePrice, acquirePrice + otherExpense, holdYears, stayYears, isWvr, kind,
      heavy ? Number(house.ownCount) : 0, heavy ? 1 : 0, 0, saleDate, 0, 0,
      isWvr === '1세대1주택' ? wholeSalePrice : 0, { unregistered },
    );
    engine = { transferTax: e.transferTax, diff: e.transferTax - computedTax };
    if (Math.abs(engine.diff) > 2) {
      note('error', 'engine', `내부 대조 불일치: 신고서 산출세액 ${computedTax.toLocaleString()}원 ≠ 계산 엔진 ${e.transferTax.toLocaleString()}원. 입력값을 확인하세요.`);
    }
  }

  const form = {
    taxYear: deadlines.taxYear,
    filingType: type,
    filingLabel: FILING_TYPES[type].label,
    main: {
      rateCode: `1-${rateCode}`,
      rateCodeLabel: RATE_CODES[rateCode],
      l4: income, l5: prevIncome, l6: reductionIncome, l7: basic, l8: taxBase,
      rate: applied.rate, rateLabel: applied.label, progressiveDeduction: applied.dc,
      l10: computedTax, l11: reductionTax, l12: foreignTaxCredit, l13: withholdingCredit, l14: pensionCredit, l15: eFileCredit,
      l16: { file: penFile, pay: penPay, book: penBook, total: penaltyTotal, notes: penaltyNotes },
      l17: prevTax, l18: payable, l19: installment, l20: payNow, l21: refund,
      installmentMax,
      rural: { l22: ruralBase, rate: ruralBase > 0 ? 0.2 : 0, l24: ruralTax, l27: ruralTax, l28: 0, l29: ruralTax, l30: 0 },
    },
    sch1: {
      rateCode: `1-${rateCode}`, assetCode,
      address: String(asset.address || '').trim(), regNo: digits(asset.regNo),
      saleDate, saleCause: asset.saleCause || '매매', acquireDate: asset.acquireDate, acquireCause: asset.acquireCause || '매매',
      landArea, bldgArea, shareNum, shareDen,
      landSaleArea: round2((landArea * shareNum) / shareDen), bldgSaleArea: round2((bldgArea * shareNum) / shareDen),
      holdYears, holdText: hp.text, stayYears,
      isExemptHouse: isWvr === '1세대1주택',
      l11: salePrice, l12: acquirePrice, acqType, acqTypeLabel: ACQ_TYPES[acqType].label, l14: otherExpense,
      totalGain, nontaxGain, l15: taxableGain,
      l16: ltd, ltdCode, ltdRate, holdRate, stayRate,
      l17StayYears: ltdCode === '01' ? stayYears : 0,
      l18: income,
      reductionKind: String(adj.reductionKind || '').trim(), reductionRate: Number(adj.reductionRate) || 0,
      l19: reductionTax > 0 ? pos(adj.reductionTaxIncome) : 0, l20: reductionIncome,
      stdSale, stdAcq, showStd: acqType === 'converted' || stdSale.total > 0 || stdAcq.total > 0,
      lumpDeduct, expenseBasis,
      right: rightCalc, memberType: kind === '입주권' ? (original ? 'original' : 'successor') : '',
    },
    sch3: acqType === 'actual' || (acqType === 'converted' && acquirePrice === 0) ? sch3 : null,
  };

  return {
    ok: !checks.some((c) => c.level === 'error'),
    checks,
    form,
    deadlines,
    local: {
      computed: localComputed, reduction: localReduction, tax: localTax, due: deadlines.localDue,
      note: '개인지방소득세(양도소득분)는 위택스 또는 시·군·구청에 따로 신고·납부합니다. 가산세는 위택스에서 따로 계산됩니다.',
    },
    candidates,
    engine,
    summary: {
      heavy, isWvr, unregistered, kind, holdYears, holdText: hp.text, isRight, rightReceived: settle === 'received',
      totalDue: payNow + ruralTax,                // 신고 때 낼 국세(양도세 + 농특세)
      grandTotal: Math.max(payable, 0) + ruralTax + localTax,
    },
  };
}
