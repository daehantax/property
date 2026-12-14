/** 양도세 신고서 시험용 가상 자료 — 실존 인물·주소가 아니다 */

// 시험용 가짜 주민등록번호: 2월 30일생이라 실제로 있을 수 없는 번호 (검증번호만 맞춘다)
const W = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
export const fakeRrn = (d12) => d12 + ((11 - (W.reduce((a, x, i) => a + x * Number(d12[i]), 0) % 11)) % 10);
export const SELLER = fakeRrn('700230100000');
export const BUYER = fakeRrn('800230200000');

/** 국세청 「2026 주택과 세금」 책 189쪽 사례: 양도 8억 · 취득 3억 · 필요경비 7천만 · 7년 보유 일반 주택 */
export const bookCase = (o = {}) => ({
  filing: { type: 'preliminary', byAgent: false, eFile: true, filingDate: '2026-10-20', ...o.filing },
  taxpayer: { name: '가상양도인', rrn: SELLER, phone: '0200000000', address: '서울특별시 종로구 가상로 1', ...o.taxpayer },
  agent: o.agent,
  buyers: [{ name: '가상양수인', rrn: BUYER, shareNum: 1, shareDen: 1, relation: 'ZA' }],
  asset: { kind: '주택', saleDate: '2026-09-15', acquireDate: '2019-06-03', saleCause: '매매', acquireCause: '매매',
    address: '서울특별시 종로구 가상로 77-6', bldgArea: 84.97, shareNum: 1, shareDen: 1, ...o.asset },
  amounts: { salePrice: 800_000_000, acqType: 'actual',
    sch3: [{ key: 'buyPrice', amount: 300_000_000 }, { key: 'acqTax', amount: 70_000_000 }], ...o.amounts },
  house: { isWvr: '기타', stayYears: 0, ownCount: 1, isAdj: 0, ...o.house },
  adjust: { ...o.adjust },
  right: o.right,
});

