import { describe, it, expect } from 'vitest';
import {
  buildTransferReturn, checkRrn, maskRrn, formatRrn, filingDeadlines, nextBusinessDay,
} from '../../src/core/transfer-return.js';
import { calcSaleIncomeTax } from '../../src/core/transfer-tax.js';

import { bookCase, SELLER } from './transfer-return.fixtures.js';

describe('buildTransferReturn — 양도소득세 신고서 (별지 제84호서식)', () => {
  it('책 189쪽 사례: 장특공 60,200,000 · 과표 367,300,000 · 산출 120,980,000 · 전자신고공제 20,000', () => {
    const r = buildTransferReturn(bookCase());
    expect(r.ok).toBe(true);
    expect(r.form.sch1.l15).toBe(430_000_000);
    expect(r.form.sch1.l16).toBe(60_200_000);          // 7년 × 2% = 14%
    expect(r.form.sch1.ltdCode).toBe('02');
    expect(r.form.main.l4).toBe(369_800_000);
    expect(r.form.main.l7).toBe(2_500_000);
    expect(r.form.main.l8).toBe(367_300_000);
    expect(r.form.main.l10).toBe(120_980_000);
    expect(r.form.main.l15).toBe(20_000);
    expect(r.form.main.l18).toBe(120_960_000);
    expect(r.form.main.rateCode).toBe('1-10');
    expect(r.form.sch1.assetCode).toBe('3');
    expect(r.local.tax).toBe(12_098_000);              // 지방소득세 10% (참고값)
    expect(Math.abs(r.engine.diff)).toBeLessThanOrEqual(2);   // 양도소득세 계산기와 같은 값
  });

  it('세무대리인이 대리 신고하면 전자신고세액공제를 적지 않는다', () => {
    const r = buildTransferReturn(bookCase({ filing: { byAgent: true }, agent: { name: '가상세무사' } }));
    expect(r.form.main.l15).toBe(0);
    expect(r.form.main.l18).toBe(120_980_000);
  });

  it('1세대1주택 고가주택: 12억 초과분만 과세 · 장특공 80% (코드 01) · 자산종류 2', () => {
    const r = buildTransferReturn(bookCase({
      asset: { acquireDate: '2016-06-03' },
      amounts: { salePrice: 2_000_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 1_000_000_000 }] },
      house: { isWvr: '1세대1주택', stayYears: 10 },
    }));
    expect(r.form.sch1.nontaxGain).toBe(600_000_000);   // 10억 × 12/20
    expect(r.form.sch1.l15).toBe(400_000_000);
    expect(r.form.sch1.l16).toBe(320_000_000);
    expect(r.form.sch1.ltdCode).toBe('01');
    expect(r.form.sch1.assetCode).toBe('2');
    expect(r.form.main.l8).toBe(77_500_000);
    expect(r.form.main.l10).toBe(12_840_000);           // 77,500,000 × 24% − 5,760,000
  });

  it('주택 1년 미만 보유: 70% (세율구분 46) · 장특공 없음', () => {
    const r = buildTransferReturn(bookCase({
      asset: { acquireDate: '2026-01-10' },
      amounts: { salePrice: 400_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 300_000_000 }] },
    }));
    expect(r.form.main.rateCode).toBe('1-46');
    expect(r.form.main.l10).toBe(68_250_000);           // 97,500,000 × 70%
    expect(r.form.sch1.l16).toBe(0);
  });

  it('조정대상지역 2주택 중과: 기본세율 + 20%p · 장특공 배제 (세율구분 47)', () => {
    const r = buildTransferReturn(bookCase({ house: { ownCount: 2, isAdj: 1 } }));
    expect(r.form.main.rateCode).toBe('1-47');
    expect(r.form.sch1.l16).toBe(0);
    expect(r.form.main.l10).toBe(230_560_000);          // 427,500,000 × 60% − 25,940,000
  });

  it('미등기 양도: 70% · 기본공제·장특공 없음 (세율구분 30)', () => {
    const r = buildTransferReturn(bookCase({
      asset: { kind: '토지', landArea: 100, bldgArea: 0, unregistered: true },
      amounts: { salePrice: 400_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 300_000_000 }] },
    }));
    expect(r.form.main.rateCode).toBe('1-30');
    expect(r.form.main.l7).toBe(0);
    expect(r.form.main.l10).toBe(70_000_000);
  });

  it('환산취득가액: 양도가 × 취득기준시가/양도기준시가 · 개산공제 3% (책 202쪽)', () => {
    const r = buildTransferReturn(bookCase({
      amounts: { salePrice: 500_000_000, acqType: 'converted', stdSale: { bldg: 400_000_000, land: 0 }, stdAcq: { bldg: 200_000_000, land: 0 }, sch3: [] },
    }));
    expect(r.form.sch1.l12).toBe(250_000_000);
    expect(r.form.sch1.l14).toBe(6_000_000);
    expect(r.form.sch1.l16).toBe(34_160_000);
    expect(r.form.main.l10).toBe(58_849_200);           // 207,340,000 × 38% − 19,940,000
    expect(r.form.sch3).toBeFalsy();
  });

  it('기한 후 신고: 무신고 20%(1~3개월 30% 감면) + 납부지연 일 0.022%', () => {
    const r = buildTransferReturn(bookCase({ filing: { type: 'late', filingDate: '2027-01-29', payDate: '2027-01-29', baseReturn: 'preliminary' } }));
    expect(r.form.main.l15).toBe(0);
    expect(r.form.main.l16.file).toBe(16_937_200);      // 120,980,000 × 20% × 70%
    expect(r.form.main.l16.pay).toBe(1_596_936);        // 120,980,000 × 60일 × 22/100,000
    expect(r.form.main.l18).toBe(120_980_000 + 16_937_200 + 1_596_936);
  });

  it('분납: 2천만원 초과면 절반까지', () => {
    const r = buildTransferReturn(bookCase({ adjust: { installment: 'max' } }));
    expect(r.form.main.installmentMax).toBe(60_480_000);
    expect(r.form.main.l19).toBe(60_480_000);
    expect(r.form.main.l20).toBe(60_480_000);
  });

  it('2022년 이전 양도분은 작성을 거부한다 (세율표가 다름)', () => {
    const r = buildTransferReturn(bookCase({ asset: { saleDate: '2022-05-01', acquireDate: '2015-01-01' } }));
    expect(r.ok).toBe(false);
    expect(r.form).toBeFalsy();
  });
});

describe('신고·납부기한', () => {
  it('예정신고: 양도일이 속한 달의 말일부터 2개월 · 확정신고: 다음 해 5월', () => {
    const d = filingDeadlines({ saleDate: '2026-09-15' });
    expect(d.preliminary).toBe('2026-11-30');
    expect(d.final).toBe('2027-05-31');
    expect(d.installmentDue).toBe('2027-02-01');        // 1.31(일) → 다음 평일
    expect(d.localDue).toBe('2027-02-01');
  });
  it('기한이 휴일이면 다음 평일', () => {
    expect(nextBusinessDay('2026-05-31')).toBe('2026-06-01');   // 일요일
    expect(nextBusinessDay('2026-08-15')).toBe('2026-08-17');   // 광복절(토)
  });
});

describe('주민등록번호 처리', () => {
  it('검증번호 점검 · 가림 · 표시', () => {
    expect(checkRrn(SELLER).checksumOk).toBe(true);
    expect(checkRrn(SELLER.slice(0, 12) + ((Number(SELLER[12]) + 1) % 10)).checksumOk).toBe(false);
    expect(checkRrn('12345').ok).toBe(false);
    expect(maskRrn(SELLER)).toBe('700230-1******');
    expect(maskRrn(SELLER)).not.toContain(SELLER.slice(7));
    expect(formatRrn(SELLER)).toBe(`700230-${SELLER.slice(6)}`);
  });
});

describe('세율 경합 (§104① 후단) — 엔진 보완', () => {
  it('토지 1~2년 보유 40%보다 기본세율 세액이 크면 기본세율을 쓴다', () => {
    const r = calcSaleIncomeTax(3_000_000_000, 1_000_000_000, 1, 0, '기타', '토지');
    // 과표 1,997,500,000: 40% → 799,000,000 < 기본 45% − 65,940,000 = 832,935,000
    expect(r.transferTax).toBe(832_935_000);
  });
  it('과표가 작으면 그대로 40%', () => {
    const r = calcSaleIncomeTax(1_200_000_000, 1_000_000_000, 1, 0, '기타', '토지');
    expect(r.transferTax).toBe(79_000_000);             // 197,500,000 × 40%
  });
});
