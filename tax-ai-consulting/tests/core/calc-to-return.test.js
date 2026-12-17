/**
 * 양도소득세 계산기 → 신고서 → 전자신고 파일 — 한 번 입력한 값이 끝까지 그대로 이어지는지 (2026-12-16 점검)
 * 계산기와 같은 엔진 결과(세액)를 신고서가 똑같이 내야 하고, 감면·주택 판정·등기원인이 빠지지 않아야 한다.
 * 개인정보는 가상 값만 쓴다.
 */
import { describe, it, expect } from 'vitest';
import { calcSaleIncomeTaxDetailed, EXPENSE_ITEMS } from '../../src/core/transfer-tax.js';
import { buildTransferReturn } from '../../src/core/transfer-return.js';
import { createRecord, sanitizeRecord, applyRecordToReturn } from '../../src/core/transfer-record.js';
import { buildTransferEfile, regCauseFor } from '../../src/core/efile/transfer-efile.js';
import { calcCtaReduction } from '../../src/core/cta-reductions.js';
import { SELLER, fakeRrn } from './transfer-return.fixtures.js';

const blank = () => ({
  filing: { type: 'preliminary', byAgent: '1', eFile: true, filingDate: '2026-12-16', payDate: '', burdenGift: false, baseReturn: 'preliminary' },
  taxpayer: { name: '가상', rrn: SELLER, phone: '0200000000', email: '', address: '서울특별시 종로구 가상로 1', foreigner: false, nonResident: false },
  agent: { name: '가상세무', bizNo: '1298168431', mgmtNo: 'P12345', birth: '', phone: '0200000000' },
  buyers: [{ name: '가상양수', rrn: fakeRrn('800230200000'), shareNum: 1, shareDen: 1, relation: 'ZA' }],
  asset: { kind: '주택', saleDate: '', acquireDate: '', saleCause: '매매', acquireCause: '매매', address: '서울특별시 종로구 가상로 77-6', regNo: '',
    landArea: '30', bldgArea: '84.97', shareNum: 1, shareDen: 1, unregistered: false },
  amounts: { salePrice: '', acqType: 'actual', acqValue: '', stdSale: { bldg: '', land: '' }, stdAcq: { bldg: '', land: '' },
    sch3: [{ key: 'buyPrice', amount: '' }],
    redev: { memberType: 'original', approvalDate: '', appraisal: '', settle: 'none', settleAmount: '', postExpense: '', houseStatus: 'two', livePrevYears: 0, otherHouseAcquireDate: '', adjAtAcquire: false, completionDate: '' } },
  house: { isWvr: '기타', stayYears: 0, ownCount: 1, isAdj: '0', wholeSalePrice: '', withRight: false, landtradeApply: false, isNewAdj: false },
  adjust: { prevIncome: '', prevTax: '', reductionTax: '', reductionKind: '', ruralBase: '', convertedPenaltyBase: '', penFile: '', penPay: '', installment: '',
    senior: { apply: false, age: '', oneHouse: false, metro: false, stay2Now: false, stay5Total: false, thirdParty: false, relocate: false, buyNonMetro: false },
    cta: { kind: '', reducibleIncome: '', priorYear: '', prior4: '', priorSwap: '', farmYears: '', resident: false, directFarm: false, zonedOver3y: false } },
  efile: { userId: 'testid', variant: 'office', stdKind: '', taxpayerAddr: { bjdCode: '1111010100', lot: '1', mountain: false, aptName: '', aptDong: '', aptHo: '' },
    assetAddr: { bjdCode: '1111010100', lot: '77-6', mountain: false, aptName: '', aptDong: '', aptHo: '' },
    saleReg: { purpose: 'A1ZZCZ', cause: '0055' }, acqReg: { purpose: 'A1ZZCZ', cause: '0055' }, refund: { bank: '', account: '' } },
  records: [], activeRecordId: '',
});
// 계산기(index.html#transfer) 입력값 모양 — 예/아니오는 계산기처럼 'yes'/'no'
const calcIn = (o) => ({ assetType: '주택', unregistered: 0, saleDate: '2026-11-15', marketPrice: 1_500_000_000, acqDate: '2016-06-03', basePrice: 600_000_000,
  acqTax: 9_900_000, acqLegalFee: 1_100_000, acqBrokerFee: 2_000_000, capitalExpense: 30_000_000, saleBrokerFee: 9_000_000, otherExpense: 0,
  isWvr: '다주택', stayPeriod: 0, ownCount: 2, isAdj: 0, acqAdj: 'non', ctaKind: '', ...o });
const engine = (v) => calcSaleIncomeTaxDetailed({ assetType: v.assetType, acquireDate: v.acqDate, saleDate: v.saleDate, salePrice: v.marketPrice, acquirePrice: v.basePrice,
  expenses: Object.fromEntries(EXPENSE_ITEMS.map((it) => [it.key, v[it.key]])), stayYears: v.stayPeriod, isWvr: v.isWvr,
  ownCount: v.isWvr === '다주택' ? v.ownCount : 1, isAdj: v.isWvr === '다주택' ? v.isAdj : 0, unregistered: v.unregistered === 1 });
// 신고서 화면 collect() 와 같은 모양으로 넘긴다
const toInput = (S) => structuredClone({ ...S, filing: { ...S.filing, byAgent: true }, house: { ...S.house, isAdj: Number(S.house.isAdj) },
  efile: { ...S.efile, writtenDate: S.filing.filingDate } });
// 계산기 → (메시지로 넘어가는 동안 sanitizeRecord) → 신고서
function flow(o, S = blank()) {
  const v = calcIn(o);
  const r = engine(v);
  const rec = sanitizeRecord(JSON.parse(JSON.stringify(createRecord(v, r))));
  applyRecordToReturn(S, rec, blank());
  const input = toInput(S);
  const ret = buildTransferReturn(input);
  return { v, r, rec, S, ret, input };
}

describe('계산기 → 신고서: 대표 사례 세액이 같다', () => {
  const cases = {
    '1세대1주택 고가주택': { isWvr: '1세대1주택', stayPeriod: 7, acqAdj: 'adj' },
    '다주택 중과 (2주택·조정)': { ownCount: 2, isAdj: 1 },
    '다주택 중과 (3주택·조정)': { ownCount: 3, isAdj: 1 },
    '토지': { assetType: '토지', marketPrice: 500_000_000, basePrice: 200_000_000 },
    '비사업용 토지': { assetType: '비사업토지', marketPrice: 500_000_000, basePrice: 200_000_000 },
    '건물 1년 미만': { assetType: '건물', acqDate: '2026-01-10' },
    '분양권 1년 미만 (70%)': { assetType: '분양권', acqDate: '2025-12-01', marketPrice: 300_000_000, basePrice: 200_000_000,
      acqTax: 0, acqLegalFee: 0, acqBrokerFee: 0, capitalExpense: 0, otherExpense: 500_000 },
  };
  for (const [label, o] of Object.entries(cases)) {
    it(label, () => {
      const { r, ret } = flow(o);
      expect(ret.form.main.l10).toBe(r.transferTax);
      expect(ret.form.main.l18).toBe(r.transferTax);
    });
  }
  it('분양권 70%: 부동소수 오차로 1원 모자라지 않는다 (8,800만원 × 70% = 6,160만원)', () => {
    const { r } = flow(cases['분양권 1년 미만 (70%)']);
    expect(r.transferTax).toBe(61_600_000);
  });
});

describe('계산기 → 신고서: 감면이 빠지지 않는다', () => {
  const farm = { assetType: '토지', marketPrice: 500_000_000, basePrice: 200_000_000, ctaKind: 'farm8', farmYears: 10, resident: 'yes', directFarm: 'yes', zonedOver3y: 'no' };
  it('8년 자경농지 — 감면 종류·요건이 신고서 ⑦에 채워지고 감면세액(⑪)이 계산기와 같다', () => {
    const { r, rec, S, ret } = flow(farm);
    expect(rec.calc.cta.kind).toBe('farm8');
    expect(S.adjust.cta).toMatchObject({ kind: 'farm8', farmYears: '10', resident: true, directFarm: true, zonedOver3y: false });
    const b = r.breakdown;
    const taxBase = Math.floor(b.appliedIncome);
    const c = calcCtaReduction({ ...calcIn(farm), kind: 'farm8', assetKind: '토지', computedTax: r.transferTax, taxBase,
      basicDeduct: b.basicDeduct, income: taxBase + b.basicDeduct, reducibleIncome: '' });
    expect(c.applies).toBe(true);
    expect(ret.form.main.l11).toBe(c.amount);
    expect(ret.form.main.l11).toBeGreaterThan(0);
  });
  it('자산 종류에 맞지 않는 감면(주택에 자경농지)은 넘기지 않는다', () => {
    const { rec, S } = flow({ ctaKind: 'farm8', farmYears: 10, resident: 'yes', directFarm: 'yes' });
    expect(rec.calc.cta).toBeUndefined();
    expect(S.adjust.cta.kind).toBe('');
  });
  it('미등기 양도는 감면을 넘기지 않는다', () => {
    const { rec } = flow({ ...farm, unregistered: 1 });
    expect(rec.calc.cta).toBeUndefined();
  });
});

describe('계산기 → 신고서: 주택 판정과 이전 값', () => {
  it('계산기 「다주택」은 신고서 선택지에 있는 「과세(기타)」로 옮기고 중과는 주택수·조정지역으로 판정한다', () => {
    const { S, ret, r } = flow({ ownCount: 2, isAdj: 1 });
    expect(S.house.isWvr).toBe('기타');
    expect(S.house).toMatchObject({ ownCount: 2, isAdj: '1' });
    expect(ret.form.main.l10).toBe(r.transferTax);
  });
  it('앞 건의 감면·주택 판정이 다음 건에 남지 않는다 (인적사항은 남는다)', () => {
    const S = blank();
    flow({ assetType: '토지', marketPrice: 500_000_000, basePrice: 200_000_000, ctaKind: 'farm8', farmYears: 10, resident: 'yes', directFarm: 'yes' }, S);
    S.adjust.senior.apply = true;
    S.house.landtradeApply = true;
    const { S: S2, r, ret } = flow({ ownCount: 3, isAdj: 1 }, S);
    expect(S2.adjust.cta.kind).toBe('');
    expect(S2.adjust.senior.apply).toBe(false);
    expect(S2.house.landtradeApply).toBe(false);
    expect(S2.taxpayer.name).toBe('가상');
    expect(ret.form.main.l10).toBe(r.transferTax);
  });
});

describe('전자신고: 양도·취득 원인과 등기원인이 맞물린다', () => {
  it('원인 → 등기원인 코드', () => {
    expect(regCauseFor('sale', '매매')).toEqual({ purpose: 'A1ZZCZ', cause: '0055' });
    expect(regCauseFor('sale', '수용')).toEqual({ purpose: 'A1ZZCZ', cause: '0183' });
    expect(regCauseFor('sale', '부담부증여').cause).toBe('0155');
    expect(regCauseFor('acq', '상속').cause).toBe('0090');
    expect(regCauseFor('acq', '증여').cause).toBe('0155');
    expect(regCauseFor('acq', '신축')).toEqual({ purpose: 'A1ZZAZ', cause: '' });
    expect(regCauseFor('acq', '없는원인')).toBeNull();
  });
  it('대표 사례(토지)가 증빙을 채우면 전자신고 파일까지 오류 없이 만들어진다', () => {
    const { S, input: _i } = flow({ assetType: '토지', marketPrice: 500_000_000, basePrice: 200_000_000 });
    for (const row of S.amounts.sch3) {
      if (['acqLegalFee', 'acqBrokerFee', 'capRepair', 'saleBrokerFee'].includes(row.key)) Object.assign(row, { vendor: '가상상호', bizNo: '1298168431', payDate: '2026-11-15', evidence: '01' });
    }
    const input = toInput(S);
    const ret = buildTransferReturn(input);
    const ef = buildTransferEfile({ ret, input, efile: input.efile });
    expect(ef.errors || []).toEqual([]);
    expect(ef.ok).toBe(true);
  });
});

describe('세무대리인 고정값(대한세무법인)으로 만든 전자신고 파일 (2026-12-17 점검)', () => {
  const FIRM = { name: '대한세무법인', bizNo: '129-81-68431', birth: '', phone: '031-783-8877' };
  const build = (mgmtNo) => {
    const S0 = blank();
    S0.agent = { ...FIRM, mgmtNo };
    const { S } = flow({ assetType: '토지', marketPrice: 500_000_000, basePrice: 200_000_000 }, S0);
    for (const row of S.amounts.sch3) {
      if (['acqLegalFee', 'acqBrokerFee', 'capRepair', 'saleBrokerFee'].includes(row.key)) Object.assign(row, { vendor: '가상상호', bizNo: '1298168431', payDate: '2026-11-15', evidence: '01' });
    }
    const input = toInput(S);
    return buildTransferEfile({ ret: buildTransferReturn(input), input, efile: input.efile });
  };
  it('하이픈이 든 사업자번호·전화번호도 숫자만 들어가고, 파일 형식 검증을 통과한다', async () => {
    const { verifyTransferEfile, describeTransferEfile } = await import('../../src/core/efile/transfer-efile.js');
    const ef = build('T00000');
    expect(ef.errors || []).toEqual([]);
    expect(ef.ok).toBe(true);
    expect(ef.fileName).toMatch(/^\d{8}C116300\.01$/);
    expect(verifyTransferEfile(ef.bytes, { fileName: ef.fileName }).errors || []).toEqual([]);
    const head = describeTransferEfile(ef.bytes).find((r) => r.code === '01');
    expect(head.length).toBe(350);
    const cell = (n) => head.cells.find((c) => c.name === n)?.value;
    expect(cell('세무대리사업자등록번호')).toBe('1298168431');
    expect(cell('세무대리인전화번호')).toBe('0317838877');
    expect(cell('세무대리인성명')).toBe('대한세무법인');
  });
  it('관리번호와 생년월일이 둘 다 없으면 파일을 만들지 않고 알려 준다', () => {
    const ef = build('');
    expect(ef.ok).toBe(false);
    expect(ef.errors.join()).toContain('관리번호나 생년월일');
  });
});
