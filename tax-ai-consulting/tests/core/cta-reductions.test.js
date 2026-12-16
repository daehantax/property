import { describe, it, expect } from 'vitest';
import { calcCtaReduction, ctaOptionsFor, CTA_LIMITS } from '../../src/core/cta-reductions.js';

// 산출세액 1억, 과세표준 2억9,750만, 기본공제 250만, 양도소득금액 3억 → 감면비율 1
const base = { saleDate: '2026-10-15', computedTax: 100_000_000, taxBase: 297_500_000, basicDeduct: 2_500_000, income: 300_000_000 };
const farm = { kind: 'farm8', assetKind: '토지', farmYears: 10, resident: true, directFarm: true };

describe('조특법 감면 — 8년 자경농지 §69', () => {
  it('요건 충족 → 100% 감면, 농특세 비과세', () => {
    const r = calcCtaReduction({ ...base, ...farm, computedTax: 80_000_000 });
    expect(r.applies).toBe(true);
    expect(r.amount).toBe(80_000_000);
    expect(r.rural.taxable).toBe(false);
    expect(r.rural.tax).toBe(0);
  });
  it('§133① 과세기간 1억원 한도', () => {
    const r = calcCtaReduction({ ...base, ...farm, computedTax: 150_000_000 });
    expect(r.gross).toBe(150_000_000);
    expect(r.amount).toBe(100_000_000);
    expect(r.capCut).toBe(50_000_000);
  });
  it('같은 해·직전 4년 감면세액을 한도에서 뺀다', () => {
    expect(calcCtaReduction({ ...base, ...farm, priorYear: 30_000_000 }).amount).toBe(70_000_000);
    expect(calcCtaReduction({ ...base, ...farm, prior4: 150_000_000 }).amount).toBe(50_000_000);
  });
  it('주거지역 편입 등으로 일부만 감면 — 소득세법 §90① 비율', () => {
    const r = calcCtaReduction({ ...base, ...farm, reducibleIncome: 150_000_000 });
    expect(r.amount).toBe(Math.floor(100_000_000 * (147_500_000 / 297_500_000)));
  });
  it('요건 미충족 → 감면 0, 사유', () => {
    const r = calcCtaReduction({ ...base, ...farm, farmYears: 7 });
    expect(r.applies).toBe(false);
    expect(r.amount).toBe(0);
    expect(r.fails[0]).toContain('8년');
    expect(calcCtaReduction({ ...base, ...farm, zonedOver3y: true }).applies).toBe(false);
    expect(calcCtaReduction({ ...base, ...farm, assetKind: '주택' }).applies).toBe(false);
  });
});

describe('조특법 감면 — 농지대토 §70', () => {
  const swap = { kind: 'swap', assetKind: '토지', prevFarmYears: 5, totalFarmYears: 9, timingOk: true, areaValueOk: true, newFarmStarted: true };
  it('100% 감면, 5년 1억원 한도(대토분)', () => {
    expect(calcCtaReduction({ ...base, ...swap, computedTax: 50_000_000 }).amount).toBe(50_000_000);
    expect(calcCtaReduction({ ...base, ...swap, computedTax: 50_000_000, prior4: 80_000_000, priorSwap: 80_000_000 }).amount).toBe(20_000_000);
  });
  it('경작 4년 미만이면 감면 없음', () => {
    expect(calcCtaReduction({ ...base, ...swap, prevFarmYears: 3 }).applies).toBe(false);
  });
});

describe('조특법 감면 — 공익사업 수용 §77', () => {
  const pub = { kind: 'public', assetKind: '토지', acquired2y: true };
  it('현금 15%, 농특세 20%', () => {
    const r = calcCtaReduction({ ...base, ...pub, compCash: 1_000_000_000 });
    expect(r.rate).toBe(0.15);
    expect(r.amount).toBe(15_000_000);
    expect(r.rural.tax).toBe(3_000_000);
  });
  it('현금·채권 혼합은 보상금 비율로 평균 감면율', () => {
    const r = calcCtaReduction({ ...base, ...pub, compCash: 600_000_000, compBond: 400_000_000 });
    expect(r.rate).toBeCloseTo(0.17, 10);
    expect(r.amount).toBe(17_000_000);
    expect(r.unverified.join()).toContain('혼합');
  });
  it('만기보유 특약 5년 45%, 직접 경작 토지는 농특세 비과세', () => {
    const r = calcCtaReduction({ ...base, ...pub, compBond5: 1_000_000_000, selfFarmed: true });
    expect(r.amount).toBe(45_000_000);
    expect(r.rural.tax).toBe(0);
  });
  it('§133② 과세기간 2억원 한도', () => {
    const r = calcCtaReduction({ ...base, ...pub, computedTax: 2_000_000_000, compBond5: 1 });
    expect(r.amount).toBe(CTA_LIMITS.public.year);
  });
  it('2027년 이후 양도는 적용기한(2026.12.31) 경과 — 연장 확인 체크 전에는 감면 없음', () => {
    expect(calcCtaReduction({ ...base, ...pub, saleDate: '2027-02-01' }).applies).toBe(false);
    expect(calcCtaReduction({ ...base, ...pub, saleDate: '2027-02-01', sunsetConfirmed: true }).applies).toBe(true);
  });
  it('2년 이전 취득 요건', () => {
    expect(calcCtaReduction({ ...base, ...pub, acquired2y: false }).applies).toBe(false);
  });
});

describe('조특법 감면 — 장기임대주택 §97', () => {
  const rent = { kind: 'rental97', assetKind: '주택', nationalHousing: true, builtOk: true, rentStartBy2000: true };
  it('5년 이상 50%, 10년 이상 100%, 농특세 20%, 한도 없음', () => {
    const half = calcCtaReduction({ ...base, ...rent, rentYears: 7 });
    expect(half.amount).toBe(50_000_000);
    expect(half.rural.tax).toBe(10_000_000);
    const full = calcCtaReduction({ ...base, ...rent, rentYears: 10, computedTax: 300_000_000 });
    expect(full.amount).toBe(300_000_000);
  });
});

describe('자산별 선택지', () => {
  it('토지는 자경·대토·수용, 주택은 수용·장기임대', () => {
    expect(ctaOptionsFor('토지').map((o) => o.key)).toEqual(['farm8', 'swap', 'public']);
    expect(ctaOptionsFor('주택').map((o) => o.key)).toEqual(['public', 'rental97']);
    expect(ctaOptionsFor('분양권')).toEqual([]);
  });
});
