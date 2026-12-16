/**
 * 조세특례제한법 양도소득세 감면 — 8년 자경농지(§69)·농지대토(§70)·공익사업 수용(§77)·장기임대주택(§97)
 *
 * 근거 (법제처 국가법령정보센터 현행 조문, 2026-12-16 확인):
 *  - 조특법 §69①  8년 이상 자경농지 양도소득세 100% 감면 (시행 2026.9.18, 법률 제21467호)
 *      시행령 §66: 농지 소재 시·군·구, 연접 시·군·구 또는 직선거리 30km 이내 거주(①),
 *      주거·상업·공업지역 편입 후 3년이 지난 농지 제외(④), 편입·환지예정지 지정 시 그날까지의 소득만 감면(법 §69① 단서·영 ⑦),
 *      직접 경작 = 상시 종사 또는 농작업 1/2 이상 자기 노동(⑬),
 *      사업소득금액(농업·임업·부동산임대·농가부업 제외) + 총급여 3,700만원 이상인 과세기간은 경작기간에서 제외(⑭)
 *      (시행 2026.12.3, 대통령령 제36902호)
 *  - 조특법 §70①  농지대토 100% 감면. 시행령 §67③: 4년 이상 종전 농지 소재지에 거주하며 경작,
 *      새 농지 취득·종전 농지 양도 간격 1년(협의매수·수용 2년), 1년 안에 새 농지 경작 개시,
 *      새 농지 면적이 종전의 2/3 이상 또는 가액이 1/2 이상, 종전·새 농지 경작기간 합산 8년 이상
 *  - 조특법 §77①  공익사업용 토지 등 — 2026.12.31 이전 양도, 사업인정고시일(양도일이 먼저면 양도일)부터
 *      소급해 2년 이전 취득. 감면율 현금 15%, 채권 20%, 채권 만기보유 특약 3년 이상 35%·5년 이상 45%
 *  - 조특법 §97①  장기임대주택 — 2000.12.31 이전 임대 개시, 5년 이상 임대한 국민주택 50%,
 *      건설임대 5년 이상·매입임대(1995.1.1 이후 취득·임대 개시, 미입주) 5년 이상·10년 이상 임대는 100%(면제)
 *  - 조특법 §133①  §66~§69, §69의2~4, §70 등: 과세기간별 1억원, 5개 과세기간 합계 2억원(§70은 1억원) 초과분 감면 배제
 *    조특법 §133②  §77·§77의2·§77의3: 과세기간별 2억원, 5개 과세기간 합계 3억원 초과분 감면 배제
 *  - 소득세법 §90①  감면세액 = 산출세액 × (감면대상 양도소득금액 − 양도소득 기본공제) ÷ 과세표준 × 감면율
 *      (법제처 조문의 계산식은 그림으로만 실려 있어, 서식 별지 제84호 작성방법 ⑪·⑲의 「세액감면방식」 설명과 함께 확인)
 *  - 농어촌특별세: 감면세액의 20%(농특세법 §5①1호). 단 농특세법 §4 2호·시행령 §4①1호에 따라
 *      조특법 §66~§70 감면은 비과세, §77 감면은 거주자가 직접 경작한 토지(8년 요건 없음)분만 비과세. §97은 과세.
 *
 * 순수 함수 — 화면·통신 없음.
 */

const EOK = 100_000_000;

/** 감면 종류별 근거·감면율·한도 그룹 */
export const CTA_REDUCTIONS = {
  farm8: {
    art: '조특법 §69', label: '8년 이상 자경농지 감면', short: '자경농지',
    kindLabel: '조세특례제한법 제69조 자경농지 감면 100%', assets: ['토지', '비사업토지'], group: 'farm',
  },
  swap: {
    art: '조특법 §70', label: '농지대토 감면', short: '농지대토',
    kindLabel: '조세특례제한법 제70조 농지대토 감면 100%', assets: ['토지', '비사업토지'], group: 'farm',
  },
  public: {
    art: '조특법 §77', label: '공익사업용 토지 등 수용·협의양도 감면', short: '공익사업 수용',
    kindLabel: '조세특례제한법 제77조 공익사업용 토지 등 감면', assets: ['토지', '비사업토지', '건물', '주택'], group: 'public',
    until: '2026-12-31',
    rates: { cash: 0.15, bond: 0.20, bond3: 0.35, bond5: 0.45 },
  },
  rental97: {
    art: '조특법 §97', label: '장기임대주택 감면 (2000년 이전 임대 개시 국민주택)', short: '장기임대주택',
    kindLabel: '조세특례제한법 제97조 장기임대주택 감면', assets: ['주택'], group: null,
  },
};

/** §133 감면종합한도 */
export const CTA_LIMITS = {
  farm: { year: 1 * EOK, five: 2 * EOK, swapFive: 1 * EOK, law: '조특법 §133①' },
  public: { year: 2 * EOK, five: 3 * EOK, law: '조특법 §133②' },
};

/** 모든 감면에 공통으로 아직 확인하지 못한 것 */
export const CTA_UNVERIFIED_COMMON = [
  '전자신고 파일의 감면종류 코드(국세청 파일설명서 부록 — 공개된 공식 코드표를 찾지 못함)',
];

const n = (v) => Math.max(Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0, 0);
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const yes = (v) => v === true || v === 1 || v === '1' || v === 'yes' || v === 'y';

/**
 * 감면 종류별 선택지 — 자산 종류에 맞는 것만
 * @param {string} assetKind '주택' | '토지' | '비사업토지' | '건물' | ...
 */
export function ctaOptionsFor(assetKind) {
  return Object.entries(CTA_REDUCTIONS)
    .filter(([, c]) => c.assets.includes(assetKind))
    .map(([key, c]) => ({ key, label: `${c.label} (${c.art})` }));
}

/** §77 보상 방법별 감면율을 보상금 비율로 나눠 평균 감면율을 구한다 */
function publicRate(p) {
  const R = CTA_REDUCTIONS.public.rates;
  const parts = [
    ['현금', n(p.compCash), R.cash], ['채권', n(p.compBond), R.bond],
    ['채권 3년 이상 만기보유 특약', n(p.compBond3), R.bond3], ['채권 5년 이상 만기보유 특약', n(p.compBond5), R.bond5],
  ].filter((x) => x[1] > 0);
  if (!parts.length) return { rate: R.cash, parts: [['현금(보상 방법 미입력)', 0, R.cash]], mixed: false };
  const total = parts.reduce((a, x) => a + x[1], 0);
  const rate = parts.reduce((a, x) => a + x[1] * x[2], 0) / total;
  return { rate, parts, mixed: parts.length > 1, total };
}

/**
 * 조특법 양도소득세 감면 계산
 *
 * @param {object} p
 * @param {'farm8'|'swap'|'public'|'rental97'} p.kind
 * @param {string} p.saleDate        양도일 YYYY-MM-DD
 * @param {string} [p.assetKind]     자산 종류 (주택·토지·비사업토지·건물)
 * @param {number} p.computedTax     양도소득 산출세액
 * @param {number} p.taxBase         양도소득 과세표준
 * @param {number} p.basicDeduct     양도소득 기본공제
 * @param {number} p.income          이 자산의 양도소득금액 (감면대상 소득금액의 기본값)
 * @param {number} [p.reducibleIncome] 감면대상 양도소득금액 (편입일까지 소득만 감면하는 경우 등 — 비우면 p.income)
 * @param {number} [p.priorYear]     같은 과세기간에 먼저 양도한 자산에서 같은 한도 그룹으로 감면받은 세액
 * @param {number} [p.prior4]        직전 4개 과세기간에 같은 한도 그룹으로 감면받은 세액 합계
 * @param {number} [p.priorSwap]     위 두 금액 중 농지대토(§70) 감면분 (농지대토 5년 1억원 한도용)
 *   - farm8: farmYears(3,700만원 이상 연도 뺀 자경 연수), resident, directFarm, zonedOver3y(주거지역 등 편입 후 3년 경과)
 *   - swap: prevFarmYears, timingOk, areaValueOk, newFarmStarted, totalFarmYears
 *   - public: acquired2y, compCash, compBond, compBond3, compBond5, selfFarmed(직접 경작한 토지 — 농특세 비과세), sunsetConfirmed
 *   - rental97: nationalHousing, builtOk, rentStartBy2000, rentYears, fullExempt(건설임대 5년·매입임대 요건)
 * @returns {{ applies:boolean, kind:string, art:string, label:string, kindLabel:string, rate:number,
 *   reducibleIncome:number, gross:number, amount:number, capCut:number,
 *   rural:{ taxable:boolean, base:number, tax:number, reason:string },
 *   fails:string[], notes:string[], unverified:string[] }}
 */
export function calcCtaReduction(p = {}) {
  const c = CTA_REDUCTIONS[p.kind];
  if (!c) throw new Error(`알 수 없는 감면 종류: ${p.kind}`);
  const fails = [], notes = [], unverified = [...CTA_UNVERIFIED_COMMON];
  const saleDate = String(p.saleDate || '');

  if (p.assetKind && !c.assets.includes(p.assetKind)) fails.push(`${c.art} 감면은 ${c.assets.join('·')}에만 적용됩니다(지금 자산: ${p.assetKind})`);

  let rate = 0;
  let ruralTaxable = true, ruralReason = '농어촌특별세법 §5①1호 — 감면세액의 20%';

  if (p.kind === 'farm8') {
    rate = 1;
    if (n(p.farmYears) < 8) fails.push(`자경기간이 8년 이상이어야 합니다(입력 ${n(p.farmYears)}년 — 사업소득금액+총급여 3,700만원 이상인 해는 빼고 셉니다, 영 §66⑭)`);
    if (!yes(p.resident)) fails.push('농지 소재 시·군·구, 연접 시·군·구 또는 농지에서 직선거리 30km 이내에 거주하며 경작해야 합니다(영 §66①)');
    if (!yes(p.directFarm)) fails.push('직접 경작(상시 종사 또는 농작업 1/2 이상 자기 노동)해야 합니다(영 §66⑬)');
    if (yes(p.zonedOver3y)) fails.push('특별시·광역시·시의 주거·상업·공업지역에 편입된 지 3년이 지난 농지는 감면 대상이 아닙니다(영 §66④, 대규모 개발사업 등 예외는 직접 확인)');
    ruralTaxable = false; ruralReason = '농어촌특별세법 §4 2호·시행령 §4①1호 — 조특법 §69 감면은 농특세 비과세';
    notes.push('주거지역 등에 편입됐거나 환지예정지로 지정된 농지는 편입(지정)일까지 생긴 소득만 감면됩니다 — 「감면대상 양도소득금액」에 기준시가 비율로 나눈 금액을 넣으세요(§69① 단서, 영 §66⑦).');
  } else if (p.kind === 'swap') {
    rate = 1;
    if (n(p.prevFarmYears) < 4) fails.push(`종전 농지 소재지에 거주하며 4년 이상 경작해야 합니다(입력 ${n(p.prevFarmYears)}년, 영 §67③)`);
    if (!yes(p.timingOk)) fails.push('새 농지 취득과 종전 농지 양도 사이가 1년 이내(협의매수·수용 등은 2년)여야 합니다(영 §67③)');
    if (!yes(p.areaValueOk)) fails.push('새 농지 면적이 종전 농지의 2/3 이상이거나 가액이 1/2 이상이어야 합니다(영 §67③)');
    if (!yes(p.newFarmStarted)) fails.push('1년 안에 새 농지 소재지에 거주하며 경작을 시작해야 합니다(영 §67③)');
    if (n(p.totalFarmYears) < 8) fails.push(`종전 농지와 새 농지의 경작기간을 합쳐 8년 이상이어야 합니다(입력 ${n(p.totalFarmYears)}년, 영 §67③ 단서)`);
    ruralTaxable = false; ruralReason = '농어촌특별세법 §4 2호·시행령 §4①1호 — 조특법 §70 감면은 농특세 비과세';
    unverified.push('농지대토 경작기간에도 3,700만원 소득 기준이 적용되는지(영 §67 해당 항)');
  } else if (p.kind === 'public') {
    const pr = publicRate(p);
    rate = pr.rate;
    if (saleDate && saleDate > c.until && !yes(p.sunsetConfirmed)) {
      fails.push(`조특법 §77 감면은 ${c.until} 이전 양도분까지입니다(2026.9.18 시행 조문). 2026년 12월 세법개정으로 연장됐다면 「연장 확인」에 체크하세요`);
    }
    if (saleDate > c.until && yes(p.sunsetConfirmed)) unverified.push('§77 적용기한 연장과 연장 후 감면율(직접 확인으로 체크함)');
    if (!yes(p.acquired2y)) fails.push('사업인정고시일(그 전에 양도했으면 양도일)부터 소급해 2년 이전에 취득한 토지등이어야 합니다(§77①)');
    notes.push(`감면율: ${pr.parts.map(([lbl, amt, r]) => `${lbl}${amt ? ` ${amt.toLocaleString('ko-KR')}원` : ''} ${Math.round(r * 100)}%`).join(' · ')}${pr.mixed ? ` → 보상금 비율로 나눠 평균 ${(rate * 100).toFixed(2)}%` : ''}`);
    if (pr.mixed) unverified.push('현금·채권 혼합 보상의 감면세액을 보상금 비율로 나눈 방식(§77① 「채권으로 받는 부분」)');
    if (yes(p.selfFarmed)) { ruralTaxable = false; ruralReason = '농어촌특별세법 시행령 §4①1호 — 거주자가 직접 경작한 토지의 §77 감면은 농특세 비과세(8년 요건 없음)'; }
    notes.push('채권 만기보유 특약을 어기면 감면세액의 일부(15%, 5년 특약은 25%)를 추징합니다(§77④).');
  } else if (p.kind === 'rental97') {
    if (!yes(p.nationalHousing)) fails.push('국민주택(딸린 토지는 건물 연면적의 2배 이내)이어야 합니다(§97①)');
    if (!yes(p.builtOk)) fails.push('1986.1.1~2000.12.31 신축 주택이거나 1985.12.31 이전 신축 공동주택으로 1986.1.1 현재 입주된 적이 없어야 합니다(§97①)');
    if (!yes(p.rentStartBy2000)) fails.push('2000.12.31 이전에 임대를 시작해야 합니다(§97①)');
    if (n(p.rentYears) < 5) fails.push(`5년 이상 임대해야 합니다(입력 ${n(p.rentYears)}년, §97①)`);
    rate = n(p.rentYears) >= 10 || yes(p.fullExempt) ? 1 : 0.5;
    notes.push(rate === 1 ? '10년 이상 임대(또는 건설임대·요건 맞는 매입임대 5년 이상)라 양도소득세 면제(100%)' : '5년 이상 임대 — 양도소득세 50% 감면');
    unverified.push('「대통령령으로 정하는 거주자」 요건과 임대주택 등록 요건(시행령 §97)');
  }

  // ── 소득세법 §90① 세액감면방식 ──
  const computedTax = n(p.computedTax), taxBase = n(p.taxBase), basicDeduct = n(p.basicDeduct);
  const reducibleIncome = blank(p.reducibleIncome) ? n(p.income) : n(p.reducibleIncome);
  if (!blank(p.reducibleIncome) && n(p.reducibleIncome) > n(p.income) && n(p.income) > 0) notes.push('감면대상 양도소득금액이 이 자산의 양도소득금액보다 커서 양도소득금액까지만 감면대상으로 봤습니다.');
  const B = Math.min(reducibleIncome, n(p.income) || reducibleIncome);
  const ratio = taxBase > 0 ? Math.min(Math.max(B - basicDeduct, 0) / taxBase, 1) : 0;
  const gross = Math.floor(computedTax * ratio * rate);

  // ── §133 감면종합한도 ──
  let amount = gross, capCut = 0;
  const limitNotes = [];
  const priorYear = n(p.priorYear), prior4 = n(p.prior4), priorSwap = n(p.priorSwap);
  if (c.group) {
    const L = CTA_LIMITS[c.group];
    const room = [
      [L.year - priorYear, `과세기간별 ${L.year / EOK}억원`],
      [L.five - priorYear - prior4, `5개 과세기간 합계 ${L.five / EOK}억원`],
    ];
    if (p.kind === 'swap') room.push([CTA_LIMITS.farm.swapFive - priorSwap, `농지대토 5개 과세기간 합계 ${CTA_LIMITS.farm.swapFive / EOK}억원`]);
    const tight = room.reduce((a, r) => (r[0] < a[0] ? r : a), [Infinity, '']);
    const allowed = Math.max(Math.min(gross, tight[0]), 0);
    capCut = gross - allowed;
    amount = allowed;
    if (capCut > 0) limitNotes.push(`${L.law} 감면종합한도(${tight[1]})를 넘는 ${capCut.toLocaleString('ko-KR')}원은 감면하지 않습니다.`);
    if (!priorYear && !prior4) limitNotes.push(`${L.law} 한도는 같은 해와 직전 4년의 같은 그룹 감면세액을 합쳐 봅니다 — 예전에 감면받은 적이 있으면 입력하세요.`);
  }

  const applies = fails.length === 0 && rate > 0;
  if (!applies) amount = 0;
  const ruralBase = applies && ruralTaxable ? amount : 0;
  return {
    applies, kind: p.kind, art: c.art, label: c.label, short: c.short,
    kindLabel: `${c.kindLabel}${p.kind === 'public' || p.kind === 'rental97' ? ` ${Number((rate * 100).toFixed(2))}%` : ''}`,
    rate, reducibleIncome: B, ratio, gross: applies ? gross : 0, amount, capCut: applies ? capCut : 0,
    rural: { taxable: ruralTaxable, base: ruralBase, tax: Math.floor(ruralBase * 0.2), reason: ruralReason },
    fails, notes: [...notes, ...limitNotes], unverified,
  };
}
