import { describe, it, expect } from 'vitest';
import { buildTransferReturn } from '../../src/core/transfer-return.js';
import { buildTransferEfile, verifyTransferEfile, describeTransferEfile, packRecord } from '../../src/core/efile/transfer-efile.js';
import { EFILE_LAYOUT, EFILE_SPEC } from '../../src/core/efile/transfer-efile-layout.js';
import { encodeCp949, decodeCp949, cp949Length } from '../../src/core/efile/cp949.js';
import { bookCase } from './transfer-return.fixtures.js';

// 모두 가상 값 (실존 인물·주소·ID 아님)
const EF = {
  userId: 'virtualuser', writtenDate: '2026-10-20', variant: 'office',
  taxpayerAddr: { bjdCode: '1111010100', lot: '1' },
  assetAddr: { bjdCode: '1111011900', lot: '77-6', aptName: '가상아파트', aptDong: '105', aptHo: '1005' },
  saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' },
};
const make = (o = {}, ef = {}) => {
  const input = bookCase(o);
  const ret = buildTransferReturn(input);
  return { input, ret, file: buildTransferEfile({ ret, input, efile: { ...EF, ...ef } }) };
};
const LEN = { '01': 350, '02': 400, '03': 450, '04': 150, '05': 700, '07': 200 };

describe('전자신고 파일 레이아웃 (국세청 파일설명서 V5.17)', () => {
  it('레코드별 항목 길이의 합이 레코드 길이와 같다', () => {
    expect(EFILE_SPEC.form).toBe('C116300');
    for (const [code, len] of Object.entries(LEN)) {
      const L = EFILE_LAYOUT[code];
      expect(L.length).toBe(len);
      expect(L.fields.reduce((a, f) => a + f[3], 0)).toBe(len);
    }
  });
});

describe('CP949(KS X 1001) 인코딩', () => {
  it('한글 2바이트 · 영문 1바이트 · 왕복 변환', () => {
    expect([...encodeCp949('가A')]).toEqual([0xb0, 0xa1, 0x41]);
    expect(cp949Length('가상아파트 1')).toBe(12);
    expect(decodeCp949(encodeCp949('한글 ABC 123'))).toBe('한글 ABC 123');
  });
  it('한자·완성형 밖 글자는 오류', () => {
    expect(() => encodeCp949('金')).toThrow();
    expect(() => encodeCp949('😀')).toThrow();
  });
});

describe('buildTransferEfile — 홈택스 변환신고 파일', () => {
  it('책 189쪽 사례: 파일명·레코드 길이·CRLF·자체 검증 통과', () => {
    const { file, ret, input } = make();
    expect(file.ok).toBe(true);
    expect(file.errors).toEqual([]);
    expect(file.fileName).toBe('20261020C116300.01');
    expect(file.lines.map((l) => l.code)).toEqual(['01', '02', '03', '03', '03', '03', '04', '05', '07', '07']);
    for (const l of file.lines) expect(l.length).toBe(LEN[l.code]);
    expect(file.bytes.length).toBe(file.lines.reduce((a, l) => a + l.length + 2, 0));
    expect([...file.bytes.slice(-2)]).toEqual([0x0d, 0x0a]);
    const v = verifyTransferEfile(file.bytes, {
      fileName: file.fileName,
      expect: { taxBase: ret.form.main.l8, computedTax: ret.form.main.l10, payable: ret.form.main.l18, rrn: input.taxpayer.rrn },
    });
    expect(v).toMatchObject({ ok: true, errors: [] });
  });

  it('파일 안의 금액이 신고서와 같다 (검증기가 다른 값을 잡아낸다)', () => {
    const { file } = make();
    const v = verifyTransferEfile(file.bytes, { expect: { taxBase: 1, computedTax: 120_980_000 } });
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('과세표준');
  });

  it('깨진 파일(잘린 파일)은 검증에서 걸린다', () => {
    const { file } = make();
    expect(verifyTransferEfile(file.bytes.slice(0, file.bytes.length - 3)).ok).toBe(false);
    expect(verifyTransferEfile(file.bytes, { fileName: '양도세.01' }).ok).toBe(false);
  });

  it('대체 줄 구성(spec)도 검증을 통과한다', () => {
    const { file } = make({}, { variant: 'spec' });
    expect(file.ok).toBe(true);
    expect(file.lines.filter((l) => l.code === '03').length).toBe(3);
    expect(verifyTransferEfile(file.bytes).ok).toBe(true);
  });

  it('미리보기는 주민등록번호를 가린다', () => {
    const { file, input } = make();
    const text = JSON.stringify(describeTransferEfile(file.bytes));
    expect(text).toContain('700230-1******');
    expect(text).not.toContain(input.taxpayer.rrn);
    expect(text).not.toContain(input.buyers[0].rrn);
  });

  it('지원하지 않는 신고는 파일을 만들지 않는다 (기한후·외국인·감면)', () => {
    expect(make({ filing: { type: 'late', filingDate: '2027-01-29', payDate: '2027-01-29' } }).file.ok).toBe(false);
    expect(make({ taxpayer: { foreigner: true } }).file.ok).toBe(false);
    expect(make({ adjust: { reductionTax: 1_000_000 } }).file.ok).toBe(false);
  });

  it('분양권·입주권: 자산종류 24·25 로 파일 생성(견본 미대조 경고) · 청산금 수령 건은 거부', () => {
    const p = make({ asset: { kind: '분양권', acquireDate: '2024-06-03', bldgArea: 0 }, amounts: { salePrice: 600_000_000, sch3: [{ key: 'buyPrice', amount: 400_000_000 }] } });
    expect(p.file.ok).toBe(true);
    expect(p.file.warnings.join()).toContain('견본');
    expect(verifyTransferEfile(p.file.bytes).ok).toBe(true);
    expect(JSON.stringify(describeTransferEfile(p.file.bytes))).toContain('"value":"25"');
    const right = { memberType: 'original', approvalDate: '2022-03-10', appraisal: 900_000_000 };
    const o = { asset: { kind: '입주권', acquireDate: '2010-05-01' }, amounts: { salePrice: 1_400_000_000, sch3: [{ key: 'buyPrice', amount: 400_000_000 }] } };
    const paid = make({ ...o, right: { ...right, settle: 'paid', settleAmount: 100_000_000 } });
    expect(paid.file.ok).toBe(true);
    expect(verifyTransferEfile(paid.file.bytes, { expect: { computedTax: paid.ret.form.main.l10 } }).ok).toBe(true);
    expect(make({ ...o, right: { ...right, settle: 'received', settleAmount: 100_000_000 } }).file.ok).toBe(false);
  });

  it('필수 값이 없거나 형식이 틀리면 이유를 알려 준다', () => {
    expect(make({}, { userId: '' }).file.errors.join()).toContain('홈택스 사용자 ID');
    expect(make({}, { assetAddr: { bjdCode: '123', lot: '1' } }).file.errors.join()).toContain('법정동코드');
    expect(make({ taxpayer: { name: '金가상' } }).file.ok).toBe(false);
  });

  it('packRecord: 문자는 왼쪽 정렬·공백, 숫자는 오른쪽 정렬·0 채움, 넘치면 오류', () => {
    const errors = [];
    const [, name, type, len] = EFILE_LAYOUT['01'].fields.find((f) => f[2] === 'C' && f[3] >= 6 && f[0] > 2);
    const rec = packRecord('01', { 자료구분: '01', 서식코드: 'C116300', [name]: '가A' }, errors);
    expect(rec.length).toBe(350);
    expect(type).toBe('C');
    expect(decodeCp949(rec.slice(0, 9))).toBe('01C116300');
    const start = EFILE_LAYOUT['01'].fields.filter((f) => f[0] < EFILE_LAYOUT['01'].fields.find((x) => x[1] === name)[0]).reduce((a, f) => a + f[3], 0);
    expect([...rec.slice(start, start + 4)]).toEqual([0xb0, 0xa1, 0x41, 0x20]);
    const over = [];
    packRecord('01', { [name]: '가'.repeat(len) }, over);
    expect(over.join()).toContain('길이');
    // 숫자 칸: 값이 없으면 0 으로 채운다
    const before = EFILE_LAYOUT['03'].fields.filter((f) => f[0] < 5).reduce((a, f) => a + f[3], 0);
    const r3 = packRecord('03', { 양도소득금액: 123 }, []);
    expect(decodeCp949(r3.slice(before, before + 13))).toBe('0000000000123');
    expect(decodeCp949(r3.slice(before + 13, before + 26))).toBe('0000000000000');
  });
});
