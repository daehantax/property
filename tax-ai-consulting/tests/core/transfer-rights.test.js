/**
 * 분양권·조합원입주권과 단기 양도 세율 — 계산 엔진 · 신고서(별지 제84호서식) · 전자신고 파일이 서로 맞는지
 *
 * 세율·코드 근거: 소득세법 §104①·§95②, 별지 제84호서식(2025.3.21 개정) 작성방법의 세율구분·자산종류 코드표
 *   - 세율구분: 46 = 1년 미만 주택·입주권·분양권 70% · 39 = 1~2년 주택·입주권 60% · 23 = 1년 이상 분양권 60%
 *               20 = 1년 미만 토지·건물 50% · 15 = 1~2년 토지·건물 40% · 36/35 = 비사업용 토지 50%/40%
 *   - 자산종류: 24 = 조합원입주권 · 25 = 분양권
 * 모든 값은 가상 값이다.
 */
import { describe, it, expect } from 'vitest';
import { buildTransferReturn, rateCodeOf, ASSET_CODES } from '../../src/core/transfer-return.js';
import { calcSaleIncomeTax, calcSaleIncomeTaxDetailed, deductRates } from '../../src/core/transfer-tax.js';
import { calcRedevTransferTax } from '../../src/core/redev-transfer-tax.js';
import { buildTransferEfile, verifyTransferEfile, describeTransferEfile } from '../../src/core/efile/transfer-efile.js';
import { createRecord, sanitizeRecord, recordToReturnPatch, redevInputToCalc } from '../../src/core/transfer-record.js';
import { bookCase } from './transfer-return.fixtures.js';

const EF = {
  userId: 'virtualuser', writtenDate: '2026-12-01', variant: 'office',
  taxpayerAddr: { bjdCode: '1111010100', lot: '1' },
  assetAddr: { bjdCode: '1111011900', lot: '77-6', aptName: '가상아파트', aptDong: '105', aptHo: '1005' },
  saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' },
};
const SALE = '2026-11-20';
const LT1 = '2026-03-01';   // 보유 1년 미만
const LT2 = '2025-03-01';   // 1년 이상 2년 미만
const GT2 = '2022-03-01';   // 2년 이상
const mk = (kind, acquireDate, o = {}) => buildTransferReturn(bookCase({
  asset: { kind, acquireDate, saleDate: SALE, ...o.asset },
  amounts: { salePrice: 800_000_000, acqType: 'actual',
    sch3: [{ key: 'buyPrice', amount: 500_000_000 }, { key: 'acqTax', amount: 10_000_000 }], ...o.amounts },
  house: { isWvr: '기타', ownCount: 1, isAdj: 0, ...o.house },
}));
// 과세표준 = 8억 − 5.1억 − 250만 = 287,500,000
const BASE = 287_500_000;

describe('단기 양도 세율 — 자산별로 신고서 세율구분·세액이 맞게 이어진다', () => {
  const cases = [
    ['주택', LT1, '46', 0.70], ['주택', LT2, '39', 0.60],
    ['분양권', LT1, '46', 0.70], ['분양권', LT2, '23', 0.60], ['분양권', GT2, '23', 0.60],
    ['토지', LT1, '20', 0.50], ['토지', LT2, '15', 0.40],
    ['건물', LT1, '20', 0.50], ['건물', LT2, '15', 0.40],
    ['비사업토지', LT1, '36', 0.50], ['비사업토지', LT2, '35', 0.40],
  ];
  for (const [kind, acq, code, rate] of cases) {
    it(`${kind} · ${acq} 취득 → 세율구분 1-${code}, ${rate * 100}%`, () => {
      const r = mk(kind, acq);
      expect(r.ok).toBe(true);
      expect(r.form.sch1.rateCode).toBe(`1-${code}`);
      expect(r.form.main.l8).toBe(BASE);
      // 비사업용 토지 1~2년은 40%와 (기본세율 + 10%p) 중 큰 세액(§104①·⑦) — 이 금액에선 기본세율 + 10%p가 크다
      const want = kind === '비사업토지' && acq === LT2 ? Math.floor(BASE * 0.48) - 19_940_000 : Math.floor(BASE * rate);
      expect(r.form.main.l10).toBe(want);
      expect(r.engine.diff).toBe(0);   // 계산 엔진과 신고서가 같은 세액
    });
  }

  it('분양권은 2년이 넘어도 60% 단일세율이고 장기보유특별공제가 없다', () => {
    const r = mk('분양권', '2019-01-10');
    expect(r.form.sch1.rateCode).toBe('1-23');
    expect(r.form.sch1.l16).toBe(0);
    expect(r.form.sch1.ltdCode).toBe('03');
    expect(r.form.sch1.assetCode).toBe(ASSET_CODES.분양권);
    expect(r.form.main.l10).toBe(Math.floor(BASE * 0.6));
    expect(deductRates('기타', 7, 0, 0, '분양권')).toEqual({ holdDeductRate: 0, stayDeductRate: 0, deductCap: 0 });
  });

  it('분양권은 미등기 표시를 해도 70% 미등기 세율을 쓰지 않는다', () => {
    const r = mk('분양권', LT2, { asset: { unregistered: true } });
    expect(r.form.sch1.rateCode).toBe('1-23');
    expect(r.checks.some((c) => c.field === 'unregistered')).toBe(true);
  });

  it('주택 2년 이상은 기본세율, 토지 1~2년에 과세표준이 크면 기본세율 세액이 더 크다(§104① 후단)', () => {
    expect(mk('주택', GT2).form.sch1.rateCode).toBe('1-10');
    const big = mk('토지', LT2, { amounts: { salePrice: 3_000_000_000 } });
    expect(big.form.sch1.rateCode).toBe('1-15');
    expect(big.form.main.rate).toBe(0.45);
    expect(big.engine.diff).toBe(0);
  });

  it('계산기 엔진(calcSaleIncomeTaxDetailed)도 분양권 세율을 같이 쓴다', () => {
    const p = { salePrice: 800_000_000, acquirePrice: 510_000_000, saleDate: SALE };
    expect(calcSaleIncomeTaxDetailed({ ...p, assetType: '분양권', acquireDate: LT1 }).transferTax).toBe(Math.floor(BASE * 0.7));
    expect(calcSaleIncomeTaxDetailed({ ...p, assetType: '분양권', acquireDate: GT2 }).transferTax).toBe(Math.floor(BASE * 0.6));
    expect(calcSaleIncomeTax(800_000_000, 510_000_000, 1, 0, '기타', '입주권').transferTax).toBe(Math.floor(BASE * 0.6));
  });

  it('rateCodeOf — 입주권은 주택과 같은 단기 코드', () => {
    expect(rateCodeOf({ kind: '입주권', holdYears: 0 })).toBe('46');
    expect(rateCodeOf({ kind: '입주권', holdYears: 1 })).toBe('39');
    expect(rateCodeOf({ kind: '입주권', holdYears: 5 })).toBe('10');
  });
});

describe('조합원입주권 — 관리처분계획인가 전·후로 나눠 신고서를 만든다', () => {
  const redevBase = { memberType: 'original', approvalDate: '2023-05-01', appraisal: 600_000_000 };
  const inway = (redev, acq = '2015-03-01', o = {}) => mk('입주권', acq, { amounts: { redev, ...o.amounts }, ...o });
  const sameAs = (ret, input) => {
    const r = calcRedevTransferTax({ mode: 'inway', saleDate: SALE, salePrice: 800_000_000, acquireDate: '2015-03-01', acquirePrice: 510_000_000, houseStatus: 'two', ...input });
    expect(ret.form.main.l10).toBe(r.transferTax);
    return r;
  };

  it('원조합원 · 청산금 없음: 장기보유특별공제는 인가 전 차익(평가액 − 취득가액)에만', () => {
    const r = inway(redevBase);
    expect(r.ok).toBe(true);
    const s = r.form.sch1;
    expect(s.assetCode).toBe('24');
    expect(s.rateCode).toBe('1-10');
    expect(s.totalGain).toBe(290_000_000);
    // 인가 전 차익 9천만 × 표1 16%(2015.3.1~2023.5.1, 만 8년)
    expect(s.l16).toBe(14_400_000);
    expect(s.ltdCode).toBe('02');
    expect(s.l11 - s.l12 - s.l14).toBe(s.totalGain);
    sameAs(r, redevBase);
  });

  it('원조합원 · 청산금 납부: 납부한 청산금은 부표1 취득가액에 더한다', () => {
    const rd = { ...redevBase, settle: 'paid', settleAmount: 100_000_000 };
    const r = inway(rd);
    expect(r.form.sch1.l12).toBe(610_000_000);
    expect(r.form.sch1.totalGain).toBe(190_000_000);
    sameAs(r, rd);
  });

  it('원조합원 · 청산금 수령: 취득가액을 (평가액 − 청산금) ÷ 평가액으로 안분하고 경고', () => {
    const rd = { ...redevBase, settle: 'received', settleAmount: 100_000_000 };
    const r = inway(rd);
    expect(r.ok).toBe(true);
    expect(r.form.sch1.l12).toBe(Math.floor((510_000_000 * 5) / 6));
    expect(r.form.sch1.l11 - r.form.sch1.l12 - r.form.sch1.l14).toBe(r.form.sch1.totalGain);
    expect(r.checks.some((c) => c.level === 'warn' && /안분/.test(c.msg))).toBe(true);
    sameAs(r, rd);
  });

  it('원조합원 · §89①4 비과세 요건 충족(12억 이하): 과세 양도차익 0', () => {
    const r = inway({ ...redevBase, houseStatus: 'single', livePrevYears: 3 });
    expect(r.form.sch1.l15).toBe(0);
    expect(r.form.sch1.nontaxGain).toBe(r.form.sch1.totalGain);
    expect(r.form.main.l10).toBe(0);
  });

  it('승계조합원: 장기보유특별공제 없음, 입주권 취득일부터 단기세율 (1년 미만 70% · 1~2년 60%)', () => {
    const a = inway({ memberType: 'successor' }, LT1);
    expect(a.form.sch1.rateCode).toBe('1-46');
    expect(a.form.sch1.l16).toBe(0);
    expect(a.form.main.l10).toBe(Math.floor(BASE * 0.7));
    const b = inway({ memberType: 'successor', settle: 'paid', settleAmount: 50_000_000 }, LT2);
    expect(b.form.sch1.rateCode).toBe('1-39');
    expect(b.form.sch1.l12).toBe(560_000_000);
    expect(b.engine.diff).toBe(0);
  });

  it('원조합원인데 인가일·평가액이 없으면 오류', () => {
    const r = inway({ memberType: 'original' });
    expect(r.ok).toBe(false);
    expect(r.checks.filter((c) => c.level === 'error').map((c) => c.msg).join()).toContain('관리처분계획인가일');
  });

  it('실지거래가액이 아니면 오류', () => {
    const r = inway(redevBase, '2015-03-01', { amounts: { acqType: 'converted', stdSale: { bldg: 1, land: 1 }, stdAcq: { bldg: 1, land: 1 } } });
    expect(r.ok).toBe(false);
  });
});

describe('전자신고 파일 — 분양권·입주권의 세율구분·자산종류 코드', () => {
  const efile = (ret, input) => buildTransferEfile({ ret, input, efile: EF });
  for (const [kind, acq, redev, code, asset] of [
    ['분양권', LT2, null, '23', '25'],
    ['분양권', LT1, null, '46', '25'],
    ['입주권', '2015-03-01', { memberType: 'original', approvalDate: '2023-05-01', appraisal: 600_000_000 }, '10', '24'],
  ]) {
    it(`${kind} ${acq}: 05 레코드 세율구분 ${code} · 자산종류 ${asset}, 자체 검증 통과`, () => {
      const input = bookCase({
        asset: { kind, acquireDate: acq, saleDate: SALE },
        amounts: { salePrice: 800_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 500_000_000 }, { key: 'acqTax', amount: 10_000_000 }], ...(redev ? { redev } : {}) },
      });
      const ret = buildTransferReturn(input);
      expect(ret.ok).toBe(true);
      const f = efile(ret, input);
      expect(f.errors).toEqual([]);
      const rec05 = describeTransferEfile(f.bytes).find((x) => x.code === '05');
      const cell = (name) => rec05.cells.find((c) => c.name === name)?.value;
      expect(cell('세율구분')).toBe(code);
      expect(cell('자산의종류')).toBe(asset);
      const v = verifyTransferEfile(f.bytes, { expect: { taxBase: ret.form.main.l8, computedTax: ret.form.main.l10, payable: ret.form.main.l18 } });
      expect(v.errors).toEqual([]);
    });
  }
});

describe('계산 기록 — 분양권·입주권도 신고서로 넘어간다', () => {
  it('분양권 기록: 미등기는 0으로, 비과세 판정값은 기타로', () => {
    const rec = sanitizeRecord(createRecord({ assetType: '분양권', unregistered: 1, isWvr: '1세대1주택', saleDate: SALE, acqDate: LT2, marketPrice: 8e8, basePrice: 5e8 }, { transferTax: 1 }));
    expect(rec.calc.assetType).toBe('분양권');
    expect(rec.calc.unregistered).toBe(0);
    expect(rec.calc.isWvr).toBe('기타');
    expect(recordToReturnPatch(rec).house).toBeNull();
  });

  it('재개발·재건축 계산기(입주권) 입력 → 기록 → 신고서 세액이 계산기와 같다', () => {
    const p = {
      mode: 'inway', memberType: 'original', settle: 'paid', settleAmount: 50_000_000,
      acquireDate: '2012-04-10', approvalDate: '2022-06-30', saleDate: SALE,
      salePrice: 1_100_000_000, appraisal: 700_000_000, acquirePrice: 400_000_000,
      expenses: { acqTax: 8_000_000, legalFee: 1_000_000, capexPre: 5_000_000, capexPost: 7_000_000, saleBrokerFee: 4_000_000, filingFee: 1_000_000 },
      houseStatus: 'two', livePrevYears: 0,
    };
    const calc = calcRedevTransferTax(p);
    const rec = sanitizeRecord(JSON.parse(JSON.stringify(createRecord(redevInputToCalc(p), calc))));
    expect(rec.calc.assetType).toBe('입주권');
    expect(rec.calc.redev).toMatchObject({ memberType: 'original', approvalDate: '2022-06-30', appraisal: 700_000_000, postExpense: 7_000_000 });
    expect(JSON.stringify(rec)).not.toMatch(/rrn|name|address/);
    const patch = recordToReturnPatch(rec);
    const ret = buildTransferReturn(bookCase({ asset: patch.asset, amounts: patch.amounts }));
    expect(ret.ok).toBe(true);
    expect(ret.form.main.l10).toBe(calc.transferTax);
    expect(ret.form.sch1.l16).toBe(calc.ltdTotal);
  });
});
