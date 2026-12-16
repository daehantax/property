import { describe, it, expect } from 'vitest';
import { calcSeniorRelocationReduction, SENIOR_RELOCATION } from '../../src/core/senior-relocation-reduction.js';

// 가상 사례 — 요건을 모두 갖춘 60세 이상
const ok = (o = {}) => ({
  saleDate: '2027-03-15', age: 65, oneHouse: true, metro: true, stay2Now: true, stay5Total: true,
  thirdParty: true, relocate: true, computedTax: 100_000_000, ...o,
});

describe('고령 1주택자 등 비수도권 이주 양도세 감면 (2026.12 신설)', () => {
  it('60세 이상 2027년 양도: 산출세액 × 50%', () => {
    const r = calcSeniorRelocationReduction(ok());
    expect(r.applies).toBe(true);
    expect(r.group).toBe('senior');
    expect(r.rate).toBe(0.5);
    expect(r.amount).toBe(50_000_000);
  });

  it('60세 이상 2028년 양도: 30%, 한도 3억', () => {
    const r = calcSeniorRelocationReduction(ok({ saleDate: '2028-06-30', computedTax: 1_500_000_000 }));
    expect(r.rate).toBe(0.3);
    expect(r.amount).toBe(300_000_000);   // 4.5억 → 한도 3억
  });

  it('2027년 한도 5억, 지분 1/2이면 한도도 1/2', () => {
    expect(calcSeniorRelocationReduction(ok({ computedTax: 2_000_000_000 })).amount).toBe(500_000_000);
    expect(calcSeniorRelocationReduction(ok({ computedTax: 2_000_000_000, share: 0.5 })).amount).toBe(250_000_000);
  });

  it('60세 미만: 비수도권 주택 취득하면 2027년 25%(2억)·2028년 15%(1억)', () => {
    const y27 = calcSeniorRelocationReduction(ok({ age: 55, buyNonMetro: true, computedTax: 1_000_000_000 }));
    expect(y27.group).toBe('young');
    expect(y27.amount).toBe(200_000_000);   // 2.5억 → 한도 2억
    const y28 = calcSeniorRelocationReduction(ok({ age: 55, buyNonMetro: true, saleDate: '2028-01-10', computedTax: 400_000_000 }));
    expect(y28.amount).toBe(60_000_000);
    expect(y27.unverified[0]).toContain('60세 미만');
  });

  it('60세 미만이 비수도권 주택을 취득하지 않으면 감면 없음', () => {
    const r = calcSeniorRelocationReduction(ok({ age: 59 }));
    expect(r.applies).toBe(false);
    expect(r.amount).toBe(0);
    expect(r.fails.join()).toContain('주택을 취득');
  });

  it('만 나이는 생년월일로 계산 (생일 전이면 한 살 적게)', () => {
    expect(calcSeniorRelocationReduction(ok({ age: '', birthDate: '1967-03-16' })).group).toBe('young');   // 만 59세
    expect(calcSeniorRelocationReduction(ok({ age: '', birthDate: '1967-03-15' })).group).toBe('senior');  // 만 60세
  });

  it('2026년·2029년 양도분, 요건 하나라도 빠지면 감면 없음', () => {
    expect(calcSeniorRelocationReduction(ok({ saleDate: '2026-12-31' })).applies).toBe(false);
    expect(calcSeniorRelocationReduction(ok({ saleDate: '2029-01-01' })).applies).toBe(false);
    for (const k of ['oneHouse', 'metro', 'stay2Now', 'stay5Total', 'thirdParty', 'relocate']) {
      const r = calcSeniorRelocationReduction(ok({ [k]: false }));
      expect(r.applies, k).toBe(false);
      expect(r.amount).toBe(0);
    }
  });

  it('확인 못 한 요건을 늘 함께 돌려준다 (화면 「직접 확인」)', () => {
    const r = calcSeniorRelocationReduction(ok());
    expect(r.unverified.join()).toContain('농어촌특별세');
    expect(r.unverified.join()).toContain('조문');
    expect(SENIOR_RELOCATION.KIND_LABEL).toContain('조문 확인 필요');
  });
});
