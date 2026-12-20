import { describe, it, expect } from 'vitest';
import { TOOLS, runTool } from '../../src/consult/tools.js';
import { runConsult, maskResidentNumbers, CONSULT_MODEL, REPORT_SECTIONS, SYSTEM_PROMPT } from '../../src/consult/run.js';
import { calcSaleIncomeTaxDetailed } from '../../src/core/transfer-tax.js';
import { calcGiveTax } from '../../src/core/gift-tax.js';

/** 미리 정한 응답을 차례로 돌려주는 가짜 AI 클라이언트 */
function fakeClient(responses) {
  const requests = [];
  return {
    requests,
    beta: { messages: { create: async (req) => { requests.push(JSON.parse(JSON.stringify(req))); return responses.shift(); } } },
  };
}

describe('상담 계산 도구', () => {
  it('도구 이름은 겹치지 않고 모두 실행기가 있다', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(runTool(name, {}).content).not.toMatch(/알 수 없는 도구/);
  });

  it('양도세 도구 결과는 계산기 엔진과 같다', () => {
    const p = { assetType: '주택', acquireDate: '2018-03-02', saleDate: '2026-09-30', salePrice: 1_500_000_000, acquirePrice: 800_000_000, stayYears: 5, isWvr: '1세대1주택' };
    const out = runTool('calc_transfer_tax', { ...p, expenseTotal: 20_000_000 });
    expect(out.isError).toBe(false);
    const direct = calcSaleIncomeTaxDetailed({ ...p, expenses: { otherExpense: 20_000_000 } });
    expect(out.result.total).toBe(direct.total);
    expect(out.result.total).toBeGreaterThan(0);
  });

  it('증여세 도구: 성년 자녀 5억 = 엔진 결과', () => {
    const out = runTool('calc_gift_tax', { relation: '자녀', giftPrice: 500_000_000, recipientAge: 30 });
    expect(out.result.tax).toBe(calcGiveTax(1, 2, 500_000_000, 30).tax);
  });

  it('엔진 오류는 isError 로 돌려준다 (양도일이 취득일보다 빠름)', () => {
    const out = runTool('calc_transfer_tax', { assetType: '주택', acquireDate: '2026-01-01', saleDate: '2020-01-01', salePrice: 1, acquirePrice: 1 });
    expect(out.isError).toBe(true);
    expect(runTool('nope', {}).isError).toBe(true);
  });
});

describe('상담 보고서 생성 흐름', () => {
  it('주민등록번호는 가려서 보낸다', () => {
    expect(maskResidentNumbers('홍길동 800230-1234567 입니다')).toBe('홍길동 800230-******* 입니다');
    expect(maskResidentNumbers('8002301234567')).toBe('800230-*******');
    expect(maskResidentNumbers('전화 031-783-8877, 금액 1500000000')).toBe('전화 031-783-8877, 금액 1500000000');
  });

  it('도구 호출 → 결과 회신 → 보고서 본문, 계산 기록과 출처·사용량을 모은다', async () => {
    const client = fakeClient([
      { stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: 'tool_use', id: 't1', name: 'calc_gift_tax', input: { relation: '자녀', giftPrice: 500_000_000, recipientAge: 30 } }] },
      { stop_reason: 'pause_turn', usage: { input_tokens: 1, output_tokens: 1, server_tool_use: { web_search_requests: 2 } }, content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }] },
      { stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: { input_tokens: 20, output_tokens: 30 },
        content: [{ type: 'text', text: '## 1. 질의 요지\n본문', citations: [{ url: 'https://www.law.go.kr/x', title: '상증세법' }] }] },
    ]);
    const steps = [];
    const r = await runConsult({ client, question: '자녀에게 5억 증여 (주민번호 800230-1234567)', clientName: '가상고객', today: '2026-12-20', onProgress: (m) => steps.push(m) });

    expect(r.reportMd).toMatch(/^## 1\. 질의 요지/);
    expect(r.calc).toHaveLength(1);
    expect(r.calc[0].result.tax).toBe(calcGiveTax(1, 2, 500_000_000, 30).tax);
    expect(r.sources).toEqual([{ url: 'https://www.law.go.kr/x', title: '상증세법' }]);
    expect(r.usage).toMatchObject({ input_tokens: 31, output_tokens: 36, web_search_requests: 2 });
    expect(steps.length).toBeGreaterThanOrEqual(3);

    const [first, second, third] = client.requests;
    expect(first.model).toBe(CONSULT_MODEL);
    expect(first.messages[0].content).toContain('800230-*******');
    expect(first.messages[0].content).not.toContain('1234567');
    expect(first.tools.some((t) => t.type === 'web_search_20260318')).toBe(true);
    // 도구 결과는 한 user 메시지로 돌려준다
    expect(second.messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
    // pause_turn 뒤에는 새 user 메시지를 붙이지 않고 그대로 다시 보낸다
    expect(third.messages.at(-1).role).toBe('assistant');
  });

  it('거절·길이 초과·빈 질의는 오류', async () => {
    await expect(runConsult({ client: fakeClient([{ stop_reason: 'refusal', content: [] }]), question: 'q' })).rejects.toThrow(/거절/);
    await expect(runConsult({ client: fakeClient([{ stop_reason: 'max_tokens', content: [] }]), question: 'q' })).rejects.toThrow(/길이/);
    await expect(runConsult({ client: fakeClient([]), question: '  ' })).rejects.toThrow(/비어/);
  });

  it('보고서 서식 일곱 제목이 지시문에 들어 있다', () => {
    for (const s of REPORT_SECTIONS) expect(SYSTEM_PROMPT).toContain(`## ${s}`);
  });
});
