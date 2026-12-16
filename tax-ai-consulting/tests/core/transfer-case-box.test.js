import { describe, it, expect } from 'vitest';
import {
  emptyBox, upsertCase, removeCase, listCases, readBox, hasCaseContent, boxToText, BOX_KIND, BOX_MAX,
} from '../../src/core/transfer-case-box.js';
import { encryptState, decryptState, mergeState } from '../../src/web/static/transfer-report.js';

// 가상 인물만 쓴다 (실존 인물·주민번호 아님)
const mk = (name, saleDate, extra = {}) => ({
  caseId: '', taxpayer: { name, rrn: '7002301000005' }, buyers: [{ name: '가상양수인', rrn: '8002302000006' }], asset: { saleDate, address: '서울특별시 종로구 가상로 1', kind: '주택' },
  filing: { type: 'preliminary' }, amounts: { salePrice: '800000000' }, records: [{ id: 'r1' }], ...extra,
});
let n = 0;
const makeId = () => `c${++n}`;

describe('신고 건 보관함', () => {
  it('빈 화면은 저장하지 않는다', () => {
    expect(hasCaseContent({ taxpayer: { name: '' }, asset: {}, amounts: {} })).toBe(false);
    const r = upsertCase(emptyBox(), { taxpayer: {}, asset: {}, amounts: {} }, { makeId });
    expect(r.ok).toBe(false);
  });

  it('새 건은 번호를 받아 들어가고, 같은 번호로 다시 저장하면 덮어쓴다', () => {
    let box = emptyBox();
    const a = upsertCase(box, mk('가상갑', '2026-09-15'), { savedAt: '2026-12-16 18:00', makeId });
    expect(a.ok && !a.replaced).toBe(true);
    box = a.box;
    expect(box.cases[0].state.records).toBeUndefined();          // 계산 기록은 건마다 넣지 않는다
    const again = upsertCase(box, { ...mk('가상갑', '2026-09-20'), caseId: a.id }, { savedAt: '2026-12-16 18:05', makeId });
    expect(again.replaced).toBe(true);
    expect(again.box.cases).toHaveLength(1);
    expect(again.box.cases[0].state.asset.saleDate).toBe('2026-09-20');
  });

  it('목록은 양도일 최근 순, 이름·양도일로 찾고, 빼기가 된다', () => {
    let box = emptyBox();
    for (const [nm, d] of [['가상갑', '2026-03-01'], ['가상을', '2026-11-30'], ['가상병', '2026-07-15']]) box = upsertCase(box, mk(nm, d), { makeId }).box;
    expect(listCases(box).map((c) => c.name)).toEqual(['가상을', '가상병', '가상갑']);
    expect(listCases(box, '가상병').map((c) => c.saleDate)).toEqual(['2026-07-15']);
    expect(listCases(box, '2026-03')).toHaveLength(1);
    const first = listCases(box)[0];
    expect(first.rrn).toBe('7002301000005');                       // 목록에 주민번호도 보인다
    box = removeCase(box, first.id);
    expect(box.cases).toHaveLength(2);
  });

  it(`보관함은 ${BOX_MAX}건까지`, () => {
    const box = { ...emptyBox(), cases: Array.from({ length: BOX_MAX }, (_, i) => ({ id: `x${i}`, savedAt: '', state: {} })) };
    expect(upsertCase(box, mk('가상정', '2026-01-01'), { makeId }).ok).toBe(false);
  });

  const blankLike = () => mergeState(JSON.parse(JSON.stringify({ caseId: '', taxpayer: { name: '', rrn: '' }, buyers: [], asset: { saleDate: '', address: '', kind: '' }, filing: { type: '' }, amounts: { salePrice: '' }, records: [], activeRecordId: '' })), {});
  const sanitizers = {
    sanitizeState: (st) => mergeState(blankLike(), { ...st, records: [] }),
    sanitizeRecords: (recs) => (Array.isArray(recs) ? recs.filter((r) => r && typeof r.id === 'string') : []),
  };

  it('주민등록번호(양도인·양수인)도 보관함에 그대로 들어간다', () => {
    const box = upsertCase(emptyBox(), mk('가상갑', '2026-09-15'), { makeId }).box;
    expect(box.cases[0].state.taxpayer.rrn).toBe('7002301000005');
    expect(box.cases[0].state.buyers[0].rrn).toBe('8002302000006');
    expect(box.cases[0].state.buyers[0].name).toBe('가상양수인');
  });

  it('암호 없는 파일로 저장했다가 다시 열면 주민번호까지 그대로 채워진다', () => {
    let box = emptyBox();
    box = upsertCase(box, mk('가상갑', '2026-09-15'), { makeId }).box;
    box = upsertCase(box, mk('가상을', '2026-10-01'), { makeId }).box;
    const text = boxToText(box, '2026-12-16 18:50');
    expect(text).toContain('가상갑');                 // 평문 파일
    expect(text).toContain('7002301000005');
    const { box: back, openId } = readBox(JSON.parse(text), sanitizers);
    expect(openId).toBe('');
    expect(listCases(back).map((c) => c.name)).toEqual(['가상을', '가상갑']);
    expect(back.cases[0].state.caseId).toBe(back.cases[0].id);
    expect(back.cases.find((c) => c.state.taxpayer.name === '가상갑').state.taxpayer.rrn).toBe('7002301000005');
  });

  it('예전 암호 파일도 풀어 읽으면 주민번호까지 들어온다', async () => {
    const text = await encryptState(mk('가상옛', '2025-05-05'), 'old-pw-12345');
    const { box } = readBox(await decryptState(text, 'old-pw-12345'), { ...sanitizers, makeId });
    expect(box.cases[0].state.taxpayer.name).toBe('가상옛');
    expect(box.cases[0].state.taxpayer.rrn).toBe('7002301000005');
  });

  it('예전 한 건짜리 저장 파일도 열린다 (그 건을 바로 연다)', () => {
    const { box, openId } = readBox(mk('가상옛', '2025-05-05'), { ...sanitizers, makeId });
    expect(box.cases).toHaveLength(1);
    expect(openId).toBe(box.cases[0].id);
    expect(box.cases[0].state.taxpayer.name).toBe('가상옛');
  });

  it('손댄 파일: 잘못된 번호·중복은 버린다', () => {
    const { box } = readBox({ kind: BOX_KIND, cases: [{ id: 'ok1', state: mk('가상갑', '2026-01-01') }, { id: 'ok1', state: {} }, { id: '<script>', state: {} }, null], records: [] }, sanitizers);
    expect(box.cases.map((c) => c.id)).toEqual(['ok1']);
  });
});
