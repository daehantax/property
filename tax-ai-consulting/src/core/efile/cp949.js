/**
 * CP949(EUC-KR) 인코더 — 전자신고 파일은 UTF-8 이 아니라 CP949 로 써야 한다.
 *
 * 브라우저·Node 에는 CP949 로 「쓰는」 기능이 없고 「읽는」 기능(TextDecoder('euc-kr'))만 있다.
 * 그래서 KS X 1001 영역(첫 바이트 0xA1~0xFE, 둘째 바이트 0xA1~0xFE)을 한 번 읽어
 * 「글자 → 2바이트」 표를 만들어 쓴다. 외부 라이브러리·네트워크를 쓰지 않는다.
 *
 * 전자신고 파일설명서는 한글을 KS X 1001 완성형 2바이트로만 받는다(확장 한글 「똠」 등·한자는 불가).
 * 표에 없는 글자를 만나면 조용히 바꾸지 않고 오류를 낸다 — 성명·주소가 깨진 채 신고되는 것을 막는다.
 */

let table = null;

function buildTable() {
  const dec = new TextDecoder('euc-kr');
  const map = new Map();
  const buf = new Uint8Array(2);
  for (let hi = 0xa1; hi <= 0xfe; hi += 1) {
    if (hi >= 0xc9 && hi <= 0xc9) continue;          // 사용자 정의 영역
    if (hi === 0xfe) continue;                        // 사용자 정의 영역
    if (hi >= 0xca && hi <= 0xfd) continue;           // 한자 — 전자신고 파일에 쓸 수 없다
    for (let lo = 0xa1; lo <= 0xfe; lo += 1) {
      buf[0] = hi; buf[1] = lo;
      const ch = dec.decode(buf);
      if (ch.length === 1 && ch !== '�' && !map.has(ch)) map.set(ch, (hi << 8) | lo);
    }
  }
  return map;
}

/** 전각 기호처럼 자주 섞여 들어오는 글자를 파일에 쓸 수 있는 글자로 바꾼다 (값의 뜻은 바뀌지 않는다) */
export function normalizeForEfile(s) {
  return String(s ?? '')
    .normalize('NFC')
    .replace(/[  -​　]/g, ' ')      // 특수 공백 → 보통 공백
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

/**
 * 문자열을 CP949 바이트로 바꾼다.
 * @returns {Uint8Array}
 * @throws 파일에 쓸 수 없는 글자가 있으면 그 글자를 알려 준다
 */
export function encodeCp949(s) {
  if (!table) table = buildTable();
  const out = [];
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x20 && cp <= 0x7e) { out.push(cp); continue; }
    const code = table.get(ch);
    if (code === undefined) throw new Error(`전자신고 파일에 쓸 수 없는 글자입니다: 「${ch}」 (한자·확장 한글·이모지는 쓸 수 없습니다)`);
    out.push(code >> 8, code & 0xff);
  }
  return Uint8Array.from(out);
}

/** CP949 바이트 → 문자열 (검증·시험용) */
export function decodeCp949(bytes) {
  return new TextDecoder('euc-kr').decode(bytes);
}

/** CP949 로 썼을 때의 바이트 수 (쓸 수 없는 글자는 2바이트로 센다) */
export function cp949Length(s) {
  let n = 0;
  for (const ch of String(s)) n += ch.codePointAt(0) <= 0x7e ? 1 : 2;
  return n;
}
