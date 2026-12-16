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

  it('2027·2028년 양도분 중과는 2026.12.2 국회 통과 개정 세율(+5/+10%p, +10/+15%p)로 계산', () => {
    const at = (saleDate, ownCount) => buildTransferReturn(bookCase({
      asset: { saleDate }, filing: { filingDate: `${saleDate.slice(0, 4)}-04-20` }, house: { ownCount, isAdj: 1 },
    }));
    const r27 = at('2027-03-15', 2);
    expect(r27.form.main.rate).toBeCloseTo(0.45);
    expect(r27.form.main.l10).toBe(166_435_000);        // 427,500,000 × 45% − 25,940,000
    expect(Math.abs(r27.engine.diff)).toBeLessThanOrEqual(2);
    expect(r27.checks.some((c) => c.field === 'rateCode' && c.msg.includes('새 코드'))).toBe(true);
    expect(at('2027-03-15', 3).form.main.l10).toBe(187_810_000);   // +10%p
    expect(at('2028-03-15', 2).form.main.l10).toBe(187_810_000);   // +10%p
    expect(at('2028-03-15', 3).form.main.l10).toBe(209_185_000);   // +15%p
    expect(at('2029-03-15', 2).form.main.l10).toBe(230_560_000);   // +20%p 복귀
  });

  it('고령 1주택자 이주 감면: 요건 체크 → 감면세액 ⑪ 자동 계산 (산출세액 × 50%)', () => {
    const senior = { apply: true, age: 66, oneHouse: true, metro: true, stay2Now: true, stay5Total: true, thirdParty: true, relocate: true };
    const r = buildTransferReturn(bookCase({
      asset: { saleDate: '2027-03-15' }, filing: { filingDate: '2027-04-20' }, adjust: { senior },
    }));
    expect(r.ok).toBe(true);
    expect(r.form.main.l10).toBe(120_980_000);
    expect(r.form.main.l11).toBe(60_490_000);
    expect(r.form.sch1.reductionKind).toContain('이주');
    expect(r.form.sch1.reductionRate).toBe(50);
    expect(r.form.main.rural.l22).toBe(0);                // 농특세는 조문 확인 전이라 자동으로 매기지 않음
    expect(r.checks.some((c) => c.msg.startsWith('직접 확인'))).toBe(true);
    // 감면세액을 직접 넣으면 그 금액 우선
    const manual = buildTransferReturn(bookCase({
      asset: { saleDate: '2027-03-15' }, filing: { filingDate: '2027-04-20' }, adjust: { senior, reductionTax: 10_000_000 },
    }));
    expect(manual.form.main.l11).toBe(10_000_000);
    // 요건 미충족이면 감면 없이 경고
    const no = buildTransferReturn(bookCase({
      asset: { saleDate: '2027-03-15' }, filing: { filingDate: '2027-04-20' }, adjust: { senior: { ...senior, relocate: false } },
    }));
    expect(no.form.main.l11).toBe(0);
    expect(no.checks.some((c) => c.field === 'adjust.senior' && c.level === 'warn')).toBe(true);
  });

  it('조특법 감면: 8년 자경농지 → ⑪ 자동 계산(§90①), 감면종류 채움, 농특세 비과세', () => {
    const land = { asset: { kind: '토지', landArea: 1000, bldgArea: 0, saleDate: '2026-10-15' },
      amounts: { salePrice: 400_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 300_000_000 }] } };
    const plain = buildTransferReturn(bookCase(land));
    const farm = { kind: 'farm8', farmYears: 10, resident: true, directFarm: true };
    const r = buildTransferReturn(bookCase({ ...land, adjust: { cta: farm } }));
    const m = plain.form.main;
    const expected = Math.floor(m.l10 * Math.min((r.form.sch1.l19 - m.l7) / m.l8, 1));
    expect(r.form.main.l11).toBe(expected);
    expect(r.form.main.l11).toBe(m.l10);                         // 이 자산만 양도 → 전액 감면
    expect(r.form.sch1.reductionKind).toContain('제69조');
    expect(r.form.sch1.reductionRate).toBe(100);
    expect(r.form.main.rural.l22).toBe(0);
    expect(r.summary.reduction.applies).toBe(true);
    // 공익사업 수용(현금 15%) → 농특세 20% 자동
    const pub = buildTransferReturn(bookCase({ ...land, adjust: { cta: { kind: 'public', acquired2y: true, compCash: 400_000_000 } } }));
    expect(pub.form.main.l11).toBe(Math.floor(m.l10 * 0.15));
    expect(pub.form.main.rural.l22).toBe(pub.form.main.l11);
    expect(pub.form.main.rural.l24).toBe(Math.floor(pub.form.main.l11 * 0.2));
    // 요건 미충족 → 감면 없이 경고
    const no = buildTransferReturn(bookCase({ ...land, adjust: { cta: { ...farm, farmYears: 5 } } }));
    expect(no.form.main.l11).toBe(0);
    expect(no.checks.some((c) => c.field === 'adjust.cta' && c.level === 'warn')).toBe(true);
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

  it('기한 후 1개월 이내: 기한 11.30 → 12.31 신고까지 50% 감면 (기간은 기한 다음 날부터)', () => {
    const on = buildTransferReturn(bookCase({ filing: { type: 'late', filingDate: '2026-12-31', payDate: '2026-12-31' } }));
    expect(on.form.main.l16.file).toBe(12_098_000);     // 120,980,000 × 20% × 50%
    const after = buildTransferReturn(bookCase({ filing: { type: 'late', filingDate: '2027-01-01', payDate: '2027-01-01' } }));
    expect(after.form.main.l16.file).toBe(16_937_200);  // 30% 감면 구간
  });

  it('수정신고 1개월 이내 90% 감면: 1원 오차 없이 계산', () => {
    const r = buildTransferReturn(bookCase({ filing: { type: 'amended', filingDate: '2026-12-31', payDate: '2026-11-30' }, adjust: { prevTax: 50_000_000 } }));
    expect(r.form.main.l16.file).toBe(709_800);         // 70,980,000 × 10% × 10%
  });

  it('산출세액은 정수 계산 (과표 91,671,300 × 35% − 15,440,000 = 16,644,955)', () => {
    const r = buildTransferReturn(bookCase({
      asset: { acquireDate: '2024-06-03' },
      amounts: { salePrice: 464_171_300, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 370_000_000 }] },
    }));
    expect(r.form.main.l8).toBe(91_671_300);
    expect(r.form.main.l10).toBe(16_644_955);
  });

  it('기한 후 신고인데 신고일이 기한 이내면 오류', () => {
    const r = buildTransferReturn(bookCase({ filing: { type: 'late', filingDate: '2026-10-20' } }));
    expect(r.checks.some((c) => c.level === 'error' && c.field === 'filingDate')).toBe(true);
  });

  it('예정신고에는 가산세 직접 입력·환산 가산세(실지거래가액)가 섞이지 않는다', () => {
    const r = buildTransferReturn(bookCase({ adjust: { penaltyManual: { file: 1_234_567, pay: 99 }, convertedPenaltyBase: 300_000_000 } }));
    expect(r.form.main.l16.total).toBe(0);
    expect(r.form.main.l18).toBe(120_960_000);
  });

  it('1세대1주택 지분 양도: 주택 전체 양도가액이 없으면 오류, 있으면 전체 가액으로 12억 판정', () => {
    const o = { asset: { acquireDate: '2016-06-03', shareNum: 1, shareDen: 2 },
      amounts: { salePrice: 1_000_000_000, acqType: 'actual', sch3: [{ key: 'buyPrice', amount: 500_000_000 }] } };
    const none = buildTransferReturn(bookCase({ ...o, house: { isWvr: '1세대1주택', stayYears: 10 } }));
    expect(none.checks.some((c) => c.level === 'error' && c.field === 'wholeSalePrice')).toBe(true);
    const ok = buildTransferReturn(bookCase({ ...o, house: { isWvr: '1세대1주택', stayYears: 10, wholeSalePrice: 2_000_000_000 } }));
    expect(ok.form.sch1.l15).toBe(200_000_000);         // 5억 × (20−12)/20
    expect(ok.form.main.l10).toBe(4_365_000);           // (2억 × 20% − 250만 = 3,750만) × 15% − 126만
  });

  it('없는 날짜(2월 30일)·지분 0 은 오류', () => {
    expect(buildTransferReturn(bookCase({ asset: { saleDate: '2026-02-30' } })).ok).toBe(false);
    expect(buildTransferReturn(bookCase({ asset: { shareNum: 0, shareDen: 1 } })).checks.some((c) => c.level === 'error' && c.field === 'share')).toBe(true);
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
  it('분납·지방소득세 기한: 2월 말 기한 → 4.30 / 연장된 기한에서 2개월', () => {
    const d = filingDeadlines({ saleDate: '2024-12-10' });      // 기한 2025-02-28
    expect(d.due).toBe('2025-02-28');
    expect(d.installmentDue).toBe('2025-04-30');
    expect(d.localDue).toBe('2025-04-30');
    const e = filingDeadlines({ saleDate: '2025-03-15' });      // 5.31(토) → 6.2
    expect(e.due).toBe('2025-06-02');
    expect(e.installmentDue).toBe('2025-08-04');                // 8.2(토) → 8.4
    expect(e.localDue).toBe('2025-07-31');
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
