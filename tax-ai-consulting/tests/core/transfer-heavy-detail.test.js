import { describe, it, expect } from 'vitest';
import {
  judgeTransferHeavyDetail as judge, rentalYearsRequired, rightTransferRate, evalCta, evalRental, evalGrace, aptRentalDeadline, addMonths,
} from '../../src/core/transfer-heavy-detail.js';

// 테스트용 주택 만들기 (기본: 서울 조정대상지역 일반 주택, 보유 2년 이상)
const H = (label, over = {}) => ({ label, kind: 'house', zone: 'capitalCity', price: 900_000_000, acqDate: '2018-01-01', special: 'none', sp: {}, ...over });
const T = (over = {}) => H('양도', { adjArea: 'table', grace: {}, ...over });
const SALE = '2026-12-11';
const rental = (over = {}) => ({ special: 'rental', sp: { type: 'ga', registered: true, rent5: true, regDate: '2017-11-01', startDate: '2017-12-01', priceRef: 450_000_000, ...over } });
const run = (target, others, extra = {}) => judge({ saleDate: SALE, target, others, ...extra });

describe('주택 수 계산과 조문 선택', () => {
  it('3주택 일반 → §167의3, +30%p, 장특공 배제', () => {
    const r = run(T(), [H('a'), H('b')]);
    expect(r.applicable).toBe('three');
    expect(r.houseCount).toBe(3);
    expect(r.isHeavy).toBe(true);
    expect(r.surcharge).toBe(0.30);
    expect(r.ltdExcluded).toBe(true);
  });
  it('2주택 일반 → §167의10, +20%p', () => {
    const r = run(T(), [H('a')]);
    expect(r.applicable).toBe('two');
    expect(r.surcharge).toBe(0.20);
  });
  it('비조정지역 양도 → 중과 없음', () => {
    const r = run(T({ adjArea: 'none' }), [H('a'), H('b')]);
    expect(r.applicable).toBe('notAdjusted');
    expect(r.isHeavy).toBe(false);
  });
  it('제1호: 지방 3억 이하는 주택 수에서 빠진다 (3주택 → 2주택 판정기)', () => {
    const r = run(T(), [H('a'), H('지방', { zone: 'local', price: 250_000_000 })]);
    expect(r.houseCount).toBe(2);
    expect(r.applicable).toBe('two');
  });
  it('제1호: 경기도 읍·면은 대상, 지방 광역시 동 지역은 3억 이하라도 산입', () => {
    expect(run(T(), [H('읍면', { zone: 'capitalRural', price: 250_000_000 })]).houseCount).toBe(1);
    expect(run(T(), [H('광역시', { zone: 'metroCity', price: 250_000_000 })]).houseCount).toBe(2);
  });
  it('장기임대주택은 주택 수에 산입된다 (임대 1채 + 일반 2채 = 3주택 중과 +30%p)', () => {
    const r = run(T(), [H('일반'), H('임대', rental())]);
    expect(r.houseCount).toBe(3);
    expect(r.isHeavy).toBe(true);
    expect(r.surcharge).toBe(0.30);
  });
  it('다가구는 가구별로 계산, 선택하면 1주택', () => {
    expect(run(T(), [H('다가구', { kind: 'multi', units: 4 })]).houseCount).toBe(5);
    expect(run(T(), [H('다가구', { kind: 'multi', units: 4, multiAsOne: true })]).houseCount).toBe(2);
  });
  it('분양권: 2021.1.1 이후 취득분만 산입 / 공동상속 소수지분 제외', () => {
    expect(run(T(), [H('분양권', { kind: 'presale', presaleAcqDate: '2020-11-01' })]).houseCount).toBe(1);
    expect(run(T(), [H('분양권', { kind: 'presale', presaleAcqDate: '2022-03-01' })]).houseCount).toBe(2);
    expect(run(T(), [H('소수지분', { coInheritMinor: true })]).houseCount).toBe(1);
  });
  it('입주권·분양권 자체의 양도는 중과 대상이 아니다', () => {
    expect(run(T({ kind: 'inway' }), [H('a'), H('b')]).applicable).toBe('notHouse');
  });
});

describe('3주택 이상 (§167의3) 제외 사유', () => {
  it('10호 일반주택: 임대 2채 + 일반 1채에서 일반주택 양도 → 중과 제외', () => {
    const r = run(T(), [H('임대A', rental()), H('임대B', rental())]);
    expect(r.houseCount).toBe(3);
    expect(r.isHeavy).toBe(false);
    expect(r.exemptItems.map((i) => i.no)).toContain('10호');
  });
  it('10호: 다른 주택의 임대기간이 아직 5년 미만이어도 인정(④항) + 사후관리 경고(⑤항)', () => {
    const o = rental({ type: 'a', regDate: '2025-08-01', startDate: '2025-09-01', priceRef: 350_000_000 });
    const r = run(T(), [H('임대A', o), H('임대B', o)]);
    expect(r.isHeavy).toBe(false);
    expect(r.warnings.join(' ')).toContain('⑤항');
  });
  it('2호: 임대주택 자체를 양도 — 요건 충족이면 제외, 가액 초과면 중과', () => {
    expect(run(T(rental()), [H('a'), H('b')]).isHeavy).toBe(false);
    expect(run(T(rental({ priceRef: 700_000_000 })), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('2호 가목: 2018.4.1 이후 등록은 불인정', () => {
    expect(run(T(rental({ regDate: '2018-04-02', startDate: '2018-05-01' })), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('7호 상속주택: 5년 이내 제외, 5년 경과 중과', () => {
    const inh = (d) => ({ special: 'inherit', sp: { inheritDate: d } });
    expect(run(T(inh('2022-06-01')), [H('a'), H('b')]).isHeavy).toBe(false);
    expect(run(T(inh('2021-06-01')), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('8호 저당권 실행: 취득 후 3년 이내', () => {
    expect(run(T({ special: 'foreclosure', acqDate: '2024-06-01' }), [H('a'), H('b')]).isHeavy).toBe(false);
    expect(run(T({ special: 'foreclosure', acqDate: '2023-06-01' }), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('11호·13호 체크 시 제외', () => {
    expect(run(T({ preNoticeContract: true }), [H('a'), H('b')]).isHeavy).toBe(false);
    expect(run(T({ oneHouseSpecial: true }), [H('a'), H('b')]).exemptItems[0].no).toBe('13호');
  });
  it('12호 인구감소지역 주택: 주택 수 미산입', () => {
    const h12 = { special: 'h12', zone: 'local', price: 500_000_000, acqDate: '2026-03-01', sp: { sub: 'da', areaOk: true, diffSigungu: true, acqPrice: 500_000_000 } };
    expect(run(T(), [H('a'), H('세컨드홈', h12)]).houseCount).toBe(2);
    // 2025년 취득분은 요건 미충족 → 산입
    expect(run(T(), [H('a'), H('세컨드홈', { ...h12, acqDate: '2025-12-01' })]).houseCount).toBe(3);
  });
  it('2주택 전용 사유(소송)는 3주택에서 인정되지 않는다', () => {
    const r = run(T({ special: 'lawsuit', sp: {} }), [H('a'), H('b')]);
    expect(r.isHeavy).toBe(true);
  });
});

describe('2주택 (§167의10) 제외 사유', () => {
  it('9호: 기준시가 1억 이하 제외, 정비구역이면 중과', () => {
    expect(run(T({ price: 90_000_000 }), [H('a')]).isHeavy).toBe(false);
    expect(run(T({ price: 90_000_000, inRedevZone: true }), [H('a')]).isHeavy).toBe(true);
    expect(run(T({ price: 90_000_000, inRedevZone: true, sellToImprover: true }), [H('a')]).isHeavy).toBe(false);
  });
  it('9호는 3주택에서는 적용되지 않는다', () => {
    expect(run(T({ price: 90_000_000 }), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('7호 소송: 진행 중 또는 확정판결 후 3년 이내', () => {
    expect(run(T({ special: 'lawsuit', sp: {} }), [H('a')]).isHeavy).toBe(false);
    expect(run(T({ special: 'lawsuit', sp: { judgmentDate: '2023-01-01' } }), [H('a')]).isHeavy).toBe(true);
  });
  it('3호 취학·근무 사유 주택', () => {
    const sp = { acqPrice: 280_000_000, lived1y: true };
    expect(run(T({ special: 'relocate', sp }), [H('a')]).isHeavy).toBe(false);
    expect(run(T({ special: 'relocate', sp: { ...sp, acqPrice: 320_000_000 } }), [H('a')]).isHeavy).toBe(true);
  });
  it('10호 일반주택: 다른 주택이 상속주택(5년 이내)이면 일반주택 양도는 제외', () => {
    const r = run(T(), [H('상속', { special: 'inherit', sp: { inheritDate: '2023-04-10' } })]);
    expect(r.isHeavy).toBe(false);
    expect(r.exemptItems[0].no).toBe('10호');
  });
  it('15호 1세대1주택 특례(일시적 2주택 등)', () => {
    expect(run(T({ oneHouseSpecial: true }), [H('신규')]).exemptItems[0].no).toBe('15호');
  });
});

describe('12호의2 경과규정', () => {
  const j = (saleDate, target) => judge({ saleDate, target, others: [H('a'), H('b')] });
  it('가목: 2026.5.9까지 양도(보유 2년 이상) 제외 / 5.10 양도는 중과', () => {
    expect(j('2026-05-09', T()).isHeavy).toBe(false);
    expect(j('2026-05-10', T()).isHeavy).toBe(true);
  });
  it('가목: 보유 2년 미만이면 5.9 이전 양도라도 중과', () => {
    expect(j('2026-05-01', T({ acqDate: '2025-01-01' })).isHeavy).toBe(true);
  });
  it('다목: 5.9 이전 계약 + 4개월(표 지역 6개월) 이내 양도', () => {
    const g = { contractDate: '2026-05-09', deposit: true };
    expect(j('2026-09-09', T({ adjArea: 'gangnam4', grace: g })).isHeavy).toBe(false);
    expect(j('2026-09-10', T({ adjArea: 'gangnam4', grace: g })).isHeavy).toBe(true);
    expect(j('2026-11-09', T({ adjArea: 'table', grace: g })).isHeavy).toBe(false);
    expect(j('2026-11-10', T({ adjArea: 'table', grace: g })).isHeavy).toBe(true);
  });
  it('나목: 토지거래허가 — 5.10 이후 계약이면 9.9(표 지역 11.9)까지', () => {
    const g = { tlp: true, tlpApplied: true, tlpApproved: true, contractDate: '2026-06-20', deposit: true };
    expect(j('2026-09-09', T({ adjArea: 'gangnam4', grace: g })).isHeavy).toBe(false);
    expect(j('2026-10-01', T({ adjArea: 'gangnam4', grace: g })).isHeavy).toBe(true);
    expect(j('2026-11-09', T({ adjArea: 'table', grace: g })).isHeavy).toBe(false);
    expect(j('2026-11-09', T({ adjArea: 'table', grace: { ...g, tlpApplied: false } })).isHeavy).toBe(true);
  });
  it('evalGrace: 증빙 미입력은 충족으로 보지 않는다', () => {
    expect(evalGrace(T({ grace: { contractDate: '2026-05-01' } }), '2026-08-01').ok).toBe(false);
  });
});

describe('장기임대주택 세부', () => {
  it('⑪ 아파트 매입임대 기한: 기본 2027.12.31, 자동말소 2027년 이후면 +1년', () => {
    expect(aptRentalDeadline({}).date).toBe('2027-12-31');
    expect(aptRentalDeadline({ dutyEndDate: '2027-08-15' }).date).toBe('2028-08-15');
    expect(aptRentalDeadline({ dutyEndDate: '2026-08-15' }).date).toBe('2027-12-31');
    expect(aptRentalDeadline({ transferNotice: '2029-03-01' }).date).toBe('2030-03-01');
  });
  it('아파트 매입임대(가목): 2027.12.31 이전 양도 제외, 2028년 양도 중과', () => {
    const t = T(rental({ isApt: true }));
    expect(judge({ saleDate: '2027-12-31', target: t, others: [H('a'), H('b')] }).isHeavy).toBe(false);
    expect(judge({ saleDate: '2028-01-02', target: t, others: [H('a'), H('b')] }).isHeavy).toBe(true);
  });
  it('마목: 자동말소되면 임대기간 충족 간주 / 2020.7.11 이후 등록 아파트는 불인정', () => {
    const ok = evalRental(H('m', rental({ type: 'ma', isApt: true, regDate: '2018-05-01', startDate: '2018-06-01', dutyEndDate: '2026-06-01' })), 'target', SALE);
    expect(ok.ok).toBe(true);
    const bad = evalRental(H('m', rental({ type: 'ma', isApt: true, regDate: '2020-07-20', startDate: '2020-08-01' })), 'other', SALE);
    expect(bad.ok).toBe(false);
  });
  it('사목: 자진말소 — 1/2 이상 임대 + 말소 후 1년 이내 양도', () => {
    const sp = { type: 'ma', isApt: true, regDate: '2018-05-01', startDate: '2018-06-01', volCancelDate: '2026-03-01', halfServed: true };
    expect(evalRental(H('m', rental(sp)), 'target', '2027-02-28').ok).toBe(true);
    expect(evalRental(H('m', rental(sp)), 'target', '2027-03-02').ok).toBe(false);
    expect(evalRental(H('m', rental({ ...sp, halfServed: false })), 'target', '2026-06-01').ok).toBe(false);
  });
  it('날짜·금액을 입력하지 않은 제외 사유는 인정하지 않는다', () => {
    const r = run(T({ special: 'rental', sp: { type: 'ga', registered: true, rent5: true } }), [H('a'), H('b')]);
    expect(r.isHeavy).toBe(true);
  });
  it('마목·바목 임대기간: 2020.8.17 이전 등록 8년, 2020.8.18 이후 10년, 미입력은 10년', () => {
    expect(rentalYearsRequired('ma', '2020-08-17')).toBe(8);
    expect(rentalYearsRequired('ma', '2020-08-18')).toBe(10);
    expect(rentalYearsRequired('ba', '2019-01-01')).toBe(8);
    expect(rentalYearsRequired('ma', '')).toBe(10);
    expect(rentalYearsRequired('ga', '2017-01-01')).toBe(5);
  });
  it('마목 8년: 2018.1월 등록 다세대 — 8년 채운 뒤 양도 제외, 8년 전 양도 중과', () => {
    const sp = { type: 'ma', regDate: '2018-01-10', startDate: '2018-02-01', priceRef: 500_000_000 };
    expect(evalRental(H('m', rental(sp)), 'target', '2026-01-31').ok).toBe(true);
    expect(evalRental(H('m', rental(sp)), 'target', '2026-01-30').ok).toBe(false);
    // 2020.9월 등록분은 10년이 필요하므로 2028년에는 아직 미충족
    const sp10 = { ...sp, regDate: '2020-09-01', startDate: '2020-09-10' };
    expect(evalRental(H('m', rental(sp10)), 'target', '2028-12-01').ok).toBe(false);
    expect(evalRental(H('m', rental(sp10)), 'target', '2030-09-09').ok).toBe(true);
  });
  it('건설임대(다목)는 2호 이상 필요', () => {
    const sp = { type: 'da', areaOk: true, regDate: '2017-01-01', startDate: '2017-02-01', priceRef: 500_000_000 };
    expect(evalRental(H('c', rental({ ...sp, count: 1 })), 'target', SALE).ok).toBe(false);
    expect(evalRental(H('c', rental({ ...sp, count: 2 })), 'target', SALE).ok).toBe(true);
  });
});

describe('혼인 합가 특례 (⑨항)', () => {
  const others = [H('본인2'), H('배우자1', { owner: 'spouse' })];
  it('혼인 후 5년 이내 양도: 배우자 주택 수 차감 (3주택 → 2주택 판정)', () => {
    const r = run(T(), others, { marriage: { applies: true, date: '2024-03-01' } });
    expect(r.houseCount).toBe(2);
    expect(r.surcharge).toBe(0.20);
  });
  it('5년 경과 또는 혼인 후 신규 취득이면 차감하지 않는다', () => {
    expect(run(T(), others, { marriage: { applies: true, date: '2020-03-01' } }).houseCount).toBe(3);
    expect(run(T(), others, { marriage: { applies: true, date: '2024-03-01', newAcqDate: '2025-01-01' } }).houseCount).toBe(3);
  });
});

describe('날짜 계산', () => {
  it('addMonths: 말일 보정', () => {
    expect(addMonths('2026-05-09', 4)).toBe('2026-09-09');
    expect(addMonths('2025-10-31', 4)).toBe('2026-02-28');
  });
});

describe('법 §104⑦ 적용 호와 입주권·분양권 양도', () => {
  it('적용 호: 주택 2채=1호, 1주택+입주권=2호, 주택 3채=3호, 주택+권리 합 3=4호', () => {
    expect(run(T(), [H('a')]).lawHo).toBe('1호');
    expect(run(T(), [H('입주권', { kind: 'inway' })]).lawHo).toBe('2호');
    expect(run(T(), [H('a'), H('b')]).lawHo).toBe('3호');
    expect(run(T(), [H('a'), H('분양권', { kind: 'presale', presaleAcqDate: '2023-01-01' })]).lawHo).toBe('4호');
  });
  it('1주택+입주권 1개: 주택을 팔면 +20%p 중과', () => {
    const r = run(T(), [H('입주권', { kind: 'inway' })]);
    expect(r.isHeavy).toBe(true);
    expect(r.surcharge).toBe(0.20);
  });
  it('입주권·분양권 자체 양도는 ⑦항 중과 아님 — 법 §104① 세율', () => {
    const r = run(T({ kind: 'inway', acqDate: '2020-01-01' }), [H('a')]);
    expect(r.applicable).toBe('notHouse');
    expect(r.isHeavy).toBe(false);
    expect(r.rightRate.basic).toBe(true);
    expect(rightTransferRate('inway', '2025-06-01', '2026-12-11').rate).toBe(0.60);
    expect(rightTransferRate('inway', '2026-06-01', '2026-12-11').rate).toBe(0.70);
    expect(rightTransferRate('presale', '2020-01-01', '2026-12-11').rate).toBe(0.60);
    expect(rightTransferRate('presale', '2026-06-01', '2026-12-11').rate).toBe(0.70);
  });
  it('⑦항 후단: 보유 2년 미만 중과 주택은 단기세율과 비교과세', () => {
    expect(run(T({ acqDate: '2025-06-01' }), [H('a')]).shortTerm.rate).toBe(0.60);
    expect(run(T({ acqDate: '2026-06-01' }), [H('a')]).shortTerm.rate).toBe(0.70);
    expect(run(T(), [H('a')]).shortTerm).toBe(null);
  });
});

describe('§167의4 (주택+입주권·분양권 합 3 이상) · §167의11 (1주택+권리 1개)', () => {
  const IN = (label, over = {}) => H(label, { kind: 'inway', ...over });
  it('조문 선택: 합 3 이상=§167의4(a4), 1주택+1권리=§167의11(a11)', () => {
    expect(run(T(), [H('a'), IN('입주권')]).mode).toBe('a4');
    expect(run(T(), [IN('입주권')]).mode).toBe('a11');
    expect(run(T(), [H('a'), H('b')]).mode).toBe('a3');
    expect(run(T(), [H('a')]).mode).toBe('a10');
  });
  it('§167의4 ③4호: 1주택 + 입주권 2개 → 유일한 주택은 일반주택이라 중과 제외', () => {
    const r = run(T(), [IN('입주권1'), IN('입주권2')]);
    expect(r.houseCount).toBe(3);
    expect(r.isHeavy).toBe(false);
    expect(r.exemptItems[0].no).toBe('4호');
  });
  it('§167의4: 2주택 + 입주권 1개 → +30%p 중과', () => {
    const r = run(T(), [H('a'), IN('입주권')]);
    expect(r.isHeavy).toBe(true);
    expect(r.surcharge).toBe(0.30);
    expect(r.items.map((i) => i.no)).toEqual(['1호', '2호', '4호', '5호', '6호', '6호의2', '7호']);
  });
  it('§167의4 ②1호: 지방 소재 종전주택 가격 3억 이하 입주권은 수에서 제외', () => {
    const r = run(T(), [H('a'), IN('지방입주권', { zone: 'local', price: 250_000_000 })]);
    expect(r.houseCount).toBe(2);
    expect(r.mode).toBe('a10');
  });
  it('§167의11: 호 번호 체계와 9호(1억 이하)·8호(소송)·4호(취학)', () => {
    const r = run(T(), [IN('입주권')]);
    expect(r.items.map((i) => i.no)).toEqual(['2호', '3호', '4호', '5호', '8호', '9호', '10호', '11호', '12호', '13호']);
    expect(r.isHeavy).toBe(true);
    expect(run(T({ price: 90_000_000 }), [IN('입주권')]).exemptItems[0].no).toBe('9호');
    expect(run(T({ special: 'lawsuit', sp: {} }), [IN('입주권')]).exemptItems[0].no).toBe('8호');
    expect(run(T({ special: 'relocate', sp: { acqPrice: 250_000_000, lived1y: true } }), [IN('입주권')]).exemptItems[0].no).toBe('4호');
  });
  it('§167의11 ①2호: 양도주택이 상속주택(5년 이내)이면 제외', () => {
    expect(run(T({ special: 'inherit', sp: { inheritDate: '2023-04-10' } }), [IN('입주권')]).exemptItems[0].no).toBe('2호');
  });
  it('혼인 특례는 혼인으로 3 이상이 된 경우에만 — 2주택에는 차감하지 않는다', () => {
    const r = run(T(), [H('배우자1', { owner: 'spouse' })], { marriage: { applies: true, date: '2024-03-01' } });
    expect(r.houseCount).toBe(2);
    expect(r.isHeavy).toBe(true);
  });
  it('§167의4 ⑤: 배우자의 입주권도 차감 대상', () => {
    const r = run(T(), [H('본인2'), IN('배우자입주권', { owner: 'spouse' })], { marriage: { applies: true, date: '2024-03-01' } });
    expect(r.houseCount).toBe(2);
  });
});

describe('5호 조특법 감면주택 (조문별 요건)', () => {
  const C = (sp, over = {}) => H('감면', { special: 'ctaReduced', sp, ...over });
  const ok = (h, sale = SALE) => evalCta(h, 'target', sale).ok;
  it('§99의2: 2013.4.1~12.31 계약 + (6억 이하 또는 85㎡ 이하) + 확인 날인', () => {
    const sp = { cta: 'a99_2', contractDate: '2013-06-10', acqPrice: 550_000_000, c1: true };
    expect(ok(C(sp))).toBe(true);
    expect(ok(C({ ...sp, acqPrice: 800_000_000, area: 84 }))).toBe(true);    // 가액 초과여도 면적 충족
    expect(ok(C({ ...sp, acqPrice: 800_000_000, area: 110 }))).toBe(false);
    expect(ok(C({ ...sp, contractDate: '2014-01-05' }, { acqDate: '2014-03-01' }))).toBe(false);
    expect(ok(C({ ...sp, c1: false }))).toBe(false);
  });
  it('§98의2: 수도권 밖 + 2008.11.3~2010.12.31', () => {
    const sp = { cta: 'a98_2', contractDate: '2009-05-01', c1: true };
    expect(ok(C(sp, { zone: 'local' }))).toBe(true);
    expect(ok(C(sp, { zone: 'capitalCity' }))).toBe(false);
  });
  it('§98의3: 서울 밖 + 과밀억제권역 면적 요건, 비거주자는 2009.3.16부터', () => {
    const sp = { cta: 'a98_3', contractDate: '2009-02-20', outsideSeoul: true, c1: true, c2: true };
    expect(ok(C(sp))).toBe(true);
    expect(ok(C({ ...sp, nonResident: true }))).toBe(false);
    expect(ok(C({ ...sp, outsideSeoul: false }))).toBe(false);
  });
  it('§98의7: 9억 이하 / §98의8: 6억·135㎡ 이하 + 5년 임대', () => {
    expect(ok(C({ cta: 'a98_7', contractDate: '2012-10-10', acqPrice: 850_000_000, c1: true }))).toBe(true);
    expect(ok(C({ cta: 'a98_7', contractDate: '2012-10-10', acqPrice: 950_000_000, c1: true }))).toBe(false);
    const s8 = { cta: 'a98_8', contractDate: '2015-06-01', acqPrice: 500_000_000, area: 120, c1: true, c2: true };
    expect(ok(C(s8))).toBe(true);
    expect(ok(C({ ...s8, area: 140 }))).toBe(false);
    expect(ok(C({ ...s8, c2: false }))).toBe(false);
  });
  it('§99: 국민주택은 1999.12.31까지 / §99의3: 서울 등은 2002.12.31까지', () => {
    const s9 = { cta: 'a99', contractDate: '1999-10-01', c1: true, c2: true };
    expect(ok(C(s9))).toBe(false);
    expect(ok(C({ ...s9, national: true }))).toBe(true);
    const s93 = { cta: 'a99_3', contractDate: '2003-03-01', c1: true, c2: true };
    expect(ok(C(s93))).toBe(true);
    expect(ok(C({ ...s93, seoul5: true }))).toBe(false);
  });
  it('§77: 사업인정고시일 2년 이전 취득', () => {
    const sp = { cta: 'a77', noticeDate: '2024-06-01', c1: true };
    expect(ok(C(sp, { acqDate: '2022-05-31' }))).toBe(true);
    expect(ok(C(sp, { acqDate: '2023-01-01' }))).toBe(false);
  });
  it('3주택에서 §99의2 감면주택 양도 → 5호로 중과 제외, 요건 미입력이면 중과', () => {
    const sp = { cta: 'a99_2', contractDate: '2013-06-10', acqPrice: 550_000_000, c1: true };
    const r = run(T({ special: 'ctaReduced', sp }), [H('a'), H('b')]);
    expect(r.isHeavy).toBe(false);
    expect(r.exemptItems[0].no).toBe('5호');
    expect(run(T({ special: 'ctaReduced', sp: { cta: 'a99_2' } }), [H('a'), H('b')]).isHeavy).toBe(true);
  });
  it('다른 주택이 감면주택이면 일반주택 판정(10호)에서 빠진다', () => {
    const sp = { cta: 'a99_2', contractDate: '2013-06-10', acqPrice: 550_000_000, c1: true };
    const r = run(T(), [H('감면1', { special: 'ctaReduced', sp }), H('감면2', { special: 'ctaReduced', sp })]);
    expect(r.exemptItems[0].no).toBe('10호');
  });
});
