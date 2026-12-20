/**
 * 상담 보고서 초안 생성 — 질의 한 건을 받아 「엔진 계산 + 웹 검색」으로 보고서 초안(마크다운)을 만든다.
 *
 * 흐름: AI에게 질의를 준다 → AI가 계산 도구(우리 엔진)와 웹 검색을 쓴다 → 도구 결과를 돌려준다 → … → 보고서 본문
 * AI 클라이언트는 밖에서 넣어 준다(서버 함수는 실제 클라이언트, 테스트는 가짜).
 */

import { TOOLS, runTool } from './tools.js';

export const CONSULT_MODEL = 'claude-opus-5-5';
const MAX_TURNS = 12;          // 도구 호출 왕복 상한
const MAX_SEARCHES = 6;        // 웹 검색 상한 (비용·시간 통제)

export const REPORT_SECTIONS = [
  '1. 질의 요지', '2. 사실관계와 가정', '3. 결론 요약', '4. 세액 계산',
  '5. 법령 근거와 최신 개정 확인', '6. 절세 대안과 유의점', '7. 추가로 확인할 자료',
];

export const SYSTEM_PROMPT = `당신은 대한세무법인 세무사의 상담 보고서 초안을 쓰는 보조자입니다. 독자는 세무사 본인이고, 세무사가 검토·수정한 뒤 고객에게 전달합니다.

세액 숫자의 원칙
- 세액은 반드시 계산 도구(calc_…)로 계산합니다. 도구가 돌려준 숫자를 그대로 쓰고, 암산으로 고치지 않습니다.
- 도구로 계산할 수 없는 사안(조합원입주권, 감면, 환산취득가액, 사전증여 합산 등)은 "엔진 미지원"이라고 밝히고, 직접 계산한 숫자에는 "수기 계산 · 검토 필요"를 붙입니다.
- 질의에 없는 사실은 지어내지 않습니다. 계산에 꼭 필요한 값이 없으면 합리적인 가정을 세워 계산하고, 그 가정을 "2. 사실관계와 가정"에 적습니다. 결론을 바꿀 수 있는 가정은 "7. 추가로 확인할 자료"에도 적습니다.

법령 확인
- 계산 엔진은 2026.5.10 시행 법령 기준입니다. 그 이후 개정·시행 여부와 쟁점이 되는 해석(예규·판례)은 웹 검색으로 확인하고, 법제처·국세청·기획재정부 같은 공식 출처를 우선합니다.
- 검색으로 확인하지 못한 것은 확인하지 못했다고 씁니다.

개인정보
- 주민등록번호, 계좌번호 같은 식별번호는 보고서에 쓰지 않습니다.

보고서 형식 (마크다운, 아래 일곱 제목을 이 순서 그대로 "## " 제목으로 씁니다)
${REPORT_SECTIONS.map((s) => `## ${s}`).join('\n')}

- "3. 결론 요약"은 세무사가 고객에게 바로 말할 수 있는 두세 문장과 납부할 세액 합계로 씁니다.
- "4. 세액 계산"은 도구 결과를 표로 정리합니다(항목, 금액). 여러 안을 비교했으면 안별로 나란히 보여 줍니다.
- 금액은 원 단위에 천 단위 쉼표를 씁니다.
- 보고서 본문만 씁니다. 인사말, 작업 과정 설명, 맺음말은 쓰지 않습니다.`;

/** 주민등록번호처럼 보이는 숫자를 가린다 — AI로 보내기 전, 저장하기 전에 쓴다 */
export function maskResidentNumbers(text) {
  return String(text ?? '').replace(/(\d{6})\s*-?\s*[1-8]\d{6}(?!\d)/g, '$1-*******');
}

function textOf(response) {
  return (response.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

/** 본문에 인용된 웹 출처만 모은다 (중복 제거) */
function collectSources(response, into) {
  for (const b of response.content ?? []) {
    if (b.type !== 'text') continue;
    for (const c of b.citations ?? []) {
      if (c.url && !into.some((s) => s.url === c.url)) into.push({ url: c.url, title: c.title ?? '' });
    }
  }
}

function addUsage(total, u = {}) {
  for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
    total[k] = (total[k] ?? 0) + (u[k] ?? 0);
  }
  total.web_search_requests = (total.web_search_requests ?? 0) + (u.server_tool_use?.web_search_requests ?? 0);
}

async function callModel(client, request) {
  // 긴 응답(추론 + 웹 검색)이 HTTP 제한 시간에 걸리지 않도록 스트리밍으로 받는다. 가짜 클라이언트는 create 로 대신한다.
  const api = client.beta?.messages ?? client.messages;
  if (typeof api.stream === 'function') return api.stream(request).finalMessage();
  return api.create(request);
}

/**
 * @param {object} args
 * @param {object} args.client        Anthropic 클라이언트 (또는 같은 모양의 가짜)
 * @param {string} args.question      질의 본문
 * @param {string} [args.clientName]  고객명 (보고서 머리말용)
 * @param {string} [args.taxKind]     세목
 * @param {string} [args.today]       기준일 YYYY-MM-DD
 * @param {(msg: string) => void|Promise<void>} [args.onProgress]
 * @returns {Promise<{ reportMd: string, calc: object[], sources: object[], usage: object, model: string }>}
 */
export async function runConsult({ client, question, clientName = '', taxKind = '', today = '', onProgress = () => {} }) {
  const q = maskResidentNumbers(question).trim();
  if (!q) throw new Error('질의 내용이 비어 있습니다.');

  const head = [
    today && `기준일: ${today}`,
    clientName && `고객: ${maskResidentNumbers(clientName)}`,
    taxKind && `세목: ${taxKind}`,
  ].filter(Boolean).join('\n');

  const messages = [{ role: 'user', content: `${head}\n\n질의:\n${q}`.trim() }];
  const base = {
    model: CONSULT_MODEL,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    // 안전 분류기가 요청을 거절하면 서버가 대체 모델로 같은 요청을 이어서 처리한다
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    tools: [...TOOLS, { type: 'web_search_20260318', name: 'web_search', max_uses: MAX_SEARCHES }],
  };

  const calc = [];
  const sources = [];
  const usage = {};
  let model = CONSULT_MODEL;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    await onProgress(turn === 0 ? '질의를 분석하고 있습니다…' : `계산·검색 결과를 정리하고 있습니다… (${turn}회차)`);
    const response = await callModel(client, { ...base, messages });
    addUsage(usage, response.usage);
    collectSources(response, sources);
    if (response.model) model = response.model;

    if (response.stop_reason === 'refusal') throw new Error('AI가 이 질의의 처리를 거절했습니다.');
    if (response.stop_reason === 'max_tokens') throw new Error('보고서가 길이 한도를 넘어 중간에 끊겼습니다. 질의를 나눠서 다시 시도하세요.');

    messages.push({ role: 'assistant', content: response.content });

    // 웹 검색이 서버 쪽 반복 한도에 걸려 멈춘 경우 — 그대로 다시 보내면 이어서 진행한다
    if (response.stop_reason === 'pause_turn') continue;

    const toolUses = (response.content ?? []).filter((b) => b.type === 'tool_use');
    if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
      const reportMd = textOf(response).trim();
      if (!reportMd) throw new Error('AI가 보고서 본문을 돌려주지 않았습니다.');
      return { reportMd, calc, sources, usage, model };
    }

    await onProgress(`계산 엔진을 실행하고 있습니다… (${toolUses.map((t) => t.name).join(', ')})`);
    const results = toolUses.map((t) => {
      const out = runTool(t.name, t.input);
      calc.push({ tool: t.name, input: t.input, ok: !out.isError, result: out.result, error: out.isError ? out.content : '' });
      return { type: 'tool_result', tool_use_id: t.id, content: out.content, ...(out.isError ? { is_error: true } : {}) };
    });
    messages.push({ role: 'user', content: results });   // 도구 결과는 한 메시지에 모아서 돌려준다
  }
  throw new Error(`도구 호출이 ${MAX_TURNS}회를 넘어 중단했습니다.`);
}
