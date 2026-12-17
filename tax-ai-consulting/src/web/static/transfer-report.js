/**
 * 양도소득세 신고서 · 전자신고 파일 화면
 *
 * 개인정보 원칙 (이 파일을 고칠 때 반드시 지킬 것 — tests/web/transfer-report-privacy.test.js 가 검사한다)
 *  - fetch / XMLHttpRequest / WebSocket / sendBeacon / EventSource 를 쓰지 않는다 (서버로 보내지 않는다).
 *  - localStorage / sessionStorage / indexedDB / 쿠키에 입력값을 쓰지 않는다 (상태는 메모리 변수 S 에만 둔다).
 *  - 주소(URL)·콘솔 로그에 입력값을 싣지 않는다.
 *  - 저장은 사용자가 정한 암호로 암호화한 파일(AES-GCM)로만 한다.
 *    단, 여러 신고 건을 모으는 「보관함」 파일은 석제 님 요청(2026-12-16)으로 암호 없이(주민번호 포함) PC에 저장한다
 *    (core/transfer-case-box.js). 주민번호는 화면에 가리지 않고 보인다. 예전 암호 파일도 열 수 있다.
 *  - 보관함은 PC 파일로만 저장한다 (구글 드라이브 저장은 석제 님 결정 2026-12-17로 뺐다).
 *  - 보관함 = 「상담 기록」(계산기로 계산해 고객에게 안내한 금액, 고객 이름·메모) + 「신고 건」(인적사항까지 넣은 신고서)
 */

import {
  buildTransferReturn, checkRrn, checkBizNo, maskRrn, formatRrn,
  FILING_TYPES, ASSET_KINDS, ACQ_TYPES, SCH3_ITEMS, EVIDENCE_CODES, LTD_CODES,
} from '../../core/transfer-return.js';
import {
  buildTransferEfile, describeTransferEfile, REG_PURPOSES, REG_CAUSES, BUYER_RELATIONS, REFUND_BANKS, regCauseFor,
} from '../../core/efile/transfer-efile.js';
import {
  RECORD_STATUS, RECORD_MAX, parseRecordFile, addRecords, setRecordStatus, markFiled, sanitizeRecord,
  applyRecordToReturn, localTaxSheet, upsertConsultRecord, removeRecord, listRecords,
} from '../../core/transfer-record.js';
import { efileMissing, isEfileRequired } from '../../core/efile/efile-required.js';
import { ctaOptionsFor } from '../../core/cta-reductions.js';
import { REDUCTION_CODES } from '../../core/efile/reduction-codes.js';
import { buildBjdIndex, parseAddress, decodeBjdTable, searchBjd, pickFromKakao } from '../../core/efile/bjd-address.js';
import { BJD_DATA, BJD_SOURCE } from '../../core/efile/bjd-table.js';
import {
  emptyBox, hasCaseContent, upsertCase, removeCase, listCases, readBox, boxToText, BOX_KIND,
} from '../../core/transfer-case-box.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (Number(n) || 0).toLocaleString('ko-KR');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const set = (o, path, v) => { const ks = path.split('.'); const last = ks.pop(); let a = o; for (const k of ks) { a[k] ??= {}; a = a[k]; } a[last] = v; };

// 세무대리인 고정값 — 대한세무법인 상호·사업자번호·전화 (석제 님 요청 2026-12-17). 새 신고 건에 늘 들어가고, 바꿀 때만 ⑧에서 펼쳐 고친다.
// 관리번호·홈택스 ID는 고정값으로 두지 않는다(석제 님 요청) — 신고 건마다 ⑧에서 적는다.
export const FIRM_AGENT = Object.freeze({ name: '대한세무법인', bizNo: '129-81-68431', mgmtNo: '', birth: '', phone: '031-783-8877' });

// ── 상태: 메모리에만 둔다 ─────────────────────────────────────────────────────
const blank = () => ({
  caseId: '',   // 보관함 안의 건 번호 (처음 저장할 때 붙는다)
  filing: { type: 'preliminary', byAgent: '1', eFile: true, filingDate: today(), payDate: '', burdenGift: false, baseReturn: 'preliminary' },
  taxpayer: { name: '', rrn: '', phone: '', email: '', address: '', foreigner: false, nonResident: false },
  agent: { ...FIRM_AGENT },
  buyers: [{ name: '', rrn: '', shareNum: 1, shareDen: 1, relation: 'ZA' }],
  asset: { kind: '주택', saleDate: '', acquireDate: '', saleCause: '매매', acquireCause: '매매', address: '', regNo: '',
    landArea: '', bldgArea: '', shareNum: 1, shareDen: 1, unregistered: false },
  amounts: { salePrice: '', acqType: 'actual', acqValue: '', stdSale: { bldg: '', land: '' }, stdAcq: { bldg: '', land: '' },
    sch3: [{ key: 'buyPrice', amount: '' }, { key: 'acqTax', amount: '' }, { key: 'acqLegalFee', amount: '' }, { key: 'saleBrokerFee', amount: '' }],
    // 조합원입주권일 때만 씀 — 관리처분계획인가 전·후 계산 (소득세법 시행령 §166)
    redev: { memberType: 'original', approvalDate: '', appraisal: '', settle: 'none', settleAmount: '', postExpense: '',
      houseStatus: 'two', livePrevYears: 0, otherHouseAcquireDate: '', adjAtAcquire: false, completionDate: '' } },
  house: { isWvr: '기타', stayYears: 0, ownCount: 1, isAdj: '0', wholeSalePrice: '', withRight: false, landtradeApply: false, isNewAdj: false },
  adjust: { prevIncome: '', prevTax: '', reductionTax: '', reductionKind: '', ruralBase: '', convertedPenaltyBase: '',
    penFile: '', penPay: '', installment: '',
    // 고령 1주택자 등 비수도권 이주 감면 (2026.12 신설 — 요건은 보도 기준, 조문 확인 전)
    senior: { apply: false, age: '', oneHouse: false, metro: false, stay2Now: false, stay5Total: false,
      thirdParty: false, relocate: false, buyNonMetro: false },
    // 조특법 감면 (자경농지 §69·농지대토 §70·공익사업 수용 §77·장기임대주택 §97) — 요건·감면율·한도·농특세 자동 계산
    cta: { kind: '', reducibleIncome: '', priorYear: '', prior4: '', priorSwap: '',
      farmYears: '', resident: false, directFarm: false, zonedOver3y: false,
      prevFarmYears: '', timingOk: false, areaValueOk: false, newFarmStarted: false, totalFarmYears: '',
      acquired2y: false, compCash: '', compBond: '', compBond3: '', compBond5: '', selfFarmed: false, sunsetConfirmed: false,
      nationalHousing: false, builtOk: false, rentStartBy2000: false, rentYears: '', fullExempt: false } },
  efile: { userId: '', variant: 'office', stdKind: '', reductionCode: '', farmPostMgmt: false,
    taxpayerAddr: { bjdCode: '', lot: '', mountain: false, aptName: '', aptDong: '', aptHo: '' },
    assetAddr: { bjdCode: '', lot: '', mountain: false, aptName: '', aptDong: '', aptHo: '' },
    saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' },
    refund: { bank: '', account: '' } },
  // 계산기에서 가져온 계산 기록 (상담용 · 신고 예정 · 신고 완료) — 이 암호화 저장 파일 안에만 남는다
  records: [],
  activeRecordId: '',
});
let S = blank();
let dirty = false;
// 보관함 — 메모리에만 있다가 「보관함에 저장」 때 PC 파일(.yangdo) 하나로 저장된다
//  · 상담 기록은 S.records, 신고 건은 BOX.cases 에 둔다 (파일에는 둘 다 들어간다)
let BOX = emptyBox();
let boxDirty = false;    // 파일에 아직 반영 안 된 보관함 변경 (상담 기록 추가·지우기, 신고 건 빼기 등)
let boxHandle = null;    // 크롬·엣지: 연 파일에 그대로 덮어쓰기 위한 손잡이
let boxName = '';        // 지금 연 보관함 파일 이름 ('' = 아직 열지 않음)
let boxSavedAt = '';     // 마지막으로 파일에 저장한 시각
let boxQuery = '';
let boxTab = 'records';  // 'records' 상담 기록 | 'cases' 신고 건
let hiRecId = '';        // 방금 계산기에서 넘어온 상담 기록 (목록에서 강조)
let view = 'both';       // 계산기 탭 안: 'box' 보관함만 | 'report' 신고서 작성 / 따로 연 화면: 'both'
let lastRet = null;
let lastFileUrl = null;
let lastFileName = '';
let printMask = false;   // 화면 신고서는 주민번호를 그대로 보인다 (가림은 인쇄 버튼에서 고름)
let addrMsg = { taxpayer: '', asset: '' };
let bjdIx;
/** 법정동코드 색인 — 처음 쓸 때 한 번만 만든다 (코드표는 화면에 실려 있어 밖으로 묻지 않는다) */
const bjdIndex = () => { if (bjdIx === undefined) bjdIx = BJD_DATA ? buildBjdIndex(decodeBjdTable(BJD_DATA)) : null; return bjdIx; };

// ── 입력 칸 정의 ─────────────────────────────────────────────────────────────
const opt = (o) => Object.entries(o).map(([value, v]) => ({ value, label: typeof v === 'string' ? v : v.label }));
const isHouse = () => S.asset.kind === '주택';
const isInway = () => S.asset.kind === '입주권';
const isOrigMember = () => isInway() && S.amounts.redev?.memberType !== 'successor';
const byAgent = () => S.filing.byAgent === '1';
/** 대리 신고인데 세무대리인 칸이 모두 비어 있으면(옛 저장 건 등) 고정값(상호·사업자번호·전화)을 넣는다 */
export function fillFirmAgent(st) {
  if (st.filing.byAgent !== '1') return st;
  if (!['name', 'bizNo', 'mgmtNo', 'birth', 'phone'].some((k) => String(st.agent[k] ?? '').trim())) Object.assign(st.agent, FIRM_AGENT);
  return st;
}
const lateOrAmended = () => S.filing.type === 'late' || S.filing.type === 'amended';
const seniorShown = () => S.asset.kind === '주택' && String(S.asset.saleDate || '') >= '2027-01-01';
const seniorOn = () => seniorShown() && !!S.adjust.senior?.apply;
const notActual = () => S.amounts.acqType !== 'actual';
const ctaOpts = () => [{ value: '', label: '해당 없음 (감면세액을 직접 입력하거나 감면 없음)' },
  ...ctaOptionsFor(S.asset.kind).map((o) => ({ value: o.key, label: o.label }))];
const ctaShown = () => ctaOptionsFor(S.asset.kind).length > 0;
const ctaOn = () => ctaOptionsFor(S.asset.kind).some((o) => o.key === S.adjust.cta?.kind);
const ctaIs = (k) => () => ctaOn() && S.adjust.cta.kind === k;

const SECTIONS = [
  { title: '① 신고 구분', fields: [
    { p: 'filing.type', label: '신고 구분', type: 'select', options: opt(FILING_TYPES) },
    { p: 'filing.byAgent', label: '작성 주체', type: 'select', options: [{ value: '1', label: '세무대리인이 대리 신고' }, { value: '0', label: '납세자 본인이 직접 신고' }] },
    { p: 'filing.filingDate', label: '신고서 작성일 (신고일)', type: 'date' },
    { p: 'filing.payDate', label: '납부(예정)일 — 납부지연가산세 계산', type: 'date', show: lateOrAmended },
    { p: 'filing.baseReturn', label: '대상 신고 (가산세 기산 기한)', type: 'select', show: lateOrAmended,
      options: [{ value: 'preliminary', label: '예정신고 기한 기준' }, { value: 'final', label: '확정신고 기한 기준' }] },
    { p: 'filing.eFile', label: '홈택스 전자신고로 제출 (본인 직접 신고면 전자신고세액공제 2만원)', type: 'check', wide: true },
    { p: 'filing.burdenGift', label: '부담부증여의 채무 인수분 (예정신고기한이 3개월)', type: 'check', wide: true },
  ] },
  { title: '② 신고인 (양도인)', note: '주민등록번호를 넣으면 바로 아래에 형식·검증번호가 맞는지 보입니다.', fields: [
    { p: 'taxpayer.name', label: '성명', type: 'text' },
    { p: 'taxpayer.rrn', label: '주민등록번호', type: 'rrn' },
    { p: 'taxpayer.phone', label: '전화번호', type: 'text', mode: 'tel' },
    { p: 'taxpayer.address', label: '주소 — 주민등록상 주소 전체 (적으면 전자신고용 법정동코드를 찾아 넣습니다)', type: 'text', wide: true },
    { p: 'efile.taxpayerAddr', type: 'addrbox', which: 'taxpayer', wide: true },
    { p: 'taxpayer.email', label: '전자우편주소', type: 'text', fold: 'more' },
    { p: 'taxpayer.foreigner', label: '외국인', type: 'check', fold: 'more' },
    { p: 'taxpayer.nonResident', label: '비거주자', type: 'check', fold: 'more' },
  ] },
  { title: '③ 양수인 (매수인)', note: '공동 매수면 「양수인 추가」로 사람마다 지분을 적습니다. 법인이면 사업자등록번호 10자리를 적습니다.', custom: 'buyers' },
  { title: '④ 양도자산 · 거래일', fields: [
    { p: 'asset.kind', label: '자산 종류', type: 'select', options: opt(ASSET_KINDS) },
    { p: 'asset.saleDate', label: '양도일 (잔금일·등기접수일 중 빠른 날)', type: 'date' },
    { p: 'asset.acquireDate', label: '취득일', type: 'date' },
    { p: 'asset.saleCause', label: '양도 원인', type: 'select', options: ['매매', '수용', '협의매수', '교환', '공매', '경매', '부담부증여', '기타'].map((v) => ({ value: v, label: v })) },
    { p: 'asset.acquireCause', label: '취득 원인', type: 'select', options: ['매매', '상속', '증여', '신축', '분양', '경매', '교환', '기타'].map((v) => ({ value: v, label: v })) },
    { p: 'asset.address', label: '소재지 — 판 부동산의 주소 전체 (적으면 전자신고용 법정동코드를 찾아 넣습니다)', type: 'text', wide: true },
    { p: 'efile.assetAddr', type: 'addrbox', which: 'asset', wide: true },
    { p: 'asset.landArea', label: '토지 총면적 ㎡', type: 'num' },
    { p: 'asset.bldgArea', label: '건물 총면적 ㎡', type: 'num' },
    { p: 'asset.shareNum', p2: 'asset.shareDen', label: '양도 지분', type: 'share' },
    { p: 'asset.unregistered', label: '미등기 양도 (70% · 공제·비과세 배제)', type: 'check', fold: 'more', show: () => !['분양권', '입주권'].includes(S.asset.kind) },
    { p: 'asset.regNo', label: '부동산고유번호 14자리 (등기사항증명서 오른쪽 위 — 신고서·파일에 꼭 필요하지는 않음)', type: 'text', mode: 'numeric', fold: 'more' },
  ] },
  { title: '⑤ 양도가액 · 취득가액 · 필요경비', note: '금액은 신고인의 지분에 해당하는 금액을 원 단위로 적습니다.', fields: [
    { p: 'amounts.salePrice', label: '양도가액 (실제 판 금액)', type: 'money' },
    { p: 'amounts.acqType', label: '취득가액 종류', type: 'select', options: opt(ACQ_TYPES) },
    { p: 'amounts.acqValue', label: '매매사례가액 · 감정가액', type: 'money', show: () => ['comparable', 'appraisal'].includes(S.amounts.acqType) },
    { p: 'amounts.stdSale.bldg', label: '양도 당시 기준시가 — 건물(주택은 공시가격 전체)', type: 'money', show: notActual },
    { p: 'amounts.stdSale.land', label: '양도 당시 기준시가 — 토지', type: 'money', show: notActual },
    { p: 'amounts.stdAcq.bldg', label: '취득 당시 기준시가 — 건물(주택은 공시가격 전체)', type: 'money', show: notActual },
    { p: 'amounts.stdAcq.land', label: '취득 당시 기준시가 — 토지', type: 'money', show: notActual },
    { p: 'adjust.convertedPenaltyBase', label: '신축·증축 후 5년 내 양도 건물의 환산취득가액·감정가액 (5% 가산세 대상)', type: 'money', wide: true,
      show: () => ['converted', 'appraisal'].includes(S.amounts.acqType) },
  ], custom: 'sch3' },
  { title: '⑥ 주택 — 비과세 · 중과 판정', show: isHouse, note: '비과세·중과 여부는 이 사이트의 「비과세·중과 판정기」로 먼저 확인하세요.', fields: [
    { p: 'house.isWvr', label: '주택 구분', type: 'select', options: [
      { value: '기타', label: '과세 (비과세 요건 미충족 · 다주택)' },
      { value: '1세대1주택', label: '1세대1주택 비과세 요건 충족 (12억 초과분만 과세)' }] },
    { p: 'house.stayYears', label: '거주기간 (만 연수)', type: 'int' },
    { p: 'house.wholeSalePrice', label: '주택 전체 양도가액 (지분 양도일 때만 — 12억 판정용)', type: 'money', show: () => S.house.isWvr === '1세대1주택' },
    { p: 'house.ownCount', label: '중과 판정 주택수', type: 'int' },
    { p: 'house.isAdj', label: '양도 당시 조정대상지역', type: 'select', options: [{ value: '0', label: '아님' }, { value: '1', label: '조정대상지역' }] },
    { p: 'house.withRight', label: '주택수에 조합원입주권·분양권이 포함됨 (세율구분 코드가 달라짐)', type: 'check', wide: true, show: () => S.house.isAdj === '1' && Number(S.house.ownCount) >= 2 },
    { p: 'house.landtradeApply', label: '토지거래허가 신청분 보완책 해당 (2026.5.9까지 신청 → 기한 내 양도 시 중과 제외)', type: 'check', wide: true, show: () => S.house.isAdj === '1' && Number(S.house.ownCount) >= 2 },
    { p: 'house.isNewAdj', label: '2025.10.16 새로 지정된 조정대상지역 (양도기한 2026.11.9)', type: 'check', wide: true, show: () => S.house.landtradeApply },
  ] },
  { title: '⑥ 조합원입주권 — 관리처분계획인가 전·후 계산', show: isInway,
    note: '원조합원은 취득일 칸에 기존주택 취득일, 승계조합원은 입주권 취득일을 적습니다. 부표3의 매입가액은 원조합원이면 기존주택 취득가액, 승계조합원이면 입주권 매입가(프리미엄 포함)입니다. 장기보유특별공제는 원조합원의 인가 전 양도차익에만 적용합니다.', fields: [
      { p: 'amounts.redev.memberType', label: '조합원 구분', type: 'select', options: [{ value: 'original', label: '원조합원 (관리처분인가일 현재 기존주택 소유)' }, { value: 'successor', label: '승계조합원 (입주권을 사서 들어옴)' }] },
      { p: 'amounts.redev.approvalDate', label: '관리처분계획인가일', type: 'date', show: isOrigMember },
      { p: 'amounts.redev.appraisal', label: '기존건물·부수토지 평가액 (권리가액)', type: 'money', show: isOrigMember },
      { p: 'amounts.redev.settle', label: '청산금', type: 'select', options: [{ value: 'none', label: '없음' }, { value: 'paid', label: '납부 (분담금을 냄)' }, { value: 'received', label: '수령 (돌려받음)' }] },
      { p: 'amounts.redev.settleAmount', label: '청산금 금액 (승계조합원은 승계 후 낸 분담금)', type: 'money', show: () => S.amounts.redev?.settle !== 'none' },
      { p: 'amounts.redev.postExpense', label: '부표3 자본적 지출 등 중 관리처분인가 후 쓴 금액', type: 'money', show: isOrigMember },
      { p: 'amounts.redev.houseStatus', label: '양도일 현재 세대의 주택 상태 (§89①4 비과세 판정)', type: 'select', wide: true, options: [
        { value: 'two', label: '과세 — 다른 주택·입주권·분양권이 있음' },
        { value: 'single', label: '입주권 외에 주택 없음 (비과세 요건 검토)' },
        { value: 'temp', label: '다른 주택 1채를 산 지 3년 안 (일시적 2주택 특례 검토)' }] },
      { p: 'amounts.redev.otherHouseAcquireDate', label: '다른 주택 취득일', type: 'date', show: () => S.amounts.redev?.houseStatus === 'temp' },
      { p: 'amounts.redev.livePrevYears', label: '기존주택 거주기간 (만 연수)', type: 'int', show: isOrigMember },
      { p: 'amounts.redev.adjAtAcquire', label: '기존주택 취득 당시 조정대상지역 (2년 거주요건)', type: 'check', wide: true, show: () => isOrigMember() && S.amounts.redev?.houseStatus !== 'two' },
    ] },
  { title: '⑦ 감면 · 기신고 · 가산세 · 분납', note: '해당 없으면 비워 둡니다.', fields: [
    { p: 'adjust.prevIncome', label: '같은 해 이미 신고한 양도소득금액 (⑤)', type: 'money' },
    { p: 'adjust.prevTax', label: '기신고·결정·경정세액 (⑰)', type: 'money' },
    { p: 'adjust.senior.apply', label: '고령 1주택자 등 비수도권 이주 감면 (2027·2028년 양도분, 2026.12 신설) — 체크하면 아래 요건으로 감면세액을 계산합니다. 요건은 국회 통과 보도 기준이라 조문으로 직접 확인하세요.', type: 'check', wide: true, show: seniorShown },
    { p: 'adjust.senior.age', label: '양도일 현재 만 나이 (60세 이상 50%·30%, 미만 25%·15%)', type: 'int', show: seniorOn },
    { p: 'adjust.senior.oneHouse', label: '1세대1주택', type: 'check', show: seniorOn },
    { p: 'adjust.senior.metro', label: '양도주택이 수도권 소재', type: 'check', show: seniorOn },
    { p: 'adjust.senior.stay2Now', label: '양도일 현재 2년 이상 계속 거주', type: 'check', show: seniorOn },
    { p: 'adjust.senior.stay5Total', label: '보유기간 중 통산 5년 이상 거주', type: 'check', show: seniorOn },
    { p: 'adjust.senior.thirdParty', label: '특수관계인이 아닌 사람에게 양도', type: 'check', show: seniorOn },
    { p: 'adjust.senior.relocate', label: '양도 후 6개월 안에 본인·배우자 비수도권 이주(주민등록·실거주)', type: 'check', wide: true, show: seniorOn },
    { p: 'adjust.senior.buyNonMetro', label: '(60세 미만) 비수도권으로 이주하며 주택 취득 — 세부 요건 직접 확인', type: 'check', wide: true, show: () => seniorOn() && String(S.adjust.senior.age).trim() !== '' && Number(S.adjust.senior.age) < 60 },
    { p: 'adjust.cta.kind', label: '조특법 감면 (자경농지·농지대토·공익사업 수용·장기임대주택) — 고르면 요건·감면율·감면종합한도·농특세를 자동 계산', type: 'select', wide: true, options: ctaOpts, show: ctaShown },
    { p: 'adjust.cta.farmYears', label: '자경기간 (년) — 사업소득+총급여 3,700만원 이상인 해는 빼고', type: 'int', show: ctaIs('farm8') },
    { p: 'adjust.cta.resident', label: '농지 소재 시·군·구, 연접 시·군·구 또는 30km 이내 거주하며 경작', type: 'check', wide: true, show: ctaIs('farm8') },
    { p: 'adjust.cta.directFarm', label: '직접 경작 (상시 종사 또는 농작업 1/2 이상 자기 노동)', type: 'check', wide: true, show: ctaIs('farm8') },
    { p: 'adjust.cta.zonedOver3y', label: '시의 주거·상업·공업지역에 편입된 지 3년이 지남 (감면 제외)', type: 'check', wide: true, show: ctaIs('farm8') },
    { p: 'adjust.cta.prevFarmYears', label: '종전 농지 거주·경작 기간 (년, 4년 이상)', type: 'int', show: ctaIs('swap') },
    { p: 'adjust.cta.totalFarmYears', label: '종전 + 새 농지 경작기간 합계 (년, 8년 이상)', type: 'int', show: ctaIs('swap') },
    { p: 'adjust.cta.timingOk', label: '새 농지 취득과 종전 농지 양도 사이 1년 이내 (수용 등 2년)', type: 'check', wide: true, show: ctaIs('swap') },
    { p: 'adjust.cta.areaValueOk', label: '새 농지 면적 2/3 이상 또는 가액 1/2 이상', type: 'check', show: ctaIs('swap') },
    { p: 'adjust.cta.newFarmStarted', label: '1년 안에 새 농지 소재지에 거주하며 경작 시작', type: 'check', show: ctaIs('swap') },
    { p: 'adjust.cta.acquired2y', label: '사업인정고시일(그 전 양도면 양도일)부터 2년 이전에 취득', type: 'check', wide: true, show: ctaIs('public') },
    { p: 'adjust.cta.compCash', label: '현금 보상액 (15%)', type: 'money', show: ctaIs('public') },
    { p: 'adjust.cta.compBond', label: '채권 보상액 (20%)', type: 'money', show: ctaIs('public') },
    { p: 'adjust.cta.compBond3', label: '채권 — 3년 이상 만기보유 특약 (35%)', type: 'money', show: ctaIs('public') },
    { p: 'adjust.cta.compBond5', label: '채권 — 5년 이상 만기보유 특약 (45%)', type: 'money', show: ctaIs('public') },
    { p: 'adjust.cta.selfFarmed', label: '본인이 직접 경작한 농지 (농특세 비과세)', type: 'check', show: ctaIs('public') },
    { p: 'adjust.cta.sunsetConfirmed', label: '2027년 이후 양도 — §77 적용기한 연장을 직접 확인함', type: 'check', wide: true, show: () => ctaIs('public')() && String(S.asset.saleDate || '') > '2026-12-31' },
    { p: 'adjust.cta.nationalHousing', label: '국민주택 (딸린 토지 건물 연면적 2배 이내)', type: 'check', show: ctaIs('rental97') },
    { p: 'adjust.cta.builtOk', label: '1986~2000년 신축 (또는 1985년 이전 신축 미입주 공동주택)', type: 'check', wide: true, show: ctaIs('rental97') },
    { p: 'adjust.cta.rentStartBy2000', label: '2000.12.31 이전 임대 개시', type: 'check', show: ctaIs('rental97') },
    { p: 'adjust.cta.rentYears', label: '임대기간 (년, 5년 이상 50%·10년 이상 100%)', type: 'int', show: ctaIs('rental97') },
    { p: 'adjust.cta.fullExempt', label: '건설임대 5년 이상 또는 1995년 이후 취득·미입주 매입임대 5년 이상 (면제)', type: 'check', wide: true, show: ctaIs('rental97') },
    { p: 'adjust.cta.reducibleIncome', label: '감면대상 양도소득금액 — 비우면 이 자산 전액 (주거지역 편입 등 일부만 감면이면 입력)', type: 'money', show: ctaOn },
    { p: 'adjust.cta.priorYear', label: '올해 먼저 판 자산에서 같은 한도로 감면받은 세액', type: 'money', show: ctaOn },
    { p: 'adjust.cta.prior4', label: '직전 4년 동안 같은 한도로 감면받은 세액 합계', type: 'money', show: ctaOn },
    { p: 'adjust.cta.priorSwap', label: '위 두 금액 중 농지대토 감면분 (농지대토 5년 1억원 한도)', type: 'money', show: ctaIs('swap') },
    { p: 'adjust.reductionTax', label: '감면세액 (⑪) — 위 감면을 골랐거나 이주 감면을 체크했으면 비워 두면 자동 계산', type: 'money' },
    { p: 'adjust.reductionKind', label: '감면 종류 (근거 조문)', type: 'text', show: () => Number(String(S.adjust.reductionTax).replace(/\D/g, '')) > 0 },
    { p: 'adjust.ruralBase', label: '농어촌특별세 과세 대상 감면세액 (20%) — 조특법 감면을 골랐으면 비워 두면 자동', type: 'money', show: () => Number(String(S.adjust.reductionTax).replace(/\D/g, '')) > 0 || ctaOn() },
    { p: 'adjust.penFile', label: '무(과소)신고가산세 직접 입력 (비우면 자동)', type: 'money', show: lateOrAmended },
    { p: 'adjust.penPay', label: '납부지연가산세 직접 입력 (비우면 자동)', type: 'money', show: lateOrAmended },
    { p: 'adjust.installment', label: '분납할 세액 (비우면 분납 없음 · 「한도」는 max 입력)', type: 'text' },
  ] },
  { title: '⑧ 세무대리인', show: byAgent, note: '세무대리인 정보는 신고서 아래 칸과 전자신고 파일 머리 레코드에 들어갑니다.', fields: [
    { p: 'agent.name', label: '성명(상호)', type: 'text', fold: 'agent' },
    { p: 'agent.bizNo', label: '사업자등록번호', type: 'text', mode: 'numeric', fold: 'agent' },
    { p: 'agent.phone', label: '전화번호', type: 'text', mode: 'tel', fold: 'agent' },
    { p: 'agent.mgmtNo', label: '세무대리인 관리번호', type: 'text' },
    { p: 'agent.birth', label: '생년월일 8자리 (관리번호가 없을 때만)', type: 'text', mode: 'numeric' },
    { p: 'efile.userId', label: '홈택스 사용자 ID (파일을 올릴 때 로그인하는 ID)', type: 'text' },
  ] },
  { title: '⑨ 전자신고 파일에만 필요한 값', note: '홈택스 파일 변환신고에 올릴 파일을 만들 때만 씁니다. 주소의 법정동코드·지번은 ②·④의 주소 칸 바로 아래에서 채웁니다.', fields: [
    { p: 'efile.userId', label: '홈택스 사용자 ID (파일을 올릴 때 로그인하는 ID — 본인 직접 신고면 납세자 ID)', type: 'text', show: () => !byAgent() },
    { p: 'efile.variant', label: '세율별내역(03) 줄 구성', type: 'select', options: [
      { value: 'office', label: '기본 — 실무 프로그램 견본과 같은 구성' }, { value: 'spec', label: '대체 — 파일설명서 본문 해석 구성' }] },
    { p: 'efile.saleReg.cause', label: '양도 — 등기원인', type: 'select', options: opt(REG_CAUSES), fold: 'reg' },
    { p: 'efile.acqReg.purpose', label: '취득 — 등기목적', type: 'select', options: opt(REG_PURPOSES), fold: 'reg' },
    { p: 'efile.acqReg.cause', label: '취득 — 등기원인', type: 'select', options: opt(REG_CAUSES), fold: 'reg', show: () => S.efile.acqReg.purpose !== 'A1ZZAZ' },
    { p: 'efile.stdKind', label: '기준시가의 건물 종류 (환산취득가액일 때)', type: 'select', show: notActual, options: [
      { value: '', label: '자동 (주택 → 개별·공동주택가격, 그 외 → 일반건물)' }, { value: 'house', label: '개별·공동주택가격' },
      { value: 'general', label: '일반건물' }, { value: 'officetel', label: '오피스텔·상업용 건물' }] },
    { p: 'efile.farmPostMgmt', label: '자경농지 감면이 사후관리 대상 (감면종류 035 — 체크하지 않으면 001)', type: 'check', wide: true, show: ctaIs('farm8') },
    { p: 'efile.reductionCode', label: '감면종류 코드 직접 지정 (비우면 자동 — 파일설명서 V5.17 감면코드 목록)', type: 'select', wide: true,
      show: () => !!(S.adjust.cta.kind || String(S.adjust.reductionTax ?? '').trim() || S.adjust.senior?.apply),
      options: [{ value: '', label: '자동 (자경농지 001·035, 농지대토 046)' }, ...Object.entries(REDUCTION_CODES).map(([k, [t, a]]) => ({ value: k, label: `${k} ${t ? `${t} · ` : ''}${a}` }))] },
    { p: 'efile.refund.bank', label: '환급받을 은행 (환급세액이 있을 때)', type: 'select', options: [{ value: '', label: '선택 안 함' }, ...opt(REFUND_BANKS)] },
    { p: 'efile.refund.account', label: '환급 계좌번호', type: 'text', mode: 'numeric' },
  ] },
];

// ── 입력 화면 그리기 ─────────────────────────────────────────────────────────
const SAFE = 'autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-form-type="other"';
/** 금액 문자열 정리: 숫자만 남기고, 맨 앞의 − 만 부호로 인정한다 (기신고 양도차손처럼 음수가 필요한 칸이 있다) */
const moneyRaw = (v) => { const t = String(v ?? '').trim(); const d = t.replace(/\D/g, ''); return (t.startsWith('-') ? '-' : '') + d; };
const moneyText = (v) => { const r = moneyRaw(v); if (r === '' ) return ''; if (r === '-') return '-'; return (r.startsWith('-') ? '-' : '') + Number(r.replace('-', '')).toLocaleString('ko-KR'); };

const STAR = '<span class="req" title="전자신고 파일에 꼭 필요한 칸">*</span>';

function fieldHtml(f) {
  if (f.type === 'addrbox') return addrBoxHtml(f.which);
  const v = get(S, f.p);
  const id = `f_${f.p.replace(/\./g, '_')}`;
  const cls = f.wide ? ' class="wide"' : '';
  if (f.type === 'share') return `<div${cls}><label for="${id}">${esc(f.label)} <span class="tr-hint">(혼자 가진 것이면 1 / 1)</span></label>${shareHtml(f.p, f.p2, id)}</div>`;
  if (f.type === 'check') {
    return `<div${cls}><label class="tr-chk"><input type="checkbox" id="${id}" data-p="${f.p}" data-t="check"${v ? ' checked' : ''}> ${esc(f.label)}</label></div>`;
  }
  let input;
  if (f.type === 'select') {
    input = `<select id="${id}" data-p="${f.p}" data-t="select">${(typeof f.options === 'function' ? f.options() : f.options).map((o) => `<option value="${esc(o.value)}"${String(v) === String(o.value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  } else if (f.type === 'date') {
    input = `<input type="date" id="${id}" data-p="${f.p}" data-t="date" value="${esc(v)}" min="1950-01-01" max="2099-12-31">`;
  } else if (f.type === 'rrn') {
    input = `<input type="text" id="${id}" data-p="${f.p}" data-t="rrn" value="${esc(v)}" inputmode="numeric" maxlength="14" placeholder="13자리" ${SAFE}>${idStatusHtml(f.p, v, 'rrn')}`;
  } else if (f.type === 'money') {
    input = `<input type="text" id="${id}" data-p="${f.p}" data-t="money" value="${esc(moneyText(v))}" inputmode="numeric" ${SAFE}>`;
  } else {
    input = `<input type="text" id="${id}" data-p="${f.p}" data-t="${f.type}" value="${esc(v)}" inputmode="${f.mode || (f.type === 'int' ? 'numeric' : f.type === 'num' ? 'decimal' : 'text')}" ${SAFE}>`;
  }
  return `<div${cls}><label for="${id}">${esc(f.label)}${isEfileRequired(f.p) ? STAR : ''}</label>${input}</div>`;
}

/** 지분 한 칸: [분자] / [분모] */
function shareHtml(pNum, pDen, id = '') {
  const box = (p, ph, lab) => `<input type="text"${lab && id ? ` id="${id}"` : ''} data-p="${p}" data-t="int" value="${esc(get(S, p) ?? '')}" inputmode="numeric" placeholder="${ph}" aria-label="${lab}" ${SAFE}>`;
  return `<div class="share">${box(pNum, '1', '지분 분자')}<span>/</span>${box(pDen, '1', '지분 분모')}</div>`;
}

/**
 * 주민등록번호·사업자등록번호를 넣는 대로 형식·검증번호를 보여 준다.
 * kind: 'rrn' 주민(외국인)번호만, 'person' 13자리는 주민번호 · 10자리는 사업자번호, 'biz' 사업자번호만
 */
function idStatus(v, kind) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return { cls: '', text: '' };
  const biz = kind === 'biz' || (kind === 'person' && d.length === 10);
  const need = biz ? 10 : 13;
  if (d.length < need || (kind === 'person' && d.length > 10 && d.length < 13)) {
    return { cls: 'wait', text: `숫자 ${d.length}자리 — ${kind === 'person' ? '주민번호 13자리 또는 사업자번호 10자리' : `${need}자리`}를 넣어 주세요.` };
  }
  const r = biz ? checkBizNo(d) : checkRrn(d);
  if (!r.ok) return { cls: 'ng', text: `✗ ${biz ? '사업자등록번호' : '주민등록번호'}: ${r.reason}` };
  if (r.checksumOk) return { cls: 'ok', text: `✔ ${biz ? '사업자등록번호' : (Number(d[6]) >= 5 && Number(d[6]) <= 8 ? '외국인등록번호' : '주민등록번호')} 형식과 검증번호가 맞습니다.` };
  return biz
    ? { cls: 'ng', text: '⚠ 사업자등록번호 검증번호가 맞지 않습니다. 사업자등록증과 다시 대조해 주세요.' }
    : { cls: 'warn', text: '⚠ 검증번호(마지막 자리)가 계산과 다릅니다. 2020년 10월 이후 새로 받은 번호는 원래 맞지 않을 수 있으니, 주민등록증과 대조만 해 주세요.' };
}
function idStatusHtml(p, v, kind) {
  const st = idStatus(v, kind);
  return `<div class="id-st ${st.cls}" data-id-st="${esc(p)}" data-kind="${kind}" aria-live="polite">${esc(st.text)}</div>`;
}

function buyersHtml() {
  return `<div id="buyers">${S.buyers.map((b, i) => `
    <div class="tr-row buyer">
      <div><label>성명(상호)${STAR}</label><input type="text" data-p="buyers.${i}.name" data-t="text" value="${esc(b.name)}" ${SAFE}></div>
      <div><label>주민등록번호 · 사업자번호${STAR}</label><input type="text" data-p="buyers.${i}.rrn" data-t="rrn" value="${esc(b.rrn)}" inputmode="numeric" maxlength="14" ${SAFE}>${idStatusHtml(`buyers.${i}.rrn`, b.rrn, 'person')}</div>
      <div><label>양수 지분 <span class="tr-hint">(혼자 사면 1/1)</span></label>${shareHtml(`buyers.${i}.shareNum`, `buyers.${i}.shareDen`)}</div>
      <div><label>양도인과의 관계</label><select data-p="buyers.${i}.relation" data-t="select">${opt(BUYER_RELATIONS).map((o) => `<option value="${o.value}"${b.relation === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
      <button type="button" class="btn-del" data-del-buyer="${i}"${S.buyers.length < 2 ? ' disabled' : ''}>삭제</button>
    </div>`).join('')}</div>
    <button type="button" class="btn-sub" id="addBuyer" style="margin-top:10px">＋ 양수인 추가</button>`;
}

const SHADE_TIP = '이 항목(매입가액·취득세·등록면허세 등)은 신고서 서식에서 사업자번호·지급일·증빙 칸이 음영이라 입력하지 않습니다. 지급금액(과 상호, 선택)만 적으세요.';
function sch3Html() {
  const actual = S.amounts.acqType === 'actual';
  const items = SCH3_ITEMS.map((it) => `<option value="${it.key}">${it.code} ${esc(it.label)}</option>`).join('');
  return `<div style="margin-top:14px">
    <b style="font-size:14.5px;color:#123a54">부표 3 — 취득가액 및 필요경비 명세</b>
    <p class="tr-note">${actual
      ? '실지거래가액이면 여기 적은 금액이 취득가액(111~141)과 기타 필요경비(260~291)가 됩니다. <b>매입가액·취득세·등록면허세</b>처럼 서식에서 음영인 항목은 <b>금액만</b> 적습니다. 법무사비용·중개수수료·자본적 지출처럼 영수증이 있는 항목은 <b>사업자등록번호·지급일·증빙종류</b>를 함께 적습니다(전자신고 파일 필수). 거래상대방 상호는 적어 두면 좋지만 비워도 파일은 만들어집니다. 항목을 바꾸면 적을 칸이 함께 바뀝니다.'
      : '환산취득가액·매매사례가액·감정가액이면 필요경비는 <b>개산공제(취득 당시 기준시가의 3%)</b>로 계산하므로 아래 금액은 쓰지 않습니다. 다만 환산취득가액은 자본적 지출·양도비 합계가 더 크면 그 금액을 씁니다.'}</p>
    <div id="sch3">${S.amounts.sch3.map((r, i) => {
    const it = SCH3_ITEMS.find((x) => x.key === r.key) || SCH3_ITEMS[0];
    const need = it.need;
    return `<div class="tr-row exp">
        <div><label>항목 (구분코드)</label><select data-p="amounts.sch3.${i}.key" data-t="select" data-rerender="1">${items.replace(`value="${it.key}"`, `value="${it.key}" selected`)}</select></div>
        <div><label>지급금액</label><input type="text" data-p="amounts.sch3.${i}.amount" data-t="money" value="${esc(moneyText(r.amount))}" inputmode="numeric" ${SAFE}></div>
        <div><label>거래상대방 상호 <span class="tr-hint">(${need ? '권장' : '선택'})</span></label><input type="text" data-p="amounts.sch3.${i}.vendor" data-t="text" value="${esc(r.vendor || '')}" ${SAFE}></div>
        ${need ? `<div><label>사업자등록번호${actual ? STAR : ''}</label><input type="text" data-p="amounts.sch3.${i}.bizNo" data-t="text" value="${esc(r.bizNo || '')}" inputmode="numeric" maxlength="12" placeholder="10자리" ${SAFE}>${idStatusHtml(`amounts.sch3.${i}.bizNo`, r.bizNo, 'biz')}</div>
        <div><label>지급일${actual ? STAR : ''}</label><input type="date" data-p="amounts.sch3.${i}.payDate" data-t="date" value="${esc(r.payDate || '')}" min="1950-01-01" max="2099-12-31"></div>
        <div><label>증빙종류${actual ? STAR : ''}</label><select data-p="amounts.sch3.${i}.evidence" data-t="select"><option value="">선택</option>${opt(EVIDENCE_CODES).map((o) => `<option value="${o.value}"${String(r.evidence) === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>`
    : `<div class="shade-note" title="${SHADE_TIP}">이 항목은 <b>금액만</b> 적습니다 — 서식에서 사업자번호·지급일·증빙 칸이 음영입니다.</div>`}
        <button type="button" class="btn-del" data-del-exp="${i}">삭제</button>
      </div>`;
  }).join('')}</div>
    <button type="button" class="btn-sub" id="addExp" style="margin-top:10px">＋ 항목 추가</button></div>`;
}

const bjdQuery = { taxpayer: '', asset: '' };
/** 동 이름으로 찾기 결과 (화면 안 코드표에서만 찾는다) */
function bjdResultsHtml(which) {
  const q = bjdQuery[which];
  if (String(q).trim().length < 2) return '';
  const rows = searchBjd(bjdIndex(), q, 12);
  if (!rows.length) return '<p class="tr-note">찾는 동·리가 없습니다. 「분당 정자」처럼 시·구 이름을 함께 넣거나 철자를 확인해 보세요.</p>';
  return `<div class="bjd-list">${rows.map((r) => `<button type="button" class="btn-sub" data-bjd-pick="${which}" data-code="${r.code}">${esc(r.name)} <small>${r.code}</small></button>`).join('')}</div>`;
}

/**
 * 주소 칸 바로 아래 — 전자신고 파일에 들어가는 법정동코드·지번·아파트 동호
 * (주소 글자를 읽어 자동으로 채우고, 못 찾으면 동 이름으로 찾아 고르게 한다)
 */
function addrBoxHtml(which) {
  const ix = bjdIndex();
  const a = which === 'taxpayer' ? S.efile.taxpayerAddr : S.efile.assetAddr;
  const base = which === 'taxpayer' ? 'efile.taxpayerAddr' : 'efile.assetAddr';
  const code = digitsOnly(a.bjdCode);
  const name = code.length === 10 && ix ? ix.nameOf.get(code) : '';
  const text = which === 'taxpayer' ? S.taxpayer.address : S.asset.address;
  let head;
  if (addrMsg[which] && addrMsg[which].startsWith('✗')) head = `<div class="addr-msg ng">${esc(addrMsg[which])} — 「🔎 주소 검색」으로 찾거나 아래 「법정동코드 직접 넣기」를 펼쳐 주세요.${code.length === 10 ? ` (지금 들어 있는 코드: ${code}${name ? ` ${esc(name)}` : ''})` : ''}</div>`;
  else if (code.length === 10) head = `<div class="addr-msg ok">✔ 법정동: <b>${esc(name || '(코드표에 없는 코드 — 직접 넣은 값)')}</b> · 코드 ${code}${addrMsg[which] && addrMsg[which].startsWith('✔') && addrMsg[which].includes(' — ') ? ` <span class="tr-hint">${esc(addrMsg[which].split(' — ').slice(1).join(' — '))}</span>` : ''}</div>`;
  else head = `<div class="addr-msg">${String(text || '').trim() ? '주소에서 법정동을 아직 찾지 못했습니다. 「🔎 주소 검색」으로 찾거나 아래 「법정동코드 직접 넣기」에서 고르세요.' : '위 주소를 적으면 법정동코드를 자동으로 찾습니다.'}</div>`;
  const f = (k, label, extra = {}) => fieldHtml({ p: `${base}.${k}`, label, type: 'text', ...extra });
  // 주소를 적었는데 코드를 못 찾았으면 직접 넣기를 펼쳐 둔다
  const codeOpen = code.length !== 10 && (String(text || '').trim() || bjdQuery[which]);
  return `<div class="wide addr-box" data-addr-box="${which}">
    <div class="addr-title">전자신고용 주소 코드${STAR}</div>
    ${head}
    <div class="kakao-find"><button type="button" class="btn-sub" data-kakao-addr="${which}">🔎 주소 검색 (카카오)</button>
      <span class="tr-hint">새 작은 창에서 도로명·건물명으로 찾아 고르면 주소·법정동코드·지번이 채워집니다. 그 창으로는 검색어만 가고 이름·주민번호는 가지 않습니다.</span></div>
    <div class="tr-grid">
      ${f('lot', '지번 (예: 77-6)')}
      ${f('aptName', '아파트(건물)명')}
      ${f('aptDong', '동')}
      ${f('aptHo', '호')}
      ${fieldHtml({ p: `${base}.mountain`, label: '지번이 「산」으로 시작', type: 'check' })}
    </div>
    <details class="tr-more" data-fold="code-${which}"${codeOpen || foldOpen.has(`code-${which}`) ? ' open' : ''}><summary>법정동코드 직접 넣기 — 주소 검색이 안 될 때만</summary>
      ${ix ? `<div class="bjd-find"><label for="bjdq_${which}">동 이름으로 찾아 고르기</label>
        <input type="search" id="bjdq_${which}" data-bjd-q="${which}" value="${esc(bjdQuery[which])}" placeholder="예: 정자동 · 분당 정자 · 구이면 두현리" ${SAFE}>
        <div data-bjd-res="${which}">${bjdResultsHtml(which)}</div></div>` : ''}
      <div class="tr-grid">${f('bjdCode', ix ? '또는 코드 10자리를 그대로 (행정표준코드관리시스템 code.go.kr)' : '법정동코드 10자리 (행정표준코드관리시스템 code.go.kr)', { mode: 'numeric' })}</div></details>
    ${ix ? `<p class="tr-note">코드표: ${esc(BJD_SOURCE?.source || '')}${BJD_SOURCE?.asOf ? ` (${esc(BJD_SOURCE.asOf)} 기준)` : ''} · 폐지된 동 제외 · 이 화면 안에서만 찾고 밖으로 보내지 않습니다.</p>` : ''}
  </div>`;
}

const digitsOnly = (v) => String(v ?? '').replace(/\D/g, '');
/**
 * ②의 주소 · ④의 소재지 글자를 읽어 그 아래 전자신고용 법정동코드·지번·아파트 칸을 채운다.
 * onlyEmpty 면 이미 코드가 들어 있는 경우 건드리지 않는다. 주소를 고치면(기본) 새 주소로 다시 채운다.
 */
function fillAddr(which, onlyEmpty = false) {
  const text = which === 'taxpayer' ? S.taxpayer.address : S.asset.address;
  const dst = which === 'taxpayer' ? S.efile.taxpayerAddr : S.efile.assetAddr;
  const label = which === 'taxpayer' ? '신고인 주소' : '양도자산 소재지';
  const ix = bjdIndex();
  if (!ix || !String(text || '').trim()) return false;
  if (onlyEmpty && digitsOnly(dst.bjdCode).length === 10) return false;
  const r = parseAddress(text, ix);
  // 법정동을 찾으면 주소가 바뀐 것이므로 지번·아파트 칸도 새 주소로 바꾼다 (못 찾으면 있던 값은 그대로 둔다)
  if (r.bjdCode) {
    // 같은 법정동이면 주소 글자에서 못 읽은 칸(도로명 주소의 지번 등)은 이미 들어 있던 값을 지킨다
    const same = digitsOnly(dst.bjdCode) === r.bjdCode;
    const keep = (k, v) => (v || (same ? dst[k] || '' : ''));
    Object.assign(dst, { bjdCode: r.bjdCode, lot: keep('lot', r.lot), mountain: r.lot ? !!r.mountain : (same ? !!dst.mountain : false),
      aptName: keep('aptName', r.aptName), aptDong: keep('aptDong', r.aptDong), aptHo: keep('aptHo', r.aptHo) });
    if (same && !r.lot && dst.lot) r.msg = '';
  }
  addrMsg[which] = r.bjdCode
    ? `✔ ${label}: ${r.bjdName} → ${r.bjdCode}${r.lot ? ` · 지번 ${r.mountain ? '산 ' : ''}${r.lot}` : ''}${r.aptDong || r.aptHo ? ` · ${r.aptDong ? `${r.aptDong}동 ` : ''}${r.aptHo ? `${r.aptHo}호` : ''}` : ''}${r.msg ? ` — ${r.msg}` : ''}`
    : `✗ ${label}: ${r.msg}${r.candidates ? ` 후보: ${r.candidates.join(' / ')}` : ''}`;
  dirty = true;
  resetResult(true);
  return true;
}

/** 카카오 주소 검색 작은 창 (address-search.html) — 이 창에는 아무 값도 넘기지 않고, 고른 결과만 돌려받는다 */
let addrWin = null;
function openKakaoAddr(which) {
  addrWin = window.open(`address-search.html#${which}`, 'kakaoAddr', 'width=520,height=660');
  if (!addrWin) msg('주소 검색 창이 열리지 않았습니다. 브라우저의 팝업 차단을 이 사이트에서 풀어 주세요.');
  else addrWin.focus();
}
function onKakaoAddr(e) {
  if (e.origin !== location.origin || !addrWin || e.source !== addrWin || !e.data || e.data.type !== 'kakao-addr') return;
  const which = e.data.which;
  if (which !== 'taxpayer' && which !== 'asset') return;
  const r = pickFromKakao(e.data.pick, bjdIndex());
  const label = which === 'taxpayer' ? '신고인 주소' : '양도자산 소재지';
  if (!r.ok) { addrMsg[which] = `✗ ${label}: ${r.msg}`; renderForm(); return; }
  const dst = which === 'taxpayer' ? S.efile.taxpayerAddr : S.efile.assetAddr;
  if (which === 'taxpayer') S.taxpayer.address = r.address; else S.asset.address = r.address;
  Object.assign(dst, { bjdCode: r.bjdCode, lot: r.lot, mountain: r.mountain, aptName: r.aptName || dst.aptName || '' });
  addrMsg[which] = `✔ 카카오 주소 검색으로 골랐습니다 — ${r.lot ? `지번 ${r.mountain ? '산 ' : ''}${r.lot}` : r.msg}${r.aptName ? ' · 동·호를 적어 주세요' : ''}`;
  dirty = true; resetResult(true); renderForm();
  const next = $(`#trForm [data-p="efile.${which}Addr.${r.aptName ? 'aptDong' : 'lot'}"]`); if (next) next.focus();
  msg(`${label}를 카카오 주소 검색 결과로 채웠습니다. 상세주소(동·호)는 주소 칸 끝에 덧붙여 주세요.`);
}

/** 접어 두는 칸 묶음 — 사용자가 연 묶음은 다시 그려도 열린 채로 둔다 */
const foldOpen = new Set();
const regSummary = () => {
  const c = (k) => REG_CAUSES[k]?.label ?? REG_CAUSES[k] ?? k;
  const pu = (k) => String(REG_PURPOSES[k]?.label ?? REG_PURPOSES[k] ?? k).replace(/ \(.*\)$/, '');
  const acq = S.efile.acqReg.purpose === 'A1ZZAZ' ? pu('A1ZZAZ') : `${pu(S.efile.acqReg.purpose)} · ${c(S.efile.acqReg.cause)}`;
  return `양도 ${c(S.efile.saleReg.cause)} / 취득 ${acq}`;
};
const FOLDS = {
  more: { title: (n) => `선택 입력 ${n}칸 — 해당할 때만 펼쳐서 적으세요`, open: (fs) => fs.some((f) => { const v = get(S, f.p); return v === true || (typeof v === 'string' && v.trim() !== ''); }) },
  agent: { title: () => `${[S.agent.name, S.agent.bizNo, S.agent.phone].filter(Boolean).join(' · ') || '비어 있음'} — 고정값으로 들어갑니다. 다른 대리인일 때만 펼쳐서 고치세요.`,
    open: () => !String(S.agent.name || '').trim() },
  reg: { title: () => `등기원인 코드: ${regSummary()} — ④의 양도·취득 원인으로 자동으로 정해집니다. 등기부와 다를 때만 펼쳐서 고치세요.`,
    open: (fs) => { const miss = new Set(efileMissing(S).map((m) => m.p)); return fs.some((f) => miss.has(f.p)); } },
};

function fieldsHtml(secKey, fields) {
  const shown = fields.filter((f) => !f.show || f.show());
  const main = shown.filter((f) => !f.fold);
  let out = main.length ? `<div class="tr-grid">${main.map(fieldHtml).join('')}</div>` : '';
  for (const [k, def] of Object.entries(FOLDS)) {
    const fs = shown.filter((f) => f.fold === k);
    if (!fs.length) continue;
    const id = `${secKey}-${k}`;
    out += `<details class="tr-more" data-fold="${id}"${foldOpen.has(id) || def.open(fs) ? ' open' : ''}><summary>${esc(def.title(fs.length))}</summary>
      <div class="tr-grid">${fs.map(fieldHtml).join('')}</div></details>`;
  }
  return out;
}

function renderForm() {
  $('#trForm').innerHTML = `<p class="tr-note"><span class="req">*</span> 표시는 홈택스 전자신고 파일을 만들 때 꼭 채워야 하는 칸입니다. 비어 있는 칸은 결과의 「전자신고 파일」 탭에서 한눈에 볼 수 있습니다.</p>`
    + SECTIONS.filter((s) => !s.show || s.show()).map((s, si) => `
    <div class="tr-sec"><h2>${esc(s.title)}</h2>${s.note ? `<p class="tr-note">${esc(s.note)}</p>` : ''}
      ${s.fields ? fieldsHtml(s.title.slice(0, 1) + si, s.fields) : ''}
      ${s.custom === 'buyers' ? buyersHtml() : ''}${s.custom === 'sch3' ? sch3Html() : ''}
    </div>`).join('');
}

/** 화면 구성이 달라지는 칸 (값이 바뀌면 입력 화면을 다시 그린다) */
const RERENDER = new Set(['filing.type', 'filing.byAgent', 'asset.kind', 'amounts.acqType',
  'amounts.redev.memberType', 'amounts.redev.settle', 'amounts.redev.houseStatus', 'house.isWvr', 'house.isAdj', 'house.ownCount',
  'house.landtradeApply', 'adjust.reductionTax', 'adjust.senior.apply', 'adjust.senior.age', 'adjust.cta.kind', 'asset.saleDate', 'efile.acqReg.purpose',
  'asset.saleCause', 'asset.acquireCause']);

function onInput(e) {
  const el = e.target;
  if (el.dataset.bjdQ) {   // 동 이름으로 찾기 — 결과만 바꾼다 (입력 화면 전체를 다시 그리지 않는다)
    bjdQuery[el.dataset.bjdQ] = el.value;
    const box = $(`#trForm [data-bjd-res="${el.dataset.bjdQ}"]`);
    if (box) box.innerHTML = bjdResultsHtml(el.dataset.bjdQ);
    return;
  }
  const p = el.dataset.p;
  if (!p) return;
  const t = el.dataset.t;
  let v;
  if (t === 'check') v = el.checked;
  else if (t === 'money') {
    v = moneyRaw(el.value);
    if (e.type === 'input') { const pos = el.value.length - el.selectionStart; el.value = moneyText(v); const np = Math.max(el.value.length - pos, 0); el.setSelectionRange(np, np); }
  } else v = el.value;
  set(S, p, v);
  // 대리 신고로 돌아오면 비어 있는 세무대리인 칸에 고정값을 넣는다
  if (p === 'filing.byAgent' && v === '1') fillFirmAgent(S);
  // ④ 양도·취득 원인을 고르면 ⑨ 전자신고 등기원인도 같은 뜻의 코드로 맞춘다 (따로 고치면 둘이 어긋나 파일이 틀린다)
  if (p === 'asset.saleCause' || p === 'asset.acquireCause') {
    const side = p === 'asset.saleCause' ? 'sale' : 'acq';
    const reg = regCauseFor(side, v);
    if (reg) Object.assign(side === 'sale' ? S.efile.saleReg : S.efile.acqReg, reg);
  }
  dirty = true;
  resetResult(true);
  const st = $(`#trForm [data-id-st="${CSS.escape(p)}"]`);
  if (st) { const r = idStatus(v, st.dataset.kind); st.className = `id-st ${r.cls}`; st.textContent = r.text; }
  if (e.type === 'change' && (p === 'taxpayer.address' || p === 'asset.address')) {
    fillAddr(p === 'taxpayer.address' ? 'taxpayer' : 'asset');
    rerenderKeepingFocus(p); return;
  }
  if (e.type === 'change' && /^efile\.(taxpayerAddr|assetAddr)\.bjdCode$/.test(p)) { addrMsg[p.includes('taxpayer') ? 'taxpayer' : 'asset'] = ''; rerenderKeepingFocus(p); return; }
  if (e.type === 'change' && (RERENDER.has(p) || el.dataset.rerender || p.startsWith('agent.') || p === 'efile.userId')) rerenderKeepingFocus(p);
}

/**
 * 입력 화면을 다시 그리되, 그 사이 옮겨 간 포커스(Tab·클릭)를 돌려준다.
 * Tab 으로 바로 다음 칸에 가 있었는데 그 사이에 새 칸이 생겼으면(예: 감면세액 → 감면 종류) 새 칸으로 보낸다.
 */
function rerenderKeepingFocus(changed) {
  const order = () => [...document.querySelectorAll('#trForm [data-p]')].filter((n) => !n.disabled).map((n) => n.dataset.p);
  const nextOf = (key) => { const o = order(); const k = o.indexOf(key); return k >= 0 ? o[k + 1] : null; };
  const nextBefore = nextOf(changed);
  setTimeout(() => {
    const a = document.activeElement;
    let key = a && a.dataset ? a.dataset.p : null;
    renderForm();
    if (key && key === nextBefore && key !== changed) key = nextOf(changed) || key;
    if (key) { const n = $(`#trForm [data-p="${key}"]`); if (n) n.focus(); }
  }, 0);
}

/**
 * 계산 결과를 지운다. 입력이 바뀐 뒤 옛 결과로 인쇄하거나 파일을 만드는 일을 막는다.
 * @param {boolean} stale true 면 「입력이 바뀌었다」는 안내를 남긴다
 */
function resetResult(stale) {
  if (lastFileUrl) { URL.revokeObjectURL(lastFileUrl); lastFileUrl = null; }
  const box = $('#trResult');
  if (!lastRet && (stale || !box.innerHTML)) return;
  lastRet = null;
  if (stale) {
    box.innerHTML = '<div class="panel"><ul class="chk-list"><li class="warn"><b>입력이 바뀌어 이전 결과를 지웠습니다.</b> 「신고서 작성하기」를 다시 눌러 주세요.</li></ul></div>';
  } else { box.innerHTML = ''; box.hidden = true; }
}

// ── 결과 그리기 ──────────────────────────────────────────────────────────────
function collect() {
  const a = S.adjust;
  const manual = {};
  if (String(a.penFile).trim() !== '') manual.file = a.penFile;
  if (String(a.penPay).trim() !== '') manual.pay = a.penPay;
  // 화면에서 숨겨진 칸의 값은 계산에 넣지 않는다
  const convOk = ['converted', 'appraisal'].includes(S.amounts.acqType);
  // 계산 시점의 입력을 통째로 복사해 둔다(이후 입력을 고쳐도 이 결과와 섞이지 않게)
  return structuredClone({
    filing: { ...S.filing, byAgent: byAgent() },
    taxpayer: S.taxpayer, agent: S.agent, buyers: S.buyers, asset: S.asset, amounts: S.amounts,
    house: { ...S.house, isAdj: Number(S.house.isAdj) },
    adjust: { ...a, penaltyManual: lateOrAmended() ? manual : {}, convertedPenaltyBase: convOk ? a.convertedPenaltyBase : '',
      // 이주 감면: 화면에 보일 때만 넣고, 한도 안분 비율은 양도 지분으로 계산
      senior: seniorOn() ? { ...a.senior, share: (Number(S.asset.shareNum) || 1) / (Number(S.asset.shareDen) || 1) } : { apply: false },
      // 조특법 감면: 자산 종류에 맞는 감면을 골랐을 때만 넣는다
      cta: ctaOn() ? { ...a.cta } : { kind: '' },
      installment: String(a.installment).trim().toLowerCase() === 'max' || a.installment === '한도' ? 'max' : a.installment },
    efile: { ...S.efile, writtenDate: S.filing.filingDate },
  });
}

const row = (label, v, cls = 'n') => `<tr><th>${label}</th><td class="${cls}">${v}</td></tr>`;
const won = (n) => `${fmt(n)}`;

function mainSheet(ret, input, mask) {
  const m = ret.form.main, tp = input.taxpayer, ag = input.filing.byAgent ? input.agent : {};
  const rrn = (v) => (mask ? maskRrn(v) : formatRrn(v));
  const types = Object.entries(FILING_TYPES).map(([k, v]) => `[${k === ret.form.filingType ? '√' : ' '}]${v.label}`).join(', ');
  return `<div class="sheet">
    <div class="form-no">■ 소득세법 시행규칙 [별지 제84호서식] &lt;개정 2026. 3. 20.&gt;</div>
    <h3>( ${ret.form.taxYear} 년 귀속) 양도소득과세표준 신고 및 납부계산서</h3>
    <div class="c" style="text-align:center;font-size:13px">(${types})</div>
    <table>
      <tr><th rowspan="3">① 신고인<br>(양도인)</th><th>성명</th><td>${esc(tp.name)}</td><th>주민등록번호</th><td>${esc(rrn(tp.rrn))}</td><th>내·외국인</th><td>${tp.foreigner ? '외국인' : '내국인'}</td></tr>
      <tr><th>전자우편주소</th><td>${esc(tp.email)}</td><th>전화번호</th><td>${esc(tp.phone)}</td><th>거주구분</th><td>${tp.nonResident ? '비거주자' : '거주자'}</td></tr>
      <tr><th>주소</th><td colspan="5">${esc(tp.address)}</td></tr>
      ${(input.buyers || []).filter((b) => b.name || b.rrn).map((b, i, arr) => `<tr>${i === 0 ? `<th rowspan="${arr.length}">② 양수인</th>` : ''}<th>성명</th><td>${esc(b.name)}</td><th>주민등록번호</th><td>${esc(rrn(b.rrn))}</td><th>지분 / 관계</th><td>${esc(b.shareNum || 1)}/${esc(b.shareDen || 1)} · ${esc((BUYER_RELATIONS[b.relation] || '타인').replace(/ \(.*\)/, ''))}</td></tr>`).join('')}
    </table>
    <table>
      <tr><th style="width:46%">③ 세율구분 (코드)</th><td class="c">${m.rateCode}</td></tr>
      ${row('④ 양도소득금액', won(m.l4))}
      ${row('⑤ 기신고·결정·경정된 양도소득금액 합계', won(m.l5))}
      ${row('⑥ 소득감면대상 소득금액', won(m.l6))}
      ${row('⑦ 양도소득기본공제', won(m.l7))}
      ${row('⑧ 과세표준 (④+⑤−⑥−⑦)', won(m.l8))}
      ${row('⑨ 세율', `${Math.round(m.rate * 1000) / 10}%${m.progressiveDeduction ? ` (누진공제 ${fmt(m.progressiveDeduction)})` : ''}`)}
      ${row('⑩ 산출세액', won(m.l10))}
      ${row('⑪ 감면세액', won(m.l11))}
      ${row('⑫ 외국납부세액공제', won(m.l12))}
      ${row('⑬ 원천징수세액공제', won(m.l13))}
      ${row('⑭ 연금계좌세액공제', won(m.l14))}
      ${row('⑮ 전자신고세액공제', won(m.l15))}
      ${row('⑯ 가산세 — 무(과소)신고', won(m.l16.file))}
      ${row('⑯ 가산세 — 납부지연', won(m.l16.pay))}
      ${row('⑯ 가산세 — 기장불성실 등', won(m.l16.book))}
      ${row('⑯ 가산세 — 계', won(m.l16.total))}
      ${row('⑰ 기신고·결정·경정세액, 조정공제', won(m.l17))}
      ${row('⑱ 납부할 세액 (⑩−⑪−⑫−⑬−⑭−⑮+⑯−⑰)', `<b>${won(m.l18)}</b>`)}
      ${row('⑲ 분납(물납)할 세액', won(m.l19))}
      ${row('⑳ 납부세액', `<b>${won(m.l20)}</b>`)}
      ${row('㉑ 환급세액', won(m.l21))}
    </table>
    <table>
      <tr><th colspan="2">농어촌특별세 납부계산서</th></tr>
      ${row('㉒ 소득세 감면세액', won(m.rural.l22))}
      ${row('㉓ 세율', m.rural.rate ? '20%' : '')}
      ${row('㉔ 산출세액', won(m.rural.l24))}
      ${row('㉗ 납부할 세액 / ㉙ 납부세액', won(m.rural.l29))}
    </table>
    <div class="sign">신고인은 「소득세법」 제105조(예정신고)·제110조(확정신고), 「국세기본법」 제45조(수정신고)·제45조의3(기한 후 신고) 및 「농어촌특별세법」 제7조에 따라 신고하며,
      위 내용을 충분히 검토하였고 신고인이 알고 있는 사실 그대로를 정확하게 적었음을 확인합니다.<br>
      <span style="display:block;text-align:right">${esc((input.filing.filingDate || '').replace(/-/g, '. '))}. &nbsp; 신고인 ${esc(tp.name)} (서명 또는 인)</span>
      ${input.filing.byAgent ? `세무대리인은 조세전문자격자로서 위 신고서를 성실하고 공정하게 작성하였음을 확인합니다.
      <span style="display:block;text-align:right">세무대리인 ${esc(ag.name)} (서명 또는 인)</span>` : ''}
      <b>세무서장</b> 귀하</div>
    ${input.filing.byAgent ? `<table><tr><th>세무대리인</th><th>성명(상호)</th><td>${esc(ag.name)}</td><th>사업자등록번호</th><td>${esc(ag.bizNo)}</td></tr>
      <tr><th></th><th>관리번호</th><td>${esc(ag.mgmtNo)}</td><th>전화번호</th><td>${esc(ag.phone)}</td></tr></table>` : ''}
    <table><tr><th>붙임서류</th><td>1. 양도소득금액 계산명세서(부표 1) 2. 매매계약서(취득·양도) 3. 필요경비 증빙서류 4. 감면신청서 등 5. 그 밖에 필요한 서류</td></tr></table>
  </div>`;
}

function sch1Sheet(ret) {
  const s = ret.form.sch1;
  const yr = (y) => `${y}년 이상 ${y + 1}년 미만`;
  return `<div class="sheet">
    <div class="form-no">■ 소득세법 시행규칙 [별지 제84호서식 부표 1]</div>
    <h3>양도소득금액 계산명세서</h3>
    <table>
      <tr><th colspan="2">□ 양도자산 및 거래일</th></tr>
      ${row('① 세율구분 (코드)', `( ${s.rateCode} )`, 'c')}
      ${row('② 소재지', esc(s.address), '')}
      ${row('② 부동산고유번호', s.regNo ? `${s.regNo.slice(0, 4)}-${s.regNo.slice(4, 8)}-${s.regNo.slice(8)}` : '', 'c')}
      ${row('③ 자산종류 (코드)', `( ${s.assetCode} )`, 'c')}
      ${row('④ 양도일 (원인)', `${s.saleDate} ( ${esc(s.saleCause)} )`, 'c')}
      ${row('⑤ 취득일 (원인)', `${s.acquireDate} ( ${esc(s.acquireCause)} )`, 'c')}
      ${row('⑥ 총면적 (양도지분) — 토지', `${fmt(s.landArea)}㎡ ( ${s.shareNum} / ${s.shareDen} )`)}
      ${row('⑥ 총면적 (양도지분) — 건물', `${fmt(s.bldgArea)}㎡ ( ${s.shareNum} / ${s.shareDen} )`)}
      ${row('⑦ 양도면적 — 토지 / 건물', `${fmt(s.landSaleArea)}㎡ / ${fmt(s.bldgSaleArea)}㎡`)}
      ${row('⑧ 취득면적 — 토지 / 건물', `${fmt(s.landSaleArea)}㎡ / ${fmt(s.bldgSaleArea)}㎡`)}
      ${row('⑨ 보유기간 (1세대1주택 비과세 대상)', s.isExemptHouse ? yr(s.holdYears) : '', 'c')}
      ${row('⑩ 거주기간 (1세대1주택 비과세 대상)', s.isExemptHouse ? yr(s.stayYears) : '', 'c')}
      <tr><th colspan="2">□ 양도소득금액 계산</th></tr>
      ${row('⑪ 양도가액', won(s.l11))}
      ${row('⑫ 취득가액', won(s.l12))}
      ${row('취득가액 종류', esc(s.acqTypeLabel), 'c')}
      ${row('⑬ 기납부 토지초과이득세', '0')}
      ${row('⑭ 기타 필요경비', won(s.l14))}
      ${row('전체 양도차익', won(s.totalGain))}
      ${row('비과세 양도차익', won(s.nontaxGain))}
      ${row('⑮ 과세대상 양도차익', won(s.l15))}
      ${row(`⑯ 장기보유특별공제 (코드 ${s.ltdCode})`, `${won(s.l16)}${s.ltdRate ? ` <small>(${s.ltdRate}%)</small>` : ''}`)}
      ${row('⑰ 장기보유특별공제 적용대상 거주기간', s.ltdCode === '01' ? yr(s.l17StayYears) : '', 'c')}
      ${row('⑱ 양도소득금액', `<b>${won(s.l18)}</b>`)}
      ${row('⑲ 세액감면대상 / ⑳ 소득금액감면대상', `${won(s.l19)} / ${won(s.l20)}`)}
      ${row('㉑ 감면종류 · 감면율', esc(s.reductionKind), '')}
      ${s.showStd ? `<tr><th colspan="2">□ 기준시가 (환산취득가액으로 신고하는 경우)</th></tr>
      ${row('㉒ 양도 시 건물 / ㉓ 토지 / 합계', `${won(s.stdSale.bldg)} / ${won(s.stdSale.land)} / ${won(s.stdSale.total)}`)}
      ${row('㉔ 취득 시 건물 / ㉕ 토지 / 합계', `${won(s.stdAcq.bldg)} / ${won(s.stdAcq.land)} / ${won(s.stdAcq.total)}`)}` : ''}
    </table>
    <p class="tr-note">필요경비 계산 근거: ${esc(s.expenseBasis)}. 장기보유특별공제 코드 ${s.ltdCode} — ${esc(LTD_CODES[s.ltdCode])}</p>
    ${s.redev ? `<p class="tr-note"><b>조합원입주권 계산 (${s.redev.memberType === 'original' ? '원조합원' : '승계조합원'})</b> —
      ${s.redev.segments.map((x) => `${esc(x.label)} ${won(x.gain)}`).join(' · ')}<br>
      ${s.redev.ltdRows.map((x) => `${esc(x.label)}: ${esc(x.detail || '-')}${x.amount ? ` → 공제 ${won(x.amount)}` : ''}`).join('<br>')}</p>` : ''}
  </div>`;
}

function sch3Sheet(ret) {
  const s = ret.form.sch3;
  if (!s) return '<div class="sheet"><div class="form-no">■ [별지 제84호서식 부표 3]</div><h3>취득가액 및 필요경비계산 상세 명세서</h3><p class="tr-note">실지거래가액이 아니어서 작성하지 않습니다(필요경비 개산공제 적용).</p></div>';
  return `<div class="sheet">
    <div class="form-no">■ 소득세법 시행규칙 [별지 제84호서식 부표 3] &lt;개정 2026. 3. 20.&gt;</div>
    <h3>취득가액 및 필요경비계산 상세 명세서(1)</h3>
    <table>
      <tr><th>구분</th><th>코드</th><th>거래상대방 상호</th><th>사업자등록번호</th><th>지급일</th><th>지급금액</th><th>증빙</th></tr>
      ${s.rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="c">${r.code}</td><td>${esc(r.vendor)}</td><td class="c">${esc(r.bizNo)}</td><td class="c">${esc(r.payDate)}</td><td class="n">${won(r.amount)}</td><td class="c">${esc(r.evidence)}</td></tr>`).join('')}
      <tr><th colspan="5">⑤ 취득가액 계 (①+③−④ 또는 ②+③−④)</th><td class="n"><b>${won(s.acqTotal)}</b></td><td></td></tr>
      <tr><th colspan="5">⑨ 자본적 지출액 등 계 (⑥+⑦+⑧)</th><td class="n">${won(s.capEtcTotal)}</td><td></td></tr>
      <tr><th colspan="5">⑫ 양도비 등 계 (⑩+⑪)</th><td class="n">${won(s.saleTotal)}</td><td></td></tr>
      <tr><th colspan="5">⑬ 기타 필요경비 계 (⑨+⑫)</th><td class="n"><b>${won(s.otherTotal)}</b></td><td></td></tr>
    </table>
    <p class="tr-note">증빙종류 코드: 01 현금영수증 · 02 신용카드 영수증 · 03 세금계산서 · 04 계산서 · 05 계약서 · 10 기타. 금액을 입증할 증빙서류를 함께 제출해야 합니다.</p>
  </div>`;
}

function guideHtml(ret, input) {
  const m = ret.form.main, s = ret.form.sch1, d = ret.deadlines;
  const kv = (rows) => `<table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td class="n">${v}</td></tr>`).join('')}</table>`;
  return `<div class="guide">
    <p class="tr-note">전자신고 파일을 쓰지 않거나 형식검증이 통과하지 않을 때, 홈택스 화면에 아래 순서대로 직접 입력합니다. 화면 이름은 홈택스 개편에 따라 조금 다를 수 있습니다. 홈택스가 자동 계산한 값이 아래와 다르면 제출하지 말고 원인을 먼저 확인하세요.</p>
    <ol>
      <li><b>홈택스 로그인</b> → 세금신고 → 양도소득세 신고 → <code>${ret.form.filingLabel}</code> 작성 (세무대리인은 「세무대리」 메뉴에서 수임 납세자로 작성)</li>
      <li><b>기본정보</b>: 양도연월 <code>${s.saleDate.slice(0, 7)}</code> · 신고인 성명·주민등록번호·주소·전화번호 (화면 위 ② 값)</li>
      <li><b>양수인</b>: ${(input.buyers || []).filter((b) => b.name).map((b) => `${esc(b.name)} (지분 ${esc(b.shareNum || 1)}/${esc(b.shareDen || 1)})`).join(', ') || '—'}</li>
      <li><b>양도자산 및 거래일</b>${kv([
    ['세율구분 코드', `<code>${s.rateCode}</code> ${esc(m.rateCodeLabel || '')}`], ['자산종류 코드', `<code>${s.assetCode}</code>`],
    ['소재지', esc(s.address)], ['양도일 (원인)', `${s.saleDate} (${esc(s.saleCause)})`], ['취득일 (원인)', `${s.acquireDate} (${esc(s.acquireCause)})`],
    ['토지 면적 / 건물 면적 (지분)', `${fmt(s.landArea)}㎡ / ${fmt(s.bldgArea)}㎡ (${s.shareNum}/${s.shareDen})`]])}</li>
      <li><b>양도소득금액 계산</b>${kv([
    ['양도가액', won(s.l11)], [`취득가액 (${esc(s.acqTypeLabel)})`, won(s.l12)], ['기타 필요경비', won(s.l14)],
    ['전체 양도차익', won(s.totalGain)], ['비과세 양도차익', won(s.nontaxGain)], ['과세대상 양도차익', won(s.l15)],
    [`장기보유특별공제 (코드 ${s.ltdCode}${s.ltdRate ? `, ${s.ltdRate}%` : ''})`, won(s.l16)], ['양도소득금액', won(s.l18)]])}
        ${ret.form.sch3 ? '<span class="tr-note">취득가액·필요경비는 「취득가액 및 필요경비 상세명세」 화면에 부표 3의 항목별로 입력합니다.</span>' : ''}</li>
      <li><b>세액 계산</b>${kv([
    ['기신고 양도소득금액', won(m.l5)], ['양도소득기본공제', won(m.l7)], ['과세표준', won(m.l8)], ['산출세액', won(m.l10)],
    ['감면세액', won(m.l11)], ['전자신고세액공제', won(m.l15)], ['가산세 계', won(m.l16.total)], ['기신고·결정·경정세액', won(m.l17)],
    ['납부할 세액', `<b>${won(m.l18)}</b>`], ['분납할 세액', won(m.l19)], ['납부세액', `<b>${won(m.l20)}</b>`]])}</li>
      <li><b>신고서 제출</b> → 접수증 저장 → 납부서 출력(또는 전자납부). 납부기한 <code>${d.due}</code>${m.l19 > 0 ? `, 분납분 <code>${d.installmentDue}</code>` : ''}</li>
      <li><b>증빙서류 제출</b>: 홈택스 「신고 부속·증빙서류 제출」에 매매계약서(취득·양도), 필요경비 증빙, 등기사항증명서 등을 올립니다.</li>
      <li><b>개인지방소득세</b>: 홈택스 신고 완료 화면의 「지방소득세 신고 이동」 또는 위택스에서 양도소득분을 신고합니다. 예상 세액 <code>${won(ret.local.tax)}원</code>, 기한 <code>${ret.local.due}</code></li>
    </ol></div>`;
}

function missingHtml(list) {
  if (!list.length) return '<ul class="chk-list"><li class="info"><b>✔ 필수 칸이 모두 채워져 있습니다.</b></li></ul>';
  return `<div class="tr-warn"><b>전자신고 파일에 꼭 필요한데 비어 있는 칸 ${list.length}개</b> — 누르면 그 칸으로 갑니다.
    <div class="miss-list">${list.map((m) => `<button type="button" class="btn-sub" data-goto="${esc(m.p)}">${esc(m.label)}</button>`).join('')}</div></div>`;
}

function efilePanel() {
  return `<div class="guide">
    <div id="efileMissing">${missingHtml(efileMissing(S))}</div>
    <p class="tr-note">홈택스 「세금신고 → 양도소득세 → <b>파일 변환신고</b>(회계프로그램으로 작성한 파일 제출)」에 올리는 파일입니다. 파일을 올리면 홈택스가 <b>형식검증 → 내용검증</b>을 하고, <b>「제출」은 직접 누르셔야</b> 신고가 접수됩니다. 검증에서 오류가 나오면 제출되지 않으니, 오류 문구를 확인해 값을 고치거나 「세율별내역 줄 구성」을 바꿔 다시 만들어 보세요.</p>
    <div class="tr-warn"><b>처음 쓰실 때 꼭 확인하세요.</b> 파일 규격은 국세청 「양도소득세 전자신고 파일설명서」 V5.17(2026.4.28)을 따랐고, 같은 규격의 다른 프로그램 견본 파일과 바이트 단위로 대조했습니다. 다만 <b>이 도구가 만든 파일을 실제 홈택스 형식검증에 올려 본 기록은 아직 없습니다.</b> 첫 건은 형식검증·내용검증 결과와 홈택스가 보여 주는 과세표준·세액이 신고서와 같은지 꼭 대조하고 제출하세요.</div>
    <button type="button" class="btn-primary" id="efileBtn">전자신고 파일 만들기</button>
    <div id="efileOut" style="margin-top:14px"></div></div>`;
}

function submitGuide(ret) {
  const d = ret.deadlines, m = ret.form.main;
  return `<div class="guide"><ol>
    <li><b>신고·납부기한</b>: ${ret.form.filingType === 'final' ? '확정신고' : '예정신고'} <code>${d.due}</code>${m.l19 > 0 ? ` · 분납기한 <code>${d.installmentDue}</code>` : ''} · 개인지방소득세 <code>${d.localDue}</code><br><span class="tr-note">${esc(d.note)}</span></li>
    <li><b>낼 세금</b>: 양도소득세 ${won(m.l20)}원${m.l19 > 0 ? ` (+ 분납 ${won(m.l19)}원)` : ''}${m.rural.l29 ? ` · 농어촌특별세 ${won(m.rural.l29)}원` : ''} · 개인지방소득세 약 ${won(ret.local.tax)}원 (위택스에서 따로 신고·납부)</li>
    <li><b>첨부서류</b>: ① 매매계약서 사본(양도·취득) ② 필요경비 증빙(취득세 영수증, 법무사·중개수수료 영수증, 자본적 지출 세금계산서 등) ③ 등기사항증명서 ④ 감면신청서(해당 시) ⑤ 1세대1주택·환산취득가액이면 그 근거 자료</li>
    <li><b>신고 후 정리</b>: 접수증·납부서를 보관하고, 내려받은 전자신고 파일(.01)은 주민등록번호가 그대로 들어 있으므로 <b>제출 후 삭제</b>하거나 암호가 걸린 폴더에 보관합니다. 전자우편·메신저로 보내지 마세요.</li>
    <li><b>분납 한도</b>: 납부할 세액이 1천만원을 넘으면 분납할 수 있습니다(2천만원 이하 → 1천만원 초과분, 2천만원 초과 → 절반 이하). 이 건의 한도는 ${won(m.installmentMax)}원입니다.</li>
  </ol></div>`;
}

function renderResult() {
  const input = collect();
  let ret;
  try { ret = buildTransferReturn(input); } catch (e) { ret = { ok: false, checks: [{ level: 'error', field: '', msg: e.message }] }; }
  lastRet = ret.form ? { ret, input } : null;
  const box = $('#trResult');
  box.hidden = false;
  const order = { error: 0, warn: 1, info: 2 };
  const checks = [...ret.checks].sort((a, b) => order[a.level] - order[b.level]);
  const tag = { error: '오류', warn: '확인', info: '안내' };
  const checksHtml = checks.length
    ? `<ul class="chk-list">${checks.map((c) => `<li class="${c.level}"><b>[${tag[c.level]}]</b> ${esc(c.msg)}</li>`).join('')}</ul>`
    : '<ul class="chk-list"><li class="info">점검에서 걸린 항목이 없습니다.</li></ul>';
  if (!ret.form) {
    box.innerHTML = `<div class="panel"><h2 style="margin-top:0">점검 결과</h2>${checksHtml}</div>`;
    return;
  }
  const m = ret.form.main;
  box.innerHTML = `
    <div class="panel">
      <div class="result-headline">
        <div class="label">${ret.form.taxYear}년 귀속 양도소득세 ${ret.form.filingLabel} — 납부할 세액</div>
        <div class="amount">${won(m.l18)}원</div>
        <div class="sub">과세표준 ${won(m.l8)}원 × ${esc(m.rateLabel)} → 산출세액 ${won(m.l10)}원 · 세율구분 ${m.rateCode}
          · 신고·납부기한 ${ret.deadlines.due} · 개인지방소득세(별도) 약 ${won(ret.local.tax)}원</div>
      </div>
      <h2 style="font-size:17px;margin:18px 0 0">점검 결과 ${ret.ok ? '' : '— 오류를 고쳐야 신고서를 쓸 수 있습니다'}</h2>
      ${checksHtml}
      ${ret.engine ? `<p class="tr-note">계산 엔진 대조: 신고서 산출세액 ${won(m.l10)}원 = 양도소득세 계산기 ${won(ret.engine.transferTax)}원 ${Math.abs(ret.engine.diff) <= 2 ? '✔ 일치' : '✗ 불일치'}</p>` : ''}
      <div class="tr-tabs" id="trTabs">
        <button type="button" data-tab="main" class="on">신고서</button>
        <button type="button" data-tab="sch1">부표 1</button>
        <button type="button" data-tab="sch3">부표 3</button>
        <button type="button" data-tab="guide">홈택스 입력 순서표</button>
        <button type="button" data-tab="efile">전자신고 파일</button>
        <button type="button" data-tab="submit">기한 · 제출 안내</button>
        <button type="button" data-tab="local">지방소득세 (위택스)</button>
      </div>
      <div class="tr-tools" id="printTools">
        <button type="button" class="btn-primary" id="printFull">📄 신고서 PDF로 저장 · 인쇄 — 전체 표시 (세무서 제출용)</button>
        <button type="button" class="btn-sub" id="printMasked">📄 PDF 저장 · 인쇄 — 주민번호 뒷자리 가림 (보관·고객 확인용)</button>
        <p class="tr-note" style="flex-basis:100%">신고서·부표 1·부표 3 세 장이 한 번에 나옵니다. 인쇄 창의 <b>대상(프린터)</b>을 <b>「PDF로 저장」</b>으로 고르고 저장을 누르면 PDF 파일이 됩니다. 휴대폰에서는 공유 → 인쇄 → PDF 저장 순서입니다.</p>
      </div>
    </div>
    <div id="trSheets">
      <div class="tr-pane" data-pane="main"></div>
      <div class="tr-pane" data-pane="sch1" hidden>${sch1Sheet(ret)}</div>
      <div class="tr-pane" data-pane="sch3" hidden>${sch3Sheet(ret)}</div>
      <div class="tr-pane noprint panel" data-pane="guide" hidden>${guideHtml(ret, input)}</div>
      <div class="tr-pane noprint panel" data-pane="efile" hidden>${efilePanel()}</div>
      <div class="tr-pane noprint panel" data-pane="submit" hidden>${submitGuide(ret)}</div>
      <div class="tr-pane noprint panel" data-pane="local" hidden>${localPanel(ret)}</div>
    </div>`;
  paintMain();
}

function paintMain() {
  if (!lastRet) return;
  $('[data-pane="main"]').innerHTML = mainSheet(lastRet.ret, lastRet.input, printMask);
}

function showTab(tab) {
  document.querySelectorAll('#trTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('#trSheets .tr-pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  $('#printTools').hidden = !['main', 'sch1', 'sch3'].includes(tab);
  if (tab === 'efile') $('#efileMissing').innerHTML = missingHtml(efileMissing(S));
}

/** 비어 있는 필수 칸으로 이동 */
function gotoField(p) {
  const n = $(`#trForm [data-p="${CSS.escape(p)}"]`);
  if (!n) return;
  for (let d = n.closest('details'); d; d = d.parentElement?.closest('details')) { d.open = true; if (d.dataset.fold) foldOpen.add(d.dataset.fold); }
  n.scrollIntoView({ behavior: 'smooth', block: 'center' });
  n.focus({ preventScroll: true });
  n.classList.add('need-fill');
  setTimeout(() => n.classList.remove('need-fill'), 2500);
}

function doPrint(mask) {
  printMask = mask;
  paintMain();
  document.body.classList.add('tr-printing');
  // 「PDF로 저장」의 기본 파일 이름은 문서 제목을 따른다 (이름·주민번호는 넣지 않는다)
  const title = document.title;
  const f = lastRet?.ret?.form;
  if (f) document.title = `양도소득세신고서_${f.taxYear}_${f.filingType === 'final' ? '확정' : '예정'}_${(lastRet.input.filing.filingDate || '').replace(/-/g, '')}${mask ? '_가림' : ''}`;
  const done = () => { document.title = title; document.body.classList.remove('tr-printing'); printMask = false; paintMain(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// ── 상담 기록 (계산기 → 보관함 「상담 기록」 → 신고서) ───────────────────────
const recLine = (r) => {
  const c = r.calc;
  return `${esc(c.assetType)} · 양도 ${esc(c.saleDate || '-')} · 양도가액 ${fmt(c.marketPrice)}원`
    + (c.assetType === '주택' ? ` · ${esc(c.isWvr)}${c.isWvr === '다주택' ? ` ${c.ownCount}주택${c.isAdj ? '(조정)' : ''}` : ''}` : '');
};
const recName = (r) => r.client || '(이름 없음)';
/** 신고서 위 한 줄 — 이 신고서를 어느 상담 계산으로 채웠는지 */
function renderRecords() {
  const el = $('#trRecords');
  const r = S.records.find((x) => x.id === S.activeRecordId);
  if (el) {
    el.innerHTML = r ? `<p class="tr-note rec-line">📝 이 신고서는 「${esc(recName(r))}」 상담 계산(${esc(r.createdAt)} · 양도세 ${fmt(r.result.transferTax)}원 + 지방소득세 ${fmt(r.result.localTax)}원)으로 채웠습니다.</p>` : '';
  }
  renderCases();
}
/** 예전에 내려받아 둔 계산 기록 파일(.json)을 상담 기록에 더한다 */
async function importRecords(files) {
  let added = 0, skipped = 0;
  for (const f of files) {
    const res = parseRecordFile(await f.text());
    skipped += res.skipped;
    const out = addRecords(S.records, res.records);
    S.records = out.list; added += out.added;
  }
  boxTab = 'records';
  if (added) await persist(); else renderCases();
  msg(`예전 계산 기록 ${added}건을 상담 기록에 더했습니다${skipped ? ` (읽지 못한 파일 ${skipped}건)` : ''}.${added && boxDirty ? ' 「💾 보관함에 저장」을 눌러야 파일에 남습니다.' : ''}`);
}
/** 작성 중인 신고서를 닫아도 되는지 — 저장하지 않은 내용이 있으면 묻는다 */
function confirmLeave() {
  if (!dirty || !hasCaseContent(S)) return true;
  return window.confirm(`작성 중인 「${S.taxpayer.name || '이름 없음'}」 신고서를 저장하지 않았습니다. 닫고 다른 신고서로 넘어갈까요?`);
}
/** 빈 신고서로 (상담 기록은 그대로) */
function freshCase() {
  const records = S.records;
  S = blank(); S.records = records;
  addrMsg = { taxpayer: '', asset: '' };
  resetResult(false); dirty = false;
}
/** 상담 기록의 「신고서 작성」 — 이 기록으로 만든 신고 건이 있으면 그 건을 연다 */
function startReport(id) {
  const rec = S.records.find((r) => r.id === id);
  if (!rec) return;
  if (S.activeRecordId === id) { setView('report'); return; }
  const c = BOX.cases.find((x) => x.state?.activeRecordId === id);
  if (c) { openCase(c.id); return; }
  if (rec.status === 'filed') { msg('신고 완료 기록입니다. 수정신고는 계산기에서 새로 계산해 주세요.'); return; }
  if (!confirmLeave()) return;
  freshCase();
  S.records = setRecordStatus(S.records, id, 'planned').list;
  applyRecordToReturn(S, S.records.find((r) => r.id === id), blank());
  if (rec.client) S.taxpayer.name = rec.client;
  dirty = true; boxDirty = true;
  renderForm(); renderRecords(); setView('report');
  msg(`「${recName(rec)}」 상담 계산으로 신고서를 채웠습니다. 인적사항·양수인·소재지와 부표 3의 거래상대방·증빙을 더 적으세요.`);
  scrollToReport();
}
async function deleteRecord(id) {
  const rec = S.records.find((r) => r.id === id);
  if (!rec) return;
  const linked = BOX.cases.some((c) => c.state?.activeRecordId === id) || S.activeRecordId === id;
  if (!window.confirm(`「${recName(rec)}」 상담 기록(${rec.createdAt})을 지울까요?${linked ? '\n이 계산으로 쓴 신고서는 지워지지 않고 남습니다.' : ''}`)) return;
  const res = removeRecord(S.records, id);
  if (!res.ok) { msg(res.reason); return; }
  S.records = res.list;
  if (S.activeRecordId === id) { S.activeRecordId = ''; renderRecords(); }
  await persist();
  msg(`「${recName(rec)}」 상담 기록을 지웠습니다.${boxDirty ? ' 「💾 보관함에 저장」을 눌러야 파일에서도 빠집니다.' : ''}`);
}
/** 전자신고 파일을 만든 뒤, 홈택스 제출을 마쳤으면 누르는 버튼 */
function markActiveFiled() {
  if (!lastRet) return;
  const { ret } = lastRet;
  const d = new Date();
  const res = markFiled(S.records, S.activeRecordId, {
    filedAt: `${today()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    fileName: lastFileName, transferTax: ret.form.main.l18, localTax: ret.local.tax, localDue: ret.local.due,
  });
  if (!res.ok) { msg(res.reason); return; }
  S.records = res.list;
  dirty = true;
  renderRecords();
  const b = $('#markFiledBtn');
  if (b) { b.disabled = true; b.textContent = '✔ 신고 완료로 표시했습니다'; }
  msg('신고 완료로 표시했습니다. 「💾 이 신고 건 저장」으로 보관함에 저장해 두세요.');
}

// ── 개인지방소득세 (양도소득분) — 위택스 입력표 ──────────────────────────────
function localPanel(ret) {
  const sh = localTaxSheet(ret);
  return `<div class="guide">
    <p class="tr-note">개인지방소득세(양도소득분)는 국세청 전자신고 파일에 들어가지 않습니다. 아래 두 방법 중 하나로 신고·납부합니다.</p>
    <table class="kv" style="width:100%;border-collapse:collapse">${sh.rows.map(([k, v]) => `<tr><th style="text-align:left;padding:6px 8px;border-bottom:1px solid #e3e8ee;font-weight:600">${esc(k)}</th><td style="text-align:right;padding:6px 8px;border-bottom:1px solid #e3e8ee"><code>${esc(v)}</code></td></tr>`).join('')}</table>
    <ol>${sh.routes.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    <p class="tr-note">위택스 전자신고 파일 규격은 아직 확보하지 못해 파일은 만들지 않습니다. 가산세는 위택스에서 따로 계산됩니다.</p></div>`;
}

// ── 전자신고 파일 ────────────────────────────────────────────────────────────
function makeEfile() {
  const out = $('#efileOut');
  if (!lastRet) return;
  const { ret, input } = lastRet;
  let ef;
  try {
    ef = buildTransferEfile({ ret, input, efile: input.efile });
  } catch (e) { ef = { ok: false, errors: [e.message], warnings: [] }; }
  if (lastFileUrl) { URL.revokeObjectURL(lastFileUrl); lastFileUrl = null; }
  const list = (arr, cls) => arr.map((t) => `<li class="${cls}">${esc(t)}</li>`).join('');
  const missing = efileMissing(S);
  $('#efileMissing').innerHTML = missingHtml(missing);
  if (!ef.ok) {
    out.innerHTML = `<b>파일을 만들지 못했습니다.</b>${missing.length ? ' 위의 비어 있는 칸부터 채워 주세요.' : ''}<ul class="chk-list">${list(ef.errors, 'error')}${list(ef.warnings || [], 'warn')}</ul>`;
    return;
  }
  lastFileUrl = URL.createObjectURL(new Blob([ef.bytes], { type: 'application/octet-stream' }));
  lastFileName = ef.fileName;
  const active = S.records.find((r) => r.id === S.activeRecordId);
  const filedBox = active && active.status === 'planned'
    ? `<div class="tr-warn" style="margin-top:12px"><b>홈택스에 제출을 마쳤나요?</b> 제출(접수증 확인)까지 끝났으면 이 계산 기록을 신고 완료로 표시하세요. 신고 완료 기록은 잠겨서 바뀌지 않습니다.<br>
       <button type="button" class="btn-sub" id="markFiledBtn" style="margin-top:8px">홈택스 제출 완료 — 신고 완료로 표시</button></div>`
    : '';
  const desc = describeTransferEfile(ef.bytes);
  out.innerHTML = `
    <ul class="chk-list"><li class="info"><b>✔ 자체 검증 통과</b> — 레코드 ${ef.lines.length}줄 (${ef.lines.map((l) => `${l.code}:${l.length}바이트`).join(' · ')}), 합계 행·금액 대조, 신고서 대조 완료 · 규격 ${esc(ef.spec.version)}</li>${list(ef.warnings, 'warn')}</ul>
    <p style="margin:12px 0"><a class="btn-primary" id="efileLink" style="display:inline-block;text-decoration:none" href="${lastFileUrl}" download="${esc(ef.fileName)}">⬇ ${esc(ef.fileName)} 내려받기</a></p>
    ${filedBox}
    <p class="tr-note">파일 이름은 바꾸지 마세요(작성일자 8자리 + C116300 + .01). 홈택스 안내에 따라 <code>C:\\ERSDATA</code> 폴더에 두고 올립니다. 이 파일에는 주민등록번호가 그대로 들어 있습니다.</p>
    <details><summary style="cursor:pointer;font-weight:700;color:#1a5276">파일 내용 미리보기 (주민등록번호는 가림)</summary>
    <div class="ef-pre">${desc.map((r) => `[${r.code} ${esc(r.name)} · ${r.length}바이트]\n${r.cells.map((c) => `  ${c.no}. ${esc(c.name)} = ${esc(c.value)}`).join('\n')}`).join('\n\n')}</div></details>`;
}

// ── 암호화 저장·불러오기 (AES-GCM 256, PBKDF2-SHA256 31만 회) ─────────────────
const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310_000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptState(state, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(password, salt);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(state))));
  return JSON.stringify({ app: 'yangdo-return', v: 1, kdf: 'PBKDF2-SHA256-310000', cipher: 'AES-GCM-256', salt: b64(salt), iv: b64(iv), data: b64(data) });
}
export async function decryptState(text, password) {
  const o = JSON.parse(text);
  if (o.app !== 'yangdo-return' || o.v !== 1) throw new Error('이 도구로 저장한 파일이 아닙니다.');
  const key = await keyFrom(password, unb64(o.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.data));
  return JSON.parse(new TextDecoder().decode(plain));
}
let lastMsg = '';
const msg = (t) => {
  lastMsg = t;
  for (const id of ['#toolMsg', '#boxMsg']) { const el = $(id); if (el) el.textContent = t; }
};

/**
 * 불러온 내용을 빈 양식의 틀에 맞춰 넣는다. 틀에 없는 항목·형이 다른 값은 버린다
 * (옛 버전 파일이나 손댄 파일을 열어도 화면이 깨지지 않게).
 */
export function mergeState(base, st) {
  const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const prim = (x) => ['string', 'number', 'boolean'].includes(typeof x);
  const walk = (b, v) => {
    if (!plain(v)) return b;
    for (const k of Object.keys(b)) {
      if (plain(b[k])) b[k] = walk(b[k], v[k]);
      else if (Array.isArray(b[k])) { /* 목록은 아래에서 따로 */ } else if (prim(v[k])) b[k] = v[k];
    }
    return b;
  };
  const out = walk(base, st);
  const rows = (arr, keys) => (Array.isArray(arr) ? arr.filter(plain).slice(0, 50).map((r) => Object.fromEntries(keys.filter((k) => prim(r[k])).map((k) => [k, r[k]]))) : null);
  const buyers = rows(st?.buyers, ['name', 'rrn', 'shareNum', 'shareDen', 'relation']);
  if (buyers && buyers.length) out.buyers = buyers.map((b) => ({ name: '', rrn: '', shareNum: 1, shareDen: 1, relation: 'ZA', ...b }));
  const sch3 = rows(st?.amounts?.sch3, ['key', 'amount', 'vendor', 'bizNo', 'payDate', 'evidence']);
  if (sch3) out.amounts.sch3 = sch3.filter((r) => SCH3_ITEMS.some((it) => it.key === r.key)).map((r) => ({ amount: '', ...r }));
  if (Array.isArray(out.records)) {   // 계산 기록 목록 (옛 버전 저장 파일에는 없을 수 있다)
    if (Array.isArray(st?.records)) {
      const seen = new Set();
      out.records = st.records.slice(0, RECORD_MAX).map(sanitizeRecord).filter((r) => r && !seen.has(r.id) && seen.add(r.id));
    }
    if (!out.records.some((r) => r.id === out.activeRecordId)) out.activeRecordId = '';
  }
  return out;
}

/** 암호 입력 창 — 글자가 화면에 보이지 않도록 password 칸을 쓴다. 취소하면 null */
function askPassword(title, twice) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.style.cssText = 'border:1px solid #99a;border-radius:12px;padding:20px;max-width:360px;width:90%';
    dlg.innerHTML = `<form method="dialog"><b style="display:block;margin-bottom:10px">${esc(title)}</b>
      <input type="password" id="pw1" autocomplete="off" placeholder="암호 (8자 이상)" style="width:100%;padding:9px;margin-bottom:8px">
      ${twice ? '<input type="password" id="pw2" autocomplete="off" placeholder="암호 한 번 더" style="width:100%;padding:9px;margin-bottom:8px">' : ''}
      <div id="pwMsg" style="color:#b03a2e;font-size:13px;min-height:18px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
        <button type="button" class="btn-sub" id="pwCancel">취소</button><button type="submit" class="btn-primary" style="padding:8px 18px">확인</button></div></form>`;
    document.body.appendChild(dlg);
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    $('#pwCancel', dlg).addEventListener('click', () => done(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    $('form', dlg).addEventListener('submit', (e) => {
      e.preventDefault();
      const a = $('#pw1', dlg).value;
      if (a.length < 8) { $('#pwMsg', dlg).textContent = '암호는 8자 이상이어야 합니다.'; return; }
      if (twice && $('#pw2', dlg).value !== a) { $('#pwMsg', dlg).textContent = '두 암호가 서로 다릅니다.'; return; }
      done(a);
    });
    dlg.showModal();
  });
}

// ── 보관함 (상담 기록 + 신고 건, PC 파일 하나) ────────────────────────────────
const nowStamp = () => { const d = new Date(); return `${today()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const BOX_FILE = '양도세보관함.yangdo';
const dlFileName = () => `양도세보관함_${nowStamp().replace(/[-: ]/g, '').slice(0, 12)}.yangdo`;
const fsApi = () => typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function' && typeof window.showSaveFilePicker === 'function';
const PICK_TYPES = [{ description: '양도세 보관함', accept: { 'application/json': ['.yangdo'] } }];
// 파일 고르는 창은 처음에 바탕화면을 연다(석제 님 요청 2026-12-17). 한 번 고른 폴더는 크롬이 기억해 다음에도 그 폴더를 연다(id).
const PICK_AT = { id: 'yangdo-box', startIn: 'desktop' };
const sanitizers = {
  sanitizeState: (st) => mergeState(blank(), { ...st, records: [] }),
  sanitizeRecords: (recs) => mergeState(blank(), { records: Array.isArray(recs) ? recs : [] }).records,
};
const LIST_MAX = 200;   // 한 화면에 보이는 줄 수 (더 많으면 검색)

/** 상담 기록이 지금 어디까지 왔는지 — 신고 완료 / 신고서 작성 중(신고 건이 있거나 화면에서 쓰는 중) / 상담만 */
function recStage(r) {
  if (r.status === 'filed') return 'filed';
  if (r.id === S.activeRecordId || BOX.cases.some((c) => c.state?.activeRecordId === r.id)) return 'planned';
  return 'consult';
}
const STAGE_CLS = { consult: '', planned: ' warn', filed: ' ok' };

function recordRow(r) {
  const st = recStage(r);
  const filed = r.status === 'filed' && r.filing;
  const tax = filed ? r.filing.transferTax + r.filing.localTax : r.result.total || (r.result.transferTax + r.result.localTax);
  const hasCase = BOX.cases.some((c) => c.state?.activeRecordId === r.id) || r.id === S.activeRecordId;
  const hi = r.id === hiRecId ? ' class="case-cur"' : '';
  return `<tr${hi}><td class="tr-note">${esc(r.createdAt)}${r.id === hiRecId ? '<br><span class="case-badge cur">방금 저장</span>' : ''}</td>
    <td><b>${esc(recName(r))}</b>${r.memo ? `<br><span class="tr-note">${esc(r.memo)}</span>` : ''}</td>
    <td class="c-hide">${recLine(r)}</td>
    <td style="white-space:nowrap"><b>${fmt(tax)}원</b><br><span class="tr-note">양도세 ${fmt(filed ? r.filing.transferTax : r.result.transferTax)} + 지방세 ${fmt(filed ? r.filing.localTax : r.result.localTax)}</span>${filed ? '<br><span class="tr-note">(신고한 세액)</span>' : ''}</td>
    <td><span class="case-badge${STAGE_CLS[st]}">${esc(st === 'planned' && !BOX.cases.some((c) => c.state?.activeRecordId === r.id) ? '지금 신고서에 불러옴' : RECORD_STATUS[st].label)}</span></td>
    <td style="white-space:nowrap">${st === 'filed' && !hasCase ? '' : `<button type="button" class="btn-sub" data-rec-report="${r.id}">${hasCase ? '신고서 열기' : '신고서 작성'}</button>`}
      ${r.status === 'filed' ? '' : ` <button type="button" class="btn-sub btn-danger" data-rec-del="${r.id}">지우기</button>`}</td></tr>`;
}
function caseRow(c) {
  const filedIds = new Set(S.records.filter((r) => r.status === 'filed').map((r) => r.id));
  const cur = c.id === S.caseId;
  const status = c.recordId && filedIds.has(c.recordId) ? '<span class="case-badge ok">신고 완료</span>' : '<span class="case-badge warn">작성 중</span>';
  return `<tr${cur ? ' class="case-cur"' : ''}><td><b>${esc(c.name)}</b>${cur ? ' <span class="case-badge cur">지금 화면</span>' : ''}</td>
    <td>${esc(c.rrn ? formatRrn(c.rrn) : '-')}</td><td>${esc(c.saleDate || '-')}</td><td class="c-hide">${esc(c.kind)}${c.address ? `<br><span class="tr-note">${esc(c.address)}</span>` : ''}</td>
    <td>${esc(FILING_TYPES[c.filingType]?.label || '')} ${status}</td><td class="tr-note c-hide">${esc(c.savedAt || '-')}</td>
    <td style="white-space:nowrap"><button type="button" class="btn-sub" data-case-open="${c.id}">열기</button> <button type="button" class="btn-sub btn-danger" data-case-del="${c.id}">지우기</button></td></tr>`;
}
function boxStatus() {
  if (!boxName) {
    return '<span class="box-warn"><b>아직 보관함을 열지 않았습니다.</b> 쓰던 보관함 파일이 있으면 「📂 보관함 열기」, 처음이면 「＋ 새 보관함 만들기」를 누르세요.</span>';
  }
  const state = boxDirty ? '<span class="box-warn">저장하지 않은 변경이 있습니다</span>' : boxSavedAt ? `${esc(boxSavedAt.slice(11))}에 저장됨` : '열림';
  return `📁 <b>${esc(boxName)}</b> · ${state}`;
}

/** 보관함 화면 (#trBox) */
function renderCases() {
  const el = $('#trBox');
  if (!el) return;
  const nRec = S.records.length, nCase = BOX.cases.length;
  if (view === 'report') {   // 계산기 탭 안에서 신고서를 쓰는 동안은 한 줄로 접는다
    el.innerHTML = `<div class="box-bar"><span>📁 ${boxName ? `<b>${esc(boxName)}</b>` : '보관함 열지 않음'} · 상담 기록 ${nRec}건 · 신고 건 ${nCase}건${boxDirty ? ' · <span class="box-warn">저장 안 함</span>' : ''}</span>
      <button type="button" class="btn-sub" data-box="list">← 보관함 목록으로</button></div>`;
    return;
  }
  const recRows = listRecords(S.records, boxQuery);
  const caseRows = listCases(BOX, boxQuery);
  const more = (n) => (n > LIST_MAX ? `<p class="tr-note">${n}건 중 ${LIST_MAX}건만 보입니다. 고객 이름으로 찾아 보세요.</p>` : '');
  const resume = view === 'box' && hasCaseContent(S)
    ? `<p class="tr-warn" style="margin:10px 0 0">작성 중인 신고서: <b>「${esc(S.taxpayer.name || '이름 없음')}」</b>${dirty ? ' (저장 안 함)' : ''}
       <button type="button" class="btn-sub" data-box="resume" style="margin-left:6px">이어서 쓰기</button></p>` : '';
  const recTable = recRows.length
    ? `<div style="overflow-x:auto"><table class="case-table"><thead><tr><th>계산일</th><th>고객 · 메모</th><th class="c-hide">계산 내용</th><th>안내 세액</th><th>상태</th><th></th></tr></thead>
       <tbody>${recRows.slice(0, LIST_MAX).map(recordRow).join('')}</tbody></table></div>${more(recRows.length)}`
    : `<p class="tr-note" style="margin-top:6px">${nRec ? '찾는 기록이 없습니다.' : `아직 상담 기록이 없습니다. ${EMBED ? '위' : '양도소득세'} 계산기에서 계산한 뒤 「💾 상담 기록으로 저장」을 누르면 여기에 쌓입니다.`}</p>`;
  const caseTable = caseRows.length
    ? `<div style="overflow-x:auto"><table class="case-table"><thead><tr><th>고객</th><th>주민번호</th><th>양도일</th><th class="c-hide">자산</th><th>신고</th><th class="c-hide">저장</th><th></th></tr></thead>
       <tbody>${caseRows.slice(0, LIST_MAX).map(caseRow).join('')}</tbody></table></div>${more(caseRows.length)}`
    : `<p class="tr-note" style="margin-top:6px">${nCase ? '찾는 건이 없습니다.' : '아직 신고 건이 없습니다. 상담 기록에서 「신고서 작성」을 누르거나 「＋ 새 신고 건」으로 시작하세요.'}</p>`;
  el.innerHTML = `<div class="box-head"><h2>📁 양도세 보관함</h2>
      <div class="tr-tools" style="margin:6px 0 4px">
        <button type="button" class="btn-sub" data-box="open" title="PC에 저장해 둔 보관함 파일(.yangdo)을 엽니다">📂 보관함 열기</button>
        <button type="button" class="btn-sub" data-box="create" title="처음 한 번, 빈 보관함 파일을 새로 만듭니다">＋ 새 보관함 만들기</button>
        <button type="button" class="btn-primary" data-box="save" style="padding:8px 16px">💾 보관함에 저장</button>
      </div>
      <p class="tr-note box-status">${boxStatus()}</p>
      <p class="box-msg" id="boxMsg">${esc(lastMsg)}</p></div>
    <ul class="box-guide box-btn-guide">
      <li><b>📂 보관함 열기</b> — 평소에는 이것. 전에 저장해 둔 보관함 파일(.yangdo)을 PC에서 골라 엽니다.</li>
      <li><b>＋ 새 보관함 만들기</b> — 처음 한 번만. 저장 창이 <b>바탕화면</b>에서 열리니 그대로 「저장」을 누르면 바탕화면에 「양도세보관함」 파일이 생깁니다.</li>
      <li><b>💾 보관함에 저장</b> — 지금 연 보관함 파일에 상담 기록·신고 건을 저장합니다.</li>
    </ul>
    <ul class="box-guide">
      <li><b>상담 기록</b> — 계산기로 계산해서 고객에게 안내한 금액. 고객 이름·메모와 함께 남습니다.</li>
      <li><b>신고 건</b> — 인적사항까지 넣어 신고서·전자신고 파일을 만든 건.</li>
      <li>둘 다 <b>내 PC의 보관함 파일 하나(.yangdo)</b>에 저장됩니다. 일을 시작할 때 「📂 보관함 열기」로 그 파일을 여세요.</li>
      <li>이 화면을 바탕화면 아이콘으로 두려면: 크롬 오른쪽 위 <b>⋮</b> 메뉴의 「저장 및 공유」(버전에 따라 「전송, 저장, 공유」) 안 <b>바로가기 만들기</b> → 「창으로 열기」 체크 → 만들기.</li>
    </ul>
    <p class="tr-note box-warn">⚠ 보관함 파일에는 주민번호가 그대로 들어 있습니다. 공유 폴더처럼 다른 사람이 볼 수 있는 곳에 두지 마세요.</p>
    ${resume}
    <div class="box-tabs"><button type="button" data-box-tab="records" class="${boxTab === 'records' ? 'on' : ''}">상담 기록 ${nRec}</button><button type="button" data-box-tab="cases" class="${boxTab === 'cases' ? 'on' : ''}">신고 건 ${nCase}</button>
      <input type="search" id="caseSearch" placeholder="고객 이름·날짜로 찾기" value="${esc(boxQuery)}"></div>
    ${boxTab === 'records'
    ? `${recTable}<details class="tr-more" style="margin-top:10px"><summary>예전 계산 기록 파일 가져오기 (보관함 전에 내려받아 둔 .json 파일이 있을 때만)</summary>
        <p class="tr-note">PC에 있는 .json 파일을 골라 상담 기록에 더합니다. 인터넷에서 가져오는 것은 없습니다.</p>
        <button type="button" class="btn-sub" id="recImportBtn" style="font-size:13px;padding:6px 10px">.json 파일 고르기</button></details>`
    : `${caseTable}<p style="margin:10px 0 0"><button type="button" class="btn-sub" data-box="new">＋ 새 신고 건</button></p>`}`;
}

const boxText = () => { BOX.records = S.records; return boxToText(BOX, nowStamp()); };

/**
 * 보관함 파일 쓰기 — 크롬·엣지는 연 파일에 그대로 덮어쓰고, 안 되는 브라우저는 새 파일로 내려받는다.
 * silent: 버튼을 누르지 않은 때(계산기에서 넘어온 상담 기록) — 이미 쓰기 허락을 받은 파일에만 조용히 쓴다.
 */
async function writeBoxFile(text, silent = false) {
  if (fsApi()) {
    try {
      if (!boxHandle) {
        if (silent) return { ok: false };
        boxHandle = await window.showSaveFilePicker({ suggestedName: BOX_FILE, types: PICK_TYPES, ...PICK_AT });
      }
      if (silent && typeof boxHandle.queryPermission === 'function'
        && (await boxHandle.queryPermission({ mode: 'readwrite' })) !== 'granted') return { ok: false };
      const w = await boxHandle.createWritable();
      await w.write(text); await w.close();
      boxName = boxHandle.name;
      return { ok: true, where: `「${boxHandle.name}」 파일에 저장했습니다` };
    } catch (e) {
      if (e && e.name === 'AbortError') return { ok: false, cancel: true };
      if (silent) return { ok: false };
      boxHandle = null;   // 권한 문제 등 → 내려받기로
    }
  }
  if (silent) return { ok: false };
  const name = dlFileName();
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  boxName = name;
  return { ok: true, where: `「${name}」로 내려받았습니다. 예전 보관함 파일은 지우고 이 파일을 쓰세요` };
}

/** 보관함이 바뀌었을 때 — 쓰기 허락을 받은 파일이면 바로 저장, 아니면 「저장 안 함」으로 표시 */
async function persist() {
  boxDirty = true;
  if (boxHandle) {
    const r = await writeBoxFile(boxText(), true);
    if (r.ok) { boxDirty = false; boxSavedAt = nowStamp(); }
  }
  renderCases();
  return !boxDirty;
}

/** 「💾 보관함에 저장」·「💾 이 신고 건 저장」 — withCase 면 지금 화면의 신고서도 신고 건으로 넣는다 */
async function saveBox(withCase) {
  if (!boxName) {
    if (EMBED) setView('box');
    msg('먼저 「📂 보관함 열기」(처음이면 「＋ 새 보관함 만들기」)를 누르세요. 지금 화면의 내용은 그대로 두었다가 함께 저장합니다.');
    return;
  }
  let note = '';
  if (withCase) {
    if (!hasCaseContent(S)) { msg('고객 이름이나 양도일을 먼저 입력하세요.'); return; }
    const rec = S.records.find((r) => r.id === S.activeRecordId);
    if (rec && !rec.client && S.taxpayer.name) S.records = S.records.map((r) => (r.id === rec.id ? { ...r, client: String(S.taxpayer.name).trim().slice(0, 30) } : r));
    const res = upsertCase(BOX, S, { savedAt: nowStamp() });
    if (!res.ok) { msg(res.reason); return; }
    BOX = res.box; S.caseId = res.id;
    note = `「${S.taxpayer.name || '이름 없음'}」 신고 건을 ${res.replaced ? '고쳐 ' : ''}넣고, `;
  }
  const r = await writeBoxFile(boxText());
  if (!r.ok) { renderCases(); msg(r.cancel ? '저장을 취소했습니다.' : '저장하지 못했습니다.'); return; }
  if (withCase) dirty = false;
  boxDirty = false; boxSavedAt = nowStamp();
  renderCases();
  msg(`${note}보관함(상담 기록 ${S.records.length}건 · 신고 건 ${BOX.cases.length}건)을 ${r.where}.`);
}

async function createBox() {
  const wasOpen = Boolean(boxName);
  if (wasOpen && !window.confirm('지금 연 보관함 파일은 그대로 두고, 빈 보관함을 새로 만들까요?')) return;
  if (wasOpen && (dirty || boxDirty) && !window.confirm('저장하지 않은 변경이 있습니다. 그래도 새 보관함으로 바꿀까요?')) return;
  const records = wasOpen ? [] : S.records;   // 보관함을 열기 전에 담아 둔 상담 기록은 새 보관함에 넣는다
  const nb = { ...emptyBox(), records };
  const old = { handle: boxHandle, name: boxName };
  boxHandle = null;
  const r = await writeBoxFile(boxToText(nb, nowStamp()));
  if (!r.ok) { boxHandle = old.handle; boxName = old.name; msg(r.cancel ? '새 보관함 만들기를 취소했습니다.' : '새 보관함을 만들지 못했습니다.'); return; }
  BOX = nb; boxDirty = false; boxSavedAt = nowStamp(); boxQuery = '';
  if (wasOpen) { freshCase(); renderForm(); }
  S.records = records;
  renderRecords();
  msg(`새 보관함 「${boxName}」을 만들었습니다${records.length ? ` (상담 기록 ${records.length}건을 담았습니다)` : ''}. 다음부터는 「📂 보관함 열기」로 이 파일을 여세요.`);
}

async function openBoxText(text, handle, fileName = '') {
  let obj;
  try { obj = JSON.parse(text); } catch { msg('보관함 파일이 아닙니다.'); return; }
  let legacy = false;
  if (obj && obj.app === 'yangdo-return') {   // 예전 암호 파일
    const pw = await askPassword('예전에 암호 걸어 저장한 파일입니다. 그때 정한 암호를 입력하세요.', false);
    if (pw === null) return;
    try { obj = await decryptState(text, pw); } catch { msg('열지 못했습니다. 암호가 틀렸거나 파일이 손상되었습니다.'); return; }
    legacy = true;
  }
  let res;
  try { res = readBox(obj, sanitizers); } catch { msg('보관함 파일이 아닙니다.'); return; }
  const { box, openId } = res;
  // 보관함을 열기 전에 계산기에서 담아 둔 상담 기록·쓰던 신고서는 버리지 않고 이 보관함에 합친다
  const pending = boxName ? [] : S.records.filter((r) => !box.records.some((x) => x.id === r.id));
  const keepReport = !boxName && hasCaseContent(S);
  BOX = { ...box, records: [...box.records, ...pending] };
  boxHandle = legacy ? null : (handle || null);
  boxName = legacy ? '예전 저장 파일' : (handle?.name || fileName || '보관함');
  boxDirty = legacy || pending.length > 0; boxSavedAt = ''; boxQuery = ''; hiRecId = '';
  if (keepReport) S.records = BOX.records; else { freshCase(); S.records = BOX.records; }
  if (openId) openCase(openId, true); else { renderForm(); renderRecords(); }
  if (pending.length) await persist(); else renderCases();
  if (legacy) msg('예전 방식 저장 파일을 열었습니다. 「💾 보관함에 저장」을 누르면 새 보관함 파일(암호 없음)로 저장됩니다.');
  else {
    msg(`보관함 「${boxName}」을 열었습니다 — 상담 기록 ${box.records.length}건 · 신고 건 ${box.cases.length}건.`
      + (pending.length ? ` 열기 전에 담아 둔 상담 기록 ${pending.length}건을 더했습니다${boxDirty ? ' — 「💾 보관함에 저장」을 누르세요' : ''}.` : '')
      + (keepReport ? ' 작성 중이던 신고서는 그대로 있습니다.' : ''));
  }
}
async function openBox() {
  if (boxName && (dirty || boxDirty) && !window.confirm('저장하지 않은 변경이 있습니다. 다른 보관함을 열까요?')) return;
  if (fsApi()) {
    try {
      const [h] = await window.showOpenFilePicker({ types: PICK_TYPES, multiple: false, ...PICK_AT });
      // 연 김에 쓰기 허락도 받아 둔다 — 그래야 계산기에서 「상담 기록으로 저장」할 때 바로 파일에 쓴다
      try { if (typeof h.requestPermission === 'function') await h.requestPermission({ mode: 'readwrite' }); } catch { /* 나중에 저장 버튼에서 다시 묻는다 */ }
      await openBoxText(await (await h.getFile()).text(), h);
    } catch (e) { if (!(e && e.name === 'AbortError')) msg('파일을 열지 못했습니다.'); }
    return;
  }
  $('#loadFile').click();
}

function openCase(id, quiet) {
  const c = BOX.cases.find((x) => x.id === id);
  if (!c) return;
  if (!quiet && c.id !== S.caseId && !confirmLeave()) return;
  const records = S.records;
  S = fillFirmAgent(mergeState(blank(), { ...c.state, records }));
  S.caseId = c.id;
  addrMsg = { taxpayer: '', asset: '' };
  resetResult(false); dirty = false;
  renderForm(); renderRecords(); setView('report');
  if (!quiet) { msg(`「${S.taxpayer.name || '이름 없음'}」 신고 건을 열었습니다. 고친 뒤 「💾 이 신고 건 저장」을 누르세요.`); scrollToReport(); }
}
async function deleteCase(id) {
  const c = BOX.cases.find((x) => x.id === id);
  if (!c || !window.confirm(`「${c.state?.taxpayer?.name || '이름 없음'}」 신고 건을 보관함에서 지울까요?`)) return;
  BOX = removeCase(BOX, id);
  if (S.caseId === id) S.caseId = '';   // 화면 내용은 그대로 두되, 다시 저장하면 새 건이 된다
  await persist();
  msg(`신고 건을 지웠습니다.${boxDirty ? ' 「💾 보관함에 저장」을 눌러야 파일에서도 빠집니다.' : ''}`);
}
function newCase() {
  if (!confirmLeave()) return;
  freshCase();
  renderForm(); renderRecords(); setView('report');
  if (EMBED) window.parent.postMessage({ type: 'tr-new-case' }, location.origin);
  msg('새 신고 건을 시작합니다. 보관함은 그대로 있습니다.');
}
function scrollToReport() { const f = $('#trForm'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

// ── 양도소득세 계산기 탭 안에 붙었을 때 (index.html#transfer → 이 화면을 프레임으로) ─────────────
// 계산기에서 「상담 기록으로 저장」·「신고서 작성으로 이어가기」를 누르면 계산 기록을 메모리 메시지로 보낸다.
// 같은 사이트·부모 창에서 온 것만 받는다.
const EMBED = typeof window !== 'undefined' && window.parent !== window && /^#embed$/.test(location.hash);
/** 계산기 탭 안에서 보관함만 보일지(box), 신고서를 쓸지(report) */
function setView(v) {
  if (!EMBED) return;
  view = v;
  document.body.dataset.view = v;
  renderCases();
  window.parent.postMessage({ type: 'tr-view', view: v }, location.origin);
}
/** 계산기의 「💾 상담 기록으로 저장」 */
async function saveConsult(rec) {
  const res = upsertConsultRecord(S.records, rec);
  const reply = (ok, text) => window.parent.postMessage({ type: 'tr-saved', ok, text }, location.origin);
  if (!res.ok) { msg(res.reason); reply(false, res.reason); return; }
  S.records = res.list; hiRecId = rec.id; boxTab = 'records'; boxQuery = '';
  setView('box');
  const saved = await persist();
  const who = rec.client ? `「${rec.client}」 ` : '';
  const text = saved ? `${who}상담 기록을 보관함 「${boxName}」에 저장했습니다.`
    : boxName ? `${who}상담 기록을 보관함에 담았습니다. 아래 「💾 보관함에 저장」을 누르면 파일에 남습니다.`
      : `${who}상담 기록을 담았습니다. 아래에서 「📂 보관함 열기」(처음이면 「＋ 새 보관함 만들기」)를 누르면 함께 저장됩니다.`;
  msg(text);
  reply(saved, text);
}
/** 계산기의 「📝 신고서 작성으로 이어가기」 — 신고서 칸을 채운다 */
function fillReport(rec) {
  const old = S.records.find((r) => r.id === rec.id);
  if (old && old.status === 'filed') {
    window.parent.postMessage({ type: 'tr-new-case' }, location.origin);
    msg('이 계산은 이미 신고 완료로 표시했습니다. 계산기에서 다시 「계산하기」를 누르면 새 기록으로 넘어옵니다.');
    setView('box');
    return;
  }
  if (S.activeRecordId !== rec.id) {
    const c = BOX.cases.find((x) => x.state?.activeRecordId === rec.id);
    if (c && c.id !== S.caseId) {
      if (!confirmLeave()) { setView('report'); return; }
      openCase(c.id, true);
    } else if (!c && hasCaseContent(S)) {
      if (!confirmLeave()) { msg('작성 중인 신고서를 그대로 두었습니다.'); setView('report'); return; }
      freshCase();
    }
  }
  const merged = { ...rec, client: rec.client || old?.client || '', memo: rec.memo || old?.memo || '', createdAt: old?.createdAt || rec.createdAt, status: 'consult' };
  S.records = [...S.records.filter((r) => r.id !== rec.id), merged];
  S.records = setRecordStatus(S.records, rec.id, 'planned').list;
  applyRecordToReturn(S, S.records.find((r) => r.id === rec.id), blank());
  if (!S.taxpayer.name && merged.client) S.taxpayer.name = merged.client;
  dirty = true; boxDirty = true;
  resetResult(true);
  renderForm(); renderRecords(); setView('report');
  msg(old ? '계산기에서 고친 값으로 신고서를 다시 채웠습니다 (인적사항·양수인·소재지는 그대로).'
    : '계산기 값으로 신고서를 채웠습니다. 인적사항·양수인·소재지와 부표 3의 거래상대방·증빙을 더 적으세요.');
}
function onParentMessage(e) {
  if (e.origin !== location.origin || e.source !== window.parent || !e.data) return;
  if (e.data.type === 'tr-show-box') { setView('box'); return; }
  if (e.data.type !== 'tr-record') return;
  const rec = sanitizeRecord(e.data.record);
  if (!rec) return;
  if (e.data.mode === 'consult') saveConsult(rec).catch(() => msg('상담 기록을 저장하지 못했습니다.'));
  else fillReport(rec);
}
function initEmbed() {
  document.body.classList.add('tr-embed');
  view = 'box';
  document.body.dataset.view = 'box';
  window.addEventListener('message', onParentMessage);
  const send = () => window.parent.postMessage({ type: 'tr-height', h: document.documentElement.scrollHeight }, location.origin);
  if (typeof ResizeObserver === 'function') new ResizeObserver(send).observe(document.body);
  send();
  window.parent.postMessage({ type: 'tr-ready' }, location.origin);
}

// ── 가상 예시 (실존 인물이 아님 — 주민등록번호는 2월 30일생으로 만들어 실제 번호일 수 없다) ──
function fakeRrn(front, g, mid) {
  const d = `${front}${g}${mid}`;
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  const sum = w.reduce((a, x, i) => a + x * Number(d[i]), 0);
  return `${d}${(11 - (sum % 11)) % 10}`;
}
function fillDemo() {
  if (dirty && !window.confirm('지금 입력한 내용이 지워집니다. 가상 예시로 바꿀까요?')) return;
  resetResult(false);
  const records = S.records;
  S = blank(); S.records = records;
  addrMsg = { taxpayer: '', asset: '' };
  Object.assign(S.taxpayer, { name: '가상양도인', rrn: fakeRrn('700230', 1, '00000'), phone: '0200000000', address: '서울특별시 종로구 가상로 1 (가상동)' });
  S.buyers = [{ name: '가상양수인', rrn: fakeRrn('800230', 2, '00000'), shareNum: 1, shareDen: 1, relation: 'ZA' }];
  Object.assign(S.asset, { kind: '주택', saleDate: '2026-09-15', acquireDate: '2019-06-03', address: '서울특별시 종로구 가상로 77-6 가상아파트 105동 1005호', regNo: '', landArea: '', bldgArea: '84.97' });
  Object.assign(S.amounts, { salePrice: '800000000', sch3: [
    { key: 'buyPrice', amount: '300000000' }, { key: 'acqTax', amount: '9900000' },
    { key: 'acqLegalFee', amount: '1100000', vendor: '가상법무사', bizNo: '0000000000', payDate: '2019-06-03', evidence: '03' },
    { key: 'capRepair', amount: '50000000', vendor: '가상건설', bizNo: '0000000000', payDate: '2021-03-02', evidence: '03' },
    { key: 'saleBrokerFee', amount: '9000000', vendor: '가상공인중개사', bizNo: '0000000000', payDate: '2026-09-15', evidence: '01' }] });
  S.filing.filingDate = '2026-10-20';
  S.agent.mgmtNo = 'T00000';   // 가상 관리번호 (세무대리인 상호·사업자번호·전화는 고정값 그대로)
  Object.assign(S.efile, { userId: 'virtualuser' });
  Object.assign(S.efile.taxpayerAddr, { bjdCode: '1111010100', lot: '1' });
  Object.assign(S.efile.assetAddr, { bjdCode: '1111011900', lot: '77-6', aptName: '가상아파트', aptDong: '105', aptHo: '1005' });
  renderForm(); renderRecords(); setView('report');
  dirty = false;
  msg('가상 예시를 채웠습니다(실존 인물·주소가 아닙니다).');
}

// ── 시작 ────────────────────────────────────────────────────────────────────
function init() {
  if (EMBED) initEmbed();
  window.addEventListener('message', onKakaoAddr);
  renderForm();
  renderRecords();
  const form = $('#trForm');
  form.addEventListener('input', onInput);
  form.addEventListener('change', onInput);
  form.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.fold) { if (d.open) foldOpen.add(d.dataset.fold); else foldOpen.delete(d.dataset.fold); } }, true);
  form.addEventListener('click', (e) => {
    const t = e.target;
    const pick = t.closest('[data-bjd-pick]');
    const kk = t.closest('[data-kakao-addr]');
    if (kk) openKakaoAddr(kk.dataset.kakaoAddr);
    else if (pick) {
      const w = pick.dataset.bjdPick;
      (w === 'taxpayer' ? S.efile.taxpayerAddr : S.efile.assetAddr).bjdCode = pick.dataset.code;
      addrMsg[w] = `✔ 동 이름으로 찾아 골랐습니다`; bjdQuery[w] = '';
      dirty = true; resetResult(true); renderForm();
      const lot = $(`#trForm [data-p="efile.${w}Addr.lot"]`); if (lot) lot.focus();
    }
    else if (t.id === 'addBuyer') { S.buyers.push({ name: '', rrn: '', shareNum: 1, shareDen: 1, relation: 'ZA' }); dirty = true; resetResult(true); renderForm(); }
    else if (t.dataset.delBuyer !== undefined) { S.buyers.splice(Number(t.dataset.delBuyer), 1); dirty = true; resetResult(true); renderForm(); }
    else if (t.id === 'addExp') { S.amounts.sch3.push({ key: 'capRepair', amount: '' }); dirty = true; resetResult(true); renderForm(); }
    else if (t.dataset.delExp !== undefined) { S.amounts.sch3.splice(Number(t.dataset.delExp), 1); dirty = true; resetResult(true); renderForm(); }
  });
  $('#calcBtn').addEventListener('click', () => { renderResult(); $('#trResult').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#trResult').addEventListener('click', (e) => {
    const t = e.target;
    if (t.dataset.tab) showTab(t.dataset.tab);
    else if (t.id === 'printMasked') doPrint(true);
    else if (t.id === 'printFull') doPrint(false);
    else if (t.id === 'efileBtn') makeEfile();
    else if (t.id === 'markFiledBtn') markActiveFiled();
    else if (t.dataset.goto) gotoField(t.dataset.goto);
  });
  $('#recFile').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importRecords(fs).catch(() => msg('계산 기록을 읽지 못했습니다.')); });
  $('#demoBtn').addEventListener('click', fillDemo);
  $('#saveBtn').addEventListener('click', () => { saveBox(true).catch(() => msg('저장하지 못했습니다.')); });
  $('#backBoxBtn').addEventListener('click', () => { setView('box'); $('#trBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#loadFile').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openBoxText(await f.text(), null, f.name).catch(() => msg('파일을 열지 못했습니다.')); });
  $('#newCaseBtn').addEventListener('click', newCase);
  $('#trBox').addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const fail = (m) => () => msg(m);
    const b = t.dataset.box;
    if (b === 'open') openBox().catch(fail('파일을 열지 못했습니다.'));
    else if (b === 'create') createBox().catch(fail('새 보관함을 만들지 못했습니다.'));
    else if (b === 'save') saveBox(view !== 'box' && hasCaseContent(S)).catch(fail('저장하지 못했습니다.'));
    else if (b === 'list') setView('box');
    else if (b === 'resume') { setView('report'); scrollToReport(); }
    else if (b === 'new') newCase();
    else if (t.dataset.boxTab) { boxTab = t.dataset.boxTab; renderCases(); }
    else if (t.id === 'recImportBtn') $('#recFile').click();
    else if (t.dataset.recReport) startReport(t.dataset.recReport);
    else if (t.dataset.recDel) deleteRecord(t.dataset.recDel).catch(fail('지우지 못했습니다.'));
    else if (t.dataset.caseOpen) openCase(t.dataset.caseOpen);
    else if (t.dataset.caseDel) deleteCase(t.dataset.caseDel).catch(fail('지우지 못했습니다.'));
  });
  $('#trBox').addEventListener('input', (e) => {
    if (e.target.id !== 'caseSearch') return;
    boxQuery = e.target.value; renderCases();
    const box = $('#caseSearch'); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
  });
  $('#clearBtn').addEventListener('click', () => {
    if ((dirty || boxDirty || BOX.cases.length || S.records.length) && !window.confirm('화면의 입력을 지우고 열어 둔 보관함을 닫을까요? (PC에 저장한 보관함 파일은 그대로 남습니다)')) return;
    S = blank(); dirty = false;
    BOX = emptyBox(); boxHandle = null; boxName = ''; boxSavedAt = ''; boxDirty = false; boxQuery = ''; hiRecId = '';
    resetResult(false);
    renderForm(); renderRecords();
    if (EMBED) setView('box');
    msg('모두 지웠습니다.');
  });
  // 저장하지 않은 입력이 있으면 창을 닫기 전에 한 번 묻는다
  window.addEventListener('beforeunload', (e) => { if (dirty || boxDirty) { e.preventDefault(); e.returnValue = ''; } });
  // 시험·점검용: 주민등록번호 점검 함수만 내보낸다 (입력값은 내보내지 않는다)
  window.TR_SELFTEST = { checkRrn };
}

if (typeof document !== 'undefined') init();
