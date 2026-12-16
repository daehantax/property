/**
 * 고령 1주택자 비수도권 이주 양도소득세 감면 (조세특례제한법 신설 — 2026.12.2 국회 본회의 통과)
 *
 * ⚠ 조문 번호·시행령 세부 요건은 아직 확인하지 못했다(2026-12-16). 아래 요건은 기사로 확인한 범위다.
 *   - 정부안(2026.8.3 발표): 양도일 현재 만 65세 이상, 1세대1주택, 양도일 현재 2년 이상 계속 거주 +
 *     보유기간 중 통산 5년 이상 거주한 수도권 주택, 특수관계인이 아닌 자에게 양도,
 *     양도 후 6개월 안에 본인·배우자 모두 비수도권으로 이주(주민등록 + 실제 거주)
 *     — 브라보마이라이프(이투데이) 2026.8 보도, 국민일보 2026.8.3 보도
 *   - 국회 수정(2026.11.30 재경위 → 12.2 본회의): 나이 65세 → 60세 이상
 *     60세 미만도 비수도권으로 이주하며 주택을 취득하면 감면 신설 — 세정일보 2026.12.1 보도
 *   - 감면율·한도: 60세 이상 2027년 양도분 50%(5억) / 2028년 30%(3억)
 *                  60세 미만     2027년 양도분 25%(2억) / 2028년 15%(1억)
 *   - 공동소유·분할 양도는 한도를 지분(분할) 비율로 안분 (정부안 보도)
 *   - 사후관리(정부안 보도): 6개월 안에 이주하지 않거나, 5년 안에 수도권으로 돌아오거나,
 *     5년 안에 수도권 주택을 사거나, 판 주택을 5년 안에 세대원이 다시 사면 감면세액 + 이자상당액(1일 0.022%) 추징
 *
 * 확인 못 한 것 (화면에 「직접 확인」으로 표시):
 *   - 조문 번호, 주택 가격 상한 유무, 60세 미만 감면의 이주·취득 세부 요건(취득 기한·가격·거주),
 *     농어촌특별세 과세 여부, 감면종합한도(조특법 §133) 적용 여부, 전자신고 감면종류 코드
 *
 * 순수 함수 — 화면·통신 없음.
 */

/** 양도연도별 감면율·한도 — 60세 이상(senior) / 60세 미만(young) */
export const SENIOR_RELOCATION = {
  FROM: '2027-01-01',
  TO: '2028-12-31',
  AGE_MIN: 60,
  RATES: {
    2027: { senior: { rate: 0.5, cap: 500_000_000 }, young: { rate: 0.25, cap: 200_000_000 } },
    2028: { senior: { rate: 0.3, cap: 300_000_000 }, young: { rate: 0.15, cap: 100_000_000 } },
  },
  KIND_LABEL: '조특법 고령 1주택자 등 비수도권 이주 양도세 감면 (2026.12 신설, 조문 확인 필요)',
};

/** 아직 조문으로 확인하지 못한 항목 — 화면·신고서 메모에 그대로 보여 준다 */
export const SENIOR_RELOCATION_UNVERIFIED = [
  '근거 조문 번호(조세특례제한법 신설 조항)',
  '주택 가격 상한이 있는지',
  '농어촌특별세 과세 여부',
  '감면종합한도(조특법 §133) 적용 여부',
  '개인지방소득세도 감면되는지(지방세특례제한법) — 여기서는 국세 감면세액의 10%를 지방소득세에서 뺐습니다',
  '전자신고 감면종류 코드 — 감면이 있으면 변환파일을 만들지 않으니 홈택스에 직접 입력',
];

const ageOn = (birth, on) => {
  const b = String(birth || ''), d = String(on || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  let a = Number(d.slice(0, 4)) - Number(b.slice(0, 4));
  if (d.slice(5) < b.slice(5)) a -= 1;
  return a;
};

/**
 * 감면 요건 판정 + 감면세액 계산
 *
 * @param {object} p
 * @param {string} p.saleDate          양도일 YYYY-MM-DD
 * @param {number|string} [p.age]      양도일 현재 만 나이 (birthDate가 있으면 그것으로 계산)
 * @param {string} [p.birthDate]       생년월일 YYYY-MM-DD
 * @param {boolean} p.oneHouse         1세대1주택
 * @param {boolean} p.metro            양도주택이 수도권 소재
 * @param {boolean} p.stay2Now         양도일 현재 2년 이상 계속 거주 중
 * @param {boolean} p.stay5Total       보유기간 중 통산 5년 이상 거주
 * @param {boolean} p.thirdParty       특수관계인이 아닌 자에게 양도
 * @param {boolean} p.relocate         양도 후 6개월 안에 본인·배우자 비수도권 이주 (예정 포함)
 * @param {boolean} [p.buyNonMetro]    (60세 미만) 비수도권으로 이주하며 주택 취득
 * @param {number}  [p.share=1]        공동소유·분할 양도 시 이번 양도분 비율 (0~1) — 한도 안분
 * @param {number}  p.computedTax      산출세액 (감면 전)
 * @returns {{ applies:boolean, group:'senior'|'young'|null, year:number|null, rate:number, cap:number,
 *            amount:number, fails:string[], unverified:string[], notes:string[] }}
 */
export function calcSeniorRelocationReduction(p) {
  const fails = [];
  const notes = [];
  const unverified = [...SENIOR_RELOCATION_UNVERIFIED];
  const saleDate = String(p.saleDate || '');
  const year = /^\d{4}-/.test(saleDate) ? Number(saleDate.slice(0, 4)) : null;
  const table = year ? SENIOR_RELOCATION.RATES[year] : null;
  if (!table || saleDate < SENIOR_RELOCATION.FROM || saleDate > SENIOR_RELOCATION.TO) {
    fails.push('2027.1.1~2028.12.31 양도분만 감면 대상입니다');
  }

  let age = p.birthDate ? ageOn(p.birthDate, saleDate) : null;
  if (age == null && p.age !== '' && p.age != null && Number.isFinite(Number(p.age))) age = Number(p.age);
  if (age == null) fails.push('양도일 현재 만 나이를 입력하세요');
  const group = age == null ? null : (age >= SENIOR_RELOCATION.AGE_MIN ? 'senior' : 'young');

  if (!p.oneHouse) fails.push('1세대1주택이어야 합니다');
  if (!p.metro) fails.push('양도하는 주택이 수도권에 있어야 합니다');
  if (!p.thirdParty) fails.push('특수관계인이 아닌 사람에게 양도해야 합니다');
  if (!p.relocate) fails.push('양도 후 6개월 안에 본인·배우자 모두 비수도권으로 이주(주민등록 + 실제 거주)해야 합니다');

  if (group === 'senior') {
    if (!p.stay2Now) fails.push('양도일 현재 2년 이상 계속 거주 중이어야 합니다');
    if (!p.stay5Total) fails.push('보유기간 중 통산 5년 이상 거주해야 합니다');
  } else if (group === 'young') {
    if (!p.buyNonMetro) fails.push('60세 미만은 비수도권으로 이주하며 주택을 취득해야 합니다');
    unverified.unshift('60세 미만 감면의 세부 요건(거주기간, 비수도권 주택 취득 기한·가격·거주) — 국회 수정으로 신설돼 기사에 요건이 없음');
    if (!p.stay2Now || !p.stay5Total) notes.push('60세 미만 감면도 수도권 주택 거주요건(계속 2년·통산 5년)이 같은지 확인하지 못했습니다.');
  }

  const share = Number.isFinite(Number(p.share)) && Number(p.share) > 0 ? Math.min(Number(p.share), 1) : 1;
  const tax = Math.max(Math.floor(Number(p.computedTax) || 0), 0);
  const applies = fails.length === 0 && !!table && !!group;
  const rule = applies ? table[group] : null;
  const cap = rule ? Math.floor(rule.cap * share) : 0;
  const amount = rule ? Math.min(Math.floor(tax * rule.rate), cap) : 0;

  if (applies) {
    notes.push(`산출세액 ${tax.toLocaleString('ko-KR')}원 × ${Math.round(rule.rate * 100)}% (한도 ${cap.toLocaleString('ko-KR')}원${share < 1 ? `, 지분 ${Math.round(share * 1000) / 10}%로 안분` : ''})`);
    notes.push('사후관리: 6개월 안 미이주, 5년 안 수도권 복귀·수도권 주택 취득, 판 주택을 5년 안에 세대원이 다시 사면 감면세액과 이자상당액(1일 0.022%)을 추징합니다(정부안 보도 기준).');
  }

  return {
    applies, group: applies ? group : group, year: table ? year : null,
    rate: rule ? rule.rate : 0, cap, amount, fails, unverified, notes,
  };
}
