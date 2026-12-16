import { describe, it, expect } from 'vitest';
import { createDriveClient, buildMultipart, changedSinceOpen, BOX_APP_PROP, DRIVE_FILE_NAME } from '../../src/web/static/drive-box.js';

// 가짜 fetch — 실제로 구글에 연결하지 않는다
function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const r = responses.shift() || { status: 200, body: {} };
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
  };
  fn.calls = calls;
  return fn;
}

describe('구글 드라이브 보관함', () => {
  it('토큰이 없으면 연결하지 않는다', async () => {
    const f = fakeFetch([]);
    const d = createDriveClient({ fetchImpl: f, getToken: () => null });
    await expect(d.list()).rejects.toMatchObject({ code: 'NO_TOKEN' });
    expect(f.calls).toHaveLength(0);
  });

  it('목록: 이 프로그램이 만든 보관함만 찾는다', async () => {
    const f = fakeFetch([{ status: 200, body: { files: [{ id: 'f1', name: DRIVE_FILE_NAME, version: '3' }] } }]);
    const d = createDriveClient({ fetchImpl: f, getToken: () => 'tok' });
    expect((await d.list())[0].id).toBe('f1');
    const u = new URL(f.calls[0].url);
    expect(u.host).toBe('www.googleapis.com');
    expect(u.searchParams.get('q')).toContain(`value='${BOX_APP_PROP}'`);
    expect(f.calls[0].init.headers.Authorization).toBe('Bearer tok');
  });

  it('새로 만들 때 고른 폴더 안에 만든다', async () => {
    const f = fakeFetch([{ status: 200, body: { id: 'n1', name: DRIVE_FILE_NAME, version: '1' } }]);
    const d = createDriveClient({ fetchImpl: f, getToken: () => 'tok' });
    await d.create('{"kind":"yangdo-box"}', DRIVE_FILE_NAME, 'folder123');
    const { url, init } = f.calls[0];
    expect(url).toContain('upload/drive/v3/files?uploadType=multipart');
    expect(init.method).toBe('POST');
    expect(init.body).toContain('"parents":["folder123"]');
    expect(init.body).toContain('"appProperties":{"app":"yangdo-box"}');
    expect(init.body).toContain('{"kind":"yangdo-box"}');
  });

  it('저장은 같은 파일에 덮어쓴다 (PATCH)', async () => {
    const f = fakeFetch([{ status: 200, body: { id: 'f1', version: '4' } }]);
    const d = createDriveClient({ fetchImpl: f, getToken: () => 'tok' });
    expect((await d.update('f1', 'x')).version).toBe('4');
    expect(f.calls[0].init.method).toBe('PATCH');
    expect(f.calls[0].url).toContain('/upload/drive/v3/files/f1?uploadType=media');
  });

  it('로그인 만료(401)는 다시 연결하라고 알린다', async () => {
    const d = createDriveClient({ fetchImpl: fakeFetch([{ status: 401, body: {} }]), getToken: () => 'tok' });
    await expect(d.read('f1')).rejects.toMatchObject({ code: 'EXPIRED' });
  });

  it('다른 곳에서 먼저 저장했는지 판단', () => {
    expect(changedSinceOpen('3', '3')).toBe(false);
    expect(changedSinceOpen('3', '5')).toBe(true);
    expect(changedSinceOpen('', '5')).toBe(false);   // 새로 만든 직후 등
  });

  it('multipart 본문 모양', () => {
    const { body, contentType } = buildMultipart({ name: 'a' }, 'TEXT', 'B');
    expect(contentType).toBe('multipart/related; boundary=B');
    expect(body).toBe('--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"a"}\r\n--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\nTEXT\r\n--B--');
  });
});
