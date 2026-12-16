import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { encryptState, decryptState, mergeState } from '../../src/web/static/transfer-report.js';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// 주석을 뺀 실제 코드만 본다
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// 신고서 화면과 그 화면이 불러오는 모듈 — 매도자 인적사항이 지나가는 코드 전부
const FILES = [
  'src/web/static/transfer-report.js', 'src/core/transfer-return.js',
  'src/core/efile/transfer-efile.js', 'src/core/efile/cp949.js', 'src/core/efile/transfer-efile-layout.js',
  'src/core/transfer-record.js', 'src/core/efile/efile-required.js', 'src/core/efile/bjd-address.js', 'src/core/efile/bjd-table.js',
  'src/core/transfer-case-box.js', 'src/web/static/drive-config.js',
];
// 밖으로 연결하는 유일한 모듈 — 구글 로그인·드라이브·Picker 전용
const DRIVE = 'src/web/static/drive-box.js';

describe('양도세 신고서 — 인적사항이 밖으로 나가지 않는 설계 (구글 드라이브 저장만 예외)', () => {
  it('서버로 보내는 기능을 쓰지 않는다 (구글 드라이브 모듈만 예외)', () => {
    const banned = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|new\s+Image\s*\(|importScripts|navigator\.serviceWorker/;
    for (const f of FILES) expect(code(f), f).not.toMatch(banned);
  });
  it('구글 드라이브 모듈은 정해진 구글 주소 세 곳에만 연결한다', () => {
    const src = code(DRIVE);
    const urls = [...src.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => new URL(m[0]).host);
    expect(urls.length).toBeGreaterThan(0);
    for (const h of urls) expect(['accounts.google.com', 'www.googleapis.com', 'apis.google.com'], h).toContain(h);
    expect(src).not.toMatch(/XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|console\./);
    expect(src).toContain("auth/drive.file'");          // 권한은 drive.file 하나
    expect(src).not.toMatch(/auth\/drive'|auth\/drive\.(readonly|metadata|appdata)/);
  });
  it('브라우저 저장소·쿠키·주소에 값을 남기지 않는다', () => {
    const banned = /localStorage|sessionStorage|indexedDB|document\.cookie|history\.(push|replace)State|location\.(hash|search|href)\s*=/;
    for (const f of FILES) expect(code(f), f).not.toMatch(banned);
  });
  it('계산기 탭과 주고받는 메시지는 같은 사이트·부모 창으로만 (다른 사이트로 보내지 않는다)', () => {
    const src = code('src/web/static/transfer-report.js');
    const posts = [...src.matchAll(/postMessage\(([^;]+)\);/g)].map((m) => m[1]);
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) expect(p).toMatch(/,\s*location\.origin\)?$/);
    expect(src).toMatch(/e\.origin !== location\.origin \|\| e\.source !== window\.parent/);
    expect(src).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
  });
  it('콘솔에 찍지 않는다', () => {
    for (const f of FILES) expect(code(f), f).not.toMatch(/console\.(log|info|debug|warn|error)/);
  });
  it('HTML: 외부 연결을 막는 보안정책 · 검색 제외 · 외부 리소스 없음', () => {
    const html = read('src/web/static/transfer-report.html');
    const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
    const dir = (k) => (csp.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${k} `)) || '').split(/\s+/).slice(1);
    // 외부 통신은 구글 드라이브 API·로그인뿐
    expect(dir('connect-src').sort()).toEqual(['https://accounts.google.com/gsi/', 'https://www.googleapis.com']);
    expect(dir('script-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/client', 'https://apis.google.com', 'https://www.gstatic.com']);
    expect(dir('frame-src')).toEqual(['https://accounts.google.com/gsi/', 'https://docs.google.com']);
    expect(dir('default-src')).toEqual(["'none'"]);
    expect(html).toMatch(/form-action 'none'/);
    expect(html).toMatch(/name="referrer" content="no-referrer"/);
    expect(html).toMatch(/name="robots" content="noindex/);
    expect(html).not.toMatch(/(src|href)="https?:\/\//);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>\s*\S/);   // 인라인 스크립트 없음
    expect(html).toContain('styles-local.css');                        // 외부 글꼴을 뺀 스타일
  });
  it('전자신고 파일·암호화 저장 파일은 git 에 올라가지 않는다', () => {
    const ig = read('.gitignore');
    for (const p of ['*.01', '*.Y13', '*.yangdo']) expect(ig).toContain(p);
  });
});

describe('암호화 저장 (AES-GCM · PBKDF2)', () => {
  const state = { taxpayer: { name: '가상양도인', rrn: '7002301000005' } };
  it('저장 파일에 평문이 없고, 같은 암호로만 열린다', async () => {
    const text = await encryptState(state, 'correct-horse-battery');
    expect(text).not.toContain('7002301000005');
    expect(text).not.toContain('가상양도인');
    expect(await decryptState(text, 'correct-horse-battery')).toEqual(state);
    await expect(decryptState(text, 'wrong-password')).rejects.toThrow();
  });
  it('저장할 때마다 다른 암호문 (salt·iv 무작위)', async () => {
    expect(await encryptState(state, 'pw-12345678')).not.toBe(await encryptState(state, 'pw-12345678'));
  });
});

describe('저장 파일 불러오기 — 틀에 맞는 값만 받는다', () => {
  const base = () => ({ taxpayer: { name: '', rrn: '' }, buyers: [{ name: '', rrn: '', shareNum: 1, shareDen: 1, relation: 'ZA' }],
    amounts: { salePrice: '', sch3: [{ key: 'buyPrice', amount: '' }] }, efile: { taxpayerAddr: { lot: '' } } });
  it('빠진 항목은 기본값, 모르는 항목·형이 다른 값은 버린다', () => {
    const s = mergeState(base(), { taxpayer: { name: '가상', rrn: { x: 1 }, extra: 'x' }, buyers: 'oops', amounts: { salePrice: '100', sch3: [{ key: 'nope', amount: '1' }, { key: 'acqTax', amount: '5' }, 7] }, evil: '<img>' });
    expect(s.taxpayer).toEqual({ name: '가상', rrn: '' });
    expect(Array.isArray(s.buyers)).toBe(true);
    expect(s.buyers.length).toBe(1);
    expect(s.amounts.sch3).toEqual([{ key: 'acqTax', amount: '5' }]);
    expect(s.efile.taxpayerAddr.lot).toBe('');
    expect(s.evil).toBeUndefined();
  });
  it('계산 기록 목록: 틀에 맞는 기록만 남고, 없는 기록을 가리키는 번호는 지운다', () => {
    const good = { schema: 'daehantax.transfer-record', v: 1, id: 'r-abcdef1234', createdAt: '2026-10-01 10:00', status: 'planned',
      calc: { assetType: '주택', saleDate: '2026-09-15', marketPrice: 1, evil: 'x' }, result: { transferTax: 1 } };
    const s = mergeState({ ...base(), records: [], activeRecordId: '' },
      { records: [good, good, { schema: 'nope' }, 'x'], activeRecordId: 'r-zzzzzz9999' });
    expect(s.records.length).toBe(1);
    expect(s.records[0].calc.evil).toBeUndefined();
    expect(s.activeRecordId).toBe('');
  });
  it('null·엉뚱한 값을 열어도 빈 양식이 된다', () => {
    expect(mergeState(base(), null)).toEqual(base());
    expect(mergeState(base(), [1, 2])).toEqual(base());
  });
});
