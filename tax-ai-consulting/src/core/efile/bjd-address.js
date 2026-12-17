/**
 * 주소 글자 → 법정동코드 · 지번 · 아파트명·동·호
 *
 * 전자신고 파일(02 주소 · 05 소재지)은 주소를 글자가 아니라 「법정동코드 10자리 + 지번 + 아파트명·동·호」로 받는다.
 * 사용자가 이미 적은 주소 한 줄을 읽어 이 칸들을 채운다.
 *  - 코드표는 행정표준코드관리시스템(code.go.kr)의 「법정동코드 전체자료」에서 폐지되지 않은 코드만 쓴다.
 *  - 코드표는 화면에 함께 실려 있어 주소를 어디에도 보내지 않는다(인터넷 조회 없음).
 *  - 도로명 주소는 지번을 알 수 없어 괄호 안의 동 이름으로 법정동코드만 찾고, 지번은 비워 둔다.
 */

/** 시·도 줄임말 → 코드표 이름 후보 (옛 이름도 받아 준다) */
const SIDO_ALIAS = {
  서울: ['서울특별시'], 서울시: ['서울특별시'], 부산: ['부산광역시'], 부산시: ['부산광역시'], 대구: ['대구광역시'], 대구시: ['대구광역시'],
  인천: ['인천광역시'], 인천시: ['인천광역시'], 광주: ['광주광역시'], 광주시: ['광주광역시', '경기도 광주시'], 대전: ['대전광역시'], 대전시: ['대전광역시'],
  울산: ['울산광역시'], 울산시: ['울산광역시'], 세종: ['세종특별자치시'], 세종시: ['세종특별자치시'],
  경기: ['경기도'], 강원: ['강원특별자치도', '강원도'], 강원도: ['강원특별자치도', '강원도'],
  충북: ['충청북도'], 충남: ['충청남도'], 전북: ['전북특별자치도', '전라북도'], 전라북도: ['전북특별자치도', '전라북도'],
  전남: ['전라남도'], 경북: ['경상북도'], 경남: ['경상남도'], 제주: ['제주특별자치도'], 제주도: ['제주특별자치도'],
};

const norm = (s) => String(s ?? '').replace(/[,，]/g, ' ').replace(/\s+/g, ' ').trim();
/** 시군구 단위 코드(뒤 5자리 00000)는 법정동코드로 쓸 수 없다 */
const isDongLevel = (code) => /^\d{10}$/.test(code) && code.slice(5) !== '00000';

/**
 * 코드표로 찾아보기 색인을 만든다.
 * @param {Array<[string,string]>} rows [법정동코드, 법정동명(전체)] — 폐지 코드는 미리 뺀다
 */
export function buildBjdIndex(rows) {
  const full = new Map();      // 전체 이름 → 코드
  const tail = new Map();      // 앞을 떼어 낸 이름(예: 「분당구 정자동」) → Set(코드)
  for (const [code, name] of rows) {
    if (!isDongLevel(code)) continue;
    const n = norm(name);
    full.set(n, code);
    const t = n.split(' ');
    for (let i = 1; i < t.length; i += 1) {
      const k = t.slice(i).join(' ');
      if (!tail.has(k)) tail.set(k, new Set());
      tail.get(k).add(code);
    }
  }
  const nameOf = new Map([...full].map(([n, c]) => [c, n]));
  return { full, tail, nameOf };
}

/**
 * 동 이름으로 찾기 — 낱말을 모두 포함한 법정동(읍·면·동·리)을 돌려준다. 화면 안의 코드표만 쓴다(밖으로 묻지 않음).
 * @param {ReturnType<typeof buildBjdIndex>} index
 * @param {string} query 예: 「정자동」「분당 정자」「구이면 두현리」
 * @param {number} [limit=12]
 * @returns {{ code:string, name:string }[]} 이름이 짧은(동 단위) 것부터
 */
export function searchBjd(index, query, limit = 12) {
  const words = norm(query).split(' ').filter(Boolean);
  if (!index || !words.length || words.join('').length < 2) return [];
  const out = [];
  for (const [name, code] of index.full) {
    if (words.every((w) => name.includes(w))) out.push({ code, name });
  }
  // 마지막 낱말이 이름 끝(동·리)과 딱 맞는 것을 먼저, 그다음 짧은 이름 순
  const last = words[words.length - 1];
  const tailHit = (n) => (n.split(' ').pop().startsWith(last) ? 0 : 1);
  out.sort((a, b) => tailHit(a.name) - tailHit(b.name) || a.name.split(' ').length - b.name.split(' ').length || a.name.localeCompare(b.name, 'ko'));
  return out.slice(0, limit);
}

/** 토큰 줄의 맨 앞에서 가장 길게 맞는 법정동 이름을 찾는다 */
function matchFrom(index, tokens) {
  const first = tokens[0];
  const heads = SIDO_ALIAS[first] ? SIDO_ALIAS[first].map((h) => h.split(' ')) : [[first]];
  let best = null;
  for (const head of heads) {
    const t = [...head, ...tokens.slice(1)];
    const used = (k) => k - head.length + 1;        // t 의 k개 → 원래 토큰 몇 개를 썼는지
    for (let k = Math.min(t.length, 6); k >= 1; k -= 1) {
      const key = t.slice(0, k).join(' ');
      const c = index.full.get(key);
      if (c) { if (!best || used(k) > best.used) best = { codes: [c], used: used(k) }; break; }
      const s = index.tail.get(key);
      if (s) {
        if (!best || used(k) > best.used) best = { codes: [...s], used: used(k) };
        break;
      }
    }
  }
  return best;
}

/**
 * 주소 한 줄을 읽는다.
 * @param {string} text 예: 「경기도 성남시 분당구 정자동 77-6 가상아파트 105동 1005호」
 * @param {ReturnType<typeof buildBjdIndex>} index
 * @returns {{ ok:boolean, msg:string, bjdCode?:string, bjdName?:string, candidates?:string[],
 *            lot?:string, mountain?:boolean, aptName?:string, aptDong?:string, aptHo?:string, road?:boolean }}
 */
export function parseAddress(text, index) {
  let s = norm(text);
  if (!s) return { ok: false, msg: '주소가 비어 있습니다.' };
  // 괄호 안(도로명 주소의 「(정자동, 가상아파트)」)은 따로 떼어 둔다
  const paren = [...s.matchAll(/\(([^)]*)\)/g)].map((m) => norm(m[1]));
  s = norm(s.replace(/\([^)]*\)/g, ' '));
  const tokens = s.split(' ');

  // 앞에서부터 법정동 이름을 찾는다(맨 앞 토큰이 시·도가 아닐 수도 있어 한 칸씩 밀어 본다)
  let m = null, start = 0;
  for (let i = 0; i < Math.min(tokens.length, 3) && !m; i += 1) { m = matchFrom(index, tokens.slice(i)); start = i; }
  let rest = m ? tokens.slice(start + m.used) : tokens;

  // 도로명 주소: 「…로 123」「…길 45」이면 괄호 안 동 이름으로 다시 찾는다
  const roadAt = rest.findIndex((t, i) => /(로|길)(\d+번?길)?$/.test(t) && /^\d+(-\d+)?$/.test(rest[i + 1] || ''));
  const isRoad = roadAt === 0 || (!m && tokens.some((t, i) => /(로|길)$/.test(t) && /^\d+(-\d+)?$/.test(tokens[i + 1] || '')));
  if (isRoad && paren.length) {
    const dong = paren[0].split(' ')[0];
    const roadIdx = tokens.findIndex((t, i) => /(로|길)(\d+번?길)?$/.test(t) && /^\d+(-\d+)?$/.test(tokens[i + 1] || ''));
    const base = tokens.slice(0, roadIdx >= 0 ? roadIdx : tokens.length);
    // 시군구까지 + 동 이름 → 가장 긴 조합부터
    let mm = null;
    for (let cut = base.length; cut >= 0 && !mm; cut -= 1) {
      for (let i = 0; i < Math.min(cut, 3) && !mm; i += 1) {
        const r = matchFrom(index, [...base.slice(i, cut), dong]);
        if (r && r.used === cut - i + 1) mm = r;
      }
    }
    if (mm) m = mm;
    const after = tokens.slice((roadIdx >= 0 ? roadIdx : 0) + 2);
    const apt = aptParts([...after, ...paren[0].split(' ').slice(1)]);
    return finish(index, m, { lot: '', mountain: false, ...apt, road: true });
  }
  if (isRoad) return { ok: false, msg: '도로명 주소입니다. 법정동을 알 수 있게 괄호 안에 동 이름을 넣어 주세요. 예: 「성남대로 912 (정자동)」', road: true };
  if (!m) return { ok: false, msg: '코드표에서 시·군·구와 읍·면·동(리)을 찾지 못했습니다. 「시·도 시·군·구 읍·면·동 지번」 순서로 적어 주세요.' };

  // 지번: 「산 12-3」「77-6」「77-6번지」
  let mountain = false;
  if (rest[0] === '산') { mountain = true; rest = rest.slice(1); } else if (/^산\d/.test(rest[0] || '')) { mountain = true; rest = [rest[0].slice(1), ...rest.slice(1)]; }
  const lm = (rest[0] || '').match(/^(\d{1,4})(?:-(\d{1,4}))?(?:번지)?$/);
  const lot = lm ? (lm[2] ? `${lm[1]}-${lm[2]}` : lm[1]) : '';
  if (lm) rest = rest.slice(1);
  const apt = aptParts([...rest, ...(paren[0] ? paren[0].split(' ') : [])]);
  return finish(index, m, { lot, mountain: lot ? mountain : false, ...apt, road: false });
}

/** 남은 토큰에서 아파트(건물)명·동·호를 고른다 */
function aptParts(rest) {
  const t = rest.filter(Boolean);
  let aptDong = '', aptHo = '';
  const names = [];
  for (const x of t) {
    let mm;
    if ((mm = x.match(/^(\d{1,4})-(\d{1,5})(호)?$/)) && !aptDong) { aptDong = mm[1]; aptHo = mm[2]; continue; }
    if ((mm = x.match(/^(\d{1,4}|[A-Za-z가-힣]?\d{0,3})동$/)) && /\d/.test(x) && !aptDong) { aptDong = mm[1]; continue; }
    if ((mm = x.match(/^(\d{1,5})호$/)) && !aptHo) { aptHo = mm[1]; continue; }
    if (/^\d+층$/.test(x) || /^(지하)?\d+$/.test(x)) continue;
    names.push(x);
  }
  return { aptName: names.join(' '), aptDong, aptHo };
}

function finish(index, m, parts) {
  if (!m) return { ok: false, msg: '코드표에서 법정동을 찾지 못했습니다.', ...parts };
  if (m.codes.length > 1) {
    return { ok: false, msg: '같은 이름의 법정동이 여러 곳 있습니다. 시·도와 시·군·구를 앞에 붙여 주세요.',
      candidates: m.codes.slice(0, 8).map((c) => `${c} ${index.nameOf.get(c)}`), ...parts };
  }
  const code = m.codes[0];
  const msg = parts.road
    ? '도로명 주소라 지번은 채우지 못했습니다. 등기사항증명서의 지번을 적어 주세요.'
    : (parts.lot ? '' : '지번을 찾지 못했습니다. 지번 칸에 직접 적어 주세요.');
  return { ok: true, msg, bjdCode: code, bjdName: index.nameOf.get(code), ...parts };
}

/**
 * 카카오(다음) 우편번호 검색에서 고른 주소 → 전자신고용 주소 칸.
 * 카카오가 돌려주는 bcode(법정동·법정리 코드 10자리)를 그대로 쓰고, 지번은 지번 주소 끝에서 읽는다.
 * 들어온 값은 다른 창에서 온 것이므로 문자열만 받아 길이를 자르고, 코드는 10자리 숫자만 받는다.
 * @param {object} data 카카오 oncomplete 값 중 일부 { bcode, roadAddress, jibunAddress, autoJibunAddress, buildingName, apartment, zonecode, bname }
 * @param {object|null} index buildBjdIndex 결과 (있으면 코드표 이름을 붙인다)
 */
export function pickFromKakao(data, index = null) {
  const str = (v, n = 200) => (typeof v === 'string' ? norm(v).slice(0, n) : '');
  const d = data && typeof data === 'object' ? data : {};
  const bcode = str(d.bcode, 20);
  if (!/^\d{10}$/.test(bcode)) return { ok: false, msg: '카카오 주소 검색 결과에 법정동코드가 없습니다. 「동 이름으로 찾기」를 써 주세요.' };
  const road = str(d.roadAddress);
  const jibun = str(d.jibunAddress) || str(d.autoJibunAddress);
  const building = str(d.buildingName, 60);
  const bname = str(d.bname, 40);
  // 지번: 지번 주소 맨 끝 「532」「77-6」「산 12-3」
  const lm = jibun.match(/(?:^|\s)(산\s?)?(\d{1,4}(?:-\d{1,4})?)$/);
  const lot = lm ? lm[2] : '';
  const mountain = !!(lm && lm[1]);
  // 신고서 주소 칸: 도로명 주소(법정동·건물명) — 없으면 지번 주소
  const extra = [bname, building].filter(Boolean).join(', ');
  const address = road ? `${road}${extra ? ` (${extra})` : ''}` : (jibun ? `${jibun}${building ? ` ${building}` : ''}` : '');
  const name = index ? index.nameOf.get(bcode) || '' : '';
  return {
    ok: true, bjdCode: bcode, bjdName: name, lot, mountain, address,
    aptName: d.apartment === 'Y' ? building : '',
    zonecode: /^\d{5}$/.test(str(d.zonecode, 10)) ? str(d.zonecode, 10) : '',
    msg: lot ? '' : '지번을 받지 못했습니다. 등기사항증명서의 지번을 적어 주세요.',
  };
}

/**
 * 화면에 싣는 압축 코드표를 풀어 [코드, 전체 이름] 목록으로 만든다.
 * 형식: 시·군·구마다 한 줄 「앞5자리=시군구 이름;뒤5자리=읍면동(리) 이름;…」 (이름 앞 ! = 전체 이름)
 */
export function decodeBjdTable(data) {
  const rows = [];
  for (const line of String(data || '').split('\n')) {
    if (!line) continue;
    const [head, ...items] = line.split(';');
    const [p5, sgg] = head.split('=');
    for (const it of items) {
      const [c5, name] = it.split('=');
      rows.push([p5 + c5, name.startsWith('!') ? name.slice(1) : `${sgg} ${name}`]);
    }
  }
  return rows;
}

/** [코드, 전체 이름] 목록 → 압축 코드표 (scripts/build-bjd-table.js 가 쓴다) */
export function encodeBjdTable(rows) {
  const names = new Map(rows);
  const groups = new Map();
  for (const [code, name] of rows) {
    if (!isDongLevel(code)) continue;
    const p5 = code.slice(0, 5);
    const parent = names.get(`${p5}00000`);
    const n = norm(name);
    const local = parent && n.startsWith(`${norm(parent)} `) ? n.slice(norm(parent).length + 1) : null;
    if (!groups.has(p5)) groups.set(p5, { sgg: local != null ? norm(parent) : '', items: [] });
    const g = groups.get(p5);
    g.items.push(g.sgg && local != null ? `${code.slice(5)}=${local}` : `${code.slice(5)}=!${n}`);   // ! = 전체 이름
  }
  return [...groups].sort().map(([p5, g]) => `${p5}=${g.sgg};${g.items.join(';')}`).join('\n');
}
