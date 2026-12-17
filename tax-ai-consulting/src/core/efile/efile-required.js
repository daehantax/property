/**
 * 전자신고 파일에 꼭 있어야 하는 칸 — 화면의 * 표시와 「비어 있는 필수 칸」 목록에 쓴다.
 *
 * 근거: transfer-efile.js 가 파일을 만들 때 오류로 막는 칸(국세청 양도소득세 전자신고 파일설명서 V5.17의 필수 항목)
 *   01 납세자ID(주민등록번호) · 사용자ID · 작성일자 · 성명
 *   02 주소 법정동코드 · 전화번호
 *   04 양수인 주민(사업자)등록번호 · 성명
 *   05 소재지 법정동코드 · 지번 · 양도·취득일자 · 등기원인 · 토지 또는 건물 면적
 *   07 부표3 사업자등록번호·지급일자·증빙종류 (설명서가 「필수」로 표시한 구분코드에 금액이 있을 때, 실지거래가액)
 *      — 설명서 07-4: 11401·11501·12001·13101·26001~26005·27101·28001~28003·29001. 상호는 이 3개 필수 항목에 없다
 * 입력 상태(S)만 보고 판단하며 값을 밖으로 보내지 않는다.
 */
import { SCH3_ITEMS } from '../transfer-return.js';

const digits = (v) => String(v ?? '').replace(/\D/g, '');
const blank = (v) => String(v ?? '').trim() === '';
const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

/** 화면의 고정 칸 중 필수인 칸 (* 표시) */
export const EFILE_REQUIRED_FIELDS = {
  'taxpayer.name': '신고인 성명',
  'taxpayer.rrn': '신고인 주민등록번호',
  'taxpayer.phone': '신고인 전화번호',
  'filing.filingDate': '신고서 작성일',
  'asset.saleDate': '양도일',
  'asset.acquireDate': '취득일',
  'efile.userId': '홈택스 사용자 ID',
  'efile.taxpayerAddr.bjdCode': '신고인 주소 법정동코드',
  'efile.assetAddr.bjdCode': '양도자산 법정동코드',
  'efile.assetAddr.lot': '양도자산 지번',
  'efile.saleReg.cause': '양도 등기원인',
  'efile.acqReg.cause': '취득 등기원인',
};
/** 둘 중 하나만 있으면 되는 칸 */
export const EFILE_EITHER_FIELDS = { 'asset.landArea': '토지 또는 건물 총면적', 'asset.bldgArea': '토지 또는 건물 총면적' };

export const isEfileRequired = (p) => p in EFILE_REQUIRED_FIELDS || p in EFILE_EITHER_FIELDS;

/**
 * 비어 있는 필수 칸 목록
 * @param {object} S 화면 입력 상태
 * @returns {{p:string,label:string}[]} p = 칸의 경로(화면에서 그 칸으로 이동할 때 씀)
 */
export function efileMissing(S) {
  const out = [];
  const add = (p, label) => out.push({ p, label });
  for (const [p, label] of Object.entries(EFILE_REQUIRED_FIELDS)) {
    const v = get(S, p);
    if (p === 'efile.acqReg.cause' && get(S, 'efile.acqReg.purpose') === 'A1ZZAZ') continue;   // 소유권보존은 등기원인 없음
    if (p.endsWith('bjdCode')) { if (digits(v).length !== 10) add(p, `${label} 10자리`); continue; }
    if (p === 'taxpayer.rrn') { if (digits(v).length !== 13) add(p, label); continue; }
    if (p === 'efile.assetAddr.lot') { if (!/^\s*\d{1,4}(\s*-\s*\d{1,4})?\s*$/.test(String(v ?? ''))) add(p, `${label} (예: 77-6)`); continue; }
    if (blank(v)) add(p, label);
  }
  if (!(Number(get(S, 'asset.landArea')) > 0) && !(Number(get(S, 'asset.bldgArea')) > 0)) add('asset.landArea', '토지 또는 건물 총면적');
  (S.buyers || []).forEach((b, i) => {
    const n = (S.buyers.length > 1) ? ` ${i + 1}` : '';
    if (blank(b.name)) add(`buyers.${i}.name`, `양수인${n} 성명`);
    const id = digits(b.rrn);
    if (id.length !== 13 && id.length !== 10) add(`buyers.${i}.rrn`, `양수인${n} 주민등록번호(사업자번호)`);
  });
  if (S.amounts?.acqType === 'actual') {
    (S.amounts.sch3 || []).forEach((r, i) => {
      const it = SCH3_ITEMS.find((x) => x.key === r.key);
      if (!it?.need || !(Number(digits(r.amount)) > 0)) return;
      if (digits(r.bizNo).length !== 10) add(`amounts.sch3.${i}.bizNo`, `부표3 「${it.label}」 사업자등록번호`);
      if (blank(r.payDate)) add(`amounts.sch3.${i}.payDate`, `부표3 「${it.label}」 지급일`);
      if (blank(r.evidence)) add(`amounts.sch3.${i}.evidence`, `부표3 「${it.label}」 증빙종류`);
    });
  }
  return out;
}
