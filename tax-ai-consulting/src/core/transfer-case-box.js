/**
 * 양도세 신고 건 보관함 — 여러 신고 건을 한 파일에 모아 두고, 고객 이름·양도일로 다시 찾아 여는 기능의 계산 부분
 *
 * 보관함은 화면의 메모리에만 있다가, 사용자가 「보관함에 저장」을 누를 때 파일(.yangdo, 암호 없는 JSON) 하나로 PC에 저장된다.
 * 구글 드라이브 저장은 석제 님 결정(2026-12-17)으로 쓰지 않는다 — PC 파일만.
 * 석제 님 요청(2026-12-16)으로 주민등록번호도 그대로 저장하고 다시 열면 채워진다 — 파일을 다른 사람이 볼 수 있는 곳에 두면 안 된다.
 * 이 모듈은 서버·브라우저 저장소를 쓰지 않는 순수 함수만 둔다 (tests/web/transfer-report-privacy.test.js 가 검사).
 *
 * 보관함 모양: { kind: 'yangdo-box', cases: [{ id, savedAt, state }], records: [...] }
 *  - state  : 신고서 입력값 한 건 (계산 기록 목록 records 는 빼고 보관함에 한 번만 둔다)
 *  - cases  : 「신고 건」 — 인적사항까지 넣어 신고서·전자신고 파일을 만든 건
 *  - records: 「상담 기록」 — 계산기로 계산해 고객에게 안내한 금액 (고객 이름·메모, 상담만 · 신고서 작성 중 · 신고 완료)
 */

export const BOX_KIND = 'yangdo-box';
export const BOX_MAX = 500;          // 한 보관함에 담는 최대 건수
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export const emptyBox = () => ({ kind: BOX_KIND, cases: [], records: [] });

/** 새 건 번호 — 시각 + 난수 (주민번호·이름 같은 값은 쓰지 않는다) */
export function makeCaseId(now = Date.now(), rand = Math.random) {
  return `c${now.toString(36)}${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;
}

/** 저장할 만한 내용이 있는가 — 고객 이름·양도일·소재지·양도가액 중 하나라도 있으면 */
export function hasCaseContent(st) {
  return Boolean(st?.taxpayer?.name || st?.asset?.saleDate || st?.asset?.address || st?.amounts?.salePrice);
}

/** 보관함에 넣을 한 건 — 계산 기록 목록은 빼고 깊은 복사 */
export function caseState(st) {
  const { records, ...rest } = st || {};
  return JSON.parse(JSON.stringify(rest));
}

/** 파일에 쓸 글 (암호 없음 — 주민번호가 그대로 들어 있다) */
export function boxToText(box, savedAt = '') {
  return JSON.stringify({ app: BOX_KIND, v: 2, kind: BOX_KIND, savedAt, cases: box.cases.map((c) => ({ ...c, state: caseState(c.state) })), records: box.records || [] });
}

/** 목록에 보일 요약 (주민번호 포함) */
export function caseSummary(c) {
  const st = c.state || {};
  const addr = String(st.asset?.address || '');
  return {
    id: c.id,
    name: st.taxpayer?.name || '(이름 없음)',
    rrn: String(st.taxpayer?.rrn || ''),
    saleDate: st.asset?.saleDate || '',
    kind: st.asset?.kind || '',
    filingType: st.filing?.type || '',
    address: addr.length > 28 ? `${addr.slice(0, 28)}…` : addr,
    savedAt: c.savedAt || '',
    recordId: st.activeRecordId || '',
  };
}

/**
 * 지금 화면의 건을 보관함에 넣는다. caseId 가 같은 건이 있으면 덮어쓴다(수정 저장).
 * @returns {{ ok, box, id, replaced, reason? }}
 */
export function upsertCase(box, st, { savedAt = '', makeId = () => makeCaseId() } = {}) {
  if (!hasCaseContent(st)) return { ok: false, box, reason: '고객 이름이나 양도일을 먼저 입력하세요.' };
  const id = ID_RE.test(st.caseId || '') ? st.caseId : makeId();
  const entry = { id, savedAt, state: { ...caseState(st), caseId: id } };
  const i = box.cases.findIndex((c) => c.id === id);
  if (i < 0 && box.cases.length >= BOX_MAX) return { ok: false, box, reason: `보관함이 가득 찼습니다(${BOX_MAX}건). 오래된 건을 빼거나 새 보관함을 쓰세요.` };
  const cases = i >= 0 ? box.cases.map((c, k) => (k === i ? entry : c)) : [...box.cases, entry];
  return { ok: true, box: { ...box, cases }, id, replaced: i >= 0 };
}

export function removeCase(box, id) {
  return { ...box, cases: box.cases.filter((c) => c.id !== id) };
}

/** 목록 — 검색어(고객 이름·양도일·소재지 일부, 띄어쓰기로 여러 개)로 거르고, 양도일 최근 순 → 저장 최근 순 */
export function listCases(box, query = '') {
  const words = String(query).trim().split(/\s+/).filter(Boolean);
  return box.cases.map(caseSummary)
    .filter((s) => words.every((w) => `${s.name} ${s.saleDate} ${s.address}`.includes(w)))
    .sort((a, b) => b.saleDate.localeCompare(a.saleDate) || b.savedAt.localeCompare(a.savedAt));
}

/**
 * 암호를 푼 파일 내용을 보관함으로 읽는다.
 *  - 새 보관함 파일: 그대로 (각 건은 sanitizeState 로 틀에 맞춘다)
 *  - 옛 저장 파일(한 건짜리): 그 한 건을 담은 보관함으로 바꾸고 openId 로 알려 준다
 * @param sanitizeState  (state) => 틀에 맞춘 state   (화면의 mergeState)
 * @param sanitizeRecords (records) => 걸러낸 records
 */
export function readBox(obj, { sanitizeState, sanitizeRecords, makeId = () => makeCaseId() }) {
  const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (!plain(obj)) throw new Error('보관함 파일이 아닙니다.');
  if (obj.kind === BOX_KIND && Array.isArray(obj.cases)) {
    const seen = new Set();
    const cases = obj.cases.slice(0, BOX_MAX)
      .filter((c) => plain(c) && ID_RE.test(c.id || '') && !seen.has(c.id) && seen.add(c.id))
      .map((c) => ({ id: c.id, savedAt: typeof c.savedAt === 'string' ? c.savedAt.slice(0, 16) : '', state: { ...caseState(sanitizeState(c.state || {})), caseId: c.id } }));
    return { box: { kind: BOX_KIND, cases, records: sanitizeRecords(obj.records) }, openId: '' };
  }
  // 옛 한 건짜리 저장 파일
  const st = sanitizeState(obj);
  const records = sanitizeRecords(obj.records);
  if (!hasCaseContent(st)) return { box: { kind: BOX_KIND, cases: [], records }, openId: '' };
  const id = ID_RE.test(st.caseId || '') ? st.caseId : makeId();
  return { box: { kind: BOX_KIND, cases: [{ id, savedAt: '', state: { ...caseState(st), caseId: id } }], records }, openId: id };
}
