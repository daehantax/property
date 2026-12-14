import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { encryptState, decryptState } from '../../src/web/static/transfer-report.js';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// 주석을 뺀 실제 코드만 본다
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// 신고서 화면과 그 화면이 불러오는 모듈 — 매도자 인적사항이 지나가는 코드 전부
const FILES = [
  'src/web/static/transfer-report.js', 'src/core/transfer-return.js',
  'src/core/efile/transfer-efile.js', 'src/core/efile/cp949.js', 'src/core/efile/transfer-efile-layout.js',
];

describe('양도세 신고서 — 인적사항이 밖으로 나가지 않는 설계', () => {
  it('서버로 보내는 기능을 쓰지 않는다', () => {
    const banned = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|new\s+Image\s*\(|importScripts|navigator\.serviceWorker/;
    for (const f of FILES) expect(code(f), f).not.toMatch(banned);
  });
  it('브라우저 저장소·쿠키·주소에 값을 남기지 않는다', () => {
    const banned = /localStorage|sessionStorage|indexedDB|document\.cookie|history\.(push|replace)State|location\.(hash|search|href)\s*=/;
    for (const f of FILES) expect(code(f), f).not.toMatch(banned);
  });
  it('콘솔에 찍지 않는다', () => {
    for (const f of FILES) expect(code(f), f).not.toMatch(/console\.(log|info|debug|warn|error)/);
  });
  it('HTML: 외부 연결을 막는 보안정책 · 검색 제외 · 외부 리소스 없음', () => {
    const html = read('src/web/static/transfer-report.html');
    expect(html).toMatch(/Content-Security-Policy[^>]*connect-src 'none'/);
    expect(html).toMatch(/script-src 'self'/);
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
