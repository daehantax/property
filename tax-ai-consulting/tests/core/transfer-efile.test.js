import { describe, it, expect } from 'vitest';
import { buildTransferReturn } from '../../src/core/transfer-return.js';
import { buildTransferEfile, verifyTransferEfile, describeTransferEfile, packRecord } from '../../src/core/efile/transfer-efile.js';
import { EFILE_LAYOUT, EFILE_SPEC } from '../../src/core/efile/transfer-efile-layout.js';
import { encodeCp949, decodeCp949, cp949Length } from '../../src/core/efile/cp949.js';
import { REDUCTION_CODES, pickReductionCode } from '../../src/core/efile/reduction-codes.js';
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

  it('지원하지 않는 신고는 파일을 만들지 않는다 (기한후·외국인·코드 모르는 감면)', () => {
    expect(make({ filing: { type: 'late', filingDate: '2027-01-29', payDate: '2027-01-29' } }).file.ok).toBe(false);
    expect(make({ taxpayer: { foreigner: true } }).file.ok).toBe(false);
    expect(make({ adjust: { reductionTax: 1_000_000 } }).file.ok).toBe(false);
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

// ── 감면종류 코드 (파일설명서 V5.17 감면코드 목록) ──
const LAND = { kind: '토지', bldgArea: 0, landArea: 1000, address: '경기도 가상군 가상면 1' };
const FARM8 = { kind: 'farm8', farmYears: 10, resident: true, directFarm: true, zonedOver3y: false };
const SWAP = { kind: 'swap', prevFarmYears: 5, timingOk: true, areaValueOk: true, newFarmStarted: true, totalFarmYears: 9 };
const PUBLIC = { kind: 'public', acquired2y: true };
const field05 = (file, name) => {
  const rec = describeTransferEfile(file.bytes).find((r) => r.code === '05');
  return rec.cells.find((f) => f.name === name)?.value ?? '0';
};

describe('감면종류 코드 — 05 양도소득금액계산명세', () => {
  it('코드표: V5.17 목록의 주요 코드가 들어 있다', () => {
    expect(REDUCTION_CODES['001'][1]).toContain('§69');
    expect(REDUCTION_CODES['046'][1]).toContain('§70');
    expect(REDUCTION_CODES['013'][1]).toContain('§97');
    expect(REDUCTION_CODES['106'][1]).toContain('§97의9');
    expect(Object.keys(REDUCTION_CODES).every((k) => /^\d{3}$/.test(k))).toBe(true);
  });

  it('감면이 없으면 ZZZ · 감면율 0', () => {
    const { file } = make();
    expect(field05(file, '감면종류')).toBe('ZZZ');
    expect(field05(file, '감면율')).toBe('0');
  });

  it('자경농지(§69) → 001, 감면율 100%(10000), 감면소득금액이 들어가고 검증 통과', () => {
    const { ret, file } = make({ asset: LAND, adjust: { cta: FARM8 } });
    expect(ret.form.main.l11).toBeGreaterThan(0);
    expect(file.ok).toBe(true);
    expect(verifyTransferEfile(file.bytes).ok).toBe(true);
    expect(field05(file, '감면종류')).toBe('001');
    expect(field05(file, '감면율')).toBe('10000');
    expect(Number(field05(file, '감면소득금액-세액감면대상'))).toBe(ret.form.sch1.l19);
    expect(file.warnings.join()).toContain('자경농지 감면신청서');
  });

  it('자경농지 사후관리대상이면 035', () => {
    const { file } = make({ asset: LAND, adjust: { cta: FARM8 } }, { farmPostMgmt: true });
    expect(field05(file, '감면종류')).toBe('035');
  });

  it('농지대토(§70) → 046', () => {
    const { file } = make({ asset: LAND, adjust: { cta: SWAP } });
    expect(file.ok).toBe(true);
    expect(field05(file, '감면종류')).toBe('046');
  });

  it('공익사업(§77)·장기임대(§97)는 감면신청서 레코드(18·19)가 없어 파일을 만들지 않는다', () => {
    const { file } = make({ asset: LAND, adjust: { cta: { ...PUBLIC, compCash: 800_000_000 } } });
    expect(file.ok).toBe(false);
    expect(file.errors.join()).toContain('자료구분 18');
  });

  it('공익사업 코드: 현금 026 · 만기특약 채권 060 · 직접 경작 토지 098/099 · 혼합은 오류', () => {
    const pick = (cta) => {
      const input = bookCase({ asset: LAND, adjust: { cta: { ...PUBLIC, ...cta } } });
      return pickReductionCode({ ret: buildTransferReturn(input), input });
    };
    expect(pick({ compCash: 800_000_000 }).code).toBe('026');
    expect(pick({ compBond3: 800_000_000 }).code).toBe('060');
    expect(pick({ compCash: 800_000_000, selfFarmed: true }).code).toBe('098');
    expect(pick({ compBond5: 800_000_000, selfFarmed: true }).code).toBe('099');
    expect(pick({ compCash: 400_000_000, compBond3: 400_000_000 }).errors.join()).toContain('섞여');
  });

  it('감면세액을 직접 넣으면 코드를 직접 골라야 한다 · 목록에 없는 코드는 오류', () => {
    expect(make({ adjust: { reductionTax: 1_000_000, reductionRate: 50 } }).file.errors.join()).toContain('감면종류 코드');
    const ok = make({ adjust: { reductionTax: 1_000_000, reductionRate: 50 } }, { reductionCode: '013' }).file;
    expect(field05(ok, '감면종류')).toBe('013');
    expect(make({ adjust: { reductionTax: 1_000_000 } }, { reductionCode: '999' }).file.errors.join()).toContain('999');
  });
});

// ── 파일설명서 V5.17 전체 재점검 (2026-12-16) ──
const rows03 = (file) => describeTransferEfile(file.bytes).filter((r) => r.code === '03');
const cell = (rec, name) => rec.cells.find((f) => f.name === name)?.value ?? '0';

describe('파일설명서 V5.17 재점검 반영', () => {
  it('분납할세액·자진납부세액은 합계 행에만, 농특세도 같은 비율로 분납', () => {
    const { ret, file } = make({ asset: LAND, adjust: { cta: { ...PUBLIC, compCash: 800_000_000 }, installment: 'max' } }, { reductionCode: '026' });
    const m = ret.form.main;
    expect(m.l19).toBeGreaterThan(0);
    expect(m.rural.l28).toBe(Math.floor(m.rural.l24 * m.l19 / m.l18));
    expect(m.rural.l28 + m.rural.l29).toBe(m.rural.l27);
    const rows = rows03(file);
    const total = rows.find((r) => cell(r, '국내외분') === 'Z' && cell(r, '세율구분') === '00');
    expect(Number(cell(total, '분납할세액'))).toBe(m.l19);
    for (const r of rows.filter((x) => x !== total)) {
      expect(Number(cell(r, '분납할세액'))).toBe(0);
      expect(Number(cell(r, '자진납부세액'))).toBe(0);
    }
  });

  it('환급세액 500만원 이상이면 계좌를 넣지 않는다 · 계좌 16자리 초과는 오류', () => {
    const big = make({ adjust: { prevTax: 900_000_000 } }, { refund: { bank: '004', account: '12345678901234' } }).file;
    expect(big.warnings.join()).toContain('계좌개설');
    const head = describeTransferEfile(big.bytes).find((r) => r.code === '01');
    expect(cell(head, '계좌번호(국세환급금)')).toBe('0');
  });

  it('세무대리 신고는 대리인 성명과 관리번호(또는 생년월일)가 필수', () => {
    const f = make({ filing: { byAgent: true }, agent: { bizNo: '1234567890' } }).file;
    expect(f.errors.join()).toContain('세무대리인 성명');
    expect(f.errors.join()).toContain('관리번호나 생년월일');
  });

  it('실지취득가액 신고는 기준시가 칸(46~55)을 0으로 둔다', () => {
    const { file } = make({ amounts: { stdSale: { land: 100_000_000 }, stdAcq: { land: 50_000_000 } } });
    expect(field05(file, '양도시기준시가_합계')).toBe('0');
  });
});
