import { describe, it, expect } from 'vitest';
import { calcSaleIncomeTaxDetailed, EXPENSE_ITEMS } from '../../src/core/transfer-tax.js';
import { buildTransferReturn } from '../../src/core/transfer-return.js';
import {
  createRecord, sanitizeRecord, parseRecordFile, addRecords, setRecordStatus, markFiled, sortRecords,
  plannedRecords, recordToReturnPatch, localTaxSheet, RECORD_SCHEMA,
} from '../../src/core/transfer-record.js';
import { bookCase, SELLER } from './transfer-return.fixtures.js';

// 계산기 화면(calculators.js)의 양도소득세 입력값과 같은 모양 — 가상 값
const calcInput = (o = {}) => ({
  assetType: '주택', unregistered: 0, saleDate: '2026-09-15', marketPrice: 800_000_000,
  acqDate: '2019-06-03', basePrice: 300_000_000,
  acqTax: 9_900_000, acqLegalFee: 1_100_000, acqBrokerFee: 0, capitalExpense: 50_000_000, saleBrokerFee: 9_000_000, otherExpense: 0,
  isWvr: '다주택', stayPeriod: 0, ownCount: 2, isAdj: 0, ...o,
});
const engine = (v) => calcSaleIncomeTaxDetailed({
  assetType: v.assetType, acquireDate: v.acqDate, saleDate: v.saleDate, salePrice: v.marketPrice, acquirePrice: v.basePrice,
  expenses: Object.fromEntries(EXPENSE_ITEMS.map((it) => [it.key, v[it.key]])), stayYears: v.stayPeriod, isWvr: v.isWvr,
  ownCount: v.isWvr === '다주택' ? v.ownCount : 1, isAdj: v.isWvr === '다주택' ? v.isAdj : 0, unregistered: v.unregistered === 1,
});
let seq = 0;
const rec = (o, at = '2026-10-01T10:00:00') => {
  const v = calcInput(o);
  seq += 1;
  return createRecord(v, engine(v), { now: new Date(at), id: `r-test${String(seq).padStart(4, '0')}` });
};

describe('계산 기록 만들기', () => {
  it('상담용으로 만들어지고 계산기 결과를 담는다', () => {
    const v = calcInput();
    const r = createRecord(v, engine(v), { now: new Date('2026-10-01T10:05:00') });
    expect(r.schema).toBe(RECORD_SCHEMA);
    expect(r.status).toBe('consult');
    expect(r.createdAt).toBe('2026-10-01 10:05');
    expect(r.id).toMatch(/^r-[a-z0-9]{10}$/);
    expect(r.result.transferTax).toBe(engine(v).transferTax);
    expect(r.result.localTax).toBe(engine(v).localTax);
  });
  it('인적사항은 기록에 들어가지 않는다 (계산기 입력에 섞여 와도 버린다)', () => {
    const v = { ...calcInput(), name: '가상양도인', rrn: SELLER, address: '가상로 1' };
    const text = JSON.stringify(createRecord(v, engine(v)));
    expect(text).not.toContain(SELLER);
    expect(text).not.toContain('가상양도인');
    expect(text).not.toContain('가상로');
  });
});

describe('가져오기 — 틀에 맞는 값만', () => {
  it('손댄 파일·다른 파일은 버린다', () => {
    const good = rec();
    expect(sanitizeRecord({ ...good, calc: { ...good.calc, evil: '<img>' } }).calc.evil).toBeUndefined();
    expect(sanitizeRecord({ ...good, schema: 'other' })).toBeNull();
    expect(sanitizeRecord({ ...good, id: '../x' })).toBeNull();
    expect(sanitizeRecord(null)).toBeNull();
    const res = parseRecordFile(JSON.stringify({ records: [good, { x: 1 }] }));
    expect(res.records.length).toBe(1);
    expect(res.skipped).toBe(1);
    expect(parseRecordFile('not json').skipped).toBe(1);
  });
  it('같은 기록을 두 번 가져와도 하나만 남고, 가져온 기록은 상담용이 된다', () => {
    const a = { ...rec(), status: 'planned' };
    let { list, added } = addRecords([], [a]);
    expect(added).toBe(1);
    expect(list[0].status).toBe('consult');
    ({ list, added } = addRecords(list, [a]));
    expect(added).toBe(0);
    expect(list.length).toBe(1);
  });
});

describe('상태: 상담용 → 신고 예정 → 신고 완료', () => {
  it('같은 사람을 여러 번 계산해도 모두 남고, 신고 예정은 하나만', () => {
    const a = rec({ capitalExpense: 0 }, '2026-10-01T10:00:00');
    const b = rec({ capitalExpense: 50_000_000 }, '2026-10-02T10:00:00');
    let list = [a, b];
    list = setRecordStatus(list, a.id, 'planned').list;
    list = setRecordStatus(list, b.id, 'planned').list;
    expect(list.length).toBe(2);
    expect(plannedRecords(list).map((r) => r.id)).toEqual([b.id]);
    expect(list.find((r) => r.id === a.id).status).toBe('consult');
    expect(sortRecords(list)[0].id).toBe(b.id);
  });
  it('신고 완료는 신고 예정에서만, 그 뒤에는 잠긴다', () => {
    const a = rec();
    let list = [a];
    expect(markFiled(list, a.id, {}).ok).toBe(false);
    expect(setRecordStatus(list, a.id, 'filed').ok).toBe(false);
    list = setRecordStatus(list, a.id, 'planned').list;
    const res = markFiled(list, a.id, { filedAt: '2026-10-20 15:00', fileName: '20261020C116300.01', transferTax: 1, localTax: 2, localDue: '2026-12-31' });
    expect(res.ok).toBe(true);
    list = res.list;
    expect(list[0].status).toBe('filed');
    expect(list[0].filing.fileName).toBe('20261020C116300.01');
    expect(setRecordStatus(list, a.id, 'consult').ok).toBe(false);
  });
});

describe('계산 기록 → 신고서', () => {
  // 계산기와 신고서가 같은 세액을 내는지 (신고서 엔진 대조 포함)
  const toReturn = (r) => {
    const p = recordToReturnPatch(r);
    const base = bookCase();
    return buildTransferReturn({
      ...base,
      asset: { ...base.asset, ...p.asset },
      amounts: { ...base.amounts, ...p.amounts },
      house: { ...base.house, ...(p.house || {}) },
    });
  };
  const cases = [
    ['다주택 비조정', {}],
    ['조정 2주택 중과', { ownCount: 2, isAdj: 1 }],
    ['1세대1주택 고가주택', { isWvr: '1세대1주택', marketPrice: 1_500_000_000, stayPeriod: 7 }],
    ['토지', { assetType: '토지' }],
    ['비사업용 토지', { assetType: '비사업토지' }],
    ['건물 단기', { assetType: '건물', acqDate: '2025-12-01' }],
  ];
  for (const [label, o] of cases) {
    it(`${label}: 신고서 산출세액 = 계산기 양도소득세`, () => {
      const r = rec(o);
      const ret = toReturn(r);
      expect(ret.engine && Math.abs(ret.engine.diff)).toBeLessThanOrEqual(2);
      expect(Math.abs(ret.form.main.l10 - r.result.transferTax)).toBeLessThanOrEqual(2);
    });
  }
  it('필요경비는 부표 3 항목으로 옮겨진다', () => {
    const p = recordToReturnPatch(rec());
    expect(p.amounts.sch3).toEqual([
      { key: 'buyPrice', amount: '300000000' }, { key: 'acqTax', amount: '9900000' },
      { key: 'acqLegalFee', amount: '1100000' }, { key: 'capRepair', amount: '50000000' }, { key: 'saleBrokerFee', amount: '9000000' },
    ]);
  });
  it('개인지방소득세 위택스 입력표: 세액·기한이 신고서 계산과 같다', () => {
    const ret = toReturn(rec());
    const sh = localTaxSheet(ret);
    expect(sh.tax).toBe(ret.local.tax);
    expect(sh.due).toBe(ret.local.due);
    expect(sh.tax).toBe(Math.floor(ret.form.main.l10 / 100) * 10);
    expect(sh.routes.length).toBe(2);
  });
});
