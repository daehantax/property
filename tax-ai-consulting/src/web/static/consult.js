/**
 * 상담 보고서 화면
 *
 * 로그인(Supabase 이메일 링크) → 질의 입력 → 서버 함수 consult 호출 → 상담 건(consults 표)을 몇 초마다 다시 읽어
 * 진행 상황 표시 → 보고서 초안 보기·수정·확정·인쇄.
 * AI 호출과 계산은 서버 함수가 한다. 이 화면은 Supabase 한 곳하고만 통신한다.
 */
import { createClient } from '@supabase/supabase-js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

// 공개해도 되는 값(프로젝트 주소·공개용 키). 데이터는 로그인 + 행 단위 보안(RLS)으로 지킨다.
const SUPABASE_URL = 'https://szezeemmvmrbnpphqqso.supabase.co';
const SUPABASE_KEY = 'sb_publishable_oTVNZv9IUupLHdOQIkNKQw_wSCYPna6';

const POLL_MS = 3000;
const STALE_MS = 10 * 60 * 1000;   // '작성 중'이 이보다 오래되면 중단된 것으로 본다
const STATUS = { running: '작성 중', draft: '초안', final: '확정', error: '오류' };

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);

let rows = [];          // 상담 목록
let current = null;     // 열어 둔 상담 건
let pollTimer = null;

function msg(el, kind, text) {
  el.innerHTML = '';
  if (!text) return;
  const p = document.createElement('p');
  p.className = `cs-msg ${kind}`;
  p.textContent = text;
  el.append(p);
}

const fmtDate = (iso) => new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeZone: 'Asia/Seoul' }).format(new Date(iso));
const isStale = (r) => r.status === 'running' && Date.now() - new Date(r.created_at).getTime() > STALE_MS;

/** 마크다운 → 안전한 HTML. AI 출력과 웹 검색 내용이 섞이므로 반드시 걸러서 넣는다. */
function renderMarkdown(md) {
  const html = DOMPurify.sanitize(marked.parse(md ?? '', { gfm: true }), {
    ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 'del', 'ul', 'ol', 'li', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'code', 'pre', 'sup', 'sub'],
    ALLOWED_ATTR: ['href', 'align'],
    ALLOWED_URI_REGEXP: /^https?:\/\//i,
  });
  const box = document.createElement('div');
  box.innerHTML = html;
  for (const a of box.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return box;
}

// ── 로그인 ─────────────────────────────────────────────
async function sendLoginLink() {
  const email = $('loginEmail').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg($('loginMsg'), 'err', '이메일 주소를 확인하세요.');
  $('loginBtn').disabled = true;
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  $('loginBtn').disabled = false;
  if (error) return msg($('loginMsg'), 'err', `메일을 보내지 못했습니다: ${error.message}`);
  msg($('loginMsg'), 'ok', '로그인 링크를 보냈습니다. 메일함(스팸함 포함)에서 링크를 눌러 주세요. 같은 브라우저에서 열어야 합니다.');
}

function showSession(session) {
  $('loginPanel').hidden = !!session;
  $('app').hidden = !session;
  if (!session) { stopPoll(); rows = []; current = null; return; }
  $('whoami').textContent = `${session.user.email} 로그인 중`;
  loadList();
}

// ── 목록 ───────────────────────────────────────────────
async function loadList() {
  const { data, error } = await sb.from('consults')
    .select('id, client_name, tax_kind, title, status, created_at')
    .order('created_at', { ascending: false }).limit(200);
  if (error) return msg($('runMsg'), 'err', `목록을 읽지 못했습니다: ${error.message}`);
  rows = data ?? [];
  if (rows.length === 0) {
    // 로그인은 됐지만 허용 계정이 아니면 아무것도 보이지 않는다 — 새 상담을 만들 때 서버가 정확한 이유를 알려 준다
  }
  drawList();
}

function drawList() {
  const q = $('fSearch').value.trim().toLowerCase();
  const ul = $('list');
  ul.innerHTML = '';
  const shown = rows.filter((r) => !q || `${r.client_name} ${r.title}`.toLowerCase().includes(q));
  if (shown.length === 0) {
    const li = document.createElement('li');
    li.style.cssText = 'border:0;color:#74869a;font-size:14px;padding:8px 2px';
    li.textContent = rows.length ? '검색 결과가 없습니다.' : '아직 상담 건이 없습니다.';
    ul.append(li);
    return;
  }
  for (const r of shown) {
    const li = document.createElement('li');
    if (current?.id === r.id) li.className = 'on';
    const btn = document.createElement('button');
    btn.type = 'button';
    const st = isStale(r) ? 'error' : r.status;
    const b = document.createElement('b');
    b.textContent = `${r.client_name || '(고객명 없음)'} · ${r.title}`;
    const small = document.createElement('small');
    const tag = document.createElement('span');
    tag.className = `tag ${st}`;
    tag.textContent = isStale(r) ? '중단됨' : STATUS[r.status];
    small.append(tag, `${fmtDate(r.created_at)}${r.tax_kind ? ` · ${r.tax_kind}` : ''}`);
    btn.append(b, small);
    btn.addEventListener('click', () => openConsult(r.id));
    li.append(btn);
    ul.append(li);
  }
}

// ── 보고서 만들기 ──────────────────────────────────────
async function runConsult() {
  const question = $('fQuestion').value.trim();
  if (!question) return msg($('runMsg'), 'err', '질의 내용을 입력하세요.');
  $('runBtn').disabled = true;
  msg($('runMsg'), 'info', '요청을 보내고 있습니다…');
  const { data, error } = await sb.functions.invoke('consult', {
    body: { client_name: $('fClient').value, tax_kind: $('fKind').value, question },
  });
  $('runBtn').disabled = false;
  if (error) {
    let text = error.message;
    try { text = (await error.context.json()).error ?? text; } catch { /* 응답 본문이 없으면 기본 메시지 */ }
    return msg($('runMsg'), 'err', text);
  }
  msg($('runMsg'), 'ok', '보고서를 만들고 있습니다. 보통 1~3분 걸립니다.');
  $('fQuestion').value = '';
  await loadList();
  openConsult(data.id);
}

function stopPoll() { clearTimeout(pollTimer); pollTimer = null; }

async function openConsult(id) {
  stopPoll();
  cancelEdit();
  const { data, error } = await sb.from('consults').select('*').eq('id', id).maybeSingle();
  if (error || !data) return msg($('viewMsg'), 'err', '상담 건을 읽지 못했습니다.');
  current = data;
  const inList = rows.find((r) => r.id === id);
  if (inList) inList.status = data.status;
  drawList();
  drawView();
  if (data.status === 'running' && !isStale(data)) pollTimer = setTimeout(() => openConsult(id), POLL_MS);
}

function drawView() {
  const r = current;
  $('viewEmpty').hidden = true;
  $('view').hidden = false;
  $('mClient').textContent = r.client_name || '—';
  $('mKind').textContent = r.tax_kind || '—';
  $('mDate').textContent = fmtDate(r.created_at);
  $('mStatus').textContent = isStale(r) ? '중단됨' : STATUS[r.status];
  const done = r.status === 'draft' || r.status === 'final';
  for (const id of ['editBtn', 'finalBtn', 'printBtn']) $(id).disabled = !done;
  $('finalBtn').textContent = r.status === 'final' ? '초안으로 되돌리기' : '확정';

  const body = $('body');
  body.innerHTML = '';
  if (done) {
    body.append(renderMarkdown(r.report_md));
    msg($('viewMsg'), '', '');
  } else if (r.status === 'error') {
    msg($('viewMsg'), 'err', `보고서를 만들지 못했습니다: ${r.error}`);
  } else if (isStale(r)) {
    msg($('viewMsg'), 'err', '10분이 지나도 끝나지 않아 중단된 것으로 보입니다. 질의를 줄이거나 나눠서 다시 만들어 보세요.');
  } else {
    msg($('viewMsg'), 'info', r.progress || '작성 중…');
  }
  const q = document.createElement('blockquote');
  q.style.cssText = 'margin:0 0 6px;padding:8px 12px;background:#f6f8fa;border-left:3px solid #b4c0cb;white-space:pre-wrap;font-size:14px';
  q.textContent = r.question;
  if (!done) body.append(q);

  const sources = Array.isArray(r.sources) ? r.sources.filter((s) => /^https?:\/\//i.test(s?.url ?? '')) : [];
  $('src').hidden = !done || sources.length === 0;
  const ol = $('srcList');
  ol.innerHTML = '';
  for (const s of sources) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = s.title || s.url;
    li.append(a);
    ol.append(li);
  }
  const calc = Array.isArray(r.calc) ? r.calc : [];
  $('calcBox').hidden = calc.length === 0;
  $('calcPre').textContent = JSON.stringify(calc, null, 2);
}

// ── 수정 · 확정 · 삭제 ─────────────────────────────────
function startEdit() {
  $('editor').value = current.report_md;
  for (const [id, hide] of [['editor', false], ['sheet', true], ['saveBtn', false], ['cancelBtn', false], ['editBtn', true]]) $(id).hidden = hide;
}
function cancelEdit() {
  for (const [id, hide] of [['editor', true], ['sheet', false], ['saveBtn', true], ['cancelBtn', true], ['editBtn', false]]) $(id).hidden = hide;
}
async function patch(fields, okText) {
  const { data, error } = await sb.from('consults').update(fields).eq('id', current.id).select('*').maybeSingle();
  if (error || !data) return msg($('viewMsg'), 'err', `저장하지 못했습니다: ${error?.message ?? '권한이 없습니다.'}`);
  current = data;
  const inList = rows.find((r) => r.id === data.id);
  if (inList) inList.status = data.status;
  cancelEdit(); drawList(); drawView();
  msg($('viewMsg'), 'ok', okText);
}
async function removeConsult() {
  if (!confirm('이 상담 건을 삭제할까요? 되돌릴 수 없습니다.')) return;
  const { error } = await sb.from('consults').delete().eq('id', current.id);
  if (error) return msg($('viewMsg'), 'err', `삭제하지 못했습니다: ${error.message}`);
  stopPoll();
  rows = rows.filter((r) => r.id !== current.id);
  current = null;
  $('view').hidden = true; $('viewEmpty').hidden = false;
  drawList();
}

// ── 시작 ───────────────────────────────────────────────
$('loginBtn').addEventListener('click', sendLoginLink);
$('loginEmail').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendLoginLink(); });
$('logoutBtn').addEventListener('click', () => sb.auth.signOut());
$('runBtn').addEventListener('click', runConsult);
$('fSearch').addEventListener('input', drawList);
$('editBtn').addEventListener('click', startEdit);
$('cancelBtn').addEventListener('click', cancelEdit);
$('saveBtn').addEventListener('click', () => patch({ report_md: $('editor').value }, '저장했습니다.'));
$('finalBtn').addEventListener('click', () => (current.status === 'final'
  ? patch({ status: 'draft' }, '초안으로 되돌렸습니다.')
  : patch({ status: 'final' }, '확정했습니다.')));
$('printBtn').addEventListener('click', () => window.print());
$('delBtn').addEventListener('click', removeConsult);

sb.auth.onAuthStateChange((_event, session) => showSession(session));
sb.auth.getSession().then(({ data }) => showSession(data.session));
