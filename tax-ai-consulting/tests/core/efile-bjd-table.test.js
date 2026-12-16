import { describe, it, expect } from 'vitest';
import { buildBjdIndex, parseAddress, decodeBjdTable } from '../../src/core/efile/bjd-address.js';
import { BJD_DATA, BJD_SOURCE } from '../../src/core/efile/bjd-table.js';

// 실제 법정동코드 표(code.go.kr 전체자료에서 폐지 제외)로 주소를 읽어 보는 시험
describe('실제 법정동코드 표', () => {
  const rows = decodeBjdTable(BJD_DATA);
  const idx = buildBjdIndex(rows);

  it('표 출처와 건수가 들어 있다', () => {
    expect(BJD_SOURCE.source).toContain('code.go.kr');
    expect(rows.length).toBeGreaterThan(15000);
  });

  it.each([
    ['경기도 성남시 분당구 정자동 123-4', '4113510300', '123-4'],
    ['서울 강남구 개포동 12 101동 1001호', '1168010300', '12'],
    ['강원 춘천시 효자동 5', '5111011200', '5'],
    ['전북 전주시 완산구 중앙동1가 3', '5211110100', '3'],
    ['부산 해운대구 우동 1', '2635010500', '1'],
  ])('%s → %s', (addr, code, lot) => {
    const r = parseAddress(addr, idx);
    expect(r.ok).toBe(true);
    expect(r.bjdCode).toBe(code);
    expect(r.lot).toBe(lot);
  });

  it('도로명 주소는 괄호 속 동으로 코드만 채운다', () => {
    const r = parseAddress('서울특별시 송파구 올림픽로 300 (신천동)', idx);
    expect(r.bjdCode).toBe('1171010200');
    expect(r.lot).toBe('');
  });
});
