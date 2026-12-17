/**
 * 양도소득세 전자신고 변환파일(.01) 생성기
 *
 * 홈택스 「세금신고 → 양도소득세 → 파일 변환신고(회계프로그램)」에 올리는 고정길이 파일을 만든다.
 * 파일을 올린 뒤 홈택스가 「형식검증 → 내용검증」을 하고, 「제출」은 사람이 직접 누른다.
 *
 * 만드는 범위: 국내 토지·건물 1건의 예정신고·확정신고 정기분, 내국인 거주자.
 *   감면은 조특법 §69 자경농지(001·035)·§70 농지대토(046) 세액감면과 감면종류 코드를 직접 지정한 경우만 (reduction-codes.js).
 *   (수정신고·기한 후 신고·외국인·비거주자, 감면신청서 레코드가 필요한 §77·§97 감면은 홈택스 화면 입력으로 안내한다)
 *
 * 레코드: 01 HEADER(350) · 02 기본사항(400) · 03 세율별내역(450) · 04 양수인(150)
 *         · 05 양도소득금액계산명세(700) · 07 취득가액 및 필요경비 상세(200)
 *
 * 03 레코드의 줄 구성은 두 가지 방식을 지원한다 (variant):
 *   - 'office' (기본): 세율구분 행 → 국내분 소계(1·00) → 합계(Z·00) → 지방소득세 행(Z·98).
 *       실제 신고에 쓰이는 세무사무소 프로그램이 만든 견본 파일의 구성 그대로다.
 *   - 'spec': 국내분 소계(1·00) → 세율구분 행 → 합계(Z·00). 파일설명서 본문만 읽고 정한 구성.
 *   어느 쪽이든 홈택스 형식검증을 통과해야 제출할 수 있으므로, 한쪽이 오류면 다른 쪽으로 다시 만든다.
 */

import { EFILE_LAYOUT, EFILE_SPEC } from './transfer-efile-layout.js';
import { encodeCp949, decodeCp949, normalizeForEfile } from './cp949.js';
import { pickReductionCode } from './reduction-codes.js';

const digits = (s) => String(s ?? '').replace(/\D/g, '');
const ymd = (isoDate) => String(isoDate || '').replace(/-/g, '');

/** 등기목적 (05-18·21) */
export const REG_PURPOSES = { A1ZZCZ: '소유권이전', A1ZZAZ: '소유권보존 (신축 등 — 등기원인은 적지 않음)' };
/** 등기원인 (05-19·22) — 자주 쓰는 것만. 등기사항증명서의 「등기원인」과 같은 것을 고른다 */
export const REG_CAUSES = {
  '0055': '매매', '0090': '상속', '0205': '협의분할로 인한 재산상속', '0206': '협의분할에 의한 상속', '0155': '증여',
  '0133': '유증', '0143': '재산분할', '0028': '교환', '0183': '수용', '0020': '공공용지의 협의 취득',
  '0021': '공매', '0015': '경락', '0336': '임의경매로 인한 매각', '0337': '강제경매로 인한 매각',
  '0302': '임의경매로 인한 낙찰', '0303': '강제경매로 인한 낙찰', '0204': '현물출자', '0115': '신탁', 9999: '기타',
};
/** 양수인과 양도인의 관계 (04-11) — 자주 쓰는 것만 */
export const BUYER_RELATIONS = {
  ZA: '타인 (무관계)', '02': '처', '07': '남편', '03': '부', '04': '모', '05': '자(자녀)', '06': '자부(며느리)', '08': '사위',
  20: '형', 22: '제(남동생)', 30: '누이', 49: '언니', 48: '오빠', AC: '누나', 40: '손(손자녀)', 50: '조부', 51: '조모',
  38: '조카', 98: '친척', YB: '특수관계법인', ZB: '기타',
};
/** 국세환급금 은행코드 (01-15) */
export const REFUND_BANKS = {
  '004': '국민은행', '088': '신한은행', '020': '우리은행', '081': '하나은행', '011': '농협은행', '012': '지역농·축협',
  '003': '기업은행', '002': '산업은행', '007': '수협', '023': 'SC제일은행', '027': '한국씨티은행', '031': '대구은행(iM뱅크)',
  '032': '부산은행', '034': '광주은행', '035': '제주은행', '037': '전북은행', '039': '경남은행', '045': '새마을금고',
  '048': '신협', '050': '상호저축은행', '071': '우체국',
};

/**
 * 한 레코드를 고정길이 바이트로 만든다.
 * @param {string} code 자료구분
 * @param {object} values 칸 이름 → 값 (없는 칸은 문자 공백·수치 0)
 * @param {string[]} errors 오류 문장을 여기에 쌓는다 (인적사항 값은 문장에 싣지 않는다)
 */
export function packRecord(code, values, errors) {
  const rec = EFILE_LAYOUT[code];
  const out = new Uint8Array(rec.length);
  let p = 0;
  for (const [no, name, type, len, dec, notnull] of rec.fields) {
    let v = values[name];
    let bytes;
    if (type === 'N') {
      const n = Number(v ?? 0);
      if (!Number.isFinite(n)) { errors.push(`${code}-${no} ${name}: 숫자가 아닙니다.`); v = 0; }
      const scaled = Math.round((Number.isFinite(n) ? n : 0) * 10 ** dec);
      const neg = scaled < 0;
      const body = String(Math.abs(scaled));
      const width = neg ? len - 1 : len;
      if (body.length > width) errors.push(`${code}-${no} ${name}: 자릿수(${len})를 넘습니다.`);
      const s = (neg ? '-' : '') + body.slice(-width).padStart(width, '0');
      bytes = encodeCp949(s);
    } else {
      const s = normalizeForEfile(v);
      try { bytes = encodeCp949(s); } catch (e) { errors.push(`${code}-${no} ${name}: ${e.message}`); bytes = new Uint8Array(0); }
      if (bytes.length > len) { errors.push(`${code}-${no} ${name}: 길이(${len}바이트 — 한글은 글자당 2바이트)를 넘습니다.`); bytes = bytes.slice(0, 0); }
      if (notnull && bytes.length === 0 && name !== '자료구분') errors.push(`${code}-${no} ${name}: 반드시 있어야 하는 값이 비었습니다.`);
    }
    if (type === 'C') { out.fill(0x20, p, p + len); out.set(bytes, p); } else { out.set(bytes, p); }
    p += len;
  }
  return out;
}

/** 지번(본번·부번) 문자열을 나눈다: '77-6' → ['77','6'] */
function splitLot(s) {
  const m = String(s || '').trim().match(/^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/);
  return m ? [m[1], m[2] || ''] : null;
}

function addrFields(prefix, a, errors, label, required) {
  const code = digits(a?.bjdCode);
  if (code.length !== 10) errors.push(`${label} 법정동코드는 10자리 숫자입니다.`);
  const lot = splitLot(a?.lot);
  if (!lot && (required || String(a?.lot || '').trim())) errors.push(`${label} 지번은 「본번-부번」 숫자로 적습니다(예: 77-6).`);
  return {
    [`${prefix}_법정동코드`]: code,
    [`${prefix}_특수지코드`]: a?.mountain ? '1' : '0',
    [`${prefix}_번지`]: lot ? lot[0] : '',
    [`${prefix}_호`]: lot ? (lot[1] || '0') : '',   // 호가 없으면 0 (파일설명서 02-6·05)
    [`${prefix}_아파트명`]: a?.aptName || '',
    [`${prefix}_아파트동`]: a?.aptDong || '',
    [`${prefix}_아파트호`]: a?.aptHo || '',
  };
}

/**
 * 전자신고 파일 만들기
 * @param {object} p
 * @param {object} p.ret    buildTransferReturn() 결과 (ok 여야 한다)
 * @param {object} p.input  buildTransferReturn() 에 넣은 입력 (인적사항)
 * @param {object} p.efile  파일에만 필요한 값
 *   { userId, writtenDate, variant, taxpayerAddr:{bjdCode,lot,mountain,aptName,aptDong,aptHo},
 *     assetAddr:{...}, saleReg:{purpose,cause}, acqReg:{purpose,cause}, stdKind:'house'|'general'|'officetel',
 *     refund:{bank,account}, programCode }
 * @returns {{ ok:boolean, errors:string[], warnings:string[], fileName?:string, bytes?:Uint8Array, lines?:Array }}
 */
export function buildTransferEfile({ ret, input, efile }) {
  const errors = [];
  const warnings = [];
  const ef = efile || {};
  if (!ret?.ok || !ret.form) return { ok: false, errors: ['신고서 계산에 오류가 있어 파일을 만들 수 없습니다. 먼저 「점검 결과」의 오류를 고치세요.'], warnings };
  const { form } = ret;
  const m = form.main, s1 = form.sch1;
  const tp = input.taxpayer || {};
  const filing = input.filing || {};
  const adj = input.adjust || {};
  const variant = ef.variant === 'spec' ? 'spec' : 'office';

  // ── 만들 수 없는 경우 ──
  if (form.filingType !== 'preliminary' && form.filingType !== 'final') {
    errors.push('수정신고·기한 후 신고는 변환파일로 만들지 않습니다. 「홈택스 입력 순서표」대로 홈택스 화면에 직접 입력하세요.');
  }
  if (tp.foreigner || tp.nonResident) errors.push('외국인·비거주자 신고는 변환파일로 만들지 않습니다(국가코드·거주지국 처리 미확인). 홈택스 화면에 직접 입력하세요.');
  const red = pickReductionCode({ ret, input, code: ef.reductionCode, farmPostMgmt: ef.farmPostMgmt });
  errors.push(...red.errors);
  warnings.push(...red.warnings);
  if (m.l12 > 0 || m.l13 > 0 || m.l14 > 0) errors.push('외국납부·원천징수·연금계좌 세액공제가 있는 신고는 홈택스 화면에 직접 입력하세요.');
  if (m.l16.total > 0) warnings.push('가산세가 있는 신고입니다. 홈택스 내용검증에서 가산세 금액이 맞는지 다시 확인하세요.');

  const written = /^\d{4}-\d{2}-\d{2}$/.test(ef.writtenDate || '') ? ef.writtenDate : '';
  if (!written) errors.push('작성일자를 입력하세요.');
  const userId = String(ef.userId || '').trim();
  if (!userId) errors.push('홈택스 사용자 ID를 입력하세요(파일을 올릴 때 로그인하는 ID — 세무대리인이 대리 신고하면 세무대리인 ID).');
  const rrn = digits(tp.rrn);
  const isFinal = form.filingType === 'final';
  const agent = filing.byAgent ? (input.agent || {}) : {};

  const lines = [];   // { code, bytes }
  const push = (code, values) => lines.push({ code, bytes: packRecord(code, { 자료구분: code, 서식코드: EFILE_LAYOUT[code].form, ...values }, errors) });

  // ── 01 HEADER ──
  let refund = m.l21 > 0 ? (ef.refund || {}) : {};
  if (m.l21 >= 5_000_000) {
    // 환급세액 500만원 이상은 파일에 계좌를 적을 수 없다 (파일설명서 01-16)
    if (refund.bank || digits(refund.account)) warnings.push('환급세액이 500만원 이상이라 환급계좌를 파일에 넣지 않았습니다. 세무서에 「계좌개설(변경)신고서」를 따로 내야 합니다.');
    else warnings.push('환급세액이 500만원 이상입니다. 환급계좌는 「계좌개설(변경)신고서」로 따로 신고해야 합니다.');
    refund = {};
  } else if (m.l21 > 0 && (!refund.bank || !digits(refund.account))) warnings.push('환급세액이 있습니다. 환급받을 은행·계좌번호를 입력하지 않으면 홈택스에서 따로 입력해야 합니다.');
  if (digits(refund.account).length > 16) errors.push('환급 계좌번호는 16자리 이내여야 합니다(파일설명서 01-16).');
  push('01', {
    납세자ID: rrn,
    납세자구분: '01',
    세목코드: '22',
    신고구분코드: isFinal ? '01' : '03',
    신고유형: isFinal ? '5' : '1',
    과세기간_년월: `${form.taxYear}01`,
    신고구분상세코드: '01',
    신고서종류코드: isFinal ? 'D01' : 'D03',
    민원종류코드: 'FD001',
    사용자ID: userId,
    제출년월: ymd(written).slice(0, 6),
    성명: tp.name,
    '은행코드(국세환급금)': refund.bank || '',
    '계좌번호(국세환급금)': digits(refund.account),
    세무대리인전화번호: digits(agent.phone),
    세무대리사업자등록번호: digits(agent.bizNo),
    세무대리인관리번호: String(agent.mgmtNo || '').replace(/[^0-9A-Za-z]/g, ''),
    세무프로그램코드: ef.programCode || '9000',
    작성일자: ymd(written),
    양도일자: ymd(s1.saleDate),
    세무대리인성명: agent.name || '',
    세무대리인생년월일: digits(agent.birth).length === 8 ? digits(agent.birth) : '',
  });
  if (filing.byAgent && !digits(agent.bizNo)) warnings.push('세무대리인 대리 신고인데 세무대리인 사업자등록번호가 비었습니다.');
  if (filing.byAgent && !String(agent.name || '').trim()) errors.push('세무대리인 성명을 입력하세요(파일설명서 01-26 필수).');
  if (filing.byAgent && !String(agent.mgmtNo || '').replace(/[^0-9A-Za-z]/g, '') && digits(agent.birth).length !== 8) errors.push('세무대리인 관리번호나 생년월일(8자리) 중 하나를 입력하세요(파일설명서 01-22·27).');

  // ── 02 기본사항 ──
  const phone = digits(tp.phone);
  if (!phone) errors.push('신고인 전화번호를 입력하세요(파일의 필수 칸).');
  push('02', {
    ...addrFields('주소', ef.taxpayerAddr, errors, '신고인 주소', false),
    전화번호: phone,
    전자메일주소: tp.email || '',
    내외국인여부: 'Y',
    거주구분: 'N',
    거주지국코드: 'KR',
    거주지국명: '한국',
    국적코드: 'KR',
    // 도로명 주소(선택 칸): 도로명과 건물 본번·부번만 적는다
    도로명_도로명: ef.taxpayerAddr?.roadName || '',
    '도로명_건물번호(본번)': Number(digits(ef.taxpayerAddr?.roadMain)) || 0,
    '도로명_건물번호(부번)': Number(digits(ef.taxpayerAddr?.roadSub)) || 0,
  });

  // ── 03 세율별내역 ──
  const rateCode = s1.rateCode.split('-')[1];
  // 양도차손이면 과세표준을 음수 그대로 적는다 (파일설명서 03-8: 양도소득금액 + 기신고분 − 소득감면 − 기본공제)
  const rawBase = m.l4 + m.l5 - m.l6 - m.l7;
  const baseForFile = rawBase < 0 ? rawBase : m.l8;
  if (rawBase < 0) warnings.push('양도차손 신고라 파일의 과세표준을 음수로 적었습니다(파일설명서 03-8). 홈택스 형식검증에서 음수 표기가 오류로 나오면 알려 주세요.');
  const amounts = {
    양도소득금액: m.l4,
    '기신고,결정,경정된양도소득금액합계': m.l5,
    양도소득기본공제: m.l7,
    과세표준: baseForFile,
    산출세액: m.l10,
    감면세액: m.l11,
    외국납부세액공제: m.l12,
    원천징수세액공제: m.l13,
    '가산세-신고불성실': m.l16.file,
    '가산세-납부불성실': m.l16.pay,
    '가산세-계': m.l16.total,
    '기신고,결정,경정세액': m.l17,
    자진납부할세액: m.l18,
    농어촌특별세_소득세감면세액: m.rural.l22,
    농어촌특별세_산출세액: m.rural.l24,
    농어촌특별세_자진납부할세액: m.rural.l27,
    소득감면대상소득금액: m.l6,
    '가산세-기장불성실등': m.l16.book,
    전자신고세액공제: m.l15,
    연금계좌세액공제: m.l14,
  };
  const rateRow = { 국내외분: '1', 세율구분: rateCode, ...amounts, 세율: Math.round(m.rate * 10000) / 100 };
  const subRow = { 국내외분: '1', 세율구분: '00', ...amounts };
  // 분납할세액·자진납부세액·농특세 분납·자진납부세액은 합계 행에만 (파일설명서 03-20·21·28·29)
  const totalRow = { 국내외분: 'Z', 세율구분: '00', ...amounts, 분납할세액: m.l19, 자진납부세액: m.l20,
    농어촌특별세_분납할세액: m.rural.l28, 농어촌특별세_자진납부세액: m.rural.l29 };
  if (variant === 'office') {
    // 세무사무소 프로그램 견본의 구성: 농특세율은 세율구분 행, 주민세율(10%)은 모든 행, 주민세 금액은 합계 행
    rateRow.농어촌특별세_세율 = 20; rateRow.주민세_세율 = 10; subRow.주민세_세율 = 10;
    Object.assign(totalRow, {
      주민세_세율: 10,
      주민세_소득세자진납부할세액: Math.max(m.l18, 0),
      주민세_산출세액: Math.floor(m.l10 / 10),
      주민세_자진납부세액: Math.floor(Math.max(m.l18, 0) / 10),
    });
    push('03', rateRow); push('03', subRow); push('03', totalRow);
    push('03', { 국내외분: 'Z', 세율구분: '98', 주민세_세율: 10 });
  } else {
    // 파일설명서 본문 해석: 소계 → 세율구분 → 합계, 지방소득세 금액 칸은 0, 주민세율은 합계 행에만
    if (m.rural.l24 > 0) rateRow.농어촌특별세_세율 = 20;
    totalRow.주민세_세율 = 10;
    push('03', subRow); push('03', rateRow); push('03', totalRow);
  }

  // ── 04 양수인 ──
  const buyers = (input.buyers || []).filter((b) => String(b?.name || '').trim() || digits(b?.rrn));
  if (!buyers.length) errors.push('양수인을 한 명 이상 입력하세요(파일의 필수 레코드).');
  buyers.forEach((b, i) => {
    const id = digits(b.rrn);
    if (id.length !== 13 && id.length !== 10) errors.push(`양수인 ${i + 1}: 주민등록번호 13자리 또는 사업자등록번호 10자리를 입력하세요.`);
    const rel = BUYER_RELATIONS[b.relation] ? b.relation : (/^[0-9A-Z]{2}$/.test(b.relation || '') ? b.relation : 'ZA');
    push('04', {
      일련번호: String(i + 1).padStart(6, '0'),
      양수인_주민사업자구분: id.length === 10 ? '2' : '1',
      양수인_내외국인_구분코드: b.foreigner ? '9' : '1',
      양수인_주민등록번호: id,
      양수인_성명: b.name,
      양수인_전화번호: digits(b.phone),
      '양수인_지분(분자)': Number(b.shareNum) || 1,
      '양수인_지분(분모)': Number(b.shareDen) || 1,
      양수인_양도자와의관계: rel,
    });
  });

  // ── 05 양도소득금액계산명세 ──
  const saleReg = ef.saleReg || {}, acqReg = ef.acqReg || {};
  const salePurpose = REG_PURPOSES[saleReg.purpose] ? saleReg.purpose : 'A1ZZCZ';
  const acqPurpose = REG_PURPOSES[acqReg.purpose] ? acqReg.purpose : 'A1ZZCZ';
  const causeOf = (purpose, cause, label) => {
    if (purpose === 'A1ZZAZ') return '';                       // 소유권보존이면 등기원인을 적지 않는다
    if (!/^\d{4}$/.test(String(cause || ''))) { errors.push(`${label} 등기원인을 고르세요.`); return ''; }
    return String(cause);
  };
  const stdKind = ef.stdKind || (ret.summary.kind === '주택' ? 'house' : 'general');
  const stdCol = { house: '개별,공동주택', general: '일반건물', officetel: '오피스텔,상업용' }[stdKind] || '일반건물';
  // 환산가액이 아니면 기준시가 칸(46~55)은 0 (파일설명서 05-46~55)
  const std = s1.acqType === 'converted';
  const acqEfile = { actual: '01', comparable: '02', appraisal: '03', converted: '04' }[s1.acqType];
  const exempt = s1.isExemptHouse;
  const pc = (y) => String(Math.min(Math.max(Math.trunc(y), 0), 10)).padStart(2, '0');
  const rows07 = form.sch3 && s1.acqType === 'actual' ? form.sch3.rows : [];
  if (form.sch3 && s1.acqType !== 'actual' && s1.l14 > 0 && /단서/.test(s1.expenseBasis || '')) {
    warnings.push('환산취득가액에 「자본적 지출액 + 양도비」를 필요경비로 쓴 신고입니다(§97② 단서). 파일에는 필요경비 합계만 들어가고 항목별 명세(07)는 넣지 않았으니, 홈택스 내용검증에서 명세를 요구하면 화면에서 직접 입력하세요.');
  }
  if (s1.l12 > 9_999_999_999_999 || s1.l11 > 9_999_999_999_999) errors.push('금액이 13자리를 넘습니다.');
  push('05', {
    일련번호: '000001',
    과세구분: 'ZZ',
    '국내외분(소재지)': '1',
    세율구분: rateCode,
    자산의종류: String(s1.assetCode).padStart(2, '0'),
    ...addrFields('소재지', ef.assetAddr, errors, '양도자산 소재지', true),
    거래일자_양도일자: ymd(s1.saleDate),
    거래일자_양도등기목적: salePurpose,
    거래일자_양도등기원인: causeOf(salePurpose, saleReg.cause, '양도'),
    거래일자_취득일자: ymd(s1.acquireDate),
    거래일자_취득등기목적: acqPurpose,
    거래일자_취득등기원인: causeOf(acqPurpose, acqReg.cause, '취득'),
    거래자산면적_총면적_토지_면적: s1.landArea,
    '거래자산면적_총면적_토지_지분(분자)': s1.shareNum,
    '거래자산면적_총면적_토지_지분(분모)': s1.shareDen,
    거래자산면적_총면적_건물_면적: s1.bldgArea,
    // 건물이 없으면(토지만 양도) 건물 지분 칸은 0 으로 둔다 — 견본 파일의 관행
    '거래자산면적_총면적_건물_지분(분자)': s1.bldgArea > 0 ? s1.shareNum : 0,
    '거래자산면적_총면적_건물_지분(분모)': s1.bldgArea > 0 ? s1.shareDen : 0,
    거래자산면적_양도면적_토지_면적: s1.landSaleArea,
    거래자산면적_양도면적_건물_면적: s1.bldgSaleArea,
    거래자산면적_취득면적_토지_면적: s1.landSaleArea,
    거래자산면적_취득면적_건물_면적: s1.bldgSaleArea,
    거래금액_양도가액: s1.l11,
    거래금액_취득가액: s1.l12,
    취득가액종류: acqEfile,
    기타필요경비: s1.l14,
    양도차익_전체양도차익: s1.totalGain,
    양도차익_비과세양도차익: s1.nontaxGain,
    양도차익_과세대상양도차익: s1.l15,
    장기보유특별공제: s1.l16,
    양도소득금액: s1.l18,
    '감면소득금액-세액감면대상': red.taxIncome,
    감면종류: red.code || 'ZZZ',
    감면율: red.rate,
    '감면소득금액-소득금액감면대상': red.incomeReduction,
    [`양도시기준시가_건물_${stdCol}`]: std ? s1.stdSale.bldg : 0,
    양도시기준시가_토지: std ? s1.stdSale.land : 0,
    양도시기준시가_합계: std ? s1.stdSale.total : 0,
    [`취득시기준시가_건물_${stdCol}`]: std ? s1.stdAcq.bldg : 0,
    취득시기준시가_토지: std ? s1.stdAcq.land : 0,
    취득시기준시가_합계: std ? s1.stdAcq.total : 0,
    자동계산불러오기구분값: '1',
    소재지국: 'KR',
    소재지국명: '한국',
    필요경비신고자료일련번호: rows07.length ? 1 : 0,
    장기보유특별공제적용구분코드: s1.ltdCode,
    주택거주기간년수: s1.ltdCode === '01' ? s1.stayYears : 0,
    '1세대1주택비과세_보유기간': exempt ? pc(s1.holdYears) : 'ZZ',
    '1세대1주택_비과세_거주기간': exempt ? pc(s1.stayYears) : 'ZZ',
  });
  if (s1.landArea <= 0 && s1.bldgArea <= 0) errors.push('토지 또는 건물 면적을 입력하세요.');

  // ── 07 취득가액 및 필요경비 상세 ──
  // 구분코드 오름차순 (파일설명서 수록순서: 일련번호/구분코드/상세일련번호)
  [...rows07].sort((a, b) => a.ecode.localeCompare(b.ecode)).forEach((r, i) => {
    if (r.need) {
      // 지급금액이 있으면 사업자등록번호·지급일자·증빙종류 필수 (파일설명서 07-7~10)
      // 상호는 3개 필수 항목에 들지 않는다 — 비우면 항목 이름을 넣고 경고만 한다
      if (!r.vendor) warnings.push(`부표3 「${r.label}」: 거래상대방 상호를 비워 항목 이름을 넣었습니다. 영수증의 상호를 적어 두길 권합니다.`);
      if (digits(r.bizNo).length !== 10) errors.push(`부표3 「${r.label}」: 거래상대방 사업자등록번호 10자리를 입력하세요(파일설명서 07-7 필수).`);
      if (!r.payDate) errors.push(`부표3 「${r.label}」: 지급일을 입력하세요(파일설명서 07-8 필수).`);
      if (!r.evidence) errors.push(`부표3 「${r.label}」: 증빙종류를 고르세요.`);
    }
    lines.push({ code: '07', bytes: packRecord('07', {
      자료구분: '07', 서식코드: EFILE_LAYOUT['07'].form,
      필요경비신고자료일련번호: '000001',
      구분코드: r.ecode,
      상세일련번호: String(i + 1).padStart(6, '0'),
      // 상호 칸은 비울 수 없어(Not Null), 상호를 적지 않았으면 항목 이름을 넣는다
      상호: r.vendor || r.label.replace(/\s*[(—].*$/, '').slice(0, 20),
      사업자등록번호: r.need ? digits(r.bizNo) : '',
      지급일자: r.need ? ymd(r.payDate) : '',
      지급금액: r.amount,
      증빙종류코드: r.need ? (r.evidence || 'ZZ') : 'ZZ',
    }, errors) });
  });

  if (errors.length) return { ok: false, errors: [...new Set(errors)], warnings };

  // ── 조립: 레코드마다 CRLF (마지막에도) ──
  const total = lines.reduce((a, l) => a + l.bytes.length + 2, 0);
  const bytes = new Uint8Array(total);
  let p = 0;
  for (const l of lines) { bytes.set(l.bytes, p); p += l.bytes.length; bytes[p] = 0x0d; bytes[p + 1] = 0x0a; p += 2; }
  const fileName = `${ymd(written)}${EFILE_SPEC.form}.01`;

  const check = verifyTransferEfile(bytes, { fileName, expect: { rrn, taxBase: m.l8, computedTax: m.l10, payable: m.l18 } });
  if (!check.ok) return { ok: false, errors: check.errors.map((e) => `자체 검증 실패 — ${e}`), warnings };
  return { ok: true, errors: [], warnings: [...warnings, ...check.warnings], fileName, bytes, lines: lines.map((l) => ({ code: l.code, length: l.bytes.length })), variant, spec: EFILE_SPEC };
}

/**
 * 만든 파일을 바이트부터 다시 읽어 검증한다 (생성 코드와 따로 — 길이·순서·서식코드 표를 여기에 다시 적는다).
 * @param {Uint8Array} bytes
 * @param {{ fileName?:string, expect?:{ rrn?:string, taxBase?:number, computedTax?:number, payable?:number } }} [opt]
 */
export function verifyTransferEfile(bytes, opt = {}) {
  const errors = [], warnings = [];
  const LEN = { '01': 350, '02': 400, '03': 450, '04': 150, '05': 700, '07': 200 };
  const FORM = { '01': 'C116300', '02': 'C116300', '03': 'C116300', '04': 'C116300', '05': 'C116400', '07': 'C116600' };
  if (opt.fileName && !/^\d{8}C116300\.01$/.test(opt.fileName)) errors.push('파일명이 「작성일자(8자리)C116300.01」 꼴이 아닙니다.');
  // CRLF 로 자르기
  const recs = [];
  let start = 0;
  for (let i = 0; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) { recs.push(bytes.slice(start, i)); start = i + 2; i += 1; }
  }
  if (start !== bytes.length) errors.push('파일이 줄바꿈(CRLF)으로 끝나지 않습니다.');
  const ascii = (b, s, e) => String.fromCharCode(...b.slice(s - 1, e));
  const num = (b, s, e) => { const t = ascii(b, s, e); return /^-?\d+$/.test(t) ? Number(t) : NaN; };
  const order = [];
  for (const r of recs) {
    const code = ascii(r, 1, 2);
    order.push(code);
    if (!LEN[code]) { errors.push(`알 수 없는 레코드 ${code}`); continue; }
    if (r.length !== LEN[code]) errors.push(`${code} 레코드 길이 ${r.length} ≠ ${LEN[code]}`);
    if (ascii(r, 3, 9) !== FORM[code]) errors.push(`${code} 레코드 서식코드가 ${FORM[code]} 가 아닙니다.`);
    if (r.some((x) => x === 0x00 || x === 0x0d || x === 0x0a)) errors.push(`${code} 레코드에 쓸 수 없는 바이트가 있습니다.`);
  }
  const sorted = [...order].sort();
  if (order.join() !== sorted.join()) errors.push('레코드 순서가 01→02→03→04→05→07 이 아닙니다.');
  for (const c of ['01', '02', '03', '04', '05']) if (!order.includes(c)) errors.push(`${c} 레코드가 없습니다.`);
  if (order.filter((c) => c === '01').length !== 1 || order.filter((c) => c === '02').length !== 1) errors.push('01·02 레코드는 한 줄씩이어야 합니다.');
  if (errors.length) return { ok: false, errors, warnings };

  const r01 = recs[order.indexOf('01')];
  const r03 = recs.filter((_, i) => order[i] === '03');
  const key = (r) => ascii(r, 10, 12);
  const totalRow = r03.find((r) => key(r) === 'Z00');
  const rateRows = r03.filter((r) => key(r)[0] === '1' && key(r).slice(1) !== '00');
  if (!totalRow) errors.push('03 합계 행(Z·00)이 없습니다.');
  if (!rateRows.length) errors.push('03 세율구분 행이 없습니다.');
  if (totalRow && rateRows.length) {
    for (const [name, s, e] of [['과세표준', 52, 64], ['산출세액', 70, 82], ['자진납부할세액', 187, 199]]) {
      const sum = rateRows.reduce((a, r) => a + num(r, s, e), 0);
      if (sum !== num(totalRow, s, e)) errors.push(`03 합계 행의 ${name}이 세율구분 행의 합과 다릅니다.`);
    }
    const ex = opt.expect || {};
    if (ex.taxBase !== undefined && num(totalRow, 52, 64) !== ex.taxBase) errors.push('파일의 과세표준이 신고서와 다릅니다.');
    if (ex.computedTax !== undefined && num(totalRow, 70, 82) !== ex.computedTax) errors.push('파일의 산출세액이 신고서와 다릅니다.');
    if (ex.payable !== undefined && num(totalRow, 187, 199) !== ex.payable) errors.push('파일의 납부할 세액이 신고서와 다릅니다.');
    if (ex.rrn !== undefined && ascii(r01, 10, 22) !== ex.rrn) errors.push('파일의 납세자 번호가 신고서와 다릅니다.');
  }
  const r05 = recs.filter((_, i) => order[i] === '05');
  for (const r of r05) {
    const gain = num(r, 314, 326), nontax = num(r, 327, 339), taxable = num(r, 340, 352), ltd = num(r, 353, 365), inc = num(r, 366, 378);
    if (gain !== num(r, 260, 272) - num(r, 273, 285) - num(r, 301, 313)) errors.push('05 전체 양도차익 ≠ 양도가액 − 취득가액 − 기타필요경비');
    if (gain - nontax !== taxable) errors.push('05 과세대상 양도차익 ≠ 전체 − 비과세');
    if (taxable - ltd !== inc) errors.push('05 양도소득금액 ≠ 과세대상 양도차익 − 장기보유특별공제');
    if (!/^\d{8}$/.test(ascii(r, 114, 121)) || !/^\d{8}$/.test(ascii(r, 132, 139))) errors.push('05 양도일자·취득일자 형식 오류');
    if (!/^\d{10}$/.test(ascii(r, 23, 32))) errors.push('05 소재지 법정동코드 형식 오류');
  }
  const r07 = recs.filter((_, i) => order[i] === '07');
  if (r05.length && r07.length) {
    const acq = r07.filter((r) => ascii(r, 16, 16) === '1').reduce((a, r) => a + (ascii(r, 16, 18) === '141' ? -1 : 1) * num(r, 105, 117), 0);
    const other = r07.filter((r) => ascii(r, 16, 16) === '2').reduce((a, r) => a + num(r, 105, 117), 0);
    if (acq !== num(r05[0], 273, 285)) errors.push('07 취득가액 항목의 합이 05 취득가액과 다릅니다.');
    if (other !== num(r05[0], 301, 313)) errors.push('07 기타 필요경비 항목의 합이 05 기타필요경비와 다릅니다.');
  }
  return { ok: errors.length === 0, errors, warnings, records: order.length };
}

/** 사람이 읽을 수 있게 파일을 칸별로 푼다 (미리보기·시험용). 주민등록번호 칸은 가려서 돌려준다 */
export function describeTransferEfile(bytes) {
  const text = [];
  let start = 0;
  for (let i = 0; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) {
      const r = bytes.slice(start, i); start = i + 2; i += 1;
      const code = String.fromCharCode(r[0], r[1]);
      const rec = EFILE_LAYOUT[code];
      if (!rec) continue;
      let p = 0;
      const cells = [];
      for (const [no, name, type, len] of rec.fields) {
        let v = decodeCp949(r.slice(p, p + len)).trim(); p += len;
        if (name === '공란' || v === '' || (type === 'N' && /^0+$/.test(v))) continue;
        if (/주민등록번호|납세자ID/.test(name) && v.length === 13) v = `${v.slice(0, 6)}-${v[6]}******`;
        cells.push({ no, name, value: v });
      }
      text.push({ code, name: rec.name, length: r.length, cells });
    }
  }
  return text;
}

/** 신고서 ④의 양도·취득 원인 → 전자신고 등기원인(·등기목적) 코드. 신고서 화면이 ④를 고르면 ⑨를 맞춰 채운다 */
const SALE_CAUSE_REG = { 매매: '0055', 수용: '0183', 협의매수: '0020', 교환: '0028', 공매: '0021', 경매: '0336', 부담부증여: '0155', 기타: '9999' };
const ACQ_CAUSE_REG = { 매매: '0055', 상속: '0090', 증여: '0155', 분양: '0055', 경매: '0336', 교환: '0028', 기타: '9999' };
export function regCauseFor(side, cause) {
  if (side === 'acq' && cause === '신축') return { purpose: 'A1ZZAZ', cause: '' };
  const code = (side === 'sale' ? SALE_CAUSE_REG : ACQ_CAUSE_REG)[cause];
  return code ? { purpose: 'A1ZZCZ', cause: code } : null;
}
