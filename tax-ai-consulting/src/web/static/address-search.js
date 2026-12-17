/**
 * 주소 검색 작은 창 — 카카오 우편번호 서비스를 이 창 안에 띄우고, 고른 결과만 신고서 창으로 돌려보낸다.
 * 신고서 창이 연 창(window.opener, 같은 사이트)이 있을 때만 카카오 스크립트를 불러온다.
 */
const SCRIPT_URL = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
const WHICH = ['taxpayer', 'asset'];
const $msg = document.getElementById('asMsg');
const say = (t) => { $msg.textContent = t; };

function openerOk() {
  try { return !!window.opener && !window.opener.closed && window.opener.location.origin === location.origin; } catch { return false; }
}

function start() {
  const which = location.hash.slice(1);
  if (!WHICH.includes(which) || !openerOk()) {
    say('이 창은 양도세 신고서 화면의 「주소 검색」 버튼으로 열어 주세요.');
    return;
  }
  const s = document.createElement('script');
  s.src = SCRIPT_URL;
  s.onerror = () => say('카카오 주소 검색을 불러오지 못했습니다. 창을 닫고 신고서의 「동 이름으로 찾기」를 써 주세요.');
  s.onload = () => {
    const P = (window.kakao && window.kakao.Postcode) || (window.daum && window.daum.Postcode);
    if (!P) { say('카카오 주소 검색을 불러오지 못했습니다. 창을 닫고 신고서의 「동 이름으로 찾기」를 써 주세요.'); return; }
    new P({
      width: '100%', height: '100%', shorthand: false,
      oncomplete(d) {
        // 신고서에 필요한 값만 골라 보낸다
        const pick = {};
        for (const k of ['bcode', 'roadAddress', 'jibunAddress', 'autoJibunAddress', 'buildingName', 'apartment', 'zonecode', 'bname']) pick[k] = typeof d[k] === 'string' ? d[k] : '';
        if (openerOk()) window.opener.postMessage({ type: 'kakao-addr', which, pick }, location.origin);
        window.close();
      },
    }).embed(document.getElementById('asWrap'), { autoClose: false });
  };
  document.head.appendChild(s);
}

start();
