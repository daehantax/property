/**
 * 공통 상단 내비게이션 (세목별 2단 구성)
 *
 * 모든 페이지의 <nav class="topnav" data-page="..."> 를 이 스크립트가 채운다.
 *   1단: 세목 그룹 (양도 · 상속 · 증여 · 취득 · 보유 · 건물기준시가 · 세법 동향)
 *   2단: 현재 그룹에 속한 도구 (계산기·판정기)
 * 도구를 추가하려면 GROUPS 에 항목 하나만 넣으면 모든 페이지의 메뉴와
 * index.html 의 「세목별 도구 모음」 이 함께 갱신된다.
 *
 * 페이지 식별: <nav data-page="transfer-heavy"> 처럼 파일명(확장자 제외)을 넣는다.
 * index.html 의 계산기 탭은 index.html#gift 처럼 해시로 구분한다.
 *
 * 1단 세목 버튼을 누르면 index.html#hub-<세목키> 로 이동해, 본문에 그 세목의
 * 하위 메뉴(도구 카드)만 보여 준다. (#groupView 가 있는 index.html 에서만 표시)
 */
(function () {
  // 도구 하나가 여러 화면(탭)으로 이뤄지면 tabs 에 적는다.
  //  - 판정기처럼 별도 페이지인 탭: 각 페이지 상단에 탭 줄(.nav-subtabs)을 그려 한 도구처럼 오간다.
  //  - index.html#해시 탭: 메인 계산기 안의 탭 줄(calculators.js)이 맡으므로 여기서는 활성 표시에만 쓴다.
  const JUDGE_TABS = [
    { href: 'transfer-heavy.html', label: '다주택 중과', desc: '주택수 산정 → 2주택·3주택 중과 여부' },
    { href: 'single-exempt.html', label: '1세대1주택 비과세', desc: '보유·거주요건, 상생임대, 일시적 2주택' },
    { href: 'local-house.html', label: '수도권+지방 2주택 특례', desc: '상속·농어촌·세컨드홈 등 1세대1주택 특례와 종부세 특례' },
    { href: 'marriage-exempt.html', label: '혼인·합가', desc: '혼인 합가 특례(10년)·혼인 2주택' },
    { href: 'redev-exempt.html', label: '재건축·재개발', desc: '조합원입주권 비과세·대체주택 특례' },
  ];
  const GROUPS = [
    {
      key: 'transfer', label: '양도', icon: '📤', color: '#1a5276',
      desc: '양도소득세 계산과 비과세·중과 판정',
      tools: [
        { href: 'index.html#transfer', label: '양도소득세 계산기', desc: '주택·토지·건물 계산 → 그 아래에서 보관함 · 신고서 · 홈택스 전자신고 파일까지 한 화면에서',
          tabs: [{ href: 'index.html#transfer-reform' }, { href: 'index.html#single-ltr' }] },
        { href: 'transfer-heavy.html', label: '비과세·중과 판정기', desc: '다주택 중과 · 1세대1주택 · 수도권+지방 2주택 · 혼인 · 재건축을 한곳에서',
          tabs: JUDGE_TABS },
        { href: 'redev-transfer.html', label: '재건축·재개발 양도세', desc: '입주권·신축주택·청산금·대체주택 양도세 계산',
          tabs: [
            { href: 'redev-transfer.html', label: '재건축·재개발 양도세 계산기' },
            { href: 'clearance-transfer.html', label: '개포래미안 청산금 (2019년 양도분)' },
          ] },
        { href: 'regulated-areas.html', label: '규제지역 연혁', desc: '조정대상지역·투기과열지구·토지거래허가구역 연도별 지정·해제' },
      ],
    },
    {
      key: 'inherit', label: '상속', icon: '📜', color: '#6c3483',
      desc: '상속세 계산과 상속주택 판정',
      tools: [
        { href: 'inherit-tax.html', label: '상속세 계산기', desc: '상속공제(일괄·배우자·금융·동거주택)·세대생략 할증·상속인별 안분' },
        { href: 'local-house.html', label: '상속주택 비과세·중과 판정', desc: '상속주택이 있는 세대의 1세대1주택 특례·중과 주택수 제외' },
        { href: 'rental-lessor.html', label: '사전증여 10년 합산 점검', desc: '상속 개시 시 사전증여 합산 체크리스트' },
      ],
    },
    {
      key: 'gift', label: '증여', icon: '🎁', color: '#0e6655',
      desc: '증여세 계산과 증여 vs 양도 비교',
      tools: [
        { href: 'index.html#gift', label: '증여세 계산기', desc: '증여재산공제·세대생략 할증·신고세액공제' },
        { href: 'scenarios.html', label: '증여 vs 양도 시나리오', desc: '부담부증여·분산증여·공동명의 전환 10종 비교 · 상담 보고서(Word·PDF)' },
      ],
    },
    {
      key: 'acquire', label: '취득', icon: '🏠', color: '#b9770e',
      desc: '취득세 계산과 중과 판정',
      tools: [
        { href: 'acq-heavy.html', label: '취득세 계산기', desc: '매매·증여·상속·신축 세액 계산 · 다주택 8%·12% 중과 · 법인 · 일시적 2주택 · 고급주택' },
        { href: 'regulated-areas.html', label: '규제지역 연혁', desc: '취득일 당시 조정대상지역 여부 확인' },
      ],
    },
    {
      key: 'hold', label: '보유', icon: '🏢', color: '#154360',
      desc: '재산세·종합부동산세 계산, 임대사업자 점검',
      tools: [
        { href: 'jongbu.html', label: '종합부동산세 계산기', desc: '단독 · 부부 공동명의 특례 비교 · 다주택(합산배제·상속·지방 저가주택) · 개편안 비교',
          tabs: [
            { href: 'jongbu.html', label: '통합 계산 (주택 목록)' },
            { href: 'aggr-single.html', label: '단독명의' },
            { href: 'aggr-couple.html', label: '부부 공동명의' },
            { href: 'index.html#aggr', label: '간편계산' },
            { href: 'index.html#aggr-reform', label: '2026 개편안 비교' },
          ] },
        { href: 'property-calc.html', label: '재산세 계산기', desc: '1세대1주택 특례·표준세율·도시지역분',
          tabs: [{ href: 'index.html#property' }] },
        { href: 'rental-lessor.html', label: '주택임대사업자 체크리스트', desc: '말소 전후 특례·2026 개편안 대응·저가양도 판정' },
      ],
    },
    {
      key: 'bldg', label: '건물기준시가', icon: '🏗️', color: '#7b241c',
      desc: '국세청 고시 건물 기준시가 계산 (양도·상속·증여 평가용)',
      tools: [
        { href: 'building-price.html', label: '건물 기준시가 계산기', desc: '2009~2026년 고시(연도 선택) · 구조·용도·위치지수 · 잔가율 · 상속·증여 조정률 · 리모델링 · 기계식주차빌딩' },
      ],
    },
    {
      key: 'law', label: '세법 동향', icon: '📰', color: '#4a235a',
      desc: '개정·시행령·판결·예규 타임라인과 계산 엔진 세법 검증표',
      tools: [
        { href: 'law-updates.html', label: '세법 동향 · 엔진 검증', desc: '계산기에 영향 주는 발표·법령·판결과 엔진 반영 여부' },
      ],
    },
    {
      key: 'consult', label: '상담', icon: '📝', color: '#1b4f72',
      desc: '질의를 넣으면 계산 엔진과 웹 검색으로 상담 보고서 초안 작성 (로그인 필요)',
      tools: [
        { href: 'consult.html', label: '상담 보고서', desc: '질의 → 엔진 계산 + 최신 법령 확인 → 보고서 초안 · 수정 · 확정 · 인쇄 (허용 계정만)' }
      ],
    },
  ];

  const BRAND = '부동산 세무 도구';
  const BASIS = '2026.5.10 시행 기준';

  // 현재 페이지(파일명 + 해시)로 활성 그룹·도구를 찾는다
  function currentPage(nav) {
    const file = nav.dataset.page || (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';
    const hash = location.hash.replace(/^#/, '');
    return { file, hash };
  }
  function hrefMatches(href, page) {
    if (!href) return false;
    const [f, h] = href.replace(/\.html/, '').split('#');
    if (f !== page.file) return false;
    return h ? h === page.hash : true;
  }
  // 도구의 대표 주소나 그 도구에 속한 탭 주소 중 하나라도 현재 페이지면 그 도구가 활성
  function toolMatches(tool, page) {
    return hrefMatches(tool.href, page) || (tool.tabs || []).some((t) => hrefMatches(t.href, page));
  }
  const HUB_PREFIX = 'hub-';
  const hubKey = (hash) => (hash.startsWith(HUB_PREFIX) ? hash.slice(HUB_PREFIX.length) : null);

  function findActive(page) {
    // 0순위: 세목 하위 메뉴 화면(index.html#hub-transfer) → 그 세목, 도구는 선택 없음
    const hk = page.file === 'index' ? hubKey(page.hash) : null;
    if (hk) {
      const g = GROUPS.find((x) => x.key === hk);
      if (g) return { g, t: null };
    }
    // index.html 첫 화면(해시 없음)은 전체 도구 모음(홈) → 활성 도구 없음
    if (page.file === 'index' && !page.hash) return { g: null, t: null };
    // 같은 페이지가 여러 세목에 걸려 있으면(예: 규제지역 연혁) 먼저 나오는 세목을 활성으로 본다
    for (const g of GROUPS) for (const t of g.tools) if (toolMatches(t, page)) return { g, t };
    return { g: null, t: null };
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

  function render(nav) {
    const page = currentPage(nav);
    const { g: active, t: activeTool } = findActive(page);
    const openKey = nav.dataset.open || (active && active.key);
    const open = GROUPS.find((x) => x.key === openKey) || active || GROUPS[0];

    nav.innerHTML = `
      <div class="nav-top">
        <a class="brand" href="index.html">${BRAND} <small>${BASIS}</small></a>
        <button class="nav-toggle" aria-label="메뉴" aria-expanded="false">☰ 메뉴</button>
      </div>
      <div class="nav-groups" role="tablist">
        ${GROUPS.map((g) => `
          <button class="nav-group${g === open ? ' on' : ''}${g === active ? ' here' : ''}" data-key="${g.key}"
                  role="tab" aria-selected="${g === open}" style="--gc:${g.color}">
            <span class="ic">${g.icon}</span>${g.label}
          </button>`).join('')}
      </div>
      <div class="nav-tools" id="navTools"></div>`;

    // 여러 페이지로 이뤄진 도구(판정기 등)면 본문 위에 탭 줄을 그려 한 도구처럼 오가게 한다
    document.querySelectorAll('.nav-subtabs').forEach((el) => el.remove());
    const pageTabs = activeTool && (activeTool.tabs || []).filter((t) => t.label);
    if (pageTabs && pageTabs.length > 1 && page.file !== 'index') {
      const bar = document.createElement('div');
      bar.className = 'nav-subtabs';
      bar.style.setProperty('--gc', active.color);
      bar.innerHTML = `<div class="in"><b>${esc(activeTool.label)}</b>${pageTabs.map((t) =>
        `<a href="${t.href}" class="${hrefMatches(t.href, page) ? 'on' : ''}" title="${esc(t.desc || '')}">${esc(t.label)}</a>`).join('')}</div>`;
      nav.insertAdjacentElement('afterend', bar);
    }

    const toolsEl = nav.querySelector('#navTools');
    const renderTools = (g) => {
      toolsEl.style.setProperty('--gc', g.color);
      toolsEl.innerHTML = `
        <span class="nav-desc"><b>${g.icon} ${g.label}</b> ${esc(g.desc)}</span>
        ${g.tools.map((t) => t.soon
          ? `<span class="nav-tool soon" title="${esc(t.desc)}">${esc(t.label)}</span>`
          : `<a class="nav-tool${t === activeTool ? ' active' : ''}" href="${t.href}" title="${esc(t.desc)}">${esc(t.label)}</a>`).join('')}`;
    };
    renderTools(open);

    // 세목 버튼 → 그 세목의 하위 메뉴 화면(index.html#hub-<키>)으로 이동.
    // 메뉴 줄만 바뀌고 본문은 종전 페이지 그대로 남던 문제를 막는다.
    nav.querySelectorAll('.nav-group').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = `#${HUB_PREFIX}${btn.dataset.key}`;
        if (document.getElementById('groupView')) {
          if (location.hash === target) window.scrollTo({ top: 0, behavior: 'smooth' });
          else location.hash = target;   // hashchange → 메뉴·본문 갱신
        } else {
          location.href = `index.html${target}`;
        }
      });
    });
    nav.querySelector('.nav-toggle').addEventListener('click', (e) => {
      const on = nav.classList.toggle('open');
      e.currentTarget.setAttribute('aria-expanded', on);
    });
    // 같은 페이지 안에서 해시가 바뀌면(메인 계산기 탭 전환) 활성 표시 갱신
    if (!nav.dataset.bound) {
      nav.dataset.bound = '1';
      window.addEventListener('hashchange', () => render(nav));
    }
  }

  // index.html 「세목별 도구 모음」 — <div class="tool-hub"> 가 있으면 채운다
  function renderHub(el) {
    el.innerHTML = GROUPS.map((g) => `
      <section class="hub-sec" style="--gc:${g.color}">
        <h3><span class="ic">${g.icon}</span>${g.label}<small>${esc(g.desc)}</small></h3>
        <div class="hub-list">
          ${g.tools.map((t) => t.soon
            ? `<span class="hub-item soon"><b>${esc(t.label)}</b><span>${esc(t.desc)}</span></span>`
            : `<a class="hub-item" href="${t.href}"><b>${esc(t.label)}</b><span>${esc(t.desc)}</span></a>`).join('')}
        </div>
      </section>`).join('');
  }

  // index.html 세목 하위 메뉴 화면 — #hub-<키> 이면 #groupView 에 그 세목 도구 카드를 그리고
  // 계산기 영역(#calcArea)을 숨긴다. 그 밖의 해시(계산기 탭)면 계산기를 다시 보여 준다.
  function renderGroupView() {
    const view = document.getElementById('groupView');
    if (!view) return;
    const calc = document.getElementById('calcArea');
    const home = document.getElementById('homeView');
    const hash = location.hash.replace(/^#/, '');
    const g = GROUPS.find((x) => x.key === hubKey(hash));
    if (home) home.hidden = !!hash;            // 해시 없음 = 홈(전체 도구 모음)
    if (!g) {
      view.hidden = true;
      view.innerHTML = '';
      if (calc) calc.hidden = !hash;           // 계산기 탭 해시일 때만 계산기 표시
      return;
    }
    view.style.setProperty('--gc', g.color);
    view.innerHTML = `
      <div class="group-head">
        <h1><span class="ic">${g.icon}</span>${esc(g.label)} <small>${esc(g.desc)}</small></h1>
      </div>
      <div class="group-cards">
        ${g.tools.map((t) => `<a class="group-card" href="${t.href}"><b>${esc(t.label)}</b><span>${esc(t.desc)}</span>${
          (t.tabs || []).filter((x) => x.label).length > 1
            ? `<span class="tabs">${t.tabs.filter((x) => x.label).map((x) => `<i>${esc(x.label)}</i>`).join('')}</span>` : ''
        }<em>열기 →</em></a>`).join('')}
      </div>`;
    view.hidden = false;
    if (calc) calc.hidden = true;
  }

  // 외부 조회 사이트 링크 모음 — 모든 페이지 본문(.container) 맨 아래에 그린다.
  // 모두 새 창(target="_blank")에서 열린다. 주소를 바꾸려면 href 만 고치면 된다.
  const LINKS = [
    { href: "https://www.realtyprice.kr/notice/gsindividual/search.htm", label: "개별공시지가" },
    { href: "https://www.realtyprice.kr/notice/gsstandard/search.htm", label: "표준공시지가" },
    { href: "https://www.eum.go.kr/web/ar/lu/luLandDet.jsp", label: "토지이용계획확인서" },
    { href: "https://www.realtyprice.kr/notice/hpindividual/search.htm", label: "개별단독주택가격" },
    { href: "https://www.realtyprice.kr/notice/hpstandard/search.htm", label: "표준단독주택가격" },
    { href: "https://www.realtyprice.kr/notice/town/nfSiteLink.htm", label: "공동주택가격(국교부,2006이후)" },
    { href: "https://mob.tbht.hometax.go.kr/jsonAction.do?actionId=UTBSFAAM12F001", label: "공동주택가격(국세청,2006이전)", hint: "홈택스(모바일 화면) · 2005년 이전 고시분" },
    { href: "https://rt.molit.go.kr/", label: "국토교통부실거래가(매매사례가액)" },
    { href: "https://mob.tbht.hometax.go.kr/jsonAction.do?actionId=UTBSFAAM15F001", label: "건물기준시가(양도)", hint: "홈택스(모바일 화면) · 자동계산" },
    { href: "https://mob.tbht.hometax.go.kr/jsonAction.do?actionId=UTBSFAAM16F001", label: "건물기준시가 (상속,증여)", hint: "홈택스(모바일 화면) · 자동계산" },
    { href: "https://mob.tbht.hometax.go.kr/jsonAction.do?actionId=UTBSFAAM13F001", label: "상업용건물, 오피스텔 기준시가", hint: "홈택스(모바일 화면)" },
    { href: "https://www.wetax.go.kr/tcp/loi/J030401M01.do", label: "골프회원권 기준시가", hint: "위택스 시가표준액 조회 → 「회원권」 선택 (국세청 고시는 2009년 이후 중단)" },
    { href: "https://www.wetax.go.kr/tcp/loi/J030401M01.do", label: "회원권 시가표준액", hint: "위택스 시가표준액 조회 → 「회원권」 선택" },
    { href: "https://www.wetax.go.kr/tcp/loi/J030401M01.do", label: "건축물 시가표준액", hint: "위택스 시가표준액 조회 (서울 소재는 서울시 이택스)" },
  ];
  function renderLinks() {
    const box = document.querySelector('.container');
    if (!box || box.querySelector('.link-box')) return;
    const sec = document.createElement('section');
    sec.className = 'link-box';
    sec.innerHTML = `
      <h3>Link <small>공시가격·기준시가·시가표준액 조회 (새 창에서 열림)</small></h3>
      <ul class="link-list">
        ${LINKS.map((l) => `<li><a href="${l.href}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>${
          l.hint ? `<span>${esc(l.hint)}</span>` : ''}</li>`).join('')}
      </ul>`;
    box.appendChild(sec);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 결과 인쇄 (모든 계산기·판정기 공통)
  //   결과가 화면에 나오면 결과 위에 「🖨 결과 인쇄 / PDF 저장」 버튼을 붙인다.
  //   인쇄할 때는 입력 폼·메뉴를 숨기고 결과만, 가능하면 A4 1쪽에 맞게 축소해서 찍는다.
  //   (브라우저 메뉴의 인쇄(Ctrl+P)로 찍어도 똑같이 동작한다 — beforeprint 이벤트에서 처리)
  //
  //   동작 순서
  //     1) beforeprint: 결과 패널만 남기고 나머지 형제 요소에 .print-hide 를 붙인다
  //     2) 결과 패널 폭을 A4 인쇄 폭(190mm)으로 놓고 높이를 재서, 1쪽(277mm)을 넘으면
  //        zoom 을 5%씩 줄여 가며 맞춘다 (글자가 너무 작아지지 않게 60%까지만)
  //     3) afterprint: 붙였던 클래스·스타일을 모두 되돌린다
  // ─────────────────────────────────────────────────────────────────────────
  const MM = 96 / 25.4;                       // 1mm = 3.78 CSS px
  const PAGE_W = Math.floor(190 * MM);        // A4 210mm − 좌우 여백 10mm×2
  const PAGE_H = Math.floor(277 * MM) - 16;   // A4 297mm − 상하 여백 10mm×2 (오차 여유 16px)
  const MIN_ZOOM = 0.6;
  let printState = null;

  const resultBox = () => document.getElementById('result');
  const resultShown = (el) => !!el && el.style.display !== 'none' && el.innerHTML.trim() !== '' && el.offsetParent !== null;
  const printPanel = (el) => el.closest('.panel') || el;

  function pageTitle() {
    const active = document.querySelector('.nav-tool.active');
    return (active ? active.textContent : document.title.split('—')[0]).trim();
  }

  function preparePrint() {
    const res = resultBox();
    if (printState || !resultShown(res)) return;       // 결과가 없으면 평소처럼 페이지 전체를 인쇄
    const panel = printPanel(res);
    const hidden = [];
    // 결과 패널의 조상들을 따라 올라가며, 형제 요소를 모두 숨긴다
    for (let el = panel; el && el !== document.body; el = el.parentElement) {
      for (const sib of el.parentElement.children) {
        if (sib !== el && !/^(SCRIPT|STYLE|LINK)$/.test(sib.tagName)) { sib.classList.add('print-hide'); hidden.push(sib); }
      }
    }
    // 머리말: 계산기 이름 + 출력일 (페이지가 자체 보고서 머리말(.report-head)을 갖고 있으면 생략)
    let head = null;
    if (!panel.querySelector('.report-head')) {
      head = document.createElement('div');
      head.className = 'print-head';
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      head.innerHTML = `<b>${esc(pageTitle())}</b><span>출력일 ${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}</span>`;
      panel.insertBefore(head, panel.firstChild);
    }
    // 접힌 상세(details)는 펼쳐서 찍는다
    const opened = [...panel.querySelectorAll('details:not([open])')];
    opened.forEach((d) => { d.open = true; });

    document.body.classList.add('print-result');
    panel.classList.add('print-target');
    // 1쪽 맞춤: zoom z 일 때 실제 폭이 PAGE_W 가 되도록 폭을 PAGE_W / z 로 넓혀 가며 높이를 잰다
    // zoom 을 실제로 걸어 본 뒤 화면상 높이(getBoundingClientRect — zoom 이 반영된 값)를 잰다
    const fit = (zoom) => {
      panel.style.width = `${Math.floor(PAGE_W / zoom)}px`;
      panel.style.zoom = String(zoom);
      return panel.getBoundingClientRect().height <= PAGE_H;
    };
    let z = 1;
    while (!fit(z) && z > MIN_ZOOM + 1e-9) z = Math.round((z - 0.05) * 100) / 100;   // 60%에서도 넘치면 여러 쪽으로 나뉜다
    printState = { panel, hidden, head, opened };
  }

  function restorePrint() {
    if (!printState) return;
    const { panel, hidden, head, opened } = printState;
    hidden.forEach((el) => el.classList.remove('print-hide'));
    opened.forEach((d) => { d.open = false; });
    if (head) head.remove();
    panel.classList.remove('print-target');
    panel.style.width = '';
    panel.style.zoom = '';
    document.body.classList.remove('print-result');
    printState = null;
  }

  function initPrint() {
    const res = resultBox();
    if (!res) return;
    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', restorePrint);
    window.TAX_PRINT = { prepare: preparePrint, restore: restorePrint };     // 테스트·디버깅용

    // 결과가 보일 때만 버튼을 보여 준다. 자체 인쇄 버튼이 있는 페이지는 버튼을 또 만들지 않는다.
    const panel = printPanel(res);
    const bar = document.createElement('div');
    bar.className = 'print-bar';
    bar.hidden = true;
    bar.innerHTML = '<button type="button" class="print-btn">🖨 결과 인쇄 / PDF 저장</button><span>입력 화면은 빼고 결과만 A4 1쪽에 맞춰 인쇄합니다</span>';
    bar.querySelector('button').addEventListener('click', () => window.print());
    res.parentElement.insertBefore(bar, res);
    const sync = () => {
      const own = panel.querySelector('#printBtn, .btn-print');
      bar.hidden = !resultShown(res) || !!own;
    };
    new MutationObserver(sync).observe(res, { childList: true, attributes: true, attributeFilter: ['style'] });
    sync();
  }

  function init() {
    initPrint();
    document.querySelectorAll('nav.topnav').forEach(render);
    document.querySelectorAll('.tool-hub').forEach(renderHub);
    renderGroupView();
    renderLinks();
    window.addEventListener('hashchange', renderGroupView);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.TAX_NAV_GROUPS = GROUPS;
})();
