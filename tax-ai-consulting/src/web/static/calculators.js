/**
 * 세금 계산기 (메인 페이지) — 세목별 단독 계산기
 *
 * 증여세·양도소득세·재산세·종합부동산세를 각각 독립 계산한다.
 * 계산 엔진(src/core)을 브라우저에서 직접 실행하며, 계산 내역은
 * 결정적 포매터(renderCalcSteps)로 단계별 표시한다. 서버·AI 불필요.
 */

import { calcGiveTax }       from '../../core/gift-tax.js';
import {
  calcSaleIncomeTax, compareSaleIncomeTaxReform2026, calcSaleIncomeTaxDetailed, holdingPeriod, EXPENSE_ITEMS,
} from '../../core/transfer-tax.js';
import { judgeExemptRequirementByYears } from '../../core/single-house-exempt.js';
import { calcPropertyTax }   from '../../core/property-tax.js';
import { calcAggrTax, calcAggrTaxCouple, compareAggrTaxReform2026 } from '../../core/comprehensive-tax.js';
import { renderCalcSteps }   from '../../report/calc-steps.js';
import { createRecord }      from '../../core/transfer-record.js';
import { calcCtaReduction, CTA_REDUCTIONS } from '../../core/cta-reductions.js';
import { marked }            from 'marked';

const $ = (id) => document.getElementById(id);
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const fmt = (n) => Number(n).toLocaleString('ko-KR');

const KOREAN_UNIT = (n) => {
  n = Number(n);
  if (!isFinite(n) || n === 0) return '';
  const eok = Math.floor(n / 100000000);
  const man = Math.round((n % 100000000) / 10000);
  let s = '';
  if (eok) s += eok.toLocaleString('ko-KR') + '억';
  if (man) s += (s ? ' ' : '') + man.toLocaleString('ko-KR') + '만';
  return s ? s + '원' : n.toLocaleString('ko-KR') + '원';
};

const money = (name, label, def) => ({ name, label, type: 'money', default: def });
const int = (name, label, def) => ({ name, label, type: 'int', default: def });
const sel = (name, label, options, def) => ({ name, label, type: 'select', options, default: def });
const date = (name, label, def) => ({ name, label, type: 'date', default: def });
/** 입력 묶음 제목 (값 없음) */
/** 입력 묶음 제목. optional 이면 처음에는 접혀 있다 (제목을 누르면 펼쳐짐) */
const section = (label, note = '', opt = {}) => ({ type: 'section', label, note, optional: !!opt.optional });
/** 조건부 표시: showIf(v) 가 false 면 그 입력을 숨긴다 */
const when = (showIf, ...fields) => fields.map((f) => ({ ...f, showIf }));

const pad2 = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const TODAY = isoOf(new Date());
const yearsAgo = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return isoOf(d); };
const isHouse = (v) => v.assetType === '주택';
const yn = (name, label) => sel(name, label, [{ value: 'no', label: '아니오' }, { value: 'yes', label: '예' }], 'no');
const ctaIs = (k) => (v) => v.ctaKind === k;

/**
 * 계산기 정의. 각 항목:
 *   fields: 입력 스펙
 *   run(v): { headline, sub, computation:{kind,label,result} }
 * 새 계산기를 추가하려면 이 배열에 항목 하나만 넣으면 된다.
 */
const CALCULATORS = [
  {
    id: 'gift', name: '증여세', group: 'gift',
    intro: '수증자 관계별 증여재산공제와 누진세율, 세대생략 할증, 신고세액공제(3%)를 반영합니다.',
    fields: [
      sel('rel', '수증자 관계', [
        { value: 1, label: '자녀(직계비속)' },
        { value: 2, label: '배우자' },
        { value: 3, label: '부모(직계존속)' },
        { value: 4, label: '기타 친족' },
        { value: 5, label: '타인' },
      ], 1),
      sel('skip', '세대생략 여부', [
        { value: 2, label: '일반 증여' },
        { value: 1, label: '세대생략 증여(손자녀 등)' },
      ], 2),
      money('giftPrice', '증여재산가액(시가)', 500_000_000),
      int('age', '수증자 나이(만)', 30),
    ],
    run: (v) => {
      const r = calcGiveTax(v.rel, v.skip, v.giftPrice, v.age);
      return {
        headline: r.tax, headlineLabel: '납부할 증여세',
        sub: `과세표준 ${won(r.breakdown.taxBase)} · 세율 ${(r.breakdown.taxRate * 100).toFixed(0)}%`,
        computation: { kind: 'gift', label: '증여세', result: r },
      };
    },
  },
  {
    id: 'transfer', name: '양도소득세', group: 'transfer',
    intro: '<b>주택·토지·건물·분양권</b>의 양도소득세를 계산합니다(조합원입주권은 「재개발·재건축 양도세」 계산기).  취득일·양도일을 달력에서 고르면 보유기간이 자동 계산되고, '
      + '취득세·중개수수료·자본적 지출 등 필요경비를 항목별로 넣을 수 있습니다. '
      + '비사업용 토지 추가과세(+10%p), 단기양도·미등기 세율, 1세대1주택 비과세(12억), 조정지역 다주택 중과를 반영합니다. '
      + '8년 자경농지·농지대토·공익사업 수용·장기임대주택 감면(조특법)은 요건·감면율·감면종합한도·농어촌특별세까지 계산합니다.',
    fields: [
      section('① 양도 자산'),
      sel('assetType', '자산 유형', [
        { value: '주택', label: '주택' },
        { value: '토지', label: '토지 (사업용 — 농지·대지 등)' },
        { value: '비사업토지', label: '비사업용 토지 (추가과세 +10%p)' },
        { value: '건물', label: '건물 (상가·사무실 등 주택 외)' },
        { value: '분양권', label: '분양권 (주택 분양권 — 1년 미만 70%, 1년 이상 60%)' },
      ], '주택'),
      ...when((v) => v.assetType !== '분양권',
        sel('unregistered', '등기 여부', [
          { value: 0, label: '등기된 자산 (일반)' },
          { value: 1, label: '미등기 양도 (70% · 공제·비과세 배제)' },
        ], 0),
      ),

      section('② 양도·취득 내용', '날짜 칸을 누르면 달력이 열립니다.'),
      date('saleDate', '양도일 (잔금일·등기접수일 중 빠른 날)', TODAY),
      money('marketPrice', '양도가액 (실제 판 금액)', 1_500_000_000),
      date('acqDate', '취득일 (잔금일·등기접수일 중 빠른 날)', yearsAgo(10)),
      money('basePrice', '취득가액 (실제 산 금액)', 800_000_000),

      section('③ 필요경비', '증빙이 있는 금액만 넣으세요. 없으면 0으로 둡니다.'),
      money('acqTax', '취득세 (농특세·지방교육세 포함)', 0),
      money('acqLegalFee', '법무사 수수료·등기비용', 0),
      money('acqBrokerFee', '취득 시 중개수수료', 0),
      money('capitalExpense', '자본적 지출 (확장·샤시·보일러 교체 등)', 0),
      money('saleBrokerFee', '양도 시 중개수수료', 0),
      money('otherExpense', '기타 (신고서 작성비용·명도비 등)', 0),

      ...when(isHouse,
        section('④ 주택 추가 정보', '비과세·중과 판정에 쓰입니다.'),
        sel('isWvr', '주택 구분 (비과세 판정)', [
          { value: '다주택', label: '다주택 (비과세 아님)' },
          { value: '1세대1주택', label: '1세대1주택 (12억 비과세)' },
          { value: '기타', label: '기타 (1주택이나 비과세 요건 미충족 등)' },
        ], '다주택'),
        int('stayPeriod', '거주기간 (년)', 0),
      ),
      ...when((v) => isHouse(v) && v.isWvr === '1세대1주택',
        sel('acqAdj', '취득 당시 조정대상지역 (거주요건)', [
          { value: 'adj', label: '조정지역 취득 (2017.8.3 이후) → 2년 거주 필요' },
          { value: 'non', label: '비조정지역 취득 → 거주요건 없음' },
          { value: 'saengsang', label: '조정지역 취득이나 상생임대주택 특례 충족 → 거주요건 면제' },
        ], 'adj'),
      ),
      ...when((v) => isHouse(v) && v.isWvr === '다주택',
        int('ownCount', '보유 주택수 (중과 판정 주택수)', 2),
        sel('isAdj', '양도 당시 조정대상지역 (다주택 중과)', [{ value: 1, label: '조정지역' }, { value: 0, label: '비조정지역' }], 1),
      ),
      ...when((v) => v.assetType !== '분양권' && v.unregistered !== 1,
        section('⑤ 조특법 감면', '해당하면 고르세요. 요건·감면율·감면종합한도(§133)·농어촌특별세를 법령대로 계산합니다.', { optional: true }),
        sel('ctaKind', '감면 종류', [
          { value: '', label: '해당 없음' },
          ...Object.entries(CTA_REDUCTIONS).map(([k, c]) => ({ value: k, label: `${c.label} (${c.art}) — ${c.assets.filter((a) => a !== '비사업토지').join('·')}` })),
        ], ''),
      ),
      ...when(ctaIs('farm8'),
        int('farmYears', '자경기간 (년) — 사업소득+총급여 3,700만원 이상인 해는 빼고', 8),
        yn('resident', '농지 소재 시·군·구, 연접 시·군·구 또는 30km 이내 거주하며 경작'),
        yn('directFarm', '직접 경작 (상시 종사 또는 농작업 1/2 이상 자기 노동)'),
        yn('zonedOver3y', '시의 주거·상업·공업지역에 편입된 지 3년이 지남 (감면 제외)'),
      ),
      ...when(ctaIs('swap'),
        int('prevFarmYears', '종전 농지 거주·경작 기간 (년, 4년 이상)', 4),
        int('totalFarmYears', '종전 + 새 농지 경작기간 합계 (년, 8년 이상)', 8),
        yn('timingOk', '새 농지 취득과 종전 농지 양도 사이 1년 이내 (수용 등 2년)'),
        yn('areaValueOk', '새 농지 면적 2/3 이상 또는 가액 1/2 이상'),
        yn('newFarmStarted', '1년 안에 새 농지 소재지에 거주하며 경작 시작'),
      ),
      ...when(ctaIs('public'),
        yn('acquired2y', '사업인정고시일(그 전 양도면 양도일)부터 2년 이전에 취득'),
        money('compCash', '현금 보상액 (15%)', 0),
        money('compBond', '채권 보상액 (20%)', 0),
        money('compBond3', '채권 — 3년 이상 만기보유 특약 (35%)', 0),
        money('compBond5', '채권 — 5년 이상 만기보유 특약 (45%)', 0),
        yn('selfFarmed', '본인이 직접 경작한 농지 (농특세 비과세)'),
        yn('sunsetConfirmed', '2027년 이후 양도면 — §77 적용기한 연장을 직접 확인함'),
      ),
      ...when(ctaIs('rental97'),
        yn('nationalHousing', '국민주택 (딸린 토지 건물 연면적 2배 이내)'),
        yn('builtOk', '1986~2000년 신축 (또는 1985년 이전 신축 미입주 공동주택)'),
        yn('rentStartBy2000', '2000.12.31 이전 임대 개시'),
        int('rentYears', '임대기간 (년, 5년 이상 50%·10년 이상 100%)', 5),
        yn('fullExempt', '건설임대 5년 이상 또는 1995년 이후 취득·미입주 매입임대 5년 이상 (면제)'),
      ),
      ...when((v) => !!v.ctaKind && v.assetType !== '분양권' && v.unregistered !== 1,
        money('reducibleIncome', '감면대상 양도소득금액 — 0이면 전액 (주거지역 편입 등 일부만 감면이면 입력)', 0),
        money('priorYear', '올해 먼저 판 자산에서 같은 한도로 감면받은 세액', 0),
        money('prior4', '직전 4년 동안 같은 한도로 감면받은 세액 합계', 0),
      ),
      ...when(ctaIs('swap'),
        money('priorSwap', '위 두 금액 중 농지대토 감면분 (5년 1억원 한도)', 0),
      ),
    ],
    // 입력이 바뀔 때마다 보유기간·필요경비 합계를 바로 보여 준다
    live: (v) => {
      const hp = holdingPeriod(v.acqDate, v.saleDate);
      const exp = EXPENSE_ITEMS.reduce((a, it) => a + (v[it.key] || 0), 0);
      const holdMsg = !hp.valid
        ? '<span class="bad">취득일·양도일을 확인하세요 (양도일이 취득일보다 빨라요)</span>'
        : v.assetType === '분양권'
          ? `보유기간 <b>${hp.text}</b> <span class="bad">· 분양권 ${hp.years < 1 ? '70%' : '60%'} 단일세율 (장기보유특별공제 없음)</span>`
        : `보유기간 <b>${hp.text}</b>`
          + (hp.years < 1 ? ' <span class="bad">· 1년 미만 단기세율</span>'
            : hp.years < 2 ? ' <span class="bad">· 2년 미만 단기세율</span>'
            : hp.years < 3 ? ' · 장기보유특별공제 없음(3년 미만)' : '');
      return `📅 ${holdMsg}<br>🧾 필요경비 합계 <b>${won(exp)}</b> → 취득가액 포함 <b>${won((v.basePrice || 0) + exp)}</b>`;
    },
    run: (v) => {
      const house = isHouse(v);
      const saleYear = Number(String(v.saleDate).slice(0, 4)) || 0;
      const calc = (isWvr, reformYear = 0) => calcSaleIncomeTaxDetailed({
        assetType: v.assetType, acquireDate: v.acqDate, saleDate: v.saleDate,
        salePrice: v.marketPrice, acquirePrice: v.basePrice,
        expenses: Object.fromEntries(EXPENSE_ITEMS.map((it) => [it.key, v[it.key]])),
        stayYears: v.stayPeriod, isWvr,
        // 주택수·조정지역은 「다주택」을 골랐을 때만 입력받는다 (그 외는 중과 대상 아님)
        ownCount: v.isWvr === '다주택' ? v.ownCount : 1, isAdj: v.isWvr === '다주택' ? v.isAdj : 0,
        unregistered: v.unregistered === 1 && v.assetType !== '분양권', reformYear,
      });
      const tags = (b) => (b.heavyApplied ? ' · 다주택 중과 적용' : '')
        + (b.nonBizApplied ? ' · 비사업용 토지 추가과세' : '')
        + (b.shortTermApplied ? ' · 단기양도 세율' : '')
        + (b.unregistered ? ' · 미등기 70%' : '');
      const sub = (r) => `양도소득세 ${won(r.transferTax)} + 지방소득세 ${won(r.localTax)}${tags(r.breakdown)}`;

      // 자산 유형별 유의사항
      const notes = [];
      if (v.assetType === '토지') {
        notes.push('사업용 여부는 <b>기간 기준</b>으로 판정합니다 — ① 양도일 직전 3년 중 2년 이상, ② 직전 5년 중 3년 이상, ③ 보유기간의 60% 이상 중 하나라도 사업에 사용했으면 사업용 (시행령 §168의6). 해당하지 않으면 「비사업용 토지」로 바꿔 계산하세요.');
        if (!v.ctaKind) notes.push('8년 자경농지(조특법 §69)·농지대토(§70)·공익사업 수용(§77) 감면에 해당하면 「⑤ 조특법 감면」에서 고르세요.');
      }
      if (v.assetType === '비사업토지') {
        notes.push('비사업용 토지는 기본세율에 <b>10%p를 더한 세율</b>(16~55%)을 적용합니다. 장기보유특별공제(연 2%, 최대 30%)는 현행법상 그대로 적용됩니다.');
        notes.push('2026 세제개편 정부안: <b>2028.1.1 이후 양도분</b>부터 가산세율 +20%p, 장기보유특별공제 배제 (국회 심의 중).');
      }
      if (v.assetType === '건물') {
        notes.push('사업에 쓰면서 <b>감가상각비</b>를 필요경비로 처리했다면 그 금액은 취득가액에서 빼야 합니다 (소득세법 §97③) — 취득가액 칸에 차감 후 금액을 넣으세요.');
        notes.push('상가 건물분 부가가치세(포괄양수도 제외)는 이 계산에 포함되지 않습니다.');
      }
      if (v.assetType === '분양권') {
        notes.push('분양권은 보유기간 <b>1년 미만 70%, 1년 이상 60%</b> 단일세율입니다. 2년이 넘어도 60%이며, 조정대상지역 여부와 관계없습니다(소득세법 §104①, 2021.6.1 이후 양도분).');
        notes.push('분양권은 장기보유특별공제·1세대1주택 비과세를 받을 수 없습니다. 양도가액·취득가액은 분양권을 팔고 산 <b>실제 금액(그때까지 낸 계약금·중도금 + 프리미엄)</b>으로 넣으세요.');
      }
      if (v.unregistered === 1 && v.assetType !== '분양권') notes.push('미등기 양도는 세율 70%이고 1세대1주택 비과세·장기보유특별공제·기본공제(250만)를 모두 받을 수 없습니다.');
      notes.push('필요경비는 <b>자본적 지출</b>(가치를 높이거나 수명을 늘리는 공사)만 인정됩니다. 도배·장판·싱크대 교체·보일러 수리 같은 수익적 지출과 대출이자는 넣을 수 없습니다.');
      const noteHtml = `<div class="note-box"><h4>📌 유의사항</h4><ul>${notes.map((n) => `<li>${n}</li>`).join('')}</ul></div>`;

      // 양도일이 2027년 이후면 2026 세제개편 정부안 적용 세액을 참고로 함께 계산
      const withReform = (out, isWvr) => {
        if (saleYear < 2027 || v.unregistered === 1) return out;
        const rf = calc(isWvr, saleYear);
        const cur = out.computations ? out.computations[0].result : out.computation.result;
        if (rf.total === cur.total) return out;
        const d = rf.total - cur.total;
        return {
          ...out,
          extraHtml: (out.extraHtml ?? '')
            + `<div class="req-box fail"><h4>⚠️ 양도일이 ${saleYear}년 — 2026 세제개편 정부안이 통과되면 세액이 달라집니다</h4>
               <p>현행법 ${won(cur.total)} → 정부안 ${won(rf.total)} (<b>${won(Math.abs(d))} ${d > 0 ? '증가' : '감소'}</b>). 정부안은 국회 심의 중이라 위 금액은 현행법 기준이며, 아래 계산 내역에 정부안 적용분을 참고로 붙였습니다.</p></div>`,
          computations: [
            ...(out.computations ?? [{ ...out.computation, label: '현행법 기준' }]),
            { kind: 'transfer', label: `참고 — 2026 세제개편 정부안 (${saleYear}년 양도분, 국회 심의 중)`, result: rf },
          ],
          computation: undefined,
          lawRef: rf.lawRef,
        };
      };

      // 조특법 감면 (자경농지·농지대토·공익사업 수용·장기임대주택) — 소득세법 §90① 세액감면방식 + §133 한도 + 농특세
      const applyCta = (r) => {
        if (!v.ctaKind || v.assetType === '분양권' || v.unregistered === 1) return null;
        const b = r.breakdown;
        const taxBase = Math.floor(b.appliedIncome);
        const c = calcCtaReduction({
          ...v, kind: v.ctaKind, assetKind: v.assetType, saleDate: v.saleDate,
          computedTax: r.transferTax, taxBase, basicDeduct: b.basicDeduct, income: taxBase + b.basicDeduct,
          reducibleIncome: v.reducibleIncome > 0 ? v.reducibleIncome : '',
        });
        const localRed = Math.floor(c.amount / 10);
        const after = r.transferTax - c.amount;
        const total = after + Math.floor(r.transferTax * 0.1) - localRed + c.rural.tax;
        const li = (t) => `<li>${t}</li>`;
        const html = c.applies
          ? `<div class="req-box ok"><h4>✅ ${c.art} ${c.label} — 감면세액 ${won(c.amount)}</h4><ul>
              ${li(`감면세액 = 산출세액 ${won(r.transferTax)} × (감면대상 소득금액 ${won(c.reducibleIncome)} − 기본공제 ${won(b.basicDeduct)}) ÷ 과세표준 ${won(taxBase)} × 감면율 ${Number((c.rate * 100).toFixed(2))}% = ${won(c.gross)} (소득세법 §90①)`)}
              ${c.capCut ? li(`<b>감면종합한도 초과로 ${won(c.capCut)}은 감면하지 않습니다.</b>`) : ''}
              ${li(`농어촌특별세 ${won(c.rural.tax)} — ${c.rural.reason}`)}
              ${li(`지방소득세는 감면세액의 10%(${won(localRed)})를 줄여 계산했습니다 — 지방소득세 감면 여부는 위택스 신고 때 직접 확인하세요.`)}
              ${c.notes.map(li).join('')}
              ${li(`직접 확인: ${c.unverified.join(', ')}. 감면신청서를 따로 내야 합니다.`)}
            </ul></div>`
          : `<div class="req-box fail"><h4>⚠️ ${c.art} ${c.label} — 요건이 맞지 않아 감면하지 않았습니다</h4><ul>${c.fails.map(li).join('')}</ul></div>`;
        return { c, html, after, total, localRed };
      };

      const plain = (isWvr) => {
        const r = calc(isWvr);
        const red = applyCta(r);
        if (red && red.c.applies) {
          return {
            headline: red.total, headlineLabel: `감면 후 양도소득세 + 지방소득세${red.c.rural.tax ? ' + 농어촌특별세' : ''} 합계`,
            sub: `양도소득세 ${won(red.after)} (산출 ${won(r.transferTax)} − ${red.c.short} 감면 ${won(red.c.amount)}) + 지방소득세 ${won(Math.floor(r.transferTax * 0.1) - red.localRed)}${red.c.rural.tax ? ` + 농특세 ${won(red.c.rural.tax)}` : ''}${tags(r.breakdown)}`,
            extraHtml: red.html + noteHtml,
            computation: { kind: 'transfer', label: `양도소득세 (${r.breakdown.assetLabel}) — 감면 전 계산`, result: r },
            // 신고서로 넘길 때 비교용 — 감면 후 세액
            recordResult: { transferTax: red.after, localTax: Math.floor(r.transferTax * 0.1) - red.localRed, total: red.total },
          };
        }
        return {
          headline: r.total, headlineLabel: '양도소득세 + 지방소득세 합계',
          sub: sub(r), extraHtml: (red ? red.html : '') + noteHtml,
          computation: { kind: 'transfer', label: `양도소득세 (${r.breakdown.assetLabel})`, result: r },
        };
      };
      if (!house) return withReform(plain('기타'), '기타');
      if (v.isWvr !== '1세대1주택' || v.unregistered === 1) return withReform(plain(v.isWvr), v.isWvr);

      // 1세대1주택: 보유 2년 + (취득 당시 조정지역이면) 거주 2년 요건을 먼저 확인한다
      const hp = holdingPeriod(v.acqDate, v.saleDate);
      const beforeRule = v.acqDate < '2017-08-03';   // 2017.8.2 이전 취득분은 거주요건 없음
      const req = judgeExemptRequirementByYears({
        holdYears: hp.years, liveYears: v.stayPeriod,
        acquiredInAdjust: v.acqAdj !== 'non' && !beforeRule, saengsangOk: v.acqAdj === 'saengsang',
      });
      const reqHtml = `
        <div class="req-box ${req.ok ? 'ok' : 'fail'}">
          <h4>${req.ok ? '✅' : '⚠️'} 1세대1주택 비과세 요건 — ${req.headline}</h4>
          <ul>${req.checklist.map((c) => `<li class="${c.ok ? 'ok' : 'fail'}"><b>${c.ok ? '✓' : '✗'} ${c.label}</b> <span>${c.detail}</span></li>`).join('')}</ul>
          ${beforeRule ? '<p>취득일이 2017.8.2 이전이라 거주요건은 적용되지 않습니다.</p>' : ''}
          ${req.ok ? '' : '<p>요건을 충족하지 못하면 12억 비과세를 적용할 수 없어 <b>양도차익 전액이 과세</b>됩니다. 아래 세액은 비과세를 배제하고 계산한 금액이며, 참고로 요건 충족 시 세액을 함께 표시합니다.</p>'}
          <p class="law">근거: 소득세법 시행령 §154① (보유 2년 · 취득 당시 조정대상지역이면 거주 2년, 2017.8.3 이후 취득분) · §155의3 (상생임대주택 거주요건 특례)</p>
        </div>`;
      if (req.ok) {
        const out = plain('1세대1주택');
        return withReform({ ...out, extraHtml: reqHtml + out.extraHtml }, '1세대1주택');
      }

      const taxed = calc('기타');            // 비과세 배제 (전액 과세)
      const ifMet = calc('1세대1주택');      // 참고: 요건 충족 시
      return {
        headline: taxed.total, headlineLabel: '양도소득세 + 지방소득세 합계 (비과세 요건 미충족 → 전액 과세)',
        sub: `${sub(taxed)} · 요건 충족 시 ${won(ifMet.total)}`,
        extraHtml: reqHtml + noteHtml,
        computations: [
          { kind: 'transfer', label: '비과세 요건 미충족 — 양도차익 전액 과세', result: taxed },
          { kind: 'transfer', label: '참고 — 보유·거주요건 충족 시 (12억 비과세 적용)', result: ifMet },
        ],
        lawRef: taxed.lawRef,
      };
    },
  },
  {
    id: 'transfer-reform', name: '개정안 비교 (2027~2029년 양도)', group: 'transfer',
    intro: '2026 세제개편(2026.12.2 국회 통과) 반영 전·후 양도소득세를 비교합니다. '
      + '다주택 중과 한시 완화(2027~28년 +5~15%p), 장기거주소득공제 전환·공제한도(2028년~), '
      + '1세대1주택 기본공제 확대, 비사업용 토지 과세 강화(2028년~ +20%p·장특공 배제)를 반영합니다. ※ 중과 완화·장기거주소득공제는 국회 통과안 기준, 기본공제 확대·비사업용 토지 강화는 정부안 기준(통과안 확인 전) '
      + '<br>📅 취득·양도 당시 조정대상지역 여부는 <a href="regulated-areas.html">연도별 규제지역 연혁</a>에서 확인하세요.',
    fields: [
      sel('reformYear', '양도(예정)연도', [
        { value: 2027, label: '2027년 (중과 완화 +5/+10%p)' },
        { value: 2028, label: '2028년 (중과 +10/+15%p · 공제 중간단계 · 한도 20억)' },
        { value: 2029, label: '2029년 이후 (중과 복귀 · 거주공제 연8% · 한도 10억)' },
      ], 2027),
      sel('assetType', '자산 유형', [
        { value: '주택', label: '주택' },
        { value: '비사업토지', label: '비사업용 토지 (2028년~ +20%p·장특공 배제)' },
      ], '주택'),
      money('marketPrice', '양도가액(시가)', 1_500_000_000),
      money('basePrice', '취득가액(필요경비 포함)', 800_000_000),
      int('holdPeriod', '보유기간(년)', 10),
      ...when(isHouse,
        int('stayPeriod', '거주기간(년)', 0),
        sel('isWvr', '주택 구분(비과세 판정)', [
          { value: '다주택', label: '다주택(비과세 아님)' },
          { value: '1세대1주택', label: '1세대1주택(12억 비과세)' },
          { value: '기타', label: '기타' },
        ], '다주택'),
        int('ownCount', '보유 주택수', 2),
        sel('isAdj', '조정대상지역', [{ value: 1, label: '조정지역' }, { value: 0, label: '비조정지역' }], 1),
      ),
    ],
    run: (v) => {
      const house = isHouse(v);
      const cmp = compareSaleIncomeTaxReform2026(
        v.reformYear,
        v.marketPrice, v.basePrice, v.holdPeriod, house ? v.stayPeriod : 0,
        house ? v.isWvr : '기타', v.assetType, house ? v.ownCount : 0, house ? v.isAdj : 0,
      );
      const d = cmp.diff.total;
      const change = d === 0 ? '변동 없음'
        : `${won(Math.abs(d))} ${d > 0 ? '증가 ▲' : '감소 ▼'}`;
      return {
        headline: cmp.reform.total,
        headlineLabel: `개편안 적용 세액 (${v.reformYear}년 양도 기준)`,
        sub: `반영 전(현행) ${won(cmp.current.total)} → 반영 후 ${won(cmp.reform.total)} · ${change}`,
        computations: [
          { kind: 'transfer', label: '반영 전 — 현행법 (2026.5.10 시행분)', result: cmp.current },
          { kind: 'transfer', label: `반영 후 — 2026 세제개편안 (${v.reformYear}년 양도분)`, result: cmp.reform },
        ],
        lawRef: cmp.reform.lawRef,
      };
    },
  },
  {
    id: 'single-ltr', name: '1주택 장기거주공제 비교', group: 'transfer',
    intro: '1세대1주택 장기보유특별공제가 2026 세제개편안(2026.8.3 정부안)으로 '
      + '「장기거주소득공제」(거주 중심)로 바뀝니다. 동일 조건으로 양도시기별 3개 구간 — '
      + '① 2026~2027년 양도(현행 유지: 보유 연4%+거주 연4%, 최대 80%) → '
      + '② 2028년 양도(전환 1단계: 보유 연2%+거주 연6%, 공제한도 20억) → '
      + '③ 2029년 이후 양도(완전 시행: 거주만 연8% 최대 80%, 공제한도 10억, 기본공제 2,500만 확대) — '
      + '의 세액을 비교합니다. 12억 비과세는 그대로 유지됩니다. ※ 2026.12.2 국회 통과안 기준(공포·조문 확인 전), 기본공제 확대는 통과안 확인 전',
    fields: [
      money('marketPrice', '양도가액(시가)', 3_000_000_000),
      money('basePrice', '취득가액', 1_000_000_000),
      int('holdPeriod', '보유기간(년)', 10),
      int('stayPeriod', '거주기간(년)', 2),
    ],
    run: (v) => {
      // 1세대1주택 전용 — 양도시기(레짐)만 바꿔 3개 구간을 동일 조건으로 계산
      const calc = (reformYear) => calcSaleIncomeTax(
        v.marketPrice, v.basePrice, v.holdPeriod, v.stayPeriod,
        '1세대1주택', '주택', 1, 0, 0, '', 0, reformYear,
      );
      const cur = calc(0);      // 현행 = 2026~2027년 양도분 (개편안도 2027년까지 현행 유지)
      const y28 = calc(2028);   // 전환 1단계
      const y29 = calc(2029);   // 완전 시행

      const dRow = (d) => d === 0 ? '변동 없음'
        : `${won(Math.abs(d))} ${d > 0 ? '증가 ▲' : '감소 ▼'}`;
      const rateCell = (b) => {
        if (b.totalDeductRate === 0) return '공제 없음';
        const parts = [];
        if (b.holdDeductRate) parts.push(`보유 ${b.holdDeductRate}%`);
        if (b.stayDeductRate) parts.push(`거주 ${b.stayDeductRate}%`);
        return `${parts.join(' + ')} = ${b.totalDeductRate}%`;
      };
      const capCell = (b) => b.deductCap > 0 ? won(b.deductCap) : '한도 없음';

      const th = 'border-bottom:1px solid #ccc;padding:6px';
      const rows = [
        ['① 2026~2027년 양도 (현행 장특공)', cur, '—'],
        ['② 2028년 양도 (전환 1단계)', y28, dRow(y28.total - cur.total)],
        ['③ 2029년~ 양도 (완전 시행)', y29, dRow(y29.total - cur.total)],
      ];
      const cmpTable = `
        <div class="notice-wrap"><table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14.5px">
          <thead><tr>
            <th style="text-align:left;${th}">양도시기 구간</th>
            <th style="text-align:right;${th}">공제율 (보유+거주)</th>
            <th style="text-align:right;${th}">공제금액</th>
            <th style="text-align:right;${th}">공제한도</th>
            <th style="text-align:right;${th}">기본공제</th>
            <th style="text-align:right;${th}">양도세+지방세</th>
            <th style="text-align:right;${th}">현행 대비</th>
          </tr></thead>
          <tbody>${rows.map(([label, r, d]) => `
            <tr>
              <td style="padding:6px">${label}</td>
              <td style="text-align:right;padding:6px">${rateCell(r.breakdown)}</td>
              <td style="text-align:right;padding:6px">${won(r.breakdown.deductAmt)}</td>
              <td style="text-align:right;padding:6px">${capCell(r.breakdown)}</td>
              <td style="text-align:right;padding:6px">${won(r.breakdown.basicDeduct)}</td>
              <td style="text-align:right;padding:6px"><b>${won(r.total)}</b></td>
              <td style="text-align:right;padding:6px">${d}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>`;

      // 제도 변화 요약 (계산과 무관한 규정 비교 — 상담용 표)
      const ruleTable = `
        <div class="compare-box"><h4>제도 변화 요약 — 1세대1주택 장기보유특별공제 → 장기거주소득공제</h4>
        <div class="notice-wrap"><table class="notice">
          <thead><tr><th>구분</th><th>~2027년 양도 (현행)</th><th>2028년 양도 (전환 1단계)</th><th>2029년~ 양도 (완전 시행)</th></tr></thead>
          <tbody>
            <tr><td class="rowlabel">보유기간 공제</td><td>연 4% (최대 40%)</td><td>연 2% (최대 20%) — 절반 축소</td><td>폐지</td></tr>
            <tr><td class="rowlabel">거주기간 공제</td><td>연 4% (최대 40%)</td><td>연 6% (최대 60%)</td><td>연 8% (최대 80%)</td></tr>
            <tr><td class="rowlabel">최대 공제율</td><td>80% (보유10년+거주10년)</td><td>80% (보유10년+거주10년)</td><td>80% (거주 10년 이상만으로 달성)</td></tr>
            <tr><td class="rowlabel">공제금액 한도</td><td>없음</td><td>20억원</td><td>10억원</td></tr>
            <tr><td class="rowlabel">기본공제</td><td>250만원</td><td>250만원</td><td>10년 이상 거주 + 양도가액 30억 이하 → 2,500만원 (그 외 250만원)</td></tr>
            <tr><td class="rowlabel">기본 요건</td><td colspan="3">보유 3년 이상 + 거주 2년 이상 (거주 2년 미만은 공제 배제) · 12억 비과세는 모든 구간 동일 유지</td></tr>
          </tbody>
        </table></div>
        <p style="font-size:13.5px;color:#566573;margin:8px 0 0">핵심: 오래 <b>보유</b>만 한 집(거주 짧음)은 2028년부터 공제가 크게 줄고,
        오래 <b>거주</b>한 집은 2029년 이후에도 최대 80%를 그대로 받습니다. 고가주택은 공제한도(20억→10억) 신설로 추가 부담이 생길 수 있습니다.</p>
        </div>`;

      const nontax = cur.total === 0 && y28.total === 0 && y29.total === 0;
      return {
        headline: y29.total,
        headlineLabel: '2029년 이후 양도 시 세액 (완전 시행 기준)',
        sub: nontax
          ? '양도가액 12억 이하 1세대1주택 → 모든 구간 비과세 (세액 없음)'
          : `① 현행(~2027년) ${won(cur.total)} → ② 2028년 ${won(y28.total)} → ③ 2029년~ ${won(y29.total)}`,
        extraHtml: cmpTable + ruleTable,
        computations: [
          { kind: 'transfer', label: '① 2026~2027년 양도 — 현행 장기보유특별공제', result: cur },
          { kind: 'transfer', label: '② 2028년 양도 — 장기거주소득공제 전환 1단계', result: y28 },
          { kind: 'transfer', label: '③ 2029년 이후 양도 — 장기거주소득공제 완전 시행', result: y29 },
        ],
        lawRef: y29.lawRef,
      };
    },
  },
  {
    id: 'property', name: '재산세', group: 'hold',
    intro: '공시가격 × 공정시장가액비율(1세대1주택 43~45% / 그 외 60%)로 과세표준을 잡고 누진세율을 적용합니다.',
    fields: [
      sel('oneOOne', '주택 유형', [
        { value: '1세대1주택', label: '1세대1주택' },
        { value: '다주택', label: '다주택·기타' },
      ], '1세대1주택'),
      money('gongsi', '공시가격', 1_000_000_000),
    ],
    run: (v) => {
      const r = calcPropertyTax(v.oneOOne, v.gongsi);
      return {
        headline: r.total, headlineLabel: '재산세 합계(연간)',
        sub: `본세 ${won(r.propertyTax)} + 도시지역분 ${won(r.dosiTax)} + 지방교육세 ${won(r.pEduTax)}`,
        computation: { kind: 'property', label: '재산세', result: r },
      };
    },
  },
  {
    id: 'aggr', name: '종합부동산세', group: 'hold',
    intro: '공시가격 합계에서 공제(1세대1주택 12억 / 그 외 9억)를 빼고, 장기보유·연령 세액공제(1세대1주택)를 반영합니다. '
      + '공동명의 1주택은 인별 과세 원칙대로 부부 각자 지분에 각자 9억씩 공제해 계산한 뒤 합산합니다.',
    fields: [
      sel('oneOOne', '주택 유형', [
        { value: '1세대1주택', label: '1세대1주택' },
        { value: '공동명의1주택', label: '공동명의 1주택 (부부 인별 계산)' },
        { value: '다주택', label: '다주택·기타' },
      ], '1세대1주택'),
      money('gongsi', '공시가격 합계', 1_500_000_000),
      int('shareA', '공동명의: 본인 지분율(%) — 배우자는 나머지', 50),
      int('period', '보유기간(년)', 10),
      int('age', '소유자 나이(만)', 60),
    ],
    run: (v) => {
      // 종부세는 재산세 중복분 공제를 위해 재산세액이 필요 — 내부에서 먼저 계산
      const propertyTax = calcPropertyTax(v.oneOOne, v.gongsi).propertyTax;
      if (v.oneOOne === '공동명의1주택') {
        const shareA = Math.min(Math.max(v.shareA || 50, 0), 100) / 100;
        const c = calcAggrTaxCouple(v.gongsi, shareA, '비조정지역', propertyTax);
        const pctA = Math.round(shareA * 100), pctB = 100 - pctA;
        return {
          headline: c.total, headlineLabel: '부부합계 (종부세 + 농특세, 연간)',
          sub: c.total === 0
            ? '각자 지분 공시가격이 인별 공제 9억 이하 → 부부 모두 종부세 없음'
            : `본인(${pctA}%) ${won(c.a.total)} + 배우자(${pctB}%) ${won(c.b.total)} — 인별 각자 계산 합산`,
          extraHtml: '<p style="font-size:14px;color:#566573;margin:6px 0 0">종부세는 인별 과세 — 각자 지분에 '
            + '각자 기본공제 9억(부부 합계 18억)을 적용해 계산했습니다. 특례(1세대1주택 방식) 비교는 '
            + '<a href="aggr-couple.html">부부 공동명의 전용 계산기</a>에서 확인하세요.</p>',
          computations: [
            { kind: 'aggr', label: `본인 지분 ${pctA}%`, result: c.a },
            { kind: 'aggr', label: `배우자 지분 ${pctB}%`, result: c.b },
          ],
          lawRef: c.lawRef,
        };
      }
      const r = calcAggrTax(v.oneOOne, '비조정지역', v.gongsi, v.period, v.age, propertyTax);
      const dc = r.breakdown.combinedDc > 0 ? ` · 세액공제 ${(r.breakdown.combinedDc * 100).toFixed(0)}%` : '';
      return {
        headline: r.total, headlineLabel: '종합부동산세 + 농특세(연간)',
        sub: r.breakdown.aggrTaxBase <= 0
          ? '공시가격이 공제금액 이하 → 종부세 없음'
          : `종부세 ${won(r.aggrTax)} + 농특세 ${won(r.ruralTax)}${dc}`,
        computation: { kind: 'aggr', label: '종합부동산세', result: r },
      };
    },
  },
  {
    id: 'aggr-reform', name: '종부세 개편안 비교', group: 'hold',
    intro: '2026 세제개편안(2026.8.3 정부안)에 따른 종합부동산세 변화를 현행(2026) → 2027년(과도기) → '
      + '2028년~(단일세율) 순으로 비교합니다. 기본공제(실거주 14억/비거주 12억 — 9.1 확정안에서 9억 축소 철회/다주택 가액비례), '
      + '공정시장가액비율(70~80%), 세율 일원화, 세액공제 한도(800만/600만)를 반영합니다. '
      + '※ 국회 통과 전 정부안 기준',
    fields: [
      sel('oneOOne', '주택 유형', [
        { value: '1세대1주택', label: '1세대1주택' },
        { value: '공동명의1주택', label: '공동명의 1주택 (부부 인별 계산)' },
        { value: '다주택', label: '다주택·기타' },
      ], '1세대1주택'),
      sel('isResident', '실거주 여부 (1주택)', [
        { value: 1, label: '실거주' },
        { value: 0, label: '비거주(전세·공실 등)' },
      ], 1),
      int('shareA', '공동명의: 본인 지분율(%) — 배우자는 나머지', 50),
      int('residentSharePct', '다주택: 거주주택 가액 비중(%)', 50),
      int('ownCount', '보유 주택수', 1),
      sel('heavy', '조정대상지역 (2028~ 비율 판정)', [
        { value: '비조정지역', label: '비조정지역' },
        { value: '조정지역', label: '조정지역' },
      ], '비조정지역'),
      money('gongsi', '공시가격 합계', 1_500_000_000),
      int('period', '보유기간(년)', 10),
      int('age', '소유자 나이(만)', 60),
    ],
    run: (v) => {
      const propertyTax = calcPropertyTax(v.oneOOne, v.gongsi).propertyTax;
      const reformOpts = {
        isResident: v.isResident,
        residentShare: (v.residentSharePct || 0) / 100,
        ownCount: v.ownCount,
      };
      const dRow = (d) => d === 0 ? '변동 없음'
        : `${won(Math.abs(d))} ${d > 0 ? '증가 ▲' : '감소 ▼'}`;
      const cmpTable = (rows) => `
        <table class="cmp-table" style="width:100%;border-collapse:collapse;margin:12px 0">
          <thead><tr>
            <th style="text-align:left;border-bottom:1px solid #ccc;padding:6px">귀속연도</th>
            <th style="text-align:right;border-bottom:1px solid #ccc;padding:6px">기본공제</th>
            <th style="text-align:right;border-bottom:1px solid #ccc;padding:6px">공정시장가액비율</th>
            <th style="text-align:right;border-bottom:1px solid #ccc;padding:6px">종부세+농특세</th>
            <th style="text-align:right;border-bottom:1px solid #ccc;padding:6px">현행 대비</th>
          </tr></thead>
          <tbody>${rows.map(([label, deduct, fmr, total, d]) => `
            <tr>
              <td style="padding:6px">${label}</td>
              <td style="text-align:right;padding:6px">${deduct}</td>
              <td style="text-align:right;padding:6px">${(fmr * 100).toFixed(0)}%</td>
              <td style="text-align:right;padding:6px"><b>${won(total)}</b></td>
              <td style="text-align:right;padding:6px">${d}</td>
            </tr>`).join('')}
          </tbody>
        </table>`;

      if (v.oneOOne === '공동명의1주택') {
        // 인별 과세: 각 레짐을 부부 각자 지분으로 계산해 합산 비교
        const shareA = Math.min(Math.max(v.shareA || 50, 0), 100) / 100;
        const couple = (reformYear) => calcAggrTaxCouple(v.gongsi, shareA, v.heavy, propertyTax,
          reformYear ? { ...reformOpts, reformYear } : {});
        const cur = couple(0), y27 = couple(2027), y28 = couple(2028);
        const pctA = Math.round(shareA * 100), pctB = 100 - pctA;
        const rows = [
          ['현행 (2026년분)', `인별 ${won(cur.a.breakdown.deductAmt)}`, cur.a.breakdown.fairMarketRate, cur.total, '—'],
          ['개편안 2027년분 (과도기)', `인별 ${won(y27.a.breakdown.deductAmt)}`, y27.a.breakdown.fairMarketRate, y27.total, dRow(y27.total - cur.total)],
          ['개편안 2028년분~ (단일세율)', `인별 ${won(y28.a.breakdown.deductAmt)}`, y28.a.breakdown.fairMarketRate, y28.total, dRow(y28.total - cur.total)],
        ];
        return {
          headline: y28.total,
          headlineLabel: '부부합계 — 개편안 적용 세액 (2028년분~ 기준, 연간)',
          sub: `현행 ${won(cur.total)} → 2027년 ${won(y27.total)} → 2028년~ ${won(y28.total)} (부부 각자 계산 합산)`,
          extraHtml: cmpTable(rows)
            + '<p style="font-size:14px;color:#566573;margin:6px 0 0">종부세는 인별 과세 — 모든 연도를 부부 각자 지분'
            + `(본인 ${pctA}% / 배우자 ${pctB}%)으로 계산해 합산했습니다. 개편안의 공동명의 인별 공제 변경은 미공표라 인별 9억을 유지합니다.</p>`,
          computations: [
            { kind: 'aggr', label: `현행 — 본인 ${pctA}%`, result: cur.a },
            { kind: 'aggr', label: `현행 — 배우자 ${pctB}%`, result: cur.b },
            { kind: 'aggr', label: `2027년분 — 본인 ${pctA}%`, result: y27.a },
            { kind: 'aggr', label: `2027년분 — 배우자 ${pctB}%`, result: y27.b },
            { kind: 'aggr', label: `2028년분~ — 본인 ${pctA}%`, result: y28.a },
            { kind: 'aggr', label: `2028년분~ — 배우자 ${pctB}%`, result: y28.b },
          ],
          lawRef: y28.lawRef,
        };
      }

      const cmp = compareAggrTaxReform2026(
        v.oneOOne, v.heavy, v.gongsi, v.period, v.age, propertyTax, reformOpts,
      );
      const rows = [
        ['현행 (2026년분)', won(cmp.current.breakdown.deductAmt), cmp.current.breakdown.fairMarketRate, cmp.current.total, '—'],
        ['개편안 2027년분 (과도기)', won(cmp.y2027.breakdown.deductAmt), cmp.y2027.breakdown.fairMarketRate, cmp.y2027.total, dRow(cmp.diff.y2027)],
        ['개편안 2028년분~ (단일세율)', won(cmp.y2028.breakdown.deductAmt), cmp.y2028.breakdown.fairMarketRate, cmp.y2028.total, dRow(cmp.diff.y2028)],
      ];
      return {
        headline: cmp.y2028.total,
        headlineLabel: '개편안 적용 세액 (2028년분~ 기준, 연간)',
        sub: `현행 ${won(cmp.current.total)} → 2027년 ${won(cmp.y2027.total)} → 2028년~ ${won(cmp.y2028.total)}`,
        extraHtml: cmpTable(rows),
        computations: [
          { kind: 'aggr', label: '현행 (2026년분)', result: cmp.current },
          { kind: 'aggr', label: '개편안 2027년분 (과도기)', result: cmp.y2027 },
          { kind: 'aggr', label: '개편안 2028년분~ (단일세율)', result: cmp.y2028 },
        ],
        lawRef: cmp.y2028.lawRef,
      };
    },
  },
];

let activeId = CALCULATORS[0].id;
let lastRecordSource = null;   // 마지막 양도소득세 계산 { v: 입력값, r: 엔진 결과 } — 상담 기록·신고서로 넘길 때 쓴다

// 「이 계산 남기기」 칸에 적은 고객 이름·메모 (다시 계산해도 그대로 둔다)
let recClient = '';
let recMemo = '';
const activeCalc = () => CALCULATORS.find((c) => c.id === activeId);

function fieldHtml(f) {
  if (f.type === 'section') {
    return `<div class="fld form-sec" data-sec><button type="button" class="sec-toggle" aria-expanded="${f.optional ? 'false' : 'true'}">`
      + `<h4>${f.label}${f.optional ? ' <span class="sec-opt">선택</span>' : ''}</h4><span class="sec-caret" aria-hidden="true"></span></button>`
      + `${f.note ? `<p>${f.note}</p>` : ''}</div>`;
  }
  let input;
  if (f.type === 'select') {
    const opts = f.options.map((o) =>
      `<option value="${o.value}" ${o.value === f.default ? 'selected' : ''}>${o.label}</option>`).join('');
    input = `<select data-name="${f.name}" data-type="select">${opts}</select>`;
  } else if (f.type === 'date') {
    input = `<input type="date" data-name="${f.name}" data-type="date" value="${f.default}" min="1950-01-01" max="2099-12-31">`;
  } else {
    const isMoney = f.type === 'money';
    input = `<input data-name="${f.name}" data-type="${f.type}" ${isMoney ? 'data-kind="money"' : ''}
           value="${isMoney ? fmt(f.default) : f.default}" inputmode="numeric">
    ${isMoney ? '<div class="money-hint"></div>' : ''}`;
  }
  return `<div class="fld"><label>${f.label}</label>${input}</div>`;
}

/** 조건부 입력 표시(showIf)와 실시간 안내(live)를 현재 입력값으로 갱신 */
function refreshForm() {
  const calc = activeCalc();
  const v = collect();
  const els = document.querySelectorAll('#fields .fld');
  calc.fields.forEach((f, i) => { if (els[i]) els[i].hidden = f.showIf ? !f.showIf(v) : false; });
  // 묶음 안의 입력이 모두 숨겨지면 묶음(제목 포함)도 숨긴다
  document.querySelectorAll('#fields .form-group').forEach((g) => {
    g.hidden = [...g.querySelectorAll(':scope > .fld:not(.form-sec)')].every((el) => el.hidden) || !!g.querySelector(':scope > .form-sec')?.hidden;
  });
  const live = $('liveHint');
  if (live) { live.innerHTML = calc.live ? calc.live(v) : ''; live.hidden = !calc.live; }
}

function renderForm() {
  const calc = activeCalc();
  // 소개 글: 첫 문장만 보이고 나머지는 「자세히」로 접는다
  const intro = String(calc.intro || '');
  const cut = intro.search(/(다\.|요\.)\s/);
  const introHtml = cut > 0 && cut + 3 < intro.length - 10
    ? `<div class="calc-intro"><p>${intro.slice(0, cut + 2)}</p><details><summary>자세히</summary><p>${intro.slice(cut + 3)}</p></details></div>`
    : `<div class="calc-intro"><p>${intro}</p></div>`;
  // 입력 칸을 제목(section)별 묶음으로 감싼다. 칸 순서는 그대로라 refreshForm 의 순번 대응이 유지된다
  let html = '', open = false;
  calc.fields.forEach((f) => {
    if (f.type === 'section') {
      if (open) html += '</div>';
      html += `<div class="form-group${f.optional ? ' collapsed' : ''}">`;
      open = true;
    }
    html += fieldHtml(f);
  });
  if (open) html += '</div>';
  $('fields').innerHTML = introHtml + html + '<div id="liveHint" class="live-hint" hidden></div>';
  document.querySelectorAll('#fields .sec-toggle').forEach((b) => b.addEventListener('click', () => {
    const g = b.closest('.form-group');
    const collapsed = g.classList.toggle('collapsed');
    b.setAttribute('aria-expanded', String(!collapsed));
  }));
  document.querySelectorAll('#fields [data-kind="money"]').forEach((inp) => {
    const hint = inp.nextElementSibling?.classList?.contains('money-hint') ? inp.nextElementSibling : null;
    const update = () => {
      const raw = inp.value.replace(/[^\d]/g, '');
      inp.value = raw ? fmt(raw) : '';
      if (hint) hint.textContent = raw ? KOREAN_UNIT(raw) : '';
    };
    inp.addEventListener('input', update);
    update();
  });
  renderTabs();
  refreshForm();
  // 이전 결과 감추기 (다른 계산기 탭으로 가면 신고서 영역도 숨긴다 — 열린 내용은 그대로 남는다)
  lastRecordSource = null;
  if (activeId !== 'transfer') hideReport();
  else { const a = document.getElementById('reportArea'); if (a && reportFrame()?.dataset.ready) a.hidden = false; }
  $('result').style.display = 'none';
  $('empty').innerHTML = activeId === 'transfer'
    ? '입력값을 넣고 「계산하기」를 누르세요.<p style="margin-top:14px"><button type="button" class="btn-sub" id="showBoxBtn">📂 보관함 보기 (상담 기록 · 신고 건)</button></p>'
    : '입력값을 넣고 「계산하기」를 누르세요.';
  $('empty').style.display = 'block';
}

function collect() {
  const v = {};
  document.querySelectorAll('#fields [data-name]').forEach((el) => {
    const t = el.dataset.type;
    if (t === 'date') {
      v[el.dataset.name] = el.value;
    } else if (t === 'select') {
      const raw = el.value;
      v[el.dataset.name] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    } else {
      v[el.dataset.name] = Number(String(el.value).replace(/[^\d.-]/g, '')) || 0;
    }
  });
  return v;
}

function calculate() {
  const calc = activeCalc();
  let out;
  try {
    out = calc.run(collect());
  } catch (e) {
    $('result').innerHTML = `<div class="req-box fail"><h4>⚠️ 입력값을 확인하세요</h4><p>${e.message}</p></div>`;
    $('empty').style.display = 'none';
    $('result').style.display = 'block';
    return;
  }
  const comps = out.computations ?? [out.computation];
  // 양도소득세 계산기: 이 계산을 「계산 기록」으로 남겨 신고서 화면으로 넘길 수 있게 한다
  // (1세대1주택 요건을 못 갖춰 전액 과세로 계산했으면 기록에도 「기타」로 남겨 신고서가 비과세를 적용하지 않게 한다)
  if (calc.id === 'transfer') {
    const rv = collect();
    if (/비과세 요건 미충족/.test(comps[0].label || '')) rv.isWvr = '기타';
    lastRecordSource = { v: rv, r: out.recordResult || comps[0].result };
    // 새 계산은 새 기록 — 단, 아래에서 신고서를 쓰는 중이면 같은 기록을 고친다(신고서도 같이 바뀐다)
    if (frameView !== 'report') recId = '';
  } else lastRecordSource = null;
  const stepsMd = renderCalcSteps(
    comps.map((c, i) => ({ caseNo: i, ...c })),
    { heading: '### 계산 내역' },
  );
  const lawRef = out.lawRef ?? out.computation?.result.lawRef ?? [];

  $('result').innerHTML = `
    <div class="result-headline">
      <div class="label">${out.headlineLabel}</div>
      <div class="amount">${won(out.headline)}</div>
      <div class="sub">${out.sub}</div>
    </div>
    ${out.extraHtml ?? ''}
    <div class="steps">${marked.parse(stepsMd, { async: false })}</div>
    ${lawRef.length ? `<div class="lawref"><b>근거 법령</b><br>${lawRef.join('<br>')}</div>` : ''}
    ${lastRecordSource ? `<div class="note-box" id="recordBox"><h4>📝 이 계산 남기기</h4>
      <div class="rec-inputs">
        <label>고객 이름<input type="text" id="recClient" maxlength="30" placeholder="예: 홍길동" value="${esc(recClient)}"></label>
        <label>메모<input type="text" id="recMemo" maxlength="100" placeholder="예: 6월 잔금 예정, 1주택 확인 필요" value="${esc(recMemo)}"></label>
      </div>
      <p>어느 쪽을 눌러도 아래 <b>보관함</b>에 남아, 나중에 고객 이름으로 찾아 그때 안내한 세액을 볼 수 있습니다.</p>
      <div class="rec-actions">
        <button type="button" class="rec-act" id="saveConsultBtn"><span class="rec-act-t">💾 상담 기록으로 저장</span><span class="rec-act-s">상담만 했을 때 · 보관함에 세액을 남김</span></button>
        <button type="button" class="rec-act rec-act-go" id="openReportBtn"><span class="rec-act-t">${reportBtnLabel()}</span><span class="rec-act-s">신고할 때 · 아래에서 신고서 → 전자신고 파일</span></button>
      </div>
      <div id="recordMsg" class="rec-msg"></div></div>` : ''}
    <div class="disclaimer">※ 참고용 계산이며, 실제 신고 전 세무 전문가 확인이 필요합니다. (기준: 2026.5.10 시행분 ·
      <a href="law-updates.html#audit">엔진 세법 검증표 보기</a>)</div>
  `;
  $('empty').style.display = 'none';
  $('result').style.display = 'block';
  // 아래에서 신고서를 쓰는 중이면 새 계산을 바로 넘긴다 (한 번 입력 → 계산·신고서·전자신고 파일)
  if (lastRecordSource && reportFrame() && frameView === 'report') sendRecord('report');
  else if (!lastRecordSource) hideReport();
}

// ── 보관함 · 신고서 (같은 탭 안) ─────────────────────────────────────────────
// 보관함·신고서 화면(transfer-report.html)은 주민등록번호를 다뤄 외부 통신을 막는 보안정책을 따로 갖고 있다.
// 그 격리를 유지하려고 같은 사이트의 프레임으로 이 탭 아래에 붙이고, 계산 값은 메모리 안 메시지(postMessage)로만 넘긴다
// (파일·브라우저 저장소·주소창을 거치지 않는다).
let recId = '';        // 지금 계산의 기록 번호 — 같은 계산을 두 번 저장해도 한 건만 남게
let frameView = '';    // 프레임이 지금 보여 주는 것: 'box' 보관함 | 'report' 신고서
let pendingMsg = null; // 프레임이 준비되기 전에 누른 버튼 — 준비되면 보낸다
const reportFrame = () => document.getElementById('reportFrame');
function openArea() {
  let area = document.getElementById('reportArea');
  if (!area) {
    area = document.createElement('div');
    area.id = 'reportArea';
    area.className = 'panel report-area';
    area.innerHTML = `<div class="report-head"><h2>② 보관함 · 신고서 · 전자신고 파일</h2>
      <p>상담 기록과 신고 건을 <b>내 PC의 보관함 파일 하나</b>에 모읍니다. 여기 넣은 인적사항은 이 브라우저 밖으로 나가지 않습니다.
      <button type="button" class="btn-sub" id="closeReportBtn">닫기</button></p></div>
      <iframe id="reportFrame" src="transfer-report.html#embed" title="양도세 보관함 · 신고서 · 전자신고 작성" style="width:100%;border:0;min-height:480px"></iframe>`;
    document.getElementById('calcArea').appendChild(area);
  }
  area.hidden = false;
  return area;
}
function postToFrame(m) {
  const f = reportFrame();
  if (f && f.dataset.ready) f.contentWindow.postMessage(m, location.origin);
  else pendingMsg = m;
}
function hideReport() {
  const area = document.getElementById('reportArea');
  if (area) area.hidden = true;
}
/** 지금 계산을 기록으로 만들어 보관함(consult) 또는 신고서(report)로 넘긴다 */
function sendRecord(mode) {
  if (!lastRecordSource) return;
  const rec = createRecord(lastRecordSource.v, lastRecordSource.r, { ...(recId ? { id: recId } : {}), client: recClient, memo: recMemo });
  recId = rec.id;
  postToFrame({ type: 'tr-record', mode, record: rec });
}
function saveConsult() {
  if (!lastRecordSource) return;
  openArea();
  sendRecord('consult');
  const m = $('recordMsg'); if (m) m.textContent = '보관함에 담는 중…';
}
function openReport() {
  const area = openArea();
  sendRecord('report');
  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function showBox() {
  const area = openArea();
  postToFrame({ type: 'tr-show-box' });
  area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
window.addEventListener('message', (e) => {
  const f = reportFrame();
  if (!f || e.origin !== location.origin || e.source !== f.contentWindow || !e.data) return;
  const d = e.data;
  if (d.type === 'tr-ready') {
    f.dataset.ready = '1';
    if (pendingMsg) { f.contentWindow.postMessage(pendingMsg, location.origin); pendingMsg = null; }
  } else if (d.type === 'tr-height' && Number(d.h) > 0) f.style.height = `${Math.ceil(Number(d.h)) + 20}px`;
  else if (d.type === 'tr-new-case') recId = '';
  else if (d.type === 'tr-view') {
    frameView = d.view === 'report' ? 'report' : 'box';
    const b = document.getElementById('openReportBtn');
    const t = b?.querySelector('.rec-act-t');
    if (t) t.textContent = reportBtnLabel();
  } else if (d.type === 'tr-saved') {
    const m = $('recordMsg');
    if (m) { m.textContent = String(d.text || '').slice(0, 200); m.className = `rec-msg ${d.ok ? 'ok' : 'wait'}`; }
    if (!d.ok) document.getElementById('reportArea')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

// 탭 구성 — 같은 세목(group)의 계산기만 보여 준다. 하나뿐이면 탭 줄을 숨긴다.
function renderTabs() {
  const group = activeCalc().group;
  const list = CALCULATORS.filter((c) => c.group === group);
  $('calcTabs').hidden = list.length < 2;
  $('calcTabs').innerHTML = list
    .map((c) => `<button data-id="${c.id}" class="${c.id === activeId ? 'active' : ''}">${c.name}</button>`).join('');
}
$('calcTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  activeId = btn.dataset.id;
  // 주소창 해시를 맞춰 두면 상단 메뉴(nav.js)의 활성 표시와 북마크가 탭을 따라간다
  if (location.hash !== `#${activeId}`) {
    history.replaceState(null, '', `#${activeId}`);
    window.dispatchEvent(new Event('hashchange'));   // 상단 메뉴 활성 표시 갱신
  }
  renderForm();
});
function reportBtnLabel() { return frameView === 'report' ? '↻ 신고서에 다시 반영' : '📝 신고서 작성으로 이어가기'; }
$('calcBtn').addEventListener('click', calculate);
$('result').addEventListener('click', (e) => {
  const id = e.target.closest?.('button')?.id;
  if (id === 'saveConsultBtn') saveConsult();
  else if (id === 'openReportBtn') openReport();
});
$('result').addEventListener('input', (e) => {
  if (e.target.id === 'recClient') recClient = e.target.value;
  else if (e.target.id === 'recMemo') recMemo = e.target.value;
});
document.addEventListener('click', (e) => {
  if (e.target.id === 'closeReportBtn') hideReport();
  else if (e.target.id === 'showBoxBtn') showBox();
});
$('fields').addEventListener('input', refreshForm);
$('fields').addEventListener('change', refreshForm);

// index.html#transfer 처럼 해시로 들어오면 해당 세목 탭을 연다 (상단 메뉴·도구 모음 링크)
function applyHash() {
  const id = location.hash.replace(/^#/, '');
  if (id && CALCULATORS.some((c) => c.id === id) && id !== activeId) {
    activeId = id;
    renderForm();
  }
}
window.addEventListener('hashchange', applyHash);
applyHash();

renderForm();
