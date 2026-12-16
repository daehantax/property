/**
 * 신고 건 보관함 ↔ 구글 드라이브 (석제 님 요청 2026-12-16: PC·핸드폰 어디서나 같은 보관함을 쓰기 위해)
 *
 * 이 화면에서 밖으로 연결하는 곳은 이 파일 하나뿐이고, 아래 세 곳에만 연결한다
 * (tests/web/transfer-report-privacy.test.js 가 검사한다).
 *  - https://accounts.google.com/gsi/client  : 구글 로그인 창 (Google Identity Services)
 *  - https://www.googleapis.com               : 구글 드라이브 API
 *  - https://apis.google.com/js/api.js        : 구글 Picker (처음 한 번 보관함을 둘 폴더를 고를 때만)
 *
 * 권한은 drive.file 하나만 쓴다 — 이 프로그램이 만든 파일과 Picker로 고른 폴더만 쓸 수 있고, 드라이브의 다른 파일은 못 본다.
 * 그래서 처음 저장할 때 Picker로 「이석제」 같은 폴더를 한 번 고르면, 그 안에 보관함 파일을 만들고
 * 그다음부터는 (핸드폰·다른 PC에서도) 그 파일을 바로 찾아 연다.
 * 로그인 토큰은 메모리에만 두고(1시간 유효), 창을 닫으면 사라진다.
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GSI_SRC = 'https://accounts.google.com/gsi/client';
export const GAPI_SRC = 'https://apis.google.com/js/api.js';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
export const BOX_APP_PROP = 'yangdo-box';
export const DRIVE_FILE_NAME = '양도세_신고보관함.yangdo';
const META_FIELDS = 'id,name,version,modifiedTime';

/** 드라이브 API 묶음 — fetchImpl 과 토큰 함수를 받아 시험에서 가짜로 바꿀 수 있게 한다 */
export function createDriveClient({ fetchImpl = (...a) => fetch(...a), getToken }) {
  const call = async (url, init = {}) => {
    const token = getToken();
    if (!token) throw Object.assign(new Error('구글 드라이브에 먼저 연결하세요.'), { code: 'NO_TOKEN' });
    const res = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    if (res.status === 401) throw Object.assign(new Error('구글 로그인이 만료되었습니다. 「구글 드라이브 연결」을 다시 눌러 주세요.'), { code: 'EXPIRED' });
    if (!res.ok) throw Object.assign(new Error(`구글 드라이브 오류 (${res.status})`), { code: 'HTTP', status: res.status });
    return res;
  };
  return {
    /** 이 프로그램이 만든 보관함 파일 목록 (최근 수정 순) */
    async list() {
      const q = `appProperties has { key='app' and value='${BOX_APP_PROP}' } and trashed=false`;
      const url = `${API}?${new URLSearchParams({ q, fields: `files(${META_FIELDS})`, orderBy: 'modifiedTime desc', spaces: 'drive', pageSize: '50' })}`;
      return (await (await call(url)).json()).files || [];
    },
    async meta(id) {
      return (await call(`${API}/${encodeURIComponent(id)}?fields=${META_FIELDS}`)).json();
    },
    async read(id) {
      return (await call(`${API}/${encodeURIComponent(id)}?alt=media`)).text();
    },
    /** 새 보관함 파일 만들기 — parentId 가 있으면 그 폴더 안에, 없으면 내 드라이브 맨 위에 */
    async create(text, name = DRIVE_FILE_NAME, parentId = '') {
      const meta = { name, mimeType: 'application/json', appProperties: { app: BOX_APP_PROP }, ...(parentId ? { parents: [parentId] } : {}) };
      const { body, contentType } = buildMultipart(meta, text);
      return (await call(`${UPLOAD}?uploadType=multipart&fields=${META_FIELDS}`, { method: 'POST', headers: { 'Content-Type': contentType }, body })).json();
    },
    /** 같은 파일에 덮어쓰기 */
    async update(id, text) {
      return (await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=${META_FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: text })).json();
    },
  };
}

/** 파일 정보 + 내용을 한 번에 올리는 multipart 본문 */
export function buildMultipart(metadata, text, boundary = `yangdo${Math.random().toString(36).slice(2, 12)}`) {
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
    + `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

/**
 * 저장하기 전 확인: 내가 연 뒤에 다른 곳(핸드폰·다른 PC)에서 그 파일이 저장되었는가
 * @returns true 면 덮어쓰기 전에 물어봐야 한다
 */
export function changedSinceOpen(openedVersion, currentVersion) {
  return Boolean(openedVersion) && String(openedVersion) !== String(currentVersion);
}

// ── 구글 로그인·Picker (브라우저에서만) ─────────────────────────────────────────
const loaders = {};
function loadScript(src) {
  if (!loaders[src]) {
    loaders[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => resolve(); s.onerror = () => { delete loaders[src]; reject(new Error('구글 화면을 불러오지 못했습니다. 인터넷 연결을 확인하세요.')); };
      document.head.appendChild(s);
    });
  }
  return loaders[src];
}
let pickerReady = null;
/** Picker 준비 (처음 폴더를 고를 때만 부른다) */
export function loadPicker() {
  if (window.google?.picker) return Promise.resolve();
  if (!pickerReady) {
    pickerReady = loadScript(GAPI_SRC).then(() => new Promise((resolve, reject) => {
      window.gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('폴더 고르기 창을 불러오지 못했습니다.')) });
    })).catch((e) => { pickerReady = null; throw e; });
  }
  return pickerReady;
}
/** 폴더 고르기 창 — 고르면 { id, name }, 취소하면 null */
export async function pickFolder({ token, apiKey, appId }) {
  await loadPicker();
  const P = window.google.picker;
  return new Promise((resolve) => {
    const view = new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER_MIME);
    new P.PickerBuilder()
      .addView(view)
      .setOAuthToken(token).setDeveloperKey(apiKey).setAppId(appId)
      .setTitle('보관함 파일을 둘 폴더를 고르세요 (예: 이석제)')
      .setCallback((d) => {
        if (d[P.Response.ACTION] === P.Action.PICKED) { const doc = d[P.Response.DOCUMENTS][0]; resolve({ id: doc[P.Document.ID], name: doc[P.Document.NAME] }); }
        else if (d[P.Response.ACTION] === P.Action.CANCEL) resolve(null);
      })
      .build().setVisible(true);
  });
}
let gsiLoading = null;
/** 구글 로그인 스크립트를 한 번만 불러온다 (클라이언트 ID가 있을 때 화면을 열면서 미리) */
export function loadGsi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('브라우저가 아닙니다.'));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gsiLoading) gsiLoading = loadScript(GSI_SRC).catch((e) => { gsiLoading = null; throw e; });
  return gsiLoading;
}

/**
 * 로그인 창을 띄워 토큰을 받는다. 핸드폰에서 팝업이 막히지 않도록 반드시 버튼 클릭 안에서 바로 부른다.
 * @param {(t:{token:string, expiresAt:number}) => void} onToken
 * @param {(msg:string) => void} onError
 */
export function requestDriveToken(clientId, onToken, onError, hint = '') {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) { onError('구글 로그인 창이 아직 준비되지 않았습니다. 잠시 뒤 다시 눌러 주세요.'); return; }
  const client = oauth2.initTokenClient({
    client_id: clientId,
    scope: DRIVE_SCOPE,
    ...(hint ? { login_hint: hint } : {}),
    callback: (r) => {
      if (r.error) { onError(r.error === 'access_denied' ? '구글 드라이브 권한을 허용하지 않았습니다.' : `구글 로그인 실패 (${r.error})`); return; }
      onToken({ token: r.access_token, expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60_000 });
    },
    error_callback: (e) => onError(e?.type === 'popup_closed' ? '로그인 창을 닫았습니다.' : e?.type === 'popup_failed_to_open' ? '로그인 창이 막혔습니다. 팝업 차단을 풀어 주세요.' : '구글 로그인 실패'),
  });
  client.requestAccessToken({ prompt: '' });
}
