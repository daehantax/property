#!/usr/bin/env node
/**
 * 화면 스모크 테스트 — 배포되는 정적 사이트(dist/)의 전 페이지가 실제로 동작하는지 매일 점검한다.
 *
 * 점검 내용:
 *   1) 20개 페이지 전부: 로드 시 자바스크립트 에러 0건
 *   2) 계산기·판정기 14개 페이지 (+ 메인 화면 세목 하위 메뉴 전환): 기본 입력값으로 [계산하기/판정하기] 클릭 → #result 에 결과 표시
 *   3) 세법 동향 페이지: 타임라인 항목이 1건 이상 렌더링
 *
 * 사용법:  npm run build:static && node scripts/smoke-test.js
 * Chromium 경로: CHROMIUM_PATH 환경변수 → /opt/pw-browsers/chromium → playwright 기본 캐시 순으로 탐색.
 * 실패 시 종료코드 1 (CI 알림용).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');

// { 페이지, 누를 버튼(없으면 로드만), 결과 확인 방법 }
const PAGES = [
  { html: 'index.html', tabs: ['gift', 'transfer', 'transfer-reform', 'single-ltr', 'property', 'aggr', 'aggr-reform'], btn: '#calcBtn', hubCheck: true },
  { html: 'transfer-heavy.html', btn: '#judgeBtn' },
  { html: 'acq-heavy.html', btn: '#judgeBtn' },
  { html: 'single-exempt.html', btn: '#judgeBtn' },
  { html: 'redev-exempt.html', btn: '#judgeBtn' },
  { html: 'redev-transfer.html', btn: '#calcBtn' },
  { html: 'marriage-exempt.html', btn: '#judgeBtn' },
  { html: 'local-house.html', btn: '#judgeBtn' },
  { html: 'jongbu.html', btn: '#calcBtn' },
  { html: 'aggr-single.html', btn: '#calcBtn' },
  { html: 'aggr-couple.html', btn: '#calcBtn' },
  { html: 'property-calc.html', btn: '#calcBtn' },
  { html: 'inherit-tax.html', btn: '#calcBtn' },
  { html: 'clearance-transfer.html', btn: '#calcBtn' },
  { html: 'building-price.html', btn: '#calcBtn' },
  { html: 'transfer-report.html', report: true },
  { html: 'address-search.html', expectSelector: '#asMsg:not(:empty)' },   // 신고서에서 열지 않으면 안내만 보이고 카카오를 부르지 않는다
  { html: 'consult.html', expectSelector: '#loginPanel:not([hidden])' },   // 로그인 전에는 로그인 칸만 보인다
  { html: 'aggr-home.html' },
  { html: 'scenarios.html' },
  { html: 'rental-lessor.html' },
  { html: 'regulated-areas.html', expectSelector: '#raEvents table' },
  { html: 'law-updates.html', expectSelector: '#timeline article' },
];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function serve(dir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = path.join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
      if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      res.end(fs.readFileSync(f));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  if (fs.existsSync('/opt/pw-browsers/chromium')) return '/opt/pw-browsers/chromium';
  return undefined; // playwright-core가 기본 캐시(~/.cache/ms-playwright)에서 찾는다
}

const failures = [];
const note = (page, msg) => { failures.push(`${page}: ${msg}`); console.log(`  ✗ ${page} — ${msg}`); };

const srv = await serve(dist);
const base = `http://127.0.0.1:${srv.address().port}`;
const exe = findChromium();
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
console.log(`▶ 스모크 테스트 시작 (${PAGES.length}개 페이지, ${base})`);

for (const spec of PAGES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const jsErrors = [];
  page.on('pageerror', (e) => jsErrors.push(String(e)));
  page.on('console', (m) => {
    // 외부 리소스(배지 이미지 등) 로드 실패는 무시하고 코드 에러만 잡는다
    if (m.type() === 'error' && !/Failed to load resource|net::/i.test(m.text())) jsErrors.push(m.text());
  });

  try {
    const resp = await page.goto(`${base}/${spec.html}`, { waitUntil: 'load', timeout: 15000 });
    if (!resp || !resp.ok()) { note(spec.html, `HTTP ${resp ? resp.status() : '응답 없음'}`); await page.close(); continue; }
    await page.waitForTimeout(300);

    if (spec.tabs) {
      // 메인 계산기: 세목 탭마다 계산 실행
      // 홈(해시 없음): 전체 도구 모음이 보이고 계산기는 숨겨져야 한다
      if (!(await page.isVisible('#homeView .hub-item').catch(() => false))) note(spec.html, '홈 도구 모음이 표시되지 않음');
      for (const tab of spec.tabs) {
        await page.goto(`${base}/${spec.html}#${tab}`, { waitUntil: 'load' });
        await page.reload({ waitUntil: 'load' });
        await page.waitForTimeout(200);
        await page.click(spec.btn);
        await page.waitForTimeout(300);
        const txt = await page.textContent('#result').catch(() => '');
        if (!txt || !txt.includes('원')) note(spec.html, `[${tab}] 계산 결과가 표시되지 않음`);
        if (tab === 'transfer') {
          // 양도세: 자산 유형(토지·비사업용 토지·건물)마다 계산, 주택 전용 입력은 숨겨져야 한다
          for (const asset of ['토지', '비사업토지', '건물']) {
            await page.selectOption('#fields [data-name="assetType"]', asset);
            await page.click(spec.btn);
            await page.waitForTimeout(200);
            const t2 = await page.textContent('#result').catch(() => '');
            if (!t2 || !t2.includes('양도소득세')) note(spec.html, `[transfer/${asset}] 계산 결과가 표시되지 않음`);
            if (await page.isVisible('#fields [data-name="isWvr"]')) note(spec.html, `[transfer/${asset}] 주택 전용 입력이 숨겨지지 않음`);
          }
          // 한 번 입력 → 같은 탭 아래 신고서·전자신고 화면에 그대로 채워지는지 (감면 포함), 다시 계산하면 따라 바뀌는지
          await page.selectOption('#fields [data-name="assetType"]', '토지');
          // 「⑤ 조특법 감면」 묶음은 처음에 접혀 있으니 펼친 뒤 고른다
          const ctaGroup = page.locator('#fields .form-group', { has: page.locator('[data-name="ctaKind"]') });
          if (await ctaGroup.evaluate((g) => g.classList.contains('collapsed'))) await ctaGroup.locator('.sec-toggle').click();
          await page.selectOption('#fields [data-name="ctaKind"]', 'farm8');
          await page.click(spec.btn);
          await page.waitForTimeout(200);
          // 두 갈래 버튼(상담 기록 저장 / 신고서로 이어가기)이 같은 크기로 한 줄에 나란히 있는지
          const [bs, bo] = await Promise.all(['#saveConsultBtn', '#openReportBtn'].map((q) => page.locator(q).boundingBox()));
          if (!bs || !bo || Math.abs(bs.width - bo.width) > 2 || Math.abs(bs.height - bo.height) > 2 || Math.abs(bs.y - bo.y) > 2) note(spec.html, `[transfer] 두 버튼 크기·줄이 맞지 않음 (${JSON.stringify([bs, bo])})`);
          // 「상담 기록으로 저장」 → 아래 보관함의 상담 기록 목록에 고객 이름과 함께 들어가는지
          await page.fill('#recClient', '가상고객');
          await page.click('#saveConsultBtn');
          const fr = page.frameLocator('#reportFrame');
          await fr.locator('#trBox').waitFor({ timeout: 8000 });
          await page.waitForTimeout(500);
          const boxTxt = await fr.locator('#trBox').textContent().catch(() => '');
          if (!boxTxt.includes('가상고객') || !boxTxt.includes('상담만')) note(spec.html, '[transfer→보관함] 상담 기록이 고객 이름과 함께 목록에 들어가지 않음');
          await page.click('#openReportBtn');
          await fr.locator('[data-p="asset.kind"]').waitFor({ timeout: 8000 });
          await page.waitForTimeout(500);
          const got = await fr.locator('[data-p="asset.kind"]').inputValue().catch(() => '');
          const cta = await fr.locator('[data-p="adjust.cta.kind"]').inputValue().catch(() => '');
          if (got !== '토지' || cta !== 'farm8') note(spec.html, `[transfer→신고서] 계산기 값이 신고서에 채워지지 않음 (자산 ${got}, 감면 ${cta})`);
          await page.fill('#fields [data-name="marketPrice"]', '777,000,000');
          await page.click(spec.btn);
          await page.waitForTimeout(500);
          const sp = await fr.locator('[data-p="amounts.salePrice"]').inputValue().catch(() => '');
          if (sp.replace(/\D/g, '') !== '777000000') note(spec.html, `[transfer→신고서] 다시 계산한 양도가액이 신고서에 반영되지 않음 (${sp})`);
          const leak2 = await page.evaluate(() => localStorage.length + sessionStorage.length);
          if (leak2) note(spec.html, '[transfer→신고서] 브라우저 저장소에 값이 남음');
        }
      }
      // 상단 세목 버튼 → 본문이 그 세목 하위 메뉴(도구 카드)로 바뀌어야 한다
      if (spec.hubCheck) {
        await page.click('.nav-group[data-key="transfer"]');
        await page.waitForTimeout(200);
        const hubOn = await page.isVisible('#groupView .group-card').catch(() => false);
        const calcOff = !(await page.isVisible('#calcArea').catch(() => true));
        if (!hubOn || !calcOff) note(spec.html, '세목(양도) 클릭 후 하위 메뉴 화면이 표시되지 않음');
      }
    } else if (spec.btn) {
      await page.click(spec.btn);
      await page.waitForTimeout(400);
      const visible = await page.isVisible('#result').catch(() => false);
      const txt = visible ? await page.textContent('#result').catch(() => '') : '';
      if (!visible || !txt.trim()) note(spec.html, '버튼 클릭 후 #result 가 비어 있음');
      // 결과 인쇄(nav.js): 인쇄 준비 → 결과 패널만 남고 → 되돌리면 흔적이 없어야 한다
      const pr = await page.evaluate(() => {
        if (!window.TAX_PRINT) return 'TAX_PRINT 없음';
        window.TAX_PRINT.prepare();
        const t = document.querySelector('.print-target');
        if (!t || !t.style.zoom) return '인쇄 준비 후 결과 패널(.print-target)이 잡히지 않음';
        window.TAX_PRINT.restore();
        return document.querySelector('.print-hide, .print-target, .print-head') ? '인쇄 후 화면이 원래대로 돌아오지 않음' : '';
      });
      if (pr) note(spec.html, `인쇄: ${pr}`);
    } else if (spec.report) {
      // 양도세 신고서: 가상 예시 → 신고서 작성 → 전자신고 파일 생성까지, 그리고 개인정보 원칙 점검
      const csp = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content').catch(() => null);
      // 외부 통신은 전부 막혀 있어야 한다 (보관함은 PC 파일로만 저장)
      if (!csp || !/connect-src 'none'/.test(csp)) note(spec.html, 'CSP가 외부 통신(connect-src)을 막지 않음');
      const reqs = [];
      page.on('request', (r) => { if (!r.url().startsWith(base) && !/^(blob|data):/.test(r.url())) reqs.push(r.url()); });
      await page.click('#demoBtn');
      // 입력 화면 정리(2026-12-17): 주민번호 검증 표시 · 주소 칸 아래 법정동 찾기 · 지분 한 칸 · 음영 항목 안내 · 등기원인 접기
      const rrnSt = await page.getAttribute('#trForm [data-id-st="taxpayer.rrn"]', 'class').catch(() => '');
      if (!/\b(ok|warn)\b/.test(rrnSt || '')) note(spec.html, `주민번호 검증 표시가 나오지 않음 (${rrnSt})`);
      // 주소는 칸마다 「주소 검색」 하나만 — 법정동코드 직접 넣기 칸·동 이름 찾기는 없앴다 (2026-12-17 석제 님 요청)
      if (await page.locator('#trForm [data-p$="Addr.bjdCode"], #trForm .bjd-find, #trForm [data-fold^="code-"]').count()) note(spec.html, '법정동코드 직접 넣기가 아직 화면에 있음');
      for (const w of ['taxpayer', 'asset']) {
        if ((await page.locator(`#trForm [data-addr-box="${w}"] [data-kakao-addr]`).count()) !== 1) note(spec.html, `${w} 주소에 주소 검색 버튼이 하나가 아님`);
      }
      if (await page.locator('#trForm [data-p="taxpayer.email"], #trForm [data-p="asset.regNo"]').count()) note(spec.html, '없앤 칸(전자우편·부동산고유번호)이 보임');
      if (!/✔/.test(await page.textContent('#trForm [data-addr-box="taxpayer"] .addr-msg').catch(() => ''))) note(spec.html, '가상 예시 주소에서 법정동을 찾지 못함');
      // 세무대리인 고정값 (대한세무법인) — 처음부터 채워져 있고 접혀 있다
      if ((await page.inputValue('#trForm [data-p="agent.name"]').catch(() => '')) !== '대한세무법인') note(spec.html, '세무대리인 고정값(대한세무법인)이 채워지지 않음');
      if (await page.locator('#trForm details[data-fold$="-agent"][open]').count()) note(spec.html, '세무대리인 고정값 묶음이 처음부터 펼쳐져 있음');
      if (!(await page.locator('#trForm .share [data-p="asset.shareDen"]').count())) note(spec.html, '지분 칸(분자/분모 한 칸)이 없음');
      if (!(await page.locator('#trForm .shade-note').count())) note(spec.html, '부표3 음영 항목(매입가액 등) 안내가 없음');
      if (await page.locator('#trForm details[data-fold$="-reg"][open]').count()) note(spec.html, '등기원인 코드 묶음이 처음부터 펼쳐져 있음');
      // 카카오 주소 검색(2026-12-17): 작은 창이 열리고, 고른 결과만 돌아와 법정동코드·지번이 채워지는지.
      // 실제 카카오 대신 같은 모양의 가짜 스크립트를 넣어 시험한다 (가상 주소).
      await page.context().route(/^https:\/\/t1\.(kakaocdn|daumcdn)\.net\//, (route) => route.fulfill({ contentType: 'text/javascript', body:
        'window.kakao={Postcode:function(o){this.embed=function(){setTimeout(function(){o.oncomplete({bcode:"4113510300",roadAddress:"경기도 성남시 분당구 가상로 1",jibunAddress:"경기도 성남시 분당구 정자동 7-7",buildingName:"가상빌라",apartment:"Y",zonecode:"00000",bname:"정자동"});},50);};}};' }));
      const [pop] = await Promise.all([page.waitForEvent('popup', { timeout: 5000 }), page.click('#trForm [data-kakao-addr="asset"]')]);
      const popReqs = [];
      pop.on('request', (r) => popReqs.push(r.url()));
      await pop.waitForEvent('close', { timeout: 5000 }).catch(() => note(spec.html, '카카오 주소 검색 창이 결과를 보낸 뒤 닫히지 않음'));
      await page.waitForTimeout(200);
      const kCode = ((await page.textContent('#trForm [data-addr-box="asset"] .addr-msg.ok').catch(() => '')) || '').match(/\d{10}/)?.[0] || '';
      const kLot = await page.inputValue('#trForm [data-p="efile.assetAddr.lot"]').catch(() => '');
      const kAddr = await page.inputValue('#trForm [data-p="asset.address"]').catch(() => '');
      if (kCode !== '4113510300' || kLot !== '7-7' || !kAddr.includes('가상로 1')) note(spec.html, `카카오 주소 검색 결과가 채워지지 않음 (${kCode}, ${kLot}, ${kAddr})`);
      if (popReqs.some((u) => /rrn|%EA%B0%80%EC%83%81%EC%96%91%EB%8F%84%EC%9D%B8/.test(u))) note(spec.html, '주소 검색 창 요청에 신고서 값이 실림');
      await page.click('#calcBtn');
      await page.waitForTimeout(300);
      const head = await page.textContent('#trResult .result-headline').catch(() => '');
      if (!/납부할 세액/.test(head || '')) note(spec.html, '신고서 결과가 표시되지 않음');
      if (await page.locator('#trResult .ef-bad').count()) note(spec.html, `가상 예시에서 빨간 오류가 나옴 (${await page.textContent('#trResult .ef-bad').catch(() => '')})`);
      // 주민등록번호는 석제 님 요청(2026-12)으로 신고서 화면에 전체 표시한다
      const mainPane = await page.textContent('[data-pane="main"]');
      if (!/\d{6}-\d{7}/.test(mainPane)) note(spec.html, '신고서 화면에 주민등록번호가 표시되지 않음');
      // 「신고서 · 전자신고 파일 만들기」 한 번에 파일까지 (2026-12-17 석제 님 요청)
      const fname = await page.getAttribute('#efileLink', 'download').catch(() => null);
      if (!/^\d{8}C116300\.01$/.test(fname || '')) note(spec.html, `전자신고 파일이 함께 만들어지지 않음 (${await page.textContent('#efileBox').catch(() => '')})`);
      // 신고서(법정 서식) PDF 저장 버튼이 전자신고 파일 내려받기 옆에 있어야 한다 (2026-12-17 석제 님 요청)
      if (!(await page.locator('#efileBox .ef-actions #efileLink + #printFull').count())) note(spec.html, '신고서 PDF 저장 버튼이 전자신고 파일 옆에 없음');
      // 빈 칸이 있으면 빨간 상자에 무엇이 빠졌는지 나오고, 누르면 그 칸으로 간다
      await page.fill('#trForm [data-p="taxpayer.phone"]', '');
      await page.click('#calcBtn');
      await page.waitForTimeout(300);
      if (!(await page.locator('#trResult .ef-bad [data-goto="taxpayer.phone"]').count())) note(spec.html, '빈 칸(전화번호)이 빨간 오류 상자에 나오지 않음');
      if (await page.locator('#efileLink').count()) note(spec.html, '빈 칸이 있는데도 전자신고 파일 내려받기가 나옴');
      const red = await page.evaluate(() => { const e = document.querySelector('.ef-bad-h'); return e ? getComputedStyle(e).color : ''; });
      if (!/rgb\(1[5-9]\d|rgb\(2\d\d/.test(red)) note(spec.html, `오류 상자 글씨가 빨간색이 아님 (${red})`);
      const leak = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie.length, url: location.search + location.hash }));
      if (leak.ls || leak.ss || leak.ck || leak.url) note(spec.html, `브라우저 저장소·주소에 값이 남음 ${JSON.stringify(leak)}`);
      if (reqs.length) note(spec.html, `외부 요청 ${reqs.length}건 — ${reqs[0]}`);
      page.once('dialog', (d) => d.accept());   // 입력을 고친 뒤라 「지울까요?」 확인창이 뜬다
      await page.click('#clearBtn');
      if (await page.inputValue('#f_taxpayer_rrn') !== '') note(spec.html, '모두 지우기 후 주민등록번호가 남음');
    } else if (spec.expectSelector) {
      const n = await page.locator(spec.expectSelector).count();
      if (n < 1) note(spec.html, `${spec.expectSelector} 렌더링 0건`);
    }

    if (jsErrors.length) note(spec.html, `JS 에러 ${jsErrors.length}건 — ${jsErrors[0]}`);
    if (!failures.some((f) => f.startsWith(spec.html))) console.log(`  ✓ ${spec.html}`);
  } catch (e) {
    note(spec.html, `예외: ${e.message}`);
  }
  await page.close();
}

await browser.close();
srv.close();

if (failures.length) {
  console.error(`\n✗ 스모크 테스트 실패 ${failures.length}건:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\n✔ 스모크 테스트 전부 통과 (${PAGES.length}개 페이지)`);
