/**
 * 양도소득세 「계산 기록」 — 계산기와 신고서(전자신고 파일) 화면을 잇는 공통 양식
 *
 * 흐름
 *  1) 양도소득세 계산기(index.html#transfer)에서 계산할 때마다 「계산 기록」 하나를 만든다. 상태는 「상담용」.
 *     같은 사람을 여러 번 계산해도 덮어쓰지 않고 기록을 따로 남긴다(언제 얼마라고 안내했는지 남도록).
 *  2) 신고서 화면(transfer-report.html)에서 기록을 가져와 그중 신고할 하나를 「신고 예정」으로 정한다.
 *     「신고 예정」은 한 번에 하나만 — 다른 기록을 신고 예정으로 바꾸면 이전 것은 상담용으로 돌아간다.
 *  3) 신고 예정 기록으로 신고서를 채우고 전자신고 파일을 만든다. 홈택스에 제출했으면 「신고 완료」로 바꾼다.
 *     신고 완료 기록은 잠긴다(상태를 되돌리지 않는다 — 수정신고는 새 기록으로).
 *
 * 개인정보 원칙
 *  - 계산 기록에는 성명·주민등록번호·주소·전화번호를 넣지 않는다. 금액·날짜·주택 판정값만 담는다.
 *    (그래서 계산기 화면에서 파일로 내려받아도 신원을 알 수 없다. 인적사항은 신고서 화면의 암호화 파일에만 있다.)
 *  - 가져오는 기록은 sanitizeRecord 로 틀에 맞는 값만 받는다(손댄 파일을 열어도 화면이 깨지지 않게).
 *  - 이 모듈은 통신·저장 코드를 쓰지 않는다(tests/web/transfer-report-privacy.test.js 가 검사).
 *
 * 개인지방소득세(양도소득분)
 *  - 세액: 국세 산출세액의 10% 기준(지방소득세율 = 소득세 세율의 10%), 신고기한 = 양도세 신고기한 + 2개월(§103의5·§103의7).
 *  - 국세청 안내: 세무서에 양도세를 신고하면 지자체가 신고기한 다다음달 10일경 납부서를 보내고,
 *    그 세액을 납부하면 개인지방소득세를 신고한 것으로 본다. 직접 신고하려면 위택스에서 양도소득분을 신고한다.
 *  - 위택스 전자신고 파일 규격은 확보하지 못해 파일은 만들지 않고 「위택스 입력표」만 만든다.
 */

import { CTA_REDUCTIONS } from './cta-reductions.js';

export const RECORD_SCHEMA = 'daehantax.transfer-record';
export const RECORD_VERSION = 1;

/** 기록 상태 */
export const RECORD_STATUS = {
  consult: { label: '상담만', desc: '계산해서 고객에게 안내만 한 기록' },
  planned: { label: '신고서 작성 중', desc: '이 계산으로 신고서를 쓰고 있는 기록 (한 번에 하나)' },
  filed: { label: '신고 완료', desc: '홈택스 제출을 마친 기록 — 잠겨서 바꿀 수 없습니다.' },
};

/** 계산기 입력 중 기록에 담는 항목 (모두 금액·날짜·선택값. 인적사항 없음) */
export const CALC_FIELDS = {
  assetType: 'string', unregistered: 'number',
  saleDate: 'date', marketPrice: 'number', acqDate: 'date', basePrice: 'number',
  acqTax: 'number', acqLegalFee: 'number', acqBrokerFee: 'number', acqOther: 'number',
  capitalExpense: 'number', saleBrokerFee: 'number', otherExpense: 'number',
  isWvr: 'string', stayPeriod: 'number', acqAdj: 'string', ownCount: 'number', isAdj: 'number',
};

/** 계산기 필요경비 칸 → 신고서 부표 3 항목 */
export const EXPENSE_TO_SCH3 = {
  acqTax: 'acqTax',               // 112 취득세
  acqLegalFee: 'acqLegalFee',     // 114 법무사비용
  acqBrokerFee: 'acqBrokerFee',   // 115 취득 중개수수료
  acqOther: 'acqOther',           // 116 기타 부대비용 (채권 매각차손·인지대 등 — 재개발·재건축 계산기에서 넘어옴)
  capitalExpense: 'capRepair',    // 260 자산가치 증가 수선비 (항목은 신고서에서 다시 고를 수 있음)
  saleBrokerFee: 'saleBrokerFee', // 290 양도비
  otherExpense: 'saleBrokerFee',  // 290 양도비 (신고서 작성비용·명도비 등 — 항목을 신고서에서 확인)
};

const ASSET_TYPES = ['주택', '토지', '비사업토지', '건물', '분양권', '입주권'];

/** 조합원입주권 기록에만 붙는 값 (재개발·재건축 계산기 → 신고서). 금액·날짜·선택값만 */
const REDEV_FIELDS = {
  memberType: ['original', 'successor'], settle: ['none', 'paid', 'received'],
  houseStatus: ['single', 'temp', 'two', 'three'],
  settleAmount: 'number', appraisal: 'number', postExpense: 'number', livePrevYears: 'number',
  approvalDate: 'date', completionDate: 'date', otherHouseAcquireDate: 'date', adjAtAcquire: 'bool',
};
function pickRedev(r) {
  const out = {};
  for (const [k, t] of Object.entries(REDEV_FIELDS)) {
    const x = r[k];
    if (Array.isArray(t)) out[k] = t.includes(x) ? x : t[0];
    else if (t === 'date') out[k] = isISO(x) ? x : '';
    else if (t === 'bool') out[k] = x === true || x === 1 || x === '1';
    else out[k] = Math.max(num(x), 0);
  }
  if (!r.houseStatus) out.houseStatus = 'two';   // 모르면 과세 쪽으로 — 비과세는 직접 고르게
  return out;
}
/** 조특법 감면 (자경농지·농지대토·공익사업 수용·장기임대주택) — 계산기 ⑤ → 신고서 ⑦. 금액·연수·예/아니오만 */
const CTA_NUM = ['farmYears', 'prevFarmYears', 'totalFarmYears', 'rentYears',
  'compCash', 'compBond', 'compBond3', 'compBond5', 'reducibleIncome', 'priorYear', 'prior4', 'priorSwap'];
const CTA_YES = ['resident', 'directFarm', 'zonedOver3y', 'timingOk', 'areaValueOk', 'newFarmStarted',
  'acquired2y', 'selfFarmed', 'sunsetConfirmed', 'nationalHousing', 'builtOk', 'rentStartBy2000', 'fullExempt'];
const yes = (x) => x === true || x === 1 || x === '1' || x === 'yes' || x === 'y';
function pickCta(src, assetType) {
  const kind = typeof src?.kind === 'string' ? src.kind : '';
  if (!CTA_REDUCTIONS[kind] || !CTA_REDUCTIONS[kind].assets.includes(assetType)) return null;
  const out = { kind };
  for (const k of CTA_NUM) out[k] = Math.max(num(src[k]), 0);
  for (const k of CTA_YES) out[k] = yes(src[k]);
  return out;
}
const WVR = ['다주택', '1세대1주택', '기타'];
const isISO = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** 고객 이름·메모 글자 수 한도, 한 보관함에 담는 계산 기록 수 한도 */
export const CLIENT_MAX = 30;
export const MEMO_MAX = 100;
export const RECORD_MAX = 3000;
/** 한 줄 글로 다듬는다 (줄바꿈·앞뒤 빈칸 없앰, 글자 수 한도) */
function cleanText(x, max) {
  return typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** 기록 번호 — 무작위(겹치지 않게). 인적사항에서 만들지 않는다. */
export function newRecordId(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 10; i += 1) s += 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(rand() * 31)];
  return `r-${s}`;
}

/** 계산기 입력값에서 기록에 담을 값만 골라낸다 */
export function pickCalcInput(v = {}) {
  const out = {};
  for (const [k, t] of Object.entries(CALC_FIELDS)) {
    const x = v[k];
    if (t === 'date') out[k] = isISO(x) ? x : '';
    else if (t === 'number') out[k] = Math.max(num(x), 0);
    else out[k] = typeof x === 'string' ? x.slice(0, 20) : '';
  }
  if (!ASSET_TYPES.includes(out.assetType)) out.assetType = '주택';
  if (!WVR.includes(out.isWvr) || out.assetType !== '주택') out.isWvr = out.assetType === '주택' ? '다주택' : '기타';
  if (out.assetType === '입주권' && plain(v.redev)) out.redev = pickRedev(v.redev);
  // 계산기는 감면을 ctaKind + 낱개 칸으로, 기록은 cta 묶음으로 갖는다 (둘 다 받는다)
  const cta = pickCta(plain(v.cta) ? v.cta : { ...v, kind: v.ctaKind }, out.assetType);
  if (cta && !(out.unregistered === 1)) out.cta = cta;
  out.unregistered = out.unregistered === 1 && out.assetType !== '분양권' && out.assetType !== '입주권' ? 1 : 0;
  out.isAdj = out.isAdj === 1 ? 1 : 0;
  if (out.unregistered === 1) delete out.cta;   // 미등기는 감면 배제
  return out;
}

/**
 * 계산기 결과로 계산 기록을 만든다.
 * @param {object} v       계산기 입력값 (calculators.js collect())
 * @param {object} r       계산 엔진 결과 (calcSaleIncomeTaxDetailed) — transferTax, localTax, total
 * @param {object} [opt]   { client(고객 이름), memo, now: Date, id }
 */
export function createRecord(v, r = {}, opt = {}) {
  const now = opt.now instanceof Date ? opt.now : new Date();
  return {
    schema: RECORD_SCHEMA,
    v: RECORD_VERSION,
    id: opt.id || newRecordId(),
    createdAt: stamp(now),
    client: cleanText(opt.client, CLIENT_MAX),
    memo: cleanText(opt.memo, MEMO_MAX),
    status: 'consult',
    calc: pickCalcInput(v),
    result: {
      transferTax: Math.max(num(r.transferTax), 0),
      localTax: Math.max(num(r.localTax), 0),
      total: Math.max(num(r.total ?? (num(r.transferTax) + num(r.localTax))), 0),
    },
    filing: null,   // 신고 완료 때 채움: { filedAt, fileName, transferTax, localTax, localDue }
  };
}

/**
 * 재개발·재건축 계산기(조합원입주권 양도)의 입력값을 계산 기록의 calc 모양으로 바꾼다.
 * 필요경비는 신고서 부표3 항목으로 옮기고, 인가 후에 쓴 비용 합계는 redev.postExpense 로 남긴다.
 * @param {object} p calcRedevTransferTax 에 넣은 값 (mode === 'inway')
 */
export function redevInputToCalc(p = {}) {
  const e = p.expenses || {};
  const g = (k) => Math.max(num(e[k]), 0);
  const custom = (phase) => (p.capexList || []).filter((c) => c && (c.phase || 'post') === phase)
    .reduce((a, c) => a + Math.max(num(c.amount), 0), 0);
  const post = g('newAcqTax') + g('capexPost') + g('redevCharge') + custom('post');
  return {
    assetType: '입주권', unregistered: 0,
    saleDate: p.saleDate, marketPrice: p.salePrice, acqDate: p.acquireDate, basePrice: p.acquirePrice,
    acqTax: g('acqTax') + g('regTax'), acqLegalFee: g('legalFee'), acqBrokerFee: g('acqBrokerFee'),
    acqOther: g('bondLoss') + g('etcAcq'),
    capitalExpense: g('capexPre') + custom('pre') + post,
    saleBrokerFee: g('saleBrokerFee') + custom('sale'), otherExpense: g('filingFee') + g('etcSale'),
    isWvr: '기타', stayPeriod: 0, ownCount: 0, isAdj: 0,
    redev: {
      memberType: p.memberType, settle: p.settle, settleAmount: p.settleAmount, appraisal: p.appraisal,
      postExpense: post, livePrevYears: p.livePrevYears, approvalDate: p.approvalDate, completionDate: p.completionDate,
      houseStatus: p.houseStatus, otherHouseAcquireDate: p.otherHouseAcquireDate, adjAtAcquire: !!p.adjAtAcquire,
    },
  };
}

/** 기록 한 건을 틀에 맞춰 받는다. 틀에 맞지 않으면 null */
export function sanitizeRecord(o) {
  if (!plain(o) || o.schema !== RECORD_SCHEMA || o.v !== RECORD_VERSION) return null;
  if (typeof o.id !== 'string' || !/^r-[a-z0-9]{6,20}$/.test(o.id)) return null;
  if (!plain(o.calc)) return null;
  const res = plain(o.result) ? o.result : {};
  const f = plain(o.filing) ? o.filing : null;
  return {
    schema: RECORD_SCHEMA,
    v: RECORD_VERSION,
    id: o.id,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt.slice(0, 16) : '',
    client: cleanText(o.client, CLIENT_MAX),
    memo: cleanText(o.memo, MEMO_MAX),
    status: RECORD_STATUS[o.status] ? o.status : 'consult',
    calc: pickCalcInput(o.calc),
    result: { transferTax: Math.max(num(res.transferTax), 0), localTax: Math.max(num(res.localTax), 0), total: Math.max(num(res.total), 0) },
    filing: f ? {
      filedAt: typeof f.filedAt === 'string' ? f.filedAt.slice(0, 16) : '',
      fileName: typeof f.fileName === 'string' ? f.fileName.slice(0, 40) : '',
      transferTax: Math.max(num(f.transferTax), 0),
      localTax: Math.max(num(f.localTax), 0),
      localDue: isISO(f.localDue) ? f.localDue : '',
    } : null,
  };
}

/**
 * 가져온 파일 내용(JSON 문자열)에서 기록을 읽는다. 기록 1건 또는 { records:[...] } 묶음을 받는다.
 * @returns {{records:Array, skipped:number}}
 */
export function parseRecordFile(text) {
  let o;
  try { o = JSON.parse(text); } catch { return { records: [], skipped: 1 }; }
  const list = Array.isArray(o?.records) ? o.records : [o];
  const records = [];
  let skipped = 0;
  for (const x of list.slice(0, 200)) {
    const r = sanitizeRecord(x);
    if (r) records.push(r); else skipped += 1;
  }
  return { records, skipped };
}

/** 기록 목록에 더한다. 같은 번호가 이미 있으면 기존 것을 둔다(덮어쓰지 않음). */
export function addRecords(list, incoming) {
  const out = [...list];
  let added = 0;
  for (const r of incoming) {
    if (out.some((x) => x.id === r.id)) continue;
    out.push({ ...r, status: r.status === 'filed' ? 'filed' : 'consult' });   // 가져온 기록은 상담용으로 (신고 예정은 이 화면에서 다시 정함)
    added += 1;
  }
  return { list: out, added };
}

/**
 * 상태를 바꾼다. 규칙
 *  - 신고 완료 기록은 바꾸지 않는다.
 *  - 「신고 예정」은 한 번에 하나: 새로 신고 예정을 정하면 다른 신고 예정은 상담용으로.
 *  - 「신고 완료」는 markFiled 로만.
 * @returns {{list:Array, ok:boolean, reason?:string}}
 */
export function setRecordStatus(list, id, status) {
  const cur = list.find((r) => r.id === id);
  if (!cur) return { list, ok: false, reason: '기록을 찾지 못했습니다.' };
  if (cur.status === 'filed') return { list, ok: false, reason: '신고 완료 기록은 바꿀 수 없습니다. 수정신고는 새 계산 기록으로 하세요.' };
  if (status !== 'consult' && status !== 'planned') return { list, ok: false, reason: '신고 완료는 전자신고 파일을 만든 뒤에 표시합니다.' };
  const out = list.map((r) => {
    if (r.id === id) return { ...r, status };
    if (status === 'planned' && r.status === 'planned') return { ...r, status: 'consult' };
    return r;
  });
  return { list: out, ok: true };
}

/**
 * 신고 완료로 표시한다(홈택스 제출을 마쳤을 때). 신고서 계산 결과의 세액·지방소득세 기한을 함께 남긴다.
 * @param {object} info { filedAt(YYYY-MM-DD HH:MM), fileName, transferTax, localTax, localDue }
 */
export function markFiled(list, id, info = {}) {
  const cur = list.find((r) => r.id === id);
  if (!cur) return { list, ok: false, reason: '기록을 찾지 못했습니다.' };
  if (cur.status !== 'planned') return { list, ok: false, reason: '신고 예정 기록만 신고 완료로 바꿀 수 있습니다.' };
  const filing = {
    filedAt: String(info.filedAt || '').slice(0, 16),
    fileName: String(info.fileName || '').slice(0, 40),
    transferTax: Math.max(num(info.transferTax), 0),
    localTax: Math.max(num(info.localTax), 0),
    localDue: isISO(info.localDue) ? info.localDue : '',
  };
  return { list: list.map((r) => (r.id === id ? { ...r, status: 'filed', filing } : r)), ok: true };
}

/** 화면 목록 순서: 신고 예정 → 상담용(최근 것부터) → 신고 완료 */
export function sortRecords(list) {
  const rank = { planned: 0, consult: 1, filed: 2 };
  return [...list].sort((a, b) => (rank[a.status] - rank[b.status]) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * 상담 기록을 넣거나 고친다 (계산기의 「상담 기록으로 저장」).
 *  - 처음 보는 번호면 상담용으로 더한다.
 *  - 같은 번호가 있으면 고객 이름·메모·계산값을 새로 바꾼다(상태는 그대로). 같은 계산을 두 번 눌러도 한 건만 남는다.
 *  - 신고 완료 기록은 바꾸지 않는다.
 * @returns {{list:Array, ok:boolean, added?:boolean, reason?:string}}
 */
export function upsertConsultRecord(list, rec) {
  const i = list.findIndex((r) => r.id === rec.id);
  if (i < 0) {
    if (list.length >= RECORD_MAX) return { list, ok: false, reason: `계산 기록이 ${RECORD_MAX}건으로 가득 찼습니다. 오래된 상담 기록을 지우세요.` };
    return { list: [...list, { ...rec, status: 'consult' }], ok: true, added: true };
  }
  const cur = list[i];
  if (cur.status === 'filed') return { list, ok: false, reason: '이미 신고 완료로 표시한 기록이라 바꿀 수 없습니다.' };
  const next = { ...cur, client: rec.client, memo: rec.memo, calc: rec.calc, result: rec.result };
  return { list: list.map((r, k) => (k === i ? next : r)), ok: true, added: false };
}

/** 상담 기록을 지운다. 신고 완료 기록은 지우지 않는다(신고 이력). */
export function removeRecord(list, id) {
  const cur = list.find((r) => r.id === id);
  if (!cur) return { list, ok: false, reason: '기록을 찾지 못했습니다.' };
  if (cur.status === 'filed') return { list, ok: false, reason: '신고 완료 기록은 지울 수 없습니다.' };
  return { list: list.filter((r) => r.id !== id), ok: true };
}

/**
 * 상담 기록 목록 — 검색어(고객 이름·메모·계산일·양도일 일부)로 거르고, 계산일 최근 순.
 * 검색어는 띄어쓰기로 나눠 모두 들어 있는 것만 (예: "홍길동 2026-05").
 */
export function listRecords(list, query = '') {
  const words = String(query).trim().split(/\s+/).filter(Boolean);
  return [...list]
    .filter((r) => {
      const hay = `${r.client || ''} ${r.memo || ''} ${r.createdAt || ''} ${r.calc?.saleDate || ''} ${r.calc?.assetType || ''}`;
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** 신고서 화면 목록에 기본으로 보일 기록 (신고 예정만) */
export const plannedRecords = (list) => list.filter((r) => r.status === 'planned');

/**
 * 계산 기록을 신고서 입력값(transfer-report.js 의 상태 S)에 채울 값으로 바꾼다.
 * 인적사항·양수인·주소·거래상대방은 건드리지 않는다(신고서 화면에서 입력).
 * @returns {{asset:object, amounts:object, house:object|null, adjust:object}}
 */
export function recordToReturnPatch(rec) {
  const c = rec.calc;
  const sch3 = [{ key: 'buyPrice', amount: String(c.basePrice || '') }];
  for (const [k, key] of Object.entries(EXPENSE_TO_SCH3)) {
    if (c[k] > 0) sch3.push({ key, amount: String(c[k]) });
  }
  const isHouse = c.assetType === '주택';
  const rd = c.assetType === '입주권' ? (c.redev || pickRedev({})) : null;
  const ct = c.cta;
  return {
    asset: { kind: c.assetType, saleDate: c.saleDate, acquireDate: c.acqDate, unregistered: c.unregistered === 1 },
    // 감면: 신고서 ⑦ 입력 모양(금액·연수는 글자, 예/아니오는 true/false)으로. 감면세액(⑪)은 신고서가 자동 계산
    adjust: {
      reductionTax: '', reductionKind: '', ruralBase: '',
      cta: ct ? {
        ...Object.fromEntries(CTA_NUM.map((k) => [k, ct[k] ? String(ct[k]) : ''])),
        ...Object.fromEntries(CTA_YES.map((k) => [k, !!ct[k]])),
        kind: ct.kind,
      } : { kind: '' },
    },
    amounts: {
      salePrice: String(c.marketPrice || ''), acqType: 'actual', acqValue: '', sch3,
      ...(rd ? {
        redev: {
          ...rd,
          settleAmount: rd.settleAmount ? String(rd.settleAmount) : '', appraisal: rd.appraisal ? String(rd.appraisal) : '',
          postExpense: rd.postExpense ? String(rd.postExpense) : '', livePrevYears: rd.livePrevYears,
          adjAtAcquire: rd.adjAtAcquire,
        },
      } : {}),
    },
    house: isHouse ? {
      // 신고서는 「1세대1주택」과 「과세(기타)」 두 가지 — 계산기의 「다주택」은 과세(기타)로 옮기고 중과 판정은 주택수·조정지역으로 한다
      isWvr: c.isWvr === '1세대1주택' ? '1세대1주택' : '기타',
      stayYears: c.stayPeriod,
      ownCount: c.isWvr === '다주택' ? c.ownCount : 1,
      isAdj: c.isWvr === '다주택' ? String(c.isAdj) : '0',
      // 1세대1주택이면 고가주택(12억) 판정에 쓰는 전체 양도가액 — 지분 양도가 아니면 양도가액과 같다
      wholeSalePrice: c.isWvr === '1세대1주택' ? String(c.marketPrice || '') : '',
    } : null,
  };
}

/**
 * 개인지방소득세(양도소득분) 위택스 입력표 — 신고서 계산 결과(buildTransferReturn)에서 만든다.
 * @returns {{rows:Array<[string,string]>, tax:number, due:string, routes:Array<string>}}
 */
export function localTaxSheet(ret) {
  const m = ret.form.main;
  const w = (n) => `${(Number(n) || 0).toLocaleString('ko-KR')}원`;
  const pct = (x) => `${Math.round(x * 1000) / 10}%`;
  const rows = [
    ['과세표준 (양도소득세 과세표준과 같음)', w(m.l8)],
    ['세율 (양도소득세 세율의 10%)', m.rate ? `${pct(m.rate / 10)}${m.progressiveDeduction ? ` · 누진공제 ${w(Math.floor(m.progressiveDeduction / 10))}` : ''}` : '-'],
    ['산출세액', w(ret.local.computed)],
    ['감면세액', w(ret.local.reduction)],
    ['기신고·결정세액', w(Math.floor((m.l17 || 0) / 10))],
    ['납부할 세액 (가산세 제외, 10원 미만 버림)', w(ret.local.tax)],
    ['신고·납부기한', ret.local.due],
  ];
  return {
    rows,
    tax: ret.local.tax,
    due: ret.local.due,
    routes: [
      '방법 1 — 지자체 납부서로 납부: 세무서에 양도세를 신고하면 지자체가 양도세 신고기한의 다다음 달 10일경 납부서를 보냅니다. 그 세액을 기한 안에 내면 개인지방소득세를 신고한 것으로 봅니다(국세청 안내). 납부서 세액이 위 금액과 같은지 확인하세요.',
      '방법 2 — 위택스에서 직접 신고: 위택스의 개인지방소득세(양도소득분) 신고 화면에 위 표대로 입력합니다. 감면·가산세가 있거나 납부서를 기다리지 않고 바로 낼 때 씁니다.',
    ],
  };
}

/**
 * 계산 기록 → 신고서 상태에 채운다 (계산기에서 바로 넘어올 때·「신고서에 채우기」 둘 다 이것을 쓴다).
 * 앞서 다른 건으로 입력한 주택 판정·감면 값이 남지 않도록 house·adjust 는 빈 값에서 다시 채우고,
 * 인적사항·양수인·소재지·신고 구분 같은 신고서 전용 칸은 그대로 둔다.
 * @param {object} state 신고서 상태 S (바뀐다)
 * @param {object} rec   계산 기록
 * @param {object} fresh 빈 신고서 상태 (blank())
 */
export function applyRecordToReturn(state, rec, fresh) {
  const patch = recordToReturnPatch(rec);
  Object.assign(state.asset, patch.asset);
  if (patch.asset.kind !== '주택') state.asset.saleCause = state.asset.saleCause || '매매';
  state.amounts = { ...fresh.amounts, ...patch.amounts };
  state.house = { ...fresh.house, ...(patch.house || {}) };
  state.adjust = {
    ...fresh.adjust,
    // 직전 신고(합산)·가산세 칸은 신고서 전용이므로 남긴다
    prevIncome: state.adjust?.prevIncome ?? '', prevTax: state.adjust?.prevTax ?? '',
    penFile: state.adjust?.penFile ?? '', penPay: state.adjust?.penPay ?? '', installment: state.adjust?.installment ?? '',
    ...patch.adjust,
    cta: { ...fresh.adjust.cta, ...patch.adjust.cta },
  };
  state.activeRecordId = rec.id;
  return state;
}
