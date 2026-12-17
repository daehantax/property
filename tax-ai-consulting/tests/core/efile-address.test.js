/**
 * 전자신고 파일 — 필수 칸 점검과 주소 → 법정동코드 채우기
 * 코드표는 시험용 가상 표를 쓴다(실제 코드표의 값을 시험하는 것이 아니라 읽는 방법을 시험한다).
 */
import { describe, it, expect } from 'vitest';
import { efileMissing, isEfileRequired } from '../../src/core/efile/efile-required.js';
import { buildBjdIndex, parseAddress, encodeBjdTable, decodeBjdTable, searchBjd, pickFromKakao } from '../../src/core/efile/bjd-address.js';
import { checkBizNo } from '../../src/core/transfer-return.js';
import { buildTransferReturn } from '../../src/core/transfer-return.js';
import { buildTransferEfile } from '../../src/core/efile/transfer-efile.js';
import { bookCase } from './transfer-return.fixtures.js';

const ROWS = [
  ['4113500000', '경기도 성남시 분당구'], ['4113510300', '경기도 성남시 분당구 정자동'], ['4113510900', '경기도 성남시 분당구 서현동'],
  ['1168000000', '서울특별시 강남구'], ['1168010300', '서울특별시 강남구 개포동'],
  ['3611000000', '세종특별자치시'], ['3611011000', '세종특별자치시 어진동'],
  ['5011025022', '제주특별자치도 제주시 한경면 고산리'],
  ['4167025021', '경기도 여주시 가남읍 태평리'], ['4182025021', '경기도 가평군 가평읍 태평리'],
  ['5113010100', '강원특별자치도 원주시 가상동'],
];
const IX = buildBjdIndex(ROWS);

describe('주소 → 법정동코드 · 지번 · 아파트 동호', () => {
  it('지번 주소: 코드·지번·아파트명·동·호', () => {
    expect(parseAddress('경기도 성남시 분당구 정자동 77-6 가상아파트 105동 1005호', IX)).toMatchObject({
      ok: true, bjdCode: '4113510300', lot: '77-6', mountain: false, aptName: '가상아파트', aptDong: '105', aptHo: '1005' });
  });
  it('시·도 줄임말, 시·도 생략, 「번지」, 동-호 붙여 쓰기', () => {
    expect(parseAddress('서울 강남구 개포동 12 가상블레스티지 301-1203', IX)).toMatchObject({ bjdCode: '1168010300', lot: '12', aptDong: '301', aptHo: '1203' });
    expect(parseAddress('성남시 분당구 서현동 123번지', IX)).toMatchObject({ bjdCode: '4113510900', lot: '123' });
    expect(parseAddress('강원도 원주시 가상동 5-1', IX)).toMatchObject({ bjdCode: '5113010100' });   // 옛 이름
  });
  it('산 지번 · 세종(시·군·구 없음) · 리 단위', () => {
    expect(parseAddress('세종시 어진동 산 12-3', IX)).toMatchObject({ bjdCode: '3611011000', lot: '12-3', mountain: true });
    expect(parseAddress('제주 제주시 한경면 고산리 1234', IX)).toMatchObject({ bjdCode: '5011025022', lot: '1234' });
  });
  it('도로명 주소: 괄호 안 동 이름으로 코드만 찾고 지번은 비운다', () => {
    const r = parseAddress('경기도 성남시 분당구 성남대로 912 (정자동)', IX);
    expect(r).toMatchObject({ ok: true, bjdCode: '4113510300', lot: '', road: true });
    expect(r.msg).toContain('지번');
    expect(parseAddress('경기도 성남시 분당구 성남대로 912', IX)).toMatchObject({ ok: false, road: true });
  });
  it('같은 이름이 여러 곳이면 고르지 않고 후보를 보여 준다', () => {
    const r = parseAddress('태평리 12', IX);
    expect(r.ok).toBe(false);
    expect(r.bjdCode).toBeUndefined();
    expect(r.candidates).toHaveLength(2);
  });
  it('시·군·구 단위 코드는 법정동코드로 쓰지 않는다', () => {
    expect(parseAddress('경기도 성남시 분당구 77-6', IX).ok).toBe(false);
  });
  it('압축 코드표 ↔ 원래 목록', () => {
    const back = decodeBjdTable(encodeBjdTable(ROWS));
    const dong = ROWS.filter(([c]) => c.slice(5) !== '00000');
    expect(new Map(back)).toEqual(new Map(dong));
  });
});

describe('전자신고 파일 필수 칸 점검', () => {
  const full = () => ({
    filing: { filingDate: '2026-12-01' },
    taxpayer: { name: '가상양도인', rrn: '7002301000005', phone: '0200000000' },
    buyers: [{ name: '가상양수인', rrn: '8001011000003' }],
    asset: { saleDate: '2026-11-20', acquireDate: '2019-06-03', landArea: '', bldgArea: '84.97' },
    amounts: { acqType: 'actual', sch3: [{ key: 'buyPrice', amount: '300000000' }, { key: 'acqLegalFee', amount: '1000000', vendor: '가상법무사', bizNo: '1234567891', payDate: '2019-06-03', evidence: '1' }] },
    efile: { userId: 'virtualuser', taxpayerAddr: { bjdCode: '1111010100' }, assetAddr: { bjdCode: '1111011900', lot: '77-6' },
      saleReg: { cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' } },
  });
  it('모두 채우면 빈 칸 없음', () => expect(efileMissing(full())).toEqual([]));
  it('비어 있는 필수 칸을 칸 경로와 함께 알려 준다', () => {
    const S = full();
    S.efile.taxpayerAddr.bjdCode = '';
    S.efile.assetAddr.lot = '칠십칠';
    S.asset.bldgArea = '';
    S.buyers[0].rrn = '';
    S.amounts.sch3[1].vendor = ''; // 상호는 필수가 아니다
    S.amounts.sch3[1].payDate = '';
    expect(efileMissing(S).map((m) => m.p)).toEqual([
      'efile.taxpayerAddr.bjdCode', 'efile.assetAddr.lot', 'asset.landArea', 'buyers.0.rrn', 'amounts.sch3.1.payDate']);
  });
  it('소유권보존은 취득 등기원인을 묻지 않고, 환산취득가액은 부표3 거래상대방을 묻지 않는다', () => {
    const S = full();
    S.efile.acqReg = { purpose: 'A1ZZAZ', cause: '' };
    S.amounts.acqType = 'converted';
    S.amounts.sch3[1].vendor = '';
    expect(efileMissing(S)).toEqual([]);
  });
  it('* 표시 대상', () => {
    expect(isEfileRequired('efile.taxpayerAddr.bjdCode')).toBe(true);
    expect(isEfileRequired('asset.bldgArea')).toBe(true);
    expect(isEfileRequired('taxpayer.email')).toBe(false);
    expect(isEfileRequired('efile.assetAddr.aptName')).toBe(false);
  });
  it('점검이 통과하는 입력은 파일 생성에서도 필수 칸 오류가 나지 않는다', () => {
    const input = bookCase({});
    const ret = buildTransferReturn(input);
    const efile = { userId: 'virtualuser', writtenDate: '2026-12-01', taxpayerAddr: { bjdCode: '1111010100', lot: '1' },
      assetAddr: { bjdCode: '1111011900', lot: '77-6' }, saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' } };
    const S = { ...input, filing: { ...input.filing, filingDate: '2026-12-01' }, efile };
    expect(efileMissing(S)).toEqual([]);
    expect(buildTransferEfile({ ret, input, efile }).errors).toEqual([]);
    // 거꾸로: 신고인 법정동코드를 지우면 두 곳 모두 막는다
    const ef2 = { ...efile, taxpayerAddr: { bjdCode: '' } };
    expect(efileMissing({ ...S, efile: ef2 }).map((m) => m.p)).toContain('efile.taxpayerAddr.bjdCode');
    expect(buildTransferEfile({ ret, input, efile: ef2 }).errors.join()).toContain('법정동코드');
  });
});

describe('동 이름으로 찾기 (화면 안 코드표만)', () => {
  it('낱말을 모두 포함한 법정동을 동 단위부터 보여 준다', () => {
    expect(searchBjd(IX, '정자동')).toEqual([{ code: '4113510300', name: '경기도 성남시 분당구 정자동' }]);
    expect(searchBjd(IX, '태평리').map((r) => r.code).sort()).toEqual(['4167025021', '4182025021']);
    expect(searchBjd(IX, '가평 태평리').map((r) => r.code)).toEqual(['4182025021']);
  });
  it('구 이름으로 찾으면 그 구의 동들이 나온다(구 코드는 신고에 못 쓰므로 빼고)', () => {
    expect(searchBjd(IX, '분당구').map((r) => r.code).sort()).toEqual(['4113510300', '4113510900']);
  });
  it('마지막 낱말이 동 이름 앞부분과 맞는 것이 먼저', () => {
    expect(searchBjd(IX, '고산')[0].code).toBe('5011025022');
  });
  it('한 글자나 빈 값은 찾지 않는다', () => {
    expect(searchBjd(IX, '동')).toEqual([]);
    expect(searchBjd(IX, '  ')).toEqual([]);
    expect(searchBjd(null, '정자동')).toEqual([]);
  });
});

describe('사업자등록번호 검증번호', () => {
  it('검증번호가 맞는 번호와 틀린 번호', () => {
    // 가상 번호: 앞 9자리로 검증번호를 계산해 만든다
    const make = (nine) => {
      const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
      let s = w.reduce((a, x, i) => a + x * Number(nine[i]), 0) + Math.floor((Number(nine[8]) * 5) / 10);
      return nine + ((10 - (s % 10)) % 10);
    };
    const ok = make('123456789');
    expect(checkBizNo(ok)).toEqual({ ok: true, checksumOk: true, reason: '' });
    expect(checkBizNo(`${ok.slice(0, 3)}-${ok.slice(3, 5)}-${ok.slice(5)}`).checksumOk).toBe(true);
    const bad = ok.slice(0, 9) + ((Number(ok[9]) + 1) % 10);
    expect(checkBizNo(bad).checksumOk).toBe(false);
    expect(checkBizNo('12345').ok).toBe(false);
  });
});

describe('부표3 상호는 비워도 파일이 만들어진다', () => {
  const efile = { userId: 'virtualuser', writtenDate: '2026-12-01', taxpayerAddr: { bjdCode: '1111010100', lot: '1' },
    assetAddr: { bjdCode: '1111011900', lot: '77-6' }, saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' } };
  const withFee = (row) => bookCase({ amounts: { acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 300_000_000 }, { key: 'acqLegalFee', amount: 1_000_000, ...row }] } });
  it('상호가 없으면 경고만 하고 파일을 만든다', () => {
    const input = withFee({ vendor: '', bizNo: '1234567891', payDate: '2019-06-03', evidence: '01' });
    const out = buildTransferEfile({ ret: buildTransferReturn(input), input, efile });
    expect(out.errors).toEqual([]);
    expect(out.warnings.join()).toContain('상호');
  });
  it('사업자번호·지급일·증빙이 없으면 막는다', () => {
    const input = withFee({ vendor: '가상법무사', bizNo: '', payDate: '', evidence: '' });
    const errs = buildTransferEfile({ ret: buildTransferReturn(input), input, efile }).errors.join();
    expect(errs).toContain('사업자');
    expect(errs).toContain('지급');
    expect(errs).toContain('증빙');
  });
});

describe('카카오 주소 검색 결과 → 전자신고용 주소 칸', () => {
  const base = { bcode: '4113510300', roadAddress: '경기도 성남시 분당구 가상로 166', jibunAddress: '경기도 성남시 분당구 정자동 77-6',
    buildingName: '가상아파트', apartment: 'Y', zonecode: '13529', bname: '정자동' };
  it('bcode를 그대로 쓰고 지번은 지번 주소 끝에서 읽는다', () => {
    expect(pickFromKakao(base, IX)).toMatchObject({ ok: true, bjdCode: '4113510300', bjdName: '경기도 성남시 분당구 정자동',
      lot: '77-6', mountain: false, aptName: '가상아파트', zonecode: '13529',
      address: '경기도 성남시 분당구 가상로 166 (정자동, 가상아파트)' });
  });
  it('산 지번 · 아파트가 아니면 건물명을 아파트명 칸에 넣지 않는다 · 도로명 없으면 지번 주소', () => {
    const r = pickFromKakao({ ...base, roadAddress: '', jibunAddress: '세종특별자치시 어진동 산 12-3', apartment: 'N', buildingName: '가상빌딩', bcode: '3611011000' }, IX);
    expect(r).toMatchObject({ lot: '12-3', mountain: true, aptName: '', address: '세종특별자치시 어진동 산 12-3 가상빌딩' });
  });
  it('지번 주소가 비면 자동 매핑 지번을 쓰고, 둘 다 없으면 지번을 적으라고 알린다', () => {
    expect(pickFromKakao({ ...base, jibunAddress: '', autoJibunAddress: '경기도 성남시 분당구 정자동 5' }).lot).toBe('5');
    const r = pickFromKakao({ ...base, jibunAddress: '', autoJibunAddress: '' });
    expect(r.ok).toBe(true); expect(r.lot).toBe(''); expect(r.msg).toContain('지번');
  });
  it('다른 창에서 온 값이므로 이상한 값은 받지 않는다', () => {
    expect(pickFromKakao({ ...base, bcode: '41135' }).ok).toBe(false);
    expect(pickFromKakao({ ...base, bcode: 4113510300 }).ok).toBe(false);
    expect(pickFromKakao(null).ok).toBe(false);
    expect(pickFromKakao({ ...base, zonecode: '<b>' }).zonecode).toBe('');
    expect(pickFromKakao({ ...base, roadAddress: 'x'.repeat(500) }).address.length).toBeLessThan(260);
  });
  it('채운 주소에 동·호를 덧붙여도 같은 법정동으로 다시 읽힌다', () => {
    const r = pickFromKakao(base, IX);
    expect(parseAddress(`${r.address} 105동 1005호`, IX)).toMatchObject({ ok: true, bjdCode: '4113510300', aptDong: '105', aptHo: '1005' });
  });
});
