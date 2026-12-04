import { describe, it, expect } from 'vitest';
import {
  calcJongbu, personTax, classifyJongbuHouse, standardPropertyTax, priceFromPropertyTaxBase,
  priceFromPropertyTax, propertyTaxBaseFromTax,
} from '../../src/core/jongbu-calc.js';
import { calcAggrTax } from '../../src/core/comprehensive-tax.js';
import { calcPropertyTax } from '../../src/core/property-tax.js';

const E = 100_000_000;

describe('국세청 「2026 주택과 세금」 예제', () => {
  it('책 114쪽: 6억 + 10억 두 채 → 공제할 재산세액 810,160원', () => {
    const r = personTax({ items: [{ full: 6 * E }, { full: 10 * E }], deduct: 9 * E });
    expect(r.propTax).toBe(2_580_000);            // 810,000 + 1,770,000
    expect(r.base).toBe(420_000_000);             // (16억 − 9억) × 60%
    expect(r.propNumerator).toBeCloseTo(1_008_000, 3);
    expect(r.propDenominator).toBeCloseTo(3_210_000, 3);
    expect(r.propCredit).toBe(810_160);
  });
  it('책 108쪽: 공시 15억 → 과세표준 1세대1주택 1.8억, 개인 3.6억', () => {
    expect(calcJongbu({ mode: 'single', price: 15 * E }).main.base).toBe(180_000_000);
    expect(personTax({ items: [{ full: 15 * E }], deduct: 9 * E }).base).toBe(360_000_000);
  });
  it('책 110쪽 세율표: 과표 18.6억 3주택 이상 = 2% − 1,440만', () => {
    const r = personTax({ items: [{ full: 20 * E }, { full: 10 * E }, { full: 10 * E }], deduct: 9 * E, three: true });
    expect(r.base).toBe(1_860_000_000);
    expect(r.gross).toBe(1_860_000_000 * 0.02 - 14_400_000);
  });
});

describe('기존 엔진(calcAggrTax)과 일치 — 1세대 1주택 단독명의', () => {
  for (const [g, hold, age] of [[15 * E, 10, 60], [22.5 * E, 3, 50], [30 * E, 15, 70], [12 * E, 0, 40]]) {
    it(`공시 ${g / E}억 · 보유 ${hold}년 · ${age}세`, () => {
      const old = calcAggrTax('1세대1주택', '비조정지역', g, hold, age, calcPropertyTax('1세대1주택', g).propertyTax);
      const r = calcJongbu({ mode: 'single', price: g, age, holdYears: hold }).main;
      expect(Math.abs(r.jongbu - old.aggrTax)).toBeLessThanOrEqual(10);   // 공제할 재산세액 10원 절사 차이
      expect(Math.abs(r.total - old.total)).toBeLessThanOrEqual(12);
    });
  }
});

describe('부부 공동명의', () => {
  it('각자 9억 공제 방식과 1주택 특례(12억 + 세액공제)를 비교해 유리한 쪽을 알려준다', () => {
    const young = calcJongbu({ mode: 'couple', price: 30 * E, share: 0.5, age: 50, holdYears: 3 });
    expect(young.eligible).toBe(true);
    expect(young.better).toBe('each');
    const old = calcJongbu({ mode: 'couple', price: 22.5 * E, share: 0.5, age: 70, holdYears: 15 });
    expect(old.better).toBe('special');
    expect(old.special.creditRate).toBe(0.8);
  });
  it('공시 18억 이하 50:50 → 각자 9억 공제로 0원', () => {
    expect(calcJongbu({ mode: 'couple', price: 18 * E, share: 0.5 }).eachTotal).toBe(0);
  });
  it('부부 중 한 명이 일반 주택을 더 가지면 특례 불가', () => {
    const r = calcJongbu({ mode: 'couple', price: 22 * E, houses: [{ price: 5 * E, owner: 'spouse', kind: 'normal' }] });
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe('normal');
  });
  it('특례주택이 부부 양쪽에 나뉘어 있으면 특례 불가, 한쪽에만 있으면 그 사람이 납세의무자', () => {
    const split = calcJongbu({ mode: 'couple', price: 22 * E, houses: [
      { price: 3 * E, owner: 'me', kind: 'inherit' }, { price: 3 * E, owner: 'spouse', kind: 'rural' }] });
    expect(split.reason).toBe('split');
    const one = calcJongbu({ mode: 'couple', price: 22 * E, age: 65, holdYears: 10, houses: [{ price: 3 * E, owner: 'spouse', kind: 'inherit' }] });
    expect(one.special.payer).toBe('spouse');
    expect(one.special.taxpayer.creditShare).toBeCloseTo(22 / 25, 6);
  });
});

describe('다른 집이 더 있는 경우', () => {
  it('일반 주택 3채 → 3주택 이상 세율', () => {
    const r = calcJongbu({ mode: 'multi', price: 20 * E, houses: [{ price: 10 * E, kind: 'normal' }, { price: 10 * E, kind: 'normal' }] });
    expect(r.counted).toBe(3);
    expect(r.three).toBe(true);
  });
  it('합산배제 주택은 과세에서 빠지고, 이 집만 남으면 1주택자 방식 신청 가능', () => {
    const r = calcJongbu({ mode: 'multi', price: 22 * E, age: 60, holdYears: 5, houses: [{ price: 6 * E, kind: 'excl' }] });
    expect(r.main.pub).toBe(22 * E);
    expect(r.eligible).toBe(true);
    expect(r.oneHouse.deduct).toBe(12 * E);
    expect(r.diff).toBeGreaterThan(0);
  });
  it('상속주택은 과세표준에 합산하되 주택 수에서 제외, 세액공제는 이 집 몫에만', () => {
    const r = calcJongbu({ mode: 'multi', price: 22 * E, age: 65, holdYears: 10, houses: [{ price: 5 * E, kind: 'inherit' }] });
    expect(r.main.pub).toBe(27 * E);
    expect(r.counted).toBe(1);
    expect(r.oneHouse.creditShare).toBeCloseTo(22 / 27, 6);
  });
  it('일반 주택이 하나라도 더 있으면 1주택자 방식 불가', () => {
    const r = calcJongbu({ mode: 'multi', price: 22 * E, houses: [{ price: 5 * E, kind: 'normal' }, { price: 5 * E, kind: 'inherit' }] });
    expect(r.eligible).toBe(false);
  });
});

describe('재산세 입력·세부담상한', () => {
  it('실제 재산세 본세를 넣으면 그 금액으로 공제할 재산세액을 계산', () => {
    const a = calcJongbu({ mode: 'single', price: 22 * E }).main;
    const b = calcJongbu({ mode: 'single', price: 22 * E, assessedPropertyTax: a.propTax / 2 }).main;
    expect(b.propCredit).toBeLessThan(a.propCredit);
    expect(b.propTaxEntered).toBe(true);
  });
  it('전년도 보유세의 150%를 넘는 부분은 종부세에서 차감', () => {
    const free = calcJongbu({ mode: 'single', price: 30 * E }).main;
    const prev = Math.round((free.propTax + free.jongbu) / 2);
    const capped = calcJongbu({ mode: 'single', price: 30 * E, prevYearTotal: prev }).main;
    expect(capped.capLimit).toBe(prev * 1.5);
    expect(capped.propTax + capped.jongbu).toBeLessThanOrEqual(prev * 1.5 + 1);
    expect(capped.capReduction).toBeGreaterThan(0);
  });
});

describe('집 종류 판정 (책 111·119쪽)', () => {
  const local = (o) => classifyJongbuHouse({ pick: 'local', price: 3 * E, ...o });
  it('지방 저가주택: 비수도권 도 지역 4억 이하', () => {
    expect(local({ sido: '강원', name: '원주시' }).kind).toBe('rural');
    expect(local({ sido: '강원', name: '원주시', price: 5 * E }).kind).toBe('normal');
  });
  it('수도권은 강화·옹진·가평·연천군만 인정', () => {
    expect(local({ sido: '경기', name: '가평군' }).kind).toBe('rural');
    expect(local({ sido: '경기', name: '연천군' }).kind).toBe('rural');
    expect(local({ sido: '경기', name: '성남시' }).kind).toBe('normal');
  });
  it('광역시는 군 지역만, 세종은 읍·면만', () => {
    expect(local({ sido: '부산', name: '해운대구' }).kind).toBe('normal');
    expect(local({ sido: '부산', name: '기장군' }).kind).toBe('rural');
    expect(local({ sido: '세종', name: '세종특별자치시' }).kind).toBe('normal');
    expect(local({ sido: '세종', name: '세종특별자치시', sejongRural: true }).kind).toBe('rural');
  });
  it('지방 저가주택(local)은 인구감소지역이어도 4억까지 — 9억은 조특법 선택(depop)에서만', () => {
    expect(local({ sido: '강원', name: '평창군', price: 8 * E, acquireDate: '2025-03-01' }).kind).toBe('normal');
    expect(local({ sido: '강원', name: '평창군', price: 8 * E }).msg).toContain('조특법 §71의2');
  });
  it('상속주택: 5년 이내 / 지분 40% 이하 / 지분 공시가격 수도권 6억·그 밖 3억 이하', () => {
    const inh = (o) => classifyJongbuHouse({ pick: 'inherit', price: 10 * E, share: 1, sido: '서울', name: '강남구', ...o });
    expect(inh({ within5: true }).kind).toBe('inherit');
    expect(inh({ share: 0.4 }).kind).toBe('inherit');
    expect(inh({ share: 0.5 }).kind).toBe('inherit');            // 지분 공시가격 5억 ≤ 6억
    expect(inh({ share: 0.7 }).kind).toBe('normal');             // 7억 > 6억
    expect(inh({ share: 0.5, sido: '강원', name: '원주시' }).kind).toBe('normal');   // 5억 > 3억
  });
  it('합산배제는 종류를 골라야 인정', () => {
    expect(classifyJongbuHouse({ pick: 'excl', price: 5 * E }).kind).toBe('normal');
    expect(classifyJongbuHouse({ pick: 'excl', exclType: 'rent', price: 5 * E }).kind).toBe('excl');
  });
});

describe('보조 함수', () => {
  it('재산세 표준세율: 과표 3.6억 → 81만원', () => {
    expect(standardPropertyTax(360_000_000)).toBe(810_000);
  });
  it('재산세 과세표준 → 공시가격 추정 (÷60%, 1주택 ÷45%)', () => {
    expect(priceFromPropertyTaxBase(1_350_000_000)).toBe(2_250_000_000);
    expect(priceFromPropertyTaxBase(1_012_500_000, true)).toBe(2_250_000_000);
    expect(priceFromPropertyTaxBase(1_012_500_000, 0.45)).toBe(2_250_000_000);
  });
  it('재산세 본세 → 과세표준 → 공시가격 환산 (표준세율 역산)', () => {
    for (const base of [50_000_000, 100_000_000, 200_000_000, 1_012_500_000]) {
      expect(propertyTaxBaseFromTax(standardPropertyTax(base))).toBeCloseTo(base, 3);
    }
    // 22.5억 1세대 1주택: 과표 10.125억 → 본세 3,420,000원 → 다시 22.5억
    expect(priceFromPropertyTax(3_420_000, 0.45)).toBe(2_250_000_000);
  });
  it('지방 저가주택은 취득일과 무관 — 전북 고창군 공시 1억', () => {
    expect(classifyJongbuHouse({ pick: 'local', sido: '전북', name: '고창군', price: 100_000_000 }).kind).toBe('rural');
  });
});

describe('1세대 1주택자 판정 — 종부세법 §8④·⑤', () => {
  const base = { mode: 'multi', price: 15 * E, age: 65, holdYears: 10 };
  const rural = { price: 3 * E, kind: 'rural' };
  it('지방 저가주택(4호): 신청하면 12억 공제 + 세액공제, 신청하지 않으면 9억 방식', () => {
    const yes = calcJongbu({ ...base, houses: [rural], applied: true });
    expect(yes.eligible).toBe(true);
    expect(yes.judge.needApply).toBe(true);
    expect(yes.judge.oneHouseHolder).toBe(true);
    expect(yes.oneHouse.deduct).toBe(12 * E);
    const no = calcJongbu({ ...base, houses: [rural], applied: false });
    expect(no.eligible).toBe(false);
    expect(no.judge.notApplied).toBe(true);
    expect(no.main.deduct).toBe(9 * E);
    expect(no.ifApplied.total).toBe(yes.oneHouse.total);
    expect(no.diff).toBe(no.main.total - no.ifApplied.total);
    expect(no.diff).toBeGreaterThan(0);
  });
  it('applied 를 주지 않으면 신청한 것으로 본다 (기존 동작 유지)', () => {
    expect(calcJongbu({ ...base, houses: [rural] }).eligible).toBe(true);
  });
  it('다른 주택의 부속토지(1호)는 신청 대상이 아니다 — 신청하지 않아도 1세대 1주택자', () => {
    const r = calcJongbu({ ...base, houses: [{ price: 2 * E, kind: 'land' }], applied: false });
    expect(r.judge.needApply).toBe(false);
    expect(r.eligible).toBe(true);
    expect(r.judge.rows[0].clause).toBe('§8④ 1호');
  });
  it('판정표: 호별 근거와 신청 필요 여부', () => {
    const r = calcJongbu({ ...base, houses: [{ price: 2 * E, kind: 'temp' }, { price: 2 * E, kind: 'inherit' }, rural] });
    expect(r.judge.rows.map((x) => x.clause)).toEqual(['§8④ 2호', '§8④ 3호', '§8④ 4호']);
    expect(r.judge.rows.every((x) => x.needApply && !x.counts)).toBe(true);
  });
  it('신청하지 않으면 신규주택·지방 저가주택은 세율 적용 주택 수에 들어가고, 상속주택은 빠진다', () => {
    const r = calcJongbu({ ...base, houses: [{ price: 2 * E, kind: 'temp' }, rural, { price: 2 * E, kind: 'inherit' }], applied: false });
    expect(r.counted).toBe(3);
    expect(r.three).toBe(true);
    expect(calcJongbu({ ...base, houses: [{ price: 2 * E, kind: 'temp' }, rural, { price: 2 * E, kind: 'inherit' }] }).counted).toBe(1);
  });
  it('일반 주택이 더 있으면 신청해도 1세대 1주택자가 아니다', () => {
    const r = calcJongbu({ ...base, houses: [rural, { price: 5 * E, kind: 'normal' }], applied: true });
    expect(r.judge.structureOk).toBe(false);
    expect(r.eligible).toBe(false);
  });
});

describe('지방 주택 요건 점검표 (인구감소지역·접경지역)', () => {
  const local = (o) => classifyJongbuHouse({ pick: 'local', price: 3 * E, ...o });
  const find = (c, kw) => c.checks.find((x) => x.label.includes(kw));
  it('가평군: 수도권이지만 인구감소지역 ○ · 접경지역 ○ · 시행규칙 지정 ○ → 지방 저가주택', () => {
    const c = local({ sido: '경기', name: '가평군' });
    expect(c.kind).toBe('rural');
    expect(c.basis).toBe('§8④ 4호');
    expect(find(c, '인구감소지역 여부').ok).toBe(true);
    expect(find(c, '접경지역 여부').ok).toBe(true);
    expect(find(c, '시행규칙').ok).toBe(true);
  });
  it('동두천시: 인구감소지역 ○ · 접경지역 ○ 이지만 시행규칙 지정 × → 지방 저가주택 아님', () => {
    const c = local({ sido: '경기', name: '동두천시' });
    expect(find(c, '소재지 요건').ok).toBe(false);
    expect(find(c, '시행규칙').ok).toBe(false);
    expect(c.kind).toBe('normal');
  });
  it('파주시: 접경지역 ○ · 인구감소지역 × → 불가', () => {
    const c = local({ sido: '경기', name: '파주시' });
    expect(find(c, '인구감소지역 여부').ok).toBe(false);
    expect(c.kind).toBe('normal');
  });
  it('부속토지 선택', () => {
    expect(classifyJongbuHouse({ pick: 'land', price: 2 * E })).toMatchObject({ kind: 'land', ok: true });
  });
});

describe('인구감소지역 주택 — 조세특례제한법 §71의2 · 시행령 §68의2 (종부세법과 별도 특례)', () => {
  const dp = (o) => classifyJongbuHouse({ pick: 'depop', price: 3 * E, acquireDate: '2026-03-01', ...o });
  it('수도권 밖 인구감소지역: 기준시가 9억 이하 (1호 나목 1))', () => {
    expect(dp({ sido: '강원', name: '평창군', price: 8 * E })).toMatchObject({ kind: 'depop', basis: '조특법 §71의2②' });
    expect(dp({ sido: '강원', name: '평창군', price: 10 * E }).kind).toBe('normal');
    // 9억은 2025.8.14 이후 취득분부터 (조특령 2025.11.28 개정 부칙 §3) — 그 전 취득분은 4억
    expect(dp({ sido: '강원', name: '평창군', price: 8 * E, acquireDate: '2025-03-01' }).kind).toBe('normal');
    expect(dp({ sido: '강원', name: '평창군', price: 8 * E, acquireDate: '2025-08-13' }).kind).toBe('normal');
    expect(dp({ sido: '강원', name: '평창군', price: 8 * E, acquireDate: '2025-08-14' }).kind).toBe('depop');
    expect(dp({ sido: '강원', name: '평창군', price: 4 * E, acquireDate: '2025-03-01' }).kind).toBe('depop');
  });
  it('수도권 인구감소지역은 접경지역만, 4억 이하 (1호 가목 1)·나목 2))', () => {
    expect(dp({ sido: '경기', name: '연천군', price: 4 * E }).kind).toBe('depop');
    expect(dp({ sido: '경기', name: '연천군', price: 5 * E }).kind).toBe('normal');
  });
  it('광역시는 군만 (1호 가목 2))', () => {
    expect(dp({ sido: '부산', name: '영도구' }).kind).toBe('normal');
    expect(dp({ sido: '대구', name: '군위군', price: 8 * E }).kind).toBe('depop');
  });
  it('기존 주택과 같은 시·군·구면 제외 (1호 가목 3))', () => {
    expect(dp({ sido: '강원', name: '평창군', sameSgg: true }).kind).toBe('normal');
  });
  it('취득시기 2024.1.4 ~ 2026.12.31', () => {
    expect(dp({ sido: '강원', name: '평창군', acquireDate: '2023-12-31' }).kind).toBe('normal');
    expect(dp({ sido: '강원', name: '평창군', acquireDate: '2027-01-01' }).kind).toBe('normal');
    expect(dp({ sido: '강원', name: '평창군', acquireDate: '' }).kind).toBe('normal');
  });
  it('관심지역은 수도권 밖만 · 4억 · 2026.1.1 이후 취득분 (2호)', () => {
    expect(dp({ sido: '강원', name: '강릉시', price: 4 * E }).kind).toBe('depop');
    expect(dp({ sido: '강원', name: '강릉시', price: 5 * E }).kind).toBe('normal');
    expect(dp({ sido: '강원', name: '강릉시', acquireDate: '2025-06-01' }).kind).toBe('normal');
    expect(dp({ sido: '경기', name: '포천시' }).kind).toBe('normal');       // 수도권 관심지역 — 접경지역이어도 불가
    expect(dp({ sido: '대전', name: '동구' }).kind).toBe('normal');         // 광역시의 구
  });
  it('통영시: 「취득 당시」 구분 — 2026.10.7 전 취득은 관심지역(4억), 뒤 취득은 인구감소지역(9억)', () => {
    expect(dp({ sido: '경남', name: '통영시', price: 7 * E, acquireDate: '2026-03-01' }).kind).toBe('normal');
    expect(dp({ sido: '경남', name: '통영시', price: 7 * E, acquireDate: '2026-11-01' }).kind).toBe('depop');
  });
  it('인구감소지역·관심지역이 아니면 대상 아님', () => {
    expect(dp({ sido: '충남', name: '천안시' }).kind).toBe('normal');
  });
  it('계산: 신청하면 1세대 1주택자, 판정표에 조특법 특례로 따로 표시', () => {
    const base = { mode: 'multi', price: 15 * E, age: 65, holdYears: 10, houses: [{ price: 8 * E, kind: 'depop' }] };
    const yes = calcJongbu({ ...base, applied: true });
    expect(yes.eligible).toBe(true);
    expect(yes.oneHouse.deduct).toBe(12 * E);
    expect(yes.counted).toBe(1);
    expect(yes.judge.rows[0]).toMatchObject({ clause: '조특법 §71의2②', jotuk: true, counts: false, needApply: true });
    const no = calcJongbu({ ...base, applied: false });
    expect(no.judge.notApplied).toBe(true);
    expect(no.main.deduct).toBe(9 * E);
    expect(no.counted).toBe(2);
  });
});

// ── 귀속연도별 규정 (2021~2026) ──
import { rulesFor, yearSummary, JONGBU_YEARS, personTax as pTax } from '../../src/core/jongbu-calc.js';

describe('귀속연도별 규정표', () => {
  it('2021~2026년 6개 연도', () => {
    expect(JONGBU_YEARS).toEqual([2021, 2022, 2023, 2024, 2025, 2026]);
  });
  it('기본공제: 2021·2022 일반 6억·1주택 11억 → 2023~ 9억·12억', () => {
    for (const y of [2021, 2022]) expect([rulesFor(y).deductGeneral, rulesFor(y).deductOneHouse]).toEqual([6 * E, 11 * E]);
    for (const y of [2023, 2024, 2025, 2026]) expect([rulesFor(y).deductGeneral, rulesFor(y).deductOneHouse]).toEqual([9 * E, 12 * E]);
  });
  it('공정시장가액비율: 2021 95% → 2022~ 60%', () => {
    expect(rulesFor(2021).fairRatio).toBe(0.95);
    for (const y of [2022, 2023, 2024, 2025, 2026]) expect(rulesFor(y).fairRatio).toBe(0.6);
  });
  it('세율: 2021·2022 일반 0.6~3.0%·중과 1.2~6.0% → 2023~ 0.5~2.7%·0.5~5.0%', () => {
    const ends = (b) => [b[0][1], b[b.length - 1][1]];
    expect(ends(rulesFor(2022).brackets2)).toEqual([0.006, 0.03]);
    expect(ends(rulesFor(2022).brackets3)).toEqual([0.012, 0.06]);
    expect(ends(rulesFor(2023).brackets2)).toEqual([0.005, 0.027]);
    expect(ends(rulesFor(2023).brackets3)).toEqual([0.005, 0.05]);
  });
  it('특례 도입 시기: 일시적 2주택·지방 저가주택 2022~, 인구감소지역 주택 2024~(경정)·2025~', () => {
    expect(rulesFor(2021).temp).toBeNull();
    expect(rulesFor(2022).temp.years).toBe(2);
    expect(rulesFor(2023).temp.years).toBe(3);
    expect(rulesFor(2021).rural).toBeNull();
    expect([2022, 2023, 2024].map((y) => rulesFor(y).rural.price)).toEqual([3 * E, 3 * E, 3 * E]);
    expect([2025, 2026].map((y) => rulesFor(y).rural.price)).toEqual([4 * E, 4 * E]);
    expect([2021, 2022, 2023].every((y) => rulesFor(y).depop === null)).toBe(true);
    expect(rulesFor(2024).depop).toMatchObject({ outside: 4 * E, byCorrection: true });   // 부칙: 2025.1.1 이후 결정·경정분부터
    expect(rulesFor(2025).depop.outside).toBe(4 * E);
    expect(rulesFor(2026).depop).toMatchObject({ outside: 9 * E, outsideOld: 4 * E, nineFrom: '2025-08-14' });
  });
  it('yearSummary: 연도마다 10개 항목', () => {
    for (const y of JONGBU_YEARS) expect(yearSummary(y)).toHaveLength(10);
    expect(yearSummary(2021).find((x) => x.label.startsWith('지방 저가주택')).value).toBe('없음');
    expect(yearSummary(2022).find((x) => x.label.startsWith('지방 저가주택')).value).toContain('3억');
  });
});

describe('연도별 세액 계산', () => {
  it('2021년 1세대 1주택 공시 15억: (15억 − 11억) × 95% = 3.8억 → 0.6%·0.8% 누진', () => {
    const r = calcJongbu({ mode: 'single', price: 15 * E, year: 2021 }).main;
    expect(r.deduct).toBe(11 * E);
    expect(r.base).toBe(380_000_000);
    expect(r.gross).toBe(3 * E * 0.006 + 0.8 * E * 0.008);     // 180만 + 64만 = 244만
  });
  it('2022년 같은 집: 공정시장가액비율 60% → 과세표준 2.4억', () => {
    const r = calcJongbu({ mode: 'single', price: 15 * E, year: 2022 }).main;
    expect(r.base).toBe(240_000_000);
    expect(r.gross).toBe(2.4 * E * 0.006);
  });
  it('2023년 같은 집: 12억 공제 → 과세표준 1.8억, 0.5%', () => {
    const r = calcJongbu({ mode: 'single', price: 15 * E, year: 2023 }).main;
    expect(r.base).toBe(180_000_000);
    expect(r.gross).toBe(1.8 * E * 0.005);
  });
  it('연도를 주지 않으면 2026년과 같다', () => {
    expect(calcJongbu({ mode: 'single', price: 20 * E }).main.total).toBe(calcJongbu({ mode: 'single', price: 20 * E, year: 2026 }).main.total);
  });
  it('2022년 조정대상지역 2주택: 중과세율표(1.2~6.0%)·세부담상한 300%, 2023년부터는 일반세율', () => {
    const inp = { mode: 'multi', price: 10 * E, houses: [{ price: 8 * E, kind: 'normal' }], adjTwo: true };
    const y22 = calcJongbu({ ...inp, year: 2022 });
    expect(y22.three).toBe(true);
    expect(y22.main.base).toBe(12 * E * 0.6);                    // (18억 − 6억) × 60% = 7.2억
    expect(y22.main.gross).toBe(3 * E * 0.012 + 3 * E * 0.016 + 1.2 * E * 0.022);
    expect(y22.main.capRate).toBe(3.0);
    expect(calcJongbu({ ...inp, year: 2022, adjTwo: false }).three).toBe(false);
    expect(calcJongbu({ ...inp, year: 2023 }).three).toBe(false);
  });
  it('세부담상한: 2022년 일반 150%', () => {
    expect(pTax({ items: [{ full: 20 * E }], deduct: 6 * E, year: 2022, prevYearTotal: 1 }).capRate).toBe(1.5);
  });
});

describe('연도별 집 종류 판정', () => {
  const c = (o, y) => classifyJongbuHouse({ price: 3 * E, sido: '강원', name: '원주시', ...o }, y);
  it('일시적 2주택: 2021년 없음 → 2022년부터', () => {
    expect(c({ pick: 'temp' }, 2021).kind).toBe('normal');
    expect(c({ pick: 'temp' }, 2022).kind).toBe('temp');
    expect(c({ pick: 'temp' }, 2022).msg).toContain('2년');
    expect(c({ pick: 'temp' }, 2023).msg).toContain('3년');
  });
  it('상속주택: 2021년은 세율 주택 수만 제외(지분 20%·3억 이하), 2022년부터 1세대 1주택자 판정 제외', () => {
    expect(c({ pick: 'inherit', within5: true }, 2021).kind).toBe('normal');
    expect(c({ pick: 'inherit', price: 10 * E, share: 0.2 }, 2021).kind).toBe('inheritRate');
    expect(c({ pick: 'inherit', within5: true }, 2022).kind).toBe('inherit');
    const r = calcJongbu({ mode: 'multi', price: 15 * E, year: 2021, houses: [{ price: 10 * E, share: 0.2, kind: 'inheritRate' }, { price: 5 * E, kind: 'normal' }] });
    expect(r.counted).toBe(2);              // 상속주택은 세율 주택 수에서 빠짐
    expect(r.judge.structureOk).toBe(false); // 1세대 1주택자는 아님
  });
  it('지방 저가주택: 2021 없음 / 2022~2024 3억 / 2025~ 4억', () => {
    expect(c({ pick: 'local' }, 2021).kind).toBe('normal');
    expect(c({ pick: 'local' }, 2022).kind).toBe('rural');
    expect(c({ pick: 'local', price: 3.5 * E }, 2024).kind).toBe('normal');
    expect(c({ pick: 'local', price: 3.5 * E }, 2025).kind).toBe('rural');
  });
  it('지방 저가주택 수도권: 2022 없음 → 2023 강화·옹진·연천 → 2025 가평 추가', () => {
    const cap = (name, y) => c({ pick: 'local', sido: name === '강화군' ? '인천' : '경기', name }, y).kind;
    expect(cap('연천군', 2022)).toBe('normal');
    expect(cap('연천군', 2023)).toBe('rural');
    expect(cap('강화군', 2023)).toBe('rural');
    expect(cap('가평군', 2024)).toBe('normal');
    expect(cap('가평군', 2025)).toBe('rural');
  });
  it('인구감소지역 주택(조특법): 2023년까지 없음 / 2024년 경정으로 4억 / 2025년 4억 / 2026년 9억(2025.8.14 이후 취득)·관심지역', () => {
    const d = (o, y) => c({ pick: 'depop', sido: '강원', name: '평창군', acquireDate: '2024-06-01', ...o }, y);
    expect(d({}, 2023).kind).toBe('normal');
    expect(d({ acquireDate: '2024-03-01' }, 2024).kind).toBe('depop');
    expect(d({ acquireDate: '2024-03-01' }, 2024).msg).toContain('경정청구');
    expect(d({}, 2025).kind).toBe('depop');
    expect(d({ price: 8 * E }, 2025).kind).toBe('normal');
    expect(d({ price: 8 * E }, 2026).kind).toBe('normal');                               // 2024.6.1 취득 → 4억
    expect(d({ price: 8 * E, acquireDate: '2025-09-01' }, 2026).kind).toBe('depop');     // 2025.8.14 이후 취득 → 9억
    expect(d({ name: '강릉시', acquireDate: '2026-03-01' }, 2026).kind).toBe('depop');
    expect(d({ name: '강릉시', acquireDate: '2025-03-01' }, 2025).kind).toBe('normal');
  });
});
