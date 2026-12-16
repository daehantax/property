/**
 * 전자신고 파일 — 필수 칸 점검과 주소 → 법정동코드 채우기
 * 코드표는 시험용 가상 표를 쓴다(실제 코드표의 값을 시험하는 것이 아니라 읽는 방법을 시험한다).
 */
import { describe, it, expect } from 'vitest';
import { efileMissing, isEfileRequired } from '../../src/core/efile/efile-required.js';
import { buildBjdIndex, parseAddress, encodeBjdTable, decodeBjdTable } from '../../src/core/efile/bjd-address.js';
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
    amounts: { acqType: 'actual', sch3: [{ key: 'buyPrice', amount: '300000000' }, { key: 'acqLegalFee', amount: '1000000', vendor: '가상법무사', evidence: '1' }] },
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
    S.amounts.sch3[1].vendor = '';
    expect(efileMissing(S).map((m) => m.p)).toEqual([
      'efile.taxpayerAddr.bjdCode', 'efile.assetAddr.lot', 'asset.landArea', 'buyers.0.rrn', 'amounts.sch3.1.vendor']);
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
